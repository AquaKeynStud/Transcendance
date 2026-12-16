import {
  Ban,
  FileX,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Shield,
  ShieldOff,
  UserCheck,
  UserX,
  X,
  type LucideIcon,
} from 'lucide-react';
import { Link } from 'react-router';
import { Avatar } from '@/design-system/Avatar';
import { Button } from '@/design-system/Button';
import { EmptyState } from '@/design-system/misc';
import { Pagination } from '@/design-system/Pagination';
import { Segmented } from '@/design-system/Segmented';
import { Skeleton } from '@/design-system/Spinner';
import { cx } from '@/lib/cx';
import { dateTime, plural, timeAgo } from '@/lib/format';
import { postUrl } from '@/lib/urls';
import { useUrlParams } from '@/lib/useUrlParams';
import { useModLog, type LogEntry, type ModAction } from '@/features/admin/api';
import { AdminHead } from '@/features/admin/ui';

const PAGE_SIZE = 10;

const GROUPS = [
  { value: '', label: 'Tout' },
  { value: 'ban,unban', label: 'Bannissements' },
  { value: 'delete_user,delete_post', label: 'Suppressions' },
  { value: 'edit_profile', label: 'Profils' },
  { value: 'promote,demote', label: 'Rôles' },
];

/** Verbe, icône et couleur de chaque action. */
const ACTION: Record<ModAction, { verb: string; icon: LucideIcon; tone: string }> = {
  ban: { verb: 'a banni', icon: Ban, tone: 'bg-danger text-white' },
  unban: { verb: 'a débanni', icon: UserCheck, tone: 'bg-success text-black' },
  delete_user: { verb: 'a supprimé le compte', icon: UserX, tone: 'bg-danger text-white' },
  delete_post: { verb: 'a supprimé un post de', icon: FileX, tone: 'bg-warning text-black' },
  edit_profile: {
    verb: 'a remis à zéro le profil de',
    icon: RotateCcw,
    tone: 'bg-link text-black',
  },
  promote: { verb: 'a nommé admin', icon: Shield, tone: 'bg-accent text-accent-ink' },
  demote: { verb: 'a retiré le rôle admin à', icon: ShieldOff, tone: 'bg-line-strong text-text' },
};

function Entry({ e }: { e: LogEntry }) {
  const { verb, icon: Icon, tone } = ACTION[e.action];
  const adminName = e.admin ? e.admin.display_name || e.admin.username : 'Un admin supprimé';
  return (
    <li className="relative flex items-start gap-3 px-5 py-3.5 after:absolute after:inset-x-5 after:bottom-0 after:h-px after:bg-line max-sm:px-4">
      <span className="relative shrink-0">
        <Avatar name={adminName} src={e.admin?.avatar} />
        <span
          className={cx(
            'absolute -right-1 -bottom-1 grid size-5 place-items-center rounded-full ring-2 ring-bg',
            tone,
          )}
        >
          <Icon aria-hidden size={12} strokeWidth={2.4} />
        </span>
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1 leading-[1.4]">
        <p className="text-[15px]">
          <b>{adminName}</b> <span className="text-text-2">{verb}</span>{' '}
          {e.target_exists ? (
            <Link
              to={`/admin/users/${e.target_username}`}
              className="font-semibold text-link hover:underline"
            >
              @{e.target_username}
            </Link>
          ) : (
            <span className="font-semibold text-text-3" title="Ce compte a été supprimé">
              @{e.target_username} (supprimé)
            </span>
          )}
          <time
            dateTime={e.created_at}
            title={dateTime(e.created_at)}
            className="text-sm whitespace-nowrap text-text-3"
          >
            {' '}
            · {timeAgo(e.created_at)}
          </time>
        </p>
        {e.target_post && (
          <Link
            to={postUrl(e.target_post.id)}
            className="w-fit truncate text-sm text-text-3 hover:underline"
          >
            {e.target_post.title ? `« ${e.target_post.title} »` : `Post n° ${e.target_post.id}`}
          </Link>
        )}
        {e.reason ? (
          <p className="border-l-2 border-line-strong pl-3 text-sm text-text-2">{e.reason}</p>
        ) : (
          <p className="text-sm text-text-3 italic">Sans motif</p>
        )}
      </div>
    </li>
  );
}

function LoadingRows() {
  return (
    <div aria-busy="true" aria-label="Chargement du journal">
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="flex items-start gap-3 px-5 py-3.5">
          <Skeleton className="size-10 rounded-full" />
          <div className="flex flex-1 flex-col gap-2 pt-1">
            <Skeleton className="h-3.5 w-72" />
            <Skeleton className="h-3 w-48" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** ADM-08 : journal de modération, filtré par type d'action et par compte (lien depuis la fiche). */
export function AdminLogPage() {
  const { params, page, set, clear } = useUrlParams();
  const action = GROUPS.find((g) => g.value === params.get('action'))?.value ?? '';
  const target = params.get('target') ?? '';
  const q = useModLog({ action, target, page });
  const goTo = (n: number) => {
    set({ page: String(n) });
    window.scrollTo({ top: 0 });
  };

  return (
    <>
      <AdminHead sub={q.data ? plural(q.data.count, 'action') : undefined} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 pt-4 pb-3 max-sm:px-4">
        <Segmented
          label="Type d’action"
          hideLabel
          value={action}
          options={GROUPS}
          onChange={(v) => set({ action: v })}
        />
        {target && (
          <span className="inline-flex h-8 items-center gap-1 rounded-full border border-line-strong pr-1 pl-3.5 text-sm font-semibold">
            Compte : @{target}
            <button
              type="button"
              aria-label={`Retirer le filtre @${target}`}
              onClick={() => set({ target: '' })}
              className="grid size-6 place-items-center rounded-full text-text-2 hover:bg-hover hover:text-text"
            >
              <X aria-hidden size={14} />
            </button>
          </span>
        )}
      </div>
      <div className="mx-5 h-px bg-line" />

      {q.isPending ? (
        <LoadingRows />
      ) : q.isError ? (
        <EmptyState
          icon={RefreshCw}
          title="Impossible de charger le journal"
          action={
            page > 1 ? (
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
            aria-label="Journal de modération"
            aria-busy={q.isPlaceholderData}
            className={cx('transition-opacity', q.isPlaceholderData && 'opacity-60')}
          >
            {q.data.results.map((e) => (
              <Entry key={e.id} e={e} />
            ))}
          </ul>
          <Pagination
            label="Pages du journal"
            page={page}
            count={q.data.count}
            pageSize={PAGE_SIZE}
            busy={q.isPlaceholderData}
            onChange={goTo}
          />
        </>
      ) : (
        <EmptyState
          icon={ScrollText}
          title="Aucune action"
          action={
            (action || target) && (
              <Button variant="outline" onClick={clear}>
                Effacer les filtres
              </Button>
            )
          }
        >
          {action || target
            ? 'Aucune action de modération ne correspond à ces critères.'
            : 'Les bannissements, suppressions et changements de rôle apparaîtront ici.'}
        </EmptyState>
      )}
    </>
  );
}
