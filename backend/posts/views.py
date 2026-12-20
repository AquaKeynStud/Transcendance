from django.db.models import OuterRef, Subquery
from django.shortcuts import get_object_or_404
from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.generics import ListAPIView
from rest_framework.permissions import AllowAny, IsAuthenticated, IsAuthenticatedOrReadOnly
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import User
from core.pagination import CursorPagination
from social.selectors import (
    HiddenActivity,
    activity_visible_to,
    can_see_activity,
    get_content_owner,
    visible_users,
    with_relation,
)
from social.serializers import UserSummarySerializer

from . import feeds, services
from .models import Like, Post
from .serializers import FeedItemSerializer, PostSerializer, PostWriteSerializer


def post_data(viewer, post_id):
    """The post as JSON, read again from the database with its counters. 404 if hidden."""
    posts = Post.objects.visible_to(viewer).for_display(viewer)
    return PostSerializer(get_object_or_404(posts, pk=post_id)).data


class PostCreateView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(request=PostWriteSerializer, responses={201: PostSerializer})
    def post(self, request):
        """Publish a post (POST-01)."""
        serializer = PostWriteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        post = services.create_post(request.user, **serializer.validated_data)
        return Response(post_data(request.user, post.pk), status=status.HTTP_201_CREATED)


class PostDetailView(APIView):
    """Anyone who can see the post reads it; only its author changes it."""

    permission_classes = [IsAuthenticatedOrReadOnly]

    @extend_schema(responses={200: PostSerializer})
    def get(self, request, post_id):
        """Read a post. A deleted one answers 200 with only its trace."""
        return Response(post_data(request.user, post_id))

    @extend_schema(request=PostWriteSerializer, responses={200: PostSerializer})
    def patch(self, request, post_id):
        """Edit the title or the text of my post (POST-06)."""
        serializer = PostWriteSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        services.edit_post(request.user, post_id, **serializer.validated_data)
        return Response(post_data(request.user, post_id))

    @extend_schema(responses={200: PostSerializer})
    def delete(self, request, post_id):
        """Delete my post (POST-07). Answers with the trace that replaces it."""
        services.delete_post(request.user, post_id)
        return Response(post_data(request.user, post_id))


class PostListView(ListAPIView):
    """Base of the lists of posts, newest first, loaded while scrolling."""

    queryset = Post.objects.none()  # only read by the OpenAPI generator
    serializer_class = FeedItemSerializer

    def get_posts(self, viewer):
        raise NotImplementedError

    def get_queryset(self):
        return self.get_posts(self.request.user).for_display(self.request.user)

    def to_item(self, post):
        return feeds.FeedItem(post)

    def list(self, request, *args, **kwargs):
        page = self.paginate_queryset(self.get_queryset())
        items = [self.to_item(post) for post in page]
        # No `request` in the context: DRF would give absolute avatar URLs, and the
        # rest of the API gives relative ones.
        return self.get_paginated_response(FeedItemSerializer(items, many=True).data)


class ExploreFeedView(PostListView):
    """Recent posts of the public accounts, visitors included (FEED-02)."""

    permission_classes = [AllowAny]

    def get_posts(self, viewer):
        return Post.objects.explore_feed(viewer)


class FollowingFeedView(ListAPIView):
    """Posts and reposts of the accounts I follow, and mine (FEED-01, REPOST-02)."""

    permission_classes = [IsAuthenticated]
    queryset = Post.objects.none()  # only read by the OpenAPI generator
    serializer_class = FeedItemSerializer
    pagination_class = feeds.MergedCursorPagination

    def list(self, request, *args, **kwargs):
        posts, reposts = feeds.following_feed(request.user)
        rows = self.paginator.paginate(request, posts, reposts)
        items = feeds.load_items(request.user, rows)
        return self.paginator.get_paginated_response(FeedItemSerializer(items, many=True).data)


class UserPostsView(PostListView):
    """The "Posts" tab of a profile (ACC-02)."""

    permission_classes = [AllowAny]
    is_reply = False

    def get_posts(self, viewer):
        owner = get_content_owner(viewer, self.kwargs['username'])
        return Post.objects.visible_to(viewer).alive().filter(author=owner, is_reply=self.is_reply)


class UserRepliesView(UserPostsView):
    """The "Replies" tab of a profile (ACC-02)."""

    is_reply = True


# --- Likes and reposts (SPEC_FONC §4.6, §4.7) ----------------------------------


class ActivityPagination(CursorPagination):
    """Lists sorted by the date of the like or of the repost, newest first."""

    ordering = '-acted_at'


