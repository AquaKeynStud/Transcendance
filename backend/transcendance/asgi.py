"""
ASGI config for transcendance project.

It exposes the ASGI callable as a module-level variable named ``application``.

For more information on this file, see
https://docs.djangoproject.com/en/5.2/howto/deployment/asgi/
"""

import os

from channels.auth import AuthMiddlewareStack
from channels.routing import ProtocolTypeRouter, URLRouter
from channels.security.websocket import AllowedHostsOriginValidator
from django.core.asgi import get_asgi_application

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'transcendance.settings')

# Initialise Django et récupère l'application HTTP existante
django_asgi_app = get_asgi_application()

# Importé après get_asgi_application() pour que les apps Django soient prêtes
from realtime.routing import websocket_urlpatterns  # noqa: E402

application = ProtocolTypeRouter(
    {
        'http': django_asgi_app,
        # Vérifie l'en-tête Origin (contre le cross-site WebSocket hijacking) : le socket
        # est authentifié par le cookie de session, un autre site ne doit pas pouvoir l'ouvrir.
        'websocket': AllowedHostsOriginValidator(
            AuthMiddlewareStack(
                URLRouter(websocket_urlpatterns),
            ),
        ),
    }
)
