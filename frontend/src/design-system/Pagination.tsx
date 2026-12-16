import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/design-system/Button';

/**
 * Pagination par numéro de page (administration, recherche) : précédent, « Page 2 sur 5 », suivant.
 * Rien n'est affiché s'il n'y a qu'une page.
 */
export function Pagination({
  page,
  count,
  pageSize,
  onChange,
  busy,
  label = 'Pagination',
}: {
  /** Page courante, à partir de 1. */
  page: number;
  /** Nombre total de résultats. */
  count: number;
  pageSize: number;
  onChange: (page: number) => void;
  /** Une page est en cours de chargement. */
  busy?: boolean;
  label?: string;
}) {
  const pages = Math.max(1, Math.ceil(count / pageSize));
  if (pages <= 1) return null;
  return (
    <nav aria-label={label} className="flex items-center justify-between gap-3 px-5 py-4">
      <Button
        size="sm"
        variant="outline"
        icon={<ChevronLeft aria-hidden size={16} />}
        disabled={page <= 1 || busy}
        onClick={() => onChange(page - 1)}
      >
        Précédent
      </Button>
      <span className="text-sm text-text-3 tabular-nums" aria-live="polite">
        Page {page} sur {pages}
      </span>
      <Button
        size="sm"
        variant="outline"
        disabled={page >= pages || busy}
        onClick={() => onChange(page + 1)}
        className="flex-row-reverse"
        icon={<ChevronRight aria-hidden size={16} />}
      >
        Suivant
      </Button>
    </nav>
  );
}
