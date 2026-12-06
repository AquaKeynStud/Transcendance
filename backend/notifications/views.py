from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import generics, status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from realtime.events import EventType, send_to_user

from .models import Notification
from .serializers import NotificationSerializer


def _notify_read(user, notification_id):
    """Keeps the bell counter in sync across the user's tabs (`notif.read`)."""
    unread = Notification.objects.visible_to(user).unread().count()
    send_to_user(user.pk, EventType.NOTIF_READ, {'id': notification_id, 'unread_count': unread})


class NotificationListView(generics.ListAPIView):
    """NOTIF-02: the user's notifications, most recent first (cursor pagination)."""

    permission_classes = [IsAuthenticated]
    serializer_class = NotificationSerializer

    def get_queryset(self):
        return Notification.objects.visible_to(self.request.user).select_related('actor', 'post')


class UnreadCountView(APIView):
    """NOTIF-01: initial value of the bell counter."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        count = Notification.objects.visible_to(request.user).unread().count()
        return Response({'unread_count': count})


class MarkReadView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        notification = get_object_or_404(Notification.objects.visible_to(request.user), pk=pk)
        if notification.read_at is None:
            notification.read_at = timezone.now()
            notification.save(update_fields=['read_at'])
            _notify_read(request.user, notification.pk)
        return Response(status=status.HTTP_204_NO_CONTENT)


class MarkAllReadView(APIView):
    """NOTIF-02: mark everything as read."""

    permission_classes = [IsAuthenticated]

    def post(self, request):
        updated = Notification.objects.filter(recipient=request.user, read_at__isnull=True).update(
            read_at=timezone.now()
        )
        if updated:
            _notify_read(request.user, None)
        return Response(status=status.HTTP_204_NO_CONTENT)
