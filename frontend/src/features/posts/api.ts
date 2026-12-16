import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from '@tanstack/react-query';
import { useToast } from '@/design-system/feedback';
import { api, ApiError } from '@/lib/api';
import type { CursorPage, FeedItem, NumberedPage, Post, UserSummary } from '@/lib/types';

export type FeedKind = 'following' | 'explore';
export type ProfileTab = 'posts' | 'replies' | 'media' | 'likes' | 'reposts';
type Pages = InfiniteData<CursorPage<FeedItem | Post>, string | null>;

/** Liste de posts paginée par curseur : fils et onglets du profil. */
export function usePostPages(queryKey: readonly unknown[], path: string, enabled = true) {
  return useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) => api<CursorPage<FeedItem>>(pageParam ?? path),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    enabled,
  });
}

export const useFeed = (kind: FeedKind, enabled = true) =>
  usePostPages(['feed', kind], `/feed/${kind}`, enabled);

export const useProfileTab = (username: string, tab: ProfileTab, enabled = true) =>
  usePostPages(['user-tab', username, tab], `/users/${username}/${tab}`, enabled);

const isItem = (x: FeedItem | Post): x is FeedItem => 'post' in x;
const LISTS = new Set(['feed', 'user-tab', 'replies']);

/**
 * Met à jour un post partout où il est en cache : fils et onglets du profil (FeedItem),
 * réponses (Post), page d'un post et chaîne de ses parents.
 */
export function updatePost(qc: QueryClient, id: number, fn: (p: Post) => Post) {
  qc.setQueriesData<Pages>(
    {
      predicate: (q) =>
        LISTS.has(q.queryKey[0] as string) ||
        // Posts d'un compte dans sa fiche d'administration (ADM-02).
        (q.queryKey[0] === 'admin' && q.queryKey[1] === 'user-posts'),
    },
    (data) =>
      data && {
        ...data,
        pages: data.pages.map((page) => ({
          ...page,
          results: page.results.map((it) =>
            isItem(it)
              ? it.post.id === id
                ? { ...it, post: fn(it.post) }
                : it
              : it.id === id
                ? fn(it)
                : it,
          ),
        })),
      },
  );
  // Résultats de recherche : une page numérotée de posts (SEARCH-02).
  qc.setQueriesData<NumberedPage<Post>>({ queryKey: ['search', 'posts'] }, (page) =>
    page?.results ? { ...page, results: page.results.map((p) => (p.id === id ? fn(p) : p)) } : page,
  );
  qc.setQueryData<Post>(['post', id], (p) => p && fn(p));
  qc.setQueriesData<Post[]>({ queryKey: ['ancestors'] }, (list) =>
    list?.map((p) => (p.id === id ? fn(p) : p)),
  );
}

/** Un post seul (page d'un post, panneau des commentaires). */
export function usePost(id: number) {
  return useQuery({
    queryKey: ['post', id],
    queryFn: () => api<Post>(`/posts/${id}`),
    // Un post introuvable ou privé ne le sera pas plus au deuxième essai.
    retry: (n, e) => n < 2 && !(e instanceof ApiError && [403, 404].includes(e.status)),
  });
}

/** Chaîne des parents d'une réponse, du post d'origine au parent direct (POST-04). */
export const useAncestors = (id: number, enabled = true) =>
  useQuery({
    queryKey: ['ancestors', id],
    queryFn: () => api<Post[]>(`/posts/${id}/ancestors`),
    enabled,
  });

/** Réponses d'un post, de la plus ancienne à la plus récente, paginées (POST-04). */
export const useReplies = (id: number, enabled = true) =>
  useInfiniteQuery({
    queryKey: ['replies', id],
    queryFn: ({ pageParam }) => api<CursorPage<Post>>(pageParam ?? `/posts/${id}/replies`),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    enabled,
  });

/** Un post de réponse vu comme un élément de fil, pour PostCard et PostList. */
export const asItem = (post: Post): FeedItem => ({ key: `p${post.id}`, post, reposted_by: null });

