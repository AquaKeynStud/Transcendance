from types import SimpleNamespace

import fakeredis
import pytest
from channels.layers import channel_layers
from channels.routing import URLRouter
from channels.testing import WebsocketCommunicator

from realtime import events, presence
from realtime.routing import websocket_urlpatterns
from social.models import Follow


@pytest.fixture(autouse=True)
def fake_redis(monkeypatch):
    """Presence runs against an in-memory Redis shared by the sync and async clients."""
    server = fakeredis.FakeServer()
    monkeypatch.setattr(
        presence, '_redis_client', fakeredis.FakeAsyncRedis(server=server, decode_responses=True)
    )
    sync_client = fakeredis.FakeRedis(server=server, decode_responses=True)
    monkeypatch.setattr(presence, '_sync_redis_client', sync_client)
    return sync_client


@pytest.fixture(autouse=True)
def fresh_channel_layer():
    """A new in-memory channel layer per test (each async test has its own event loop)."""
    channel_layers.backends.clear()
    yield
    channel_layers.backends.clear()


@pytest.fixture
def sent_events(monkeypatch):
    """Records what send_to_users() pushes, as (user_id, type, data) tuples."""
    sent = []

    def record(user_ids, event_type, data):
        sent.extend((user_id, event_type, data) for user_id in user_ids)

    monkeypatch.setattr(events, '_dispatch', record)
    return sent


@pytest.fixture
def users(make_user):
    """alice and bob are friends (mutual follow), charlie only follows alice."""
    alice = make_user('alice')
    bob = make_user('bob')
    charlie = make_user('charlie')
    Follow.objects.bulk_create(
        [
            Follow(follower=alice, followed=bob, status=Follow.Status.ACCEPTED),
            Follow(follower=bob, followed=alice, status=Follow.Status.ACCEPTED),
            Follow(follower=charlie, followed=alice, status=Follow.Status.ACCEPTED),
        ]
    )
    return SimpleNamespace(alice=alice, bob=bob, charlie=charlie)


def make_communicator(user, session_key=None):
    """A WebSocket client on /ws/, already authenticated as `user` (no cookie needed)."""
    communicator = WebsocketCommunicator(URLRouter(websocket_urlpatterns), '/ws/')
    communicator.scope['user'] = user
    if session_key:
        communicator.scope['session'] = SimpleNamespace(session_key=session_key)
    return communicator


async def open_socket(user, session_key=None):
    """Connects and consumes the two greeting events. Returns (communicator, snapshot)."""
    communicator = make_communicator(user, session_key)
    connected, _ = await communicator.connect()
    assert connected
    assert await communicator.receive_json_from() == {
        'type': 'connection.established',
        'data': {'status': 'ok'},
    }
    snapshot = await communicator.receive_json_from()
    assert snapshot['type'] == 'presence.snapshot'
    return communicator, snapshot['data']
