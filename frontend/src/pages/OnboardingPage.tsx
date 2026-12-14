import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { ApiError, apiFetch, errorMessage } from '../api/client';
import { useAuth } from '../auth/context';
import {
  browserTimezone, deduceGoal, dietPresets, formatRate, goalLabels, parseBirthday, targetWeightError,
  validateBiometrics, weeksToTarget, WEEKLY_RATE_KG,
} from './profileForm';
import './OnboardingPage.css';

const initial = {
  gender: '', birthDate: '', heightCm: '180', currentWeightKg: '', targetWeightKg: '',
  activityLevel: '', dietPreference: '',
};
type Field = keyof typeof initial;
const steps: { title: string; hint: string; fields: Field[] }[] = [
  { title: 'What is your gender?', hint: 'Used to calculate your basal metabolic rate (BMR).', fields: ['gender'] },
  { title: 'When were you born?', hint: 'We calculate your age from your birthday.', fields: ['birthDate'] },
  { title: 'How tall are you?', hint: 'Scroll the wheel to select your height.', fields: ['heightCm'] },
  { title: 'Current and target weight', hint: 'Your goal is set from the difference.', fields: ['currentWeightKg', 'targetWeightKg'] },
  { title: 'How active are you?', hint: 'Think about your movement in daily life.', fields: ['activityLevel'] },
  { title: 'Diet preference', hint: 'Sets your default macro split.', fields: ['dietPreference'] },
];
const activityChoices = [
  ['sedentary', 'Sedentary', 'Desk job, little movement'],
  ['moderate', 'Moderately active', 'Some walking daily'],
  ['very', 'Very active', 'Physical job or daily training'],
];

const heights = Array.from({ length: 151 }, (_, i) => 100 + i);
const rowHeight = 44;

