"""Likes and reposts (SPEC_FONC §3.2, §4.6, §4.7) and the following feed with reposts."""

from datetime import timedelta

import pytest
from django.utils import timezone

from accounts.models import User
from posts.models import Like, Post, Repost
from social.models import Follow

ACCEPTED, PENDING = Follow.Status.ACCEPTED, Follow.Status.PENDING
PUBLIC, FOLLOWERS, PRIVATE = (
    User.Visibility.PUBLIC,
    User.Visibility.FOLLOWERS,
    User.Visibility.PRIVATE,
)
FOLLOWING = '/api/v1/feed/following/'


def follow(follower, followed):
    Follow.objects.create(follower=follower, followed=followed, status=ACCEPTED)


def usernames(response):
    assert response.status_code == 200, response.json()
    return [user['username'] for user in response.json()['results']]


def keys(response):
    assert response.status_code == 200, response.json()
    return [item['key'] for item in response.json()['results']]


def client_for(api_client, user):
    api_client.force_authenticate(user)
    return api_client


@pytest.fixture
def alice(make_user):
    return make_user('alice')


@pytest.fixture
def bob(make_user):
    return make_user('bob')


@pytest.fixture
def post(alice):
    return Post.objects.create(author=alice, title='Hello')


# --- Like / unlike (LIKE-01) --------------------------------------------------


def test_like_and_unlike(api_client, bob, post):
    client = client_for(api_client, bob)
    url = f'/api/v1/posts/{post.pk}/like/'

    response = client.post(url)
    assert response.status_code == 200
    assert response.json()['liked'] is True
    assert response.json()['likes_count'] == 1

    # A double click is not an error, and still one like.
    assert client.post(url).json()['likes_count'] == 1
    assert Like.objects.filter(user=bob, post=post).count() == 1

    response = client.delete(url)
    assert response.status_code == 200
    assert response.json()['liked'] is False
    assert response.json()['likes_count'] == 0
    assert client.delete(url).status_code == 200


def test_like_needs_an_account(api_client, post):
    assert api_client.post(f'/api/v1/posts/{post.pk}/like/').status_code in (401, 403)


def test_cannot_like_a_hidden_or_deleted_post(api_client, make_user, bob):
    hidden = Post.objects.create(author=make_user('carol', is_private=True), title='Secret')
    deleted = Post.objects.create(author=bob, title='Gone', deleted_at=timezone.now())
    deleted.title = ''
    deleted.save()
    client = client_for(api_client, bob)

    assert client.post(f'/api/v1/posts/{hidden.pk}/like/').status_code == 404
    assert client.post(f'/api/v1/posts/{deleted.pk}/like/').status_code == 404
    assert client.post(f'/api/v1/posts/{deleted.pk}/repost/').status_code == 404
    assert not Like.objects.exists()


def test_deleting_a_post_removes_its_likes(api_client, alice, bob, post):
    client_for(api_client, bob).post(f'/api/v1/posts/{post.pk}/like/')
    response = client_for(api_client, alice).delete(f'/api/v1/posts/{post.pk}/')
    assert response.json()['likes_count'] == 0


# --- Repost (REPOST-01, REPOST-03) --------------------------------------------


def test_repost_and_cancel(api_client, bob, post):
    client = client_for(api_client, bob)
    url = f'/api/v1/posts/{post.pk}/repost/'

    response = client.post(url)
    assert response.status_code == 200
    assert response.json()['reposted'] is True
    assert client.post(url).json()['reposts_count'] == 1

    assert client.delete(url).json()['reposts_count'] == 0


def test_cannot_repost_a_private_account(api_client, make_user, bob):
    carol = make_user('carol', is_private=True)
    secret = Post.objects.create(author=carol, title='Secret')
    follow(bob, carol)

    response = client_for(api_client, bob).post(f'/api/v1/posts/{secret.pk}/repost/')
    assert response.status_code == 403
    assert response.json()['error']['code'] == 'private_post'
    # Not even the author.
    response = client_for(api_client, carol).post(f'/api/v1/posts/{secret.pk}/repost/')
    assert response.status_code == 403
    # Liking it is fine for a follower.
    assert client_for(api_client, bob).post(f'/api/v1/posts/{secret.pk}/like/').status_code == 200


# --- Who can see a like (SPEC_FONC §3.2, LIKE-02) -----------------------------


