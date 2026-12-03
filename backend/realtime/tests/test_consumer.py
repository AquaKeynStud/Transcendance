import pytest
from channels.db import database_sync_to_async
from channels.testing import WebsocketCommunicator
from django.contrib.auth import logout
from django.contrib.auth.models import AnonymousUser
from django.contrib.sessions.backends.db import SessionStore
from django.test import Client, RequestFactory

from realtime import presence

from .conftest import make_communicator, open_socket

pytestmark = [pytest.mark.asyncio, pytest.mark.django_db(transaction=True)]


async def expect_close(communicator, code):
    assert await communicator.receive_output() == {'type': 'websocket.close', 'code': code}


# --- Connexion ------------------------------------------------------------------


async def test_anonymous_socket_is_closed_with_4001():
    communicator = make_communicator(AnonymousUser())
    connected, _ = await communicator.connect()
    assert connected
    await expect_close(communicator, 4001)


async def test_banned_user_socket_is_closed_with_4003(make_user):
    banned = await database_sync_to_async(make_user)('mallory', is_banned=True)
    communicator = make_communicator(banned)
    await communicator.connect()
    await expect_close(communicator, 4003)


async def test_greeting_then_ping_pong(users):
    communicator, snapshot = await open_socket(users.alice)
    assert snapshot == {'online_user_ids': []}

    await communicator.send_json_to({'type': 'ping', 'data': {}})
    assert await communicator.receive_json_from() == {'type': 'pong', 'data': {}}
    await communicator.disconnect()


@pytest.mark.parametrize(
    ('text', 'code'),
    [('nope', 'invalid_json'), ('[1]', 'invalid_format'), ('"ping"', 'invalid_format')],
)
async def test_bad_client_messages_get_an_error(users, text, code):
    communicator, _ = await open_socket(users.alice)
    await communicator.send_to(text_data=text)
    event = await communicator.receive_json_from()
    assert event['type'] == 'error'
    assert event['data']['code'] == code
    await communicator.disconnect()


async def test_unknown_event_type_gets_an_error(users):
    communicator, _ = await open_socket(users.alice)
    await communicator.send_json_to({'type': 'dm.send', 'data': {}})
    event = await communicator.receive_json_from()
    assert event['data']['code'] == 'unknown_event_type'
    await communicator.disconnect()


async def test_real_session_cookie_and_origin_check(users):
    """Through the real ASGI app: session cookie auth and Origin validation."""
    from transcendance.asgi import application

    client = Client()
    await database_sync_to_async(client.force_login)(users.alice)
    cookie = f'sessionid={client.cookies["sessionid"].value}'.encode()

    good = WebsocketCommunicator(
        application, '/ws/', headers=[(b'cookie', cookie), (b'origin', b'http://testserver')]
    )
    connected, _ = await good.connect()
    assert connected
    assert (await good.receive_json_from())['type'] == 'connection.established'
    await good.disconnect()

    evil = WebsocketCommunicator(
        application, '/ws/', headers=[(b'cookie', cookie), (b'origin', b'http://evil.example')]
    )
    connected, _ = await evil.connect()
    assert not connected


# --- Présence -------------------------------------------------------------------


async def test_friends_see_each_other_come_and_go(users):
    alice, _ = await open_socket(users.alice)
    charlie, _ = await open_socket(users.charlie)  # follows alice, not a friend

    bob, bob_snapshot = await open_socket(users.bob)
    assert bob_snapshot == {'online_user_ids': [users.alice.id]}
    assert await alice.receive_json_from() == {
        'type': 'presence.update',
        'data': {'user_id': users.bob.id, 'is_online': True},
    }

    await bob.disconnect()
    assert await alice.receive_json_from() == {
        'type': 'presence.update',
        'data': {'user_id': users.bob.id, 'is_online': False},
    }
    assert await charlie.receive_nothing()

    await users.bob.arefresh_from_db()
    assert users.bob.last_seen is not None
    await alice.disconnect()
    await charlie.disconnect()


async def test_second_tab_does_not_resend_presence(users):
    alice, _ = await open_socket(users.alice)
    bob_tab1, _ = await open_socket(users.bob)
    await alice.receive_json_from()  # bob online

    bob_tab2, _ = await open_socket(users.bob)
    await bob_tab1.disconnect()
    assert await alice.receive_nothing()
    assert await presence.is_user_online(users.bob.id)

    await bob_tab2.disconnect()
    assert (await alice.receive_json_from())['data'] == {
        'user_id': users.bob.id,
        'is_online': False,
    }
    await alice.disconnect()


# --- Révocation -----------------------------------------------------------------


def _ban(user_id):
    from accounts.models import User

    user = User.objects.get(pk=user_id)
    user.is_banned = True
    user.ban_reason = 'Spam'
    user.save()


async def test_ban_closes_every_socket_of_the_user(users):
    tab1, _ = await open_socket(users.charlie)
    tab2, _ = await open_socket(users.charlie)

    await database_sync_to_async(_ban)(users.charlie.id)

    for tab in (tab1, tab2):
        assert await tab.receive_json_from() == {
            'type': 'session.revoked',
            'data': {'reason': 'banned'},
        }
        await expect_close(tab, 4003)


async def test_account_deletion_closes_the_sockets(users):
    socket, _ = await open_socket(users.charlie)
    await database_sync_to_async(users.charlie.delete)()

    assert (await socket.receive_json_from())['data'] == {'reason': 'account_deleted'}
    await expect_close(socket, 4001)


def _logout(user, session_key):
    request = RequestFactory().post('/api/v1/auth/logout/')
    request.session = SessionStore(session_key=session_key)
    request.user = user
    logout(request)


async def test_logout_closes_only_the_sockets_of_that_session(users):
    this_device, _ = await open_socket(users.charlie, session_key='a' * 32)
    other_device, _ = await open_socket(users.charlie, session_key='b' * 32)

    await database_sync_to_async(_logout)(users.charlie, 'a' * 32)

    assert (await this_device.receive_json_from())['data'] == {'reason': 'logged_out'}
    await expect_close(this_device, 4001)
    assert await other_device.receive_nothing()
    await other_device.disconnect()


async def test_events_reach_the_client(users):
    """A REST-side send_to_users() reaches every open tab of the recipient."""
    from realtime.events import send_to_users

    socket, _ = await open_socket(users.alice)
    await database_sync_to_async(send_to_users)([users.alice.id], 'notif.new', {'type': 'x'})
    assert await socket.receive_json_from() == {'type': 'notif.new', 'data': {'type': 'x'}}
    await socket.disconnect()
