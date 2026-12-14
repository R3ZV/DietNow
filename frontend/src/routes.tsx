import { AuthProvider } from './auth/AuthProvider';
import { Outlet, type RouteObject } from 'react-router-dom';
import { Layout } from './components/Layout';
import { CoachPage } from './pages/CoachPage';
import { FavoritesPage } from './pages/FavoritesPage';
import { SettingsPage } from './pages/SettingsPage';
import { TodayPage } from './pages/TodayPage';
import { OnboardingPage } from './pages/OnboardingPage';
import { LoginPage } from './pages/LoginPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { RegisterPage } from './pages/RegisterPage';
import { TrackerPage } from './pages/TrackerPage';

/** Opt into React Router v7 behaviour now so the later upgrade is a no-op. */
export const routerFutureFlags = {
  v7_relativeSplatPath: true,
  v7_fetcherPersist: true,
  v7_normalizeFormMethod: true,
  v7_partialHydration: true,
  v7_skipActionErrorRevalidation: true,
} as const;

export const providerFutureFlags = { v7_startTransition: true } as const;

/**
 * Auth screens share the session provider but omit the application chrome.
 */
export const routes: RouteObject[] = [
  {
    path: '/',
    element: <AuthProvider><Outlet /></AuthProvider>,
    children: [
      { path: 'onboarding', element: <OnboardingPage /> },
      { path: 'register', element: <RegisterPage /> },
      { path: 'login', element: <LoginPage /> },
      {
        element: <Layout />,
        children: [
          { index: true, element: <TodayPage /> },
          { path: 'tracker', element: <TrackerPage /> },
          { path: 'add', element: <TrackerPage addOnly /> },
          { path: 'favorites', element: <FavoritesPage /> },
          { path: 'chat', element: <CoachPage /> },
          { path: 'profile', element: <SettingsPage /> },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
];
