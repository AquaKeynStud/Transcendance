import { useQueryClient } from '@tanstack/react-query';
import {
  ChevronDown,
  Heart,
  Link2,
  MessageCircle,
  Pencil,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Link, useLocation } from 'react-router';
import { Avatar } from '@/design-system/Avatar';
import { Button, IconButton } from '@/design-system/Button';
import { useConfirm, useToast } from '@/design-system/feedback';
import { Menu, type MenuItem } from '@/design-system/Menu';
import { Skeleton } from '@/design-system/Spinner';
import { cx } from '@/lib/cx';
import { dateTime, fmtCount, timeAgo } from '@/lib/format';
import { useLoginPrompt } from '@/lib/login-prompt';
import { useMe } from '@/lib/session';
import type { Post } from '@/lib/types';
import { postUrl, profileUrl } from '@/lib/urls';
import { useSentinel } from '@/lib/useSentinel';
import { copyPostLink, useDeletePost, usePost, useReplies, useToggle } from '@/features/posts/api';
import { CommentsContext, useComments } from '@/features/posts/comments-context';
import { useComposer } from '@/features/posts/composer-context';
import { Linkified } from '@/features/posts/Linkified';
import { MediaGrid } from '@/features/posts/MediaGrid';
import { ReplyBox } from '@/features/posts/ReplyBox';

/** Budget du texte et des médias d'un commentaire : 30 % de la liste, 2 lignes au moins (§4.7). */
const BUDGET = 0.3;
const LINE = 20.3; // 14 px × 1,45
const MEDIA_H = 124;

const plural = (n: number, one: string, many: string) => (n > 1 ? many : one);

/** Fournit useComments() : un seul panneau ouvert, fermé quand on change de page. */
export function CommentsProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [openId, setOpenId] = useState<number | null>(null);
  const { pathname } = useLocation();
  const [path, setPath] = useState(pathname);
  if (path !== pathname) {
    setPath(pathname);
    setOpenId(null);
  }

  const open = useCallback(
    (post: Post) => {
      // Le post est déjà connu : le panneau s'affiche tout de suite, puis il est relu.
      if (!qc.getQueryData(['post', post.id])) qc.setQueryData(['post', post.id], post);
      setOpenId(post.id);
    },
    [qc],
  );
  const close = useCallback(() => {
    setOpenId((id) => {
      // Le focus revient à la bulle du post.
      if (id !== null)
        requestAnimationFrame(() =>
          document.querySelector<HTMLElement>(`[data-comments-btn="${id}"]`)?.focus(),
        );
      return null;
    });
  }, []);
  const toggle = useCallback(
    (post: Post) => (openId === post.id ? close() : open(post)),
    [openId, open, close],
  );

  // Échap ferme le panneau, sauf si une fenêtre ou un menu l'a déjà pris.
  useEffect(() => {
    if (openId === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]'))
        return;
      close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [openId, close]);

  const value = useMemo(() => ({ openId, open, close, toggle }), [openId, open, close, toggle]);
  return <CommentsContext value={value}>{children}</CommentsContext>;
}

/** Texte d'un commentaire, coupé au budget du panneau, avec « Voir plus ». */
function CommentText({ post, lines }: { post: Post; lines: number }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || expanded) return;
    setCut(el.scrollHeight > el.clientHeight + 1);
  }, [post.content, lines, expanded]);
  if (!post.content) return null;
  return (
    <>
      <p
        ref={ref}
        className="mt-0.5 text-comment [overflow-wrap:anywhere] whitespace-pre-line"
        style={
          expanded
            ? undefined
            : {
                display: '-webkit-box',
                WebkitBoxOrient: 'vertical',
                WebkitLineClamp: lines,
                overflow: 'hidden',
              }
        }
      >
        <Linkified text={post.content} mentions={post.mentions} />
      </p>
      {(cut || expanded) && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((x) => !x)}
          className="mt-0.5 text-caption font-semibold text-link hover:underline hover:underline-offset-3"
        >
          {expanded ? 'Voir moins' : 'Voir plus'}
        </button>
      )}
    </>
  );
}

