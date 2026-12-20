from django.contrib.auth import password_validation
from django.core.exceptions import ValidationError as DjangoValidationError
from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from social.models import Follow
from social.selectors import can_see_activity, can_see_content, friends_of

from .models import User, username_validator


class MeSerializer(serializers.ModelSerializer):
    """The logged-in user's own account, as returned by login, register and /me."""

    class Meta:
        model = User
        fields = [
            'id',
            'username',
            'email',
            'display_name',
            'bio',
            'avatar',
            'role',
            'is_private',
            'likes_visibility',
            'reposts_visibility',
            'date_joined',
        ]
        read_only_fields = fields


class RegisterSerializer(serializers.Serializer):
    """
    Input of the sign-up form (AUTH-01).

    Uniqueness of the username and email is not checked here: the service does
    it case-insensitively and answers 409, as the spec requires (SPEC_TECH §3).
    """

    username = serializers.CharField(max_length=20, validators=[username_validator])
    email = serializers.EmailField(max_length=254)
    password = serializers.CharField(write_only=True, trim_whitespace=False)
    password_confirm = serializers.CharField(write_only=True, trim_whitespace=False)
    accept_terms = serializers.BooleanField()

    def validate_accept_terms(self, value):
        if not value:
            raise serializers.ValidationError(
                'You must accept the terms of service and the privacy policy.'
            )
        return value

    def validate(self, attrs):
        if attrs['password'] != attrs['password_confirm']:
            raise serializers.ValidationError({'password_confirm': ['Passwords do not match.']})
        # Django's validators (length, common passwords, similarity to the username...).
        candidate = User(username=attrs['username'], email=attrs['email'])
        try:
            password_validation.validate_password(attrs['password'], user=candidate)
        except DjangoValidationError as exc:
            raise serializers.ValidationError({'password': list(exc.messages)}) from exc
        return attrs


class LoginSerializer(serializers.Serializer):
    """Input of the login form (AUTH-02): a username or an email, and a password."""

    login = serializers.CharField(max_length=254)
    password = serializers.CharField(write_only=True, trim_whitespace=False)


class RelationSerializer(serializers.ModelSerializer):
    """
    Base of the serializers that show an account to another one. The values come
    from `social.selectors.with_relation()`.
    """

    relation = serializers.SerializerMethodField()
    follows_me = serializers.BooleanField(read_only=True)

    @extend_schema_field(serializers.ChoiceField(choices=['none', 'following', 'requested']))
    def get_relation(self, user):
        """What the viewer is to this user: not following, following, or waiting for an answer."""
        return {
            Follow.Status.ACCEPTED: 'following',
            Follow.Status.PENDING: 'requested',
        }.get(user.viewer_follow_status, 'none')


class PublicProfileSerializer(RelationSerializer):
    """
    Profile header (ACC-01), visible to everyone, visitors included, even for a
    private account (SPEC_FONC §3.1). Needs a user from `accounts.selectors.get_profile()`
    and the `viewer` in the context.
    """

    post_count = serializers.IntegerField(read_only=True)
    follower_count = serializers.IntegerField(read_only=True)
    following_count = serializers.IntegerField(read_only=True)
    friend_count = serializers.SerializerMethodField()
    can_see_content = serializers.SerializerMethodField()
    can_see_likes = serializers.SerializerMethodField()
    can_see_reposts = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = [
            'username',
            'display_name',
            'bio',
            'avatar',
            'is_private',
            'date_joined',
            'post_count',
            'follower_count',
            'following_count',
            'friend_count',
            'relation',
            'follows_me',
            'can_see_content',
            'can_see_likes',
            'can_see_reposts',
        ]
        read_only_fields = fields

    def get_friend_count(self, user) -> int:
        return friends_of(user, self.context['viewer']).count()

    def get_can_see_content(self, user) -> bool:
        """False: the front shows "this account is private" instead of the tabs."""
        return can_see_content(self.context['viewer'], user)

    def get_can_see_likes(self, user) -> bool:
        """False: the "Likes" tab answers 403 (SPEC_FONC §3.2)."""
        return can_see_activity(self.context['viewer'], user, user.likes_visibility)

    def get_can_see_reposts(self, user) -> bool:
        """False: the "Reposts" tab answers 403 (SPEC_FONC §3.2)."""
        return can_see_activity(self.context['viewer'], user, user.reposts_visibility)


class EmailChangeSerializer(serializers.Serializer):
    """New email (ACC-05). The current password is required to change it."""

    email = serializers.EmailField(max_length=254)
    current_password = serializers.CharField(write_only=True, trim_whitespace=False)


class PasswordChangeSerializer(serializers.Serializer):
    """New password (ACC-05), checked like at sign-up. Needs the user in the context."""

    current_password = serializers.CharField(write_only=True, trim_whitespace=False)
    new_password = serializers.CharField(write_only=True, trim_whitespace=False)
    new_password_confirm = serializers.CharField(write_only=True, trim_whitespace=False)

    def validate(self, attrs):
        if attrs['new_password'] != attrs['new_password_confirm']:
            raise serializers.ValidationError({'new_password_confirm': ['Passwords do not match.']})
        try:
            password_validation.validate_password(attrs['new_password'], user=self.context['user'])
        except DjangoValidationError as exc:
            raise serializers.ValidationError({'new_password': list(exc.messages)}) from exc
        return attrs


class AccountDeleteSerializer(serializers.Serializer):
    """Account deletion (ACC-09): the password is typed again to confirm."""

    password = serializers.CharField(write_only=True, trim_whitespace=False)


class AvatarUploadSerializer(serializers.Serializer):
    """Multipart upload of a new avatar. Format and size are checked by accounts.avatars."""

    avatar = serializers.FileField()


class ProfileUpdateSerializer(serializers.ModelSerializer):
    """
    Editable part of the own account (ACC-03, ACC-05, ACC-06). Every field is
    optional (PATCH). Username uniqueness is checked by the service (409).
    """

    username = serializers.CharField(max_length=20, validators=[username_validator])

    class Meta:
        model = User
        fields = [
            'username',
            'display_name',
            'bio',
            'is_private',
            'likes_visibility',
            'reposts_visibility',
        ]
