import {
  Ban,
  RotateCcw,
  Shield,
  ShieldOff,
  Trash2,
  UserCheck,
  type LucideIcon,
} from 'lucide-react';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { Button } from '@/design-system/Button';
import { useConfirm } from '@/design-system/feedback';
import { Counter, FormRow, Input, Textarea } from '@/design-system/Field';
import { Checkbox } from '@/design-system/misc';
import { Modal } from '@/design-system/Modal';
import { ApiError } from '@/lib/api';
import { useMe } from '@/lib/session';
import {
  REASON_MAX,
  RESET_LABEL,
  useBan,
  useDeleteUser,
  useModeratePost,
  useResetProfile,
  useSetRole,
  useUnban,
  type AdminUser,
  type ResetField,
} from '@/features/admin/api';

/** Motif d'une action : obligatoire pour bannir, facultatif sinon. Il est écrit dans le journal (ADM-08). */
function ReasonField({
  value,
  onChange,
  required,
  error,
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  required?: boolean;
  error?: string | null;
  autoFocus?: boolean;
}) {
  const id = useId();
  return (
    <FormRow
      label={required ? 'Motif' : 'Motif (facultatif)'}
      htmlFor={id}
      aside={<Counter value={value.length} max={REASON_MAX} always={false} />}
      error={error}
      errorId={`${id}-error`}
      help="Écrit dans le journal de modération."
    >
      <Textarea
        id={id}
        rows={3}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        error={!!error}
        aria-describedby={error ? `${id}-error` : undefined}
        required={required}
        autoFocus={autoFocus}
      />
    </FormRow>
  );
}

/** Fenêtre d'une action de modération : texte, champs, bouton d'action et Annuler empilés. */
function ActionModal({
  open,
  onClose,
  title,
  text,
  children,
  submit,
  danger,
  pending,
  disabled,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  text: ReactNode;
  children?: ReactNode;
  submit: string;
  danger?: boolean;
  pending: boolean;
  disabled?: boolean;
  onSubmit: () => void;
}) {
  const textId = useId();
  const send = (e: FormEvent) => {
    e.preventDefault();
    if (!pending && !disabled) onSubmit();
  };
  return (
    <Modal open={open} onClose={onClose} title={title} describedBy={textId}>
      <form onSubmit={send} className="flex flex-col gap-4" noValidate>
        <p id={textId} className="leading-normal text-text-2">
          {text}
        </p>
        {children}
        <div className="mt-1 flex flex-col gap-2">
          <Button
            type="submit"
            size="lg"
            block
            variant={danger ? 'danger' : 'primary'}
            loading={pending}
            disabled={disabled}
          >
            {submit}
          </Button>
          <Button size="lg" block variant="outline" onClick={onClose}>
            Annuler
          </Button>
        </div>
      </form>
    </Modal>
  );
}

const fieldError = (e: unknown, name: string) =>
  e instanceof ApiError ? (e.field(name) ?? null) : null;

/** ADM-03 : choisir ce qu'on remet à zéro. Les champs déjà vides sont grisés. */
function ResetModal({ user, onClose }: { user: AdminUser; onClose: () => void }) {
  const reset = useResetProfile(user.username);
  const empty: Record<ResetField, boolean> = {
    avatar: !user.avatar,
    bio: !user.bio,
    display_name: !user.display_name,
  };
  const [fields, setFields] = useState<ResetField[]>([]);
  const [reason, setReason] = useState('');
  const toggle = (f: ResetField, on: boolean) =>
    setFields((list) => (on ? [...list, f] : list.filter((x) => x !== f)));
  return (
    <ActionModal
      open
      onClose={onClose}
      title="Remettre le profil à zéro"
      text={`Pour un contenu inapproprié. @${user.username} pourra de nouveau modifier son profil.`}
      submit="Remettre à zéro"
      pending={reset.isPending}
      disabled={!fields.length || reason.length > REASON_MAX}
      onSubmit={() => reset.mutate({ fields, reason: reason.trim() }, { onSuccess: onClose })}
    >
      <fieldset className="flex flex-col gap-3">
        <legend className="sr-only">Champs à remettre à zéro</legend>
        {(Object.keys(RESET_LABEL) as ResetField[]).map((f) =>
          empty[f] ? (
            <p key={f} className="flex items-center gap-3 text-sm text-text-3">
              <span aria-hidden className="size-5 shrink-0 rounded-[6px] border border-line" />
              {RESET_LABEL[f]} : déjà vide
            </p>
          ) : (
            <Checkbox
              key={f}
              id={`reset-${f}`}
              checked={fields.includes(f)}
              onChange={(on) => toggle(f, on)}
            >
              <b className="font-semibold text-text">{RESET_LABEL[f]}</b>
              {f === 'bio' && <span className="block truncate">« {user.bio} »</span>}
              {f === 'display_name' && (
                <span className="block truncate">
                  « {user.display_name} » : le username sera affiché à la place
                </span>
              )}
              {f === 'avatar' && <span className="block">Les initiales seront affichées</span>}
            </Checkbox>
          ),
        )}
      </fieldset>
      <ReasonField value={reason} onChange={setReason} error={fieldError(reset.error, 'reason')} />
    </ActionModal>
  );
}

