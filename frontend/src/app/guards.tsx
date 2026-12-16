import { ShieldOff } from 'lucide-react';
import { Navigate, Outlet, useLocation, useSearchParams } from 'react-router';
import { EmptyState } from '@/design-system/misc';
import { Spinner } from '@/design-system/Spinner';
import { loginUrl, safeNext, useMe } from '@/lib/session';

function Loading() {
  return (
    <div className="grid min-h-60 place-items-center" role="status" aria-label="Chargement">
      <Spinner />
    </div>
  );
}

/** Pages réservées aux users connectés : un visiteur part vers la connexion, puis revient ici. */
export function RequireAuth() {
  const { data: me, isPending } = useMe();
  const { pathname, search } = useLocation();
  if (isPending) return <Loading />;
  if (!me) return <Navigate to={loginUrl(pathname + search)} replace />;
  return <Outlet />;
}

/** Connexion et inscription : un user déjà connecté part vers `?next=` ou le fil. */
export function GuestOnly() {
  const { data: me, isPending } = useMe();
  const [params] = useSearchParams();
  if (isPending) return <Loading />;
  if (me) return <Navigate to={safeNext(params.get('next'))} replace />;
  return <Outlet />;
}

/**
 * Administration (ADM) : réservée aux admins. Un user connecté sans le rôle voit un refus ;
 * le back refuse aussi ses requêtes (403).
 */
export function RequireAdmin() {
  const { data: me, isPending } = useMe();
  const { pathname, search } = useLocation();
  if (isPending) return <Loading />;
  if (!me) return <Navigate to={loginUrl(pathname + search)} replace />;
  if (me.role !== 'admin')
    return (
      <EmptyState icon={ShieldOff} title="Accès réservé aux administrateurs" className="py-16">
        Cette page n’est visible que par les comptes qui ont le rôle d’administrateur.
      </EmptyState>
    );
  return <Outlet />;
}