@pytest.fixture
def likers(make_user, alice, bob, post):
    """
    A like of `post` for each setting, and one by a private account. `bob` follows
    the `followers` and the private likers, not the others.
    """
    users = {
        'pub': make_user('pub'),
        'fol': make_user('fol', likes_visibility=FOLLOWERS),
        'pri': make_user('pri', likes_visibility=PRIVATE),
        'locked': make_user('locked', is_private=True),
        'hidden': make_user('hidden', is_private=True),
    }
    for user in users.values():
        Like.objects.create(user=user, post=post)
    follow(bob, users['fol'])
    follow(bob, users['locked'])
    return users


def test_likers_list_follows_the_settings(api_client, make_user, bob, post, likers):
    url = f'/api/v1/posts/{post.pk}/likes/'

    assert sorted(usernames(api_client.get(url))) == ['pub']
    assert sorted(usernames(client_for(api_client, bob).get(url))) == ['fol', 'locked', 'pub']
    # Everyone sees their own like.
    assert 'pri' in usernames(client_for(api_client, likers['pri']).get(url))
    # The counter counts everyone.
    assert api_client.get(f'/api/v1/posts/{post.pk}/').json()['likes_count'] == 5


def test_likers_of_a_hidden_post(api_client, make_user):
    secret = Post.objects.create(author=make_user('carol', is_private=True), title='Secret')
    assert api_client.get(f'/api/v1/posts/{secret.pk}/likes/').status_code == 404


def test_the_setting_applies_to_old_likes(api_client, post, likers):
    url = f'/api/v1/posts/{post.pk}/likes/'
    likers['pub'].likes_visibility = PRIVATE
    likers['pub'].save()
    assert usernames(api_client.get(url)) == []


def test_banned_likers_are_hidden(api_client, post, likers):
    likers['pub'].is_banned = True
    likers['pub'].save()
    assert usernames(api_client.get(f'/api/v1/posts/{post.pk}/likes/')) == []


# --- Profile tabs (LIKE-03, REPOST-02) ----------------------------------------


def test_likes_tab(api_client, make_user, alice, bob, post):
    older = Post.objects.create(author=alice, title='Older')
    Like.objects.create(user=bob, post=post)
    Like.objects.create(user=bob, post=older)  # liked last: comes first

    response = api_client.get('/api/v1/users/bob/likes/')
    assert keys(response) == [f'p{older.pk}', f'p{post.pk}']
    assert response.json()['results'][0]['reposted_by'] is None


def test_likes_tab_hidden_by_the_owner(api_client, make_user, bob, post):
    Like.objects.create(user=bob, post=post)
    bob.likes_visibility = FOLLOWERS
    bob.save()
    fan = make_user('fan')

    response = api_client.get('/api/v1/users/bob/likes/')
    assert response.status_code == 403
    assert response.json()['error']['code'] == 'hidden_by_owner'
    assert api_client.get('/api/v1/users/bob/').json()['can_see_likes'] is False

    follow(fan, bob)
    client = client_for(api_client, fan)
    assert client.get('/api/v1/users/bob/likes/').status_code == 200
    assert client.get('/api/v1/users/bob/').json()['can_see_likes'] is True


def test_likes_tab_skips_posts_the_viewer_cannot_see(api_client, make_user, bob, post):
    carol = make_user('carol', is_private=True)
    secret = Post.objects.create(author=carol, title='Secret')
    follow(bob, carol)
    Like.objects.create(user=bob, post=secret)
    Like.objects.create(user=bob, post=post)

    assert keys(api_client.get('/api/v1/users/bob/likes/')) == [f'p{post.pk}']
    assert len(keys(client_for(api_client, bob).get('/api/v1/users/bob/likes/'))) == 2


def test_likes_tab_of_a_private_account(api_client, make_user, post):
    carol = make_user('carol', is_private=True)
    Like.objects.create(user=carol, post=post)
    response = api_client.get('/api/v1/users/carol/likes/')
    assert response.status_code == 403
    assert response.json()['error']['code'] == 'private_account'


def test_reposts_tab(api_client, alice, bob, post):
    Repost.objects.create(user=bob, post=post)

    response = api_client.get('/api/v1/users/bob/reposts/')
    [item] = response.json()['results']
    assert item['key'] == f'r{post.pk}-{bob.pk}'
    assert item['post']['id'] == post.pk
    assert item['reposted_by']['username'] == 'bob'

    # REPOST-04: the repost goes when the author turns private.
    alice.is_private = True
    alice.save()
    assert keys(api_client.get('/api/v1/users/bob/reposts/')) == []


