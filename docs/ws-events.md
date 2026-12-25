# Contrat des événements WebSocket

> Version de travail (v0.2) — à ajuster avec l'équipe au fur et à mesure de la validation des modèles et des endpoints.
> Implémentation : `backend/realtime/` (types dans `realtime/events.py`).

# 1. Principes généraux

- **Connexion unique** : une connexion WebSocket par onglet, sur `wss://<domaine>/ws/` (en dev : `ws://localhost:8000/ws/`).
- **Rôle du WebSocket** : pousser les événements en temps réel du serveur vers le client. Les actions métier (envoi d'un message, like, etc.) passent par l'API REST.
- **Authentification** : assurée via le cookie de session Django (`AuthMiddlewareStack`), aucun token dans l'URL. Les connexions non authentifiées ou d'utilisateurs bannis sont fermées (voir §2.1).
- **Origine** : l'en-tête `Origin` doit correspondre à `DJANGO_ALLOWED_HOSTS`, sinon le handshake est refusé (403). Le navigateur l'envoie tout seul ; avec un outil en ligne de commande, il faut l'ajouter (ex. `wscat -c ws://localhost:8000/ws/ -o http://localhost -H "Cookie: sessionid=..."`).
- **Dates** : format ISO 8601 UTC (`YYYY-MM-DDTHH:MM:SSZ`).
- **Visiteurs** : ils n'ouvrent pas de WebSocket (pas de statut en ligne, pas de notifications, VIS-05).

# 2. Enveloppe commune

Chaque message JSON suit la même structure :

```json
{
  "type": "<domaine>.<événement>",
  "data": {}
}
```

- `type` : identifiant de l'événement (ex. `presence.update`, `notif.new`, `error`).
- `data` : objet contenant les informations propres à l'événement (`{}` si aucune donnée n'est nécessaire).

## 2.1 Codes de fermeture

