import { AuthProvider } from './auth/AuthProvider';
import { Outlet, type RouteObject } from 'react-router-dom';
import { Layout } from './components/Layout';
import { ProfilePage } from './pages/ProfilePage';
import { HomePage } from './pages/HomePage';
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
          { index: true, element: <HomePage /> },
          { path: 'tracker', element: <TrackerPage /> },
          {
            path: 'chat',
            element: (
              <PlaceholderPage
                title="AI Nutritionist"
                description="Chat about food, get recipes from what's in your fridge, and save favorites."
              />
            ),
          },
          { path: 'profile', element: <ProfilePage /> },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
];
