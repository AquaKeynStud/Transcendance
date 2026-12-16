import { Lock, Shield } from 'lucide-react';
import { Tag } from '@/design-system/Avatar';
import { PageHead } from '@/design-system/PageHead';
import { TabLinks } from '@/design-system/Tabs';
import type { AdminUser } from '@/features/admin/api';

/** En-tête des pages d'administration : titre et onglets Users / Journal. */
export function AdminHead({ sub }: { sub?: string }) {
  return (
    <>
      <PageHead title="Administration" sub={sub} flush />
      <TabLinks
        label="Sections de l’administration"
        items={[
          { to: '/admin/users', label: 'Users' },
          { to: '/admin/log', label: 'Journal de modération' },
        ]}
      />
    </>
  );
}

/** Étiquettes d'un compte : Admin, Banni, Privé. */
export function UserTags({ user }: { user: Pick<AdminUser, 'role' | 'is_banned' | 'is_private'> }) {
  return (
    <>
      {user.role === 'admin' && (
        <Tag tone="strong">
          <Shield aria-hidden size={12} strokeWidth={2.4} />
          Admin
        </Tag>
      )}
      {user.is_banned && <Tag tone="danger">Banni</Tag>}
      {user.is_private && (
        <Tag>
          <Lock aria-hidden size={12} strokeWidth={2.4} />
          Privé
        </Tag>
      )}
    </>
  );
}
