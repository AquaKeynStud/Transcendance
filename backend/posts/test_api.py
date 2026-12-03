import pytest
from django.contrib.auth.models import AnonymousUser
from django.utils import timezone

from accounts.models import User
from posts.models import Like, Mention, Post, Repost
from social.models import Follow

ACCEPTED, PENDING = Follow.Status.ACCEPTED, Follow.Status.PENDING
POSTS = '/api/v1/posts/'
EXPLORE = '/api/v1/feed/explore/'
FOLLOWING = '/api/v1/feed/following/'


def post_url(post):
    return f'{POSTS}{post.pk}/'


def titles(response):
    assert response.status_code == 200
    return [item['post']['title'] for item in response.json()['results']]


def reply_to(parent, author, content='Reply'):
    return Post.objects.create(author=author, is_reply=True, parent=parent, content=content)


@pytest.fixture
def alice(make_user):
    return make_user('alice')


@pytest.fixture
def bob(make_user):
    """A private account."""
    return make_user('bob', is_private=True)


@pytest.fixture
def post(alice):
    return Post.objects.create(author=alice, title='Hello', content='World')


@pytest.fixture
def secret(bob):
    return Post.objects.create(author=bob, title='Secret')


# --- Visibility engine (SPEC_FONC §3) -----------------------------------------


def test_visible_to(make_user, alice, bob, post, secret):
    follower, waiting = make_user('follower'), make_user('waiting')
    admin = make_user('root', role=User.Role.ADMIN)
    Follow.objects.create(follower=follower, followed=bob, status=ACCEPTED)
    Follow.objects.create(follower=waiting, followed=bob, status=PENDING)
    # bob follows alice: that gives alice no right on bob's posts.
    Follow.objects.create(follower=bob, followed=alice, status=ACCEPTED)

    def sees_secret(viewer):
        visible = set(Post.objects.visible_to(viewer))
        assert post in visible
        return secret in visible

    assert not sees_secret(AnonymousUser())
    assert not sees_secret(alice)
    assert not sees_secret(waiting)
    assert sees_secret(follower)
    assert sees_secret(bob)
    assert sees_secret(admin)


def test_banned_authors_are_hidden_except_from_admins(make_user, alice, bob, post):
    Follow.objects.create(follower=bob, followed=alice, status=ACCEPTED)
    alice.is_banned = True
    alice.save()
    assert not Post.objects.visible_to(AnonymousUser()).exists()
    assert not Post.objects.visible_to(bob).exists()
    assert Post.objects.visible_to(make_user('root', role=User.Role.ADMIN)).exists()


def test_visibility_follows_the_current_state_of_the_account(api_client, alice, post):
    assert api_client.get(post_url(post)).status_code == 200
    alice.is_private = True
    alice.save()
    assert api_client.get(post_url(post)).status_code == 404


# --- Create (POST-01) ---------------------------------------------------------


def test_create_a_post(api_client, alice):
    api_client.force_authenticate(alice)
    response = api_client.post(POSTS, {'title': '  My title ', 'content': 'Text'})
    assert response.status_code == 201
    body = response.json()
    assert body['title'] == 'My title'
    assert body['author']['username'] == 'alice'
    assert body['likes_count'] == 0
    assert body['edited_at'] is None
    assert body['deleted'] is None


def test_content_is_optional(api_client, alice):
    api_client.force_authenticate(alice)
    response = api_client.post(POSTS, {'title': 'Only a title'})
    assert response.status_code == 201
    assert response.json()['content'] == ''


@pytest.mark.parametrize(
    'payload, field',
    [
        ({'content': 'No title'}, 'title'),
        ({'title': '  ab  '}, 'title'),
        ({'title': 'x' * 121}, 'title'),
        ({'title': 'Fine', 'content': 'x' * 501}, 'content'),
    ],
)
def test_create_validation_errors(api_client, alice, payload, field):
    api_client.force_authenticate(alice)
    response = api_client.post(POSTS, payload)
    assert response.status_code == 400
    assert list(response.json()['error']['fields']) == [field]
    assert not Post.objects.exists()


