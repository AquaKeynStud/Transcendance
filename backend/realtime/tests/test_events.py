"""Events pushed when the REST side changes the data (realtime/signals.py, handlers.py)."""

import pytest

from accounts.models import User
from posts.models import Like, Mention, Post, Repost
from realtime import events, sessions
from social.models import Follow

pytestmark = pytest.mark.django_db

ACCEPTED = Follow.Status.ACCEPTED
PENDING = Follow.Status.PENDING


@pytest.fixture
def on_commit(django_capture_on_commit_callbacks):
    """Runs the after-commit callbacks at the end of the block, as a real commit would."""
    return lambda: django_capture_on_commit_callbacks(execute=True)


def notifs(sent, user_id=None):
    return [
        data
        for recipient, event_type, data in sent
        if event_type == 'notif.new' and (user_id is None or recipient == user_id)
    ]


def of_type(sent, event_type):
    return [(recipient, data) for recipient, t, data in sent if t == event_type]


# --- Abonnements ----------------------------------------------------------------


def test_follow_of_a_public_account(make_user, sent_events, on_commit):
    alice, dave = make_user('alice'), make_user('dave')
    with on_commit():
        Follow.objects.create(follower=dave, followed=alice, status=ACCEPTED)

    [notif] = notifs(sent_events, alice.id)
    assert notif['type'] == 'follow'
    assert notif['actor'] == {
        'id': dave.id,
        'username': 'dave',
        'display_name': '',
        'avatar': None,
    }
    assert notif['post'] is None
    assert notif['is_read'] is False
    assert notif['created_at'].endswith('Z')


def test_follow_request_then_acceptance(make_user, sent_events, on_commit):
    bob, dave = make_user('bob', is_private=True), make_user('dave')
    with on_commit():
        follow = Follow.objects.create(follower=dave, followed=bob, status=PENDING)
    assert [n['type'] for n in notifs(sent_events)] == ['follow_request']
    sent_events.clear()

    with on_commit():
        follow.status = ACCEPTED
        follow.save()
    [notif] = notifs(sent_events, dave.id)
    assert notif['type'] == 'follow_accepted'
    assert notif['actor']['id'] == bob.id


def test_saving_an_accepted_follow_again_sends_nothing(make_user, sent_events, on_commit):
    alice, dave = make_user('alice'), make_user('dave')
    follow = Follow.objects.create(follower=dave, followed=alice, status=ACCEPTED)
    follow = Follow.objects.get(pk=follow.pk)
    with on_commit():
        follow.save()
    assert sent_events == []


def test_becoming_friends_shares_the_presence(make_user, sent_events, on_commit, fake_redis):
    alice, dave = make_user('alice'), make_user('dave')
    Follow.objects.create(follower=alice, followed=dave, status=ACCEPTED)
    with on_commit():
        Follow.objects.create(follower=dave, followed=alice, status=ACCEPTED)

    updates = of_type(sent_events, 'presence.update')
    assert sorted(updates, key=lambda u: u[0]) == [
        (alice.id, {'user_id': dave.id, 'is_online': False}),
        (dave.id, {'user_id': alice.id, 'is_online': False}),
    ]


def test_banned_follower_triggers_nothing(make_user, sent_events, on_commit):
    alice, mallory = make_user('alice'), make_user('mallory', is_banned=True)
    with on_commit():
        Follow.objects.create(follower=mallory, followed=alice, status=ACCEPTED)
    assert sent_events == []


# --- Posts, réponses, mentions ----------------------------------------------------


def test_new_post_ticks_the_feed_of_accepted_followers(make_user, sent_events, on_commit):
    bob, alice, dave = make_user('bob', is_private=True), make_user('alice'), make_user('dave')
    Follow.objects.create(follower=alice, followed=bob, status=ACCEPTED)
    Follow.objects.create(follower=dave, followed=bob, status=PENDING)

    with on_commit():
        post = Post.objects.create(author=bob, title='Hello')

    assert of_type(sent_events, 'feed.new_posts') == [
        (alice.id, {'post_id': post.id, 'author_id': bob.id, 'reposted_by_id': None})
    ]


def test_reply_notifies_the_parent_author(make_user, sent_events, on_commit):
    alice, dave = make_user('alice'), make_user('dave')
    parent = Post.objects.create(author=alice, title='Question')
    with on_commit():
        reply = Post.objects.create(author=dave, is_reply=True, parent=parent, content='Answer')

    [notif] = notifs(sent_events, alice.id)
    assert notif['type'] == 'reply'
    assert notif['post'] == {'id': reply.id, 'title': None, 'is_reply': True}
    assert of_type(sent_events, 'feed.new_posts') == []


def test_no_reply_notification_for_self_or_invisible_reply(make_user, sent_events, on_commit):
    alice, bob = make_user('alice'), make_user('bob', is_private=True)
    parent = Post.objects.create(author=alice, title='Question')
    with on_commit():
        Post.objects.create(author=alice, is_reply=True, parent=parent, content='Self')
        # bob is private and alice doesn't follow him: she can't see his reply.
        Post.objects.create(author=bob, is_reply=True, parent=parent, content='Hidden')
    assert notifs(sent_events) == []


def test_mention_rules(make_user, sent_events, on_commit):
    bob = make_user('bob', is_private=True)
    alice, dave = make_user('alice'), make_user('dave')
    Follow.objects.create(follower=alice, followed=bob, status=ACCEPTED)

    with on_commit():
        post = Post.objects.create(author=bob, title='Hi @alice @dave @bob')
        Mention.objects.create(post=post, user=alice)
        Mention.objects.create(post=post, user=dave)  # can't see bob's private post
        Mention.objects.create(post=post, user=bob)  # self-mention

    assert [(n['type'], n['post']['id']) for n in notifs(sent_events)] == [('mention', post.id)]
    assert notifs(sent_events, alice.id)


