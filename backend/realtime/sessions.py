"""
Fermeture immédiate des WebSockets (AUTH-03, ACC-09, ADM-04).

Les connexions reçoivent `session.revoked` puis sont fermées par le serveur
(code 4001, ou 4003 pour un bannissement). Les signaux de realtime/signals.py
appellent ces fonctions automatiquement pour la déconnexion, le bannissement
(User.save()) et la suppression de compte. Un service qui modifie les users avec
`queryset.update()` (pas de signal) doit les appeler lui-même.
"""

from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer

from .events import run_on_commit, session_group, user_group

# Type du message interne au channel layer, routé vers RealtimeConsumer.session_revoke().
SESSION_REVOKE = 'session_revoke'


class RevokeReason:
    LOGGED_OUT = 'logged_out'
    BANNED = 'banned'
    ACCOUNT_DELETED = 'account_deleted'


def revoke_user_sockets(user_id: int, reason: str) -> None:
    """Ferme toutes les connexions du user, sur tous ses appareils."""
    if user_id:
        run_on_commit(_send_revoke, user_group(user_id), reason)


def revoke_session_sockets(session_key: str, reason: str) -> None:
    """Ferme seulement les connexions ouvertes avec cette session (ex. un logout)."""
    if session_key:
        run_on_commit(_send_revoke, session_group(session_key), reason)


def _send_revoke(group: str, reason: str) -> None:
    channel_layer = get_channel_layer()
    if channel_layer is None:
        return
    async_to_sync(channel_layer.group_send)(group, {'type': SESSION_REVOKE, 'reason': reason})
