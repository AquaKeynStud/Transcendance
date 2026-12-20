"""
Règles de visibilité utilisées pour filtrer les événements temps réel (SPEC_FONC §3).

Le moteur de visibilité doit être écrit une seule fois côté backend
(`Post.objects.visible_to(user)`, SPEC_TECH §5). Tant qu'il n'existe pas, on
applique ici les règles minimales ; dès qu'il existera, `can_see_post()` s'en sert.
"""

from django.contrib.auth import get_user_model

from posts.models import Post
from social.models import Follow


def is_accepted_follower(follower_id: int, followed_id: int) -> bool:
    return Follow.objects.filter(
        follower_id=follower_id, followed_id=followed_id, status=Follow.Status.ACCEPTED
    ).exists()


def can_see_post(viewer_id: int, post: Post) -> bool:
    """Le user `viewer_id` a-t-il le droit de voir `post` (§3.1, §3.3, §4.4.1) ?"""
    visible_to = getattr(Post.objects, 'visible_to', None)
    if visible_to is not None:
        viewer = get_user_model().objects.filter(pk=viewer_id).first()
        return viewer is not None and visible_to(viewer).filter(pk=post.pk).exists()

    author = post.author
    if post.deleted_at is not None or author.is_banned:
        return False
    if viewer_id == author.pk or not author.is_private:
        return True
    return is_accepted_follower(viewer_id, author.pk)


def interaction_visible_to(actor, viewer_id: int, visibility: str) -> bool:
    """
    Le like ou la republication de `actor` est-il visible par `viewer_id` (§3.2) ?
    `visibility` vaut actor.likes_visibility ou actor.reposts_visibility.
    """
    Visibility = get_user_model().Visibility
    if viewer_id == actor.pk:
        return True
    if visibility == Visibility.PUBLIC:
        return True
    if visibility == Visibility.FOLLOWERS:
        return is_accepted_follower(viewer_id, actor.pk)
    return False
