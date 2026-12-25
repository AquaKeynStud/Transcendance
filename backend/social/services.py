"""
Follow rules (SPEC_FONC §4.3). As in `accounts.services`, the views only check the
input and shape the response; everything that writes a Follow is here.
"""

from django.db import transaction
from rest_framework import exceptions

from accounts.models import User
from realtime import handlers
from realtime.events import run_on_commit

from .models import Follow

ACCEPTED, PENDING = Follow.Status.ACCEPTED, Follow.Status.PENDING


@transaction.atomic
def follow(follower, followed):
    """
    Follow a public account right away (SOC-01), or ask a private one (SOC-02).

    Following twice changes nothing: a double click is not an error.
    """
    if follower == followed:
        raise exceptions.ValidationError('You cannot follow yourself.')

    # Lock the account while we read `is_private`. Otherwise it could turn public just
    # after, accept its pending requests, and leave ours pending forever (GR7).
    # `no_key` lets two users follow each other at the same time without a deadlock.
    followed = User.objects.select_for_update(no_key=True).get(pk=followed.pk)
    relation, _created = Follow.objects.get_or_create(
        follower=follower,
        followed=followed,
        defaults={'status': PENDING if followed.is_private else ACCEPTED},
    )
    return relation


def unfollow(follower, followed):
    """Unfollow (SOC-04) or cancel a pending request (SOC-02). Does nothing if neither exists."""
    Follow.objects.filter(follower=follower, followed=followed).delete()


def accept_request(owner, follower):
    """SOC-03. One UPDATE: if the request was cancelled meanwhile, it matches nothing (404)."""
    updated = Follow.objects.filter(follower=follower, followed=owner, status=PENDING).update(
        status=ACCEPTED
    )
    if not updated:
        raise exceptions.NotFound('This follow request no longer exists.')

    follow_id = (
        Follow.objects.filter(follower=follower, followed=owner)
        .values_list('pk', flat=True)
        .first()
    )
    run_on_commit(handlers.follow_accepted, follow_id)


def reject_request(owner, follower):
    """SOC-03. The request is deleted, so the other user can ask again later."""
    deleted, _details = Follow.objects.filter(
        follower=follower, followed=owner, status=PENDING
    ).delete()
    if not deleted:
        raise exceptions.NotFound('This follow request no longer exists.')


def remove_follower(owner, follower):
    """SOC-05. Only touches accepted follows: a pending request is rejected, not removed."""
    Follow.objects.filter(follower=follower, followed=owner, status=ACCEPTED).delete()
