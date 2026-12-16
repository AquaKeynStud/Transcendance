import {
  Heart,
  Link2,
  Lock,
  MessageCircle,
  Pencil,
  Repeat2,
  ShieldAlert,
  Trash2,
  Users,
  UserMinus,
  UserPlus,
} from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Avatar } from '@/design-system/Avatar';
import { useConfirm, useToast } from '@/design-system/feedback';
import { Menu, type MenuItem } from '@/design-system/Menu';
import { cx } from '@/lib/cx';
import { dateTime, fmtCount, timeAgo } from '@/lib/format';
import { useLoginPrompt, type GuestAction } from '@/lib/login-prompt';
import { useMe } from '@/lib/session';
import type { FeedItem } from '@/lib/types';
import { postUrl, profileUrl } from '@/lib/urls';
import { copyPostLink, useDeletePost, useToggle, type EngagementKind } from '@/features/posts/api';
import { EngagementModal } from '@/features/posts/EngagementModal';
import { useComposer } from '@/features/posts/composer-context';
import { MediaGrid } from '@/features/posts/MediaGrid';
import { Linkified } from '@/features/posts/Linkified';
import { useClamp } from '@/features/posts/useClamp';
import { useComments } from '@/features/posts/comments-context';
import { ModeratePostModal } from '@/features/admin/AdminActions';
import { useFollowAction } from '@/features/social/useFollowAction';

function Action({
  label,
  count,
  icon,
  pressed,
  tone,
  disabled,
  title,
  active,
  expanded,
  dataId,
  onClick,
}: {
  label: string;
  count: number;
  icon: ReactNode;
  pressed?: boolean;
  tone?: 'like' | 'repost';
  disabled?: boolean;
  title?: string;
  /** Commentaires ouverts : icône remplie et disque gris. */
  active?: boolean;
  expanded?: boolean;
  dataId?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={`${label} : ${count}`}
      aria-pressed={pressed}
      aria-expanded={expanded}
      data-comments-btn={dataId}
      disabled={disabled}
      title={title}
      onClick={onClick}
      className={cx(
        'group/act inline-flex items-center gap-0.5 text-caption text-text-3 tabular-nums transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-45',
        !disabled && !tone && 'hover:text-text',
        active && 'text-text',
        tone === 'like' && (pressed ? 'text-like' : 'enabled:hover:text-like'),
        tone === 'repost' && (pressed ? 'text-repost' : 'enabled:hover:text-repost'),
      )}
    >
      <span
        className={cx(
          'grid size-[34px] place-items-center rounded-full transition-colors duration-150 [&>svg]:transition-transform [&>svg]:duration-200 active:[&>svg]:scale-125',
          !disabled && !tone && 'group-hover/act:bg-hover',
          active && 'bg-hover',
          !disabled && tone === 'like' && 'group-hover/act:bg-like/12',
          !disabled && tone === 'repost' && 'group-hover/act:bg-repost/12',
        )}
      >
        {icon}
      </span>
      {fmtCount(count)}
    </button>
  );
}

/**
 * PostCard (18) : contexte, en-tête, titre, texte coupé au budget du fil, médias, actions.
 * La bulle ouvre le panneau des commentaires ; le titre et la date mènent à la page du post.
 */
