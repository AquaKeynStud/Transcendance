import { delay, http, HttpResponse } from 'msw';
import type { AdminUser } from '@/features/admin/api';
import { db, getUser, isAdmin, item, ME, profile, serialize, type ModAction } from '@/mocks/db';
import { viewer } from '@/mocks/auth';

// Administration (ADM-01, ADM-02). Le back n'a pas encore ces routes : ce sont des propositions
// du front, au format de SPEC_TECH §3 (pagination par numéro de page pour l'admin).

const API = '/api/v1';
const PAGE_SIZE = 10;
const CURSOR_PAGE = 10;

const wait = () => delay(200 + Math.random() * 300);
const err = (status: number, code: string, message: string) =>
  HttpResponse.json({ error: { code, message } }, { status });

/** null si le viewer est admin, sinon la réponse d'erreur (401 ou 403). */
function denied() {
  const v = viewer();
  if (!v) return err(401, 'not_authenticated', 'Connectez-vous pour continuer.');
  if (!isAdmin(v)) return err(403, 'permission_denied', 'Réservé aux administrateurs.');
  return null;
}

type Row = NonNullable<ReturnType<typeof getUser>>;

export function adminUser(u: Row): AdminUser {
  const p = profile(ME, u);
  return {
    id: u.id,
    username: u.username,
    display_name: u.display_name,
    email: u.username === ME ? db.email : u.email,
    avatar: u.avatar,
    bio: u.bio,
    role: u.role,
    is_private: u.is_private,
    is_banned: u.is_banned,
    ban_reason: u.ban_reason,
    date_joined: u.created_at,
    last_seen: u.online ? new Date().toISOString() : u.last_seen,
    post_count: p.post_count,
    follower_count: p.follower_count,
    following_count: p.following_count,
  };
}

/** Pagination par numéro de page : `{ count, next, previous, results }`. */
export function numbered<T>(request: Request, all: T[], size = PAGE_SIZE) {
  const url = new URL(request.url);
  const pages = Math.max(1, Math.ceil(all.length / size));
  const n = Number(url.searchParams.get('page') ?? 1);
  if (!Number.isInteger(n) || n < 1 || n > pages)
    return err(404, 'not_found', 'Cette page n’existe pas.');
  const link = (to: number) => {
    const u = new URL(url);
    u.searchParams.set('page', String(to));
    return u.toString();
  };
  return HttpResponse.json({
    count: all.length,
    next: n < pages ? link(n + 1) : null,
    previous: n > 1 ? link(n - 1) : null,
    results: all.slice((n - 1) * size, n * size),
  });
}

const REASON_MAX = 500;

/** Ajoute une ligne au journal de modération (ADM-08). */
export function logAction(
  action: ModAction,
  target: string,
  o: { reason?: string; post?: number | null } = {},
) {
  db.modLog.unshift({
    id: db.nextLogId++,
    admin: viewer(),
    action,
    target_username: target,
    target_post: o.post ?? null,
    reason: o.reason ?? '',
    created_at: new Date().toISOString(),
  });
}

async function reasonOf(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { reason?: unknown };
  return typeof body.reason === 'string' ? body.reason.trim() : '';
}

/** Règles de SPEC_FONC §4.12 : pas sur soi-même. */
const self = (username: string) =>
  username === viewer()
    ? err(
        403,
        'cannot_target_self',
        'Vous ne pouvez pas faire cette action sur votre propre compte.',
      )
    : null;

const tooLong = () =>
  HttpResponse.json(
    {
      error: {
        code: 'validation_error',
        message: 'Certains champs sont invalides.',
        fields: { reason: [`${REASON_MAX} caractères au plus.`] },
      },
    },
    { status: 400 },
  );

const admins = () => [...db.users.values()].filter((u) => u.role === 'admin');