def test_visitor_cannot_write(api_client, post):
    assert api_client.post(POSTS, {'title': 'Nope'}).status_code == 401
    assert api_client.patch(post_url(post), {'title': 'Nope'}).status_code == 401
    assert api_client.delete(post_url(post)).status_code == 401


# --- Read ---------------------------------------------------------------------


def test_counters_and_my_actions(api_client, alice, bob, post, make_user):
    charlie = make_user('charlie')
    Like.objects.create(user=bob, post=post)
    Like.objects.create(user=charlie, post=post)
    Repost.objects.create(user=charlie, post=post)
    for _ in range(3):
        reply_to(post, charlie)
    Post.objects.create(author=charlie, is_reply=True, parent=post, deleted_at=timezone.now())

    body = api_client.get(post_url(post)).json()
    assert (body['likes_count'], body['reposts_count'], body['replies_count']) == (2, 1, 3)
    assert (body['liked'], body['reposted']) == (False, False)

    api_client.force_authenticate(bob)
    body = api_client.get(post_url(post)).json()
    assert (body['liked'], body['reposted']) == (True, False)


def test_a_hidden_post_is_404_not_403(api_client, alice, secret):
    """403 would reveal that the post exists."""
    api_client.force_authenticate(alice)
    assert api_client.get(post_url(secret)).status_code == 404
    assert api_client.patch(post_url(secret), {'title': 'Nope'}).status_code == 404
    assert api_client.delete(post_url(secret)).status_code == 404


def test_reply_shows_its_parent(api_client, alice, post):
    body = api_client.get(post_url(reply_to(post, alice))).json()
    assert body['title'] is None
    assert body['parent'] == {'id': post.pk, 'author_username': 'alice'}


def test_reply_to_a_hidden_post_does_not_reveal_its_author(api_client, alice, bob, secret):
    reply = reply_to(secret, alice)
    parent = api_client.get(post_url(reply)).json()['parent']
    assert parent == {'id': secret.pk, 'author_username': None}

    api_client.force_authenticate(bob)
    parent = api_client.get(post_url(reply)).json()['parent']
    assert parent['author_username'] == 'bob'


# --- Edit (POST-06) -----------------------------------------------------------


def test_edit_my_post(api_client, alice, post):
    api_client.force_authenticate(alice)
    body = api_client.patch(post_url(post), {'title': 'New title'}).json()
    assert body['title'] == 'New title'
    assert body['content'] == 'World'  # untouched
    assert body['edited_at']


def test_saving_the_same_text_is_not_an_edit(api_client, alice, post):
    api_client.force_authenticate(alice)
    response = api_client.patch(post_url(post), {'title': 'Hello', 'content': 'World'})
    assert response.status_code == 200
    assert response.json()['edited_at'] is None


@pytest.mark.parametrize('payload', [{'title': 'A title'}, {'content': '  '}])
def test_a_reply_keeps_its_shape(api_client, alice, post, payload):
    reply = reply_to(post, alice)
    api_client.force_authenticate(alice)
    assert api_client.patch(post_url(reply), payload).status_code == 400
    assert api_client.patch(post_url(reply), {'content': 'Better'}).status_code == 200


def test_cannot_change_someone_elses_post(api_client, bob, post):
    api_client.force_authenticate(bob)
    assert api_client.patch(post_url(post), {'title': 'Hacked'}).status_code == 403
    assert api_client.delete(post_url(post)).status_code == 403
    post.refresh_from_db()
    assert post.title == 'Hello'
    assert not post.is_deleted


# --- Delete (POST-07, SPEC_FONC §4.4.1) ---------------------------------------


def test_delete_leaves_only_a_trace(api_client, alice, bob, post):
    Like.objects.create(user=bob, post=post)
    Repost.objects.create(user=bob, post=post)
    Mention.objects.create(user=bob, post=post)
    reply = reply_to(post, bob)
    api_client.force_authenticate(alice)

    response = api_client.delete(post_url(post))
    assert response.status_code == 200
    body = response.json()
    assert body['deleted'] == 'author'
    assert (body['author'], body['title'], body['content']) == (None, None, '')
    assert (body['likes_count'], body['reposts_count'], body['mentions']) == (0, 0, [])
    assert body['replies_count'] == 1

    post.refresh_from_db()
    assert (post.title, post.content) == ('', '')  # really wiped, not just hidden
    reply.refresh_from_db()
    assert reply.parent == post
    assert api_client.get(post_url(post)).status_code == 200