/** CommentItem (25) : avatar, nom, texte, média, Répondre, J'aime, menu de mes commentaires. */
function CommentItem({
  post,
  nested,
  budget,
  onReply,
}: {
  post: Post;
  nested?: boolean;
  /** Hauteur disponible pour le texte et les médias. */
  budget: number;
  onReply: (post: Post) => void;
}) {
  const { data: me } = useMe();
  const loginPrompt = useLoginPrompt();
  const composer = useComposer();
  const confirm = useConfirm();
  const toast = useToast();
  const like = useToggle('like');
  const remove = useDeletePost(me?.username ?? '');

  if (post.deleted || !post.author)
    return (
      <div className={cx('px-4', nested ? 'py-2' : 'py-3')}>
        <p className="rounded-sm border border-line px-3 py-2 text-caption text-text-3">
          {post.deleted === 'moderation'
            ? 'Commentaire supprimé par la modération'
            : 'Commentaire supprimé'}
        </p>
      </div>
    );

  const a = post.author;
  const mine = me?.username === a.username;
  const lines = Math.max(2, Math.floor((budget - (post.media.length ? MEDIA_H : 0)) / LINE));
  const name = a.display_name || `@${a.username}`;
  const copy = () =>
    void copyPostLink(post.id)?.then(
      () => toast('Lien copié'),
      () => toast('Impossible de copier le lien', { type: 'error' }),
    );
  const askDelete = async () => {
    const ok = await confirm({
      title: 'Supprimer ce commentaire ?',
      text: 'Le texte, les médias et les J’aime seront supprimés. Les réponses restent visibles. C’est définitif.',
      ok: 'Supprimer',
      danger: true,
    });
    if (ok) remove.mutate(post.id);
  };
  const menu: MenuItem[] = mine
    ? [
        { icon: Pencil, label: 'Modifier', onSelect: () => composer.open({ mode: 'edit', post }) },
        { icon: Link2, label: 'Copier le lien', onSelect: copy },
        '-',
        { icon: Trash2, label: 'Supprimer', danger: true, onSelect: () => void askDelete() },
      ]
    : [{ icon: Link2, label: 'Copier le lien', onSelect: copy }];

  return (
    <article
      aria-label={`Commentaire de ${name}`}
      className={cx(
        'group/c flex gap-3 px-4 transition-colors duration-150 hover:bg-hover',
        nested ? 'py-2' : 'py-3',
      )}
    >
      <Link to={profileUrl(a.username)} tabIndex={-1} aria-hidden>
        <Avatar
          name={a.display_name}
          src={a.avatar}
          size={nested ? 'xs' : 'sm'}
          online={!!a.is_online}
        />
      </Link>
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-1">
          <p className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-1 text-comment">
            <Link to={profileUrl(a.username)} className="font-bold hover:underline">
              {a.display_name}
            </Link>
            <span className="text-caption text-text-3">
              @{a.username} ·{' '}
              <Link to={postUrl(post.id)} className="hover:underline">
                <time dateTime={post.created_at} title={dateTime(post.created_at)}>
                  {timeAgo(post.created_at)}
                </time>
              </Link>
              {post.edited_at && (
                <span title={`Modifié le ${dateTime(post.edited_at)}`}> · (modifié)</span>
              )}
            </span>
          </p>
          <Menu
            label="Options du commentaire"
            items={menu}
            size="sm"
            className="-mt-1 -mr-1 text-text-3 opacity-0 group-focus-within/c:opacity-100 group-hover/c:opacity-100 max-sm:opacity-100"
          />
        </div>
        <CommentText post={post} lines={lines} />
        {post.media.length > 0 && (
          <div className="w-[220px] max-w-full [--media-h:124px] [&>div]:mt-2">
            <MediaGrid media={post.media} />
          </div>
        )}
        <div className="mt-1.5 flex items-center gap-4 text-caption text-text-3">
          <button
            type="button"
            onClick={() => (me ? onReply(post) : loginPrompt('reply', name))}
            className="font-semibold text-text-2 hover:text-text hover:underline"
          >
            Répondre
          </button>
          <button
            type="button"
            aria-label={`J’aime : ${post.likes_count}`}
            aria-pressed={post.liked}
            onClick={() =>
              me ? like.mutate({ post, on: !post.liked }) : loginPrompt('like', name)
            }
            className={cx(
              'ml-auto inline-flex items-center gap-1 transition-colors duration-150 hover:text-like [&>svg]:transition-transform [&>svg]:duration-200 active:[&>svg]:scale-125',
              post.liked && 'text-like',
            )}
          >
            <Heart
              aria-hidden
              size={16}
              strokeWidth={1.8}
              fill={post.liked ? 'currentColor' : 'none'}
            />
            {fmtCount(post.likes_count)}
          </button>
        </div>
      </div>
    </article>
  );
}

