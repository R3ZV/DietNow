import { AuthProvider } from './auth/AuthProvider';
import { Outlet, type RouteObject } from 'react-router-dom';
import { AccountActions } from './components/AccountActions';
import { Layout } from './components/Layout';
import { ProfilePage } from './pages/ProfilePage';
import { TodayPage } from './pages/TodayPage';
import { LoginPage } from './pages/LoginPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { PlaceholderPage } from './pages/PlaceholderPage';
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
 * Feature tasks replace the placeholder pages with real implementations.
 */
export const routes: RouteObject[] = [
  {
    path: '/',
    element: <AuthProvider><Outlet /></AuthProvider>,
    children: [
      { path: 'register', element: <RegisterPage /> },
      { path: 'login', element: <LoginPage /> },
      {
        element: <Layout />,
        children: [
          { index: true, element: <TodayPage /> },
          { path: 'tracker', element: <TrackerPage /> },
          { path: 'add', element: <TrackerPage addOnly /> },
          { path: 'favorites', element: <PlaceholderPage title="Favorites" description="Your saved meals and foods." /> },
          {
            path: 'chat',
            element: (
              <PlaceholderPage
                title="Coach"
                description="Chat about food, get recipes from what's in your fridge, and save favorites."
              />
            ),
          },
          { path: 'profile', element: <><ProfilePage /><AccountActions /></> },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
];