class LikeView(APIView):
    """Like or unlike a post. Both answer with the post and its new counters."""

    permission_classes = [IsAuthenticated]

    @extend_schema(request=None, responses={200: PostSerializer})
    def post(self, request, post_id):
        """Like a post (LIKE-01). 404 if it is hidden or deleted."""
        services.like(request.user, post_id)
        return Response(post_data(request.user, post_id))

    @extend_schema(request=None, responses={200: PostSerializer})
    def delete(self, request, post_id):
        """Remove my like (LIKE-01)."""
        services.unlike(request.user, post_id)
        return Response(post_data(request.user, post_id))


class RepostView(APIView):
    """Repost or cancel a repost. Both answer with the post and its new counters."""

    permission_classes = [IsAuthenticated]

    @extend_schema(request=None, responses={200: PostSerializer})
    def post(self, request, post_id):
        """Repost a post (REPOST-01). 403 `private_post` if its author is private (REPOST-03)."""
        services.repost(request.user, post_id)
        return Response(post_data(request.user, post_id))

    @extend_schema(request=None, responses={200: PostSerializer})
    def delete(self, request, post_id):
        """Cancel my repost (REPOST-01)."""
        services.unrepost(request.user, post_id)
        return Response(post_data(request.user, post_id))


class PostActorsView(ListAPIView):
    """
    Accounts that liked (or reposted) a post, filtered by their settings (SPEC_FONC
    §3.2). The counter of the post counts everyone; this list may be shorter.
    """

    permission_classes = [AllowAny]
    queryset = User.objects.none()  # only read by the OpenAPI generator
    serializer_class = UserSummarySerializer
    pagination_class = ActivityPagination
    visibility_field = None

    def get_rows(self, viewer, post):
        """Like or Repost rows of the post."""
        raise NotImplementedError

    def get_queryset(self):
        viewer = self.request.user
        post = get_object_or_404(Post.objects.visible_to(viewer), pk=self.kwargs['post_id'])
        rows = self.get_rows(viewer, post).filter(user=OuterRef('pk'))
        users = (
            visible_users(viewer)
            .filter(activity_visible_to(viewer, self.visibility_field))
            .annotate(acted_at=Subquery(rows.values('created_at')))
            .filter(acted_at__isnull=False)
        )
        return with_relation(users, viewer)

    def get_serializer_context(self):
        return {}  # relative avatar URLs, as in the rest of the API


class PostLikersView(PostActorsView):
    """Accounts that liked this post (LIKE-02)."""

    visibility_field = 'likes_visibility'

    def get_rows(self, viewer, post):
        return Like.objects.filter(post=post)


class PostRepostersView(PostActorsView):
    """Accounts that reposted this post (REPOST-02)."""

    visibility_field = 'reposts_visibility'

    def get_rows(self, viewer, post):
        return feeds.visible_reposts(viewer).filter(post=post)


class UserLikesView(PostListView):
    """
    The "Likes" tab of a profile (LIKE-03), by date of the like. 403 `hidden_by_owner`
    if the account hides its likes from me.
    """

    permission_classes = [AllowAny]
    pagination_class = ActivityPagination

    def get_posts(self, viewer):
        owner = get_content_owner(viewer, self.kwargs['username'])
        if not can_see_activity(viewer, owner, owner.likes_visibility):
            raise HiddenActivity()
        likes = Like.objects.filter(user=owner, post=OuterRef('pk'))
        return (
            Post.objects.visible_to(viewer)
            .alive()
            .annotate(acted_at=Subquery(likes.values('created_at')))
            .filter(acted_at__isnull=False)
        )


class UserRepostsView(PostListView):
    """
    The "Reposts" tab of a profile (REPOST-02), by date of the repost. 403
    `hidden_by_owner` if the account hides its reposts from me.
    """

    permission_classes = [AllowAny]
    pagination_class = ActivityPagination

    def get_posts(self, viewer):
        owner = get_content_owner(viewer, self.kwargs['username'])
        if not can_see_activity(viewer, owner, owner.reposts_visibility):
            raise HiddenActivity()
        self.owner = with_relation(User.objects.filter(pk=owner.pk), viewer).get()
        reposts = feeds.visible_reposts(viewer).filter(user=owner, post=OuterRef('pk'))
        return Post.objects.annotate(acted_at=Subquery(reposts.values('created_at'))).filter(
            acted_at__isnull=False
        )

    def to_item(self, post):
        return feeds.FeedItem(post, reposted_by=self.owner)
