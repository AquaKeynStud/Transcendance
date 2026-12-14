// Notifications (NOTIF-01, NOTIF-02, NOTIF-04) : en mémoire, au format de back/feat/notifications.
import { delay, http, HttpResponse } from 'msw';
import type { AppNotification, NotifType } from '@/features/notifications/api';
import { viewer } from '@/mocks/auth';
import { db, getUser, ME } from '@/mocks/db';

const API = '/api/v1';
const PAGE = 10;
const now = Date.now();
const ago = (min: number) => new Date(now - min * 60_000).toISOString();

type Row = {
  id: number;
  type: NotifType;
  actor: string | null;
  post: number | null;
  created_at: string;
  read: boolean;
  role?: 'user' | 'admin';
};

// Pour aboumall. Les plus récentes ne sont pas lues.
const rows: Row[] = (
  [
    ['follow_request', 'camille', null, 5, false],
    ['like', 'lea_n', 1, 4, false],
    ['reply', 'lea_n', 62, 4, false],
    ['mention', 'lea_n', 2, 25, false],
    ['follow_request', 'yanis', null, 2 * 60, false],
    ['message_request', 'yanis', null, 3 * 60, true],
    ['repost', 'jade', 17, 6 * 60, true],
    ['like', 'jade', 15, 8 * 60, true],
    ['follow_accepted', 'ines', null, 20 * 60, true],
    ['follow', 'mehdi', null, 26 * 60, true],
    ['like', 'theok', 16, 30 * 60, true],
    ['reply', 'lea_n', 43, 30, true],
    ['follow', 'jade', null, 2 * 24 * 60, true],
    ['like', 'sami', 17, 3 * 24 * 60, true],
    // NOTIF-04 : supprimer le post 18 fait disparaître cette notification.
    ['like', 'theok', 18, 4 * 24 * 60, true],
  ] as const
).map(([type, actor, post, min, read], i) => ({
  id: i + 1,
  type,
  actor,
  post,
  created_at: ago(min),
  read,
}));

function serialize(r: Row): AppNotification {
  const u = r.actor ? getUser(r.actor) : null;
  const p = r.post ? db.posts.get(r.post) : null;
  return {
    id: r.id,
    type: r.type,
    actor: u && {
      id: u.id,
      username: u.username,
      display_name: u.display_name,
      avatar: u.avatar,
    },
    post: p ? { id: p.id, title: p.title, is_reply: p.parent !== null } : null,
    created_at: r.created_at,
    is_read: r.read,
    ...(r.role ? { role: r.role } : {}),
  };
}

/** NOTIF-04 : celles d'un post supprimé disparaissent, sauf post_removed. */
const visible = () =>
  rows
    .filter((r) => r.type === 'post_removed' || !r.post || !db.posts.get(r.post)?.deleted)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));

const notAuth = () =>
  HttpResponse.json(
    { error: { code: 'not_authenticated', message: 'Connectez-vous pour continuer.' } },
    { status: 401 },
  );

export const notificationHandlers = [
  http.get(`${API}/notifications`, async ({ request }) => {
    await delay(300);
    if (viewer() !== ME) return notAuth();
    const url = new URL(request.url);
    const start = Number(url.searchParams.get('cursor') ?? 0);
    const all = visible();
    const next = start + PAGE < all.length ? new URL(url) : null;
    next?.searchParams.set('cursor', String(start + PAGE));
    return HttpResponse.json({
      next: next?.toString() ?? null,
      previous: null,
      results: all.slice(start, start + PAGE).map(serialize),
    });
  }),
  http.get(`${API}/notifications/unread-count`, async () => {
    await delay(150);
    if (viewer() !== ME) return notAuth();
    return HttpResponse.json({ unread_count: visible().filter((r) => !r.read).length });
  }),
  http.post(`${API}/notifications/read-all`, async () => {
    await delay(200);
    if (viewer() !== ME) return notAuth();
    for (const r of rows) r.read = true;
    return new HttpResponse(null, { status: 204 });
  }),
  http.post(`${API}/notifications/:id/read`, async ({ params }) => {
    await delay(150);
    if (viewer() !== ME) return notAuth();
    const r = visible().find((x) => x.id === Number(params.id));
    if (!r)
      return HttpResponse.json(
        { error: { code: 'not_found', message: 'Notification introuvable.' } },
        { status: 404 },
      );
    r.read = true;
    return new HttpResponse(null, { status: 204 });
  }),
];
