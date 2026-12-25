import pytest
from django.core.cache import cache

from messaging.models import Conversation, Message
from realtime import events, presence
from social.models import Follow

pytestmark = pytest.mark.django_db

URL = '/api/v1/conversations'


@pytest.fixture(autouse=True)
def isolated(monkeypatch):
    cache.clear()  # compteurs anti-spam
    monkeypatch.setattr(presence, 'get_online_user_ids_sync', lambda ids: set())


@pytest.fixture
def sent(monkeypatch):
    events_sent = []
    monkeypatch.setattr(
        events,
        '_dispatch',
        lambda ids, kind, data: events_sent.extend((i, kind, data) for i in ids),
    )
    return events_sent


@pytest.fixture
def on_commit(django_capture_on_commit_callbacks):
    return lambda: django_capture_on_commit_callbacks(execute=True)


@pytest.fixture
def api(api_client):
    def as_user(user):
        api_client.force_authenticate(user)
        return api_client

    return as_user


def start(api, sender, recipient, content='salut'):
    client = api(sender)
    pk = client.post(URL, {'username': recipient.username}).data['id']
    assert client.post(f'{URL}/{pk}/messages', {'content': content}).status_code == 201
    return pk


def box(api, user, name='inbox'):
    return [c['id'] for c in api(user).get(f'{URL}?box={name}').data['results']]


@pytest.fixture
def pair(make_user):
    """alice est publique, bob est privé, sans aucun abonnement."""
    return make_user('alice'), make_user('bob', is_private=True)


def test_visitor_gets_401(api_client):
    assert api_client.get(URL).status_code == 401
    assert api_client.post(URL, {'username': 'x'}).status_code == 401


def test_message_to_a_public_account_arrives_directly(api, pair, sent, on_commit):
    alice, bob = pair
    with on_commit():
        pk = start(api, bob, alice)
    assert box(api, alice) == [pk]
    assert box(api, alice, 'requests') == []
    assert {(i, k) for i, k, _ in sent if k.startswith('dm.')} == {
        (alice.id, 'dm.message'),
        (bob.id, 'dm.message'),
    }


@pytest.mark.parametrize('bob_follows', [True, False])
def test_an_accepted_follow_in_either_direction_skips_the_request(api, pair, bob_follows):
    alice, bob = pair
    follower, followed = (bob, alice) if bob_follows else (alice, bob)
    Follow.objects.create(follower=follower, followed=followed, status='accepted')
    start(api, alice, bob)
    assert Conversation.objects.get().status == 'accepted'


def test_request_flow(api, pair, sent, on_commit):
    alice, bob = pair
    with on_commit():
        pk = start(api, alice, bob)
    assert box(api, alice) == [pk]
    assert box(api, bob) == []
    assert box(api, bob, 'requests') == [pk]
    assert api(bob).get(f'{URL}/unread').data == {'conversations': 0, 'requests': 1}
    assert (bob.id, 'dm.request') in {(i, k) for i, k, _ in sent}
    assert (bob.id, 'notif.new') in {(i, k) for i, k, _ in sent}

    reply = api(bob).post(f'{URL}/{pk}/messages', {'content': 'oui ?'})
    assert reply.status_code == 403
    assert reply.data['error']['code'] == 'request_not_accepted'
    assert api(alice).post(f'{URL}/{pk}/accept').status_code == 404

    accepted = api(bob).post(f'{URL}/{pk}/accept')
    assert accepted.data['status'] == 'accepted'
    assert box(api, bob) == [pk]
    assert api(bob).post(f'{URL}/{pk}/messages', {'content': 'oui ?'}).status_code == 201


def test_declining_deletes_without_telling_the_sender(api, pair, sent, on_commit):
    alice, bob = pair
    pk = start(api, alice, bob)
    with on_commit():
        assert api(bob).delete(f'{URL}/{pk}').status_code == 204
    assert not Conversation.objects.exists()
    assert not Message.objects.exists()
    assert sent == []


