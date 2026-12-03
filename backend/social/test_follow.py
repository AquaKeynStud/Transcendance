import pytest

from accounts.models import User
from social.models import Follow

ACCEPTED, PENDING = Follow.Status.ACCEPTED, Follow.Status.PENDING
REQUESTS = '/api/v1/users/me/follow-requests/'


def user_url(username, action):
    return f'/api/v1/users/{username}/{action}/'


def usernames(response):
    assert response.status_code == 200
    return [user['username'] for user in response.json()['results']]


def link(follower, followed, status=ACCEPTED):
    return Follow.objects.create(follower=follower, followed=followed, status=status)


@pytest.fixture
def alice(make_user):
    return make_user('alice')


@pytest.fixture
def bob(make_user):
    """A private account."""
    return make_user('bob', is_private=True)


@pytest.fixture
def as_alice(api_client, alice):
    api_client.force_authenticate(alice)
    return api_client


@pytest.fixture
def as_bob(api_client, bob):
    api_client.force_authenticate(bob)
    return api_client


# --- Follow and unfollow (SOC-01, SOC-02, SOC-04) -----------------------------


@pytest.mark.parametrize(
    'method, url',
    [
        ('post', user_url('alice', 'follow')),
        ('delete', user_url('alice', 'follow')),
        ('get', REQUESTS),
        ('post', f'{REQUESTS}alice/accept/'),
        ('post', f'{REQUESTS}alice/reject/'),
        ('delete', '/api/v1/users/me/followers/alice/'),
    ],
)
def test_visitor_gets_401(api_client, alice, method, url):
    assert getattr(api_client, method)(url).status_code == 401


def test_follow_a_public_account(as_alice, make_user):
    make_user('charlie')
    response = as_alice.post(user_url('charlie', 'follow'))
    assert response.status_code == 200
    assert response.json()['relation'] == 'following'
    assert response.json()['follower_count'] == 1


def test_follow_a_private_account_sends_a_request(as_alice, bob):
    body = as_alice.post(user_url('bob', 'follow')).json()
    assert body['relation'] == 'requested'
    assert body['follower_count'] == 0
    assert body['can_see_content'] is False


def test_following_twice_changes_nothing(as_alice, alice, bob):
    link(alice, bob)
    # Already accepted: asking again must not send the follow back to pending.
    assert as_alice.post(user_url('bob', 'follow')).json()['relation'] == 'following'
    assert Follow.objects.count() == 1


def test_cannot_follow_yourself(as_alice):
    assert as_alice.post(user_url('alice', 'follow')).status_code == 400


def test_cannot_follow_an_unknown_or_banned_account(as_alice, make_user):
    make_user('banned', is_banned=True)
    assert as_alice.post(user_url('nobody', 'follow')).status_code == 404
    assert as_alice.post(user_url('banned', 'follow')).status_code == 404
    assert not Follow.objects.exists()


@pytest.mark.parametrize('status', [ACCEPTED, PENDING])
def test_unfollow_or_cancel_a_request(as_alice, alice, bob, status):
    link(alice, bob, status)
    link(bob, alice)
    response = as_alice.delete(user_url('bob', 'follow'))
    assert response.status_code == 200
    assert response.json()['relation'] == 'none'
    assert response.json()['follows_me'] is True  # the other direction is untouched
    assert as_alice.delete(user_url('bob', 'follow')).status_code == 200


# --- Requests received (SOC-03) -----------------------------------------------


def test_list_my_requests(as_bob, alice, bob, make_user):
    link(alice, bob, PENDING)
    link(make_user('charlie'), bob, ACCEPTED)
    link(make_user('banned', is_banned=True), bob, PENDING)
    results = as_bob.get(REQUESTS).json()['results']
    assert [request['user']['username'] for request in results] == ['alice']
    assert results[0]['created_at']


def test_accept_a_request(as_bob, alice, bob):
    link(alice, bob, PENDING)
    response = as_bob.post(f'{REQUESTS}alice/accept/')
    assert response.status_code == 200
    assert response.json()['follows_me'] is True
    assert Follow.objects.get().status == ACCEPTED


def test_reject_a_request(as_bob, alice, bob):
    link(alice, bob, PENDING)
    assert as_bob.post(f'{REQUESTS}alice/reject/').status_code == 200
    assert not Follow.objects.exists()


