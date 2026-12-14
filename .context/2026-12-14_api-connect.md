# Pages du front branchées sur l'API du back

Branche `front/feat/api-connect`, créée depuis `frontend` (qui contient le back, PR #7). **Rien n'est poussé.**

Périmètre : l'interface du front seulement. Le back n'a pas été modifié. Le WebSocket n'est pas traité ici : c'est la tâche d'un autre membre (`origin/front/feat/websockets`).

## 1. Objectif

Brancher les pages existantes sur l'API du back, en suivant son OpenAPI (`/api/schema/`), et remonter les problèmes du back sans les corriger.

## 2. Fait

| Commit | Contenu |
|---|---|
| `feat(api): prepare the client and the dev server for the real backend` | `/` final sur les routes, cookie CSRF demandé avant la 1re écriture, `Retry-After` lu, proxy `/media`, `npm run dev:api`. |
| `feat(front): connect auth, profile and settings pages to the backend` | Connexion, inscription, profil et paramètres sur les routes du back. Mocks MSW alignés. |
| `fix(session): keep the me query when the user changes` | `qc.clear()` retirait la requête `me` sans prévenir les composants montés hors du routeur. `setSession()` vide le reste du cache et met `me` à jour. |

### Pages branchées

| Page | Routes du back |
|---|---|
| Connexion | `POST /auth/login/` : 401 `authentication_failed`, 429 `throttled` (compte à rebours depuis `Retry-After`), 403 `account_banned` |
| Inscription | `POST /auth/register/` avec `password_confirm` et `accept_terms`. Le back connecte le compte : on va sur `?next=`, plus sur `/verify-email` |
| Déconnexion, session | `POST /auth/logout/`, `GET /auth/me/`, `GET /auth/csrf/` |
| Profil (en-tête) | `GET /users/{username}/` : `post_count`, `follower_count`, `following_count`, `date_joined` |
| Paramètres · Profil | `PATCH /users/me/`, `PUT` et `DELETE /users/me/avatar/` |
| Paramètres · Compte | `POST /users/me/email/` (changement immédiat), `PATCH /users/me/` pour le username |
| Paramètres · Confidentialité | `PATCH /users/me/` |
| Paramètres · Sécurité | `POST /users/me/password/` avec `new_password_confirm` |

### Choix

- **Le contrat du back fait foi** : `Me` suit `MeSerializer` ; le profil prend les noms de `PublicProfileSerializer`.
- Ce que le back ne renvoie pas encore est complété au même endroit (`toProfile`, `features/social/api.ts`) :
  - pas de relation ;
  - pas de statut en ligne ;
  - nombre d'amis caché ;
  - contenu visible seulement si le compte est public ou si c'est le mien.
- `display_name` peut être vide : le username est affiché à la place.
- La vérification de disponibilité du username (`/usernames/{u}`) est facultative : sans elle, c'est le 409 du back qui tranche.
- Les messages du back sont en anglais : les cas courants sont traduits côté front (username ou email pris, mot de passe incorrect).
- Proxy Vite sans `changeOrigin` sur `/api` : Django voit l'hôte `localhost:3000`, et le contrôle d'origine CSRF passe sans `CSRF_TRUSTED_ORIGINS`.
- MSW reste le mode par défaut (`npm run dev`, Docker compris). `npm run dev:api` (ou `VITE_MSW=off`) parle au back.

## 3. Vérifié

- `typecheck`, `lint`, `format:check` et `build` passent ; chaque commit compile seul.
- **Back** lancé en local (Postgres et Redis jetables, `seed`), 143 tests au vert. Firefox headless, console propre :
  - mauvais mot de passe ;
  - connexion ;
  - profil privé ;
  - profil 404 ;
  - nom et bio ;
  - avatar (servi par `/media/`) ;
  - privé puis public ;
  - mot de passe (ancien faux, puis refus de Django « too common ») ;
  - email pris puis changé ;
  - username pris puis changé ;
  - déconnexion ;
  - inscription, et inscription avec un username pris.
- **Mode MSW** : connexion, fil, profils, paramètres, messages, inscription.

## 4. Retours pour le back

### 4.1 Champs manquants pour les pages existantes

- **`PublicProfileSerializer`** :
  - `id` ;
  - la relation : `relation` (none / following / requested) et `follows_me` ;
  - `is_online` (ACC-01) ;
  - `friends_count` ;
  - les droits de lecture du §3.1 : `can_see_content`, `can_see_likes`, `can_see_reposts` (ou la visibilité des listes).
- **Effet aujourd'hui** : sur le profil de bob, alice (son amie) voit « S'abonner » et « Ce compte est privé ».
- **`MeSerializer`** : `pending_requests_count` (bandeau des demandes, confirmation du passage en public).

### 4.2 Routes absentes de `frontend`

Le front les appelle déjà ; sans MSW, ces pages affichent une erreur :
- **en cours sur des branches back**, pas encore fusionnées :
  - `origin/back/feat/follows` : abonnements et listes ;
  - `origin/back/feat/posts` : posts, fils, onglets Posts et Réponses ;
- **sans branche** :
  - J'aime, republier ;
  - envoi de médias ;
  - onglets Médias, J'aime et Republications ;
  - suggestions ;
  - messages privés (`/conversations/…`, routes proposées dans `2026-12-03_dm-ui.md`) ;
  - disponibilité d'un username (facultatif) ;
  - vérification de l'email et mot de passe oublié (AUTH-04, AUTH-05, en Should).

### 4.3 Plus mineur

- **Messages en anglais** (`LANGUAGE_CODE = 'en-us'`) : les validateurs de Django arrivent tels quels (« This password is too common. »). `LANGUAGE_CODE = 'fr'` les traduirait d'un coup.
- **`account_banned`** : le motif est dans la phrase (« … Reason: x »). Un champ `details.reason` serait plus simple à afficher. Le format d'erreur du back n'a pas de `details`, alors que SPEC_TECH §3 et le front le prévoient.
- **Connexion refusée** : pas de nombre d'essais restants (le front s'en passe).
- **Changement d'email** : immédiat, sans lien de confirmation. Le front suit ; à confirmer si c'est voulu.

## 5. En attente

- Suppression du compte (ACC-09) : la route existe (`DELETE /users/me/`), mais la page front est prévue pour le S8.
- Brancher les abonnements, les fils et les posts quand `back/feat/follows` et `back/feat/posts` seront dans `frontend`.

## 6. Prochaines étapes

Relecture, puis fusion dans `frontend`. Transmettre le §4 au back.
