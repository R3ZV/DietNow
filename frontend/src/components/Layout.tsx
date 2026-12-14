import { useAuth } from '../auth/context';
import { Navigate, NavLink, Outlet, useLocation } from 'react-router-dom';

const tabs = [
  { to: '/', label: 'Stats', icon: 'M3 20h18M6 17v-6m6 6V4m6 13V8' },
  { to: '/chat', label: 'Coach', icon: 'M4 5h16v11H8l-4 4z' },
  { to: '/add', label: 'Add food', icon: 'M12 5v14M5 12h14' },
  { to: '/favorites', label: 'Favorites', icon: 'M12 21C7 17 3 13.5 3 9.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 9 2.5C21 13.5 17 17 12 21Z' },
  { to: '/profile', label: 'Settings', icon: 'm9 3 .6-1h4.8l.6 3 2 .9 2.6-.9 2 3.5-2 2v3l2 2-2 3.5-2.6-.9-2 .9-.6 3H9.6L9 19l-2-.9-2.6.9-2-3.5 2-2v-3l-2-2 2-3.5L7 6l2-1z M15 12a3 3 0 1 0-6 0 3 3 0 0 0 6 0Z' },
];

export function Layout() {
  const { pathname } = useLocation();
  const { session, loading } = useAuth();
  if (loading) return <main><p role="status">Loading…</p></main>;
  if (session?.needsOnboarding) return <Navigate to="/onboarding" replace />;
  return (
    <div className="app-shell">
      <main className="app-main" key={pathname}><Outlet /></main>
      <nav className="tab-bar" aria-label="Main">
        {tabs.map(({ to, label, icon }) => (
          <NavLink key={to} to={to} end className={to === '/add' ? 'tab tab-add' : 'tab'} aria-label={label}>
            <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={icon} /></svg>
            {to !== '/add' && label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