function HeightWheel({ value, onChange }: { value: number; onChange: (height: number) => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const initialHeight = useRef(value);
  useLayoutEffect(() => {
    scroller.current!.scrollTop = (initialHeight.current - 100) * rowHeight;
  }, []);

  function select(height: number) {
    const next = Math.max(100, Math.min(250, height));
    scroller.current!.scrollTop = (next - 100) * rowHeight;
    onChange(next);
  }
  function keyDown(event: KeyboardEvent) {
    const next: Record<string, number> = {
      ArrowUp: value + 1, ArrowDown: value - 1, PageUp: value + 10, PageDown: value - 10, Home: 100, End: 250,
    };
    if (event.key in next) {
      event.preventDefault();
      select(next[event.key]);
    }
  }
  return <div className="height-picker">
    <div className="height-wheel" role="spinbutton" aria-label="Height in centimeters" aria-valuemin={100}
      aria-valuemax={250} aria-valuenow={value} aria-valuetext={value + ' cm'} tabIndex={0} ref={scroller}
      onKeyDown={keyDown} onScroll={e => onChange(Math.min(250, Math.max(100, 100 + Math.round(e.currentTarget.scrollTop / rowHeight))))}>
      {heights.map(height => <div key={height} aria-hidden="true" className={value === height ? 'chosen' : ''}
        onClick={() => select(height)}>{height}</div>)}
    </div>
    <small>cm</small>
  </div>;
}

export function OnboardingPage() {
  const { session, loading, setSession } = useAuth();
  const navigate = useNavigate();
  if (loading) return <main><p role="status">Loading…</p></main>;
  if (!session) return <Navigate to="/login" replace />;
  if (!session.needsOnboarding) return <Navigate to="/" replace />;
  return <Questionnaire key={session.user.id} onComplete={warnings => {
    setSession({ ...session, needsOnboarding: false });
    navigate('/', { replace: true, state: { planWarnings: warnings } });
  }}
    onExpired={() => setSession(null)} />;
}

function Questionnaire({ onComplete, onExpired }: { onComplete: (warnings: string[]) => void; onExpired: () => void }) {
  const [form, setForm] = useState(initial);
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');
  const [saving, setSaving] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const question = steps[step];
  const last = step === steps.length - 1;
  useEffect(() => { heading.current?.focus(); }, [step]);

  function update(key: Field, value: string) {
    setForm(f => ({ ...f, [key]: value }));
    setErrors(e => ({ ...e, [key]: '' }));
    setFailure('');
  }
  const birthday = parseBirthday(form.birthDate);
  const birthDate = birthday
    ? `${birthday.getFullYear()}-${String(birthday.getMonth() + 1).padStart(2, '0')}-${String(birthday.getDate()).padStart(2, '0')}`
    : '';
  const invalid = validateBiometrics({ ...form, birthDate });
  invalid.targetWeightKg = targetWeightError(form.targetWeightKg);
  if (!form.dietPreference) invalid.dietPreference = 'Select a diet preference.';
  const current = Number(form.currentWeightKg), target = Number(form.targetWeightKg);
  const goal = deduceGoal(current, target);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    if (question.fields.some(field => invalid[field])) {
      setErrors(invalid);
      return;
    }
    setErrors({});
    if (!last) { setStep(step + 1); return; }
    setSaving(true);
    setFailure('');
    try {
      const { warnings } = await apiFetch<{ warnings?: string[] }>('/profile', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, birthDate, heightCm: Number(form.heightCm), currentWeightKg: current,
          targetWeightKg: target, timezone: browserTimezone() }),
      });
      onComplete(warnings ?? []);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) { onExpired(); return; }
      if (error instanceof ApiError) {
        const first = steps.findIndex(s => s.fields.some(f => error.fields[f]));
        if (first >= 0) setStep(first);
        setErrors(error.fields);
      }
      setFailure(errorMessage(error));
    } finally { setSaving(false); }
  }

  function choices(key: Field, options: string[][]) {
    return <div className="onb-choices" role="radiogroup" aria-labelledby="question" aria-describedby={errors[key] ? key + '-error' : undefined}>
      {options.map(([value, name, description]) => <label key={value}>
        <span>{name}{description && <small>{description}</small>}</span>
        <input type="radio" name={key} value={value} checked={form[key] === value}
          onChange={() => update(key, value)} />
      </label>)}
    </div>;
  }
  function field(key: 'birthDate' | 'currentWeightKg' | 'targetWeightKg', label: string) {
    const date = key === 'birthDate';
    if (date) return <label className="onb-field">Birthday
      <input aria-label="Birthday" type="text" inputMode="numeric" placeholder="dd/mm/yyyy"
        value={form.birthDate} aria-invalid={!!errors.birthDate}
        aria-describedby={errors.birthDate ? 'birthDate-error' : undefined}
        onChange={e => update('birthDate', e.target.value)} />
    </label>;
    return <label className="onb-field onb-weight-field">{label}
      <input type="number" inputMode="decimal" min={30}
        max={300} step="any" placeholder={key === 'currentWeightKg' ? 'e.g. 72.5' : 'e.g. 75'} value={form[key]}
        aria-invalid={!!errors[key]} aria-describedby={errors[key] ? key + '-error' : undefined}
        onChange={e => update(key, e.target.value)} />
    </label>;
  }
  return <main className="onboarding">
    <form onSubmit={submit} noValidate>
      <div className="onb-progress" role="progressbar" aria-label="Questionnaire progress" aria-valuemin={1}
        aria-valuemax={steps.length} aria-valuenow={step + 1} aria-valuetext={`Step ${step + 1} of ${steps.length}`}>
        {steps.map((s, i) => <span key={s.title} className={i <= step ? 'done' : ''} />)}
      </div>
      <h1 ref={heading} id="question" tabIndex={-1}>{question.title}</h1>
      <p className="onb-hint">{question.hint}</p>
      <fieldset disabled={saving} aria-labelledby="question">
        {step === 0 && choices('gender', [['female', 'Female'], ['male', 'Male']])}
        {step === 1 && field('birthDate', 'Birthday')}
        {step === 2 && <HeightWheel value={Number(form.heightCm)} onChange={height => update('heightCm', String(height))} />}
        {step === 3 && <>
          {field('currentWeightKg', 'Current weight (kg)')}
          {field('targetWeightKg', 'Target weight (kg)')}
          {!invalid.currentWeightKg && !invalid.targetWeightKg && <div className="onb-goal" aria-live="polite">
            <small>Deduced goal</small><strong>{goalLabels[goal]}</strong>
            <p>{goal === 'maintain' ? 'Maintain your current weight.' :
              `${formatRate(WEEKLY_RATE_KG[goal])} · About ${weeksToTarget(goal, current, target)} weeks to reach ${target} kg.`}</p>
          </div>}
        </>}
        {step === 4 && choices('activityLevel', activityChoices)}
        {step === 5 && choices('dietPreference', dietPresets)}
      </fieldset>
      {question.fields.map(f => errors[f] && <p key={f} id={f + '-error'} className="status-error" role="alert">{errors[f]}</p>)}
      {failure && <p className="status-error" role="alert">{failure}</p>}
      <footer>
        {step > 0 && <button type="button" disabled={saving} onClick={() => { setStep(step - 1); setFailure(''); setErrors({}); }}>Back</button>}
        <button type="submit" disabled={saving}>{saving ? 'Creating your plan…' : last ? 'Create my plan' : 'Continue'}</button>
      </footer>
    </form>
  </main>;
}
