from django.urls import path

from .consumer import RealtimeConsumer

# Une seule connexion par onglet (SPEC_TECH §4) : wss://<domaine>/ws/
websocket_urlpatterns = [
    path('ws/', RealtimeConsumer.as_asgi()),
]
