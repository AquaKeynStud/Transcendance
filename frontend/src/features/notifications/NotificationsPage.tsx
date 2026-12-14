import {
  AtSign,
  Bell,
  CheckCheck,
  Heart,
  Mail,
  MessageCircle,
  Repeat2,
  Shield,
  ShieldAlert,
  UserCheck,
  UserPlus,
  type LucideIcon,
} from 'lucide-react';
import { Link } from 'react-router';
import { Avatar } from '@/design-system/Avatar';
import { Button } from '@/design-system/Button';
import { useToast } from '@/design-system/feedback';
import { EmptyState } from '@/design-system/misc';
import { PageHead } from '@/design-system/PageHead';
import { PostSkeleton } from '@/design-system/Spinner';
import { cx } from '@/lib/cx';
import { dateTime, timeAgo } from '@/lib/format';
import { useSentinel } from '@/lib/useSentinel';
import {
  notificationSentence,
  notificationTarget,
  notificationText,
  useMarkRead,
  useNotifications,
  type AppNotification,
  type NotifType,
} from '@/features/notifications/api';

/** Icône et couleur de chaque type, posées sur l'avatar de l'auteur. */
const KIND: Record<NotifType, { icon: LucideIcon; tone: string }> = {
  follow: { icon: UserPlus, tone: 'bg-accent text-accent-ink' },
  follow_request: { icon: UserPlus, tone: 'bg-warning text-black' },
  follow_accepted: { icon: UserCheck, tone: 'bg-success text-black' },
  mention: { icon: AtSign, tone: 'bg-link text-black' },
  reply: { icon: MessageCircle, tone: 'bg-link text-black' },
  like: { icon: Heart, tone: 'bg-like text-white' },
  repost: { icon: Repeat2, tone: 'bg-repost text-black' },
  message_request: { icon: Mail, tone: 'bg-accent text-accent-ink' },
  post_removed: { icon: ShieldAlert, tone: 'bg-danger text-white' },
  role_changed: { icon: Shield, tone: 'bg-accent text-accent-ink' },
};

function Row({ n, onOpen }: { n: AppNotification; onOpen: (n: AppNotification) => void }) {
  const to = notificationTarget(n);
  const { icon: Icon, tone } = KIND[n.type];
  const body = (
    <>
      <span className="relative shrink-0">
        {n.actor ? (
          <Avatar name={n.actor.display_name || n.actor.username} src={n.actor.avatar} />
        ) : (
          <span className="grid size-10 place-items-center rounded-full border border-line-strong text-text-2">
            <Bell aria-hidden size={20} strokeWidth={1.8} />
          </span>
        )}
        <span
          className={cx(
            'absolute -right-1 -bottom-1 grid size-5 place-items-center rounded-full ring-2 ring-bg',
            tone,
          )}
        >
          <Icon aria-hidden size={12} strokeWidth={2.4} />
        </span>
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5 leading-[1.35]">
        <span className="text-[15px]">
          {n.actor && <b className="font-bold">{n.actor.display_name || n.actor.username} </b>}
          <span className={!n.actor ? 'font-semibold' : n.is_read ? 'text-text-2' : 'text-text'}>
            {notificationText(n)}
          </span>
          <time
            dateTime={n.created_at}
            title={dateTime(n.created_at)}
            className="text-sm whitespace-nowrap text-text-3"
          >
            {' '}
            · {timeAgo(n.created_at)}
          </time>
        </span>
        {n.post?.title && <span className="truncate text-sm text-text-3">« {n.post.title} »</span>}
      </span>
      {!n.is_read && <span aria-hidden className="mt-2 size-2.5 shrink-0 rounded-full bg-accent" />}
    </>
  );
  const shell = cx(
    'relative flex w-full items-start gap-3 px-5 py-3.5 text-left transition-colors duration-150 hover:bg-hover max-sm:px-4',
    'after:absolute after:inset-x-5 after:bottom-0 after:h-px after:bg-line',
    !n.is_read && 'bg-post-hover',
  );
  const label = `${notificationSentence(n)}${n.is_read ? '' : ' (non lue)'}`;
  return (
    <li>
      {to ? (
        <Link to={to} aria-label={label} onClick={() => onOpen(n)} className={shell}>
          {body}
        </Link>
      ) : (
        <button
          type="button"
          aria-label={label}
          onClick={() => onOpen(n)}
          className={cx(shell, 'cursor-default')}
        >
          {body}
        </button>
      )}
    </li>
  );
}

/** Notifications (NOTIF-02) : liste paginée, tout marquer comme lu, clic vers l'élément. */
export function NotificationsPage() {
  const q = useNotifications();
  const read = useMarkRead();
  const toast = useToast();
  const sentinel = useSentinel(() => {
    if (q.hasNextPage && !q.isFetchingNextPage) void q.fetchNextPage();
  }, !!q.hasNextPage);
  const list = q.data?.pages.flatMap((p) => p.results) ?? [];
  const unread = list.filter((n) => !n.is_read).length;

  const open = (n: AppNotification) => {
    if (!n.is_read) read.mutate(n.id);
  };
  const readAll = () =>
    read.mutate(null, {
      onSuccess: () => toast('Toutes les notifications sont lues'),
      onError: (e) => toast(e.message, { type: 'error' }),
    });

  return (
    <>
      <PageHead
        title="Notifications"
        sub={
          q.isPending
            ? undefined
            : unread
              ? `${unread} non lue${unread > 1 ? 's' : ''}`
              : 'Tout est lu'
        }
        end={
          list.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              icon={<CheckCheck aria-hidden size={16} />}
              disabled={!unread || read.isPending}
              onClick={readAll}
            >
              Tout marquer comme lu
            </Button>
          )
        }
      />
      {q.isPending ? (
        <div aria-busy="true" aria-label="Chargement des notifications">
          <PostSkeleton />
          <PostSkeleton />
        </div>
      ) : q.isError ? (
        <EmptyState icon={Bell} title="Notifications indisponibles">
          {q.error.message}
        </EmptyState>
      ) : list.length ? (
        <>
          <ul aria-label="Notifications">
            {list.map((n) => (
              <Row key={n.id} n={n} onOpen={open} />
            ))}
          </ul>
          {q.hasNextPage && <div ref={sentinel} className="h-px" />}
        </>
      ) : (
        <EmptyState icon={Bell} title="Aucune notification">
          Les abonnements, mentions, réponses, J’aime et republications qui vous concernent
          apparaîtront ici.
        </EmptyState>
      )}
    </>
  );
}
