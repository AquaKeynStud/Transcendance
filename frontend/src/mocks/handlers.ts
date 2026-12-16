import { delay, http, HttpResponse } from 'msw';
import type { FeedItem, Media, UserSummary } from '@/lib/types';
import {
  canSeePost,
  db,
  engagedBy,
  exploreFeed,
  followingFeed,
  getUser,
  isAdmin,
  item,
  lists,
  ME,
  meProfile,
  pendingRequests,
  profile,
  profileTab,
  rel,
  repliesOf,
  serialize,
  summary,
} from '@/mocks/db';
import { adminHandlers } from '@/mocks/admin';
import { authHandlers, viewer } from '@/mocks/auth';
import { dmHandlers } from '@/mocks/dm';
import { notificationHandlers } from '@/mocks/notifications';
import { searchHandlers } from '@/mocks/search';

// Handlers MSW : ils suivent le contrat de docs/SPEC_TECH.md (§2, §3) en attendant l'OpenAPI.
// Les routes de l'API sont des propositions du front : voir .context/2026-11-24_pages-s3-s4.md.

const API = '/api/v1';
const PAGE = 10;

const err = (status: number, code: string, message: string, fields?: Record<string, string[]>) =>
  HttpResponse.json({ error: { code, message, ...(fields ? { fields } : {}) } }, { status });
const notAuth = () => err(401, 'not_authenticated', 'Connectez-vous pour continuer.');
const notFound = () => err(404, 'not_found', 'Cette page n’existe pas.');

/** Pagination par curseur (le curseur est un simple décalage ici). */
function page<T>(request: Request, all: T[]) {
  const url = new URL(request.url);
  const start = Number(url.searchParams.get('cursor') ?? 0);
  const results = all.slice(start, start + PAGE);
  const next = start + PAGE < all.length ? new URL(url) : null;
  next?.searchParams.set('cursor', String(start + PAGE));
  return HttpResponse.json({ next: next?.toString() ?? null, previous: null, results });
}

const wait = () => delay(250 + Math.random() * 350);