/** Lien bleu « Voir N réponses » / « Masquer », précédé d'un trait. */
function ToggleLink({
  children,
  open,
  className,
  ...rest
}: {
  children: ReactNode;
  open?: boolean;
  className?: string;
  onClick?: () => void;
  'aria-expanded'?: boolean;
}) {
  return (
    <button
      type="button"
      className={cx(
        'flex items-center gap-2 py-1 text-caption font-semibold text-link before:h-px before:w-6 before:bg-line-strong hover:underline hover:underline-offset-3',
        className,
      )}
      {...rest}
    >
      {children}
      <ChevronDown
        aria-hidden
        size={14}
        className={cx('transition-transform duration-200', open && 'rotate-180')}
      />
    </button>
  );
}

/** Un commentaire et ses réponses, dépliables. Au-delà de deux niveaux, on passe par la page du post. */
function Thread({
  post,
  open,
  onToggle,
  budget,
  onReply,
}: {
  post: Post;
  open: boolean;
  onToggle: () => void;
  budget: number;
  onReply: (post: Post) => void;
}) {
  const n = post.replies_count;
  const replies = useReplies(post.id, open && n > 0);
  const list = replies.data?.pages.flatMap((p) => p.results) ?? [];
  const rest = n - list.length;
  return (
    <div>
      <CommentItem post={post} budget={budget} onReply={onReply} />
      {n > 0 && (
        <ToggleLink open={open} aria-expanded={open} onClick={onToggle} className="mb-1 ml-[60px]">
          {open ? 'Masquer' : `Voir ${n} ${plural(n, 'réponse', 'réponses')}`}
        </ToggleLink>
      )}
      {open && (
        <div className="pl-11">
          {replies.isPending && (
            <div className="flex gap-3 px-4 py-2" aria-hidden>
              <Skeleton className="size-7 shrink-0 rounded-full" />
              <Skeleton className="mt-1 h-3 w-3/5" />
            </div>
          )}
          {list.map((r) => (
            <div key={r.id}>
              <CommentItem post={r} nested budget={budget} onReply={onReply} />
              {r.replies_count > 0 && (
                <Link
                  to={postUrl(r.id)}
                  className="mb-1 ml-[56px] flex w-fit items-center gap-2 py-1 text-caption font-semibold text-link before:h-px before:w-6 before:bg-line-strong hover:underline hover:underline-offset-3"
                >
                  Voir {r.replies_count} {plural(r.replies_count, 'réponse', 'réponses')}
                </Link>
              )}
            </div>
          ))}
          {replies.hasNextPage && rest > 0 && (
            <ToggleLink onClick={() => void replies.fetchNextPage()} className="mb-1 ml-4">
              Voir {rest} {plural(rest, 'autre réponse', 'autres réponses')}
            </ToggleLink>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Panneau des commentaires (25) : les réponses (POST-03) du post ouvert par sa bulle.
 * À côté du fil sur grand écran, en tiroir à droite en dessous de 1181 px, en plein écran sur mobile.
 */
export function CommentsPanel() {
  const { openId, close } = useComments();
  if (openId === null) return null;
  return <Panel key={openId} id={openId} onClose={close} />;
}

function Panel({ id, onClose }: { id: number; onClose: () => void }) {
  const { data: post, isError } = usePost(id);
  const replies = useReplies(id);
  const [replyTo, setReplyTo] = useState<Post | null>(null);
  const [openThreads, setOpenThreads] = useState<Set<number>>(() => new Set());
  const [listH, setListH] = useState(600);
  const list = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const scrollToEnd = useRef(false);
  const sentinel = useSentinel(
    () => {
      if (replies.hasNextPage && !replies.isFetchingNextPage) void replies.fetchNextPage();
    },
    !!replies.hasNextPage,
    list,
  );

  // Le focus va au titre du panneau à l'ouverture.
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  // Budget de hauteur des commentaires : suit la taille de la liste.
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setListH(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const toggleThread = (tid: number) =>
    setOpenThreads((s) => {
      const next = new Set(s);
      if (next.has(tid)) next.delete(tid);
      else next.add(tid);
      return next;
    });
  const reply = (p: Post) => {
    setReplyTo(p);
    field.current?.focus();
  };
  const items = replies.data?.pages.flatMap((p) => p.results) ?? [];
  const budget = listH * BUDGET;

  // Après une réponse au post, la liste descend jusqu'à elle quand elle arrive
  // (les réponses vont de la plus ancienne à la plus récente).
  useEffect(() => {
    if (!scrollToEnd.current) return;
    scrollToEnd.current = false;
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' });
  }, [items.length]);

  return (
    <section
      aria-labelledby="comments-title"
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-bg lg:rounded-md lg:border lg:border-card-line lg:bg-card"
    >
      <header className="relative flex items-start gap-2 pt-4 pr-3 pb-3 pl-4 after:absolute after:inset-x-4 after:bottom-0 after:h-px after:bg-line">
        <div className="min-w-0 flex-1">
          <h2
            id="comments-title"
            ref={heading}
            tabIndex={-1}
            className="text-card-title outline-none"
          >
            Commentaires
            {post && (
              <span className="ml-1 font-medium text-text-3">{fmtCount(post.replies_count)}</span>
            )}
          </h2>
          {post && (
            <p className="mt-0.5 truncate text-caption text-text-3">
              Sur{' '}
              <Link to={postUrl(post.id)} className="font-semibold text-link hover:underline">
                {post.title ?? (post.author ? `la réponse de @${post.author.username}` : 'ce post')}
              </Link>
            </p>
          )}
        </div>
        <IconButton label="Fermer les commentaires" onClick={onClose} className="-mt-1.5">
          <X aria-hidden size={20} strokeWidth={1.8} />
        </IconButton>
      </header>

      <div
        ref={list}
        aria-busy={replies.isPending || replies.isFetchingNextPage}
        className="min-h-0 flex-1 overflow-y-auto py-2"
      >
        {isError ? (
          <p className="px-4 py-6 text-center text-sm text-text-3">
            Ce post n’est plus disponible.
          </p>
        ) : replies.isPending ? (
          Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="flex gap-3 px-4 py-3" aria-hidden>
              <Skeleton className="size-[34px] shrink-0 rounded-full" />
              <div className="flex flex-1 flex-col gap-2 pt-1">
                <Skeleton className="h-3 w-2/5" />
                <Skeleton className="h-3 w-4/5" />
              </div>
            </div>
          ))
        ) : replies.isError ? (
          <div className="flex flex-col items-center gap-3 px-4 py-8 text-center text-sm text-text-3">
            Impossible de charger les commentaires.
            <Button
              variant="outline"
              size="sm"
              icon={<RefreshCw aria-hidden size={16} />}
              onClick={() => void replies.refetch()}
            >
              Réessayer
            </Button>
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
            <MessageCircle aria-hidden size={28} strokeWidth={1.6} className="text-text-3" />
            <p className="font-bold">Aucun commentaire</p>
            <p className="text-sm text-text-3">
              {post?.deleted ? 'Personne n’a répondu à ce post.' : 'Lancez la discussion.'}
            </p>
          </div>
        ) : (
          <>
            {items.map((c) => (
              <Thread
                key={c.id}
                post={c}
                open={openThreads.has(c.id)}
                onToggle={() => toggleThread(c.id)}
                budget={budget}
                onReply={reply}
              />
            ))}
            {replies.hasNextPage && <div ref={sentinel} className="h-px" />}
            {replies.isFetchingNextPage && (
              <div className="flex justify-center py-3">
                <Skeleton className="h-3 w-1/3" />
              </div>
            )}
          </>
        )}
      </div>

      {post && (
        <footer className="flex-none border-t border-line px-4 py-3 max-sm:pb-[max(12px,env(safe-area-inset-bottom))]">
          <ReplyBox
            post={post}
            replyTo={replyTo}
            onCancelReplyTo={() => setReplyTo(null)}
            inputRef={field}
            onSent={(parent) => {
              setReplyTo(null);
              // Réponse à un commentaire : son fil s'ouvre pour la montrer.
              if (parent.id !== post.id && items.some((c) => c.id === parent.id))
                setOpenThreads((s) => new Set(s).add(parent.id));
              else if (parent.id === post.id) scrollToEnd.current = true;
            }}
          />
        </footer>
      )}
    </section>
  );
}
