import { ChevronRight, RefreshCw, Search, Users, X } from 'lucide-react';
import { Link } from 'react-router';
import { Avatar } from '@/design-system/Avatar';
import { Button, IconButton } from '@/design-system/Button';
import { Input } from '@/design-system/Field';
import { EmptyState } from '@/design-system/misc';
import { Pagination } from '@/design-system/Pagination';
import { Segmented } from '@/design-system/Segmented';
import { Skeleton } from '@/design-system/Spinner';
import { cx } from '@/lib/cx';
import { dateTime, fullDate, plural } from '@/lib/format';
import { useSearchField, useUrlParams } from '@/lib/useUrlParams';
import {
  activity,
  nameOf,
  useAdminUsers,
  type AdminUser,
  type UserFilters,
} from '@/features/admin/api';
import { AdminHead, UserTags } from '@/features/admin/ui';

const PAGE_SIZE = 10;

const ROLES: { value: UserFilters['role']; label: string }[] = [
  { value: '', label: 'Tous' },
  { value: 'user', label: 'Users' },
  { value: 'admin', label: 'Admins' },
];
const STATUSES: { value: UserFilters['banned']; label: string }[] = [
  { value: '', label: 'Tous' },
  { value: 'false', label: 'Actifs' },
  { value: 'true', label: 'Bannis' },
];

const oneOf = <T extends string>(value: string | null, list: { value: T }[]) =>
  list.find((o) => o.value === value)?.value ?? list[0]!.value;

function UserLine({ user }: { user: AdminUser }) {
  return (
    <li>
      <Link
        to={`/admin/users/${user.username}`}
        className="relative flex items-center gap-3 px-5 py-3 transition-colors duration-150 after:absolute after:inset-x-5 after:bottom-0 after:h-px after:bg-line hover:bg-hover max-sm:px-4"
      >
        <Avatar name={nameOf(user)} src={user.avatar} />
        <span className="flex min-w-0 flex-1 flex-col leading-[1.35]">
          <span className="flex min-w-0 items-center gap-1.5">
            <b className="truncate">{nameOf(user)}</b>
            <UserTags user={user} />
          </span>
          <span className="truncate text-sm text-text-3">
            @{user.username} · {user.email}
          </span>
        </span>
        <span className="hidden shrink-0 flex-col items-end text-caption text-text-3 sm:flex">
          <span>Inscrit le {fullDate(user.date_joined)}</span>
          <span title={user.last_seen ? dateTime(user.last_seen) : undefined}>
            {activity(user.last_seen)}
          </span>
        </span>
        <ChevronRight aria-hidden size={18} className="shrink-0 text-text-3" />
      </Link>
    </li>
  );
}

function LoadingRows() {
  return (
    <div aria-busy="true" aria-label="Chargement des comptes">
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-5 py-3">
          <Skeleton className="size-10 rounded-full" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-3.5 w-40" />
            <Skeleton className="h-3 w-64" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** ADM-01 : liste des users, avec recherche, filtres (rôle, banni) et pagination. Les filtres sont dans l'URL. */
export function AdminUsersPage() {
  const { params, page, set, clear } = useUrlParams();
  const filters: UserFilters = {
    q: params.get('q') ?? '',
    role: oneOf(params.get('role'), ROLES),
    banned: oneOf(params.get('banned'), STATUSES),
    page,
  };
  const search = useSearchField(filters.q, (text) => set({ q: text }, { replace: true }));
  const q = useAdminUsers(filters);

  const goTo = (n: number) => {
    set({ page: String(n) });
    window.scrollTo({ top: 0 });
  };

  const filtered = !!(filters.q || filters.role || filters.banned);

  return (
    <>
      <AdminHead sub={q.data ? plural(q.data.count, 'compte') : undefined} />
      <div className="flex flex-col gap-3 px-5 pt-4 pb-3 max-sm:px-4">
        <Input
          type="search"
          aria-label="Rechercher un compte"
          placeholder="Username, nom affiché ou email"
          value={search.text}
          onChange={(e) => search.onChange(e.target.value)}
          end={
            search.text ? (
              <IconButton
                label="Effacer la recherche"
                size="sm"
                onClick={() => {
                  search.reset();
                  set({ q: '' }, { replace: true });
                }}
              >
                <X aria-hidden size={16} />
              </IconButton>
            ) : (
              <Search aria-hidden size={18} className="mr-1.5" />
            )
          }
        />
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <Segmented
            label="Rôle"
            value={filters.role}
            options={ROLES}
            onChange={(v) => set({ role: v })}
          />
          <Segmented
            label="Statut"
            value={filters.banned}
            options={STATUSES}
            onChange={(v) => set({ banned: v })}
          />
        </div>
      </div>
      <div className="mx-5 h-px bg-line" />

      {q.isPending ? (
        <LoadingRows />
      ) : q.isError ? (
        <EmptyState
          icon={RefreshCw}
          title="Impossible de charger les comptes"
          action={
            filters.page > 1 ? (
              <Button variant="outline" onClick={() => goTo(1)}>
                Revenir à la page 1
              </Button>
            ) : (
              <Button variant="outline" onClick={() => void q.refetch()}>
                Réessayer
              </Button>
            )
          }
        >
          {q.error.message}
        </EmptyState>
      ) : q.data.results.length ? (
        <>
          <ul
            aria-label="Comptes"
            aria-busy={q.isPlaceholderData}
            className={cx('transition-opacity', q.isPlaceholderData && 'opacity-60')}
          >
            {q.data.results.map((u) => (
              <UserLine key={u.id} user={u} />
            ))}
          </ul>
          <Pagination
            label="Pages de comptes"
            page={filters.page}
            count={q.data.count}
            pageSize={PAGE_SIZE}
            busy={q.isPlaceholderData}
            onChange={goTo}
          />
        </>
      ) : (
        <EmptyState
          icon={Users}
          title="Aucun compte"
          action={
            filtered && (
              <Button
                variant="outline"
                onClick={() => {
                  search.reset();
                  clear();
                }}
              >
                Effacer les filtres
              </Button>
            )
          }
        >
          {filtered ? 'Aucun compte ne correspond à ces critères.' : 'Aucun compte pour l’instant.'}
        </EmptyState>
      )}
    </>
  );
}
