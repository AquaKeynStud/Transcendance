import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useToast } from '@/design-system/feedback';
import { RealtimeContext, type RealtimeState } from '@/features/realtime/context';
import { CloseCode, type ServerEvent } from '@/features/realtime/events';
import {
  notificationListKey,
  notificationsKey,
  notificationText,
  unreadCountKey,
} from '@/features/realtime/notifications';
import { connectRealtime, type Status } from '@/features/realtime/socket';
import { meKey, useMe } from '@/lib/session';

type UnreadCount = { unread_count: number };

/**
 * Ouvre le WebSocket quand un user est connecté, le ferme à la déconnexion,
 * et traduit chaque événement du serveur en mise à jour de l'interface.
 * Les visiteurs n'ont pas de WebSocket (ws-events.md §1).
 */
export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { data: me } = useMe();
  const meId = me?.id;
  const qc = useQueryClient();
  const toast = useToast();

  const [status, setStatus] = useState<Status>('closed');
  const [online, setOnline] = useState<Set<number> | null>(null);
  const [newPosts, setNewPosts] = useState<Set<number>>(new Set());

  useEffect(() => {
    if (!meId) return; // visiteur : pas de connexion

    let firstConnection = true;
    // Motif reçu dans `session.revoked`, juste avant la fermeture 4001 / 4003.
    let revokedReason: string | null = null;

    function handle(event: ServerEvent) {
      switch (event.type) {
        case 'connection.established':
          if (!firstConnection) void qc.invalidateQueries({ queryKey: notificationsKey });
          firstConnection = false;
          break;

        case 'presence.snapshot':
          setOnline(new Set(event.data.online_user_ids));
          break;

        case 'presence.update': {
          const { user_id, is_online } = event.data;
          // On crée un nouveau Set : React ne voit un changement que si l'objet change.
          setOnline((prev) => {
            const next = new Set(prev);
            if (is_online) next.add(user_id);
            else next.delete(user_id);
            return next;
          });
          break;
        }

        case 'notif.new':
          qc.setQueryData<UnreadCount>(unreadCountKey, (old) =>
            old ? { unread_count: old.unread_count + 1 } : old,
          );
          void qc.invalidateQueries({ queryKey: notificationListKey });
          toast(notificationText(event.data), { type: 'info' });
          break;

        case 'notif.read':
          qc.setQueryData<UnreadCount>(unreadCountKey, {
            unread_count: event.data.unread_count,
          });
          void qc.invalidateQueries({ queryKey: notificationListKey });
          break;

        case 'feed.new_posts': {
          const { post_id } = event.data;
          setNewPosts((prev) => new Set(prev).add(post_id));
          break;
        }

        case 'session.revoked':
          revokedReason = event.data.reason;
          break;

        case 'error':
          // Le client n'envoie que des pings bien formés : une erreur ici est un bug.
          console.warn('WebSocket :', event.data.code, event.data.message);
          break;

        case 'pong':
          break; // rien à faire : le ping sert seulement à rester « en ligne »
      }
    }

    // Fermeture 4001 / 4003 : la session n'est plus valide, on repasse en visiteur.
    function rejected(code: number) {
      const reason = revokedReason ?? (code === CloseCode.BANNED ? 'banned' : null);
      if (reason === 'banned') toast('Votre compte a été suspendu', { type: 'error' });
      if (reason === 'account_deleted') toast('Votre compte a été supprimé', { type: 'error' });
      // Comme useLogout : on ne garde rien du compte. `me` passe à null, ce qui relance
      // cet effet (fermeture de la connexion) et redirige les pages protégées vers /login.
      qc.clear();
      qc.setQueryData(meKey, null);
    }

    const stop = connectRealtime({ onEvent: handle, onStatus: setStatus, onRejected: rejected });

    // Nettoyage : appelé à la déconnexion, au changement d'user, ou si le composant disparaît.
    return () => {
      stop();
      setStatus('closed');
      setOnline(null);
      setNewPosts(new Set());
    };
  }, [meId, qc, toast]);

  // useMemo : on ne recrée l'objet (et ne redessine les composants qui le lisent)
  // que si l'une des valeurs a changé.
  const value = useMemo<RealtimeState>(
    () => ({ status, online, newPosts, clearNewPosts: () => setNewPosts(new Set()) }),
    [status, online, newPosts],
  );

  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}
