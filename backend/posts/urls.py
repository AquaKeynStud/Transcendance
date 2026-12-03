from django.urls import path

from . import views

urlpatterns = [
    path('posts/', views.PostCreateView.as_view(), name='post-create'),
    path('posts/<int:post_id>/', views.PostDetailView.as_view(), name='post-detail'),
    path('feed/explore/', views.ExploreFeedView.as_view(), name='feed-explore'),
    path('feed/following/', views.FollowingFeedView.as_view(), name='feed-following'),
    path('users/<str:username>/posts/', views.UserPostsView.as_view(), name='user-posts'),
    path('users/<str:username>/replies/', views.UserRepliesView.as_view(), name='user-replies'),
]
