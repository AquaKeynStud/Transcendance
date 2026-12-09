"""
Ce qui se passe en temps réel quand le backend modifie les données.

Chaque fonction reçoit des identifiants, relit l'état en base (après le commit)
et envoie les événements. Elles sont appelées par realtime/signals.py, mais le
code REST peut aussi les appeler directement.
"""

from posts.models import Like, Mention, Post, Repost
from social.models import Follow

from .events import EventType, send_to_user, send_to_users
from .notifications import NotificationType, notify
from .presence import get_friend_ids_sync, get_online_user_ids_sync, is_user_online_sync
from .visibility import can_see_post, interaction_visible_to


def _accepted_follower_ids(user_id: int) -> list[int]:
    return list(
        Follow.objects.filter(followed_id=user_id, status=Follow.Status.ACCEPTED).values_list(
            'follower_id', flat=True
        )
    )


# --- Abonnements (SOC-01 à SOC-03) ---------------------------------------------


def follow_created(follow_id: int) -> None:
    """Nouvel abonné (compte public) ou demande d'abonnement reçue (compte privé)."""
    follow = Follow.objects.select_related('follower', 'followed').filter(pk=follow_id).first()
    if follow is None or follow.follower.is_banned:
        return

    if follow.status == Follow.Status.ACCEPTED:
        notify(follow.followed_id, NotificationType.FOLLOW, actor=follow.follower)
        _share_presence_if_friends(follow)
    else:
        notify(follow.followed_id, NotificationType.FOLLOW_REQUEST, actor=follow.follower)


def follow_accepted(follow_id: int) -> None:
    """Le compte privé a accepté la demande : seul le demandeur est notifié (SOC-03)."""
    follow = Follow.objects.select_related('follower', 'followed').filter(pk=follow_id).first()
    if follow is None or follow.status != Follow.Status.ACCEPTED:
        return
    notify(follow.follower_id, NotificationType.FOLLOW_ACCEPTED, actor=follow.followed)
    _share_presence_if_friends(follow)


def _share_presence_if_friends(follow: Follow) -> None:
    """
    L'abonnement vient de devenir mutuel : les deux users deviennent amis et
    peuvent désormais voir le statut en ligne de l'autre (ACC-07).
    """
    is_mutual = Follow.objects.filter(
        follower_id=follow.followed_id,
        followed_id=follow.follower_id,
        status=Follow.Status.ACCEPTED,
    ).exists()
    if not is_mutual:
        return

    a, b = follow.follower_id, follow.followed_id
    online = get_online_user_ids_sync([a, b])
    send_to_users([b], EventType.PRESENCE_UPDATE, {'user_id': a, 'is_online': a in online})
    send_to_users([a], EventType.PRESENCE_UPDATE, {'user_id': b, 'is_online': b in online})


# --- Posts, réponses, mentions (POST-03, POST-05, FEED-03) ---------------------


def post_created(post_id: int) -> None:
    post = Post.objects.select_related('author', 'parent__author').filter(pk=post_id).first()
    if post is None or post.is_deleted or post.author.is_banned:
        return

    if post.is_reply:
        parent = post.parent
        if (
            parent is not None
            and not parent.is_deleted
            and parent.author_id != post.author_id
            and can_see_post(parent.author_id, post)
        ):
            notify(parent.author_id, NotificationType.REPLY, actor=post.author, post=post)
        return

    # Nouveau post : indicateur « N nouveaux posts » du fil Abonnements. Les abonnés
    # acceptés voient toujours les posts de l'auteur, même si son compte est privé.
    send_to_users(
        _accepted_follower_ids(post.author_id),
        EventType.FEED_NEW_POSTS,
        {'post_id': post.pk, 'author_id': post.author_id, 'reposted_by_id': None},
    )


def mention_created(mention_id: int) -> None:
    """Pas de notification si le user mentionné ne peut pas voir le post (§4.4)."""
    mention = Mention.objects.select_related('post__author', 'user').filter(pk=mention_id).first()
    if mention is None:
        return
    post = mention.post
    if post.is_deleted or post.author.is_banned or mention.user_id == post.author_id:
        return
    if not can_see_post(mention.user_id, post):
        return
    notify(mention.user_id, NotificationType.MENTION, actor=post.author, post=post)


def post_removed_by_moderation(post_id: int, author_id: int) -> None:
    """ADM-06 : l'auteur est prévenu. Le contenu a été effacé, seul l'id reste utile."""
    post = Post.objects.filter(pk=post_id).first()
    if post is not None:
        notify(author_id, NotificationType.POST_REMOVED, post=post)


# --- Likes et republications (LIKE-04, REPOST-02, REPOST-05) -------------------


def like_created(like_id: int) -> None:
    like = Like.objects.select_related('user', 'post__author').filter(pk=like_id).first()
    if like is None:
        return
    _notify_interaction(like.user, like.post, like.user.likes_visibility, NotificationType.LIKE)


def repost_created(repost_id: int) -> None:
    repost = Repost.objects.select_related('user', 'post__author').filter(pk=repost_id).first()
    if repost is None:
        return
    actor, post = repost.user, repost.post
    _notify_interaction(actor, post, actor.reposts_visibility, NotificationType.REPOST)

    # « X a republié » dans le fil de ses abonnés, sauf si ses republications sont privées.
    if actor.is_banned or post.is_deleted or actor.reposts_visibility == actor.Visibility.PRIVATE:
        return
    recipients = [
        user_id
        for user_id in _accepted_follower_ids(actor.pk)
        if user_id != post.author_id and can_see_post(user_id, post)
    ]
    send_to_users(
        recipients,
        EventType.FEED_NEW_POSTS,
        {'post_id': post.pk, 'author_id': post.author_id, 'reposted_by_id': actor.pk},
    )


def _notify_interaction(actor, post: Post, visibility: str, notif_type: str) -> None:
    """Notifie l'auteur seulement si la visibilité du like/repost le lui permet."""
    if actor.is_banned or post.is_deleted or actor.pk == post.author_id:
        return
    if not interaction_visible_to(actor, post.author_id, visibility):
        return
    notify(post.author_id, notif_type, actor=actor, post=post)


# --- Comptes (ADM-07) ----------------------------------------------------------


def role_changed(user_id: int, role: str) -> None:
    notify(user_id, NotificationType.ROLE_CHANGED, extra={'role': role})


def privacy_opened(user_id: int) -> None:
    """
    Compte passé de privé à public : les demandes acceptées en masse ont pu créer de
    nouveaux amis. On renvoie la présence dans les deux sens (ACC-07).
    """
    online_friend_ids = sorted(get_online_user_ids_sync(get_friend_ids_sync(user_id)))

    send_to_user(user_id, EventType.PRESENCE_SNAPSHOT, {'online_user_ids': online_friend_ids})
    send_to_users(
        online_friend_ids,
        EventType.PRESENCE_UPDATE,
        {'user_id': user_id, 'is_online': is_user_online_sync(user_id)},
    )