def test_an_accepted_conversation_cannot_be_deleted(api, pair):
    alice, bob = pair
    pk = start(api, bob, alice)
    assert api(alice).delete(f'{URL}/{pk}').status_code == 404


def test_a_third_party_sees_nothing(api, pair, make_user):
    alice, bob = pair
    pk = start(api, bob, alice)
    client = api(make_user('eve'))
    for path in ('', '/messages'):
        assert client.get(f'{URL}/{pk}{path}').status_code == 404
    for path in ('/read', '/accept'):
        assert client.post(f'{URL}/{pk}{path}').status_code == 404
    assert client.post(f'{URL}/{pk}/messages', {'content': 'x'}).status_code == 404
    assert client.delete(f'{URL}/{pk}').status_code == 404
    assert client.get(URL).data['results'] == []


def test_one_conversation_per_pair_and_empty_ones_stay_hidden(api, pair):
    alice, bob = pair
    first = api(alice).post(URL, {'username': 'BOB'})
    assert first.status_code == 201
    assert box(api, alice) == []
    again = api(bob).post(URL, {'username': 'alice'})
    assert again.status_code == 200
    assert again.data['id'] == first.data['id']
    # alice est publique : bob peut lui écrire directement, même si elle a ouvert avant.
    assert again.data['status'] == 'accepted'


def test_cannot_write_to_self(api, pair):
    alice, _bob = pair
    assert api(alice).post(URL, {'username': 'alice'}).status_code == 400


def test_banned_accounts_are_hidden_and_blocked(api, pair):
    alice, bob = pair
    pk = start(api, bob, alice)
    bob.is_banned = True
    bob.save()
    assert box(api, alice) == []
    assert api(alice).post(f'{URL}/{pk}/messages', {'content': 'x'}).status_code == 404
    assert api(alice).post(URL, {'username': 'bob'}).status_code == 404
    assert api(bob).get(URL).status_code == 403


@pytest.mark.parametrize('content', ['', '   ', 'x' * 1001, 'a\x00b'])
def test_invalid_content(api, pair, content):
    alice, bob = pair
    pk = api(bob).post(URL, {'username': 'alice'}).data['id']
    response = api(bob).post(f'{URL}/{pk}/messages', {'content': content})
    assert response.status_code == 400
    assert 'content' in response.data['error']['fields']


def test_unread_and_read(api, pair):
    alice, bob = pair
    pk = start(api, bob, alice)
    assert api(alice).get(f'{URL}/unread').data == {'conversations': 1, 'requests': 0}
    assert api(alice).get(URL).data['results'][0]['unread_count'] == 1
    assert api(bob).get(f'{URL}/unread').data['conversations'] == 0
    assert api(alice).post(f'{URL}/{pk}/read').status_code == 204
    assert api(alice).get(f'{URL}/unread').data['conversations'] == 0


def test_history_is_paginated_from_the_newest(api, pair):
    alice, bob = pair
    pk = start(api, bob, alice, 'm0')
    for i in range(1, 25):
        api(bob).post(f'{URL}/{pk}/messages', {'content': f'm{i}'})
    page = api(alice).get(f'{URL}/{pk}/messages').data
    assert [m['content'] for m in page['results']][:2] == ['m24', 'm23']
    older = api(alice).get(page['next']).data
    assert [m['content'] for m in older['results']] == ['m4', 'm3', 'm2', 'm1', 'm0']


def test_spam_is_throttled(api, pair):
    alice, bob = pair
    pk = start(api, bob, alice)
    codes = [api(bob).post(f'{URL}/{pk}/messages', {'content': 'x'}).status_code for _ in range(31)]
    assert 429 in codes


def test_presence_audience_includes_accepted_partners_only(api, pair, make_user):
    alice, bob = pair
    carol = make_user('carol', is_private=True)
    start(api, bob, alice)
    start(api, alice, carol)  # demande en attente
    assert presence.get_presence_audience_sync(alice.id) == [bob.id]
