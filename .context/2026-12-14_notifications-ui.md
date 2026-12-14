# S6 : page Notifications (NOTIF-02)

Branche `front/feat/notifications-ui`, créée depuis `frontend` (S6 et `api-connect` mergés). **Rien n'est poussé.** Pas de ligne `Co-Authored-By`.

## 1. Objectif

Remplacer la page vide `/notifications`. Le plan la marque 🟨 au S6 : la page passe par l'API REST, le temps réel reste au membre WebSocket.

## 2. Fait

| Commit | Contenu |
|---|---|
| `feat(notifications): add the notifications API client and mocks` | `features/notifications/api.ts` et `mocks/notifications.ts` |
| `feat(notifications): add the notifications page` | `NotificationsPage` et la route |

**Contrat** : celui de `back/feat/notifications`, pas encore mergée.
- `GET /notifications/` : page par curseur, de la plus récente à la plus ancienne.
- `GET /notifications/unread-count/` : `{ unread_count }`.
- `POST /notifications/{id}/read/` et `POST /notifications/read-all/` : 204.
- Format : `{ id, type, actor, post: { id, title, is_reply }, created_at, is_read, role? }`.

**Page**
- Chaque ligne : avatar de l'auteur avec une pastille de type (couleur et icône), phrase, date relative (date complète au survol), titre du post s'il en a un.
- Non lue : fond léger, texte en couleur pleine, point à droite. « N non lues » dans l'en-tête.
- Un clic marque la notification comme lue et ouvre :

| Type | Destination |
|---|---|
| `follow`, `follow_accepted` | Profil de l'auteur |
| `follow_request` | `/requests` |
| `message_request` | `/messages?box=requests` |
| `mention`, `reply`, `like`, `repost`, `post_removed` | Page du post |
| `role_changed` | `/admin` si promu, sinon rien |

- « Tout marquer comme lu », avec un toast. La mise à jour est immédiate, et annulée si l'API refuse.
- Chargement au défilement, squelettes, état vide, état d'erreur.

**Pour la branche WebSocket** : les clés de cache sont les mêmes que dans `origin/front/feat/websockets` (`['notifications', 'list']`, `['notifications', 'unread-count']`). Lire une notification invalide `['notifications']`, donc le compteur de la cloche suit. Le type s'appelle `AppNotification`, pour ne pas masquer l'API `Notification` du navigateur. Sa branche pourra l'importer depuis `features/notifications/api.ts`.

**Pas fait ici** : le compteur de la cloche (NOTIF-01), déjà fait par `front/feat/websockets`. Je n'ai pas touché à `Sidebar.tsx`, pour éviter un conflit.

## 3. Vérifié

- `typecheck`, `lint`, `format:check` et `build` passent.
- Firefox headless (Playwright), en mode MSW, sans erreur ni avertissement dans la console :
  - visiteur renvoyé vers la connexion ;
  - 15 notifications, 5 non lues, deuxième page chargée au défilement ;
  - clic : `/posts/1`, puis « 4 non lues » au retour ;
  - « Tout marquer comme lu » : « Tout est lu » ;
  - NOTIF-04 : après la suppression du post 18, sa notification disparaît (14 restantes) ;
  - mobile 390 px.

## 4. Retours pour le back

- `back/feat/notifications` n'est pas dans `frontend` : avec la vraie API, la page affiche « Notifications indisponibles » (404).
- La sérialisation ne renvoie pas d'extrait du texte : une notification de réponse, de mention dans une réponse ou de like d'une réponse n'a rien d'autre à afficher que la phrase. Un champ `excerpt` (début du texte) rendrait la liste plus lisible.
