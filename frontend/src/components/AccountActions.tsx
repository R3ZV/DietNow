import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { logout } from '../api/auth';
import { errorMessage } from '../api/client';
import { useAuth } from '../auth/context';

export function AccountActions() {
  const { session, loading, setSession } = useAuth();
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  async function signOut() {
    setPending(true);
    try {
      await logout();
      setSession(null);
      navigate('/login', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      setPending(false);
    }
  }
  if (loading) return null;
  return <section aria-label="Account">
    <h2>Account</h2>
    {session ? <button disabled={pending} onClick={signOut}>Log out</button> : <p><Link to="/login">Log in</Link> · <Link to="/register">Create account</Link></p>}
    {error && <p role="alert" className="status-error">{error}</p>}
  </section>;
}
