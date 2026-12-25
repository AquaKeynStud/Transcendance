from django.urls import path

from . import views

urlpatterns = [
    path(
        'users/me/follow-requests/', views.MyFollowRequestsView.as_view(), name='my-follow-requests'
    ),
    path(
        'users/me/follow-requests/<str:username>/accept/',
        views.AcceptFollowRequestView.as_view(),
        name='accept-follow-request',
    ),
    path(
        'users/me/follow-requests/<str:username>/reject/',
        views.RejectFollowRequestView.as_view(),
        name='reject-follow-request',
    ),
    path('users/me/followers/<str:username>/', views.MyFollowerView.as_view(), name='my-follower'),
    path('users/<str:username>/follow/', views.FollowView.as_view(), name='follow'),
    path('users/<str:username>/followers/', views.FollowersView.as_view(), name='followers'),
    path('users/<str:username>/following/', views.FollowingView.as_view(), name='following'),
    path('users/<str:username>/friends/', views.FriendsView.as_view(), name='friends'),
]
