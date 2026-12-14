import { ArrowUp, ImagePlus, LogIn, X } from 'lucide-react';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { Avatar } from '@/design-system/Avatar';
import { Button, IconButton } from '@/design-system/Button';
import { useToast } from '@/design-system/feedback';
import { ApiError } from '@/lib/api';
import { cx } from '@/lib/cx';
import { useLoginPrompt } from '@/lib/login-prompt';
import { useMe } from '@/lib/session';
import type { Post } from '@/lib/types';
import { useSendReply } from '@/features/posts/api';
import { useComposer } from '@/features/posts/composer-context';

const MAX = 500;

/**
 * Champ de réponse (POST-03), en bas du panneau des commentaires et sous le post sur sa page.
 * Entrée publie, Maj+Entrée va à la ligne. Le bouton médias ouvre la fenêtre complète avec le texte.
 * Un visiteur voit un bouton « Connectez-vous » ; on ne répond pas à un post supprimé (§4.4.1).
 */
export function ReplyBox({
  post,
  replyTo,
  onCancelReplyTo,
  onSent,
  placeholder = 'Ajouter un commentaire…',
  inputRef,
  className,
}: {
  /** Le post dont on affiche les réponses. */
  post: Post;
  /** Un commentaire précis auquel répondre (« Répondre » sous un commentaire). */
  replyTo?: Post | null;
  onCancelReplyTo?: () => void;
  onSent?: (parent: Post) => void;
  placeholder?: string;
  /** Pour donner le focus au champ (« Répondre » sous un commentaire, bulle du post). */
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  className?: string;
}) {
  const { data: me } = useMe();
  const loginPrompt = useLoginPrompt();
  const composer = useComposer();
  const toast = useToast();
  const send = useSendReply(me?.username ?? '');
  const [text, setText] = useState('');
  const local = useRef<HTMLTextAreaElement>(null);
  const area = inputRef ?? local;
  const target = replyTo ?? post;

  // Le champ grandit avec le texte, 120 px au plus.
  useEffect(() => {
    const a = area.current;
    if (!a) return;
    a.style.height = 'auto';
    a.style.height = `${Math.min(a.scrollHeight, 120)}px`;
  }, [text, area]);

  if (!me)
    return (
      <div className={className}>
        <Button
          variant="outline"
          block
          icon={<LogIn aria-hidden size={18} strokeWidth={1.8} />}
          onClick={() =>
            loginPrompt(
              'reply',
              post.author ? post.author.display_name || `@${post.author.username}` : 'ce compte',
            )
          }
        >
          Connectez-vous pour répondre
        </Button>
      </div>
    );

  if (post.deleted)
    return (
      <p className={cx('text-caption text-text-3', className)}>
        Ce post a été supprimé : on ne peut plus y répondre.
      </p>
    );

  const length = text.length;
  const canSend = !!text.trim() && length <= MAX && !send.isPending && !target.deleted;

  const submit = () => {
    if (!canSend) return;
    send.mutate(
      { parent_id: target.id, content: text.trim() },
      {
        onSuccess: () => {
          setText('');
          toast('Réponse publiée');
          onSent?.(target);
        },
        onError: (e) =>
          toast(e instanceof ApiError ? (e.field('content') ?? e.message) : 'Envoi impossible', {
            type: 'error',
          }),
      },
    );
  };

  return (
    <form
      noValidate
      aria-label={
        replyTo?.author ? `Répondre à @${replyTo.author.username}` : 'Ajouter un commentaire'
      }
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className={cx('flex flex-col gap-2', className)}
    >
      {replyTo && (
        <div className="flex items-center gap-1.5 text-caption text-text-3">
          En réponse à
          <b className="text-text-2">
            {replyTo.author ? `@${replyTo.author.username}` : 'un commentaire supprimé'}
          </b>
          <IconButton
            label="Annuler la réponse"
            size="sm"
            className="ml-auto size-6"
            onClick={onCancelReplyTo}
          >
            <X aria-hidden size={14} />
          </IconButton>
        </div>
      )}
      <div className="flex items-end gap-2">
        <Avatar
          name={me.display_name || me.username}
          src={me.avatar}
          size="sm"
          online
          className="mb-[3px]"
        />
        <div className="flex min-h-10 min-w-0 flex-1 items-end rounded-[20px] border border-card-line bg-well pr-1 pl-4 focus-within:border-text">
          <label htmlFor={`reply-${post.id}`} className="sr-only">
            {placeholder}
          </label>
          <textarea
            id={`reply-${post.id}`}
            ref={area}
            rows={1}
            value={text}
            placeholder={placeholder}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            className="min-w-0 flex-1 resize-none self-center bg-transparent py-2 text-comment outline-none placeholder:text-text-3"
          />
          <IconButton
            label="Ajouter un média"
            title="Répondre avec des images, un GIF ou une vidéo"
            size="sm"
            className="mb-1 size-8"
            onClick={() => {
              composer.open({ mode: 'reply', parent: target, content: text, pickFiles: true });
              setText('');
            }}
          >
            <ImagePlus aria-hidden size={18} strokeWidth={1.8} />
          </IconButton>
        </div>
        <button
          type="submit"
          aria-label="Publier le commentaire"
          title="Publier (Entrée)"
          disabled={!canSend}
          aria-busy={send.isPending || undefined}
          className="mb-0.5 grid size-9 shrink-0 place-items-center rounded-full bg-accent text-accent-ink transition-opacity duration-150 disabled:cursor-default disabled:opacity-35"
        >
          <ArrowUp aria-hidden size={18} strokeWidth={2.2} />
        </button>
      </div>
      {length >= 450 && (
        <p
          className={cx(
            'text-right text-caption tabular-nums',
            length > MAX ? 'font-bold text-danger' : 'text-warning',
          )}
        >
          {length} / {MAX}
        </p>
      )}
    </form>
  );
}
