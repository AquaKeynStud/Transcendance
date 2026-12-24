"""
Statut en ligne (ACC-07, DM-05).

Chaque connexion WebSocket ouverte est un membre d'un sorted set Redis par user :

    ws:presence:user:<id>  ->  { <channel_name>: <timestamp d'expiration> }

- Un user est en ligne tant qu'il a au moins une connexion non expirée.
- Le `ping` du client repousse l'expiration de SA connexion. Si la connexion avait
  expiré entre-temps (onglet en veille, ping en retard), le ping la ré-enregistre.
- Si un worker meurt sans passer par disconnect(), ses connexions expirent seules
  au bout de PRESENCE_TTL_SECONDS.

Les opérations retournent True seulement lors d'une transition (0 -> 1 connexion,
ou 1 -> 0) : c'est là qu'on envoie `presence.update`, pas à chaque onglet.
"""

import logging
import time
from collections.abc import Iterable

import redis
import redis.asyncio as aioredis
from asgiref.sync import sync_to_async
from django.conf import settings
from django.contrib.auth import get_user_model
from django.db.models import Q
from django.utils import timezone

from messaging.models import Conversation
from social.models import Follow

from .events import EventType, send_to_users_async

logger = logging.getLogger(__name__)

# Le client envoie un ping toutes les 30 s : 120 s laissent passer 3 pings manqués.
PRESENCE_TTL_SECONDS = 120

_redis_client: aioredis.Redis | None = None
_sync_redis_client: redis.Redis | None = None


def _get_redis_client() -> aioredis.Redis:
    """Retourne un client Redis async partagé au niveau du module."""
    global _redis_client
    if _redis_client is None:
        _redis_client = aioredis.from_url(settings.REDIS_URL, decode_responses=True)
    return _redis_client


def _get_sync_redis_client() -> redis.Redis:
    """Client synchrone, pour le code REST (serializers, services)."""
    global _sync_redis_client
    if _sync_redis_client is None:
        _sync_redis_client = redis.Redis.from_url(settings.REDIS_URL, decode_responses=True)
    return _sync_redis_client


def _presence_key(user_id: int) -> str:
    return f'ws:presence:user:{user_id}'


async def _update_connections(user_id: int, *, add: str | None = None, remove: str | None = None):
    """
    Purge les connexions expirées puis ajoute ou retire une connexion, dans une
    seule transaction Redis (MULTI). Retourne (nb avant, nb après).
    """
    key = _presence_key(user_id)
    now = time.time()
    async with _get_redis_client().pipeline(transaction=True) as pipe:
        pipe.zremrangebyscore(key, '-inf', now)
        pipe.zcard(key)
        if add is not None:
            pipe.zadd(key, {add: now + PRESENCE_TTL_SECONDS})
        if remove is not None:
            pipe.zrem(key, remove)
        pipe.zcard(key)
        pipe.expire(key, PRESENCE_TTL_SECONDS)
        results = await pipe.execute()
    return results[1], results[-2]


async def mark_user_connected(user_id: int, channel_name: str) -> bool:
    """Enregistre une connexion. Retourne True si le user vient de passer en ligne."""
    before, after = await _update_connections(user_id, add=channel_name)
    return before == 0 and after > 0


async def mark_user_disconnected(user_id: int, channel_name: str) -> bool:
    """Retire une connexion. Retourne True si le user vient de passer hors ligne."""
    before, after = await _update_connections(user_id, remove=channel_name)
    return before > 0 and after == 0


async def is_user_online(user_id: int) -> bool:
    """Retourne True si l'utilisateur a au moins une connexion active dans Redis."""
    if not user_id:
        return False
    count = await _get_redis_client().zcount(_presence_key(user_id), time.time(), '+inf')
    return count > 0