def test_a_deleted_post_cannot_be_changed(api_client, alice, post):
    api_client.force_authenticate(alice)
    api_client.delete(post_url(post))
    assert api_client.delete(post_url(post)).status_code == 404
    assert api_client.patch(post_url(post), {'title': 'Back'}).status_code == 404


def test_post_deleted_by_an_admin(api_client, alice):
    post = Post.objects.create(author=alice, deleted_at=timezone.now(), deleted_by_admin=True)
    assert api_client.get(post_url(post)).json()['deleted'] == 'moderation'


# --- Feeds (FEED-01, FEED-02) -------------------------------------------------


def test_explore_feed(api_client, alice, bob, post, secret):
    reply_to(post, alice)
    Post.objects.create(author=alice, deleted_at=timezone.now())
    Post.objects.create(author=alice, title='Newest')
    assert titles(api_client.get(EXPLORE)) == ['Newest', 'Hello']

    # Explore is about public accounts: not even my own private posts.
    api_client.force_authenticate(bob)
    assert titles(api_client.get(EXPLORE)) == ['Newest', 'Hello']


def test_following_feed(api_client, make_user, alice, bob, post, secret):
    me, stranger, waited = make_user('me_'), make_user('stranger'), make_user('waited')
    Post.objects.create(author=stranger, title='Not followed')
    Post.objects.create(author=waited, title='Only requested')
    Post.objects.create(author=me, title='Mine')
    Follow.objects.create(follower=me, followed=alice, status=ACCEPTED)
    Follow.objects.create(follower=me, followed=bob, status=ACCEPTED)
    Follow.objects.create(follower=me, followed=waited, status=PENDING)

    assert api_client.get(FOLLOWING).status_code == 401
    api_client.force_authenticate(me)
    response = api_client.get(FOLLOWING)
    assert titles(response) == ['Mine', 'Secret', 'Hello']
    item = response.json()['results'][1]
    assert item['key'] == f'p{secret.pk}'
    assert item['reposted_by'] is None
    assert item['post']['author']['relation'] == 'following'


def test_feed_is_paginated(api_client, alice):
    for i in range(3):
        Post.objects.create(author=alice, title=f'Post {i}')
    first = api_client.get(EXPLORE, {'page_size': 2})
    assert titles(first) == ['Post 2', 'Post 1']
    # A post published while scrolling must not shift the next page.
    Post.objects.create(author=alice, title='Meanwhile')
    assert titles(api_client.get(first.json()['next'])) == ['Post 0']


def test_feed_query_count_does_not_grow(api_client, make_user, django_assert_num_queries):
    for i in range(5):
        author = make_user(f'author{i}')
        post = Post.objects.create(author=author, title=f'Post {i}')
        Mention.objects.create(post=post, user=author)
    api_client.force_authenticate(author)
    with django_assert_num_queries(4):  # posts, authors, mentions, mentioned users
        assert len(titles(api_client.get(EXPLORE))) == 5


# --- Profile tabs (ACC-02) ----------------------------------------------------


def test_profile_tabs(api_client, alice, bob, post, secret):
    reply_to(post, alice, 'My reply')
    assert titles(api_client.get('/api/v1/users/alice/posts/')) == ['Hello']
    replies = api_client.get('/api/v1/users/alice/replies/').json()['results']
    assert [item['post']['content'] for item in replies] == ['My reply']


@pytest.mark.parametrize('tab', ['posts', 'replies'])
def test_tabs_of_a_private_account(api_client, bob, secret, tab):
    response = api_client.get(f'/api/v1/users/bob/{tab}/')
    assert response.status_code == 403
    assert response.json()['error']['code'] == 'private_account'
    api_client.force_authenticate(bob)
    assert api_client.get(f'/api/v1/users/bob/{tab}/').status_code == 200
