"""
Notifications temps réel (NOTIF-01, tableau des types en SPEC_FONC §4.10).

`notify()` est le point unique d'envoi de `notif.new`. Quand le modèle
Notification existera (persistance, NOTIF-02), c'est ici qu'on créera la ligne en
base avant d'envoyer l'événement, qui portera alors aussi son `id`.
"""

from django.utils import timezone

from .events import EventType, send_to_users


class NotificationType:
    FOLLOW = 'follow'
    FOLLOW_REQUEST = 'follow_request'
    FOLLOW_ACCEPTED = 'follow_accepted'
    MENTION = 'mention'
    REPLY = 'reply'
    LIKE = 'like'
    REPOST = 'repost'
    MESSAGE_REQUEST = 'message_request'
    POST_REMOVED = 'post_removed'
    ROLE_CHANGED = 'role_changed'


def user_summary(user) -> dict:
    """Même noms de champs que `UserSummary` côté front."""
    return {
        'id': user.pk,
        'username': user.username,
        'display_name': user.display_name,
        'avatar': user.avatar.url if user.avatar else None,
    }


def post_summary(post) -> dict:
    return {
        'id': post.pk,
        'title': post.title or None,
        'is_reply': post.is_reply,
    }


def notify(recipient_id: int, notif_type: str, *, actor=None, post=None, extra=None) -> None:
    """
    Envoie `notif.new` à `recipient_id`. Les règles (visibilité, pas de
    notification pour soi-même...) sont vérifiées par l'appelant, sauf l'auto-
    notification qui est toujours ignorée ici.
    """
    if actor is not None and actor.pk == recipient_id:
        return

    payload = {
        'type': notif_type,
        'actor': user_summary(actor) if actor is not None else None,
        'post': post_summary(post) if post is not None else None,
        'created_at': timezone.now().strftime('%Y-%m-%dT%H:%M:%SZ'),
        'is_read': False,
    }
    if extra:
        payload.update(extra)
    send_to_users([recipient_id], EventType.NOTIF_NEW, payload)
