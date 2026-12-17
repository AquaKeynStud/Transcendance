from django.apps import AppConfig


class MessagingConfig(AppConfig):
    """Messages privés (SPEC_FONC §4.8)."""

    default_auto_field = 'django.db.models.BigAutoField'
    name = 'messaging'
