# S7 : administration, modération et recherche

Quatre branches empilées sur `frontend` (S6 mergé). **Rien n'est poussé.** Pas de ligne `Co-Authored-By`. Chaque commit compile seul (`tsc` et `eslint` vérifiés commit par commit).

| Branche | Créée depuis | Spec | Commits |
|---|---|---|---|
| `front/feat/admin-users` | `frontend` | ADM-01, ADM-02 | 3 |
| `front/feat/admin-actions` | `admin-users` | ADM-03 à 07 | 2 |
| `front/feat/admin-log` | `admin-actions` | ADM-08 | 2 |
| `front/feat/search` | `admin-log` | SEARCH-01 à 05, VIS-02 | 2 + ce rapport |

`search` part de `admin-log` pour réutiliser `Pagination`, `Segmented` et `useUrlParams` sans conflit. On merge les quatre dans cet ordre.

## 1. Objectif

Les tâches front du S7 de `docs/FRONT_PLAN.md`. Le back n'a **aucune route** d'administration ni de recherche : seul le modèle `moderation.ModerationLog` existe sur `origin/backend`. Tout passe donc par des mocks MSW, au format de SPEC_TECH §3 : pagination **par numéro de page** pour l'admin et la recherche.

## 2. Fait

### Design system et outils communs (`admin-users`)

| Élément | Rôle |
|---|---|
| `Segmented` | Choix unique en pastilles : rôle, statut, période, tri. Un `radiogroup`, flèches gauche et droite |
| `Pagination` | Précédent, « Page 2 sur 5 », Suivant. Rien s'il n'y a qu'une page |
| `Tag` | Deux nouveaux tons : `danger` (contour rouge : Banni) et `strong` (plein : Admin) |
| `useUrlParams` | Filtres d'une liste rangés dans l'URL. Changer un filtre ramène à la page 1 |
| `useSearchField` | Champ relié à l'URL : l'URL suit 300 ms après la dernière frappe, sans une entrée d'historique par lettre, et le champ suit « Précédent » |
| `NumberedPage<T>` | Type `{ count, next, previous, results }` |

### Administration

- **Accès** : `RequireAdmin` sur `/admin/*`.
  - Un visiteur part vers la connexion.
  - Un user sans le rôle voit « Accès réservé aux administrateurs ».
  - Le lien « Administration » de la nav ne s'affiche plus que pour les admins (avant, tout user connecté le voyait).
- **Liste des users (ADM-01)**, `/admin/users` :
  - recherche sur le username, le nom affiché ou l'email ;
  - filtres Rôle (Tous / Users / Admins) et Statut (Tous / Actifs / Bannis) ;
  - pages de 10, du plus récent au plus ancien ;
  - chaque ligne montre : avatar, étiquettes Admin / Banni / Privé, `@username · email`, date d'inscription, dernière activité ;
  - la page affichée reste visible, grisée, pendant le chargement de la suivante.
- **Fiche user (ADM-02)**, `/admin/users/:username` :
  - bandeau « Compte banni » avec le motif ;
  - toutes les infos : email, nom affiché, rôle, inscription, dernière activité, compte public ou privé, compteurs ;
  - liens « Voir le profil public » et « Historique de modération » ;
  - tous ses posts et réponses, même privés ou bannis.
- **Actions (ADM-03 à 07)**, dans la fiche :

| Action | Fenêtre |
|---|---|
| Remettre à zéro (ADM-03) | Cases Avatar / Bio / Nom affiché. Les champs déjà vides sont grisés. Motif facultatif |
| Bannir (ADM-04) | **Motif obligatoire** (500 caractères au plus) |
| Débannir (ADM-04) | Confirmation |
| Nommer admin / Retirer le rôle admin (ADM-07) | Confirmation |
| Supprimer le compte (ADM-05) | Il faut retaper le username. Motif facultatif. Retour à la liste ensuite |

  - Règles de §4.12 : sur soi-même, rien sauf la remise à zéro. Un admin doit être rétrogradé avant d'être banni. **Une action indisponible dit pourquoi**, à la place de sa description.
  - Chaque action affiche un toast (NOTIF-03), met la fiche à jour et relit le reste du cache, puisqu'un bannissement masque le contenu partout.
