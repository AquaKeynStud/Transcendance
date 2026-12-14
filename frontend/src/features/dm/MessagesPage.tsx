import {
  ArrowLeft,
  ArrowUp,
  Inbox as InboxIcon,
  Mail,
  MessageSquareOff,
  RefreshCw,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { Avatar, Badge, Tag } from '@/design-system/Avatar';
import { Button } from '@/design-system/Button';
import { useConfirm, useToast } from '@/design-system/feedback';
import { EmptyState } from '@/design-system/misc';
import { Skeleton, Spinner } from '@/design-system/Spinner';
import { Tabs } from '@/design-system/Tabs';
import { ApiError } from '@/lib/api';
import { cx } from '@/lib/cx';
import { dateTime, timeAgo } from '@/lib/format';
import { useMe } from '@/lib/session';
import type { Conversation, Message } from '@/lib/types';
import { profileUrl } from '@/lib/urls';
import { useSentinel } from '@/lib/useSentinel';
import {
  useAnswerRequest,
  useConversation,
  useConversations,
  useDmUnread,
  useMarkRead,
  useMessages,
  useSendMessage,
  type Box,
} from '@/features/dm/api';

const MAX = 1000;
/** Deux messages du même expéditeur à moins de 5 min sont groupés. */
const GROUP_MS = 5 * 60_000;

const nameOf = (c: Conversation) => c.other.display_name || `@${c.other.username}`;
const urlOf = (c: Conversation, box: Box) =>
  `/messages/${c.id}${box === 'requests' ? '?box=requests' : ''}`;

function dayLabel(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return 'Aujourd’hui';
  if (d.toDateString() === yesterday.toDateString()) return 'Hier';
  return d.toLocaleDateString('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}),
  });
}
const hour = (iso: string) =>
  new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

/* ------------------------------------------------------------ Boîte de réception */

function ConversationRow({
  c,
  box,
  active,
  me,
}: {
  c: Conversation;
  box: Box;
  active: boolean;
  me: string;
}) {
  const last = c.last_message;
  const unread = c.unread_count > 0;
  return (
    <Link
      to={urlOf(c, box)}
      aria-current={active ? 'page' : undefined}
      className={cx(
        'flex gap-3 px-4 py-3 transition-colors duration-150 hover:bg-hover',
        active && 'bg-hover',
      )}
    >
      <Avatar name={c.other.display_name} src={c.other.avatar} online={!!c.other.is_online} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-1">
          <b className="truncate">{nameOf(c)}</b>
          <span className="truncate text-sm text-text-3">@{c.other.username}</span>
          {last && (
            <time
              dateTime={last.created_at}
              title={dateTime(last.created_at)}
              className="ml-auto shrink-0 pl-2 text-caption text-text-3"
            >
              {timeAgo(last.created_at)}
            </time>
          )}
        </div>
        <div className="mt-0.5 flex items-center gap-2">
          <p
            className={cx(
              'min-w-0 flex-1 truncate text-sm',
              unread ? 'font-semibold text-text' : 'text-text-3',
            )}
          >
            {last ? `${last.sender === me ? 'Vous : ' : ''}${last.content}` : 'Aucun message'}
          </p>
          {c.requested_by_me && <Tag>Demande envoyée</Tag>}
          {unread && (
            <Badge>
              {c.unread_count}
              <span className="sr-only"> non lus</span>
            </Badge>
          )}
        </div>
      </div>
    </Link>
  );
}

