import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, apiFetch } from '../api/client';
import './ProfilePage.css';

type Intake = {
  gender: string; birthDate: string; heightCm: string; currentWeightKg: string; activityLevel: string;
  goal: string; targetWeightKg: string;
};
type NumericKey = 'heightCm' | 'currentWeightKg' | 'targetWeightKg';
type Profile = Omit<Intake, NumericKey> & {
  heightCm: number; currentWeightKg: number; targetWeightKg: number; timezone: string;
  /** Both derived by the API from the goal and weight difference (US-03). */
  weeklyRateKg: number; timeframeWeeks: number;
};
const empty: Intake = { gender: '', birthDate: '', heightCm: '', currentWeightKg: '', activityLevel: '', goal: 'maintain', targetWeightKg: '' };
const activities = [['sedentary', 'Sedentary'], ['light', 'Lightly active'], ['moderate', 'Moderately active'], ['very', 'Very active'], ['extra', 'Extra active']];
const goals = [['maintain', 'Maintain'], ['bulk', 'Bulk (gain weight)'], ['cut', 'Cut (lose weight)']];
const BULK_TARGET_ERROR = 'For a bulk goal, your target weight must be greater than your current weight.';
const CUT_TARGET_ERROR = 'For a cut goal, your target weight must be lower than your current weight.';
// US-03: the weekly rate is fixed per direction (mirrors the API's nutrition.WeeklyRate),
// so there is no timeframe input and no pace to get wrong.
const WEEKLY_RATE_KG: Record<string, number> = { bulk: 0.25, cut: -0.5 };

/** Whole weeks to reach the target at the goal's fixed rate, e.g. +2.5 kg at 0.25 kg/week = 10. */
function weeksToTarget(goal: string, current: number, target: number) {
  const rate = WEEKLY_RATE_KG[goal];
  if (!rate) return 0;
  return Math.max(1, Math.ceil(Number((Math.abs(target - current) / Math.abs(rate)).toFixed(6))));
}

/** Weekly rate, e.g. "+0.25 kg/week" or "-0.5 kg/week". */
function formatRate(rate: number) {
  return `${rate > 0 ? '+' : ''}${rate} kg/week`;
}

/** Net weight differential, e.g. "+5 kg" or "-3.5 kg". */
function formatDifferential(current: number, target: number) {
  const diff = Math.round((target - current) * 10) / 10;
  return `${diff > 0 ? '+' : ''}${diff} kg`;
}

function toForm(p: Profile): Intake {
  const changing = p.goal === 'bulk' || p.goal === 'cut';
  return {
    gender: p.gender, birthDate: p.birthDate, heightCm: String(p.heightCm), currentWeightKg: String(p.currentWeightKg), activityLevel: p.activityLevel,
    goal: p.goal || 'maintain', targetWeightKg: changing ? String(p.targetWeightKg) : '',
  };
}

