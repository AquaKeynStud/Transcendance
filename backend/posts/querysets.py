from django.db.models import Count, Exists, F, OuterRef, Prefetch, Q, QuerySet, Subquery, Value
from django.db.models.functions import Coalesce

from social.models import Follow


class PostQuerySet(QuerySet):
    """
    The visibility engine (SPEC_FONC §3, SPEC_TECH §5), written once: feeds, profile
    tabs, search, notifications and WebSockets must all start from `visible_to()`.

    `viewer` is `request.user`, so it can be an anonymous visitor.
    """

    def visible_to(self, viewer):
        """
        Posts the viewer may see, from the *current* state of the author's account.

        Deleted posts are included: their trace stays in the threads (SPEC_FONC
        §4.4.1). Add `.alive()` where they must not show up.
        """
        if not viewer.is_authenticated:
            return self.filter(author__is_banned=False, author__is_private=False)
        if viewer.is_admin:
            return self.all()
        return self.filter(
            Q(author__is_private=False) | Q(author=viewer) | Q(author__in=_followed_ids(viewer)),
            author__is_banned=False,
        )

    def alive(self):
        return self.filter(deleted_at__isnull=True)

    def explore_feed(self, viewer):
        """Recent posts of the public accounts (FEED-02)."""
        return self.visible_to(viewer).alive().filter(is_reply=False, author__is_private=False)

    def following_feed(self, viewer):
        """Posts of the viewer and of the accounts they follow (FEED-01), without reposts yet."""
        return (
            self.visible_to(viewer)
            .alive()
            .filter(Q(author=viewer) | Q(author__in=_followed_ids(viewer)), is_reply=False)
        )

    def for_display(self, viewer):
        """
        Load everything PostSerializer needs in a fixed number of queries, whatever
        the number of posts (no "N+1").
        """
        # Imported here: these modules import models that are still loading at this point.
        from accounts.models import User
        from social.selectors import with_relation

        from .models import Like, Post, Repost

        readable_parents = Post.objects.visible_to(viewer).alive().filter(pk=OuterRef('parent'))
        if viewer.is_authenticated:
            liked = Exists(Like.objects.filter(post=OuterRef('pk'), user=viewer))
            reposted = Exists(Repost.objects.filter(post=OuterRef('pk'), user=viewer))
        else:
            liked = reposted = Value(False)

        return self.annotate(
            replies_count=_count(Post.objects.alive().filter(parent=OuterRef('pk')), 'parent'),
            likes_count=_count(Like.objects.filter(post=OuterRef('pk')), 'post'),
            reposts_count=_count(Repost.objects.filter(post=OuterRef('pk')), 'post'),
            liked=liked,
            reposted=reposted,
            # NULL if the parent is deleted or hidden from the viewer: its author stays secret.
            parent_username=Subquery(readable_parents.values(name=F('author__username'))),
        ).prefetch_related(
            Prefetch('author', queryset=with_relation(User.objects.all(), viewer)),
            'mentions__user',
        )


def _followed_ids(viewer):
    return Follow.objects.filter(follower=viewer, status=Follow.Status.ACCEPTED).values('followed')


def _count(rows, group_by):
    """COUNT in a subquery: several Count() on joins would multiply each other's rows."""
    return Coalesce(
        Subquery(rows.order_by().values(group_by).annotate(n=Count('pk')).values('n')), 0
    )