// Journal de départ (ADM-08), cohérent avec les comptes et les posts des mocks.
{
  const now = Date.now();
  const at = (min: number) => new Date(now - min * 60_000).toISOString();
  const H = 60;
  const D = 24 * H;
  const seed: [number, string, ModAction, string, string, number | null][] = [
    [5 * H, 'mehdi', 'delete_post', 'jade', 'Post publicitaire sans rapport avec le sujet.', 8],
    [D + 3 * H, 'aboumall', 'ban', 'troll_42', 'Insultes répétées envers plusieurs membres.', null],
    [D + 5 * H, 'mehdi', 'edit_profile', 'troll_42', 'Bio insultante.', null],
    [2 * D, 'mehdi', 'unban', 'hugo', '', null],
    [3 * D, 'aboumall', 'ban', 'hugo', 'Spam de liens vers son stream.', null],
    [
      3 * D + 2 * H,
      'aboumall',
      'ban',
      'promo_deals',
      'Spam : liens publicitaires publiés en boucle dans les réponses.',
      null,
    ],
    [4 * D, 'aboumall', 'delete_user', 'cheap_followers', 'Compte de vente d’abonnés.', null],
    [5 * D, 'mehdi', 'edit_profile', 'camille', 'Avatar inapproprié.', null],
    [7 * D, 'aboumall', 'promote', 'mehdi', '', null],
    [8 * D, 'aboumall', 'delete_user', 'bot_4271', 'Compte automatisé.', null],
    [9 * D, 'aboumall', 'demote', 'theok', 'Fin de la période de test.', null],
    [12 * D, 'aboumall', 'promote', 'theok', 'Période de test de la modération.', null],
  ];
  for (const [min, admin, action, target, reason, post] of seed)
    db.modLog.push({
      id: db.nextLogId++,
      admin,
      action,
      target_username: target,
      target_post: post,
      reason,
      created_at: at(min),
    });
}

/** Une ligne du journal, au format de l'API. */
function logEntry(r: (typeof db.modLog)[number]) {
  const a = r.admin ? getUser(r.admin) : null;
  const target = getUser(r.target_username);
  const post = r.target_post ? db.posts.get(r.target_post) : null;
  return {
    id: r.id,
    admin: a ? { username: a.username, display_name: a.display_name, avatar: a.avatar } : null,
    action: r.action,
    target_username: r.target_username,
    /** false si le compte a été supprimé depuis : le username reste comme trace. */
    target_exists: !!target,
    target_post: r.target_post ? { id: r.target_post, title: post?.title ?? null } : null,
    reason: r.reason,
    created_at: r.created_at,
  };
}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

