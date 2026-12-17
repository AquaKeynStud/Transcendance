"""
Charge les secrets depuis HashiCorp Vault dans l'environnement, avant la lecture des
settings. Sans `VAULT_ADDR` (tests, CI), ne fait rien.

Le backend s'authentifie par AppRole : un identifiant et un secret qui ne donnent
que le droit de lire ses propres secrets.
"""

import json
import os
from pathlib import Path
from urllib.error import URLError
from urllib.request import ProxyHandler, Request, build_opener

from django.core.exceptions import ImproperlyConfigured

SECRET_PATH = 'secret/data/transcendance'


def load_secrets():
    address = os.environ.get('VAULT_ADDR')
    if not address:
        return

    folder = Path(os.environ.get('VAULT_APPROLE_DIR', '/vault/approle'))
    try:
        credentials = {
            name: (folder / name).read_text().strip() for name in ('role_id', 'secret_id')
        }
        login = _call(f'{address}/v1/auth/approle/login', body=credentials)
        token = login['auth']['client_token']
        secrets = _call(f'{address}/v1/{SECRET_PATH}', token=token)['data']['data']
    except (OSError, URLError, KeyError, ValueError) as exc:
        raise ImproperlyConfigured(f'Cannot read the secrets from Vault: {exc}') from exc

    os.environ.update(secrets)


def _call(url, *, body=None, token=None):
    headers = {'X-Vault-Token': token} if token else {}
    data = json.dumps(body).encode() if body is not None else None
    opener = build_opener(ProxyHandler({}))  # Vault est local : jamais de proxy.
    with opener.open(Request(url, data=data, headers=headers), timeout=5) as response:
        return json.load(response)
