import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

/**
 * Disponibilité d'un nom d'utilisateur, demandée 500 ms après la dernière frappe.
 * Renvoie la dernière réponse : la comparer à la valeur saisie pour savoir si elle est à jour.
 * `available` vaut null si la vérification a échoué (la route n'existe pas encore dans le back) :
 * le formulaire reste envoyable, et le back répond 409 si le nom est pris.
 */
export function useUsernameCheck(value: string, enabled: boolean) {
  const [check, setCheck] = useState<{ value: string; available: boolean | null } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      api<{ available: boolean }>(`/usernames/${encodeURIComponent(value)}`, {
        signal: ctrl.signal,
      })
        .then((r) => setCheck({ value, available: r.available }))
        .catch((e: unknown) => {
          if (!(e instanceof DOMException && e.name === 'AbortError'))
            setCheck({ value, available: null });
        });
    }, 500);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [value, enabled]);
  return check;
}