def test_moderation_removal_notifies_the_author(make_user, sent_events, on_commit):
    from django.utils import timezone

    alice = make_user('alice')
    post = Post.objects.create(author=alice, title='Bad')
    post = Post.objects.get(pk=post.pk)
    with on_commit():
        post.title, post.content = '', ''
        post.deleted_at = timezone.now()
        post.deleted_by_admin = True
        post.save()

    [notif] = notifs(sent_events, alice.id)
    assert notif['type'] == 'post_removed'
    assert notif['post']['id'] == post.id
    assert notif['actor'] is None


# --- Likes et republications ------------------------------------------------------


@pytest.mark.parametrize(
    ('visibility', 'author_follows_liker', 'notified'),
    [
        (User.Visibility.PUBLIC, False, True),
        (User.Visibility.FOLLOWERS, False, False),
        (User.Visibility.FOLLOWERS, True, True),
        (User.Visibility.PRIVATE, True, False),
    ],
)
def test_like_notification_follows_the_likes_visibility(
    make_user, sent_events, on_commit, visibility, author_follows_liker, notified
):
    alice = make_user('alice')
    dave = make_user('dave', likes_visibility=visibility)
    if author_follows_liker:
        Follow.objects.create(follower=alice, followed=dave, status=ACCEPTED)
    post = Post.objects.create(author=alice, title='Nice')

    with on_commit():
        Like.objects.create(user=dave, post=post)

    assert [n['type'] for n in notifs(sent_events, alice.id)] == (['like'] if notified else [])


def test_self_like_sends_nothing(make_user, sent_events, on_commit):
    alice = make_user('alice')
    post = Post.objects.create(author=alice, title='Me')
    with on_commit():
        Like.objects.create(user=alice, post=post)
    assert sent_events == []


def test_repost_notifies_the_author_and_ticks_followers_feeds(make_user, sent_events, on_commit):
    alice, dave, erin = make_user('alice'), make_user('dave'), make_user('erin')
    Follow.objects.create(follower=erin, followed=dave, status=ACCEPTED)
    Follow.objects.create(follower=alice, followed=dave, status=ACCEPTED)  # author: no feed tick
    post = Post.objects.create(author=alice, title='Share me')

    with on_commit():
        Repost.objects.create(user=dave, post=post)

    assert [n['type'] for n in notifs(sent_events, alice.id)] == ['repost']
    assert of_type(sent_events, 'feed.new_posts') == [
        (erin.id, {'post_id': post.id, 'author_id': alice.id, 'reposted_by_id': dave.id})
    ]


def test_private_reposts_stay_out_of_the_feeds(make_user, sent_events, on_commit):
    alice = make_user('alice')
    dave = make_user('dave', reposts_visibility=User.Visibility.PRIVATE)
    erin = make_user('erin')
    Follow.objects.create(follower=erin, followed=dave, status=ACCEPTED)
    post = Post.objects.create(author=alice, title='Share me')

    with on_commit():
        Repost.objects.create(user=dave, post=post)
    assert sent_events == []


# --- Comptes ----------------------------------------------------------------------


@pytest.fixture
def revoked(monkeypatch):
    calls = []
    monkeypatch.setattr(
        sessions, '_send_revoke', lambda group, reason: calls.append((group, reason))
    )
    return calls


def test_role_change_is_notified(make_user, sent_events, on_commit):
    dave = make_user('dave')
    dave = User.objects.get(pk=dave.pk)
    with on_commit():
        dave.role = User.Role.ADMIN
        dave.save(update_fields=['role'])

    [notif] = notifs(sent_events, dave.id)
    assert notif['type'] == 'role_changed'
    assert notif['role'] == 'admin'


def test_ban_revokes_once(make_user, revoked, on_commit):
    dave = User.objects.get(pk=make_user('dave').pk)
    with on_commit():
        dave.is_banned = True
        dave.save()
    assert revoked == [(f'user_{dave.id}', 'banned')]

    # Editing an already banned user does not revoke again.
    with on_commit():
        dave.ban_reason = 'Updated reason'
        dave.save()
    assert len(revoked) == 1


def test_ban_is_detected_on_deferred_instances(make_user, revoked, on_commit):
    dave = User.objects.only('id').get(pk=make_user('dave').pk)
    with on_commit():
        dave.is_banned = True
        dave.save(update_fields=['is_banned'])
    assert revoked == [(f'user_{dave.id}', 'banned')]


def test_nothing_is_sent_if_the_transaction_rolls_back(make_user, sent_events, on_commit):
    from django.db import transaction

    alice, dave = make_user('alice'), make_user('dave')
    with on_commit(), pytest.raises(RuntimeError), transaction.atomic():
        Follow.objects.create(follower=dave, followed=alice, status=ACCEPTED)
        raise RuntimeError
    assert sent_events == []


def test_a_realtime_failure_never_breaks_the_request(make_user, monkeypatch, on_commit):
    def broken(*args):
        raise ConnectionError('redis is down')

    monkeypatch.setattr(events, '_dispatch', broken)
    alice, dave = make_user('alice'), make_user('dave')
    with on_commit():
        Follow.objects.create(follower=dave, followed=alice, status=ACCEPTED)
    assert Follow.objects.filter(follower=dave, followed=alice).exists()
