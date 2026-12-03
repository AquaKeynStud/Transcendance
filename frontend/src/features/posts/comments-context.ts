import { createContext, useContext } from 'react';
import type { Post } from '@/lib/types';

export type CommentsApi = {
  /** Le post dont les commentaires sont ouverts. */
  openId: number | null;
  open: (post: Post) => void;
  close: () => void;
  toggle: (post: Post) => void;
};

export const CommentsContext = createContext<CommentsApi | null>(null);

/** Panneau des commentaires (25) : les réponses d'un post, à côté du fil. */
export function useComments() {
  const ctx = useContext(CommentsContext);
  if (!ctx) throw new Error('useComments() doit être utilisé dans <CommentsProvider>');
  return ctx;
}
