import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cx } from '@/lib/cx';
import type { Media } from '@/lib/types';

const kind = (m: Media) => (m.type === 'video' ? 'Vidéo' : m.type === 'gif' ? 'GIF' : 'Image');

/** Bouton rond posé sur le fond noir du plein écran (mêmes couleurs dans les deux thèmes). */
function RoundButton({
  label,
  onClick,
  className,
  children,
  autoFocus,
}: {
  label: string;
  onClick: () => void;
  className?: string;
  children: ReactNode;
  autoFocus?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      autoFocus={autoFocus}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={cx(
        'grid size-11 shrink-0 place-items-center rounded-full bg-white/12 text-white transition-colors duration-150 hover:bg-white/22 focus-visible:outline-white',
        className,
      )}
    >
      {children}
    </button>
  );
}

/** Le média lui-même : image ou GIF entier, lecteur vidéo natif, dégradé si le fichier manque (maquettes). */
function Slide({ media, label }: { media: Media; label: string }) {
  const box = 'max-h-[calc(100dvh-136px)] max-w-[calc(100vw-32px)] sm:max-w-[calc(100vw-176px)]';
  if (!media.url)
    return (
      <div
        role="img"
        aria-label={label}
        className={cx(box, 'grid rounded-sm bg-cover bg-center')}
        style={{
          aspectRatio: `${media.width} / ${media.height}`,
          // La plus grande taille qui tient à l'écran, au format du média.
          width: `min(calc(100vw - 32px), calc((100dvh - 136px) * ${media.width / media.height}), ${media.width}px)`,
          backgroundImage: 'var(--ph1)',
        }}
      />
    );
  if (media.type === 'video')
    return (
      <video
        key={media.id}
        src={media.url}
        aria-label={label}
        controls
        autoPlay
        playsInline
        className={cx(box, 'rounded-sm bg-black')}
        onClick={(e) => e.stopPropagation()}
      />
    );
  return (
    <img
      key={media.id}
      src={media.url}
      alt={label}
      width={media.width}
      height={media.height}
      className={cx(box, 'h-auto w-auto rounded-sm object-contain')}
      onClick={(e) => e.stopPropagation()}
    />
  );
}

/**
 * Plein écran des médias (MEDIA-08) : l'image entière, le GIF animé ou le lecteur vidéo natif.
 * Flèches (boutons, ← →, glisser sur mobile) entre les médias du post, Échap ou clic à côté pour fermer.
 * Sur <dialog> natif, comme Modal : le focus reste dedans et revient au média cliqué à la fermeture.
 */
export function MediaViewer({
  media,
  start,
  onClose,
}: {
  media: Media[];
  start: number;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(start);
  const touch = useRef<number | null>(null);
  const n = media.length;
  const current = media[index]!;
  const go = (step: number) => setIndex((i) => (i + step + n) % n);

  // Le focus revient au média cliqué à la fermeture : on le note avant que le plein écran le prenne.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    d.showModal();
    // La page ne défile pas derrière le plein écran.
    const html = document.documentElement;
    const before = html.style.overflow;
    html.style.overflow = 'hidden';
    return () => {
      html.style.overflow = before;
      // Fermer d'abord : tant que le dialog est modal, le reste de la page ne prend pas le focus.
      if (d.open) d.close();
      opener?.focus();
    };
  }, [opener]);

  const label = `${kind(current)} ${index + 1} sur ${n}`;

  return (
    <dialog
      ref={ref}
      aria-label={`Médias du post, ${label.toLowerCase()}`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => {
        if (n < 2) return;
        if (e.key === 'ArrowRight') go(1);
        else if (e.key === 'ArrowLeft') go(-1);
      }}
      onClick={onClose}
      onTouchStart={(e) => {
        touch.current = e.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(e) => {
        const x = e.changedTouches[0]?.clientX;
        if (touch.current !== null && x !== undefined && n > 1 && Math.abs(x - touch.current) > 50)
          go(x < touch.current ? 1 : -1);
        touch.current = null;
      }}
      className="m-0 h-dvh max-h-none w-screen max-w-none animate-fade bg-[rgba(0,0,0,0.92)] p-0 text-white backdrop:bg-transparent"
    >
      <div className="flex h-full flex-col">
        <div className="flex items-center justify-between gap-4 p-4">
          <span aria-live="polite" className="text-sm font-semibold text-white/80 tabular-nums">
            {n > 1 ? `${index + 1} / ${n}` : kind(current)}
          </span>
          <RoundButton label="Fermer" onClick={onClose} autoFocus>
            <X aria-hidden size={22} strokeWidth={1.8} />
          </RoundButton>
        </div>
        <div className="relative flex min-h-0 flex-1 items-center justify-center px-4 pb-14 sm:px-22">
          <Slide media={current} label={label} />
          {n > 1 && (
            <>
              <RoundButton
                label="Média précédent"
                onClick={() => go(-1)}
                className="absolute top-1/2 left-4 -translate-y-1/2 max-sm:hidden"
              >
                <ChevronLeft aria-hidden size={24} strokeWidth={1.8} />
              </RoundButton>
              <RoundButton
                label="Média suivant"
                onClick={() => go(1)}
                className="absolute top-1/2 right-4 -translate-y-1/2 max-sm:hidden"
              >
                <ChevronRight aria-hidden size={24} strokeWidth={1.8} />
              </RoundButton>
              <div className="absolute inset-x-0 bottom-5 flex justify-center gap-2" aria-hidden>
                {media.map((m, i) => (
                  <span
                    key={m.id}
                    className={cx(
                      'size-2 rounded-full transition-colors duration-150',
                      i === index ? 'bg-white' : 'bg-white/35',
                    )}
                  />
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}
