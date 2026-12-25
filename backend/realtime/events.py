"""
Types d'événements WebSocket et envoi vers les clients (contrat : docs/ws-events.md).

Le code REST (vues, services, signaux) n'a besoin que de `send_to_users()` :
- synchrone, utilisable depuis une vue DRF ou un service ;
- envoyé seulement après le commit de la transaction en cours, pour ne jamais
  pousser un état qui serait ensuite annulé par un rollback ;
- ne lève jamais d'exception: une panne de Redis ne doit pas faire échouer
  la requête REST qui a déclenché l'événement.
"""

import logging
from collections.abc import Iterable

from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.db import transaction

logger = logging.getLogger(__name__)


class EventType:
    """Valeurs du champ `type` de l'enveloppe `{"type": ..., "data": ...}`."""

    # Système et session
    ERROR = 'error'
    SESSION_REVOKED = 'session.revoked'

    # Connexion
    CONNECTION_ESTABLISHED = 'connection.established'
    PING = 'ping'
    PONG = 'pong'

    # Présence (ACC-07, DM-05)
    PRESENCE_UPDATE = 'presence.update'
    PRESENCE_SNAPSHOT = 'presence.snapshot'

    # Notifications (NOTIF-01)
    NOTIF_NEW = 'notif.new'
    NOTIF_READ = 'notif.read'

    # Messages privés (DM-01, DM-03)
    DM_MESSAGE = 'dm.message'
    DM_REQUEST = 'dm.request'

    # Fil d'actualité (FEED-03)
    FEED_NEW_POSTS = 'feed.new_posts'


class CloseCode:
    """
    Codes de fermeture envoyés par le serveur. Le client ne doit PAS se reconnecter
    automatiquement sur ces codes (il n'a plus de session valide).
    """

    UNAUTHENTICATED = 4001
    BANNED = 4003


# Type du message interne au channel layer, routé vers RealtimeConsumer.ws_event().
WS_EVENT = 'ws_event'


def user_group(user_id: int) -> str:
    """Groupe qui contient toutes les connexions d'un user (tous ses onglets)."""
    return f'user_{user_id}'


def session_group(session_key: str) -> str:
    """Groupe qui contient les connexions ouvertes avec une session donnée."""
    return f'session_{session_key}'


async def send_to_users_async(user_ids: Iterable[int], event_type: str, data=None) -> None:
    """Version async, pour le code qui tourne déjà dans la boucle (consumers)."""
    channel_layer = get_channel_layer()
    if channel_layer is None:
        return

    message = {'type': WS_EVENT, 'event_type': event_type, 'data': data or {}}
    for user_id in user_ids:
        await channel_layer.group_send(user_group(user_id), message)


def send_to_users(user_ids: Iterable[int], event_type: str, data=None) -> None:
    """
    Pousse un événement à toutes les connexions des users donnés, après le commit.

    Exemple, depuis un service :
        send_to_users([recipient.id], EventType.NOTIF_NEW, {...})
    """
    ids = sorted({int(user_id) for user_id in user_ids if user_id})
    if not ids:
        return
    run_on_commit(_dispatch, ids, event_type, data)


def send_to_user(user_id: int, event_type: str, data=None) -> None:
    send_to_users([user_id], event_type, data)


def run_on_commit(func, *args) -> None:
    """
    Exécute `func(*args)` après le commit (ou tout de suite hors transaction),
    en journalisant l'erreur au lieu de la propager.
    """

    def run():
        try:
            func(*args)
        except Exception:
            logger.exception('Realtime: %s failed', getattr(func, '__name__', func))

    transaction.on_commit(run)


def _dispatch(user_ids: list[int], event_type: str, data) -> None:
    # Point d'envoi unique : les tests le remplacent pour capturer les événements.
    async_to_sync(send_to_users_async)(user_ids, event_type, data)
