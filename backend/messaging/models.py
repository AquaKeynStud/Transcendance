from django.conf import settings
from django.db import models
from django.db.models import F, Q
from django.utils import timezone

MAX_LENGTH = 1000


class ConversationQuerySet(models.QuerySet):
    def visible_to(self, user):
        """
        Les conversations de `user`. Celles avec un compte banni sont masquées tant
        que dure le bannissement (§3.3).
        """
        return self.filter(
            Q(user_a=user, user_b__is_banned=False) | Q(user_b=user, user_a__is_banned=False)
        )

    def with_messages(self):
        return self.filter(
            models.Exists(Message.objects.filter(conversation=models.OuterRef('pk')))
        )

    def incoming_requests(self, user):
        return self.filter(status=Conversation.Status.PENDING).exclude(requested_by=user)

    def inbox(self, user):
        """Les conversations acceptées et les demandes que `user` a envoyées."""
        return self.filter(Q(status=Conversation.Status.ACCEPTED) | Q(requested_by=user))


class Conversation(models.Model):
    """
    Conversation à deux (DM-01). La paire est toujours rangée `user_a.id < user_b.id`,
    pour que la contrainte d'unicité suffise à interdire les doublons (GR7).
    """

    class Status(models.TextChoices):
        PENDING = 'pending'
        ACCEPTED = 'accepted'

    user_a = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='+')
    user_b = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='+')
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING)
    # Auteur de la demande de message (§4.8), seulement quand `status` vaut pending.
    requested_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.CASCADE, related_name='+'
    )
    # Date du dernier message : sert à trier la boîte de réception (DM-02).
    updated_at = models.DateTimeField(default=timezone.now)

    objects = ConversationQuerySet.as_manager()

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=['user_a', 'user_b'], name='messaging_pair_unique'),
            models.CheckConstraint(
                condition=Q(user_a__lt=F('user_b')), name='messaging_pair_ordered'
            ),
        ]

    def __str__(self):
        return f'{self.user_a_id} <-> {self.user_b_id} ({self.status})'

    def other_id(self, user_id):
        return self.user_b_id if user_id == self.user_a_id else self.user_a_id

    def is_incoming_request(self, user_id):
        return self.status == self.Status.PENDING and self.requested_by_id != user_id


class Message(models.Model):
    conversation = models.ForeignKey(
        Conversation, on_delete=models.CASCADE, related_name='messages'
    )
    sender = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='+')
    content = models.CharField(max_length=MAX_LENGTH)
    created_at = models.DateTimeField(auto_now_add=True)
    read_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-created_at', '-id']
        indexes = [models.Index(fields=['conversation', '-created_at'], name='messaging_msg_idx')]

    def __str__(self):
        return f'{self.sender_id} @ {self.conversation_id}'
