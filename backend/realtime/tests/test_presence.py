import time
from types import SimpleNamespace

import pytest

from realtime import presence


def shift_clock(monkeypatch, seconds):
    now = time.time() + seconds
    monkeypatch.setattr(presence, 'time', SimpleNamespace(time=lambda: now))


@pytest.mark.asyncio
async def test_first_connection_goes_online_and_last_goes_offline():
    assert await presence.mark_user_connected(1, 'tab-a') is True
    assert await presence.mark_user_connected(1, 'tab-b') is False
    assert await presence.is_user_online(1)

    assert await presence.mark_user_disconnected(1, 'tab-a') is False
    assert await presence.is_user_online(1)
    assert await presence.mark_user_disconnected(1, 'tab-b') is True
    assert not await presence.is_user_online(1)


@pytest.mark.asyncio
async def test_disconnect_of_an_unknown_connection_is_not_a_transition():
    assert await presence.mark_user_disconnected(1, 'never-seen') is False


@pytest.mark.asyncio
async def test_connections_expire_without_ping(monkeypatch):
    await presence.mark_user_connected(1, 'tab-a')
    shift_clock(monkeypatch, presence.PRESENCE_TTL_SECONDS + 1)
    assert not await presence.is_user_online(1)


@pytest.mark.asyncio
async def test_ping_after_expiry_brings_the_user_back_online(monkeypatch):
    await presence.mark_user_connected(1, 'tab-a')
    shift_clock(monkeypatch, presence.PRESENCE_TTL_SECONDS + 1)

    assert await presence.mark_user_connected(1, 'tab-a') is True
    assert await presence.is_user_online(1)


@pytest.mark.asyncio
async def test_ping_keeps_a_connection_alive(monkeypatch):
    await presence.mark_user_connected(1, 'tab-a')
    shift_clock(monkeypatch, presence.PRESENCE_TTL_SECONDS - 10)
    assert await presence.mark_user_connected(1, 'tab-a') is False

    shift_clock(monkeypatch, presence.PRESENCE_TTL_SECONDS + 30)
    assert await presence.is_user_online(1)


@pytest.mark.asyncio
async def test_online_ids_async_and_sync():
    await presence.mark_user_connected(1, 'tab-a')
    await presence.mark_user_connected(3, 'tab-c')

    assert await presence.get_online_user_ids([1, 2, 3]) == {1, 3}
    assert presence.get_online_user_ids_sync([1, 2, 3]) == {1, 3}
    assert presence.get_online_user_ids_sync([]) == set()


def test_sync_lookup_survives_a_redis_outage(monkeypatch):
    class BrokenRedis:
        def pipeline(self, **kwargs):
            raise presence.redis.ConnectionError('down')

    monkeypatch.setattr(presence, '_sync_redis_client', BrokenRedis())
    assert presence.get_online_user_ids_sync([1]) == set()


@pytest.mark.django_db
def test_friends_are_mutual_accepted_follows(users, make_user):
    from social.models import Follow

    dave = make_user('dave')
    # Pending in one direction: not a friend.
    Follow.objects.create(follower=dave, followed=users.alice, status=Follow.Status.ACCEPTED)
    Follow.objects.create(follower=users.alice, followed=dave, status=Follow.Status.PENDING)

    assert presence.get_friend_ids_sync(users.alice.id) == [users.bob.id]
    assert presence.get_friend_ids_sync(users.charlie.id) == []
