from django.db.models import Exists, OuterRef
from drf_spectacular.utils import OpenApiParameter, OpenApiResponse, extend_schema
from rest_framework import status
from rest_framework.permissions import BasePermission, IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle
from rest_framework.views import APIView

from core.pagination import CursorPagination

from . import services
from .models import Conversation, Message
from .serializers import (
    ConversationCreateSerializer,
    ConversationSerializer,
    MessageCreateSerializer,
    MessageSerializer,
    UnreadSerializer,
    conversations_data,
    message_data,
)


class NotBanned(BasePermission):
    message = 'This account is banned.'

    def has_permission(self, request, view):
        return not request.user.is_banned


class WriteThrottle(UserRateThrottle):
    """Anti-spam sur les écritures."""

    scope = 'dm_write'
    rate = '30/min'

    def allow_request(self, request, view):
        return request.method != 'POST' or super().allow_request(request, view)


class DirectMessageView(APIView):
    permission_classes = [IsAuthenticated, NotBanned]


class ConversationPagination(CursorPagination):
    ordering = ('-updated_at', '-id')


class MessagePagination(CursorPagination):
    ordering = ('-created_at', '-id')


class ConversationListView(DirectMessageView):
    """Boîte de réception ou demandes reçues (DM-02, DM-03), et ouverture d'une conversation."""

    throttle_classes = [WriteThrottle]

    @extend_schema(
        parameters=[OpenApiParameter('box', enum=['inbox', 'requests'])],
        responses={200: ConversationSerializer(many=True)},
    )
    def get(self, request):
        queryset = Conversation.objects.visible_to(request.user).with_messages()
        if request.query_params.get('box') == 'requests':
            queryset = queryset.incoming_requests(request.user)
        else:
            queryset = queryset.inbox(request.user)
        paginator = ConversationPagination()
        page = paginator.paginate_queryset(queryset, request, view=self)
        return paginator.get_paginated_response(conversations_data(page, request.user))

    @extend_schema(
        request=ConversationCreateSerializer,
        responses={200: ConversationSerializer, 201: ConversationSerializer},
    )
    def post(self, request):
        serializer = ConversationCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        conversation, created = services.open_conversation(
            request.user, serializer.validated_data['username']
        )
        return Response(
            conversations_data([conversation], request.user)[0],
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )


class ConversationDetailView(DirectMessageView):
    @extend_schema(responses={200: ConversationSerializer})
    def get(self, request, pk):
        conversation = services.get_conversation(request.user, pk)
        return Response(conversations_data([conversation], request.user)[0])

    @extend_schema(responses={204: OpenApiResponse(description='Request declined.')})
    def delete(self, request, pk):
        services.decline_request(request.user, pk)
        return Response(status=status.HTTP_204_NO_CONTENT)


class MessageListView(DirectMessageView):
    """Historique, du plus récent au plus ancien (DM-04), et envoi (DM-01)."""

    throttle_classes = [WriteThrottle]

    @extend_schema(responses={200: MessageSerializer(many=True)})
    def get(self, request, pk):
        conversation = services.get_conversation(request.user, pk)
        paginator = MessagePagination()
        page = paginator.paginate_queryset(
            conversation.messages.select_related('sender'), request, view=self
        )
        return paginator.get_paginated_response([message_data(m, m.sender.username) for m in page])

    @extend_schema(request=MessageCreateSerializer, responses={201: MessageSerializer})
    def post(self, request, pk):
        serializer = MessageCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        message = services.send_message(request.user, pk, serializer.validated_data['content'])
        return Response(
            message_data(message, request.user.username), status=status.HTTP_201_CREATED
        )


class ReadView(DirectMessageView):
    @extend_schema(request=None, responses={204: OpenApiResponse(description='Marked as read.')})
    def post(self, request, pk):
        services.mark_read(request.user, pk)
        return Response(status=status.HTTP_204_NO_CONTENT)


class AcceptView(DirectMessageView):
    @extend_schema(request=None, responses={200: ConversationSerializer})
    def post(self, request, pk):
        conversation = services.accept_request(request.user, pk)
        return Response(conversations_data([conversation], request.user)[0])


class UnreadView(DirectMessageView):
    """Pastille de la navigation (DM-02)."""

    @extend_schema(responses={200: UnreadSerializer})
    def get(self, request):
        user = request.user
        conversations = Conversation.objects.visible_to(user).with_messages()
        unread = Message.objects.filter(conversation=OuterRef('pk'), read_at__isnull=True).exclude(
            sender=user
        )
        return Response(
            {
                'conversations': conversations.inbox(user).filter(Exists(unread)).count(),
                'requests': conversations.incoming_requests(user).count(),
            }
        )
