"""
Read side of the social rules (SPEC_FONC §3 and §4.3): who can see whom, and the
lists of followers, following, friends and pending requests.

Every function returns a queryset or a boolean and changes nothing; the writes are
in `social.services`. `viewer` is `request.user`, so it can be an anonymous visitor.
"""

from django.db.models import CharField, Exists, OuterRef, Q, Subquery, Value
from django.shortcuts import get_object_or_404
from rest_framework import exceptions

from accounts.models import User

from .models import Follow

ACCEPTED, PENDING = Follow.Status.ACCEPTED, Follow.Status.PENDING


class HiddenActivity(exceptions.PermissionDenied):
    """403: the account hides its likes or its reposts from the viewer (SPEC_FONC §3.2)."""

    default_code = 'hidden_by_owner'
    default_detail = 'This account hides this list.'


class PrivateAccount(exceptions.PermissionDenied):
    """403, not 404: the header of a private profile is public, so its existence is no secret."""

    default_code = 'private_account'
    default_detail = 'This account is private: follow it to see its content.'


def visible_users(viewer):
    """Every account, except the banned ones that only admins can see (SPEC_FONC §3.3)."""
    if viewer.is_authenticated and viewer.is_admin:
        return User.objects.all()
    return User.objects.filter(is_banned=False)


def with_relation(users, viewer):
    """
    Add to each user its relation with the viewer, in the same SQL query:

    - `viewer_follow_status`: 'accepted', 'pending' or None (the viewer -> this user);
    - `follows_me`: does this user follow the viewer?
    """
    if not viewer.is_authenticated:
        return users.annotate(
            viewer_follow_status=Value(None, output_field=CharField(null=True)),
            follows_me=Value(False),
        )
    return users.annotate(
        viewer_follow_status=Subquery(
            Follow.objects.filter(follower=viewer, followed=OuterRef('pk')).values('status')
        ),
        follows_me=Exists(
            Follow.objects.filter(follower=OuterRef('pk'), followed=viewer, status=ACCEPTED)
        ),
    )


def can_see_content(viewer, owner):
    """Posts, replies, media and lists of `owner` (SPEC_FONC §3.1)."""
    if not owner.is_private:
        return True
    if not viewer.is_authenticated:
        return False
    if viewer == owner or viewer.is_admin:
        return True
    return Follow.objects.filter(follower=viewer, followed=owner, status=ACCEPTED).exists()


def get_content_owner(viewer, username):
    """The account whose content `viewer` asks for: 404 if hidden, 403 if private."""
    owner = get_object_or_404(visible_users(viewer), username__iexact=username)
    if not can_see_content(viewer, owner):
        raise PrivateAccount()
    return owner


# --- Likes and reposts of an account (SPEC_FONC §3.2) ------------------------
# `visibility` is the owner's `likes_visibility` or `reposts_visibility`. The setting
# is read at display time, so it applies to old likes and reposts too. On top of it,
# the activity of a private account is part of its content: only its followers see it.


def can_see_activity(viewer, owner, visibility):
    """May `viewer` know what `owner` liked (or reposted)?"""
    if viewer.is_authenticated and viewer.pk == owner.pk:
        return True
    if visibility == User.Visibility.PRIVATE:
        return False
    if visibility == User.Visibility.PUBLIC and not owner.is_private:
        return True
    if not viewer.is_authenticated:
        return False
    return Follow.objects.filter(follower=viewer, followed=owner, status=ACCEPTED).exists()


def activity_visible_to(viewer, field):
    """
    `can_see_activity()` as a filter on users, for the lists of a post ("liked by").
    `field` is 'likes_visibility' or 'reposts_visibility'.
    """
    public = Q(is_private=False, **{field: User.Visibility.PUBLIC})
    if not viewer.is_authenticated:
        return public
    followed = Follow.objects.filter(follower=viewer, status=ACCEPTED).values('followed')
    shared = [User.Visibility.PUBLIC, User.Visibility.FOLLOWERS]
    return public | Q(pk=viewer.pk) | Q(pk__in=followed, **{f'{field}__in': shared})


# --- Lists (SOC-03, SOC-06) ---------------------------------------------------
# `followed_at` is the date of the follow: the lists are sorted on it, newest first.


def followers_of(owner, viewer):
    """Accounts that follow `owner`."""
    return _users_with_follow_date(
        viewer, Follow.objects.filter(follower=OuterRef('pk'), followed=owner, status=ACCEPTED)
    )


def following_of(owner, viewer):
    """Accounts that `owner` follows."""
    return _users_with_follow_date(
        viewer, Follow.objects.filter(follower=owner, followed=OuterRef('pk'), status=ACCEPTED)
    )


def friends_of(owner, viewer):
    """Mutual follows: accounts that `owner` follows and that follow `owner` back."""
    follows_back = Follow.objects.filter(follower=OuterRef('pk'), followed=owner, status=ACCEPTED)
    return following_of(owner, viewer).filter(Exists(follows_back))


def follow_requests_of(owner):
    """Accounts waiting for `owner` to accept them."""
    return _users_with_follow_date(
        owner, Follow.objects.filter(follower=OuterRef('pk'), followed=owner, status=PENDING)
    )


def _users_with_follow_date(viewer, follows):
    """Users matched by `follows` (at most one per user), with the date of that follow."""
    return (
        visible_users(viewer)
        .annotate(followed_at=Subquery(follows.values('created_at')))
        .filter(followed_at__isnull=False)
    )