export const adminHandlers = [
  // ADM-01 : recherche (username, nom affiché, email), filtres rôle et banni, du plus récent au plus ancien.
  http.get(`${API}/admin/users`, async ({ request }) => {
    await wait();
    const no = denied();
    if (no) return no;
    const params = new URL(request.url).searchParams;
    const q = fold(params.get('q')?.trim() ?? '');
    const role = params.get('role');
    const banned = params.get('banned');
    const list = [...db.users.values()]
      .filter(
        (u) =>
          (!q ||
            fold(u.username).includes(q) ||
            fold(u.display_name).includes(q) ||
            fold(u.email).includes(q)) &&
          (!role || u.role === role) &&
          (banned === null || u.is_banned === (banned === 'true')),
      )
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map(adminUser);
    return numbered(request, list);
  }),

  // ADM-02 : fiche d'un user, même privé ou banni.
  http.get(`${API}/admin/users/:username`, async ({ params }) => {
    await wait();
    const no = denied();
    if (no) return no;
    const u = getUser(String(params.username));
    return u ? HttpResponse.json(adminUser(u)) : err(404, 'not_found', 'Ce compte n’existe pas.');
  }),

  // ADM-02 : tous ses posts et réponses, du plus récent au plus ancien, supprimés compris.
  http.get(`${API}/admin/users/:username/posts`, async ({ params, request }) => {
    await wait();
    const no = denied();
    if (no) return no;
    const u = getUser(String(params.username));
    if (!u) return err(404, 'not_found', 'Ce compte n’existe pas.');
    const all = [...db.posts.values()]
      .filter((p) => p.author === u.username)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((p) => item(viewer(), p));
    const url = new URL(request.url);
    const start = Number(url.searchParams.get('cursor') ?? 0);
    const next = start + CURSOR_PAGE < all.length ? new URL(url) : null;
    next?.searchParams.set('cursor', String(start + CURSOR_PAGE));
    return HttpResponse.json({
      next: next?.toString() ?? null,
      previous: null,
      results: all.slice(start, start + CURSOR_PAGE),
    });
  }),

  // ADM-03 : remettre à zéro l'avatar, la bio ou le nom affiché.
  http.post(`${API}/admin/users/:username/reset`, async ({ params, request }) => {
    await wait();
    const no = denied();
    if (no) return no;
    const u = getUser(String(params.username));
    if (!u) return err(404, 'not_found', 'Ce compte n’existe pas.');
    const body = (await request.json().catch(() => ({}))) as { fields?: unknown; reason?: unknown };
    const fields = Array.isArray(body.fields)
      ? body.fields.filter((f): f is 'avatar' | 'bio' | 'display_name' =>
          ['avatar', 'bio', 'display_name'].includes(String(f)),
        )
      : [];
    if (!fields.length)
      return err(400, 'validation_error', 'Choisissez au moins un champ à remettre à zéro.');
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (reason.length > REASON_MAX) return tooLong();
    if (fields.includes('avatar')) u.avatar = null;
    if (fields.includes('bio')) u.bio = '';
    if (fields.includes('display_name')) u.display_name = '';
    logAction('edit_profile', u.username, { reason });
    return HttpResponse.json(adminUser(u));
  }),

  // ADM-04 : bannir avec un motif obligatoire. Un admin doit d'abord être rétrogradé.
  http.post(`${API}/admin/users/:username/ban`, async ({ params, request }) => {
    await wait();
    const no = denied() ?? self(String(params.username));
    if (no) return no;
    const u = getUser(String(params.username));
    if (!u) return err(404, 'not_found', 'Ce compte n’existe pas.');
    if (u.role === 'admin')
      return err(409, 'cannot_ban_admin', 'Rétrogradez d’abord ce compte pour pouvoir le bannir.');
    if (u.is_banned) return err(409, 'already_banned', 'Ce compte est déjà banni.');
    const reason = await reasonOf(request);
    if (!reason)
      return HttpResponse.json(
        {
          error: {
            code: 'validation_error',
            message: 'Certains champs sont invalides.',
            fields: { reason: ['Le motif est obligatoire.'] },
          },
        },
        { status: 400 },
      );
    if (reason.length > REASON_MAX) return tooLong();
    u.is_banned = true;
    u.ban_reason = reason;
    u.online = false;
    logAction('ban', u.username, { reason });
    return HttpResponse.json(adminUser(u));
  }),

  http.post(`${API}/admin/users/:username/unban`, async ({ params }) => {
    await wait();
    const no = denied();
    if (no) return no;
    const u = getUser(String(params.username));
    if (!u) return err(404, 'not_found', 'Ce compte n’existe pas.');
    if (!u.is_banned) return err(409, 'not_banned', 'Ce compte n’est pas banni.');
    u.is_banned = false;
    u.ban_reason = '';
    logAction('unban', u.username);
    return HttpResponse.json(adminUser(u));
  }),

  // ADM-07 : user ↔ admin. Pas soi-même, et il reste toujours au moins un admin.
  http.post(`${API}/admin/users/:username/role`, async ({ params, request }) => {
    await wait();
    const no = denied() ?? self(String(params.username));
    if (no) return no;
    const u = getUser(String(params.username));
    if (!u) return err(404, 'not_found', 'Ce compte n’existe pas.');
    const { role } = (await request.json().catch(() => ({}))) as { role?: unknown };
    if (role !== 'user' && role !== 'admin') return err(400, 'validation_error', 'Rôle inconnu.');
    if (role === u.role) return HttpResponse.json(adminUser(u));
    if (role === 'admin' && u.is_banned)
      return err(409, 'user_banned', 'Débannissez d’abord ce compte.');
    if (role === 'user' && admins().length <= 1)
      return err(409, 'last_admin', 'Il doit toujours rester au moins un admin.');
    u.role = role;
    logAction(role === 'admin' ? 'promote' : 'demote', u.username);
    return HttpResponse.json(adminUser(u));
  }),

  // ADM-05 : même cascade que ACC-09 (§4.2.1). Les réponses des autres restent.
  http.delete(`${API}/admin/users/:username`, async ({ params, request }) => {
    await wait();
    const no = denied() ?? self(String(params.username));
    if (no) return no;
    const u = getUser(String(params.username));
    if (!u) return err(404, 'not_found', 'Ce compte n’existe pas.');
    if (u.role === 'admin')
      return err(409, 'cannot_delete_admin', 'Rétrogradez d’abord ce compte pour le supprimer.');
    const reason = await reasonOf(request);
    if (reason.length > REASON_MAX) return tooLong();
    const name = u.username;
    for (const p of [...db.posts.values()].filter((p) => p.author === name)) {
      const kept = [...db.posts.values()].some((r) => r.parent === p.id && r.author !== name);
      // Un post qui a des réponses d'autres users reste comme trace, sans auteur ni contenu.
      if (kept) Object.assign(p, { deleted: 'author', content: '', title: null, media: [] });
      else db.posts.delete(p.id);
    }
    for (const map of [db.likes, db.reposts])
      for (const k of [...map.keys()])
        if (k.startsWith(`${name}:`) || !db.posts.has(Number(k.split(':')[1]))) map.delete(k);
    for (const k of [...db.follows.keys()])
      if (k.startsWith(`${name}>`) || k.endsWith(`>${name}`)) db.follows.delete(k);
    db.users.delete(name);
    logAction('delete_user', name, { reason });
    return new HttpResponse(null, { status: 204 });
  }),

  // ADM-06 : supprimer n'importe quel post ; « Post supprimé par la modération », l'auteur est notifié.
  http.delete(`${API}/admin/posts/:id`, async ({ params, request }) => {
    await wait();
    const no = denied();
    if (no) return no;
    const p = db.posts.get(Number(params.id));
    if (!p || p.deleted) return err(404, 'not_found', 'Ce post n’existe pas.');
    const reason = await reasonOf(request);
    if (reason.length > REASON_MAX) return tooLong();
    const author = p.author;
    Object.assign(p, { deleted: 'moderation', content: '', title: null, media: [] });
    for (const map of [db.likes, db.reposts])
      for (const k of [...map.keys()]) if (k.endsWith(`:${p.id}`)) map.delete(k);
    p.extra_likes = 0;
    p.extra_reposts = 0;
    logAction('delete_post', author, { reason, post: p.id });
    return HttpResponse.json(serialize(viewer(), p));
  }),

  // ADM-08 : journal de modération, du plus récent au plus ancien ; filtre `action` (liste séparée par des virgules).
  http.get(`${API}/admin/log`, async ({ request }) => {
    await wait();
    const no = denied();
    if (no) return no;
    const params = new URL(request.url).searchParams;
    const actions = params.get('action')?.split(',').filter(Boolean) ?? [];
    const target = params.get('target')?.toLowerCase();
    const list = db.modLog
      .filter(
        (r) =>
          (!actions.length || actions.includes(r.action)) &&
          (!target || r.target_username.toLowerCase() === target),
      )
      .map(logEntry);
    return numbered(request, list);
  }),
];
