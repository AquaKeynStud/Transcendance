import { Lock, MessageCircle, SearchX } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link, useParams } from 'react-router';
import { buttonClass } from '@/design-system/Button';
import { EmptyState } from '@/design-system/misc';
import { PageHead } from '@/design-system/PageHead';
import { PostSkeleton } from '@/design-system/Spinner';
import { ApiError } from '@/lib/api';
import { asItem, useAncestors, usePost, useReplyItems } from '@/features/posts/api';
import { PostCard } from '@/features/posts/PostCard';
import { PostList } from '@/features/posts/PostList';
import { ReplyBox } from '@/features/posts/ReplyBox';

/**
 * Page d'un post (POST-04) : la chaîne de ses parents au-dessus, le post entier,
 * le champ de réponse, puis les réponses de la plus ancienne à la plus récente.
 * Lecture seule pour un visiteur (§7).
 */
export function PostPage() {
  const id = Number(useParams().postId);
  return <Thread key={id} id={id} />;
}

function Thread({ id }: { id: number }) {
  const post = usePost(id);
  const isReply = !!post.data?.parent;
  const ancestors = useAncestors(id, isReply);
  const replies = useReplyItems(id);
  const field = useRef<HTMLTextAreaElement>(null);
  const main = useRef<HTMLDivElement>(null);

  // Une réponse : la page s'ouvre sur elle, ses parents restent au-dessus.
  const ready = !!post.data && (!isReply || !ancestors.isPending);
  useEffect(() => {
    if (ready && isReply) main.current?.scrollIntoView({ block: 'start' });
  }, [ready, isReply]);

  const title = isReply ? 'Réponse' : 'Post';

  if (post.isError) {
    const e = post.error;
    const priv = e instanceof ApiError && e.code === 'private_account';
    return (
      <>
        <PageHead title="Post" back />
        <EmptyState
          icon={priv ? Lock : SearchX}
          title={priv ? 'Ce post est sur un compte privé' : 'Ce post n’existe pas'}
          action={
            <Link to="/explore" className={buttonClass({ variant: 'outline' })}>
              Parcourir Explorer
            </Link>
          }
        >
          {priv
            ? 'Seuls les abonnés de ce compte peuvent voir ses posts.'
            : 'Le lien est peut-être cassé, ou le post a été supprimé.'}
        </EmptyState>
      </>
    );
  }

  return (
    <>
      <PageHead title={title} back />
      {!ready ? (
        <div aria-busy="true" aria-label="Chargement du post">
          <PostSkeleton />
        </div>
      ) : (
        <>
          {ancestors.data && ancestors.data.length > 0 && (
            <section aria-label="Fil de discussion au-dessus">
              {ancestors.data.map((p) => (
                <PostCard key={p.id} item={asItem(p)} hideContext />
              ))}
            </section>
          )}
          <div ref={main} className="scroll-mt-14">
            <PostCard
              item={asItem(post.data)}
              full
              hideContext={!!ancestors.data?.length}
              onReply={() => field.current?.focus()}
            />
          </div>
          <ReplyBox
            post={post.data}
            inputRef={field}
            placeholder={isReply ? 'Votre réponse' : 'Ajouter un commentaire…'}
            className="border-b border-line px-5 py-4 max-sm:px-4"
          />
          <h2 className="px-5 pt-4 pb-1 text-caption font-semibold tracking-[0.06em] text-text-3 uppercase max-sm:px-4">
            {post.data.replies_count > 0
              ? `${post.data.replies_count} ${post.data.replies_count > 1 ? 'réponses' : 'réponse'}`
              : 'Réponses'}
          </h2>
          <PostList
            query={replies}
            label="Réponses"
            empty={
              <EmptyState icon={MessageCircle} title="Aucune réponse">
                {post.data.deleted
                  ? 'Personne n’a répondu à ce post.'
                  : 'Soyez le premier à répondre.'}
              </EmptyState>
            }
            hideContext
          />
        </>
      )}
    </>
  );
}
