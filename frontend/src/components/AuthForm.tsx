import { useState, type FormEvent } from 'react';
import './AuthForm.css';
import { Navigate, NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/context';
import type { AuthResponse, Credentials } from '../api/auth';
import { errorMessage } from '../api/client';

interface AuthFormProps {
  submitLabel: string;
  /** Tells password managers whether to suggest a new password or fill the saved one. */
  passwordAutoComplete: 'new-password' | 'current-password';
  /** Returns a message to show instead of submitting, or null when the input is acceptable. */
  validate?: (credentials: Credentials) => string | null;
  /** The API call to make; it starts the session on success. */
  submit: (credentials: Credentials) => Promise<AuthResponse>;
}

/**
 * Email + password form shared by the login and registration pages (US-19).
 * On success it opens the daily tracker; on failure it shows why.
 */
export function AuthForm({ submitLabel, passwordAutoComplete, validate, submit }: AuthFormProps) {
  const navigate = useNavigate();
  const { session, setSession } = useAuth();
  const [email, setEmail] = useState('');
  const [startingWeight, setStartingWeight] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const invalid = validate?.({ email, password }) ?? null;
    if (invalid) {
      setError(invalid);
      return;
    }
    setError(null);
    setPending(true);
    try {
      setSession(await submit({ email, password, ...(startingWeight && passwordAutoComplete === 'new-password' ? { startingWeightKg: Number(startingWeight) } : {}) }));
      navigate('/tracker');
    } catch (err) {
      setError(errorMessage(err));
      setPending(false);
    }
  }

  if (session) return <Navigate to="/tracker" replace />;

  return (
    <main className="auth-screen">
      <div className="auth-content">
        <header className="auth-hero">
          <span aria-hidden="true">🥗</span>
          <h1>DietNow</h1>
          <p>Intelligent nutrition &amp; weight tracking</p>
        </header>
        <nav className="auth-switch" aria-label="Account access">
          <NavLink to="/register">Register</NavLink>
          <NavLink to="/login">Log in</NavLink>
        </nav>
        <form className="auth-fields" aria-label={submitLabel} onSubmit={handleSubmit}>
        <label>
          Email
          <input
            type="email"
            placeholder="you@example.com"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <label>
          {passwordAutoComplete === 'new-password' ? 'Choose a password' : 'Password'}
          <input
            type="password"
            placeholder={passwordAutoComplete === 'new-password' ? 'at least 8 characters' : '••••••••'}
            autoComplete={passwordAutoComplete}
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {passwordAutoComplete === 'new-password' && <label>
          Starting weight (kg, optional)
          <input type="number" min="30" max="300" step="0.1" value={startingWeight}
            onChange={event => setStartingWeight(event.target.value)} />
          <small>Sets the baseline on your weight chart.</small>
        </label>}
        {error && (
          <p role="alert" className="status-error">
            {error}
          </p>
        )}
        <button type="submit" disabled={pending}>
          {submitLabel}
        </button>
        </form>
      </div>
    </main>
  );
}
