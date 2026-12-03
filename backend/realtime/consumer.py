import json
import logging

from channels.generic.websocket import AsyncWebsocketConsumer

from .events import CloseCode, EventType, session_group, user_group
from .presence import (
    get_online_friend_ids,
    mark_user_connected,
    mark_user_disconnected,
    notify_presence_change,
    touch_last_seen,
)
from .sessions import RevokeReason

logger = logging.getLogger(__name__)


class RealtimeConsumer(AsyncWebsocketConsumer):
    """
    Connexion unique par onglet (`/ws/`).

    Le WebSocket sert à pousser des événements : les actions passent par l'API REST.
    Le client n'envoie que `ping`. Chaque connexion rejoint :
    - `user_<id>` : tout ce qui concerne le user, sur tous ses appareils ;
    - `session_<clé>` : pour fermer les sockets d'une session au logout.
    """

    async def connect(self):
        """Authentifie l'utilisateur via la session, rejoint ses groupes et accepte la connexion."""
        self.user = None
        self._joined_groups = []
        self._closing = False

        user = self.scope.get('user')

        # On accepte avant de fermer : sinon le navigateur ne reçoit pas le code
        # 4001/4003 (juste un échec de handshake) et ne sait pas qu'il doit arrêter
        # de se reconnecter.
        if user is None or not getattr(user, 'is_authenticated', False):
            await self._reject(CloseCode.UNAUTHENTICATED)
            return

        if getattr(user, 'is_banned', False):
            await self._reject(CloseCode.BANNED)
            return

        self.user = user
        await self.accept()

        groups = [user_group(user.id)]
        session_key = getattr(self.scope.get('session'), 'session_key', None)
        if session_key:
            groups.append(session_group(session_key))

        if self.channel_layer is not None:
            for group in groups:
                await self.channel_layer.group_add(group, self.channel_name)
                self._joined_groups.append(group)

        await self.send_event(EventType.CONNECTION_ESTABLISHED, {'status': 'ok'})

        try:
            if await mark_user_connected(user.id, self.channel_name):
                await notify_presence_change(user_id=user.id, is_online=True)
            online_ids = await get_online_friend_ids(user.id)
        except Exception:
            # Sans Redis, on garde la connexion pour les autres événements.
            logger.exception('Realtime: presence unavailable on connect')
            online_ids = []
        await self.send_event(EventType.PRESENCE_SNAPSHOT, {'online_user_ids': online_ids})

    async def disconnect(self, code: int):
        """Quitte les groupes et met à jour la présence lors de la fermeture du WebSocket."""
        if self.channel_layer is not None:
            for group in getattr(self, '_joined_groups', []):
                await self.channel_layer.group_discard(group, self.channel_name)
        self._joined_groups = []

        user = getattr(self, 'user', None)
        if user is None or user.id is None:
            return

        try:
            if await mark_user_disconnected(user.id, self.channel_name):
                await touch_last_seen(user.id)
                await notify_presence_change(user_id=user.id, is_online=False)
        except Exception:
            logger.exception('Realtime: presence unavailable on disconnect')

    async def _reject(self, code: int):
        await self.accept()
        self._closing = True
        await self.close(code=code)

    # --- Messages reçus du channel layer ---------------------------------------

    async def ws_event(self, event: dict):
        """
        Reçoit un message envoyé via channel_layer.group_send()
        et le transmet au client avec un format normalisé.
        """
        if self._closing:
            return
        await self.send_event(event_type=event['event_type'], data=event.get('data'))

    async def session_revoke(self, event: dict):
        """Session fermée côté serveur (logout, bannissement, compte supprimé)."""
        if self._closing:
            return
        reason = event.get('reason', RevokeReason.LOGGED_OUT)
        await self.send_event(EventType.SESSION_REVOKED, {'reason': reason})
        self._closing = True
        code = CloseCode.BANNED if reason == RevokeReason.BANNED else CloseCode.UNAUTHENTICATED
        await self.close(code=code)

    # --- Envoi au client -------------------------------------------------------

    async def send_event(self, event_type: str, data=None):
        """Envoie un événement JSON normalisé au client connecté."""
        await self.send(
            text_data=json.dumps(
                {
                    'type': event_type,
                    'data': data if data is not None else {},
                }
            )
        )

    async def send_error(self, message: str, code: str = 'invalid_data'):
        """Envoie une erreur JSON standardisée."""
        await self.send_event(
            EventType.ERROR,
            {
                'code': code,
                'message': message,
            },
        )

    # --- Messages reçus du client ----------------------------------------------

    async def parse_json(self, text_data: str | None) -> dict | None:
        """Parse le texte reçu en dict JSON, ou envoie une erreur si invalide."""
        if not text_data:
            await self.send_error('Empty message.', code='empty_message')
            return None

        try:
            data = json.loads(text_data)
        except json.JSONDecodeError:
            await self.send_error('Invalid JSON.', code='invalid_json')
            return None

        if not isinstance(data, dict):
            await self.send_error(
                'Invalid format (message must be a JSON object).', code='invalid_format'
            )
            return None

        return data

    async def receive(self, text_data=None, bytes_data=None):
        if self.user is None or self._closing:
            return

        data = await self.parse_json(text_data)
        if data is None:
            return

        event_type = data.get('type')
        if event_type == EventType.PING:
            await self.handle_ping()
        else:
            await self.send_error(
                f'Unknown message event_type: {event_type}',
                code='unknown_event_type',
            )

    async def handle_ping(self):
        """Rafraîchit la présence de cette connexion et répond `pong`."""
        if self.user is None or self._closing:
            return

        try:
            if await mark_user_connected(self.user.id, self.channel_name):
                await notify_presence_change(user_id=self.user.id, is_online=True)
        except Exception:
            logger.exception('Realtime: presence refresh failed')
        await self.send_event(EventType.PONG)