def test_reposts_tab_hidden_by_the_owner(api_client, bob, post):
    Repost.objects.create(user=bob, post=post)
    bob.reposts_visibility = PRIVATE
    bob.save()

    assert api_client.get('/api/v1/users/bob/reposts/').status_code == 403
    assert len(keys(client_for(api_client, bob).get('/api/v1/users/bob/reposts/'))) == 1


# --- Following feed with reposts (FEED-01, REPOST-02) -------------------------


def at(minutes_ago):
    return timezone.now() - timedelta(minutes=minutes_ago)


def test_following_feed_shows_reposts(api_client, make_user, alice, bob):
    reader = make_user('reader')
    stranger = make_user('stranger')
    follow(reader, bob)
    old = Post.objects.create(author=stranger, title='Old')
    own = Post.objects.create(author=bob, title='Bob')
    Post.objects.filter(pk=old.pk).update(created_at=at(60))
    Post.objects.filter(pk=own.pk).update(created_at=at(30))
    repost = Repost.objects.create(user=bob, post=old)
    Repost.objects.filter(pk=repost.pk).update(created_at=at(10))
    # Reposting one's own post doesn't add an entry.
    Repost.objects.create(user=bob, post=own)

    response = client_for(api_client, reader).get(FOLLOWING)
    assert keys(response) == [f'r{old.pk}-{bob.pk}', f'p{own.pk}']
    first = response.json()['results'][0]
    assert first['reposted_by']['username'] == 'bob'
    assert first['post']['author']['username'] == 'stranger'
    assert first['post']['reposts_count'] == 1


def test_following_feed_hides_reposts_by_setting(api_client, make_user, bob, post):
    reader = make_user('reader')
    follow(reader, bob)
    Repost.objects.create(user=bob, post=post)
    client = client_for(api_client, reader)

    bob.reposts_visibility = FOLLOWERS
    bob.save()
    assert keys(client.get(FOLLOWING)) == [f'r{post.pk}-{bob.pk}']

    bob.reposts_visibility = PRIVATE
    bob.save()
    assert keys(client.get(FOLLOWING)) == []

    # Their own private reposts stay in their own feed.
    assert f'r{post.pk}-{bob.pk}' in keys(client_for(api_client, bob).get(FOLLOWING))


def test_following_feed_drops_reposts_of_deleted_posts(api_client, make_user, alice, bob, post):
    reader = make_user('reader')
    follow(reader, bob)
    client_for(api_client, bob).post(f'/api/v1/posts/{post.pk}/repost/')
    client_for(api_client, alice).delete(f'/api/v1/posts/{post.pk}/')

    assert keys(client_for(api_client, reader).get(FOLLOWING)) == []


def test_following_feed_pages(api_client, make_user, alice, bob):
    """Posts and reposts with the same dates: no entry skipped or repeated across pages."""
    reader = make_user('reader')
    follow(reader, alice)
    follow(reader, bob)
    same = at(5)
    for i in range(7):
        post = Post.objects.create(author=alice, title=f'Post {i}')
        Post.objects.filter(pk=post.pk).update(created_at=same)
        repost = Repost.objects.create(user=bob, post=post)
        Repost.objects.filter(pk=repost.pk).update(created_at=same if i % 2 else at(i))

    client = client_for(api_client, reader)
    seen, url = [], f'{FOLLOWING}?page_size=3'
    while url:
        body = client.get(url).json()
        seen += [item['key'] for item in body['results']]
        url = body['next']

    assert len(seen) == 14
    assert len(set(seen)) == 14


def test_following_feed_rejects_a_broken_cursor(api_client, bob):
    response = client_for(api_client, bob).get(f'{FOLLOWING}?cursor=nope')
    assert response.status_code == 404


def test_following_feed_queries_do_not_grow(
    api_client, make_user, alice, bob, django_assert_max_num_queries
):
    reader = make_user('reader')
    follow(reader, alice)
    follow(reader, bob)
    for i in range(10):
        post = Post.objects.create(author=alice, title=f'Post {i}')
        Repost.objects.create(user=bob, post=post)
        Like.objects.create(user=bob, post=post)

    client = client_for(api_client, reader)
    with django_assert_max_num_queries(10):
        assert len(keys(client.get(FOLLOWING))) == 20
