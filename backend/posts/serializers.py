from drf_spectacular.utils import extend_schema_field, inline_serializer
from rest_framework import serializers

from social.serializers import UserSummarySerializer

from .models import Post


class PostWriteSerializer(serializers.Serializer):
    """Input to create (POST-01) or edit (POST-06, partial) a post. Spaces around are trimmed."""

    title = serializers.CharField(min_length=3, max_length=120)
    content = serializers.CharField(max_length=500, allow_blank=True, default='')


class PostSerializer(serializers.ModelSerializer):
    """A post as `viewer` sees it. Needs a post from `Post.objects.for_display(viewer)`."""

    author = UserSummarySerializer(read_only=True, allow_null=True)
    title = serializers.CharField(read_only=True, allow_null=True)
    media = serializers.SerializerMethodField()
    mentions = serializers.SerializerMethodField()
    parent = serializers.SerializerMethodField()
    deleted = serializers.SerializerMethodField()
    replies_count = serializers.IntegerField(read_only=True)
    likes_count = serializers.IntegerField(read_only=True)
    reposts_count = serializers.IntegerField(read_only=True)
    liked = serializers.BooleanField(read_only=True)
    reposted = serializers.BooleanField(read_only=True)

    class Meta:
        model = Post
        fields = [
            'id',
            'author',
            'title',
            'content',
            'media',
            'mentions',
            'parent',
            'created_at',
            'edited_at',
            'deleted',
            'replies_count',
            'likes_count',
            'reposts_count',
            'liked',
            'reposted',
        ]
        read_only_fields = fields

    def get_media(self, post) -> list[dict]:
        return []  # Always empty until the media app exists (POST-02).

    def get_mentions(self, post) -> list[str]:
        return [mention.user.username for mention in post.mentions.all()]

    @extend_schema_field(
        inline_serializer(
            'PostParent',
            fields={
                'id': serializers.IntegerField(),
                'author_username': serializers.CharField(allow_null=True),
            },
            allow_null=True,
        )
    )
    def get_parent(self, post):
        if post.parent_id is None:
            return None
        return {'id': post.parent_id, 'author_username': post.parent_username}

    @extend_schema_field(serializers.ChoiceField(choices=['author', 'moderation'], allow_null=True))
    def get_deleted(self, post):
        """Who deleted the post; null for a live one."""
        if not post.is_deleted:
            return None
        return 'moderation' if post.deleted_by_admin else 'author'

    def to_representation(self, post):
        data = super().to_representation(post)
        data['title'] = data['title'] or None  # replies have no title
        if post.is_deleted:
            # Only the trace is left: neither author nor content (SPEC_FONC §4.4.1).
            data.update(author=None, title=None, content='', mentions=[], edited_at=None)
        return data


class FeedItemSerializer(serializers.Serializer):
    """
    An entry of a feed or a profile tab. A repost will be another entry for the same
    post, hence the `key`, unique in the list.
    """

    key = serializers.SerializerMethodField()
    post = PostSerializer(source='*', read_only=True)
    reposted_by = serializers.SerializerMethodField()

    def get_key(self, post) -> str:
        return f'p{post.pk}'

    @extend_schema_field(UserSummarySerializer(allow_null=True))
    def get_reposted_by(self, post):
        return None  # Always null until reposts are in the feeds (REPOST-02).