/** ADM-04 : bannir, avec un motif obligatoire. */
function BanModal({ user, onClose }: { user: AdminUser; onClose: () => void }) {
  const ban = useBan(user.username);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const missing = tried && !reason.trim() ? 'Le motif est obligatoire.' : null;
  return (
    <ActionModal
      open
      onClose={onClose}
      title={`Bannir @${user.username} ?`}
      text="Ses sessions et connexions sont fermées tout de suite, et son contenu est masqué pour tout le monde sauf les admins. Vous pourrez le débannir."
      submit="Bannir"
      danger
      pending={ban.isPending}
      disabled={reason.length > REASON_MAX}
      onSubmit={() => {
        setTried(true);
        if (reason.trim()) ban.mutate(reason.trim(), { onSuccess: onClose });
      }}
    >
      <ReasonField
        value={reason}
        onChange={setReason}
        required
        autoFocus
        error={missing ?? fieldError(ban.error, 'reason')}
      />
    </ActionModal>
  );
}

/** ADM-05 : supprimer le compte. Il faut retaper le username : c'est définitif. */
function DeleteModal({ user, onClose }: { user: AdminUser; onClose: () => void }) {
  const remove = useDeleteUser(user.username);
  const navigate = useNavigate();
  const [typed, setTyped] = useState('');
  const [reason, setReason] = useState('');
  const id = useId();
  return (
    <ActionModal
      open
      onClose={onClose}
      title={`Supprimer le compte @${user.username} ?`}
      text="Le compte, ses posts et réponses, ses médias, ses J’aime, ses republications, ses abonnements et ses messages sont effacés. Les réponses des autres restent. C’est définitif."
      submit="Supprimer le compte"
      danger
      pending={remove.isPending}
      disabled={typed.trim().toLowerCase() !== user.username.toLowerCase()}
      onSubmit={() =>
        remove.mutate(reason.trim(), {
          onSuccess: () => navigate('/admin/users', { replace: true }),
        })
      }
    >
      <FormRow label={`Tapez « ${user.username} » pour confirmer`} htmlFor={id}>
        <Input
          id={id}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          autoComplete="off"
          spellCheck={false}
          autoFocus
        />
      </FormRow>
      <ReasonField value={reason} onChange={setReason} error={fieldError(remove.error, 'reason')} />
    </ActionModal>
  );
}

/** ADM-06 : supprimer un post depuis son menu « … ». */
export function ModeratePostModal({ postId, onClose }: { postId: number; onClose: () => void }) {
  const moderate = useModeratePost();
  const [reason, setReason] = useState('');
  return (
    <ActionModal
      open
      onClose={onClose}
      title="Supprimer ce post ?"
      text="Le texte, les médias, les J’aime et les republications sont supprimés. « Post supprimé par la modération » s’affiche à sa place, et l’auteur est prévenu."
      submit="Supprimer"
      danger
      pending={moderate.isPending}
      disabled={reason.length > REASON_MAX}
      onSubmit={() =>
        moderate.mutate({ id: postId, reason: reason.trim() }, { onSuccess: onClose })
      }
    >
      <ReasonField
        value={reason}
        onChange={setReason}
        autoFocus
        error={fieldError(moderate.error, 'reason')}
      />
    </ActionModal>
  );
}

function ActionRow({
  icon: Icon,
  title,
  text,
  why,
  children,
}: {
  icon: LucideIcon;
  title: string;
  text: string;
  /** Pourquoi l'action est indisponible. */
  why?: string | null;
  children: ReactNode;
}) {
  return (
    <li className="relative flex items-center gap-3 px-5 py-3.5 max-sm:flex-wrap max-sm:px-4 [&+&]:before:absolute [&+&]:before:inset-x-5 [&+&]:before:top-0 [&+&]:before:h-px [&+&]:before:bg-line">
      <Icon aria-hidden size={22} strokeWidth={1.8} className="shrink-0 text-text-2" />
      <div className="min-w-0 flex-1 leading-[1.35]">
        <b className="block font-semibold">{title}</b>
        <span className="text-sm text-text-3">{why ?? text}</span>
      </div>
      {children}
    </li>
  );
}

type Dialog = 'reset' | 'ban' | 'delete' | null;