export function ProfilePage() {
  const [form, setForm] = useState<Intake>(empty);
  const [profile, setProfile] = useState<Profile>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState('');
  const [saved, setSaved] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setLoadFailed(false); setMessage('');
    apiFetch<{ profile: Profile }>('/profile', { signal: controller.signal })
      .then(({ profile: p }) => { setProfile(p); setForm(toForm(p)); })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 404 && error.code === 'profile_not_found') return;
        setLoadFailed(true);
        setMessage(error instanceof ApiError && error.status === 401 ? 'Please sign in before completing your profile.' : 'Could not load your profile. Please try again.');
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [attempt]);

  function update(key: keyof Intake, value: string) {
    setForm(current => ({ ...current, [key]: value }));
    // A goal or weight change can resolve the goal-consistency error too.
    setErrors(current => ({ ...current, [key]: '', ...(key === 'goal' || key === 'currentWeightKg' ? { targetWeightKg: '' } : {}) }));
    setSaved(false); setMessage(''); setWarnings([]);
  }

  const changingWeight = form.goal === 'bulk' || form.goal === 'cut';
  const current = Number(form.currentWeightKg), target = Number(form.targetWeightKg);
  const showDifferential = changingWeight && form.currentWeightKg !== '' && form.targetWeightKg !== '' && current > 0 && target > 0;
  // Preview the plan only when the target points the goal's way; otherwise saving explains the problem.
  const showPlan = showDifferential && (form.goal === 'bulk' ? target > current : target < current);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const invalid: Record<string, string> = {};
    if (!['male', 'female'].includes(form.gender)) invalid.gender = 'Select a gender.';
    const birth = new Date(`${form.birthDate}T00:00:00`);
    const today = new Date();
    let age = today.getFullYear() - birth.getFullYear();
    if (today.getMonth() < birth.getMonth() || (today.getMonth() === birth.getMonth() && today.getDate() < birth.getDate())) age--;
    if (!form.birthDate || Number.isNaN(birth.getTime()) || age < 13 || age > 100) invalid.birthDate = 'Enter a birth date for an age between 13 and 100.';
    if (!form.heightCm || Number(form.heightCm) < 100 || Number(form.heightCm) > 250) invalid.heightCm = 'Enter a height between 100 and 250 cm.';
    if (!form.currentWeightKg || current < 30 || current > 300) invalid.currentWeightKg = 'Enter a weight between 30 and 300 kg.';
    if (!activities.some(([value]) => value === form.activityLevel)) invalid.activityLevel = 'Select an activity level.';
    if (!goals.some(([value]) => value === form.goal)) invalid.goal = 'Select a goal.';
    if (changingWeight) {
      if (!form.targetWeightKg || target < 30 || target > 300) invalid.targetWeightKg = 'Enter a target weight between 30 and 300 kg.';
      else if (!invalid.currentWeightKg && form.goal === 'bulk' && target <= current) invalid.targetWeightKg = BULK_TARGET_ERROR;
      else if (!invalid.currentWeightKg && form.goal === 'cut' && target >= current) invalid.targetWeightKg = CUT_TARGET_ERROR;
    }
    setErrors(invalid); setSaved(false); setWarnings([]);
    setMessage(invalid.targetWeightKg === BULK_TARGET_ERROR || invalid.targetWeightKg === CUT_TARGET_ERROR ? invalid.targetWeightKg : '');
    if (Object.keys(invalid).length) return;
    setSaving(true);
    try {
      const result = await apiFetch<{ profile: Profile; warnings?: string[] }>('/profile', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, heightCm: Number(form.heightCm), currentWeightKg: current,
          timezone: profile?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
          targetWeightKg: changingWeight ? target : current }),
      });
      setProfile(result.profile); setForm(toForm(result.profile)); setWarnings(result.warnings ?? []); setSaved(true);
    } catch (error) {
      if (error instanceof ApiError) {
        setErrors(error.fields);
        setMessage(error.status === 401 ? 'Your session has expired. Please sign in again.' : Object.keys(error.fields).length ? 'Please correct the highlighted fields.' : error.message);
      } else setMessage('Could not save your profile. Your entries are still here; please try again.');
    } finally { setSaving(false); }
  }

  const field = (key: keyof Intake, label: string, type: string, extra = {}) => (
    <div className="intake-field"><label htmlFor={key}>{label}</label>
      <input id={key} type={type} value={form[key]} onChange={e => update(key, e.target.value)} aria-invalid={!!errors[key]} aria-describedby={errors[key] ? `${key}-error` : undefined} required {...extra} />
      {errors[key] && <span className="intake-error" id={`${key}-error`}>{errors[key]}</span>}
    </div>
  );
  const select = (key: 'gender' | 'activityLevel' | 'goal', label: string, options: string[][], placeholder = true) => (
    <div className="intake-field"><label htmlFor={key}>{label}</label>
      <select id={key} value={form[key]} onChange={e => update(key, e.target.value)} aria-invalid={!!errors[key]} aria-describedby={errors[key] ? `${key}-error` : undefined} required>
        {placeholder && <option value="">Choose an option</option>}{options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select>
      {errors[key] && <span className="intake-error" id={`${key}-error`}>{errors[key]}</span>}
    </div>
  );
  const savedGoal = profile && (profile.goal === 'bulk' || profile.goal === 'cut')
    ? `Goal confirmed: ${profile.goal === 'bulk' ? 'Bulk' : 'Cut'} to ${profile.targetWeightKg} kg (${formatDifferential(profile.currentWeightKg, profile.targetWeightKg)}) at ${formatRate(profile.weeklyRateKg)}, ~${profile.timeframeWeeks} weeks to target.`
    : 'Goal confirmed: Maintain your current weight.';

  return <section className="intake">
    <h1>Your profile</h1>
    <p className="lead">Tell us about yourself to calculate your daily calorie and macro targets.</p>
    {loading ? <p role="status">Loading your profile…</p> : <>
      {message && <p role="alert" className="intake-error">{message}</p>}
      {loadFailed ? <button onClick={() => setAttempt(n => n + 1)}>Try again</button> :
        <form onSubmit={submit} noValidate>
          <fieldset disabled={saving}>
            <legend>Biometric details</legend>
            <div className="intake-grid">
              {select('gender', 'Gender', [['female', 'Female'], ['male', 'Male']])}
              {field('birthDate', 'Date of birth', 'date')}
              {field('heightCm', 'Height (cm)', 'number', { min: 100, max: 250, step: 'any' })}
              {field('currentWeightKg', 'Current weight (kg)', 'number', { min: 30, max: 300, step: 'any' })}
              {select('activityLevel', 'Activity level', activities)}
            </div>
            <p className="muted">Your age is calculated from your date of birth.</p>
          </fieldset>
          <fieldset disabled={saving}>
            <legend>Goal</legend>
            <div className="intake-grid">
              {select('goal', 'Goal', goals, false)}
              {changingWeight && field('targetWeightKg', 'Target weight (kg)', 'number', { min: 30, max: 300, step: 'any' })}
            </div>
            {showDifferential && !showPlan && <p className="intake-differential" data-testid="weight-differential">Net weight change: <strong>{formatDifferential(current, target)}</strong></p>}
            {showPlan && <div className="goal-plan" data-testid="goal-plan" aria-live="polite">
              <small>Your pace</small>
              <b data-testid="weekly-rate">{formatRate(WEEKLY_RATE_KG[form.goal])}</b>
              <p data-testid="weight-differential">Net weight change: <strong>{formatDifferential(current, target)}</strong>
                {' · '}<strong data-testid="timeframe">~{weeksToTarget(form.goal, current, target)} weeks</strong> to target</p>
              <p>{form.goal === 'bulk' ? 'A lean gain' : 'A steady loss'}, inside the healthy 0.25–0.5 kg/week range. The timeframe follows from your target.</p>
            </div>}
            <button type="submit">{saving ? 'Saving…' : 'Save profile'}</button>
          </fieldset>
          {saved && <div role="status">
            <p>Profile saved. Your calorie and macro targets have been updated.</p>
            <p><strong>{savedGoal}</strong></p>
            {warnings.map(w => <p key={w} className="intake-warning">{w}</p>)}
          </div>}
        </form>}
    </>}
  </section>;
}
