"""
Feeds and profile tabs that mix posts and reposts (FEED-01, REPOST-02).

An entry of such a list is a `FeedItem`: a post, and who reposted it if the entry is
a repost. The same post can show up twice: once posted, once reposted.
"""

import base64
import binascii
import json
from dataclasses import dataclass
from datetime import datetime

from django.db.models import F, Q
from rest_framework import exceptions
from rest_framework.response import Response
from rest_framework.utils.urls import replace_query_param

from accounts.models import User
from social.models import Follow
from social.selectors import activity_visible_to, visible_users, with_relation

from .models import Post, Repost

POST, REPOST = 0, 1  # ties on the date: the repost comes first, newest first


@dataclass
class FeedItem:
    post: Post
    reposted_by: User | None = None

    @property
    def key(self):
        """Unique in the list, so the front can use it as a React key."""
        if self.reposted_by is None:
            return f'p{self.post.pk}'
        return f'r{self.post.pk}-{self.reposted_by.pk}'


def visible_reposts(viewer):
    """
    Reposts `viewer` may see (REPOST-02, REPOST-04): the post is still alive and
    visible, its author is still public, and the reposter shows their reposts to
    the viewer (SPEC_FONC §3.2).
    """
    reposters = visible_users(viewer).filter(activity_visible_to(viewer, 'reposts_visibility'))
    posts = Post.objects.visible_to(viewer).alive().filter(author__is_private=False)
    return Repost.objects.filter(user__in=reposters, post__in=posts)


def following_feed(viewer):
    """
    FEED-01: the posts of the accounts the viewer follows and their own, and the
    reposts made by the same accounts (but not of a post by its own author).
    Returns the posts and the reposts; `MergedCursorPagination` sorts them together.
    """
    followed = Follow.objects.filter(follower=viewer, status=Follow.Status.ACCEPTED)
    authors = Q(user=viewer) | Q(user__in=followed.values('followed'))
    reposts = visible_reposts(viewer).filter(authors).exclude(post__author=F('user'))
    return Post.objects.following_feed(viewer), reposts


class MergedCursorPagination:
    """
    Cursor pagination over posts and reposts sorted together, newest first.

    The cursor is the last entry shown: (date, kind, id). The next page holds the
    entries strictly before it in the order (date, kind, id) descending, so that two
    entries with the same date are neither skipped nor repeated. Only `next` is given:
    the lists are read while scrolling down. Response as `core.pagination`.
    """

    page_size = 20
    max_page_size = 100
    cursor_query_param = 'cursor'
    page_size_query_param = 'page_size'

    def paginate(self, request, posts, reposts):
        """The entries of the requested page, as (date, kind, id, object)."""
        self.request = request
        size = self._page_size(request)
        cursor = self._decode(request.query_params.get(self.cursor_query_param))
        if cursor is not None:
            posts = posts.filter(self._before(cursor, POST, 'created_at'))
            reposts = reposts.filter(self._before(cursor, REPOST, 'created_at'))

        # size + 1 from each side: enough to know whether there is a next page.
        rows = [
            (post.created_at, POST, post.pk, post)
            for post in posts.order_by('-created_at', '-pk')[: size + 1]
        ] + [
            (repost.created_at, REPOST, repost.pk, repost)
            for repost in reposts.order_by('-created_at', '-pk')[: size + 1]
        ]
        rows.sort(key=lambda row: row[:3], reverse=True)
        self.has_next = len(rows) > size
        self.page = rows[:size]
        return self.page

    def get_next_link(self):
        if not self.has_next:
            return None
        date, kind, pk, _obj = self.page[-1]
        url = self.request.build_absolute_uri()
        return replace_query_param(url, self.cursor_query_param, self._encode(date, kind, pk))

    def get_paginated_response(self, data):
        return Response({'next': self.get_next_link(), 'previous': None, 'results': data})

    def get_paginated_response_schema(self, schema):
        return {
            'type': 'object',
            'required': ['results'],
            'properties': {
                'next': {'type': 'string', 'nullable': True, 'format': 'uri'},
                'previous': {'type': 'string', 'nullable': True, 'format': 'uri'},
                'results': schema,
            },
        }

    def get_schema_operation_parameters(self, view):
        return [
            {
                'name': self.cursor_query_param,
                'in': 'query',
                'required': False,
                'description': 'The cursor of the page, from `next`.',
                'schema': {'type': 'string'},
            },
            {
                'name': self.page_size_query_param,
                'in': 'query',
                'required': False,
                'description': f'Entries per page, {self.max_page_size} at most.',
                'schema': {'type': 'integer'},
            },
        ]

    def _page_size(self, request):
        try:
            size = int(request.query_params[self.page_size_query_param])
        except (KeyError, ValueError):
            return self.page_size
        return min(size, self.max_page_size) if size > 0 else self.page_size

    @staticmethod
    def _before(cursor, kind, field):
        """Rows of `kind` that come after the cursor in the list, as a filter."""
        date, cursor_kind, pk = cursor
        same_date = Q(**{field: date})
        if kind < cursor_kind:
            tie = same_date
        elif kind == cursor_kind:
            tie = same_date & Q(pk__lt=pk)
        else:
            tie = Q(pk__in=[])
        return Q(**{f'{field}__lt': date}) | tie

    @staticmethod
    def _encode(date, kind, pk):
        raw = json.dumps([date.isoformat(), kind, pk]).encode()
        return base64.urlsafe_b64encode(raw).decode()

    def _decode(self, value):
        if not value:
            return None
        try:
            date, kind, pk = json.loads(base64.urlsafe_b64decode(value.encode()))
            date = datetime.fromisoformat(date)
            if kind not in (POST, REPOST) or not isinstance(pk, int) or date.tzinfo is None:
                raise ValueError
        except (ValueError, TypeError, binascii.Error, json.JSONDecodeError):
            raise exceptions.NotFound('Invalid cursor.') from None
        return date, kind, pk


def load_items(viewer, rows):
    """
    Turn the rows of a page into FeedItems ready for FeedItemSerializer, in a fixed
    number of queries: the posts with `for_display()`, the reposters with their relation.
    """
    reposts = [obj for _date, kind, _pk, obj in rows if kind == REPOST]
    post_ids = {obj.pk for _d, kind, _p, obj in rows if kind == POST}
    post_ids |= {repost.post_id for repost in reposts}
    posts = Post.objects.filter(pk__in=post_ids).for_display(viewer).in_bulk()
    users = with_relation(User.objects.all(), viewer).in_bulk({r.user_id for r in reposts})

    return [
        FeedItem(posts[obj.pk])
        if kind == POST
        else FeedItem(posts[obj.post_id], reposted_by=users[obj.user_id])
        for _date, kind, _pk, obj in rows
    ]