/**
 * Actions sur un compte (ADM-03 à 05, ADM-07), avec les règles de SPEC_FONC §4.12 :
 * rien sur soi-même (sauf remettre à zéro), un admin doit être rétrogradé avant d'être banni.
 * Le back vérifie aussi ces règles, et qu'il reste au moins un admin.
 */
export function AdminActions({ user }: { user: AdminUser }) {
  const { data: me } = useMe();
  const confirm = useConfirm();
  const [dialog, setDialog] = useState<Dialog>(null);
  const unban = useUnban(user.username);
  const setRole = useSetRole(user.username);
  const self = me?.username === user.username;
  const admin = user.role === 'admin';
  const nothingToReset = !user.avatar && !user.bio && !user.display_name;

  const changeRole = async () => {
    const ok = await confirm(
      admin
        ? {
            title: `Retirer le rôle admin à @${user.username} ?`,
            text: 'Ce compte n’aura plus accès à l’administration.',
            ok: 'Retirer le rôle admin',
            danger: true,
          }
        : {
            title: `Nommer @${user.username} admin ?`,
            text: 'Ce compte aura accès à l’administration : il pourra bannir, supprimer des comptes et des posts, et changer les rôles.',
            ok: 'Nommer admin',
          },
    );
    if (ok) setRole.mutate(admin ? 'user' : 'admin');
  };
  const askUnban = async () => {
    const ok = await confirm({
      title: `Débannir @${user.username} ?`,
      text: 'Son contenu redevient visible, et le compte peut de nouveau se connecter.',
      ok: 'Débannir',
    });
    if (ok) unban.mutate();
  };

  return (
    <section aria-labelledby="admin-actions" className="pb-2">
      <h2
        id="admin-actions"
        className="relative px-5 pt-4 pb-1 text-post-title before:absolute before:inset-x-5 before:top-0 before:h-px before:bg-line max-sm:px-4"
      >
        Modération
      </h2>
      <ul>
        <ActionRow
          icon={RotateCcw}
          title="Profil"
          text="Remettre à zéro l’avatar, la bio ou le nom affiché"
          why={nothingToReset ? 'Avatar, bio et nom affiché sont déjà vides' : null}
        >
          <Button
            size="sm"
            variant="outline"
            disabled={nothingToReset}
            onClick={() => setDialog('reset')}
          >
            Remettre à zéro
          </Button>
        </ActionRow>
        <ActionRow
          icon={admin ? Shield : ShieldOff}
          title={admin ? 'Rôle : administrateur' : 'Rôle : user'}
          text={admin ? 'Accès à l’administration' : 'Pas d’accès à l’administration'}
          why={
            self
              ? 'Vous ne pouvez pas changer votre propre rôle'
              : !admin && user.is_banned
                ? 'Débannissez d’abord ce compte pour le nommer admin'
                : null
          }
        >
          <Button
            size="sm"
            variant="outline"
            disabled={self || (!admin && user.is_banned)}
            loading={setRole.isPending}
            onClick={() => void changeRole()}
          >
            {admin ? 'Retirer le rôle admin' : 'Nommer admin'}
          </Button>
        </ActionRow>
        <ActionRow
          icon={user.is_banned ? UserCheck : Ban}
          title={user.is_banned ? 'Compte banni' : 'Bannissement'}
          text={
            user.is_banned
              ? 'Débannir rend son contenu visible de nouveau'
              : 'Ferme ses sessions et masque son contenu'
          }
          why={
            self
              ? 'Vous ne pouvez pas vous bannir vous-même'
              : admin
                ? 'Retirez d’abord le rôle admin pour bannir ce compte'
                : null
          }
        >
          {user.is_banned ? (
            <Button
              size="sm"
              variant="outline"
              loading={unban.isPending}
              onClick={() => void askUnban()}
            >
              Débannir
            </Button>
          ) : (
            <Button
              size="sm"
              variant="danger"
              disabled={self || admin}
              onClick={() => setDialog('ban')}
            >
              Bannir
            </Button>
          )}
        </ActionRow>
        <ActionRow
          icon={Trash2}
          title="Suppression"
          text="Efface le compte et tout son contenu"
          why={
            self
              ? 'Vous ne pouvez pas supprimer votre propre compte ici'
              : admin
                ? 'Retirez d’abord le rôle admin pour supprimer ce compte'
                : null
          }
        >
          <Button
            size="sm"
            variant="danger"
            disabled={self || admin}
            onClick={() => setDialog('delete')}
          >
            Supprimer
          </Button>
        </ActionRow>
      </ul>
      {dialog === 'reset' && <ResetModal user={user} onClose={() => setDialog(null)} />}
      {dialog === 'ban' && <BanModal user={user} onClose={() => setDialog(null)} />}
      {dialog === 'delete' && <DeleteModal user={user} onClose={() => setDialog(null)} />}
    </section>
  );
}
