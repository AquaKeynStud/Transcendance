import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { useToast } from '@/design-system/feedback';
import { api } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import type { CursorPage, FeedItem, NumberedPage, Post } from '@/lib/types';
import { updatePost } from '@/features/posts/api';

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

/** Motif d'une action de modération : 500 caractères au plus (obligatoire pour bannir). */
export const REASON_MAX = 500;

export type ResetField = 'avatar' | 'bio' | 'display_name';

/**
 * Après une action sur un compte : la fiche prend la réponse de l'API, et tout le reste est relu
 * (un bannissement masque son contenu partout, §3.3), sauf la session.
 */
function refreshAfter(qc: QueryClient, username: string, user: AdminUser | null) {
  if (user) qc.setQueryData([...adminKey, 'user', username], user);
  else qc.removeQueries({ queryKey: [...adminKey, 'user', username] });
  void qc.invalidateQueries({
    predicate: (q) =>
      q.queryKey[0] !== 'me' &&
      !(q.queryKey[0] === adminKey[0] && q.queryKey[1] === 'user' && q.queryKey[2] === username),
  });
}

/** Une action sur un compte (ADM-03 à 05, ADM-07), avec son toast de confirmation (NOTIF-03). */
function useUserAction<V>(
  username: string,
  request: (v: V) => Promise<AdminUser | void>,
  done: (user: AdminUser | null, v: V) => string,
) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: request,
    onSuccess: (user, v) => {
      refreshAfter(qc, username, user ?? null);
      toast(done(user ?? null, v));
    },
    onError: (e) => toast(e.message, { type: 'error' }),
  });
}

/** ADM-03 : remettre à zéro l'avatar, la bio ou le nom affiché. */
export const useResetProfile = (username: string) =>
  useUserAction(
    username,
    (body: { fields: ResetField[]; reason: string }) =>
      api<AdminUser>(`/admin/users/${username}/reset`, { method: 'POST', body }),
    (_, { fields }) =>
      fields.length > 1 ? 'Profil remis à zéro' : `${RESET_LABEL[fields[0]!]} remis à zéro`,
  );

export const RESET_LABEL: Record<ResetField, string> = {
  avatar: 'Avatar',
  bio: 'Bio',
  display_name: 'Nom affiché',
};

/** ADM-04 : bannir avec un motif obligatoire. */
export const useBan = (username: string) =>
  useUserAction(
    username,
    (reason: string) =>
      api<AdminUser>(`/admin/users/${username}/ban`, { method: 'POST', body: { reason } }),
    () => `@${username} est banni`,
  );

/** ADM-04 : débannir. */
export const useUnban = (username: string) =>
  useUserAction(
    username,
    () => api<AdminUser>(`/admin/users/${username}/unban`, { method: 'POST' }),
    () => `@${username} n’est plus banni`,
  );

/** ADM-07 : user ↔ admin. */
export const useSetRole = (username: string) =>
  useUserAction(
    username,
    (role: AdminUser['role']) =>
      api<AdminUser>(`/admin/users/${username}/role`, { method: 'POST', body: { role } }),
    (_, role) =>
      role === 'admin' ? `@${username} est maintenant admin` : `@${username} n’est plus admin`,
  );

/** ADM-05 : supprimer un compte (même cascade que ACC-09). */
export const useDeleteUser = (username: string) =>
  useUserAction(
    username,
    (reason: string) =>
      api<void>(`/admin/users/${username}`, { method: 'DELETE', body: { reason } }),
    () => `Le compte @${username} est supprimé`,
  );

/** ADM-06 : supprimer n'importe quel post ; il affiche « Post supprimé par la modération ». */
export function useModeratePost() {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ id, reason }: { id: number; reason: string }) =>
      api<Post>(`/admin/posts/${id}`, { method: 'DELETE', body: { reason } }),
    onSuccess: (post) => {
      updatePost(qc, post.id, () => post);
      void qc.invalidateQueries({ queryKey: adminKey });
      void qc.invalidateQueries({ queryKey: ['profile'] });
      toast('Post supprimé par la modération');
    },
    onError: (e) => toast(e.message, { type: 'error' }),
  });
}

export type ModAction =
  'ban' | 'unban' | 'delete_user' | 'delete_post' | 'edit_profile' | 'promote' | 'demote';

/** Une ligne du journal de modération (ADM-08) : qui a fait quoi, sur qui, quand, avec quel motif. */
export type LogEntry = {
  id: number;
  /** null si le compte de l'admin a été supprimé depuis. */
  admin: { username: string; display_name: string; avatar: string | null } | null;
  action: ModAction;
  /** Gardé même si le compte a été supprimé (trace lisible). */
  target_username: string;
  target_exists: boolean;
  target_post: { id: number; title: string | null } | null;
  reason: string;
  created_at: string;
};

export type LogFilters = {
  /** Actions séparées par des virgules, '' pour toutes. */
  action: string;
  /** Username visé, '' pour tous. */
  target: string;
  page: number;
};

/** ADM-08 : journal de modération, du plus récent au plus ancien, filtré par action et par compte. */
export function useModLog(f: LogFilters) {
  const params = new URLSearchParams();
  if (f.action) params.set('action', f.action);
  if (f.target) params.set('target', f.target);
  if (f.page > 1) params.set('page', String(f.page));
  const query = params.toString();
  return useQuery({
    queryKey: [...adminKey, 'log', f],
    queryFn: () => api<NumberedPage<LogEntry>>(`/admin/log${query ? `?${query}` : ''}`),
    placeholderData: keepPreviousData,
  });
}
