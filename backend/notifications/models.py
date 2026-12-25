"""
Persistent notifications (SPEC_FONC §4.10, NOTIF-01 to NOTIF-04).

Rows are created only by `realtime.notifications.notify()`, which then pushes
`notif.new`. The rules (visibility, no self-notification...) live there and in
`realtime/handlers.py`.
"""

from django.conf import settings
from django.db import models
from django.db.models import Q


class NotificationQuerySet(models.QuerySet):
    def visible_to(self, user):
        """
        The notifications `user` can list. Those about a deleted post disappear
        (NOTIF-04), except `post_removed`, whose whole point is that deletion.
        Deleted accounts take their notifications with them (CASCADE).
        """
        return self.filter(recipient=user).filter(
            Q(post__isnull=True)
            | Q(post__deleted_at__isnull=True)
            | Q(type=Notification.Type.POST_REMOVED)
        )

    def unread(self):
        return self.filter(read_at__isnull=True)


class Notification(models.Model):
    class Type(models.TextChoices):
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

    recipient = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='notifications'
    )
    # Null for moderation and role changes.
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.CASCADE, related_name='+'
    )
    type = models.CharField(max_length=20, choices=Type.choices)
    post = models.ForeignKey(
        'posts.Post', null=True, blank=True, on_delete=models.CASCADE, related_name='+'
    )
    # Type-specific fields, merged into the JSON (e.g. `role` for role_changed).
    extra = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    read_at = models.DateTimeField(null=True, blank=True)

    objects = NotificationQuerySet.as_manager()

    class Meta:
        ordering = ['-created_at']
        indexes = [models.Index(fields=['recipient', '-created_at'])]
        constraints = [
            # No duplicates: like/unlike/like or follow/unfollow/follow notify once.
            # Notifications without an actor (role changes) may repeat.
            models.UniqueConstraint(
                fields=['recipient', 'type', 'actor', 'post'],
                condition=Q(actor__isnull=False),
                nulls_distinct=False,
                name='notification_unique_per_actor',
            ),
        ]

    def __str__(self):
        return f'{self.type} -> {self.recipient_id}'

    @property
    def is_read(self):
        return self.read_at is not None
