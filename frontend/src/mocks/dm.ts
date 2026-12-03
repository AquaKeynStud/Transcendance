// Messages privés (DM-01 à 07) : conversations en mémoire et routes REST.
// Les routes sont des propositions du front ; le temps réel (WebSocket) n'est pas simulé ici.
import { delay, http, HttpResponse } from 'msw';
import type { Conversation, DmUnread, Message } from '@/lib/types';
import { viewer } from '@/mocks/auth';
import { db, getUser, ME, summary } from '@/mocks/db';

const API = '/api/v1';
const PAGE = 20;
const MAX = 1000;

type ConvRow = {
  id: number;
  other: string;
  status: 'pending' | 'accepted';
  requested_by: string | null;
};
type MsgRow = Omit<Message, 'conversation_id'> & { conv: number };

const now = Date.now();
const ago = (min: number) => new Date(now - min * 60_000).toISOString();
const H = 60;
const D = 24 * H;

const convs = new Map<number, ConvRow>();
const msgs: MsgRow[] = [];
let nextConv = 1;
let nextMsg = 1;

function conv(other: string, status: ConvRow['status'] = 'accepted', requestedBy?: string) {
  const id = nextConv++;
  convs.set(id, { id, other, status, requested_by: requestedBy ?? null });
  return id;
}
/** Messages de départ : [expéditeur, minutes, texte], du plus ancien au plus récent. */
function say(c: number, lines: [string, number, string][], unread = 0) {
  lines.forEach(([sender, min, content], i) => {
    const read = sender === ME || i < lines.length - unread;
    msgs.push({
      id: nextMsg++,
      conv: c,
      sender,
      content,
      created_at: ago(min),
      read_at: read ? ago(Math.max(0, min - 1)) : null,
    });
  });
}

// Léa (amie) : deux messages non lus.
say(
  conv('lea_n'),
  [
    ['lea_n', 2 * D, 'Tu as vu les retours sur la v11 ?'],
    [ME, 2 * D - 5, 'Oui, on garde les contrastes corrigés. Je mets à jour DESIGN_SYSTEM.md.'],
    ['lea_n', 2 * D - 8, 'Parfait 👌'],
    [ME, 50, 'Le panneau des commentaires est branché, tu veux tester ?'],
    ['lea_n', 4, 'Oui ! Je regarde ce soir.'],
    ['lea_n', 3, 'Le tiroir sous 1180 px, c’est exactement ce qu’on avait dit.'],
  ],
  2,
);
// Mehdi (me suit) : le dernier message est de moi.
say(conv('mehdi'), [
  ['mehdi', 3 * H, 'Les routes /posts/{id}/replies, c’est bon pour toi ?'],
  [ME, 60, 'Oui, de la plus ancienne à la plus récente, curseur comme le fil.'],
]);
// Théo : un long historique, pour charger les pages plus anciennes en remontant (DM-04).
{
  const c = conv('theok');
  const lines: [string, number, string][] = [];
  for (let i = 0; i < 46; i++)
    lines.push([
      i % 2 ? ME : 'theok',
      6 * D - i * 90,
      i % 2
        ? `Noté pour le point ${Math.floor(i / 2) + 1}.`
        : `Point ${i / 2 + 1} de la revue nginx : en-têtes de sécurité, CSP et cache.`,
    ]);
  lines.push([
    'theok',
    D,
    'Dernier point : la CSP bloque les blobs, il faut autoriser blob: pour les aperçus.',
  ]);
  say(c, lines, 1);
}
say(conv('jade'), [
  ['jade', 4 * D, 'Je t’envoie le texte de la politique de confidentialité demain.'],
  [ME, 4 * D - 30, 'Merci !'],
]);
// Demandes reçues (§4.8) : aucun abonnement accepté entre Camille ou Yanis et moi.
say(
  conv('camille', 'pending', 'camille'),
  [
    ['camille', 3 * H, 'Bonjour ! J’ai vu ton post sur la troncature.'],
    ['camille', 3 * H - 1, 'Tu as un lien vers la maquette ?'],
  ],
  2,
);
say(
  conv('yanis', 'pending', 'yanis'),
  [['yanis', D + 2 * H, 'Salut, tu cherches encore du monde pour tester ?']],
  1,
);
// Demande envoyée : Nora est privée et ne m'a pas encore accepté.
say(conv('nora', 'pending', ME), [
  [ME, 2 * D, 'Salut Nora, une question sur Redis quand tu as un moment.'],
]);

const accepted = (a: string, b: string) => db.follows.get(`${a}>${b}`) === 'accepted';

/** §4.8 : le message arrive directement, ou la conversation passe en demande. */
function statusFor(from: string, to: string): ConvRow['status'] {
  const u = getUser(to)!;
  return !u.is_private || accepted(from, to) || accepted(to, from) ? 'accepted' : 'pending';
}

const messagesOf = (c: number) => msgs.filter((m) => m.conv === c);
const toMessage = ({ conv: c, ...m }: MsgRow): Message => ({ ...m, conversation_id: c });

function serialize(c: ConvRow): Conversation {
  const list = messagesOf(c.id);
  const last = list.at(-1);
  return {
    id: c.id,
    other: summary(ME, getUser(c.other)!),
    status: c.status,
    requested_by_me: c.status === 'pending' && c.requested_by === ME,
    last_message: last ? toMessage(last) : null,
    unread_count: list.filter((m) => m.sender !== ME && !m.read_at).length,
    updated_at: last?.created_at ?? new Date().toISOString(),
    can_write: true,
  };
}

