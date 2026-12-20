from django.urls import path

from . import views

urlpatterns = [
    path('posts/', views.PostCreateView.as_view(), name='post-create'),
    path('posts/<int:post_id>/', views.PostDetailView.as_view(), name='post-detail'),
    path('posts/<int:post_id>/like/', views.LikeView.as_view(), name='post-like'),
    path('posts/<int:post_id>/repost/', views.RepostView.as_view(), name='post-repost'),
    path('posts/<int:post_id>/likes/', views.PostLikersView.as_view(), name='post-likes'),
    path('posts/<int:post_id>/reposts/', views.PostRepostersView.as_view(), name='post-reposts'),
    path('feed/explore/', views.ExploreFeedView.as_view(), name='feed-explore'),
    path('feed/following/', views.FollowingFeedView.as_view(), name='feed-following'),
    path('users/<str:username>/posts/', views.UserPostsView.as_view(), name='user-posts'),
    path('users/<str:username>/replies/', views.UserRepliesView.as_view(), name='user-replies'),
    path('users/<str:username>/likes/', views.UserLikesView.as_view(), name='user-likes'),
    path('users/<str:username>/reposts/', views.UserRepostsView.as_view(), name='user-reposts'),
]
