import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useMe } from '@/lib/session';
import type { CursorPage, FollowRequest, Profile, UserSummary } from '@/lib/types';

export type ListKind = 'followers' | 'following' | 'friends';

/** Champs du profil que `PublicProfileSerializer` ne renvoie pas encore. */
type Missing =
  | 'id'
  | 'relation'
  | 'follows_me'
  | 'is_online'
  | 'friends_count'
  | 'likes_visibility'
  | 'reposts_visibility'
  | 'can_see_content'
  | 'can_see_likes'
  | 'can_see_reposts';

/** Profil tel que le back le renvoie aujourd'hui (`GET /users/{username}/`). */
export type ApiProfile = Omit<Profile, Missing> & Partial<Pick<Profile, Missing>>;

/**
 * Complète le profil du back avec des valeurs prudentes pour ce qu'il ne renvoie pas encore :
 * pas de relation connue, pas de statut en ligne, contenu visible seulement s'il est public
 * ou si c'est mon compte. Les valeurs renvoyées par l'API (ou par MSW) gardent la priorité.
 */
export function toProfile(raw: ApiProfile, viewer?: string | null): Profile {
  const isMe = !!viewer && viewer.toLowerCase() === raw.username.toLowerCase();
  const canSee = raw.can_see_content ?? (isMe || !raw.is_private);
  return {
    ...raw,
    id: raw.id ?? 0,
    display_name: raw.display_name || raw.username,
    relation: raw.relation ?? 'none',
    follows_me: raw.follows_me ?? false,
    is_online: raw.is_online ?? null,
    friends_count: raw.friends_count ?? null,
    likes_visibility: raw.likes_visibility ?? 'public',
    reposts_visibility: raw.reposts_visibility ?? 'public',
    can_see_content: canSee,
    can_see_likes: raw.can_see_likes ?? canSee,
    can_see_reposts: raw.can_see_reposts ?? canSee,
  };
}

export function useProfile(username: string) {
  const { data: me } = useMe();
  return useQuery({
    queryKey: ['profile', username],
    queryFn: () => api<ApiProfile>(`/users/${encodeURIComponent(username)}`),
    select: (raw) => toProfile(raw, me?.username),
  });
}

export function useUserList(username: string, kind: ListKind, enabled = true) {
  return useInfiniteQuery({
    queryKey: ['user-list', username, kind],
    queryFn: ({ pageParam }) =>
      api<CursorPage<UserSummary>>(pageParam ?? `/users/${username}/${kind}`),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    enabled,
  });
}

export function useRequests() {
  return useInfiniteQuery({
    queryKey: ['requests'],
    queryFn: ({ pageParam }) => api<CursorPage<FollowRequest>>(pageParam ?? '/me/follow-requests'),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
  });
}

export function useSuggestions() {
  return useQuery({
    queryKey: ['suggestions'],
    queryFn: () => api<UserSummary[]>('/users/suggestions'),
  });
}

/** Tout ce qui dépend des relations : profils, listes, fils, suggestions, session. */
export function refreshSocial(qc: QueryClient) {
  for (const key of [
    'profile',
    'user-list',
    'post-users',
    'user-tab',
    'suggestions',
    'me',
    'requests',
    'search',
  ])
    void qc.invalidateQueries({ queryKey: [key] });
  void qc.invalidateQueries({ queryKey: ['feed', 'following'] });
}

/** S'abonner, demander, annuler, se désabonner (SOC-01, 02, 04). */
export function useFollow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ username, on }: { username: string; on: boolean }) =>
      api<Profile>(`/users/${username}/follow`, { method: on ? 'POST' : 'DELETE' }),
    onSuccess: (p) => {
      qc.setQueryData(['profile', p.username], p);
      refreshSocial(qc);
    },
  });
}

/** Accepter ou refuser une demande (SOC-03). */
export function useAnswerRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ username, accept }: { username: string; accept: boolean }) =>
      api<UserSummary>(`/me/follow-requests/${username}/${accept ? 'accept' : 'reject'}`, {
        method: 'POST',
      }),
    onSuccess: () => {
      for (const key of ['profile', 'user-list', 'me'])
        void qc.invalidateQueries({ queryKey: [key] });
    },
  });
}

/** Retirer un abonné (SOC-05). */
export function useRemoveFollower() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (username: string) => api<void>(`/me/followers/${username}`, { method: 'DELETE' }),
    onSuccess: () => refreshSocial(qc),
  });
}
