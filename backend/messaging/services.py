"""
Règles des messages privés (SPEC_FONC §4.8). Les vues valident l'entrée et mettent
en forme la réponse ; tout ce qui écrit en base est ici.
"""

from django.db import transaction
from django.utils import timezone
from rest_framework import exceptions

from accounts.models import User
from realtime.events import EventType, run_on_commit, send_to_users
from realtime.notifications import NotificationType, notify
from realtime.presence import get_online_user_ids_sync
from social.models import Follow

from .models import Conversation, Message
from .serializers import message_data

ACCEPTED, PENDING = Conversation.Status.ACCEPTED, Conversation.Status.PENDING


class RequestNotAccepted(exceptions.PermissionDenied):
    default_code = 'request_not_accepted'
    default_detail = 'Accept the message request before replying.'


def get_conversation(user, pk, *, lock=False):
    """404 si elle n'existe pas ou n'est pas à `user` : on ne révèle pas son existence."""
    queryset = Conversation.objects.visible_to(user)
    if lock:
        queryset = queryset.select_for_update(of=('self',))
    conversation = queryset.filter(pk=pk).first()
    if conversation is None:
        raise exceptions.NotFound('This conversation does not exist.')
    return conversation


def _initial_state(sender, recipient):
    """(status, requested_by) d'un premier message de `sender` à `recipient`."""
    linked = Follow.objects.filter(
        follower__in=[sender, recipient],
        followed__in=[sender, recipient],
        status=Follow.Status.ACCEPTED,
    ).exists()
    if not recipient.is_private or linked:
        return ACCEPTED, None
    return PENDING, sender


@transaction.atomic
def open_conversation(user, username):
    """Retourne (conversation, créée). Il n'y en a jamais qu'une par paire de comptes."""
    other = User.objects.filter(username__iexact=username, is_banned=False).first()
    if other is None:
        raise exceptions.NotFound('This account does not exist.')
    if other.pk == user.pk:
        raise exceptions.ValidationError('You cannot write to yourself.')

    user_a, user_b = sorted([user, other], key=lambda u: u.pk)
    status, requested_by = _initial_state(user, other)
    conversation, created = Conversation.objects.get_or_create(
        user_a=user_a,
        user_b=user_b,
        defaults={'status': status, 'requested_by': requested_by},
    )
    # Tant qu'aucun message n'est parti, rien n'est décidé : on réévalue la règle
    # du point de vue de celui qui ouvre.
    if not created:
        conversation = get_conversation(user, conversation.pk, lock=True)
        if not conversation.messages.exists():
            conversation.status, conversation.requested_by = status, requested_by
            conversation.save(update_fields=['status', 'requested_by'])
    return conversation, created


@transaction.atomic
def send_message(sender, pk, content):
    # Le verrou sérialise les envois, l'acceptation et le refus d'une même conversation.
    conversation = get_conversation(sender, pk, lock=True)
    recipient = User.objects.get(pk=conversation.other_id(sender.pk))
    first = not conversation.messages.exists()

    if first:
        conversation.status, conversation.requested_by = _initial_state(sender, recipient)
    elif conversation.is_incoming_request(sender.pk):
        raise RequestNotAccepted()

    message = Message.objects.create(conversation=conversation, sender=sender, content=content)
    conversation.updated_at = message.created_at
    conversation.save(update_fields=['status', 'requested_by', 'updated_at'])

    data = message_data(message, sender.username)
    if conversation.status == PENDING:
        send_to_users([recipient.pk], EventType.DM_REQUEST, data)
        send_to_users([sender.pk], EventType.DM_MESSAGE, data)
        if first:
            notify(recipient.pk, NotificationType.MESSAGE_REQUEST, actor=sender)
    else:
        send_to_users([sender.pk, recipient.pk], EventType.DM_MESSAGE, data)
        if first:
            _share_presence(sender.pk, recipient.pk)
    return message


def _get_incoming_request(user, pk):
    conversation = get_conversation(user, pk, lock=True)
    if not conversation.is_incoming_request(user.pk) or not conversation.messages.exists():
        raise exceptions.NotFound('This message request no longer exists.')
    return conversation


@transaction.atomic
def accept_request(user, pk):
    conversation = _get_incoming_request(user, pk)
    conversation.status, conversation.requested_by = ACCEPTED, None
    conversation.save(update_fields=['status', 'requested_by'])
    _share_presence(user.pk, conversation.other_id(user.pk))
    return conversation


@transaction.atomic
def decline_request(user, pk):
    """La conversation est supprimée, sans prévenir l'expéditeur (§4.8)."""
    _get_incoming_request(user, pk).delete()


@transaction.atomic
def mark_read(user, pk):
    conversation = get_conversation(user, pk)
    conversation.messages.exclude(sender=user).filter(read_at__isnull=True).update(
        read_at=timezone.now()
    )


def _share_presence(first_id, second_id):
    """Les deux comptes deviennent correspondants : chacun voit le statut de l'autre (DM-05)."""

    def push():
        online = get_online_user_ids_sync([first_id, second_id])
        for viewer, other in ((first_id, second_id), (second_id, first_id)):
            send_to_users(
                [viewer],
                EventType.PRESENCE_UPDATE,
                {'user_id': other, 'is_online': other in online},
            )

    run_on_commit(push)
