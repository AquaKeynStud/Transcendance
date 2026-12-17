#!/bin/sh
# Prépare Vault au premier lancement, puis le rouvre (unseal) à chaque redémarrage.
# Aucun secret n'est affiché ni écrit dans Git.
set -eu
umask 077

export VAULT_ADDR="${VAULT_ADDR:-http://vault:8200}"
KEYS="${KEYS_DIR:-/vault/keys}"
APPROLE="${APPROLE_DIR:-/vault/approle}"
DB="${DB_DIR:-/vault/db}"
READY="${READY_FILE:-/tmp/ready}"
rm -f "$READY"

random() { head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'; }

# `vault status` : 0 = ouvert, 2 = scellé, 1 = pas encore joignable.
status() { code=0; vault status >/dev/null 2>&1 || code=$?; echo "$code"; }

unseal() {
    vault operator unseal "$(cat "$KEYS/unseal_key")" >/dev/null
}

until [ "$(status)" != 1 ]; do sleep 1; done

# 1. Initialisation, une seule fois : Vault génère sa clé et le jeton root.
code=0; vault operator init -status >/dev/null 2>&1 || code=$?
if [ "$code" = 2 ]; then
    vault operator init -key-shares=1 -key-threshold=1 > "$KEYS/init.txt"
    sed -n 's/^Unseal Key 1: //p' "$KEYS/init.txt" > "$KEYS/unseal_key"
    sed -n 's/^Initial Root Token: //p' "$KEYS/init.txt" > "$KEYS/root_token"
    rm "$KEYS/init.txt"
fi

# 2. Ouverture du coffre.
[ "$(status)" = 2 ] && unseal
VAULT_TOKEN="$(cat "$KEYS/root_token")"
export VAULT_TOKEN

# 3. Moteur de secrets, droits du backend (lecture seule sur ses secrets) et AppRole.
vault secrets list | grep -q '^secret/' || vault secrets enable -path=secret kv-v2 >/dev/null
vault auth list | grep -q '^approle/' || vault auth enable approle >/dev/null
printf 'path "secret/data/transcendance" {\n  capabilities = ["read"]\n}\n' |
    vault policy write backend - >/dev/null
vault write auth/approle/role/backend token_policies=backend token_ttl=5m >/dev/null

# 4. Les secrets, générés au hasard la première fois.
vault kv get secret/transcendance >/dev/null 2>&1 || vault kv put secret/transcendance \
    DJANGO_SECRET_KEY="$(random)" POSTGRES_PASSWORD="$(random)" >/dev/null

# 5. Ce que les autres conteneurs ont le droit de recevoir.
vault read -field=role_id auth/approle/role/backend/role-id > "$APPROLE/role_id"
[ -s "$APPROLE/secret_id" ] ||
    vault write -f -field=secret_id auth/approle/role/backend/secret-id > "$APPROLE/secret_id"
# PostgreSQL lit ce fichier avec son propre utilisateur ; seul son conteneur monte ce volume.
rm -f "$DB/postgres_password"
vault kv get -field=POSTGRES_PASSWORD secret/transcendance > "$DB/postgres_password"
chmod 444 "$DB/postgres_password"

touch "$READY"
echo "Vault prêt."

# 6. Si Vault redémarre, il revient scellé : on le rouvre.
while [ "${WATCH:-1}" = 1 ]; do
    [ "$(status)" = 2 ] && unseal && echo "Vault rouvert."
    sleep 5
done
