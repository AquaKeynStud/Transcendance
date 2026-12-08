/**
 * Types des messages WebSocket (contrat : docs/ws-events.md).
 */

import type { UserSummary } from '@/lib/types';

/** Codes de fermeture du serveur (ws-events.md §2.1) : pas de reconnexion. */
export const CloseCode = {
  UNAUTHENTICATED: 4001,
  BANNED: 4003,
} as const;

export type NotifType =
  | 'follow'
  | 'follow_request'
  | 'follow_accepted'
  | 'mention'
  | 'reply'
  | 'like'
  | 'repost'
  | 'post_removed'
  | 'role_changed'
  | 'message_request';

/** Une notification : même format dans `notif.new` et dans GET /notifications. */
export type Notification = {
  id: number;
  type: NotifType;
  actor: Pick<UserSummary, 'id' | 'username' | 'display_name' | 'avatar'> | null;
  post: { id: number; title: string | null; is_reply: boolean } | null;
  created_at: string;
  is_read: boolean;
  role?: 'user' | 'admin';
};

/**
 * Tous les messages que le serveur peut envoyer. Le champ `type` permet à TypeScript
 * de savoir quel `data` va avec (« union discriminée ») : dans un `case 'notif.new'`,
 * `event.data` est forcément une `Notification`.
 */
export type ServerEvent =
  | { type: 'error'; data: { code: string; message: string } }
  | { type: 'session.revoked'; data: { reason: 'logged_out' | 'banned' | 'account_deleted' } }
  | { type: 'connection.established'; data: { status: 'ok' } }
  | { type: 'pong'; data: Record<string, never> }
  | { type: 'presence.snapshot'; data: { online_user_ids: number[] } }
  | { type: 'presence.update'; data: { user_id: number; is_online: boolean } }
  | { type: 'notif.new'; data: Notification }
  | { type: 'notif.read'; data: { id: number | null; unread_count: number } }
  | {
      type: 'feed.new_posts';
      data: { post_id: number; author_id: number; reposted_by_id: number | null };
    };
