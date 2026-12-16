import { useRef, type KeyboardEvent } from 'react';
import { cx } from '@/lib/cx';

/**
 * Choix unique en pastilles (filtres : rôle, statut, période, tri).
 * Un groupe de boutons radio (role="radiogroup") : flèches gauche et droite.
 */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  hideLabel,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  /** Le libellé n'est lu que par les lecteurs d'écran. */
  hideLabel?: boolean;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent, i: number) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const next = (i + (e.key === 'ArrowRight' ? 1 : -1) + options.length) % options.length;
    onChange(options[next]!.value);
    refs.current[next]?.focus();
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className={cx('text-sm font-semibold text-text-2', hideLabel && 'sr-only')}>
        {label}
      </span>
      <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
        {options.map((o, i) => {
          const on = o.value === value;
          return (
            <button
              key={o.value}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              role="radio"
              aria-checked={on}
              tabIndex={on ? 0 : -1}
              onClick={() => onChange(o.value)}
              onKeyDown={(e) => onKey(e, i)}
              className={cx(
                'h-8 rounded-full border px-3.5 text-sm font-semibold whitespace-nowrap transition-colors duration-150',
                on
                  ? 'border-accent bg-accent text-accent-ink'
                  : 'border-line-strong text-text-2 hover:bg-hover hover:text-text',
              )}
            >
              {o.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
