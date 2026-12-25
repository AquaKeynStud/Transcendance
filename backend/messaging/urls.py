from django.urls import re_path

from . import views

# Le `/` final est facultatif : le back en met un, le front (front/feat/dm-ui) non.
ID = r'(?P<pk>[0-9]{1,18})'

urlpatterns = [
    re_path(r'^conversations/?$', views.ConversationListView.as_view(), name='conversations'),
    re_path(r'^conversations/unread/?$', views.UnreadView.as_view(), name='dm-unread'),
    re_path(rf'^conversations/{ID}/?$', views.ConversationDetailView.as_view(), name='dm-detail'),
    re_path(rf'^conversations/{ID}/messages/?$', views.MessageListView.as_view(), name='dm-list'),
    re_path(rf'^conversations/{ID}/read/?$', views.ReadView.as_view(), name='dm-read'),
    re_path(rf'^conversations/{ID}/accept/?$', views.AcceptView.as_view(), name='dm-accept'),
]
