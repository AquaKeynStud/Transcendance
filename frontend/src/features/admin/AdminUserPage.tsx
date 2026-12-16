import { ExternalLink, FileText, ScrollText, UserX } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { Avatar } from '@/design-system/Avatar';
import { buttonClass } from '@/design-system/Button';
import { Alert, EmptyState } from '@/design-system/misc';
import { PageHead } from '@/design-system/PageHead';
import { Skeleton } from '@/design-system/Spinner';
import { ApiError } from '@/lib/api';
import { dateTime, fmtCount, fullDate } from '@/lib/format';
import { profileUrl } from '@/lib/urls';
import { PostList } from '@/features/posts/PostList';
import { AdminActions } from '@/features/admin/AdminActions';
import {
  activity,
  nameOf,
  useAdminUser,
  useAdminUserPosts,
  type AdminUser,
} from '@/features/admin/api';
import { UserTags } from '@/features/admin/ui';

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-caption text-text-3">{label}</dt>
      <dd className="text-[15px] break-words">{children}</dd>
    </div>
  );
}

/** Toutes les infos du compte, y compris celles que le profil public ne montre pas. */
function Identity({ user }: { user: AdminUser }) {
  return (
    <section
      aria-label="Informations du compte"
      className="flex flex-col gap-4 px-5 py-5 max-sm:px-4"
    >
      {user.is_banned && (
        <Alert tone="danger" title="Compte banni">
          {user.ban_reason ? `Motif : ${user.ban_reason}` : 'Aucun motif enregistré.'} Son contenu
          n’est visible que par les admins.
        </Alert>
      )}
      <div className="flex items-start gap-4">
        <Avatar name={nameOf(user)} src={user.avatar} size="xl" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h2 className="text-title break-words">{nameOf(user)}</h2>
            <UserTags user={user} />
          </div>
          <p className="text-text-3">@{user.username}</p>
          <p className="mt-1 text-[15px] leading-normal break-words whitespace-pre-line">
            {user.bio || <span className="text-text-3 italic">Pas de bio</span>}
          </p>
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-md border border-card-line bg-card p-4 sm:grid-cols-3">
        <Fact label="Email">{user.email}</Fact>
        <Fact label="Nom affiché">
          {user.display_name || <span className="text-text-3">Vide</span>}
        </Fact>
        <Fact label="Rôle">{user.role === 'admin' ? 'Administrateur' : 'User'}</Fact>
        <Fact label="Inscription">{fullDate(user.date_joined)}</Fact>
        <Fact label="Dernière activité">
          <span title={user.last_seen ? dateTime(user.last_seen) : undefined}>
            {activity(user.last_seen)}
          </span>
        </Fact>
        <Fact label="Compte">{user.is_private ? 'Privé' : 'Public'}</Fact>
        <Fact label="Posts">{fmtCount(user.post_count)}</Fact>
        <Fact label="Abonnés">{fmtCount(user.follower_count)}</Fact>
        <Fact label="Abonnements">{fmtCount(user.following_count)}</Fact>
      </dl>
      <div className="flex flex-wrap gap-2">
        {!user.is_banned && (
          <Link
            to={profileUrl(user.username)}
            className={buttonClass({ variant: 'outline', size: 'sm' })}
          >
            <ExternalLink aria-hidden size={16} />
            Voir le profil public
          </Link>
        )}
        <Link
          to={`/admin/log?target=${user.username}`}
          className={buttonClass({ variant: 'outline', size: 'sm' })}
        >
          <ScrollText aria-hidden size={16} />
          Historique de modération
        </Link>
      </div>
    </section>
  );
}

function IdentitySkeleton() {
  return (
    <div aria-busy="true" aria-label="Chargement du compte" className="flex gap-4 px-5 py-5">
      <Skeleton className="size-18 rounded-full" />
      <div className="flex flex-1 flex-col gap-2 pt-2">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-3.5 w-32" />
        <Skeleton className="mt-2 h-3.5 w-full" />
      </div>
    </div>
  );
}

/** ADM-02 : fiche d'un user, ses infos et tous ses posts, même si le compte est privé ou banni. */
export function AdminUserPage() {
  const { username = '' } = useParams();
  const q = useAdminUser(username);
  const posts = useAdminUserPosts(username, q.isSuccess);

  return (
    <>
      <PageHead
        back="/admin/users"
        title={q.data ? nameOf(q.data) : 'Fiche user'}
        sub={`@${username}`}
      />
      {q.isPending ? (
        <IdentitySkeleton />
      ) : q.isError ? (
        <EmptyState
          icon={UserX}
          title={
            q.error instanceof ApiError && q.error.status === 404
              ? 'Ce compte n’existe pas'
              : 'Impossible de charger ce compte'
          }
        >
          {q.error instanceof ApiError && q.error.status === 404
            ? 'Il a peut-être été supprimé.'
            : q.error.message}
        </EmptyState>
      ) : (
        <>
          <Identity user={q.data} />
          <AdminActions user={q.data} />
          <h2 className="relative px-5 pt-2 pb-3 text-post-title before:absolute before:inset-x-5 before:top-0 before:h-px before:bg-line max-sm:px-4">
            Posts et réponses
          </h2>
          <PostList
            query={posts}
            label={`Posts de @${username}`}
            empty={
              <EmptyState icon={FileText} title="Aucun post">
                Ce compte n’a encore rien publié.
              </EmptyState>
            }
            end="Fin des posts"
          />
        </>
      )}
    </>
  );
}
