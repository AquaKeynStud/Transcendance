"""Mise en forme des réponses, aux types `Conversation` et `Message` du front."""

from django.db.models import Count
from rest_framework import serializers

from accounts.models import User
from realtime.presence import get_online_user_ids_sync, get_presence_audience_sync
from social.models import Follow

from .models import MAX_LENGTH, Message


class ConversationCreateSerializer(serializers.Serializer):
    username = serializers.CharField(max_length=20)


class MessageCreateSerializer(serializers.Serializer):
    content = serializers.CharField(max_length=MAX_LENGTH)


class UserSummarySerializer(serializers.Serializer):
    id = serializers.IntegerField()
    username = serializers.CharField()
    display_name = serializers.CharField()
    avatar = serializers.CharField(allow_null=True)
    bio = serializers.CharField()
    is_private = serializers.BooleanField()
    relation = serializers.ChoiceField(choices=['none', 'requested', 'following'])
    follows_me = serializers.BooleanField()
    is_online = serializers.BooleanField(allow_null=True)


class MessageSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    conversation_id = serializers.IntegerField()
    sender = serializers.CharField()
    content = serializers.CharField()
    created_at = serializers.DateTimeField()
    read_at = serializers.DateTimeField(allow_null=True)


class ConversationSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    other = UserSummarySerializer()
    status = serializers.ChoiceField(choices=['pending', 'accepted'])
    requested_by_me = serializers.BooleanField()
    last_message = MessageSerializer(allow_null=True)
    unread_count = serializers.IntegerField()
    updated_at = serializers.DateTimeField()
    can_write = serializers.BooleanField()


class UnreadSerializer(serializers.Serializer):
    conversations = serializers.IntegerField()
    requests = serializers.IntegerField()


def message_data(message, sender_username):
    return dict(
        MessageSerializer(
            {
                'id': message.pk,
                'conversation_id': message.conversation_id,
                'sender': sender_username,
                'content': message.content,
                'created_at': message.created_at,
                'read_at': message.read_at,
            }
        ).data
    )


def conversations_data(conversations, viewer):
    """Sérialise une page de conversations avec un nombre fixe de requêtes."""
    ids = [c.pk for c in conversations]
    other_ids = [c.other_id(viewer.pk) for c in conversations]
    users = User.objects.in_bulk(other_ids)

    last_messages = {
        m.conversation_id: m
        for m in Message.objects.filter(conversation_id__in=ids)
        .order_by('conversation_id', '-created_at', '-id')
        .distinct('conversation_id')
    }
    unread = dict(
        Message.objects.filter(conversation_id__in=ids, read_at__isnull=True)
        .exclude(sender=viewer)
        .order_by()
        .values_list('conversation_id')
        .annotate(Count('id'))
    )
    relations = dict(
        Follow.objects.filter(follower=viewer, followed_id__in=other_ids).values_list(
            'followed_id', 'status'
        )
    )
    followers = set(
        Follow.objects.filter(
            followed=viewer, follower_id__in=other_ids, status=Follow.Status.ACCEPTED
        ).values_list('follower_id', flat=True)
    )
    visible = set(get_presence_audience_sync(viewer.pk)) & set(other_ids)
    online = get_online_user_ids_sync(visible)

    results = []
    for conversation in conversations:
        other = users[conversation.other_id(viewer.pk)]
        last = last_messages.get(conversation.pk)
        relation = {'accepted': 'following', 'pending': 'requested'}.get(
            relations.get(other.pk), 'none'
        )
        sender = None
        if last is not None:
            sender = viewer.username if last.sender_id == viewer.pk else other.username
        results.append(
            {
                'id': conversation.pk,
                'other': {
                    'id': other.pk,
                    'username': other.username,
                    'display_name': other.display_name or other.username,
                    'avatar': other.avatar.url if other.avatar else None,
                    'bio': other.bio,
                    'is_private': other.is_private,
                    'relation': relation,
                    'follows_me': other.pk in followers,
                    'is_online': other.pk in online if other.pk in visible else None,
                },
                'status': conversation.status,
                'requested_by_me': conversation.requested_by_id == viewer.pk,
                'last_message': message_data(last, sender) if last else None,
                'unread_count': unread.get(conversation.pk, 0),
                'updated_at': serializers.DateTimeField().to_representation(
                    conversation.updated_at
                ),
                # Un compte banni masque toute la conversation (404), et le blocage
                # (SOC-07) n'existe pas encore.
                'can_write': True,
            }
        )
    return results
