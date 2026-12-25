import json
import os
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest
from django.core.exceptions import ImproperlyConfigured

from core.vault import load_secrets


class FakeVault(BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if body != {'role_id': 'role', 'secret_id': 'good'}:
            return self.send_error(400)
        self._json({'auth': {'client_token': 'token'}})

    def do_GET(self):
        if self.headers['X-Vault-Token'] != 'token':
            return self.send_error(403)
        self._json({'data': {'data': {'DJANGO_SECRET_KEY': 'from-vault'}}})

    def _json(self, data):
        self.send_response(200)
        self.end_headers()
        self.wfile.write(json.dumps(data).encode())

    def log_message(self, *args):
        pass


@pytest.fixture
def vault(monkeypatch, tmp_path):
    server = HTTPServer(('127.0.0.1', 0), FakeVault)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setenv('VAULT_ADDR', f'http://127.0.0.1:{server.server_port}')
    monkeypatch.setenv('VAULT_APPROLE_DIR', str(tmp_path))
    monkeypatch.setenv('DJANGO_SECRET_KEY', 'before')
    (tmp_path / 'role_id').write_text('role\n')
    (tmp_path / 'secret_id').write_text('good\n')
    yield tmp_path
    server.shutdown()


def test_secrets_from_vault_replace_the_environment(vault):
    load_secrets()
    assert os.environ['DJANGO_SECRET_KEY'] == 'from-vault'


def test_bad_credentials_stop_the_startup(vault):
    (vault / 'secret_id').write_text('wrong')
    with pytest.raises(ImproperlyConfigured):
        load_secrets()


def test_nothing_happens_without_vault(monkeypatch):
    monkeypatch.delenv('VAULT_ADDR', raising=False)
    load_secrets()
