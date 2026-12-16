import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { NumberedPage, Post, UserSummary } from '@/lib/types';

// Recherche (SEARCH-01 à 05). Le back n'a pas encore ces routes : contrat proposé par le front,
// pagination par numéro de page (SPEC_TECH §3). Les résultats suivent les règles de visibilité (§3).

export const PAGE_SIZE = 10;

export type SearchType = 'posts' | 'users';
export type Period = '' | '24h' | '7d' | '30d';
export type Sort = 'recent' | 'popular';

export type PostFilters = {
  q: string;
  /** Username de l'auteur, sans @. */
  author: string;
  media: boolean;
  period: Period;
  sort: Sort;
  page: number;
};

function query(entries: Record<string, string | number | boolean>) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(entries))
    if (v && !(k === 'page' && v === 1) && !(k === 'sort' && v === 'recent'))
      params.set(k, String(v));
  const s = params.toString();
  return s ? `?${s}` : '';
}

/** SEARCH-01 : comptes par username ou nom affiché. */
export const useSearchUsers = (q: string, page: number, enabled: boolean) =>
  useQuery({
    queryKey: ['search', 'users', q, page],
    queryFn: () => api<NumberedPage<UserSummary>>(`/search/users${query({ q, page })}`),
    placeholderData: keepPreviousData,
    enabled,
  });

/** SEARCH-02 à 05 : posts par mots-clés, avec filtres, tri et pages. */
export const useSearchPosts = (f: PostFilters, enabled: boolean) =>
  useQuery({
    queryKey: ['search', 'posts', f],
    queryFn: () => api<NumberedPage<Post>>(`/search/posts${query(f)}`),
    placeholderData: keepPreviousData,
    enabled,
  });
