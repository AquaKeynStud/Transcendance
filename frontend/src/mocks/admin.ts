import { delay, http, HttpResponse } from 'msw';
import type { AdminUser } from '@/features/admin/api';
import { db, getUser, isAdmin, item, ME, profile } from '@/mocks/db';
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
];
