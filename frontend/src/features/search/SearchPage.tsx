import { RefreshCw, Search, SearchX, X } from 'lucide-react';
import { IconButton, Button } from '@/design-system/Button';
import { Input } from '@/design-system/Field';
import { Checkbox, EmptyState } from '@/design-system/misc';
import { PageHead } from '@/design-system/PageHead';
import { Pagination } from '@/design-system/Pagination';
import { Segmented } from '@/design-system/Segmented';
import { PostSkeleton, Skeleton } from '@/design-system/Spinner';
import { Tabs } from '@/design-system/Tabs';
import { cx } from '@/lib/cx';
import { plural } from '@/lib/format';
import { useSearchField, useUrlParams } from '@/lib/useUrlParams';
import { asItem } from '@/features/posts/api';
import { PostCard } from '@/features/posts/PostCard';
import { FollowButton } from '@/features/social/FollowButton';
import { UserRow } from '@/features/social/UserRow';
import {
  PAGE_SIZE,
  useSearchPosts,
  useSearchUsers,
  type Period,
  type SearchType,
  type Sort,
} from '@/features/search/api';

const PERIODS: { value: Period; label: string }[] = [
  { value: '', label: 'Tout' },
  { value: '24h', label: '24 h' },
  { value: '7d', label: '7 jours' },
  { value: '30d', label: '30 jours' },
];
const SORTS: { value: Sort; label: string }[] = [
  { value: 'recent', label: 'Plus récents' },
  { value: 'popular', label: 'Plus populaires' },
];

const oneOf = <T extends string>(value: string | null, list: { value: T }[]) =>
  list.find((o) => o.value === value)?.value ?? list[0]!.value;

/** Champ de recherche avec la loupe, ou × pour l'effacer. */
function SearchInput({
  label,
  placeholder,
  value,
  onChange,
  onClear,
  prefix,
  autoFocus,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (v: string) => void;
  onClear: () => void;
  prefix?: string;
  autoFocus?: boolean;
}) {
  return (
    <Input
      type="search"
      aria-label={label}
      placeholder={placeholder}
      value={value}
      prefix={prefix}
      autoFocus={autoFocus}
      onChange={(e) => onChange(e.target.value)}
      end={
        value ? (
          <IconButton label={`Effacer : ${label.toLowerCase()}`} size="sm" onClick={onClear}>
            <X aria-hidden size={16} />
          </IconButton>
        ) : (
          !prefix && <Search aria-hidden size={18} className="mr-1.5" />
        )
      }
    />
  );
}

