"""Persistent notifications: creation by notify(), deduplication, API (NOTIF-01 to NOTIF-04)."""

import pytest
from django.utils import timezone

from posts.models import Like, Post
from realtime import events
from realtime.notifications import NotificationType, notify

from .models import Notification

pytestmark = pytest.mark.django_db


@pytest.fixture
def sent(monkeypatch):
    """Records what send_to_users() pushes, as (user_id, type, data), without waiting."""
    recorded = []

    def record(user_ids, event_type, data):
        recorded.extend((user_id, event_type, data) for user_id in user_ids)

    monkeypatch.setattr(events, '_dispatch', record)
    monkeypatch.setattr(events, 'run_on_commit', lambda func, *args: func(*args))
    return recorded


@pytest.fixture
def alice(make_user):
    return make_user('alice')


@pytest.fixture
def bob(make_user):
    return make_user('bob')


@pytest.fixture
def client(api_client, alice):
    api_client.force_authenticate(alice)
    return api_client


# --- notify() ---------------------------------------------------------------------


def test_notify_stores_the_notification_and_pushes_its_id(alice, bob, sent):
    post = Post.objects.create(author=alice, title='Hello')
    notify(alice.pk, NotificationType.LIKE, actor=bob, post=post)

    notification = Notification.objects.get()
    assert (notification.recipient, notification.actor, notification.post) == (alice, bob, post)
    [(recipient, event_type, data)] = sent
    assert (recipient, event_type) == (alice.pk, 'notif.new')
    assert data['id'] == notification.pk
    assert data['is_read'] is False


def test_like_unlike_like_notifies_once(alice, bob, sent, django_capture_on_commit_callbacks):
    post = Post.objects.create(author=alice, title='Hello')
    for _ in range(2):
        with django_capture_on_commit_callbacks(execute=True):
            like = Like.objects.create(user=bob, post=post)
        like.delete()

    assert Notification.objects.count() == 1
    assert [t for _, t, _ in sent if t == 'notif.new'] == ['notif.new']


def test_notifications_without_actor_may_repeat(alice, sent):
    notify(alice.pk, NotificationType.ROLE_CHANGED, extra={'role': 'admin'})
    notify(alice.pk, NotificationType.ROLE_CHANGED, extra={'role': 'user'})
    assert Notification.objects.count() == 2
    assert [data['role'] for _, _, data in sent] == ['admin', 'user']


def test_no_self_notification(alice, sent):
    notify(alice.pk, NotificationType.FOLLOW, actor=alice)
    assert not Notification.objects.exists()
    assert sent == []


# --- API --------------------------------------------------------------------------


def test_list_is_reserved_to_logged_in_users(api_client):
    assert api_client.get('/api/v1/notifications/').status_code in (401, 403)


def test_list_shows_only_my_notifications(client, alice, bob, sent):
    notify(alice.pk, NotificationType.FOLLOW, actor=bob)
    notify(bob.pk, NotificationType.FOLLOW, actor=alice)

    response = client.get('/api/v1/notifications/')
    assert response.status_code == 200
    [notif] = response.json()['results']
    assert notif['type'] == 'follow'
    assert notif['actor']['username'] == 'bob'


def test_notifications_about_a_deleted_post_disappear(client, alice, bob, sent):
    """NOTIF-04, except post_removed which is about the deletion itself."""
    post = Post.objects.create(author=alice, title='Hello')
    notify(alice.pk, NotificationType.LIKE, actor=bob, post=post)
    notify(alice.pk, NotificationType.POST_REMOVED, post=post)
    Post.objects.filter(pk=post.pk).update(deleted_at=timezone.now())

    types = [n['type'] for n in client.get('/api/v1/notifications/').json()['results']]
    assert types == ['post_removed']
    assert client.get('/api/v1/notifications/unread-count/').json() == {'unread_count': 1}


def test_deleted_actor_takes_its_notifications_away(alice, bob, sent):
    notify(alice.pk, NotificationType.FOLLOW, actor=bob)
    bob.delete()
    assert not Notification.objects.exists()


def test_mark_one_as_read(client, alice, bob, sent):
    notify(alice.pk, NotificationType.FOLLOW, actor=bob)
    notify(alice.pk, NotificationType.ROLE_CHANGED, extra={'role': 'admin'})
    notification = Notification.objects.get(type=NotificationType.FOLLOW)
    sent.clear()

    response = client.post(f'/api/v1/notifications/{notification.pk}/read/')
    assert response.status_code == 204
    notification.refresh_from_db()
    assert notification.is_read
    assert sent == [(alice.pk, 'notif.read', {'id': notification.pk, 'unread_count': 1})]


def test_cannot_mark_someone_elses_notification(client, alice, bob, sent):
    notify(bob.pk, NotificationType.FOLLOW, actor=alice)
    notification = Notification.objects.get()
    assert client.post(f'/api/v1/notifications/{notification.pk}/read/').status_code == 404
    assert not Notification.objects.get().is_read


def test_mark_all_as_read(client, alice, bob, make_user, sent):
    notify(alice.pk, NotificationType.FOLLOW, actor=bob)
    notify(alice.pk, NotificationType.FOLLOW, actor=make_user('charlie'))
    notify(bob.pk, NotificationType.FOLLOW, actor=alice)
    sent.clear()

    assert client.post('/api/v1/notifications/read-all/').status_code == 204
    assert client.get('/api/v1/notifications/unread-count/').json() == {'unread_count': 0}
    assert Notification.objects.filter(recipient=bob, read_at__isnull=True).count() == 1
    assert sent == [(alice.pk, 'notif.read', {'id': None, 'unread_count': 0})]