@pytest.mark.parametrize('action', ['accept', 'reject'])
def test_answering_without_a_pending_request_is_404(as_bob, alice, bob, make_user, action):
    link(alice, bob, ACCEPTED)
    make_user('charlie')
    assert as_bob.post(f'{REQUESTS}alice/{action}/').status_code == 404
    assert as_bob.post(f'{REQUESTS}charlie/{action}/').status_code == 404
    assert Follow.objects.get().status == ACCEPTED


def test_cannot_accept_my_own_request(as_alice, alice, bob):
    link(alice, bob, PENDING)
    assert as_alice.post(f'{REQUESTS}bob/accept/').status_code == 404
    assert Follow.objects.get().status == PENDING


# --- Remove a follower (SOC-05) -----------------------------------------------


def test_remove_a_follower(as_bob, alice, bob):
    link(alice, bob)
    link(bob, alice)
    assert as_bob.delete('/api/v1/users/me/followers/alice/').status_code == 204
    follow = Follow.objects.get()
    assert (follow.follower, follow.followed) == (bob, alice)


# --- Lists of a profile (SOC-06) ----------------------------------------------


def test_lists_and_friends(api_client, alice, make_user):
    friend, fan, idol, waiting = (make_user(name) for name in ('friend', 'fan', 'idol', 'waiting'))
    link(friend, alice)
    link(alice, friend)
    link(fan, alice)
    link(alice, idol)
    link(waiting, alice, PENDING)

    # Most recent follow first; pending requests never show up.
    assert usernames(api_client.get(user_url('alice', 'followers'))) == ['fan', 'friend']
    assert usernames(api_client.get(user_url('alice', 'following'))) == ['idol', 'friend']
    assert usernames(api_client.get(user_url('alice', 'friends'))) == ['friend']
    assert api_client.get('/api/v1/users/alice/').json()['friend_count'] == 1


def test_a_pending_follow_back_is_not_a_friend(api_client, alice, bob):
    link(bob, alice)
    link(alice, bob, PENDING)
    assert usernames(api_client.get(user_url('alice', 'friends'))) == []


def test_lists_show_my_relation_with_each_account(as_alice, alice, bob, make_user):
    charlie = make_user('charlie')
    link(bob, charlie)
    link(alice, bob, PENDING)
    link(bob, alice)
    user = as_alice.get(user_url('charlie', 'followers')).json()['results'][0]
    assert user['relation'] == 'requested'
    assert user['follows_me'] is True
    assert 'email' not in user


def test_banned_accounts_are_hidden_from_lists(api_client, alice, make_user):
    link(make_user('banned', is_banned=True), alice)
    assert usernames(api_client.get(user_url('alice', 'followers'))) == []
    api_client.force_authenticate(make_user('root', role=User.Role.ADMIN))
    assert usernames(api_client.get(user_url('alice', 'followers'))) == ['banned']


@pytest.mark.parametrize('action', ['followers', 'following', 'friends'])
def test_lists_of_a_private_account(api_client, alice, bob, make_user, action):
    url = user_url('bob', action)

    response = api_client.get(url)  # visitor
    assert response.status_code == 403
    assert response.json()['error']['code'] == 'private_account'

    follow = link(alice, bob, PENDING)
    api_client.force_authenticate(alice)
    assert api_client.get(url).status_code == 403  # a request gives no access

    follow.status = ACCEPTED
    follow.save()
    assert api_client.get(url).status_code == 200

    for user in (bob, make_user('root', role=User.Role.ADMIN)):
        api_client.force_authenticate(user)
        assert api_client.get(url).status_code == 200


def test_lists_are_paginated(api_client, alice, make_user):
    for i in range(3):
        link(make_user(f'fan{i}'), alice)
    first = api_client.get(user_url('alice', 'followers'), {'page_size': 2})
    assert usernames(first) == ['fan2', 'fan1']
    second = api_client.get(first.json()['next'])
    assert usernames(second) == ['fan0']
    assert second.json()['next'] is None


def test_list_query_count_does_not_grow(as_alice, make_user, django_assert_num_queries):
    charlie = make_user('charlie')
    for i in range(5):
        link(make_user(f'fan{i}'), charlie)
    with django_assert_num_queries(2):  # the owner, then the whole page
        as_alice.get(user_url('charlie', 'followers'))
