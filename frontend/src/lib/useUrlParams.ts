import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';

type SetOptions = { replace?: boolean };

/**
 * Filtres d'une liste rangés dans l'URL (administration, recherche) : on peut partager le lien,
 * et « Précédent » du navigateur revient au filtre d'avant. Changer un filtre ramène à la page 1.
 */
export function useUrlParams() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  // Les mises à jour différées (saisie) partent des paramètres du moment, pas de ceux du rendu.
  const latest = useRef(params);
  useEffect(() => {
    latest.current = params;
  });

  const go = useCallback(
    (next: URLSearchParams, replace = false) => {
      const search = next.toString();
      navigate({ pathname, search: search ? `?${search}` : '' }, { replace });
    },
    [navigate, pathname],
  );

  /** Met à jour des paramètres ; une valeur vide (ou la page 1) retire le paramètre. */
  const set = useCallback(
    (changes: Record<string, string>, { replace }: SetOptions = {}) => {
      const next = new URLSearchParams(latest.current);
      for (const [k, v] of Object.entries(changes)) {
        if (v && !(k === 'page' && v === '1')) next.set(k, v);
        else next.delete(k);
      }
      if (!('page' in changes)) next.delete('page');
      go(next, replace);
    },
    [go],
  );

  /** Retire tous les paramètres. */
  const clear = useCallback(() => go(new URLSearchParams(), true), [go]);

  const page = Math.max(1, Number(params.get('page')) || 1);
  return { params, page, set, clear };
}

/**
 * Champ de recherche relié à un paramètre de l'URL : le texte s'affiche tout de suite,
 * l'URL suit 300 ms après la dernière frappe (sans ajouter une entrée d'historique par lettre).
 */
export function useSearchField(value: string, commit: (text: string) => void, ms = 300) {
  const { key } = useLocation();
  const [text, setText] = useState(value);
  const [pending, setPending] = useState(false);
  const [seen, setSeen] = useState(key);
  const timer = useRef<number | undefined>(undefined);
  // Chaque navigation (Précédent, un filtre, « Effacer les filtres ») remet le champ sur l'URL,
  // sauf pendant la frappe : la saisie en attente l'emporte.
  if (key !== seen) {
    setSeen(key);
    if (!pending && text.trim() !== value) setText(value);
  }
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const onChange = (next: string) => {
    setText(next);
    setPending(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      setPending(false);
      commit(next.trim());
    }, ms);
  };
  const reset = () => {
    window.clearTimeout(timer.current);
    setPending(false);
    setText('');
  };
  return { text, onChange, reset };
}
