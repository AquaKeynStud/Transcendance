"""Post rules (SPEC_FONC §4.4). Everything that writes a Post is here."""

from django.db import transaction
from django.utils import timezone
from rest_framework import exceptions

from .models import Like, Post, Repost


class PrivatePost(exceptions.PermissionDenied):
    """403: a post of a private account can't be reposted (REPOST-03)."""

    default_code = 'private_post'
    default_detail = 'Posts of a private account cannot be reposted.'


def create_post(author, *, title, content=''):
    """POST-01."""
    return Post.objects.create(author=author, title=title, content=content)


@transaction.atomic
def edit_post(user, post_id, **changes):
    """POST-06. Sending the same text again doesn't mark the post as edited."""
    post = _get_own_post(user, post_id)
    if post.is_reply:
        if 'title' in changes:
            raise exceptions.ValidationError({'title': ['A reply has no title.']})
        if changes.get('content') == '':
            raise exceptions.ValidationError({'content': ['A reply cannot be empty.']})

    changed = [field for field, value in changes.items() if getattr(post, field) != value]
    if changed:
        for field in changed:
            setattr(post, field, changes[field])
        post.edited_at = timezone.now()
        post.save(update_fields=[*changed, 'edited_at'])
    return post


@transaction.atomic
def delete_post(user, post_id):
    """
    POST-07, a soft delete (SPEC_FONC §4.4.1): the content, mentions, likes and
    reposts go, the row and its replies stay so the thread keeps its shape.
    """
    post = _get_own_post(user, post_id)
    post.title = ''
    post.content = ''
    post.edited_at = None
    post.deleted_at = timezone.now()
    post.save(update_fields=['title', 'content', 'edited_at', 'deleted_at'])
    post.mentions.all().delete()
    post.likes.all().delete()
    post.reposts.all().delete()
    return post


# --- Likes and reposts (SPEC_FONC §4.6, §4.7) ----------------------------------
# Liking twice changes nothing, as following twice: a double click is not an error.
# Creating the Like or Repost row is enough to notify the author: `realtime` listens
# to it and applies the rule of LIKE-04 / REPOST-05.


@transaction.atomic
def like(user, post_id):
    """LIKE-01: on a post the user can see, and not deleted."""
    post = _get_post_to_act_on(user, post_id)
    Like.objects.get_or_create(user=user, post=post)


def unlike(user, post_id):
    """LIKE-01. Does nothing if the post wasn't liked."""
    post = _get_visible_post(user, post_id)
    Like.objects.filter(user=user, post=post).delete()


@transaction.atomic
def repost(user, post_id):
    """REPOST-01, never for a post of a private account (REPOST-03), even one's own."""
    post = _get_post_to_act_on(user, post_id)
    if post.author.is_private:
        raise PrivatePost()
    Repost.objects.get_or_create(user=user, post=post)


def unrepost(user, post_id):
    """REPOST-01. Does nothing if the post wasn't reposted."""
    post = _get_visible_post(user, post_id)
    Repost.objects.filter(user=user, post=post).delete()


def _get_visible_post(user, post_id):
    post = Post.objects.visible_to(user).filter(pk=post_id).first()
    if post is None:
        raise exceptions.NotFound()
    return post


def _get_post_to_act_on(user, post_id):
    """
    The post, alive, locked until the end of the transaction: a like can't be added
    to a post being deleted, whose likes are wiped (GR7). 404 if hidden or deleted.

    `no_key`: several users can like the same post at the same time without waiting.
    """
    post = (
        Post.objects.visible_to(user)
        .alive()
        .select_related('author')
        .select_for_update(of=('self',), no_key=True)
        .filter(pk=post_id)
        .first()
    )
    if post is None:
        raise exceptions.NotFound()
    return post


def _get_own_post(user, post_id):
    """
    The post, locked until the end of the transaction so that an edit can't bring
    back the text of a post being deleted (GR7).

    404 if the user can't see it or if it's already deleted, 403 if it isn't theirs.
    """
    post = (
        Post.objects.visible_to(user)
        .alive()
        .select_for_update(of=('self',))
        .filter(pk=post_id)
        .first()
    )
    if post is None:
        raise exceptions.NotFound()
    if post.author_id != user.pk:
        raise exceptions.PermissionDenied('This post is not yours.')
    return post
