from django.contrib import admin

from .models import Notification


@admin.register(Notification)
class NotificationAdmin(admin.ModelAdmin):
    list_display = ('id', 'type', 'recipient', 'actor', 'post', 'created_at', 'read_at')
    list_filter = ('type',)
    raw_id_fields = ('recipient', 'actor', 'post')