- **Supprimer un post (ADM-06)** : un admin a « Supprimer (modération) » dans le menu « … » du post de n'importe qui. Une fenêtre demande un motif facultatif. Le post affiche ensuite « Post supprimé par la modération », partout où il est en cache, fiche d'administration comprise.
- **Journal (ADM-08)**, `/admin/log` :
  - qui, quelle action, sur qui, quand (date complète au survol), avec quel motif ou « Sans motif » ;
  - le post visé, en lien ;
  - un compte supprimé depuis reste en trace : « @x (supprimé) » ;
  - filtres Tout / Bannissements / Suppressions / Profils / Rôles, et un filtre par compte (`?target=`) ouvert depuis la fiche ;
  - pages de 10.

### Recherche (`search`)

- `/search` est **ouverte aux visiteurs** (VIS-02) : la route sort de la zone connectée.
- **Posts (SEARCH-02 à 05)** :
  - mots-clés dans le titre et le texte, tous requis, sans tenir compte des accents ;
  - filtres Période (Tout / 24 h / 7 jours / 30 jours), Auteur (`@username`) et « Avec médias » ;
  - tri Plus récents / Plus populaires (J'aime + republications) ;
  - pages de 10.
- **Comptes (SEARCH-01)** : sur le username ou le nom affiché, username exact en premier, avec le bouton d'abonnement.
- Tout est dans l'URL (`/search?q=…&type=users&period=7d…`). Le champ de la colonne de droite mène à `/search?q=…`. Il est masqué sur `/search`, qui a son propre champ.
- Un J'aime, une republication ou un abonnement fait depuis les résultats les met à jour sur place : `updatePost` et `refreshSocial` connaissent les clés `['search', …]`.

### Mocks

- `aboumall` et `mehdi` sont admins.
- `promo_deals` et `troll_42` sont bannis, avec un post et une réponse.
- 6 comptes de plus, pour avoir deux pages.
- §3.3 appliqué : le contenu et le profil d'un banni sont masqués pour tous sauf les admins. Il n'est plus suggéré non plus.
- Journal de départ : 12 lignes, cohérentes avec les comptes et les posts.
- Suppression d'un compte : ses posts sont effacés. Ceux qui ont des réponses d'autres users restent comme trace sans auteur, une simplification du mock.

## 3. Vérifié

- `typecheck`, `lint`, `format:check` et `build` passent.
- Firefox headless (Playwright), en mode MSW, console de l'appli sans erreur ni avertissement. Scénarios :
  - **liste** : 19 comptes sur 2 pages, Bannis (2), Admins (2), recherche « lea » → Léa N., « Effacer les filtres », « Précédent » du navigateur (le champ suit), page hors limites avec « Revenir à la page 1 » ;
  - **fiche** : compte banni avec son motif, compte privé (posts visibles), compte inexistant ;
  - **actions** :
    - remise à zéro de la bio ;
    - bannir sans motif (refusé), puis avec ;
    - débannir ;
    - rétrograder `mehdi`, puis « Bannir » devient possible ;
    - sur `aboumall` (soi-même) : rôle, bannir et supprimer sont désactivés ;
    - suppression de `yanis` (18 comptes ensuite) ;
    - suppression d'un post depuis Explorer ;
  - **journal** : 12 lignes sur 2 pages, filtre Bannissements (4), nouvelle ligne après un bannissement, historique d'un compte depuis sa fiche, cible supprimée ;
  - **recherche** :
    - depuis la colonne de droite ;
    - tri, période, médias, auteur ;
    - comptes (« a » : 12 sur 2 pages) ;
    - aucun résultat ;
    - visiteur : bannis absents, posts d'un compte privé absents (`author=ines`), `/admin` renvoie vers la connexion ;
  - **mobile** 390 px : liste, journal, recherche ;
  - **non-régression** : fil, profil et ses onglets, listes, page d'un post, notifications, messages, demandes, paramètres, design system.
- Corrigé en route : la route MSW des suggestions plantait après la suppression d'un compte qu'elle suggère (`yanis`).

## 4. Routes de l'API attendues par le front (à valider avec le back)

Toutes en pagination par numéro de page (`{ count, next, previous, results }`, `?page=`). Les routes `/admin/*` répondent 403 si l'user n'est pas admin.

| Méthode et route | Usage |
|---|---|
| `GET /admin/users/?q=&role=user\|admin&banned=true\|false&page=` | ADM-01. Résultats `AdminUser` (voir `features/admin/api.ts`) : les champs de `accounts.User` (`email`, `role`, `is_banned`, `ban_reason`, `last_seen`, `date_joined`) plus les compteurs |
| `GET /admin/users/{username}/` | ADM-02 |
| `GET /admin/users/{username}/posts/` | ADM-02 : posts et réponses, même privés ou bannis, curseur, `FeedItem` |
| `POST /admin/users/{username}/reset/` `{ fields: ['avatar' \| 'bio' \| 'display_name'], reason }` | ADM-03, renvoie `AdminUser` |
| `POST /admin/users/{username}/ban/` `{ reason }` | ADM-04 : 400 si le motif est vide, 403 `cannot_target_self`, 409 `cannot_ban_admin` |
| `POST /admin/users/{username}/unban/` | ADM-04 |
| `POST /admin/users/{username}/role/` `{ role }` | ADM-07 : 403 `cannot_target_self`, 409 `last_admin`, 409 `user_banned` (pour promouvoir) |
| `DELETE /admin/users/{username}/` `{ reason }` | ADM-05 : 204. 403 `cannot_target_self`, 409 `cannot_delete_admin` |
| `DELETE /admin/posts/{id}/` `{ reason }` | ADM-06 : renvoie le `Post` avec `deleted: 'moderation'`, notifie l'auteur (`post_removed`) |
| `GET /admin/log/?action=ban,unban&target=&page=` | ADM-08 : `{ id, admin: { username, display_name, avatar } \| null, action, target_username, target_exists, target_post: { id, title } \| null, reason, created_at }` |
| `GET /search/users/?q=&page=` | SEARCH-01 : `UserSummary`, bannis exclus |
| `GET /search/posts/?q=&author=&media=true&period=24h\|7d\|30d&sort=popular&page=` | SEARCH-02 à 04 : `Post`, dans la limite de ce que le viewer peut voir (§3) |

`target_exists` n'est pas dans `ModerationLog` : le back le déduit de `target_user` (`SET_NULL`).

## 5. Décisions et écarts

- **Supprimer un admin** : refusé tant qu'il n'est pas rétrogradé, comme pour le bannir. La spec ne le dit que pour le bannissement. À confirmer.
- **Motif** : obligatoire pour bannir (spec). Facultatif pour les autres actions, mais toujours proposé, puisque le journal a un champ `reason`.
- **« Il reste au moins un admin »** : la règle est vérifiée par le mock (409 `last_admin`). Depuis l'interface, on ne l'atteint pas : on ne peut pas se rétrograder soi-même.
- **Recherche des posts** : réponses comprises. Une recherche sans mot-clé mais avec un auteur liste tous ses posts.
- **Un admin voit les bannis** dans la recherche et les fils (§3.3 : « masqué pour tout le monde sauf les admins »).
- Fiche et journal : largeur normale (620 px), sans prendre la colonne de droite.

## 6. En attente / à valider

- Toutes les routes du §4, avec le back.
- **Pas de lien Administration sur mobile** : la barre du bas n'a que les 6 entrées principales, et Paramètres n'y est pas non plus. À traiter avec la passe responsive du S8 (`front/fix/responsive`).
- Dans les mocks, le viewer est toujours `aboumall`, admin. La vue « Accès réservé » d'un user sans le rôle n'a donc pas été vue en vrai.
- Faut-il ajouter `Segmented` et `Pagination` à `DESIGN_SYSTEM.md` et à la page `/design-system` ? On aurait 27 composants. À voir avec `front/chore/ds-docs` (S9).
- Pas de maquette flat lines pour l'administration ni pour la recherche : à relire visuellement.

## 7. Prochaines étapes

1. Relecture, puis merge des quatre branches dans `frontend`, dans l'ordre du tableau. Ensuite, push.
2. Transmettre le §4 au back.
3. S8 : pages légales, accès visiteur, export et suppression du compte, passe responsive.