function UserSkeletons() {
  return (
    <div aria-busy="true" aria-label="Chargement des comptes">
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-5 py-3">
          <Skeleton className="size-10 rounded-full" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-3.5 w-36" />
            <Skeleton className="h-3 w-24" />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Recherche (SEARCH-01 à 05), ouverte aux visiteurs (VIS-02) : comptes par nom, posts par mots-clés
 * avec filtres (médias, période, auteur), tri et pages. Tout est dans l'URL : `/search?q=…`.
 */
export function SearchPage() {
  const { params, page, set } = useUrlParams();
  const type: SearchType = params.get('type') === 'users' ? 'users' : 'posts';
  const q = params.get('q')?.trim() ?? '';
  const author = params.get('author')?.replace(/^@/, '').trim() ?? '';
  const media = params.get('media') === 'true';
  const period = oneOf(params.get('period'), PERIODS);
  const sort = oneOf(params.get('sort'), SORTS);

  const text = useSearchField(q, (v) => set({ q: v }, { replace: true }));
  const authorField = useSearchField(author, (v) =>
    set({ author: v.replace(/^@/, '') }, { replace: true }),
  );

  const postsOn = type === 'posts' && !!(q || author);
  const usersOn = type === 'users' && !!q;
  const posts = useSearchPosts({ q, author, media, period, sort, page }, postsOn);
  const users = useSearchUsers(q, page, usersOn);
  const active = type === 'posts' ? posts : users;
  const enabled = type === 'posts' ? postsOn : usersOn;
  const filtered = type === 'posts' && (!!author || media || !!period);

  const goTo = (n: number) => {
    set({ page: String(n) });
    window.scrollTo({ top: 0 });
  };

  return (
    <>
      <PageHead
        title="Recherche"
        sub={
          enabled && active.data
            ? plural(active.data.count, type === 'posts' ? 'résultat' : 'compte')
            : undefined
        }
        flush
      />
      <div className="px-5 pt-2 pb-3 max-sm:px-4">
        <SearchInput
          label="Rechercher"
          placeholder={type === 'posts' ? 'Mots-clés' : 'Nom ou @username'}
          value={text.text}
          onChange={text.onChange}
          onClear={() => {
            text.reset();
            set({ q: '' }, { replace: true });
          }}
          autoFocus={!q}
        />
      </div>
      <Tabs
        label="Type de résultats"
        idPrefix="search"
        value={type}
        onChange={(t) => set({ type: t === 'users' ? 'users' : '' })}
        items={[
          { id: 'posts', label: 'Posts' },
          { id: 'users', label: 'Comptes' },
        ]}
      />
      <div id="search-panel" role="tabpanel" aria-labelledby={`search-tab-${type}`}>
        {type === 'posts' && (
          <div className="flex flex-col gap-3 px-5 pt-4 pb-3 max-sm:px-4">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <Segmented
                label="Période"
                value={period}
                options={PERIODS}
                onChange={(v) => set({ period: v })}
              />
              <Segmented
                label="Tri"
                value={sort}
                options={SORTS}
                onChange={(v) => set({ sort: v === 'recent' ? '' : v })}
              />
            </div>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
              <div className="w-56 max-sm:w-full">
                <SearchInput
                  label="Auteur"
                  placeholder="username de l’auteur"
                  prefix="@"
                  value={authorField.text}
                  onChange={authorField.onChange}
                  onClear={() => {
                    authorField.reset();
                    set({ author: '' }, { replace: true });
                  }}
                />
              </div>
              <Checkbox
                id="search-media"
                checked={media}
                onChange={(on) => set({ media: on ? 'true' : '' })}
              >
                Avec médias
              </Checkbox>
            </div>
          </div>
        )}
        <div className="mx-5 h-px bg-line" />

        {!enabled ? (
          <EmptyState icon={Search} title="Rechercher sur transcendance" className="py-12">
            {type === 'posts'
              ? 'Des posts par mots-clés dans leur titre et leur texte, ou tous les posts d’un auteur.'
              : 'Des comptes par nom d’utilisateur ou nom affiché.'}
          </EmptyState>
        ) : active.isPending ? (
          type === 'posts' ? (
            <div aria-busy="true" aria-label="Chargement des posts">
              <PostSkeleton />
              <PostSkeleton />
            </div>
          ) : (
            <UserSkeletons />
          )
        ) : active.isError ? (
          <EmptyState
            icon={RefreshCw}
            title="Recherche indisponible"
            action={
              page > 1 ? (
                <Button variant="outline" onClick={() => goTo(1)}>
                  Revenir à la page 1
                </Button>
              ) : (
                <Button variant="outline" onClick={() => void active.refetch()}>
                  Réessayer
                </Button>
              )
            }
          >
            {active.error.message}
          </EmptyState>
        ) : active.data.results.length ? (
          <>
            <div
              aria-label="Résultats"
              aria-busy={active.isPlaceholderData}
              className={cx('transition-opacity', active.isPlaceholderData && 'opacity-60')}
            >
              {type === 'posts'
                ? posts.data?.results.map((p) => <PostCard key={p.id} item={asItem(p)} />)
                : users.data?.results.map((u) => (
                    <UserRow key={u.id} user={u} end={<FollowButton user={u} size="sm" />} />
                  ))}
            </div>
            <Pagination
              label="Pages de résultats"
              page={page}
              count={active.data.count}
              pageSize={PAGE_SIZE}
              busy={active.isPlaceholderData}
              onChange={goTo}
            />
          </>
        ) : (
          <EmptyState
            icon={SearchX}
            title={q ? `Aucun résultat pour « ${q} »` : 'Aucun résultat'}
            action={
              filtered && (
                <Button
                  variant="outline"
                  onClick={() => {
                    authorField.reset();
                    set({ author: '', media: '', period: '' });
                  }}
                >
                  Retirer les filtres
                </Button>
              )
            }
          >
            {filtered
              ? 'Essayez sans filtre, ou avec d’autres mots.'
              : 'Vérifiez l’orthographe, ou essayez d’autres mots.'}
          </EmptyState>
        )}
      </div>
    </>
  );
}
