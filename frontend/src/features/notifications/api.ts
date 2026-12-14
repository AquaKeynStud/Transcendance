import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { CursorPage, UserSummary } from '@/lib/types';
import { postUrl, profileUrl } from '@/lib/urls';

// Contrat : back/feat/notifications (NotificationSerializer) et docs/ws-events.md §6.
// Les clés suivent celles de front/feat/websockets, qui met à jour la cloche en direct.

export type NotifType =
  | 'follow'
  | 'follow_request'
  | 'follow_accepted'
  | 'mention'
  | 'reply'
  | 'like'
  | 'repost'
  | 'message_request'
  | 'post_removed'
  | 'role_changed';

/** Une notification : même format dans GET /notifications et dans l'événement `notif.new`. */
export type AppNotification = {
  id: number;
  type: NotifType;
  actor: Pick<UserSummary, 'id' | 'username' | 'display_name' | 'avatar'> | null;
  post: { id: number; title: string | null; is_reply: boolean } | null;
  created_at: string;
  is_read: boolean;
  /** role_changed seulement. */
  role?: 'user' | 'admin';
};

export const notificationsKey = ['notifications'] as const;
export const notificationListKey = ['notifications', 'list'] as const;

type Pages = InfiniteData<CursorPage<AppNotification>, string | null>;

/** NOTIF-02 : les notifications, de la plus récente à la plus ancienne. */
export const useNotifications = () =>
  useInfiniteQuery({
    queryKey: notificationListKey,
    queryFn: ({ pageParam }) => api<CursorPage<AppNotification>>(pageParam ?? '/notifications'),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
  });

/** Marque comme lue une notification (id) ou toutes (null), tout de suite à l'écran. */
export function useMarkRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number | null) =>
      api<void>(id === null ? '/notifications/read-all' : `/notifications/${id}/read`, {
        method: 'POST',
      }),
    onMutate: (id) => {
      const before = qc.getQueryData<Pages>(notificationListKey);
      qc.setQueryData<Pages>(
        notificationListKey,
        (data) =>
          data && {
            ...data,
            pages: data.pages.map((p) => ({
              ...p,
              results: p.results.map((n) =>
                id === null || n.id === id ? { ...n, is_read: true } : n,
              ),
            })),
          },
      );
      return { before };
    },
    onError: (_, __, ctx) => qc.setQueryData(notificationListKey, ctx?.before),
    // Le compteur de la cloche (['notifications', 'unread-count']) suit.
    onSettled: () => void qc.invalidateQueries({ queryKey: notificationsKey }),
  });
}

const who = (n: AppNotification) => n.actor?.display_name || `@${n.actor?.username ?? '…'}`;

/** Phrase d'une notification ; le nom de l'auteur est affiché à part, en gras. */
export function notificationText(n: AppNotification): string {
  const reply = n.post?.is_reply;
  switch (n.type) {
    case 'follow':
      return 's’est abonné à vous';
    case 'follow_request':
      return 'demande à s’abonner à vous';
    case 'follow_accepted':
      return 'a accepté votre demande d’abonnement';
    case 'mention':
      return reply ? 'vous a mentionné dans une réponse' : 'vous a mentionné dans un post';
    case 'reply':
      return 'a répondu à votre post';
    case 'like':
      return reply ? 'a aimé votre réponse' : 'a aimé votre post';
    case 'repost':
      return 'a republié votre post';
    case 'message_request':
      return 'veut vous envoyer un message';
    case 'post_removed':
      return reply
        ? 'Une de vos réponses a été supprimée par la modération'
        : 'Un de vos posts a été supprimé par la modération';
    case 'role_changed':
      return n.role === 'admin'
        ? 'Vous êtes maintenant administrateur'
        : 'Vous n’êtes plus administrateur';
  }
}

/** Texte complet, pour un toast ou un lecteur d'écran. */
export const notificationSentence = (n: AppNotification) =>
  n.actor ? `${who(n)} ${notificationText(n)}` : notificationText(n);

/** NOTIF-02 : où mène le clic sur une notification. */
export function notificationTarget(n: AppNotification): string | null {
  switch (n.type) {
    case 'follow':
    case 'follow_accepted':
      return n.actor && profileUrl(n.actor.username);
    case 'follow_request':
      return '/requests';
    case 'message_request':
      return '/messages?box=requests';
    case 'role_changed':
      return n.role === 'admin' ? '/admin' : null;
    default:
      return n.post && postUrl(n.post.id);
  }
}
