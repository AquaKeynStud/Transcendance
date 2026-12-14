import { EyeOff, Heart, Repeat2 } from 'lucide-react';
import { useRef } from 'react';
import { Modal } from '@/design-system/Modal';
import { EmptyState } from '@/design-system/misc';
import { Spinner } from '@/design-system/Spinner';
import { Tabs } from '@/design-system/Tabs';
import type { Post } from '@/lib/types';
import { useSentinel } from '@/lib/useSentinel';
import { usePostUsers, type EngagementKind } from '@/features/posts/api';
import { FollowButton } from '@/features/social/FollowButton';
import { UserRow } from '@/features/social/UserRow';

const TEXT = {
  likes: {
    tab: 'J’aime',
    icon: Heart,
    empty: 'Aucun J’aime',
    none: 'Personne n’a encore aimé ce post.',
    hidden: 'ont aimé ce post',
  },
  reposts: {
    tab: 'Republications',
    icon: Repeat2,
    empty: 'Aucune republication',
    none: 'Personne n’a encore republié ce post.',
    hidden: 'ont republié ce post',
  },
} as const;

function UserList({ post, kind }: { post: Post; kind: EngagementKind }) {
  const box = useRef<HTMLDivElement>(null);
  const q = usePostUsers(post.id, kind);
  const sentinel = useSentinel(
    () => {
      if (q.hasNextPage && !q.isFetchingNextPage) void q.fetchNextPage();
    },
    !!q.hasNextPage,
    box,
  );
  const users = q.data?.pages.flatMap((p) => p.results) ?? [];
  const total = kind === 'likes' ? post.likes_count : post.reposts_count;
  // Le compteur compte tout le monde ; la liste ne montre que les comptes visibles (§3.2).
  const hidden = q.hasNextPage === false ? total - users.length : 0;
  const t = TEXT[kind];

  return (
    <div
      ref={box}
      id="engagement-panel"
      role="tabpanel"
      aria-labelledby={`engagement-tab-${kind}`}
      aria-busy={q.isPending}
      className="h-[min(440px,60dvh)] overflow-y-auto"
    >
      {q.isPending ? (
        <div className="grid h-full place-items-center">
          <Spinner label="Chargement" />
        </div>
      ) : q.isError ? (
        <EmptyState icon={t.icon} title="Liste indisponible">
          {q.error.message}
        </EmptyState>
      ) : users.length === 0 && hidden <= 0 ? (
        <EmptyState icon={t.icon} title={t.empty}>
          {t.none}
        </EmptyState>
      ) : (
        <>
          {users.map((u) => (
            <UserRow
              key={u.id}
              user={u}
              compact
              hideBio
              end={<FollowButton user={u} size="sm" />}
            />
          ))}
          {q.hasNextPage && <div ref={sentinel} className="h-px" />}
          {hidden > 0 && (
            <p className="flex items-start gap-2 px-4 py-3 text-sm text-text-3">
              <EyeOff aria-hidden size={18} strokeWidth={1.8} className="shrink-0" />
              <span>
                {users.length > 0
                  ? `${hidden} autre${hidden > 1 ? 's' : ''} compte${hidden > 1 ? 's' : ''} ${t.hidden} sans que vous puissiez le voir.`
                  : `${hidden} compte${hidden > 1 ? 's' : ''} ${t.hidden}, sans que vous puissiez le voir.`}{' '}
                Chacun choisit qui voit ses {kind === 'likes' ? 'J’aime' : 'republications'}.
              </span>
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** Comptes qui ont aimé ou republié un post (LIKE-02), en deux onglets. */
export function EngagementModal({
  post,
  kind,
  onKind,
  onClose,
}: {
  post: Post;
  kind: EngagementKind | null;
  onKind: (kind: EngagementKind) => void;
  onClose: () => void;
}) {
  return (
    <Modal
      open={kind !== null}
      onClose={onClose}
      title="Réactions"
      className="gap-2 pb-2 max-sm:pb-2"
    >
      {kind && (
        <div className="-mx-6 max-sm:-mx-5">
          <Tabs
            label="Réactions au post"
            idPrefix="engagement"
            value={kind}
            onChange={onKind}
            items={(['likes', 'reposts'] as const).map((k) => ({
              id: k,
              label: TEXT[k].tab,
              count: k === 'likes' ? post.likes_count : post.reposts_count,
            }))}
          />
          <UserList key={kind} post={post} kind={kind} />
        </div>
      )}
    </Modal>
  );
}
