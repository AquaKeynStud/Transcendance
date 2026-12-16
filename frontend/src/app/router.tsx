import { createBrowserRouter, Navigate } from 'react-router';
import { GuestOnly, RequireAdmin, RequireAuth } from '@/app/guards';
import { AuthLayout } from '@/app/layouts/AuthLayout';
import { RootLayout, type RouteHandle } from '@/app/layouts/RootLayout';
import { AdminLogPage } from '@/features/admin/AdminLogPage';
import { AdminUserPage } from '@/features/admin/AdminUserPage';
import { AdminUsersPage } from '@/features/admin/AdminUsersPage';
import { ForgotPasswordPage } from '@/features/auth/ForgotPasswordPage';
import { LoginPage } from '@/features/auth/LoginPage';
import { ResetPasswordPage } from '@/features/auth/ResetPasswordPage';
import { SignupPage } from '@/features/auth/SignupPage';
import { VerifyEmailPage } from '@/features/auth/VerifyEmailPage';
import { MessagesPage } from '@/features/dm/MessagesPage';
import { FeedPage } from '@/features/feed/FeedPage';
import { NotificationsPage } from '@/features/notifications/NotificationsPage';
import { PostPage } from '@/features/posts/PostPage';
import { ProfilePage } from '@/features/profile/ProfilePage';
import { AccountSettings } from '@/features/settings/AccountSettings';
import { PrivacySettings, SecuritySettings } from '@/features/settings/PrivacySecuritySettings';
import { ProfileSettings } from '@/features/settings/ProfileSettings';
import { SettingsLayout } from '@/features/settings/SettingsLayout';
import { ListsPage } from '@/features/social/ListsPage';
import { RequestsPage } from '@/features/social/RequestsPage';
import { SearchPage } from '@/features/search/SearchPage';
import { DesignSystem } from '@/pages/DesignSystem';
import { NotFound } from '@/pages/NotFound';
import { Placeholder } from '@/pages/Placeholder';

// Écrans de docs/SPEC_FONC.md §7. Chaque Placeholder sera remplacé par la page de sa branche.
export const router = createBrowserRouter([
  {
    element: <AuthLayout />,
    children: [
      {
        element: <GuestOnly />,
        children: [
          { path: 'login', element: <LoginPage /> },
          { path: 'signup', element: <SignupPage /> },
        ],
      },
      { path: 'verify-email', element: <VerifyEmailPage /> },
      { path: 'forgot-password', element: <ForgotPasswordPage /> },
      { path: 'reset-password', element: <ResetPasswordPage /> },
    ],
  },
  {
    element: <RootLayout />,
    children: [
      {
        index: true,
        element: <FeedPage kind="following" />,
        handle: { rail: 'composer' } satisfies RouteHandle,
      },
      {
        path: 'explore',
        element: <FeedPage kind="explore" />,
        handle: { rail: 'composer' } satisfies RouteHandle,
      },
      {
        path: 'posts/:postId',
        element: <PostPage />,
      },
      {
        // Ouverte aux visiteurs : seulement le contenu public (VIS-02).
        path: 'search',
        element: <SearchPage />,
      },
      {
        path: 'u/:username',
        children: [
          { index: true, element: <ProfilePage key="posts" /> },
          { path: 'replies', element: <ProfilePage key="replies" tab="replies" /> },
          { path: 'media', element: <ProfilePage key="media" tab="media" /> },
          { path: 'likes', element: <ProfilePage key="likes" tab="likes" /> },
          { path: 'reposts', element: <ProfilePage key="reposts" tab="reposts" /> },
          { path: 'followers', element: <ListsPage kind="followers" /> },
          { path: 'following', element: <ListsPage kind="following" /> },
          { path: 'friends', element: <ListsPage kind="friends" /> },
        ],
      },
      {
        // Réservé aux users connectés (un visiteur part vers /login?next=…)
        element: <RequireAuth />,
        children: [
          { path: 'requests', element: <RequestsPage /> },
          {
            path: 'messages/:conversationId?',
            element: <MessagesPage />,
            handle: { wide: true, fill: true } satisfies RouteHandle,
          },
          {
            path: 'notifications',
            element: <NotificationsPage />,
          },
          {
            path: 'settings',
            element: <SettingsLayout />,
            handle: { wide: true } satisfies RouteHandle,
            children: [
              { index: true, element: <Navigate to="profile" replace /> },
              { path: 'profile', element: <ProfileSettings /> },
              { path: 'account', element: <AccountSettings /> },
              { path: 'privacy', element: <PrivacySettings /> },
              { path: 'security', element: <SecuritySettings /> },
              {
                path: 'data',
                element: <Placeholder title="Mes données" spec="ACC-08" sprint="S8" />,
              },
              {
                path: 'delete',
                element: <Placeholder title="Supprimer le compte" spec="ACC-09" sprint="S8" />,
              },
            ],
          },
          {
            path: 'admin',
            element: <RequireAdmin />,
            children: [
              { index: true, element: <Navigate to="users" replace /> },
              { path: 'users', element: <AdminUsersPage /> },
              { path: 'users/:username', element: <AdminUserPage /> },
              { path: 'log', element: <AdminLogPage /> },
            ],
          },
        ],
      },
      {
        path: 'privacy',
        element: <Placeholder title="Politique de confidentialité" spec="UI-01" sprint="S8" />,
      },
      {
        path: 'terms',
        element: <Placeholder title="Conditions d’utilisation" spec="UI-02" sprint="S8" />,
      },
      { path: 'design-system', element: <DesignSystem /> },
      { path: '*', element: <NotFound /> },
    ],
  },
]);
