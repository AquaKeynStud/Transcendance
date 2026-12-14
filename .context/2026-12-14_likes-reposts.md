# S6 : liste des J'aime et des republications (LIKE-02)

Branche `front/feat/likes-reposts`, créée depuis `frontend` (S5 mergé). **Rien n'est poussé.** Pas de ligne `Co-Authored-By`.

## 1. État du S6 côté front

| Branche du plan | Spec | État |
|---|---|---|
| `likes-reposts` | LIKE, REPOST | ✅ Boutons faits au S4. La liste des comptes (LIKE-02) est faite ici |
| `profile-tabs` | ACC-02 | ✅ Déjà fait : 5 onglets filtrés selon §3.2 |
| `online-status` | ACC-07 | ✅ Interface faite. Mise à jour en direct : membre WebSocket |
| 🟨 `notifications-ui` | NOTIF-01, NOTIF-02 | ❌ Page `/notifications` vide. `origin/front/feat/websockets` ajoute le compteur de la cloche, pas la page. À attribuer |

## 2. Fait

| Commit | Contenu |
|---|---|
| `feat(mocks): list the accounts that liked or reposted a post` | `GET /posts/{id}/likes` et `/posts/{id}/reposts` : comptes du plus récent au plus ancien, filtrés selon la visibilité de chacun (§3.2). J'aime de départ sur le post 4 : cas visibles et cachés |
| `feat(posts): show who liked or reposted a post` | Fenêtre « Réactions » avec deux onglets (`EngagementModal`) |

- **Ouverture** : la ligne « N republications · N J'aime » de la page d'un post, ou « Voir les réactions » dans le menu « … » de chaque post.
- **Liste** : `UserRow` avec bouton d'abonnement, chargement au défilement, hauteur fixe pour que la fenêtre ne saute pas entre les onglets.
- **Comptes cachés** : le compteur compte tout le monde, la liste non. Une note en bas dit combien de comptes ne sont pas affichés.
- La liste se met à jour après un like, une republication ou un abonnement.

## 3. Vérifié

- `typecheck`, `lint`, `format:check` et `build` passent.
- Firefox headless (Playwright), en mode MSW, sans erreur ni avertissement dans la console :
  - visiteur : les J'aime d'`aboumall` (compte privé) et de `lea_n` (abonnés seulement) sont cachés ;
  - connecté : `lea_n` apparaît, `mehdi` (privé) et `camille` (compte privé non suivi) restent cachés ;
  - changement d'onglet, Échap, retrait de mon like puis liste à jour, ouverture depuis le menu du fil ;
  - mobile 390 px.

## 4. Retours pour le back

Branches distantes vérifiées le 14 déc. : **aucune ne crée de like ni de republication**.

- `back/feat/posts` renvoie déjà `likes_count`, `reposts_count`, `liked` et `reposted`, mais `reposted_by` vaut toujours `null`.
- `realtime/handlers.py` (`like_created`, `repost_created`) est prêt pour les notifications et « X a republié ». Rien ne crée encore de `Like` ni de `Repost` par l'API.

Routes manquantes, au format des mocks du front :

| Spec | Route |
|---|---|
| LIKE-01, REPOST-01 | `POST` / `DELETE /posts/{id}/like/` et `/posts/{id}/repost/`, qui renvoient le post à jour |
| LIKE-02 | `GET /posts/{id}/likes/` et `/posts/{id}/reposts/` : page par curseur de `UserSummary`, du plus récent au plus ancien, filtrée selon §3.2. 404 si le post est supprimé ou invisible |
| REPOST-02 | Republications dans `feed/following/`, avec `reposted_by` rempli |
| REPOST-03 | 403 `private_repost` sur la republication d'un post d'un compte privé |
| ACC-02 | `GET /users/{username}/likes/`, `/reposts/` et `/media/`. 403 `hidden_by_owner` si la visibilité le refuse |
| POST-04 (S5) | `GET /posts/{id}/ancestors/` et `/posts/{id}/replies/` |

## 5. À valider en équipe

- **Republier son propre post quand on a un compte privé** : autorisé par le front et les mocks. La spec (REPOST-03) interdit de republier un post d'un compte privé, sans exception pour l'auteur.
- **Page Notifications** : front ou membre WebSocket ?

## 6. Prochaines étapes

1. Relecture, puis merge de la branche dans `frontend`.
2. Page Notifications, selon la réponse ci-dessus.
3. Brancher likes et republications sur le vrai back quand les routes du §4 seront dans `frontend`.