async def get_online_user_ids(user_ids: Iterable[int]) -> set[int]:
    """Parmi `user_ids`, ceux qui sont en ligne (une seule requête réseau)."""
    ids = [user_id for user_id in user_ids if user_id]
    if not ids:
        return set()
    now = time.time()
    async with _get_redis_client().pipeline(transaction=False) as pipe:
        for user_id in ids:
            pipe.zcount(_presence_key(user_id), now, '+inf')
        counts = await pipe.execute()
    return {user_id for user_id, count in zip(ids, counts, strict=True) if count > 0}


def get_online_user_ids_sync(user_ids: Iterable[int]) -> set[int]:
    """
    Version synchrone pour le code REST, par ex. pour remplir `is_online` dans les
    serializers. Si Redis est indisponible, tout le monde apparaît hors ligne plutôt
    que de faire échouer la requête.
    """
    ids = [user_id for user_id in user_ids if user_id]
    if not ids:
        return set()
    now = time.time()
    try:
        pipe = _get_sync_redis_client().pipeline(transaction=False)
        for user_id in ids:
            pipe.zcount(_presence_key(user_id), now, '+inf')
        counts = pipe.execute()
    except redis.RedisError:
        logger.exception('Realtime: presence lookup failed')
        return set()
    return {user_id for user_id, count in zip(ids, counts, strict=True) if count > 0}


def is_user_online_sync(user_id: int) -> bool:
    return user_id in get_online_user_ids_sync([user_id])


# --- Qui a le droit de voir le statut d'un user -------------------------------


def get_friend_ids_sync(user_id: int) -> list[int]:
    """Amis = abonnements mutuels acceptés (SOC-06)."""
    return list(
        Follow.objects.filter(
            follower_id=user_id,
            status=Follow.Status.ACCEPTED,
            followed__outgoing_follows__followed_id=user_id,
            followed__outgoing_follows__status=Follow.Status.ACCEPTED,
        )
        .values_list('followed_id', flat=True)
        .distinct()
    )


async def get_friend_ids(user_id: int) -> list[int]:
    """Retourne la liste des IDs des amis (abonnements mutuels acceptés) de user_id."""
    return await sync_to_async(get_friend_ids_sync, thread_sensitive=True)(user_id)


def get_dm_partner_ids_sync(user_id: int) -> list[int]:
    """Correspondants d'une conversation acceptée qui contient au moins un message."""
    pairs = (
        Conversation.objects.filter(
            Q(user_a_id=user_id) | Q(user_b_id=user_id),
            status=Conversation.Status.ACCEPTED,
            messages__isnull=False,
        )
        .values_list('user_a_id', 'user_b_id')
        .distinct()
    )
    return [b if a == user_id else a for a, b in pairs]


def get_presence_audience_sync(user_id: int) -> list[int]:
    """Users autorisés à voir le statut de `user_id` : amis et correspondants (ACC-07, DM-05)."""
    return sorted({*get_friend_ids_sync(user_id), *get_dm_partner_ids_sync(user_id)})


async def get_presence_audience(user_id: int) -> list[int]:
    return await sync_to_async(get_presence_audience_sync, thread_sensitive=True)(user_id)


async def get_online_friend_ids(user_id: int) -> list[int]:
    """Amis actuellement en ligne, pour l'événement `presence.snapshot`."""
    friend_ids = await get_presence_audience(user_id)
    return sorted(await get_online_user_ids(friend_ids))


# --- Diffusion -----------------------------------------------------------------


async def notify_presence_change(user_id: int, is_online: bool) -> None:
    """Envoie l'event presence.update aux users autorisés à voir le statut de user_id."""
    audience = await get_presence_audience(user_id)
    if not audience:
        return
    await send_to_users_async(
        audience,
        EventType.PRESENCE_UPDATE,
        {'user_id': user_id, 'is_online': is_online},
    )


def _touch_last_seen_sync(user_id: int) -> None:
    get_user_model().objects.filter(pk=user_id).update(last_seen=timezone.now())


async def touch_last_seen(user_id: int) -> None:
    """Enregistre la date de dernière présence (champ User.last_seen)."""
    await sync_to_async(_touch_last_seen_sync, thread_sensitive=True)(user_id)
