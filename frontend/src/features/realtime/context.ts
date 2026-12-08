/**
 * Ce que RealtimeProvider partage avec le reste de l'application, et les hooks pour le lire.
 * Séparé du composant pour que le rechargement à chaud de Vite fonctionne
 * (un fichier .tsx ne doit exporter que des composants).
 */

import { createContext, useContext } from 'react';
import type { Status } from '@/features/realtime/socket';
import type { UserSummary } from '@/lib/types';

export type RealtimeState = {
  status: Status;
  online: Set<number> | null;
  newPosts: Set<number>;
  clearNewPosts: () => void;
};

export const RealtimeContext = createContext<RealtimeState | null>(null);

export function useRealtime() {
  const ctx = useContext(RealtimeContext);
  if (!ctx) throw new Error('useRealtime() doit être utilisé dans <RealtimeProvider>');
  return ctx;
}

/**
 * Statut en ligne d'un user, à jour en temps réel.
 * - pas d'user (post d'un compte supprimé) → jamais en ligne ;
 * - `is_online === null`: pas le droit de le savoir → jamais en ligne ;
 * - avant ça (ou sans WebSocket), on garde la valeur de l'API.
 */
export function useIsOnline(user: Pick<UserSummary, 'id' | 'is_online'> | null) {
  const { online } = useRealtime();
  if (!user || user.is_online === null) return false;
  return online ? online.has(user.id) : user.is_online;
}