export function PostCard({
  item,
  isNew,
  full,
  hideContext,
  onReply,
}: {
  item: FeedItem;
  isNew?: boolean;
  /** Post entier, sans « Voir plus » (page d'un post). */
  full?: boolean;
  /** Sans « En réponse à » (réponses listées sous leur parent). */
  hideContext?: boolean;
  /** Remplace l'ouverture du panneau par la bulle (ex. aller au champ de réponse de la page). */
  onReply?: () => void;
}) {
  const { post, reposted_by } = item;
  const comments = useComments();
  const isOpen = comments.openId === post.id;
  const { data: me } = useMe();
  const loginPrompt = useLoginPrompt();
  const toast = useToast();
  const confirm = useConfirm();
  const composer = useComposer();
  const like = useToggle('like');
  const repost = useToggle('repost');
  const remove = useDeletePost(me?.username ?? '');
  const followAction = useFollowAction();
  const [expanded, setExpanded] = useState(!!full);
  const [engagement, setEngagement] = useState<EngagementKind | null>(null);
  const [moderating, setModerating] = useState(false);
  const article = useRef<HTMLElement>(null);
  const text = useRef<HTMLParagraphElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const clamped = useClamp(article, text, grid, expanded, [
    post.content,
    post.title,
    post.media.length,
  ]);

  const shell = cx(
    'relative rounded-md px-5 py-4 transition-colors duration-150 hover:bg-post-hover max-sm:px-4 max-sm:py-3',
    'after:absolute after:inset-x-5 after:bottom-0 after:h-px after:bg-line after:transition-opacity after:duration-150 max-sm:after:inset-x-4',
    'hover:after:opacity-0 [&:has(+_*:hover)]:after:opacity-0 [&:has(+_.is-open)]:after:opacity-0',
    isOpen && 'is-open bg-hover after:opacity-0 hover:bg-hover',
    isNew && 'animate-flash',
  );

  if (post.deleted || !post.author)
    return (
      <article ref={article} className={shell}>
        <div className="rounded-sm border border-line px-4 py-3 text-sm text-text-3">
          {post.deleted === 'moderation' ? 'Post supprimé par la modération' : 'Post supprimé'}
        </div>
      </article>
    );

  const a = post.author;
  const mine = me?.username === a.username;
  const noRepost = a.is_private && !mine;
  const needLogin = (action: GuestAction) =>
    loginPrompt(action, a.display_name || `@${a.username}`);

  const askDelete = async () => {
    const ok = await confirm({
      title: 'Supprimer ce post ?',
      text: 'Le texte, les médias, les J’aime et les republications seront supprimés. Les réponses restent visibles, et « Post supprimé » s’affiche à sa place. C’est définitif.',
      ok: 'Supprimer',
      danger: true,
    });
    if (ok) remove.mutate(post.id);
  };
  const copy = () =>
    void copyPostLink(post.id)?.then(
      () => toast('Lien copié'),
      () => toast('Impossible de copier le lien', { type: 'error' }),
    );

  const reactions: MenuItem = {
    icon: Users,
    label: 'Voir les réactions',
    onSelect: () => setEngagement(post.likes_count || !post.reposts_count ? 'likes' : 'reposts'),
  };
  const menu: MenuItem[] = mine
    ? [
        { icon: Pencil, label: 'Modifier', onSelect: () => composer.open({ mode: 'edit', post }) },
        { icon: Link2, label: 'Copier le lien', onSelect: copy },
        reactions,
        '-',
        { icon: Trash2, label: 'Supprimer', danger: true, onSelect: () => void askDelete() },
      ]
    : [
        { icon: Link2, label: 'Copier le lien', onSelect: copy },
        reactions,
        ...(me
          ? [
              {
                icon: a.relation === 'none' ? UserPlus : UserMinus,
                label:
                  a.relation === 'following'
                    ? `Se désabonner de @${a.username}`
                    : a.relation === 'requested'
                      ? `Annuler la demande à @${a.username}`
                      : `S’abonner à @${a.username}`,
                onSelect: () => void followAction(a),
              },
            ]
          : []),
        // ADM-06 : un admin peut supprimer le post de n'importe qui.
        ...(me?.role === 'admin'
          ? [
              '-' as const,
              {
                icon: ShieldAlert,
                label: 'Supprimer (modération)',
                danger: true,
                onSelect: () => setModerating(true),
              },
            ]
          : []),
      ];

  return (
    <article
      ref={article}
      className={shell}
      aria-labelledby={post.title ? `post-${post.id}-title` : undefined}
    >
      {reposted_by ? (
        <div className="mb-2 flex items-center gap-1.5 text-caption font-bold text-text-3">
          <Repeat2 aria-hidden size={16} className="text-repost" />
          <Link to={profileUrl(reposted_by.username)} className="hover:underline">
            {reposted_by.username === me?.username ? 'Vous avez' : `${reposted_by.display_name} a`}{' '}
            republié
          </Link>
        </div>
      ) : (
        post.parent &&
        !hideContext && (
          <div className="mb-2 flex items-center gap-1.5 text-caption font-bold text-text-3">
            <MessageCircle aria-hidden size={16} />
            {post.parent.author_username ? (
              <>
                En réponse à
                <Link
                  to={profileUrl(post.parent.author_username)}
                  className="text-link hover:underline"
                >
                  @{post.parent.author_username}
                </Link>
              </>
            ) : (
              'En réponse à un post indisponible'
            )}
          </div>
        )
      )}

      <header className="flex items-center gap-3">
        <Link to={profileUrl(a.username)} tabIndex={-1} aria-hidden>
          <Avatar name={a.display_name} src={a.avatar} online={!!a.is_online} />
        </Link>
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-1">
          <Link to={profileUrl(a.username)} className="hover:underline">
            <b>{a.display_name}</b>
          </Link>
          <span className="text-text-3">
            @{a.username}
            {a.is_private && (
              <Lock aria-label="Compte privé" size={14} className="ml-1 inline align-[-2px]" />
            )}
            {' · '}
            <Link to={postUrl(post.id)} className="hover:underline">
              <time dateTime={post.created_at} title={dateTime(post.created_at)}>
                {timeAgo(post.created_at)}
              </time>
            </Link>
            {post.edited_at && (
              <>
                {' · '}
                <span
                  tabIndex={0}
                  title={`Modifié le ${dateTime(post.edited_at)}`}
                  className="cursor-help border-b border-dotted border-text-3"
                >
                  (modifié)
                </span>
              </>
            )}
          </span>
        </div>
        <Menu label="Options du post" items={menu} className="ml-auto text-text-3" />
      </header>

      {post.title && (
        <h3
          id={`post-${post.id}-title`}
          className="mt-3 text-post-title font-extrabold [overflow-wrap:anywhere]"
        >
          <Link to={postUrl(post.id)} className="hover:underline hover:underline-offset-3">
            {post.title}
          </Link>
        </h3>
      )}
      {post.content && (
        <>
          <p
            ref={text}
            className={cx(
              'text-post [overflow-wrap:anywhere] whitespace-pre-line',
              post.title ? 'mt-1' : 'mt-3',
            )}
          >
            <Linkified text={post.content} mentions={post.mentions} />
          </p>
          {clamped && !expanded && (
            <button
              type="button"
              aria-expanded={false}
              onClick={() => setExpanded(true)}
              className="mt-1 text-sm font-semibold text-link hover:underline hover:underline-offset-3"
            >
              Voir plus
            </button>
          )}
        </>
      )}
      <MediaGrid ref={grid} media={post.media} />

      {full && (post.likes_count > 0 || post.reposts_count > 0) && (
        <div className="mt-3 flex gap-4 border-y border-line py-2.5 text-sm text-text-3">
          {(['reposts', 'likes'] as const).map((k) => {
            const n = k === 'likes' ? post.likes_count : post.reposts_count;
            if (!n) return null;
            const word = k === 'likes' ? 'J’aime' : n > 1 ? 'republications' : 'republication';
            return (
              <button
                key={k}
                type="button"
                aria-haspopup="dialog"
                onClick={() => setEngagement(k)}
                className="hover:underline hover:underline-offset-3"
              >
                <b className="font-bold text-text tabular-nums">{fmtCount(n)}</b> {word}
              </button>
            );
          })}
        </div>
      )}

      <footer className="mt-3 -ml-2 flex gap-6 max-sm:justify-between max-sm:gap-3">
        <Action
          label="Commentaires"
          count={post.replies_count}
          active={isOpen}
          expanded={onReply ? undefined : isOpen}
          dataId={post.id}
          icon={
            <MessageCircle
              aria-hidden
              size={18}
              strokeWidth={isOpen ? 2.2 : 1.8}
              fill={isOpen ? 'currentColor' : 'none'}
              fillOpacity={0.15}
            />
          }
          onClick={onReply ?? (() => comments.toggle(post))}
        />
        <Action
          label="Republier"
          tone="repost"
          count={post.reposts_count}
          pressed={post.reposted}
          disabled={noRepost}
          title={noRepost ? 'Impossible de republier le post d’un compte privé' : undefined}
          icon={<Repeat2 aria-hidden size={18} strokeWidth={post.reposted ? 2.4 : 1.8} />}
          onClick={() => (me ? repost.mutate({ post, on: !post.reposted }) : needLogin('repost'))}
        />
        <Action
          label="J’aime"
          tone="like"
          count={post.likes_count}
          pressed={post.liked}
          icon={
            <Heart
              aria-hidden
              size={18}
              strokeWidth={1.8}
              fill={post.liked ? 'currentColor' : 'none'}
            />
          }
          onClick={() => (me ? like.mutate({ post, on: !post.liked }) : needLogin('like'))}
        />
      </footer>
      <EngagementModal
        post={post}
        kind={engagement}
        onKind={setEngagement}
        onClose={() => setEngagement(null)}
      />
      {moderating && <ModeratePostModal postId={post.id} onClose={() => setModerating(false)} />}
    </article>
  );
}
