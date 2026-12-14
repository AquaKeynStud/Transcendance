import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { profileUrl } from '@/lib/urls';

/** Texte d'un post ou d'un commentaire : les @mentions connues deviennent des liens vers le profil (POST-05). */
export function Linkified({ text, mentions }: { text: string; mentions: string[] }) {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(/@(\w{3,20})/g)) {
    if (!mentions.includes(m[1]!)) continue;
    parts.push(text.slice(last, m.index));
    parts.push(
      <Link
        key={m.index}
        to={profileUrl(m[1]!)}
        className="font-semibold text-link hover:underline hover:underline-offset-3"
      >
        @{m[1]}
      </Link>,
    );
    last = m.index + m[0].length;
  }
  parts.push(text.slice(last));
  return <>{parts}</>;
}
