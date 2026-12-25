from rest_framework import serializers

from .models import Notification


def user_summary(user) -> dict:
    """Same field names as `UserSummary` on the front."""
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


class NotificationSerializer(serializers.BaseSerializer):
    """Shared by the API and the `notif.new` WebSocket event (docs/ws-events.md §6)."""

    def to_representation(self, instance: Notification) -> dict:
        data = {
            'id': instance.pk,
            'type': instance.type,
            'actor': user_summary(instance.actor) if instance.actor_id else None,
            'post': post_summary(instance.post) if instance.post_id else None,
            'created_at': serializers.DateTimeField().to_representation(instance.created_at),
            'is_read': instance.is_read,
        }
        data.update(instance.extra)
        return data
