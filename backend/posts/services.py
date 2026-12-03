"""Post rules (SPEC_FONC §4.4). Everything that writes a Post is here."""

from django.db import transaction
from django.utils import timezone
from rest_framework import exceptions

from .models import Post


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
