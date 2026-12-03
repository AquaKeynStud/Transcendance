"""Read side of the accounts: the public profile with its counters."""

from django.db.models import Count, Q
from django.shortcuts import get_object_or_404

from social.models import Follow
from social.selectors import visible_users, with_relation


def get_profile(viewer, username):
    """
    The account as `viewer` sees it, ready for PublicProfileSerializer. 404 if it
    doesn't exist or is banned (except for admins).
    """
    accepted = Follow.Status.ACCEPTED
    users = visible_users(viewer).annotate(
        post_count=Count(
            'posts',
            filter=Q(posts__is_reply=False, posts__deleted_at__isnull=True),
            distinct=True,
        ),
        follower_count=Count(
            'incoming_follows', filter=Q(incoming_follows__status=accepted), distinct=True
        ),
        following_count=Count(
            'outgoing_follows', filter=Q(outgoing_follows__status=accepted), distinct=True
        ),
    )
    return get_object_or_404(with_relation(users, viewer), username__iexact=username)
