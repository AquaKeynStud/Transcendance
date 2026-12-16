import { Search } from 'lucide-react';
import { Form, Outlet, ScrollRestoration, useLocation, useMatches } from 'react-router';
import { LegalLinks } from '@/app/layouts/LegalLinks';
import { Sidebar } from '@/app/layouts/Sidebar';
import { cx } from '@/lib/cx';
import { useMe } from '@/lib/session';
import { GuestBar, GuestTile, LoginPromptProvider } from '@/features/auth/Guest';
import { QuickComposer } from '@/features/feed/QuickComposer';
import { CommentsPanel, CommentsProvider } from '@/features/posts/CommentsPanel';
import { useComments } from '@/features/posts/comments-context';
import { ComposerProvider } from '@/features/posts/Composer';
import { Suggestions } from '@/features/social/Suggestions';

/**
 * Ce qu'une route demande à la mise en page (champ `handle` du routeur) :
 * - rail : contenu de la colonne de droite (rédaction rapide sur le fil, suggestions ailleurs) ;
 * - wide : le contenu prend aussi la place de la colonne de droite (paramètres, messages) ;
 * - fill : la page occupe tout l'écran et défile à l'intérieur, sans liens légaux en bas (messages).
 */
export type RouteHandle = {
  rail?: 'composer' | 'suggestions' | 'none';
  wide?: boolean;
  fill?: boolean;
};

function useHandle(): RouteHandle {
  const matches = useMatches();
  return Object.assign({}, ...matches.map((m) => (m.handle as RouteHandle | undefined) ?? {}));
}

/** Colonne de droite (≥ 1021 px) : recherche, puis la tuile de la page. */
function Rail({
  content,
  guest,
  comments,
}: {
  content: RouteHandle['rail'];
  guest: boolean;
  /** Commentaires ouverts : la colonne passe tout à droite (≥ 1500 px) ou leur laisse sa place. */
  comments: boolean;
}) {
  // La page de recherche a son propre champ.
  const onSearch = useLocation().pathname === '/search';
  return (
    <aside
      aria-label="Colonne de droite"
      className={cx(
        'sticky top-0 col-start-4 row-start-1 hidden h-dvh [scrollbar-width:none] flex-col gap-4 self-start overflow-y-auto pt-2 pb-4 pl-6 md:flex',
        comments && 'lg:hidden 2xl:col-start-6 2xl:flex 2xl:pr-4',
      )}
    >
      {!onSearch && (
        <Form action="/search" role="search" className="relative">
          <Search
            aria-hidden
            size={18}
            strokeWidth={1.8}
            className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-text-3"
          />
          <input
            type="search"
            name="q"
            aria-label="Rechercher"
            placeholder="Rechercher"
            className="h-11 w-full rounded-full border border-card-line bg-card pr-4 pl-11 text-post placeholder:text-text-3 focus:border-accent focus:outline-none"
          />
        </Form>
      )}
      {guest && <GuestTile />}
      {content === 'composer' && !guest && <QuickComposer />}
      {(content === 'suggestions' || content === undefined) && <Suggestions />}
      <LegalLinks />
    </aside>
  );
}

/**
 * Panneau des commentaires (25, DESIGN_SYSTEM §4.6) :
 * ≥ 1500 px entre le fil et la colonne de droite · 1181 à 1499 px à la place de la colonne de droite ·
 * ≤ 1180 px en tiroir à droite (420 px) · ≤ 720 px en plein écran.
 */
function CommentsColumn() {
  return (
    <aside
      aria-label="Commentaires"
      className="fixed inset-0 z-30 flex flex-col bg-bg sm:left-auto sm:w-[min(420px,100%)] sm:border-l sm:border-line lg:sticky lg:top-0 lg:z-auto lg:col-start-4 lg:row-start-1 lg:h-dvh lg:w-auto lg:animate-pop lg:self-start lg:border-l-0 lg:bg-transparent lg:pt-2 lg:pb-4 lg:pl-6 lg:max-2xl:pr-4"
    >
      <CommentsPanel />
    </aside>
  );
}

/**
 * Mise en page des maquettes (DESIGN_SYSTEM.md §4.6) :
 * nav | marge | contenu (620) | colonne de droite (360) | marge.
 * ≤ 1180 px : nav en icônes · ≤ 1020 px : pas de colonne de droite · ≤ 720 px : une colonne, nav en bas.
 * Commentaires ouverts (≥ 1181 px) : nav | fil | marge | commentaires (360 à 544) | marge | colonne de droite.
 */
function Shell() {
  const { rail, wide, fill } = useHandle();
  const { data: me, isPending } = useMe();
  const { openId } = useComments();
  const guest = !isPending && !me;
  const comments = openId !== null && !wide;
  return (
    <div
      className={cx(
        'min-h-dvh pb-14 sm:grid sm:grid-cols-[var(--nav-w)_minmax(0,1fr)_minmax(0,var(--main-w))_minmax(0,1fr)] sm:pb-0 md:grid-cols-[var(--nav-w)_minmax(0,1fr)_minmax(0,var(--main-w))_var(--rail-w)_minmax(0,1fr)]',
        comments &&
          'lg:grid-cols-[var(--nav-w)_minmax(420px,var(--main-w))_minmax(0,1fr)_minmax(360px,544px)_minmax(0,1fr)] 2xl:grid-cols-[var(--nav-w)_minmax(420px,var(--main-w))_minmax(0,1fr)_minmax(360px,544px)_minmax(0,1fr)_var(--rail-w)]',
      )}
    >
      <Sidebar />
      <main
        className={cx(
          'col-start-3 row-start-1 flex min-h-dvh min-w-0 flex-col',
          wide ? 'sm:col-end-5 md:col-end-5' : 'sm:border-r sm:border-line',
          comments && 'lg:col-start-2 lg:ml-6',
        )}
      >
        <div className="flex-1">
          <Outlet />
        </div>
        {!fill && <LegalLinks className={cx('py-4', !wide && 'md:hidden')} />}
        {guest && <GuestBar />}
      </main>
      {!wide && <Rail content={rail} guest={guest} comments={comments} />}
      {comments && <CommentsColumn />}
      <ScrollRestoration />
    </div>
  );
}

export function RootLayout() {
  return (
    <LoginPromptProvider>
      <ComposerProvider>
        <CommentsProvider>
          <Shell />
        </CommentsProvider>
      </ComposerProvider>
    </LoginPromptProvider>
  );
}
