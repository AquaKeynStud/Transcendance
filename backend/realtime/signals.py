"""
Branche le temps réel sur les modèles existants, sans modifier le code des autres apps.

Règles :
- un handler de signal ne fait que noter des identifiants et programmer le
  traitement après le commit (run_on_commit) : aucune requête lourde, et aucune
  exception ne remonte jusqu'à la vue REST ;
- `bulk_create()`, `queryset.update()` et `queryset.delete()` n'envoient pas de
  signaux : le code qui les utilise doit appeler realtime.handlers / realtime.sessions
  lui-même s'il veut un événement.

Pour détecter une transition (ex. is_banned False -> True), on garde les valeurs
chargées depuis la base dans `post_init`. On lit `instance.__dict__` pour ne jamais
déclencher de requête sur un champ différé (`.only()` / `.defer()`).
"""

from django.contrib.auth import get_user_model
from django.contrib.auth.signals import user_logged_out
from django.db.models.signals import post_delete, post_init, post_save

from posts.models import Like, Mention, Post, Repost
from social.models import Follow

from . import handlers
from .events import run_on_commit
from .sessions import RevokeReason, revoke_session_sockets, revoke_user_sockets

User = get_user_model()

_UNKNOWN = object()
_INITIAL_ATTR = '_realtime_initial'
TRACKED_FIELDS = {
    User: ('is_banned', 'role', 'is_private'),
    Follow: ('status',),
    Post: ('deleted_by_admin',),
}


def _remember_initial(sender, instance, **kwargs):
    fields = TRACKED_FIELDS[sender]
    setattr(instance, _INITIAL_ATTR, {f: instance.__dict__.get(f, _UNKNOWN) for f in fields})


def _changed(instance, field, update_fields) -> bool:
    """True si `field` a été sauvegardé avec une valeur différente de celle chargée."""
    if update_fields is not None and field not in update_fields:
        return False
    if field not in instance.__dict__:
        return False
    initial = getattr(instance, _INITIAL_ATTR, {}).get(field, _UNKNOWN)
    return initial is not _UNKNOWN and initial != instance.__dict__[field]


def _was_saved_with(instance, field, update_fields) -> bool:
    return (update_fields is None or field in update_fields) and field in instance.__dict__


def _connect_initial_tracking():
    for model in TRACKED_FIELDS:
        post_init.connect(
            _remember_initial, sender=model, dispatch_uid=f'realtime_init_{model.__name__}'
        )


# --- Comptes ------------------------------------------------------------------


def _user_saved(sender, instance, created, update_fields, raw=False, **kwargs):
    if raw or created:
        _remember_initial(sender, instance)
        return

    # Bannissement (ADM-04) : on ferme ses sockets. Fermer deux fois ne coûte rien,
    # donc si l'état initial est inconnu on ferme quand même.
    initial_banned = getattr(instance, _INITIAL_ATTR, {}).get('is_banned', _UNKNOWN)
    if (
        _was_saved_with(instance, 'is_banned', update_fields)
        and instance.__dict__['is_banned']
        and initial_banned is not True
    ):
        revoke_user_sockets(instance.pk, RevokeReason.BANNED)

    # Changement de rôle (ADM-07) : notification « Mon rôle a changé ».
    if _changed(instance, 'role', update_fields):
        run_on_commit(handlers.role_changed, instance.pk, instance.role)

    # Privé -> public (§3.1) : les demandes en attente viennent d'être acceptées par
    # un update() qui n'envoie pas de signal, d'où le traitement ici.
    if _changed(instance, 'is_private', update_fields) and not instance.is_private:
        run_on_commit(handlers.privacy_opened, instance.pk)

    _remember_initial(sender, instance)


def _user_deleted(sender, instance, **kwargs):
    # ACC-09 / ADM-05 : toutes ses connexions, sur tous ses appareils.
    revoke_user_sockets(instance.pk, RevokeReason.ACCOUNT_DELETED)


def _user_logged_out(sender, request, user, **kwargs):
    # AUTH-03 : seulement les sockets de cette session, pas ceux des autres appareils.
    session = getattr(request, 'session', None)
    session_key = getattr(session, 'session_key', None)
    if user is not None and session_key:
        revoke_session_sockets(session_key, RevokeReason.LOGGED_OUT)


# --- Abonnements ----------------------------------------------------------------


def _follow_saved(sender, instance, created, update_fields, raw=False, **kwargs):
    if not raw:
        if created:
            run_on_commit(handlers.follow_created, instance.pk)
        elif _changed(instance, 'status', update_fields) and (
            instance.status == Follow.Status.ACCEPTED
        ):
            run_on_commit(handlers.follow_accepted, instance.pk)
    _remember_initial(sender, instance)


# --- Posts ------------------------------------------------------------------------


def _post_saved(sender, instance, created, update_fields, raw=False, **kwargs):
    if not raw:
        if created:
            run_on_commit(handlers.post_created, instance.pk)
        elif _changed(instance, 'deleted_by_admin', update_fields) and instance.deleted_by_admin:
            run_on_commit(handlers.post_removed_by_moderation, instance.pk, instance.author_id)
    _remember_initial(sender, instance)


def _mention_saved(sender, instance, created, raw=False, **kwargs):
    if created and not raw:
        run_on_commit(handlers.mention_created, instance.pk)


def _like_saved(sender, instance, created, raw=False, **kwargs):
    if created and not raw:
        run_on_commit(handlers.like_created, instance.pk)


def _repost_saved(sender, instance, created, raw=False, **kwargs):
    if created and not raw:
        run_on_commit(handlers.repost_created, instance.pk)


def connect_signals():
    """Appelé une seule fois par RealtimeConfig.ready()."""
    _connect_initial_tracking()
    post_save.connect(_user_saved, sender=User, dispatch_uid='realtime_user_saved')
    post_delete.connect(_user_deleted, sender=User, dispatch_uid='realtime_user_deleted')
    user_logged_out.connect(_user_logged_out, dispatch_uid='realtime_user_logged_out')
    post_save.connect(_follow_saved, sender=Follow, dispatch_uid='realtime_follow_saved')
    post_save.connect(_post_saved, sender=Post, dispatch_uid='realtime_post_saved')
    post_save.connect(_mention_saved, sender=Mention, dispatch_uid='realtime_mention_saved')
    post_save.connect(_like_saved, sender=Like, dispatch_uid='realtime_like_saved')
    post_save.connect(_repost_saved, sender=Repost, dispatch_uid='realtime_repost_saved')