function Inbox({ activeId, className }: { activeId: number | null; className?: string }) {
  const { data: me } = useMe();
  const [params, setParams] = useSearchParams();
  const box: Box = params.get('box') === 'requests' ? 'requests' : 'inbox';
  const { data: unread } = useDmUnread();
  const q = useConversations(box);
  const list = useRef<HTMLDivElement>(null);
  const sentinel = useSentinel(
    () => {
      if (q.hasNextPage && !q.isFetchingNextPage) void q.fetchNextPage();
    },
    !!q.hasNextPage,
    list,
  );
  const items = q.data?.pages.flatMap((p) => p.results) ?? [];

  return (
    <section
      aria-label="Conversations"
      className={cx('flex min-h-0 flex-col md:border-r md:border-line', className)}
    >
      <header className="flex min-h-14 items-center px-5 max-sm:px-4">
        <h1 className="text-title">Messages</h1>
      </header>
      <Tabs
        label="Boîtes de réception"
        idPrefix="dm"
        value={box}
        onChange={(b) => setParams(b === 'requests' ? { box: 'requests' } : {}, { replace: true })}
        items={[
          { id: 'inbox', label: 'Messages' },
          { id: 'requests', label: 'Demandes', count: unread?.requests || undefined },
        ]}
      />
      <div
        ref={list}
        id="dm-panel"
        role="tabpanel"
        aria-labelledby={`dm-tab-${box}`}
        aria-busy={q.isPending || q.isFetchingNextPage}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        {q.isPending ? (
          Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="flex gap-3 px-4 py-3" aria-hidden>
              <Skeleton className="size-10 shrink-0 rounded-full" />
              <div className="flex flex-1 flex-col gap-2 pt-1">
                <Skeleton className="h-3 w-2/5" />
                <Skeleton className="h-3 w-4/5" />
              </div>
            </div>
          ))
        ) : q.isError ? (
          <EmptyState
            icon={RefreshCw}
            title="Impossible de charger les messages"
            action={
              <Button variant="outline" onClick={() => void q.refetch()}>
                Réessayer
              </Button>
            }
          />
        ) : items.length === 0 ? (
          box === 'inbox' ? (
            <EmptyState icon={Mail} title="Aucune conversation">
              Pour écrire à quelqu’un, ouvrez son profil et touchez l’enveloppe.
            </EmptyState>
          ) : (
            <EmptyState icon={InboxIcon} title="Aucune demande">
              Les messages des comptes qui n’ont aucun lien d’abonnement avec vous arrivent ici.
            </EmptyState>
          )
        ) : (
          <>
            {items.map((c) => (
              <ConversationRow
                key={c.id}
                c={c}
                box={box}
                active={c.id === activeId}
                me={me?.username ?? ''}
              />
            ))}
            {q.hasNextPage && <div ref={sentinel} className="h-px" />}
            {q.isFetchingNextPage && (
              <div className="flex justify-center py-3">
                <Spinner size="sm" />
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------ Conversation */

function Bubble({
  m,
  mine,
  first,
  last,
  pending,
}: {
  m: Pick<Message, 'content' | 'created_at' | 'read_at'>;
  mine: boolean;
  first: boolean;
  last: boolean;
  pending?: boolean;
}) {
  return (
    <div
      className={cx('flex flex-col', mine ? 'items-end' : 'items-start', first ? 'mt-3' : 'mt-0.5')}
    >
      <p
        title={dateTime(m.created_at)}
        className={cx(
          'max-w-[min(75%,480px)] rounded-[18px] px-3.5 py-2 text-post [overflow-wrap:anywhere] whitespace-pre-line',
          mine ? 'bg-accent text-accent-ink' : 'border border-card-line bg-card',
          last && (mine ? 'rounded-br-[6px]' : 'rounded-bl-[6px]'),
          pending && 'opacity-60',
        )}
      >
        {m.content}
      </p>
      {last && (
        <span className="mt-1 px-1 text-overline text-text-3">
          {pending ? 'Envoi…' : hour(m.created_at)}
          {mine && !pending && m.read_at && ' · Vu'}
        </span>
      )}
    </div>
  );
}

function MessageBox({ c, send }: { c: Conversation; send: ReturnType<typeof useSendMessage> }) {
  const toast = useToast();
  const [text, setText] = useState('');
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const a = area.current;
    if (!a) return;
    a.style.height = 'auto';
    a.style.height = `${Math.min(a.scrollHeight, 160)}px`;
  }, [text]);
  useEffect(() => area.current?.focus({ preventScroll: true }), []);

  const ok = !!text.trim() && text.length <= MAX && !send.isPending;
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!ok) return;
    const content = text.trim();
    setText('');
    send.mutate(content, {
      onError: (err) => {
        // Le texte revient dans le champ pour réessayer.
        setText(content);
        toast(
          err instanceof ApiError ? (err.field('content') ?? err.message) : 'Envoi impossible',
          {
            type: 'error',
          },
        );
      },
    });
  };

  return (
    <form
      onSubmit={submit}
      noValidate
      aria-label={`Écrire à ${nameOf(c)}`}
      className="flex flex-col gap-1.5 border-t border-line px-4 py-3"
    >
      <div className="flex items-end gap-2">
        <label htmlFor="dm-text" className="sr-only">
          Message
        </label>
        <textarea
          id="dm-text"
          ref={area}
          rows={1}
          value={text}
          placeholder="Écrire un message…"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          className="min-h-10 min-w-0 flex-1 resize-none rounded-[20px] border border-card-line bg-well px-4 py-2 leading-normal outline-none placeholder:text-text-3 focus:border-text"
        />
        <button
          type="submit"
          aria-label="Envoyer"
          title="Envoyer (Entrée)"
          disabled={!ok}
          className="mb-0.5 grid size-9 shrink-0 place-items-center rounded-full bg-accent text-accent-ink transition-opacity duration-150 disabled:cursor-default disabled:opacity-35"
        >
          <ArrowUp aria-hidden size={18} strokeWidth={2.2} />
        </button>
      </div>
      {text.length >= 900 && (
        <p
          className={cx(
            'text-right text-caption tabular-nums',
            text.length > MAX ? 'font-bold text-danger' : 'text-warning',
          )}
        >
          {text.length} / {MAX}
        </p>
      )}
    </form>
  );
}