| Code | Cas | Le client doit… |
|---|---|---|
| `4001` | Non connecté, déconnexion (`logged_out`), compte supprimé (`account_deleted`) | ne **pas** se reconnecter ; vider la session locale |
| `4003` | User banni (à la connexion ou en cours de session) | ne **pas** se reconnecter ; afficher le motif via l'API |
| autre (`1006`, `1011`…) | Coupure réseau, redémarrage du serveur | se reconnecter avec un délai croissant (1 s, 2 s, 4 s… jusqu'à 30 s), puis recharger les données manquées par l'API |

## 2.2 Cycle de vie d'une connexion

```text
client                                   serveur
  │──── handshake /ws/ (cookie) ───────────▶│
  │◀─── connection.established ─────────────│
  │◀─── presence.snapshot ──────────────────│
  │──── ping (toutes les 30 s) ────────────▶│
  │◀─── pong ───────────────────────────────│
  │◀─── presence.update / notif.new / … ────│
  │◀─── session.revoked + close 4001/4003 ──│  (logout, ban, suppression)
```

# 3. Événements système et session

### `error`

- **Sens**: Serveur -> Client
- **Déclencheur**: le client envoie un message vide, un JSON invalide, un format inattendu ou un type inconnu.
- **Codes**: `empty_message`, `invalid_json`, `invalid_format`, `unknown_event_type`.
- **Exemple**:

```json
{
  "type": "error",
  "data": {
    "code": "invalid_json",
    "message": "Invalid JSON."
  }
}
```

### `session.revoked`

- **Sens**: Serveur -> Client
- **Déclencheur**: la session n'est plus valide. Le serveur ferme la connexion juste après (§2.1).
- **Destinataires**:
  - `logged_out` : les connexions de **la session** qui vient de se déconnecter (les autres appareils restent connectés) ;
  - `banned`, `account_deleted` : **toutes** les connexions du user (`user_<id>`).
- **Valeurs de `reason`**: `logged_out`, `banned`, `account_deleted`.
- **Exemple**:
```json
{
  "type": "session.revoked",
  "data": {
    "reason": "banned"
  }
}
```

# 4. Connection (`connection.*`)

### `connection.established`

- **Sens**: Serveur -> Client
- **Déclencheur**: la connexion WebSocket est acceptée par le serveur.
- **Destinataires**: le client qui vient d'ouvrir la connexion.
- **Exemple**:
```json
{
  "type": "connection.established",
  "data": {
    "status": "ok"
  }
}
```

### `ping`

- **Sens**: Client -> Server
- **Déclencheur**: envoi périodique par le client (**toutes les 30 s**) pour maintenir sa présence active. Sans ping pendant 120 s, la connexion n'est plus comptée comme en ligne.
- **Destinataires**: serveur
- **Exemple**:
```json
{
  "type": "ping",
  "data": {}
}
```

### `pong`

- **Sens**: Serveur -> Client
- **Déclencheur**: réception d'un événement `ping` valide par le serveur; rafraîchit également le TTL de présence dans Redis.
- **Destinataires**: le client ayant envoyé le `ping`.
- **Exemple**:
```json
{
  "type": "pong",
  "data": {}
}
```


# 5. Présence (`presence.*`)

Le statut en ligne d'un user est visible par ses **amis** (abonnement mutuel accepté, ACC-07), puis par ses correspondants de messages privés quand les conversations existeront (DM-05). Il est en ligne tant qu'il a au moins une connexion active.

### `presence.snapshot`

- **Sens**: Serveur -> Client
- **Déclencheur**: juste après `connection.established`, à chaque (re)connexion.
- **Destinataires**: le client qui vient de se connecter.
- **Usage**: initialiser (ou resynchroniser après une coupure) les pastilles « en ligne ». Les amis absents de la liste sont hors ligne.
- **Exemple**:
```json
{
  "type": "presence.snapshot",
  "data": {
    "online_user_ids": [3, 7]
  }
}
```

### `presence.update`

- **Sens**: Serveur -> Client
- **Déclencheur**:
  - le statut en ligne d'un user change (passage de 0 à 1 connexion active, ou retour de 1 à 0) ;
  - deux users deviennent amis (l'abonnement devient mutuel) : chacun reçoit le statut actuel de l'autre.
- **Destinataires**: utilisateurs autorisés à voir le statut en ligne (amis / conversations selon les règles de visibilité).
- **Exemple**:
```json
{
  "type": "presence.update",
  "data": {
    "user_id": 7,
    "is_online": true
  }
}
```

# 6. Notifications (`notif.*`)

### `notif.new`

- **Sens**: Serveur -> Client
- **Déclencheur**: un événement du tableau ci-dessous (SPEC_FONC §4.10). Envoyé seulement après le commit en base.
- **Destinataires**: toutes les connexions du destinataire. Jamais pour ses propres actions.
- **Persistance**: la notification est enregistrée avant l'envoi (modèle `Notification`) ; `data` a le même format qu'un élément de `GET /api/v1/notifications/`.
- **Doublons**: une seule notification par (destinataire, type, acteur, post). Liker, retirer son like puis reliker ne notifie qu'une fois ; pareil pour s'abonner / se désabonner. Les notifications sans acteur (`role_changed`) peuvent se répéter.
- **Usage**: incrémenter le compteur de la cloche (NOTIF-01), afficher un toast.
- **Champs**:

| Champ | Type | Description |
|---|---|---|
| `id` | int | Id de la notification, pour la marquer comme lue par l'API |
| `type` | string | Type de notification (tableau ci-dessous) |
| `actor` | `{id, username, display_name, avatar}` \| `null` | Qui a fait l'action (`null` pour la modération ou un changement de rôle) |
| `post` | `{id, title, is_reply}` \| `null` | Post concerné ; `title` est `null` pour une réponse ou un post supprimé |
| `created_at` | string (ISO 8601) | Date de l'événement |
| `is_read` | bool | Toujours `false` à la réception |
| `role` | string | Seulement pour `role_changed` : `user` ou `admin` |

| `type` | Destinataire | Déclencheur | Règles |
|---|---|---|---|
| `follow` | compte suivi | abonnement accepté directement (compte public) | |
| `follow_request` | compte privé | demande d'abonnement créée | |
| `follow_accepted` | demandeur | demande passée de `pending` à `accepted` | pas pour l'acceptation automatique au passage en public |
| `mention` | user mentionné | ligne `Mention` créée | seulement s'il peut voir le post |
| `reply` | auteur du parent | réponse créée | seulement s'il peut voir la réponse |
| `like` | auteur du post | like créé | selon `likes_visibility` de l'auteur du like (LIKE-04) |
| `repost` | auteur du post | republication créée | selon `reposts_visibility` (REPOST-05) |
| `post_removed` | auteur du post | post supprimé par la modération (ADM-06) | |
| `role_changed` | user concerné | changement de `role` (ADM-07) | |
| `message_request` | destinataire | *à venir avec les messages privés* | |

- **Exemple**:
```json
{
  "type": "notif.new",
  "data": {
    "id": 31,
    "type": "like",
    "actor": { "id": 4, "username": "charlie", "display_name": "Charlie", "avatar": null },
    "post": { "id": 12, "title": "Mon premier post", "is_reply": false },
    "created_at": "2026-12-01T14:30:00Z",
    "is_read": false
  }
}
```

### `notif.read`

- **Sens**: Serveur -> Client
- **Déclencheur**: `POST /api/v1/notifications/{id}/read/` ou `POST /api/v1/notifications/read-all/`, seulement si quelque chose a changé.
- **Destinataires**: toutes les connexions de l'user qui a lu (y compris l'onglet à l'origine de l'action).
- **Usage**: synchroniser la cloche et la liste entre les onglets.
- **Champs**:

| Champ | Type | Description |
|---|---|---|
| `id` | int \| `null` | Notification marquée comme lue ; `null` pour « tout marquer comme lu » |
| `unread_count` | int | Nouveau nombre de non-lues |

- **Exemple**:
```json
{ "type": "notif.read", "data": { "id": 31, "unread_count": 4 } }
```

### API REST associée (NOTIF-02)

| Méthode | URL | Réponse |
|---|---|---|
| `GET` | `/api/v1/notifications/` | liste paginée par curseur, plus récentes d'abord |
| `GET` | `/api/v1/notifications/unread-count/` | `{"unread_count": n}`, valeur initiale de la cloche |
| `POST` | `/api/v1/notifications/{id}/read/` | 204 |
| `POST` | `/api/v1/notifications/read-all/` | 204 |

Les notifications liées à un post supprimé (ou à un compte supprimé) n'apparaissent plus, sauf `post_removed` (NOTIF-04).

# 7. Fil d'actualité (`feed.*`)

### `feed.new_posts`

- **Sens**: Serveur -> Client
- **Déclencheur**:
  - un compte suivi publie un nouveau post (pas une réponse) ;
  - un compte suivi republie un post, si ses republications ne sont pas en visibilité `private`.
- **Destinataires**: les abonnés **acceptés** de l'auteur (ou de celui qui republie). L'auteur du post ne reçoit pas la republication de son propre post.
- **Usage**: afficher l'indicateur « N nouveaux posts » du fil Abonnements (FEED-03) ; le clic recharge le fil par l'API.
- **Exemple**:
```json
{
  "type": "feed.new_posts",
  "data": {
    "post_id": 42,
    "author_id": 7,
    "reposted_by_id": null
  }
}
```

# 8. Messages privés (`dm.*`)

### `dm.message`

- **Sens**: Serveur -> Client
- **Déclencheur**: un message est envoyé (`POST /api/v1/conversations/<id>/messages`).
- **Destinataires**: les connexions de l'expéditeur et du destinataire. Pour une demande de message, l'expéditeur seulement.
- **Exemple**:
```json
{
  "type": "dm.message",
  "data": {
    "id": 31,
    "conversation_id": 4,
    "sender": "alice",
    "content": "Salut !",
    "created_at": "2026-12-17T09:30:00Z",
    "read_at": null
  }
}
```

### `dm.request`

- **Sens**: Serveur -> Client
- **Déclencheur**: un message arrive dans une conversation en demande (§4.8).
- **Destinataires**: le destinataire de la demande.
- **Données**: les mêmes que `dm.message`.

# 9. À venir

| Type | Sens | Dépend de |
|---|---|---|
| `dm.typing` | Client -> Serveur puis Serveur -> Client | DM-06 (Could) |
| `dm.read` | Serveur -> Client | accusés de lecture, DM-06 (Could) |
