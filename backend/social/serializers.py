from rest_framework import serializers

from accounts.models import User
from accounts.serializers import RelationSerializer


class UserSummarySerializer(RelationSerializer):
    """An account in a list. Needs `social.selectors.with_relation()` on the queryset."""

    class Meta:
        model = User
        fields = [
            'id',
            'username',
            'display_name',
            'avatar',
            'bio',
            'is_private',
            'relation',
            'follows_me',
        ]
        read_only_fields = fields


class FollowRequestSerializer(serializers.Serializer):
    """A pending request: who asks, and since when."""

    user = UserSummarySerializer(source='*', read_only=True)
    created_at = serializers.DateTimeField(source='followed_at', read_only=True)
