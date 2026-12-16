import { delay, http } from 'msw';
import { canSeePost, db, isAdmin, serialize, summary } from '@/mocks/db';
import { numbered } from '@/mocks/admin';
import { viewer } from '@/mocks/auth';

// Recherche (SEARCH-01 à 05). Le back n'a pas encore ces routes : propositions du front,
// pagination par numéro de page (SPEC_TECH §3). Ouverte aux visiteurs (VIS-02) : seulement
// ce que le viewer a le droit de voir (§3).

const API = '/api/v1';
const PERIODS: Record<string, number> = { '24h': 1, '7d': 7, '30d': 30 };

const wait = () => delay(200 + Math.random() * 300);

/** Minuscules, sans accents : « Léa » se trouve avec « lea ». */
const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/** Les mots de la recherche, qui doivent tous être présents. */
const words = (q: string) => fold(q).split(/\s+/).filter(Boolean);

export const searchHandlers = [
  // SEARCH-01 : comptes par username ou nom affiché. Username exact, puis début, puis le reste.
  http.get(`${API}/search/users`, async ({ request }) => {
    await wait();
    const v = viewer();
    const terms = words(new URL(request.url).searchParams.get('q') ?? '');
    if (!terms.length) return numbered(request, []);
    const rank = (username: string) => {
      const u = fold(username);
      return u === terms.join('') ? 0 : u.startsWith(terms[0]!) ? 1 : 2;
    };
    const list = [...db.users.values()]
      .filter((u) => !u.is_banned || isAdmin(v))
      .filter((u) => {
        const text = `${fold(u.username)} ${fold(u.display_name)}`;
        return terms.every((t) => text.includes(t));
      })
      .sort((a, b) => rank(a.username) - rank(b.username) || a.username.localeCompare(b.username))
      .map((u) => summary(v, u));
    return numbered(request, list);
  }),

  // SEARCH-02 à 04 : posts et réponses visibles, par mots-clés dans le titre et le contenu.
  http.get(`${API}/search/posts`, async ({ request }) => {
    await wait();
    const v = viewer();
    const params = new URL(request.url).searchParams;
    const terms = words(params.get('q') ?? '');
    const author = params.get('author')?.replace(/^@/, '').toLowerCase() ?? '';
    if (!terms.length && !author) return numbered(request, []);
    const days = PERIODS[params.get('period') ?? ''];
    const since = days ? Date.now() - days * 86_400_000 : 0;
    const media = params.get('media') === 'true';
    const popular = params.get('sort') === 'popular';
    const list = [...db.posts.values()]
      .filter(
        (p) =>
          !p.deleted &&
          canSeePost(v, p) &&
          (!author || p.author.toLowerCase() === author) &&
          (!media || p.media.length > 0) &&
          new Date(p.created_at).getTime() >= since &&
          terms.every((t) => fold(`${p.title ?? ''} ${p.content}`).includes(t)),
      )
      .map((p) => serialize(v, p))
      .sort((a, b) =>
        popular
          ? b.likes_count + b.reposts_count - (a.likes_count + a.reposts_count) ||
            b.created_at.localeCompare(a.created_at)
          : b.created_at.localeCompare(a.created_at),
      );
    return numbered(request, list);
  }),
];