const isRequest = (c: ConvRow) => c.status === 'pending' && c.requested_by !== ME;

function unread(): DmUnread {
  const all = [...convs.values()];
  return {
    conversations: all.filter((c) => !isRequest(c) && serialize(c).unread_count > 0).length,
    requests: all.filter((c) => isRequest(c) && messagesOf(c.id).length > 0).length,
  };
}

const err = (status: number, code: string, message: string, fields?: Record<string, string[]>) =>
  HttpResponse.json({ error: { code, message, ...(fields ? { fields } : {}) } }, { status });
const notAuth = () => err(401, 'not_authenticated', 'Connectez-vous pour continuer.');
const notFound = () => err(404, 'not_found', 'Cette conversation n’existe pas.');

// ---------------------------------------------------------------- Routes

export const dmHandlers = [
  http.get(`${API}/conversations/unread`, async () => {
    await delay(150);
    return viewer() ? HttpResponse.json(unread()) : notAuth();
  }),

  // DM-02, DM-03 : boîte de réception (conversations et demandes envoyées) ou demandes reçues.
  http.get(`${API}/conversations`, async ({ request }) => {
    await delay(300);
    if (!viewer()) return notAuth();
    const url = new URL(request.url);
    const requests = url.searchParams.get('box') === 'requests';
    const list = [...convs.values()]
      .filter((c) => messagesOf(c.id).length && isRequest(c) === requests)
      .map(serialize)
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    const start = Number(url.searchParams.get('cursor') ?? 0);
    const next = start + PAGE < list.length ? new URL(url) : null;
    next?.searchParams.set('cursor', String(start + PAGE));
    return HttpResponse.json({
      next: next?.toString() ?? null,
      previous: null,
      results: list.slice(start, start + PAGE),
    });
  }),

  // Écrire à quelqu'un : la conversation existante, ou une nouvelle (le statut suit §4.8).
  http.post(`${API}/conversations`, async ({ request }) => {
    await delay(250);
    if (!viewer()) return notAuth();
    const { username } = (await request.json()) as { username: string };
    const u = getUser(username);
    if (!u) return err(404, 'not_found', 'Ce compte n’existe pas.');
    if (u.username === ME) return err(400, 'validation_error', 'Vous ne pouvez pas vous écrire.');
    const found = [...convs.values()].find((c) => c.other === u.username);
    if (found) return HttpResponse.json(serialize(found));
    const status = statusFor(ME, u.username);
    const id = conv(u.username, status, status === 'pending' ? ME : undefined);
    return HttpResponse.json(serialize(convs.get(id)!), { status: 201 });
  }),

  http.get(`${API}/conversations/:id`, async ({ params }) => {
    await delay(200);
    if (!viewer()) return notAuth();
    const c = convs.get(Number(params.id));
    return c ? HttpResponse.json(serialize(c)) : notFound();
  }),

  // DM-04 : du plus récent au plus ancien ; `next` charge les messages plus anciens.
  http.get(`${API}/conversations/:id/messages`, async ({ params, request }) => {
    await delay(350);
    if (!viewer()) return notAuth();
    const c = convs.get(Number(params.id));
    if (!c) return notFound();
    const url = new URL(request.url);
    const all = messagesOf(c.id).reverse();
    const start = Number(url.searchParams.get('cursor') ?? 0);
    const next = start + PAGE < all.length ? new URL(url) : null;
    next?.searchParams.set('cursor', String(start + PAGE));
    return HttpResponse.json({
      next: next?.toString() ?? null,
      previous: null,
      results: all.slice(start, start + PAGE).map(toMessage),
    });
  }),

  http.post(`${API}/conversations/:id/messages`, async ({ params, request }) => {
    await delay(250);
    if (!viewer()) return notAuth();
    const c = convs.get(Number(params.id));
    if (!c) return notFound();
    if (isRequest(c)) return err(403, 'request_not_accepted', 'Acceptez la demande pour répondre.');
    const { content } = (await request.json()) as { content: string };
    const text = content.trim();
    if (!text || text.length > MAX)
      return err(400, 'validation_error', 'Message invalide.', {
        content: [text ? '1 000 caractères maximum.' : 'Le message est vide.'],
      });
    const row: MsgRow = {
      id: nextMsg++,
      conv: c.id,
      sender: ME,
      content: text,
      created_at: new Date().toISOString(),
      read_at: null,
    };
    msgs.push(row);
    return HttpResponse.json(toMessage(row), { status: 201 });
  }),

  http.post(`${API}/conversations/:id/read`, async ({ params }) => {
    await delay(100);
    const c = convs.get(Number(params.id));
    if (!c) return notFound();
    const at = new Date().toISOString();
    for (const m of messagesOf(c.id)) if (m.sender !== ME && !m.read_at) m.read_at = at;
    return new HttpResponse(null, { status: 204 });
  }),

  http.post(`${API}/conversations/:id/accept`, async ({ params }) => {
    await delay(250);
    const c = convs.get(Number(params.id));
    if (!c || !isRequest(c)) return notFound();
    c.status = 'accepted';
    return HttpResponse.json(serialize(c));
  }),

  // Refuser une demande : la conversation est supprimée, l'expéditeur n'est pas prévenu (§4.8).
  http.delete(`${API}/conversations/:id`, async ({ params }) => {
    await delay(250);
    const c = convs.get(Number(params.id));
    if (!c || !isRequest(c)) return notFound();
    convs.delete(c.id);
    for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i]!.conv === c.id) msgs.splice(i, 1);
    return new HttpResponse(null, { status: 204 });
  }),
];
