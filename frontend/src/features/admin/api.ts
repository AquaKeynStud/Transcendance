import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import type { CursorPage, FeedItem, NumberedPage } from '@/lib/types';

// Administration (ADM). Le back n'a pas encore ces routes : contrat proposé par le front,
// pagination par numéro de page (SPEC_TECH §3). Champs du modèle `accounts.User` du back.

/** Un compte vu par un admin : tout, y compris l'email et le motif du bannissement. */
export type AdminUser = {
  id: number;
  username: string;
  /** Peut être vide : afficher alors le username. */
  display_name: string;
  email: string;
  avatar: string | null;
  bio: string;
  role: 'user' | 'admin';
  is_private: boolean;
  is_banned: boolean;
  /** Vide si le compte n'est pas banni. */
  ban_reason: string;
  date_joined: string;
  /** Dernière activité, null si inconnue. */
  last_seen: string | null;
  post_count: number;
  follower_count: number;
  following_count: number;
};

export type UserFilters = {
  q: string;
  role: '' | 'user' | 'admin';
  /** '' : tous ; 'true' : bannis ; 'false' : actifs. */
  banned: '' | 'true' | 'false';
  page: number;
};

export const adminKey = ['admin'] as const;

/** ADM-01 : liste des users, avec recherche, filtres et pagination. La page affichée reste pendant le chargement de la suivante. */
export function useAdminUsers(f: UserFilters) {
  const params = new URLSearchParams();
  if (f.q) params.set('q', f.q);
  if (f.role) params.set('role', f.role);
  if (f.banned) params.set('banned', f.banned);
  if (f.page > 1) params.set('page', String(f.page));
  const query = params.toString();
  return useQuery({
    queryKey: [...adminKey, 'users', f],
    queryFn: () => api<NumberedPage<AdminUser>>(`/admin/users${query ? `?${query}` : ''}`),
    placeholderData: keepPreviousData,
  });
}

/** ADM-02 : fiche d'un user. */
export const useAdminUser = (username: string) =>
  useQuery({
    queryKey: [...adminKey, 'user', username],
    queryFn: () => api<AdminUser>(`/admin/users/${username}`),
  });

/** ADM-02 : ses posts et réponses, même si le compte est privé ou banni. */
export const useAdminUserPosts = (username: string, enabled = true) =>
  useInfiniteQuery({
    queryKey: [...adminKey, 'user-posts', username],
    queryFn: ({ pageParam }) =>
      api<CursorPage<FeedItem>>(pageParam ?? `/admin/users/${username}/posts`),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    enabled,
  });

/** Nom à afficher : le nom affiché, ou le username s'il est vide. */
export const nameOf = (u: Pick<AdminUser, 'display_name' | 'username'>) =>
  u.display_name || u.username;

/** « Actif il y a 2 h », « Actif le 3 déc. », « Jamais connecté ». */
export function activity(lastSeen: string | null) {
  if (!lastSeen) return 'Jamais connecté';
  const t = timeAgo(lastSeen);
  if (t === 'à l’instant') return 'Actif à l’instant';
  // Au-delà de 7 jours, timeAgo donne la date (« 3 déc. »).
  const old = Date.now() - new Date(lastSeen).getTime() >= 7 * 86_400_000;
  return old ? `Actif le ${t}` : `Actif il y a ${t}`;
}
