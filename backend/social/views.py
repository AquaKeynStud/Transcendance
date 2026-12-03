from django.shortcuts import get_object_or_404
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import status
from rest_framework.generics import ListAPIView
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import User
from accounts.selectors import get_profile
from accounts.serializers import PublicProfileSerializer
from core.pagination import CursorPagination

from . import selectors, services
from .serializers import FollowRequestSerializer, UserSummarySerializer


class FollowView(APIView):
    """Follow or unfollow an account. Both answer with its up-to-date profile."""

    permission_classes = [IsAuthenticated]

    @extend_schema(request=None, responses={200: PublicProfileSerializer})
    def post(self, request, username):
        """Follow a public account, or send a request to a private one (SOC-01, SOC-02)."""
        services.follow(request.user, get_profile(request.user, username))
        return self._profile(request, username)

    @extend_schema(request=None, responses={200: PublicProfileSerializer})
    def delete(self, request, username):
        """Unfollow, or cancel a pending request (SOC-02, SOC-04)."""
        services.unfollow(request.user, get_profile(request.user, username))
        return self._profile(request, username)

    def _profile(self, request, username):
        # Read again: the counters and the relation have just changed.
        profile = get_profile(request.user, username)
        return Response(PublicProfileSerializer(profile, context={'viewer': request.user}).data)


class FollowDatePagination(CursorPagination):
    ordering = '-followed_at'


class UserListView(ListAPIView):
    """Base of the paginated lists of accounts, most recent follow first."""

    queryset = User.objects.none()  # only read by the OpenAPI generator
    serializer_class = UserSummarySerializer
    pagination_class = FollowDatePagination

    def get_serializer_context(self):
        # Without `request`, DRF gives relative avatar URLs, as in the rest of the API.
        return {}


class ProfileListView(UserListView):
    """Lists of a profile (SOC-06), hidden with the content of a private account."""

    permission_classes = [AllowAny]

    def get_owner(self):
        return selectors.get_content_owner(self.request.user, self.kwargs['username'])


class FollowersView(ProfileListView):
    """Accounts that follow this user."""

    def get_queryset(self):
        viewer = self.request.user
        return selectors.with_relation(selectors.followers_of(self.get_owner(), viewer), viewer)


class FollowingView(ProfileListView):
    """Accounts this user follows."""

    def get_queryset(self):
        viewer = self.request.user
        return selectors.with_relation(selectors.following_of(self.get_owner(), viewer), viewer)


class FriendsView(ProfileListView):
    """Mutual follows of this user."""

    def get_queryset(self):
        viewer = self.request.user
        return selectors.with_relation(selectors.friends_of(self.get_owner(), viewer), viewer)


class MyFollowRequestsView(UserListView):
    """Requests waiting for my answer (SOC-03)."""

    permission_classes = [IsAuthenticated]
    serializer_class = FollowRequestSerializer

    def get_queryset(self):
        me = self.request.user
        return selectors.with_relation(selectors.follow_requests_of(me), me)


class AnswerFollowRequestView(APIView):
    """Base of accept and reject: 404 if this user has no pending request."""

    permission_classes = [IsAuthenticated]

    def answer(self, request, username, service):
        users = selectors.with_relation(selectors.visible_users(request.user), request.user)
        follower = get_object_or_404(users, username__iexact=username)
        service(request.user, follower)
        follower = users.get(pk=follower.pk)  # `follows_me` may have changed
        return Response(UserSummarySerializer(follower).data)


class AcceptFollowRequestView(AnswerFollowRequestView):
    @extend_schema(request=None, responses={200: UserSummarySerializer})
    def post(self, request, username):
        """Accept a request (SOC-03)."""
        return self.answer(request, username, services.accept_request)


class RejectFollowRequestView(AnswerFollowRequestView):
    @extend_schema(request=None, responses={200: UserSummarySerializer})
    def post(self, request, username):
        """Reject a request (SOC-03). The other user is not told."""
        return self.answer(request, username, services.reject_request)


class MyFollowerView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(responses={204: OpenApiResponse(description='No longer a follower.')})
    def delete(self, request, username):
        """Remove someone from my followers (SOC-05)."""
        follower = get_object_or_404(
            selectors.visible_users(request.user), username__iexact=username
        )
        services.remove_follower(request.user, follower)
        return Response(status=status.HTTP_204_NO_CONTENT)
