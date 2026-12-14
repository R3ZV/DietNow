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
  // Signed in: the mock's full-width red button (section 5), no heading.
  return <section aria-label="Account">
    {session ? <button type="button" className="btn-danger" disabled={pending} onClick={signOut}>Log out</button> : <>
      <h2>Account</h2>
      <p><Link to="/login">Log in</Link> · <Link to="/register">Create account</Link></p>
    </>}
    {error && <p role="alert" className="status-error">{error}</p>}
  </section>;
}
