import { useMutation } from '@tanstack/react-query';
import { Mail } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Button } from '@/design-system/Button';
import { useConfirm, useToast } from '@/design-system/feedback';
import { FormRow, Input } from '@/design-system/Field';
import { Alert } from '@/design-system/misc';
import { Spinner } from '@/design-system/Spinner';
import { api, ApiError } from '@/lib/api';
import { useMe } from '@/lib/session';
import type { Me } from '@/lib/types';
import { useUsernameCheck } from '@/lib/useUsernameCheck';
import { Block, SettingsSection } from '@/features/settings/SettingsLayout';
import { useSaveMe } from '@/features/settings/useSaveMe';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USER_HELP = '3 à 20 caractères : lettres, chiffres et _';

/**
 * Changer d'email (ACC-05). Le back change l'adresse tout de suite, sans lien de confirmation
 * (pas d'envoi d'email pour l'instant).
 */
function EmailBlock({ current }: { current: string }) {
  const toast = useToast();
  const saveMe = useSaveMe();
  const [open, setOpen] = useState(false);
  const [changedTo, setChangedTo] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ email?: string | null; password?: string | null }>({});
  const send = useMutation({
    mutationFn: () =>
      api<Me>('/users/me/email', {
        method: 'POST',
        body: { email: email.trim(), current_password: password },
      }),
  });

  const reset = () => {
    setOpen(false);
    setEmail('');
    setPassword('');
    setErrors({});
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const n = email.trim();
    const errs = {
      email: !n
        ? 'Indiquez la nouvelle adresse.'
        : !EMAIL.test(n)
          ? 'Cette adresse n’est pas valide.'
          : null,
      password: !password ? 'Indiquez votre mot de passe.' : null,
    };
    setErrors(errs);
    if (errs.email || errs.password) return;
    send.mutate(undefined, {
      onSuccess: (me) => {
        saveMe(me);
        setChangedTo(me.email);
        reset();
        toast('Adresse email modifiée');
      },
      onError: (err) =>
        err instanceof ApiError && Object.keys(err.fields).length
          ? setErrors({
              email:
                err.code === 'conflict'
                  ? 'Un compte existe déjà avec cette adresse.'
                  : err.field('email'),
              password: err.field('current_password') && 'Mot de passe incorrect.',
            })
          : toast(err.message, { type: 'error' }),
    });
  };

  return (
    <Block title="Adresse email">
      <div className="flex items-center gap-3 rounded-sm border border-card-line bg-card px-4 py-3">
        <Mail aria-hidden size={22} strokeWidth={1.8} />
        <div className="min-w-0 flex-1">
          <small className="block text-caption text-text-3">Adresse actuelle</small>
          <b className="font-semibold [overflow-wrap:anywhere]">{current}</b>
        </div>
        {!open && (
          <Button variant="outline" size="sm" onClick={() => (setOpen(true), setChangedTo(null))}>
            Modifier
          </Button>
        )}
      </div>
      {changedTo && (
        <Alert tone="success" title="Adresse modifiée">
          Vous vous connectez maintenant avec <b className="inline">{changedTo}</b>.
        </Alert>
      )}
      {open && (
        <form onSubmit={submit} noValidate className="flex flex-col gap-5">
          <FormRow label="Nouvelle adresse" htmlFor="e-new" error={errors.email}>
            <Input
              id="e-new"
              type="email"
              autoFocus
              autoComplete="email"
              placeholder="vous@exemple.fr"
              value={email}
              error={!!errors.email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </FormRow>
          <FormRow label="Mot de passe actuel" htmlFor="e-pw" error={errors.password}>
            <Input
              id="e-pw"
              type="password"
              autoComplete="current-password"
              placeholder="Pour confirmer que c’est bien vous"
              value={password}
              error={!!errors.password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </FormRow>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={reset}>
              Annuler
            </Button>
            <Button type="submit" loading={send.isPending}>
              Changer l’adresse
            </Button>
          </div>
        </form>
      )}
    </Block>
  );
}

function UsernameBlock({ current }: { current: string }) {
  const toast = useToast();
  const confirm = useConfirm();
  const saveMe = useSaveMe();
  const [value, setValue] = useState(current);
  const [saved, setSaved] = useState(current);
  // Réponse du serveur pour un nom donné, et erreur d'enregistrement
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (username: string) => api<Me>('/users/me', { method: 'PATCH', body: { username } }),
  });

  const valid = /^\w{3,20}$/.test(value);
  const toCheck = valid && value !== saved;

  const check = useUsernameCheck(value, toCheck);

  // `unchecked` : la disponibilité n'a pas pu être vérifiée, le back tranchera à l'envoi.
  const state: { status: 'idle' | 'checking' | 'ok' | 'unchecked' | 'error'; msg: string } = saveErr
    ? { status: 'error', msg: saveErr }
    : value === saved
      ? { status: 'idle', msg: USER_HELP }
      : !/^\w*$/.test(value)
        ? { status: 'error', msg: 'Seulement des lettres, des chiffres et _' }
        : value.length < 3
          ? {
              status: 'idle',
              msg: value.length
                ? `Encore ${3 - value.length} caractère${value.length === 2 ? '' : 's'}`
                : USER_HELP,
            }
          : check?.value !== value
            ? { status: 'checking', msg: 'Vérification…' }
            : check.available === null
              ? { status: 'unchecked', msg: USER_HELP }
              : check.available
                ? { status: 'ok', msg: `@${value} est disponible.` }
                : { status: 'error', msg: `@${value} est déjà pris.` };
  const canSave = state.status === 'ok' || state.status === 'unchecked';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    const ok = await confirm({
      title: `Devenir @${value} ?`,
      text: `Les liens vers @${saved} ne mèneront plus à votre profil, et quelqu’un d’autre pourra prendre ce nom. Vos posts, abonnés et messages ne changent pas.`,
      ok: 'Changer',
    });
    if (!ok) return;
    save.mutate(value, {
      onSuccess: (me) => {
        saveMe(me);
        setSaved(me.username);
        toast(`Vous êtes maintenant @${me.username}`);
      },
      onError: (err) =>
        setSaveErr(
          err instanceof ApiError && err.code === 'conflict'
            ? `@${value} est déjà pris.`
            : err instanceof ApiError
              ? (err.field('username') ?? err.message)
              : err.message,
        ),
    });
  };

  return (
    <Block
      title="Nom d’utilisateur"
      desc="C’est votre @ : il apparaît sur vos posts et dans l’adresse de votre profil."
      onSubmit={(e) => void submit(e)}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor="u-name" className="text-sm font-semibold text-text-2">
          Nom d’utilisateur
        </label>
        <Input
          id="u-name"
          prefix="@"
          value={value}
          maxLength={20}
          autoComplete="username"
          spellCheck={false}
          aria-describedby="u-help"
          error={state.status === 'error'}
          ok={state.status === 'ok'}
          end={state.status === 'checking' ? <Spinner size="sm" /> : undefined}
          onChange={(e) => {
            setSaveErr(null);
            setValue(e.target.value);
          }}
        />
        <p
          id="u-help"
          aria-live="polite"
          className={
            state.status === 'error' ? 'text-caption text-danger' : 'text-caption text-text-3'
          }
        >
          {state.msg}
        </p>
      </div>
      <div className="flex justify-end">
        <Button type="submit" disabled={!canSave} loading={save.isPending}>
          Enregistrer
        </Button>
      </div>
    </Block>
  );
}

/** Paramètres · Compte : email (avec mot de passe) et nom d'utilisateur (ACC-05). */
export function AccountSettings() {
  const { data: me } = useMe();
  if (!me) return null;
  return (
    <SettingsSection title="Compte" sub="Seul vous voyez votre adresse email">
      <EmailBlock current={me.email} />
      <UsernameBlock current={me.username} />
    </SettingsSection>
  );
}
