import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { ApiError, apiFetch } from '../api/client';
import { useAuth } from '../auth/context';
import { AccountActions } from '../components/AccountActions';
import { ProfilePage } from './ProfilePage';
import {
  activities, browserTimezone, deduceGoal, goalLabels, targetWeightError, timeframeError, validateBiometrics, type Profile,
} from './profileForm';
import './SettingsPage.css';

type Form = { gender: string; birthDate: string; heightCm: string; currentWeightKg: string; activityLevel: string; targetWeightKg: string; timeframeWeeks: string };
type Load = { state: 'loading' } | { state: 'ready'; profile: Profile } | { state: 'onboarding' } | { state: 'error' };

const kcal = (n: number | undefined) => `${Math.round(n ?? 0).toLocaleString('en-US')} kcal`;

function toForm(p: Profile): Form {
  return {
    gender: p.gender, birthDate: p.birthDate, heightCm: String(p.heightCm), currentWeightKg: String(p.currentWeightKg),
    activityLevel: p.activityLevel, targetWeightKg: String(p.targetWeightKg || p.currentWeightKg),
    timeframeWeeks: p.timeframeWeeks > 0 ? String(p.timeframeWeeks) : '',
  };
}

/** Signed weekly pace, e.g. "+0.27 kg/week"; "0 kg/week" for maintenance. */
function formatRate(rate: number) {
  const r = Math.round(rate * 100) / 100;
  return r === 0 ? '0 kg/week' : `${r > 0 ? '+' : ''}${r.toFixed(2)} kg/week`;
}

/**
 * Settings (US-20, mock section 5): every onboarding value is editable and a
 * save recalculates TDEE and the daily budget on the server. The goal is never
 * chosen here; it follows from current vs target weight (US-02). Users without
 * a profile, or without a session, get the onboarding intake instead.
 */
export function SettingsPage() {
  const { session } = useAuth();
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoad({ state: 'loading' });
    apiFetch<{ profile: Profile }>('/profile', { signal: controller.signal })
      .then(({ profile }) => setLoad({ state: 'ready', profile }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const onboarding = error instanceof ApiError && (error.status === 401 || error.code === 'profile_not_found');
        setLoad({ state: onboarding ? 'onboarding' : 'error' });
      });
    return () => controller.abort();
  }, [attempt]);

  if (load.state === 'onboarding') return <><ProfilePage /><AccountActions /></>;
  return <section className="settings">
    <div className="day-nav"><h1>Settings</h1></div>
    {session && <p className="settings-email">{session.user.email}</p>}
    {load.state === 'loading' && <p role="status">Loading your settings…</p>}
    {load.state === 'error' && <>
      <p role="alert" className="status-error">Could not load your settings. Please try again.</p>
      <button type="button" onClick={() => setAttempt(n => n + 1)}>Try again</button>
    </>}
    {load.state === 'ready' && <SettingsForm initial={load.profile} />}
    <AccountActions />
  </section>;
}

