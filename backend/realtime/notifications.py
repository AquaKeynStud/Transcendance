"""
Notifications (NOTIF-01, tableau des types en SPEC_FONC §4.10).

`notify()` est le point unique de création d'une notification : elle crée la ligne
en base puis envoie `notif.new`, avec le même format que l'API.
"""

from django.db import IntegrityError, transaction

from notifications.models import Notification
from notifications.serializers import NotificationSerializer

from .events import EventType, send_to_users

NotificationType = Notification.Type


def notify(recipient_id: int, notif_type: str, *, actor=None, post=None, extra=None) -> None:
    """
    Crée la notification et envoie `notif.new` à `recipient_id`. Les règles
    (visibilité...) sont vérifiées par l'appelant, sauf deux cas ignorés ici :
    l'auto-notification et le doublon (même type, même acteur, même post).
    """
    if actor is not None and actor.pk == recipient_id:
        return

    try:
        with transaction.atomic():
            notification = Notification.objects.create(
                recipient_id=recipient_id,
                type=notif_type,
                actor=actor,
                post=post,
                extra=extra or {},
            )
    except IntegrityError:  # Contrainte `notification_unique_per_actor`: déjà notifié.
        return

    data = NotificationSerializer(notification).data
    send_to_users([recipient_id], EventType.NOTIF_NEW, data)
