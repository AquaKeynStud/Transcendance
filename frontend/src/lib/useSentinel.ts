import { useEffect, useRef, type RefObject } from 'react';

/**
 * Déclenche `onHit` quand l'élément approche de l'écran (400 px avant).
 * `root` : la zone qui défile, si ce n'est pas la page (ex. la liste des commentaires).
 */
export function useSentinel(
  onHit: () => void,
  active: boolean,
  root?: RefObject<HTMLElement | null>,
) {
  const ref = useRef<HTMLDivElement>(null);
  const cb = useRef(onHit);
  useEffect(() => {
    cb.current = onHit;
  });
  useEffect(() => {
    const el = ref.current;
    if (!el || !active) return;
    const io = new IntersectionObserver((e) => e[0]?.isIntersecting && cb.current(), {
      root: root?.current ?? null,
      rootMargin: '400px',
    });
    io.observe(el);
    return () => io.disconnect();
  }, [active, root]);
  return ref;
}