function SettingsForm({ initial }: { initial: Profile }) {
  const [saved, setSaved] = useState(initial);
  const [form, setForm] = useState(() => toForm(initial));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ text: string; warnings: string[] }>();
  const [failure, setFailure] = useState('');

  const current = Number(form.currentWeightKg), target = Number(form.targetWeightKg);
  const weightsValid = !validateBiometrics(form).currentWeightKg && !targetWeightError(form.targetWeightKg);
  const goal = weightsValid ? deduceGoal(current, target) : (saved.goal as keyof typeof goalLabels);
  const changing = goal !== 'maintain';
  const weeks = Number(form.timeframeWeeks);
  const rate = changing && weightsValid && !timeframeError(form.timeframeWeeks) ? (target - current) / weeks : changing ? NaN : 0;
  const dirty = JSON.stringify(form) !== JSON.stringify(toForm(saved));

  function update(key: keyof Form, value: string) {
    setForm(f => ({ ...f, [key]: value }));
    setErrors(e => ({ ...e, [key]: '' }));
    setNotice(undefined); setFailure('');
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const invalid = validateBiometrics(form);
    const targetError = targetWeightError(form.targetWeightKg);
    if (targetError) invalid.targetWeightKg = targetError;
    if (changing && timeframeError(form.timeframeWeeks)) invalid.timeframeWeeks = timeframeError(form.timeframeWeeks);
    setErrors(invalid); setNotice(undefined); setFailure('');
    if (Object.keys(invalid).length) return;

    setSaving(true);
    try {
      // No goal: the server deduces it from the weights, like the preview above.
      const result = await apiFetch<{ profile: Profile; warnings?: string[] }>('/profile', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gender: form.gender, birthDate: form.birthDate, heightCm: Number(form.heightCm), currentWeightKg: current,
          activityLevel: form.activityLevel, targetWeightKg: target, timeframeWeeks: changing ? weeks : 0,
          timezone: saved.timezone || browserTimezone(),
        }),
      });
      const before = saved.targetCalories, after = result.profile.targetCalories;
      setSaved(result.profile); setForm(toForm(result.profile));
      setNotice({
        text: before === after ? `Plan recalculated. Daily budget: ${kcal(after)}.` : `Plan recalculated. Daily budget: ${Math.round(before ?? 0).toLocaleString('en-US')} → ${kcal(after)}.`,
        warnings: result.warnings ?? [],
      });
    } catch (error) {
      if (error instanceof ApiError) {
        setErrors(error.fields);
        setFailure(error.status === 401 ? 'Your session has expired. Please sign in again.' : Object.keys(error.fields).length ? 'Please correct the highlighted fields.' : error.message);
      } else setFailure('Could not save your settings. Your changes are still here; please try again.');
    } finally { setSaving(false); }
  }

  const row = (key: keyof Form, label: string, control: ReactNode) => <div className="set-row">
    <label htmlFor={key}>{label}</label>
    {control}
    {errors[key] && <span className="set-error" id={`${key}-error`}>{errors[key]}</span>}
  </div>;
  const a11y = (key: keyof Form) => ({ id: key, 'aria-invalid': !!errors[key], 'aria-describedby': errors[key] ? `${key}-error` : undefined });
  const input = (key: keyof Form, label: string, type: string, extra = {}) => row(key, label,
    <input type={type} inputMode={type === 'number' ? 'decimal' : undefined} value={form[key]} onChange={e => update(key, e.target.value)} {...a11y(key)} {...extra} />);
  const select = (key: keyof Form, label: string, options: string[][]) => row(key, label,
    <select value={form[key]} onChange={e => update(key, e.target.value)} {...a11y(key)}>
      {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
    </select>);
  const readOnly = (label: string, testId: string, value: string, hint?: string) => <div className="set-row set-row-static">
    <span className="set-label">{label}{hint && <small>{hint}</small>}</span>
    <span className="set-value" data-testid={testId}>{value}</span>
  </div>;

  return <form onSubmit={submit} noValidate>
    <fieldset className="settings-group" disabled={saving}>
      <legend>Profile</legend>
      {select('gender', 'Gender', [['female', 'Female'], ['male', 'Male']])}
      {input('birthDate', 'Birthday', 'date')}
      {input('heightCm', 'Height (cm)', 'number', { min: 100, max: 250, step: 'any' })}
      {input('currentWeightKg', 'Weight (kg)', 'number', { min: 30, max: 300, step: 'any' })}
      {select('activityLevel', 'Activity level', activities)}
    </fieldset>

    <fieldset className="settings-group" disabled={saving}>
      <legend>Goal &amp; plan</legend>
      {readOnly('Goal', 'deduced-goal', goalLabels[goal] ?? goal, 'Set by your target weight')}
      {input('targetWeightKg', 'Target weight (kg)', 'number', { min: 30, max: 300, step: 'any' })}
      {changing && input('timeframeWeeks', 'Timeframe (weeks)', 'number', { min: 1, max: 104, step: 1 })}
      {readOnly('Weekly rate', 'weekly-rate', Number.isNaN(rate) ? '—' : formatRate(rate))}
      {readOnly('Daily budget', 'daily-budget', kcal(saved.targetCalories), dirty ? 'Updates when you save' : undefined)}
    </fieldset>

    <p className="settings-note">Changing profile values recalculates your plan.</p>
    {failure && <p role="alert" className="status-error">{failure}</p>}
    {notice && <div role="status" className="settings-saved">
      <p>{notice.text}</p>
      {notice.warnings.map(w => <p key={w} className="settings-warning">{w}</p>)}
    </div>}
    <button type="submit" className="btn-primary" disabled={saving || !dirty}>{saving ? 'Saving…' : 'Save changes'}</button>
  </form>;
}
