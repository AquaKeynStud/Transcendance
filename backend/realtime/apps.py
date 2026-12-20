from django.apps import AppConfig


class RealtimeConfig(AppConfig):
    """WebSockets, présence en ligne et événements temps réel."""

    default_auto_field = 'django.db.models.BigAutoField'
    name = 'realtime'

    def ready(self):
        from .signals import connect_signals

        connect_signals()
