from django.shortcuts import get_object_or_404
from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.generics import ListAPIView
from rest_framework.permissions import AllowAny, IsAuthenticated, IsAuthenticatedOrReadOnly
from rest_framework.response import Response
from rest_framework.views import APIView

from social.selectors import get_content_owner

from . import services
from .models import Post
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

    def get_serializer_context(self):
        # Without `request`, DRF gives relative avatar URLs, as in the rest of the API.
        return {}


class ExploreFeedView(PostListView):
    """Recent posts of the public accounts, visitors included (FEED-02)."""

    permission_classes = [AllowAny]

    def get_posts(self, viewer):
        return Post.objects.explore_feed(viewer)


class FollowingFeedView(PostListView):
    """Posts of the accounts I follow, and mine (FEED-01)."""

    permission_classes = [IsAuthenticated]

    def get_posts(self, viewer):
        return Post.objects.following_feed(viewer)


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