function RequestBanner({ c }: { c: Conversation }) {
  const answer = useAnswerRequest(c.id);
  const confirm = useConfirm();
  const toast = useToast();
  const navigate = useNavigate();
  const name = nameOf(c);
  const refuse = async () => {
    const ok = await confirm({
      title: 'Refuser cette demande ?',
      text: `La conversation sera supprimée, sans notification à ${name}.`,
      ok: 'Refuser',
      danger: true,
    });
    if (!ok) return;
    answer.mutate(false, {
      onSuccess: () => {
        toast('Demande refusée');
        navigate('/messages?box=requests', { replace: true });
      },
    });
  };
  return (
    <div className="flex flex-col gap-3 border-t border-line px-4 py-4">
      <p className="text-sm leading-normal text-text-2">
        <b className="text-text">{name}</b> veut vous écrire. Vous n’êtes pas abonnés l’un à l’autre
        : acceptez pour lui répondre. Si vous refusez, la conversation est supprimée, sans
        notification à {name}.
      </p>
      <div className="flex gap-2">
        <Button
          loading={answer.isPending && answer.variables}
          disabled={answer.isPending}
          onClick={() =>
            answer.mutate(true, {
              onSuccess: () => {
                toast('Demande acceptée');
                navigate(`/messages/${c.id}`, { replace: true });
              },
            })
          }
        >
          Accepter
        </Button>
        <Button variant="outline" disabled={answer.isPending} onClick={() => void refuse()}>
          Refuser
        </Button>
      </div>
    </div>
  );
}

