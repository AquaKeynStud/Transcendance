/**
 * Notifications côté API REST (NOTIF-01, NOTIF-02). Le WebSocket ne fait que
 * mettre à jour ou invalider ces requêtes (voir RealtimeProvider).
 */

import { useQuery } from '@tanstack/react-query';
import type { Notification } from '@/features/realtime/events';
import { api } from '@/lib/api';
import { useMe } from '@/lib/session';

/** Toutes les requêtes de notifications commencent par cette clé. */
export const notificationsKey = ['notifications'] as const;
export const unreadCountKey = ['notifications', 'unread-count'] as const;
/** Clé de la future liste (page /notifications). */
export const notificationListKey = ['notifications', 'list'] as const;

/** Texte court d'une notification, pour le toast. */
export function notificationText(n: Notification) {
  const who = n.actor?.display_name ?? 'Quelqu’un';
  switch (n.type) {
    case 'follow':
      return `${who} s’est abonné à vous`;
    case 'follow_request':
      return `${who} demande à s’abonner à vous`;
    case 'follow_accepted':
      return `${who} a accepté votre demande d’abonnement`;
    case 'mention':
      return `${who} vous a mentionné`;
    case 'reply':
      return `${who} a répondu à votre post`;
    case 'like':
      return `${who} a aimé votre post`;
    case 'repost':
      return `${who} a republié votre post`;
    case 'post_removed':
      return 'Un de vos posts a été retiré par la modération';
    case 'role_changed':
      return n.role === 'admin'
        ? 'Vous êtes maintenant administrateur'
        : 'Vous n’êtes plus administrateur';
    case 'message_request':
      return `${who} veut vous envoyer un message`;
  }
}

/** Nombre de notifications non lues, pour le badge de la cloche. 0 pour un visiteur. */
export function useUnreadCount() {
  const { data: me } = useMe();
  const query = useQuery({
    queryKey: unreadCountKey,
    queryFn: () => api<{ unread_count: number }>('/notifications/unread-count'),
    select: (body) => body.unread_count,
    enabled: !!me, // pas d'appel pour un visiteur
    staleTime: Infinity, // le WebSocket tient la valeur à jour, inutile de la redemander
  });
  return me ? (query.data ?? 0) : 0;
}