export const handlers = [
  // ------------------------------------------------------------ Session (§2)
  ...authHandlers,
  ...dmHandlers,
  ...notificationHandlers,
  ...adminHandlers,
  ...searchHandlers,
  http.get(`${API}/auth/csrf`, () => new HttpResponse(null, { status: 204 })),
  http.get(`${API}/auth/me`, async () => {
    await delay(150);
    return viewer() ? HttpResponse.json(meProfile()) : notAuth();
  }),

  // ------------------------------------------------------------ Profils (ACC-01, ACC-02)
  http.get(`${API}/users/suggestions`, async () => {
    await wait();
    const v = viewer();
    const list = ['hugo', 'sami', 'camille', 'yanis', 'mehdi']
      .map(getUser)
      // Un compte supprimé ou banni n'est pas suggéré (ADM-04, ADM-05).
      .filter((u) => !!u && !u.is_banned)
      .map((u) => u!)
      .filter((u) => !v || !rel(v, u.username))
      .slice(0, 3)
      .map((u) => summary(v, u));
    return HttpResponse.json(list);
  }),
  http.get(`${API}/users/:username`, async ({ params }) => {
    await wait();
    const u = getUser(String(params.username));
    // Compte banni : introuvable, sauf pour un admin (§3.3).
    if (!u || (u.is_banned && !isAdmin(viewer()))) return notFound();
    return HttpResponse.json(profile(viewer(), u));
  }),
  http.get(`${API}/users/:username/:tab`, async ({ params, request }) => {
    await wait();
    const v = viewer();
    const u = getUser(String(params.username));
    const tab = String(params.tab);
    if (!u) return notFound();
    const p = profile(v, u);
    if (!p.can_see_content)
      return err(
        403,
        'private_account',
        'Ce compte est privé : abonnez-vous pour voir son contenu.',
      );
    if (tab === 'followers' || tab === 'following' || tab === 'friends') {
      const users: UserSummary[] = lists[tab](u.username).map((n) => summary(v, getUser(n)!));
      return page(request, users);
    }
    if (!['posts', 'replies', 'media', 'likes', 'reposts'].includes(tab)) return notFound();
    if ((tab === 'likes' && !p.can_see_likes) || (tab === 'reposts' && !p.can_see_reposts))
      return err(403, 'hidden_by_owner', 'Ce compte a masqué cette liste.');
    return page<FeedItem>(request, profileTab(v, u, tab));
  }),

  // ------------------------------------------------------------ Abonnements (SOC)
  http.post(`${API}/users/:username/follow`, async ({ params }) => {
    await wait();
    const v = viewer();
    if (!v) return notAuth();
    const u = getUser(String(params.username));
    if (!u || u.username === v) return notFound();
    db.follows.set(`${v}>${u.username}`, u.is_private ? 'pending' : 'accepted');
    return HttpResponse.json(profile(v, u));
  }),
  http.delete(`${API}/users/:username/follow`, async ({ params }) => {
    await wait();
    const v = viewer();
    if (!v) return notAuth();
    const u = getUser(String(params.username));
    if (!u) return notFound();
    db.follows.delete(`${v}>${u.username}`);
    return HttpResponse.json(profile(v, u));
  }),
  http.delete(`${API}/me/followers/:username`, async ({ params }) => {
    await wait();
    db.follows.delete(`${String(params.username)}>${ME}`);
    return new HttpResponse(null, { status: 204 });
  }),
  http.get(`${API}/me/follow-requests`, async ({ request }) => {
    await wait();
    const list = pendingRequests()
      .map((u) => ({
        user: summary(ME, getUser(u)!),
        created_at: db.followDates.get(`${u}>${ME}`) ?? new Date().toISOString(),
      }))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    return page(request, list);
  }),
  http.post(`${API}/me/follow-requests/:username/:action`, async ({ params }) => {
    await wait();
    const key = `${String(params.username)}>${ME}`;
    if (db.follows.get(key) !== 'pending') return notFound();
    if (params.action === 'accept') db.follows.set(key, 'accepted');
    else if (params.action === 'reject') db.follows.delete(key);
    else return notFound();
    return HttpResponse.json(summary(ME, getUser(String(params.username))!));
  }),

  // ------------------------------------------------------------ Paramètres (ACC-03 à 06)
  // Mêmes routes que le back : PATCH /users/me/ pour le profil, le username et la confidentialité.
  http.patch(`${API}/users/me`, async ({ request }) => {
    await wait();
    const body = (await request.json()) as {
      display_name?: string;
      bio?: string;
      username?: string;
      is_private?: boolean;
      likes_visibility?: 'public' | 'followers' | 'private';
      reposts_visibility?: 'public' | 'followers' | 'private';
    };
    const u = getUser(ME)!;
    const fields: Record<string, string[]> = {};
    if (body.display_name !== undefined && body.display_name.length > 50)
      fields.display_name = ['Ensure this field has no more than 50 characters.'];
    if (body.bio !== undefined && body.bio.length > 160)
      fields.bio = ['Ensure this field has no more than 160 characters.'];
    if (body.username !== undefined && !/^\w{3,20}$/.test(body.username))
      fields.username = ['Enter a valid username.'];
    if (Object.keys(fields).length)
      return err(400, 'validation_error', 'Some fields are invalid.', fields);
    if (
      body.username !== undefined &&
      [...db.users.keys()].some((n) => n.toLowerCase() === body.username!.toLowerCase() && n !== ME)
    )
      return err(409, 'conflict', 'This username is already taken.', {
        username: ['This username is already taken.'],
      });
    if (body.display_name !== undefined) u.display_name = body.display_name.trim();
    if (body.bio !== undefined) u.bio = body.bio;
    if (body.is_private === false && u.is_private)
      // §3.1 : en passant public, les demandes en attente sont acceptées.
      for (const r of pendingRequests()) db.follows.set(`${r}>${ME}`, 'accepted');
    if (body.is_private !== undefined) u.is_private = body.is_private;
    if (body.likes_visibility) u.likes_visibility = body.likes_visibility;
    if (body.reposts_visibility) u.reposts_visibility = body.reposts_visibility;
    // La maquette garde @aboumall comme identifiant de session : le username ne change qu'à l'affichage.
    return HttpResponse.json({ ...meProfile(), username: body.username ?? ME });
  }),
  http.put(`${API}/users/me/avatar`, async ({ request }) => {
    await delay(600);
    const file = (await request.formData()).get('avatar');
    if (!(file instanceof File))
      return err(400, 'validation_error', 'Some fields are invalid.', {
        avatar: ['No file was submitted.'],
      });
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
      return err(400, 'validation_error', 'Some fields are invalid.', {
        avatar: ['Use a JPG, PNG or WEBP image.'],
      });
    if (file.size > 2 * 1_048_576) return err(413, 'file_too_large', 'This file is too large.');
    getUser(ME)!.avatar = URL.createObjectURL(file);
    return HttpResponse.json(meProfile());
  }),
  http.delete(`${API}/users/me/avatar`, async () => {
    await wait();
    getUser(ME)!.avatar = null;
    return HttpResponse.json(meProfile());
  }),
  // Comme le back : l'adresse change tout de suite (pas de lien de confirmation).
  http.post(`${API}/users/me/email`, async ({ request }) => {
    await wait();
    const { email, current_password } = (await request.json()) as Record<string, string>;
    if (current_password !== db.password)
      return err(400, 'validation_error', 'Some fields are invalid.', {
        current_password: ['Wrong password.'],
      });
    if (email === 'lea@exemple.fr')
      return err(409, 'conflict', 'This email is already in use.', {
        email: ['This email is already in use.'],
      });
    db.email = email ?? db.email;
    return HttpResponse.json(meProfile());
  }),
  // Proposition du front, pas encore dans le back : le formulaire s'en passe s'il manque.
  http.get(`${API}/usernames/:username`, async ({ params }) => {
    await delay(400);
    const name = String(params.username).toLowerCase();
    const taken =
      name === 'admin' || [...db.users.keys()].some((u) => u.toLowerCase() === name && u !== ME);
    return HttpResponse.json({ available: !taken });
  }),
  http.post(`${API}/users/me/password`, async ({ request }) => {
    await wait();
    const { current_password, new_password, new_password_confirm } =
      (await request.json()) as Record<string, string>;
    if (current_password !== db.password)
      return err(400, 'validation_error', 'Some fields are invalid.', {
        current_password: ['Wrong password.'],
      });
    if (new_password !== new_password_confirm)
      return err(400, 'validation_error', 'Some fields are invalid.', {
        new_password_confirm: ['Passwords do not match.'],
      });
    db.password = new_password ?? db.password;
    return new HttpResponse(null, { status: 204 });
  }),

  // ------------------------------------------------------------ Fils (FEED-01, FEED-02)
  http.get(`${API}/feed/following`, async ({ request }) => {
    await delay(500 + Math.random() * 400);
    const v = viewer();
    return v ? page(request, followingFeed(v)) : notAuth();
  }),
  http.get(`${API}/feed/explore`, async ({ request }) => {
    await delay(500 + Math.random() * 400);
    return page(request, exploreFeed(viewer()));
  }),

  // ------------------------------------------------------------ Posts (POST, MEDIA, LIKE, REPOST)
  http.post(`${API}/media`, async ({ request }) => {
    await delay(800);
    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) return err(400, 'validation_error', 'Aucun fichier.');
    const type: Media['type'] =
      file.type === 'image/gif' ? 'gif' : file.type.startsWith('video') ? 'video' : 'image';
    const media: Media = {
      id: db.nextMediaId++,
      type,
      url: URL.createObjectURL(file),
      width: Number(form.get('width')) || 1600,
      height: Number(form.get('height')) || 900,
      duration: form.get('duration') ? Number(form.get('duration')) : null,
    };
    db.uploads.set(media.id, media);
    return HttpResponse.json(media, { status: 201 });
  }),
  http.post(`${API}/posts`, async ({ request }) => {
    await wait();
    const v = viewer();
    if (!v) return notAuth();
    const body = (await request.json()) as {
      title?: string;
      content: string;
      media_ids: number[];
      parent_id?: number;
    };
    const content = body.content.trim();
    const media = body.media_ids.map((m) => db.uploads.get(m)).filter((m): m is Media => !!m);
    if (body.content.length > 500)
      return err(400, 'validation_error', 'Texte trop long.', {
        content: ['500 caractères maximum.'],
      });
    let title: string | null = null;
    let parent: number | null = null;
    if (body.parent_id !== undefined) {
      // POST-03 : une réponse n'a pas de titre, et contient du texte ou un média.
      const p = db.posts.get(body.parent_id);
      if (!p || !canSeePost(v, p)) return notFound();
      if (p.deleted) return err(409, 'post_deleted', 'On ne peut pas répondre à un post supprimé.');
      if (!content && !media.length)
        return err(400, 'validation_error', 'Réponse vide.', {
          content: ['Écrivez un texte ou ajoutez un média.'],
        });
      parent = p.id;
    } else {
      title = (body.title ?? '').trim();
      if (title.length < 3 || title.length > 120)
        return err(400, 'validation_error', 'Titre invalide.', {
          title: ['Le titre doit faire 3 à 120 caractères.'],
        });
    }
    const id = db.nextPostId++;
    db.posts.set(id, {
      id,
      author: v,
      title,
      content,
      media,
      parent,
      created_at: new Date().toISOString(),
      edited_at: null,
      deleted: null,
      extra_likes: 0,
      extra_reposts: 0,
    });
    return HttpResponse.json(item(v, db.posts.get(id)!), { status: 201 });
  }),
  // POST-04 : le post, la chaîne de ses parents, ses réponses.
  http.get(`${API}/posts/:id`, async ({ params }) => {
    await wait();
    const v = viewer();
    const p = db.posts.get(Number(params.id));
    if (!p) return notFound();
    if (!canSeePost(v, p)) return err(403, 'private_account', 'Ce post est sur un compte privé.');
    return HttpResponse.json(serialize(v, p));
  }),
  http.get(`${API}/posts/:id/ancestors`, async ({ params }) => {
    await wait();
    const v = viewer();
    const p = db.posts.get(Number(params.id));
    if (!p || !canSeePost(v, p)) return notFound();
    // Du post d'origine au parent direct ; la chaîne s'arrête au premier parent invisible.
    const chain = [];
    for (let q = p.parent ? db.posts.get(p.parent) : undefined; q;) {
      if (!canSeePost(v, q)) break;
      chain.unshift(serialize(v, q));
      q = q.parent ? db.posts.get(q.parent) : undefined;
    }
    return HttpResponse.json(chain);
  }),
  http.get(`${API}/posts/:id/replies`, async ({ params, request }) => {
    await wait();
    const v = viewer();
    const p = db.posts.get(Number(params.id));
    if (!p || !canSeePost(v, p)) return notFound();
    return page(
      request,
      repliesOf(p.id)
        .filter((r) => canSeePost(v, r))
        .map((r) => serialize(v, r)),
    );
  }),
  // LIKE-02 : qui a liké, qui a republié. Lisible par les visiteurs, filtré selon §3.2.
  ...(['likes', 'reposts'] as const).map((kind) =>
    http.get(`${API}/posts/:id/${kind}`, async ({ params, request }) => {
      await wait();
      const v = viewer();
      const p = db.posts.get(Number(params.id));
      if (!p || p.deleted || !canSeePost(v, p)) return notFound();
      return page<UserSummary>(request, engagedBy(v, p, kind));
    }),
  ),
  http.patch(`${API}/posts/:id`, async ({ params, request }) => {
    await wait();
    const p = db.posts.get(Number(params.id));
    if (!p || p.deleted) return notFound();
    if (p.author !== viewer()) return err(403, 'forbidden', 'Ce post n’est pas à vous.');
    const body = (await request.json()) as {
      title?: string;
      content?: string;
      media_ids?: number[];
    };
    if (body.title !== undefined) {
      const t = body.title.trim();
      if (p.title !== null && (t.length < 3 || t.length > 120))
        return err(400, 'validation_error', 'Titre invalide.', {
          title: ['Le titre doit faire 3 à 120 caractères.'],
        });
      p.title = t;
    }
    if (body.content !== undefined) p.content = body.content.trim();
    // POST-06 : on peut seulement retirer des médias.
    if (body.media_ids) p.media = p.media.filter((m) => body.media_ids!.includes(m.id));
    p.edited_at = new Date().toISOString();
    return HttpResponse.json(serialize(ME, p));
  }),
  http.delete(`${API}/posts/:id`, async ({ params }) => {
    await wait();
    const p = db.posts.get(Number(params.id));
    if (!p || p.deleted) return notFound();
    if (p.author !== viewer()) return err(403, 'forbidden', 'Ce post n’est pas à vous.');
    // §4.4.1 : la trace reste, le contenu, les J'aime et les republications partent.
    p.deleted = 'author';
    for (const map of [db.likes, db.reposts])
      for (const k of [...map.keys()]) if (k.endsWith(`:${p.id}`)) map.delete(k);
    return HttpResponse.json(serialize(ME, p));
  }),
  ...(['like', 'repost'] as const).flatMap((kind) => [
    http.post(`${API}/posts/:id/${kind}`, async ({ params }) => {
      await delay(200);
      const v = viewer();
      if (!v) return notAuth();
      const p = db.posts.get(Number(params.id));
      if (!p || p.deleted || !canSeePost(v, p)) return notFound();
      if (kind === 'repost' && getUser(p.author)!.is_private && p.author !== v)
        return err(403, 'private_repost', 'Impossible de republier le post d’un compte privé.');
      (kind === 'like' ? db.likes : db.reposts).set(`${v}:${p.id}`, new Date().toISOString());
      return HttpResponse.json(serialize(v, p));
    }),
    http.delete(`${API}/posts/:id/${kind}`, async ({ params }) => {
      await delay(200);
      const v = viewer();
      if (!v) return notAuth();
      const p = db.posts.get(Number(params.id));
      if (!p) return notFound();
      (kind === 'like' ? db.likes : db.reposts).delete(`${v}:${p.id}`);
      return HttpResponse.json(serialize(v, p));
    }),
  ]),
];