function ConversationView({ id }: { id: number }) {
  const { data: me } = useMe();
  const conv = useConversation(id);
  const messages = useMessages(id);
  const read = useMarkRead(id);
  const send = useSendMessage(id);
  // Le message en cours d'envoi s'affiche tout de suite, en transparence.
  const pending = send.isPending ? send.variables : undefined;
  const list = useRef<HTMLDivElement>(null);
  const fromBottom = useRef<number | null>(null);
  const atBottom = useRef(true);
  const c = conv.data;

  // DM-04 : en remontant, la page précédente se charge ; la position reste la même.
  const sentinel = useSentinel(
    () => {
      if (!messages.hasNextPage || messages.isFetchingNextPage || !list.current) return;
      fromBottom.current = list.current.scrollHeight - list.current.scrollTop;
      void messages.fetchNextPage();
    },
    !!messages.hasNextPage,
    list,
  );

  const all = (messages.data?.pages.flatMap((p) => p.results) ?? []).slice().reverse();
  const newest = all.at(-1)?.id;

  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    if (fromBottom.current !== null) {
      el.scrollTop = el.scrollHeight - fromBottom.current;
      fromBottom.current = null;
    }
  }, [messages.data?.pages.length]);

  // À l'ouverture et à chaque nouveau message : en bas, si on y était déjà ou si c'est le mien.
  const mineLast = all.at(-1)?.sender === me?.username;
  useLayoutEffect(() => {
    const el = list.current;
    if (el && (atBottom.current || mineLast || pending)) el.scrollTop = el.scrollHeight;
  }, [newest, mineLast, pending]);

  // Lu dès qu'on le voit (DM-02) : à l'ouverture et quand un message arrive.
  const unread = c?.unread_count ?? 0;
  const canRead = !!c && !(c.status === 'pending' && !c.requested_by_me);
  const { mutate: markRead } = read;
  useEffect(() => {
    if (unread > 0 && canRead) markRead();
  }, [unread, canRead, markRead]);

  if (conv.isError)
    return (
      <EmptyState
        icon={MessageSquareOff}
        title="Conversation introuvable"
        className="self-center"
        action={
          <Link to="/messages" className="font-semibold text-link hover:underline">
            Retour aux messages
          </Link>
        }
      >
        {conv.error instanceof ApiError && conv.error.status === 404
          ? 'Elle a peut-être été refusée ou supprimée.'
          : 'Réessayez dans un instant.'}
      </EmptyState>
    );

  const incomingRequest = !!c && c.status === 'pending' && !c.requested_by_me;
  const outgoingRequest = !!c && c.status === 'pending' && c.requested_by_me;

  return (
    <section
      aria-label={c ? `Conversation avec ${nameOf(c)}` : 'Conversation'}
      className="flex min-h-0 flex-col"
    >
      <header className="flex min-h-14 items-center gap-3 px-4 py-1">
        <Link
          to="/messages"
          aria-label="Retour aux messages"
          title="Retour aux messages"
          className="grid size-9 shrink-0 place-items-center rounded-full transition-colors hover:bg-hover md:hidden"
        >
          <ArrowLeft aria-hidden size={22} strokeWidth={1.8} />
        </Link>
        {c ? (
          <Link
            to={profileUrl(c.other.username)}
            className="-ml-1 flex min-w-0 items-center gap-3 rounded-full py-1 pr-3 pl-1 hover:bg-hover"
          >
            <Avatar
              name={c.other.display_name}
              src={c.other.avatar}
              size="sm"
              online={!!c.other.is_online}
            />
            <span className="min-w-0 leading-tight">
              <b className="block truncate">{nameOf(c)}</b>
              <span className="text-caption text-text-3">
                {c.other.is_online ? 'En ligne' : `@${c.other.username}`}
              </span>
            </span>
          </Link>
        ) : (
          <Skeleton className="h-8 w-40" />
        )}
      </header>

      <div
        ref={list}
        onScroll={(e) => {
          const el = e.currentTarget;
          atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        aria-busy={messages.isPending || messages.isFetchingNextPage}
        className="min-h-0 flex-1 overflow-y-auto border-t border-line px-4 pb-3"
      >
        {messages.hasNextPage && <div ref={sentinel} className="h-px" />}
        {messages.isFetchingNextPage && (
          <div className="flex justify-center py-3">
            <Spinner size="sm" label="Chargement des messages plus anciens" />
          </div>
        )}
        {messages.isPending ? (
          <div className="flex h-full items-center justify-center">
            <Spinner label="Chargement de la conversation" />
          </div>
        ) : all.length === 0 && !pending ? (
          <p className="mx-auto mt-10 max-w-[320px] text-center text-sm leading-normal text-text-3">
            {outgoingRequest
              ? `${c ? nameOf(c) : 'Ce compte'} a un compte privé et vous n’êtes pas abonnés l’un à l’autre : votre message arrivera dans ses demandes.`
              : `Écrivez votre premier message${c ? ` à ${nameOf(c)}` : ''}.`}
          </p>
        ) : (
          <ol aria-label="Messages" className="flex flex-col">
            {all.map((m, i) => {
              const prev = all[i - 1];
              const next = all[i + 1];
              const t = new Date(m.created_at).getTime();
              const newDay =
                !prev ||
                new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString();
              const first =
                newDay ||
                prev!.sender !== m.sender ||
                t - new Date(prev!.created_at).getTime() > GROUP_MS;
              const last =
                !next ||
                next.sender !== m.sender ||
                new Date(next.created_at).getTime() - t > GROUP_MS ||
                new Date(next.created_at).toDateString() !== new Date(m.created_at).toDateString();
              return (
                <li key={m.id}>
                  {newDay && (
                    <p className="mt-5 mb-1 text-center text-overline font-semibold text-text-3 first-letter:uppercase">
                      {dayLabel(m.created_at)}
                    </p>
                  )}
                  <Bubble m={m} mine={m.sender === me?.username} first={first} last={last} />
                </li>
              );
            })}
            {pending && (
              <li>
                <Bubble
                  m={{ content: pending, created_at: new Date().toISOString(), read_at: null }}
                  mine
                  first={all.at(-1)?.sender !== me?.username}
                  last
                  pending
                />
              </li>
            )}
          </ol>
        )}
      </div>

      {c &&
        (incomingRequest ? (
          <RequestBanner c={c} />
        ) : !c.can_write ? (
          <p className="border-t border-line px-4 py-4 text-sm text-text-3">
            Vous ne pouvez pas écrire à ce compte.
          </p>
        ) : (
          <>
            {outgoingRequest && all.length > 0 && (
              <p className="border-t border-line px-4 pt-3 text-caption text-text-3">
                Demande envoyée : {nameOf(c)} verra vos messages s’il l’accepte.
              </p>
            )}
            <MessageBox c={c} send={send} />
          </>
        ))}
    </section>
  );
}

/**
 * Messages (DM-01 à 05) : boîte de réception et demandes à gauche, conversation à droite.
 * Sous 1021 px, une seule colonne : la liste, ou la conversation ouverte.
 */
export function MessagesPage() {
  const param = useParams().conversationId;
  const id = param ? Number(param) : null;
  return (
    <div className="grid h-[calc(100dvh-56px)] grid-rows-1 sm:h-dvh md:grid-cols-[340px_minmax(0,1fr)]">
      <Inbox activeId={id} className={cx(id !== null && 'max-md:hidden')} />
      {id !== null ? (
        <ConversationView key={id} id={id} />
      ) : (
        <EmptyState icon={Mail} title="Vos messages" className="self-center max-md:hidden">
          Choisissez une conversation, ou ouvrez un profil et touchez l’enveloppe pour écrire à
          quelqu’un.
        </EmptyState>
      )}
    </div>
  );
}
