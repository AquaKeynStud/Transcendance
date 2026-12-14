import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useMe } from '@/lib/session';
import type { Conversation, CursorPage, DmUnread, Message } from '@/lib/types';

export type Box = 'inbox' | 'requests';
type Pages<T> = InfiniteData<CursorPage<T>, string | null>;

const isRequest = (c: Conversation) => c.status === 'pending' && !c.requested_by_me;
export const boxOf = (c: Conversation): Box => (isRequest(c) ? 'requests' : 'inbox');

/** Pastille de la nav (DM-02) : conversations non lues et demandes reçues. */
export function useDmUnread() {
  const { data: me } = useMe();
  return useQuery({
    queryKey: ['dm-unread'],
    queryFn: () => api<DmUnread>('/conversations/unread'),
    enabled: !!me,
  });
}

/** Boîte de réception ou demandes reçues, triées par dernier message (DM-02, DM-03). */
export const useConversations = (box: Box) =>
  useInfiniteQuery({
    queryKey: ['conversations', box],
    queryFn: ({ pageParam }) =>
      api<CursorPage<Conversation>>(pageParam ?? `/conversations?box=${box}`),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
  });

export const useConversation = (id: number) =>
  useQuery({
    queryKey: ['conversation', id],
    queryFn: () => api<Conversation>(`/conversations/${id}`),
  });

/** Historique (DM-04) : la première page est la plus récente, les suivantes remontent le temps. */
export const useMessages = (id: number) =>
  useInfiniteQuery({
    queryKey: ['messages', id],
    queryFn: ({ pageParam }) =>
      api<CursorPage<Message>>(pageParam ?? `/conversations/${id}/messages`),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
  });

/** Ajoute un message en tête de l'historique, s'il n'y est pas déjà (utilisable par le temps réel). */
export function addMessage(qc: QueryClient, m: Message) {
  qc.setQueryData<Pages<Message>>(['messages', m.conversation_id], (data) => {
    if (!data || data.pages.some((p) => p.results.some((x) => x.id === m.id))) return data;
    const [first, ...rest] = data.pages;
    return { ...data, pages: [{ ...first!, results: [m, ...first!.results] }, ...rest] };
  });
}

/** Met une conversation à jour partout, et la remonte en tête de sa boîte. */
export function upsertConversation(qc: QueryClient, c: Conversation) {
  qc.setQueryData(['conversation', c.id], c);
  for (const box of ['inbox', 'requests'] as const)
    qc.setQueryData<Pages<Conversation>>(['conversations', box], (data) => {
      if (!data) return data;
      const pages = data.pages.map((p) => ({
        ...p,
        results: p.results.filter((x) => x.id !== c.id),
      }));
      if (boxOf(c) === box && pages[0])
        pages[0] = { ...pages[0], results: [c, ...pages[0].results] };
      return { ...data, pages };
    });
}

function patchConversation(qc: QueryClient, id: number, fn: (c: Conversation) => Conversation) {
  const c = qc.getQueryData<Conversation>(['conversation', id]);
  qc.setQueryData<Conversation>(['conversation', id], (x) => x && fn(x));
  for (const box of ['inbox', 'requests'] as const)
    qc.setQueryData<Pages<Conversation>>(['conversations', box], (data) =>
      data
        ? {
            ...data,
            pages: data.pages.map((p) => ({
              ...p,
              results: p.results.map((x) => (x.id === id ? fn(x) : x)),
            })),
          }
        : data,
    );
  return c;
}

/** Envoyer un message (DM-01) : il s'affiche dès la réponse de l'API. */
export function useSendMessage(id: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (content: string) =>
      api<Message>(`/conversations/${id}/messages`, { method: 'POST', body: { content } }),
    onSuccess: (m) => {
      addMessage(qc, m);
      const c = qc.getQueryData<Conversation>(['conversation', id]);
      if (c) upsertConversation(qc, { ...c, last_message: m, updated_at: m.created_at });
    },
  });
}

/** Marque la conversation comme lue : la pastille de la nav baisse. */
export function useMarkRead(id: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<void>(`/conversations/${id}/read`, { method: 'POST' }),
    onMutate: () => patchConversation(qc, id, (c) => ({ ...c, unread_count: 0 })),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['dm-unread'] }),
  });
}

/** Accepter ou refuser une demande de message (DM-03). */
export function useAnswerRequest(id: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (accept: boolean) =>
      accept
        ? api<Conversation>(`/conversations/${id}/accept`, { method: 'POST' })
        : api<void>(`/conversations/${id}`, { method: 'DELETE' }).then(() => null),
    onSuccess: (c) => {
      if (c) upsertConversation(qc, c);
      else {
        qc.removeQueries({ queryKey: ['conversation', id] });
        qc.removeQueries({ queryKey: ['messages', id] });
        void qc.invalidateQueries({ queryKey: ['conversations', 'requests'] });
      }
      void qc.invalidateQueries({ queryKey: ['dm-unread'] });
    },
  });
}

/** Écrire à un compte : ouvre la conversation existante, ou en crée une (§4.8). */
export function useStartConversation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (username: string) =>
      api<Conversation>('/conversations', { method: 'POST', body: { username } }),
    onSuccess: (c) => qc.setQueryData(['conversation', c.id], c),
  });
}