/** Les mêmes réponses, en éléments de fil : PostList les affiche comme un fil (page d'un post). */
export const useReplyItems = (id: number) =>
  useInfiniteQuery({
    queryKey: ['replies', id],
    queryFn: ({ pageParam }) => api<CursorPage<Post>>(pageParam ?? `/posts/${id}/replies`),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    select: (data) => ({
      ...data,
      pages: data.pages.map((p) => ({ ...p, results: p.results.map(asItem) })),
    }),
  });

/** Après une réponse : le compteur du parent, ses réponses, et mon onglet Réponses. */
export function afterReply(qc: QueryClient, parentId: number, username: string) {
  updatePost(qc, parentId, (p) => ({ ...p, replies_count: p.replies_count + 1 }));
  void qc.invalidateQueries({ queryKey: ['replies', parentId] });
  void qc.invalidateQueries({ queryKey: ['user-tab', username, 'replies'] });
}

/** Répondre à un post (POST-03) : texte et/ou médias, pas de titre. */
export function useSendReply(username: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { parent_id: number; content: string; media_ids?: number[] }) =>
      api<FeedItem>('/posts', { method: 'POST', body: { media_ids: [], ...body } }),
    onSuccess: (_, { parent_id }) => afterReply(qc, parent_id, username),
  });
}

/** Après une publication ou une suppression : les listes qui contiennent mes posts. */
export function refreshMyLists(qc: QueryClient, username: string) {
  void qc.invalidateQueries({ queryKey: ['feed'] });
  void qc.invalidateQueries({ queryKey: ['user-tab', username] });
  void qc.invalidateQueries({ queryKey: ['profile', username] });
  void qc.invalidateQueries({ queryKey: ['me'] });
}

export type EngagementKind = 'likes' | 'reposts';

/** Comptes qui ont liké ou republié un post (LIKE-02), filtrés par le back selon §3.2. */
export const usePostUsers = (id: number, kind: EngagementKind, enabled = true) =>
  useInfiniteQuery({
    queryKey: ['post-users', id, kind],
    queryFn: ({ pageParam }) => api<CursorPage<UserSummary>>(pageParam ?? `/posts/${id}/${kind}`),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    enabled,
  });

/** J'aime et Republier (LIKE-01, REPOST-01) : mise à jour immédiate, annulée si l'API refuse. */
export function useToggle(kind: 'like' | 'repost') {
  const qc = useQueryClient();
  const toast = useToast();
  const flag = kind === 'like' ? 'liked' : 'reposted';
  const counter = kind === 'like' ? 'likes_count' : 'reposts_count';
  return useMutation({
    mutationFn: ({ post, on }: { post: Post; on: boolean }) =>
      api<Post>(`/posts/${post.id}/${kind}`, { method: on ? 'POST' : 'DELETE' }),
    onMutate: ({ post, on }) =>
      updatePost(qc, post.id, (p) => ({ ...p, [flag]: on, [counter]: p[counter] + (on ? 1 : -1) })),
    onSuccess: (post, { on }) => {
      updatePost(qc, post.id, () => post);
      void qc.invalidateQueries({ queryKey: ['post-users', post.id, `${kind}s`] });
      if (kind === 'repost') {
        toast(on ? 'Republié sur votre profil' : 'Republication annulée');
        void qc.invalidateQueries({ queryKey: ['user-tab'], refetchType: 'none' });
      }
    },
    onError: (e, { post }) => {
      updatePost(qc, post.id, () => post);
      toast(e.message, { type: 'error' });
    },
  });
}

export function useDeletePost(username: string) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (id: number) => api<Post>(`/posts/${id}`, { method: 'DELETE' }),
    onSuccess: (post) => {
      updatePost(qc, post.id, () => post);
      void qc.invalidateQueries({ queryKey: ['profile', username] });
      toast('Post supprimé');
    },
    onError: (e) => toast(e.message, { type: 'error' }),
  });
}

export function copyPostLink(id: number) {
  return navigator.clipboard?.writeText(`${location.origin}/posts/${id}`);
}
