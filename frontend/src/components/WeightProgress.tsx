import { Fragment, useEffect, useState, type PointerEvent } from 'react';
import { ApiError, apiFetch } from '../api/client';
import { getWeightHistory, type WeighIn } from '../api/tracker';
import { fourWeekTrend, progressToTarget } from './weightTrend';
import './WeightProgress.css';

const DAY = 86_400_000;
const offset = (date: string, days: number) => new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / DAY;
const shortDate = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const signed = (n: number, digits: number) => {
  const r = Number(n.toFixed(digits));
  return `${r > 0 ? '+' : ''}${r === 0 ? 0 : r}`;
};

type WeightGoal = { startingWeightKg?: number; goal?: string; targetWeightKg?: number };

export function WeightProgress({ day, today, accountCreatedOn }: { day: string; today: string; accountCreatedOn: string }) {
  day = day < accountCreatedOn ? accountCreatedOn : day;
  // Keep the same trajectory when inspecting a recent day, as in the past-day mock.
  const initialEnd = day < offset(today, -29) || day > today ? day : today;
  const [end, setEnd] = useState(initialEnd);
  const start = offset(end, -29) < accountCreatedOn ? accountCreatedOn : offset(end, -29);
  return <div>
    <div className="weight-range-controls" aria-label="Chart date range" role="group">
      <button disabled={start <= accountCreatedOn} onClick={() => setEnd(offset(start, -1))}>← Previous 30 days</button>
      <button disabled={end >= today} onClick={() => setEnd(offset(end, 30) > today ? today : offset(end, 30))}>Next 30 days →</button>
    </div>
    <WeightWindow key={end} accountCreatedOn={accountCreatedOn} start={start} end={end} day={end === initialEnd ? day : end} today={today} />
  </div>;
}

function WeightWindow({ start, end, day, today, accountCreatedOn }: { start: string; end: string; day: string; today: string; accountCreatedOn: string }) {
  const [inspected, setInspected] = useState<string>();
  const span = daysBetween(start, end);
  const weekStart = offset(day, -6) < accountCreatedOn ? accountCreatedOn : offset(day, -6);
  // Also fetch the 4 weeks before the viewed day for the change/rate stats.
  const fetchStart = [weekStart, start, offset(day, -28)].reduce((a, b) => (a < b ? a : b));
  const from = fetchStart < accountCreatedOn ? accountCreatedOn : fetchStart;
  const [data, setData] = useState<{ entries: WeighIn[]; baseline?: number; goal?: WeightGoal }>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    Promise.all([getWeightHistory(from, end, signal), apiFetch<{ profile: WeightGoal }>('/profile', { signal }).catch(error => {
      if (error instanceof ApiError && error.status === 404) return undefined;
      throw error;
    })]).then(([history, profile]) => {
      if (!signal.aborted) setData({ entries: history.entries, baseline: history.signupWeightKg ?? profile?.profile?.startingWeightKg, goal: profile?.profile });
    }).catch(() => { if (!signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [from, end, attempt]);

  if (failed) return <p>Could not load weight history. <button onClick={() => { setFailed(false); setAttempt(n => n + 1); }}>Retry</button></p>;
  if (!data) return <p>Loading weight history…</p>;
  const entries = data.entries.filter(e => e.loggedOn >= start && e.loggedOn <= end);

  const baseline = data.baseline;
  // Scenario 4: a trend needs two points; prompt for weigh-ins instead of an empty plot.
  if (entries.length < 2) return <div className="weight-progress">
    <div className="weight-range"><span>{start}</span><span>{end}</span></div>
    <div className="weight-empty" data-testid="weight-empty">
      <strong>{end === today
        ? (entries.length ? 'Log one more weigh-in to see your trend' : 'Log your first weigh-in to start your chart')
        : 'Fewer than 2 weigh-ins in this period'}</strong>
      {baseline != null && <span>Baseline {baseline} kg</span>}
    </div>
  </div>;

  const goal = data.goal;
  const current = data.entries.filter(e => e.loggedOn <= day).at(-1);
  const trend = fourWeekTrend(data.entries, day);
  const changing = (goal?.goal === 'bulk' || goal?.goal === 'cut') && goal.targetWeightKg != null;
  const percent = changing && baseline != null && current ? progressToTarget(baseline, goal.targetWeightKg!, current.weightKg) : undefined;
  const week = data.entries.filter(e => e.loggedOn >= weekStart && e.loggedOn <= day);
  const average = week.length ? week.reduce((sum, e) => sum + e.weightKg, 0) / week.length : undefined;
  const weights = entries.map(e => e.weightKg);
  if (baseline != null) weights.push(baseline);
  // Work in tenths of a kg so tick positions stay aligned to weigh-in precision.
  const min = Math.floor(Math.min(...weights) * 10);
  const max = Math.ceil(Math.max(...weights) * 10);
  const desiredStep = Math.max(1, (max - min) / 5);
  const magnitude = 10 ** Math.floor(Math.log10(desiredStep));
  const step = ([1, 2, 5, 10].find(n => n * magnitude >= desiredStep) ?? 10) * magnitude;
  const low = Math.floor(min / step) * step - (min === max ? step : 0);
  const high = Math.ceil(max / step) * step + (min === max ? step : 0);
  const ticks = Array.from({ length: (high - low) / step + 1 }, (_, i) => (low + i * step) / 10);
  const x = (date: string) => span ? 34 + daysBetween(start, date) * 278 / span : 173;
  const y = (kg: number) => 115 - (kg * 10 - low) * 96 / (high - low);
  const cursor = inspected ?? (day === today ? entries.at(-1)?.loggedOn : undefined) ?? day;
  const focus = entries.find(e => e.loggedOn === cursor);
  const readout = inspected ? focus?.weightKg : average;

  const inspectDay = (index: number) => setInspected(offset(start, Math.max(0, Math.min(span, index))));
  function inspectPointer(event: PointerEvent<SVGSVGElement>) {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    if (!width) return;
    const plotX = (event.clientX - left) * 320 / width;
    inspectDay(Math.round((plotX - 34) * span / 278));
  }

  return <div className="weight-progress">
    <div className="weight-range"><span>{start}</span><strong>{span === 0 ? '1 day' : `${span + 1} days`}</strong><span>{end}</span></div>
    <svg viewBox="0 0 320 140" role="slider" tabIndex={0} aria-label="Explore weight by date"
      aria-valuemin={0} aria-valuemax={span} aria-valuenow={daysBetween(start, cursor)}
      aria-valuetext={`${cursor}: ${focus ? `${focus.weightKg.toFixed(1)} kg` : 'No weigh-in'}`}
      onPointerDown={event => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture?.(event.pointerId);
        inspectPointer(event);
      }}
      onPointerMove={event => {
        if (event.pointerType === 'mouse' || event.buttons === 1) inspectPointer(event);
      }}
      onPointerLeave={() => setInspected(undefined)}
      onPointerCancel={() => setInspected(undefined)}
      onBlur={() => setInspected(undefined)}
      onKeyDown={event => {
        const index = daysBetween(start, cursor);
        switch (event.key) {
          case 'ArrowLeft': case 'ArrowDown': inspectDay(index - 1); break;
          case 'ArrowRight': case 'ArrowUp': inspectDay(index + 1); break;
          case 'Home': inspectDay(0); break;
          case 'End': inspectDay(span); break;
          default: return;
        }
        event.preventDefault();
      }}>
      {ticks.map(kg => <Fragment key={kg}>
        <line x1="34" x2="312" y1={y(kg)} y2={y(kg)} stroke="var(--border)" />
        <text x="28" y={y(kg) + 3} textAnchor="end">{kg.toFixed(1)}</text>
      </Fragment>)}
      {Array.from(new Set([start, offset(start, Math.floor(span / 2)), end])).map(date => <text key={date} x={x(date)} y="133" textAnchor={!span ? 'middle' : date === start ? 'start' : date === end ? 'end' : 'middle'}>{date.slice(5)}</text>)}
      <line x1={x(cursor)} x2={x(cursor)} y1="16" y2="115" stroke="var(--border)" />
      <polyline points={entries.map(e => `${x(e.loggedOn)},${y(e.weightKg)}`).join(' ')} fill="none" stroke="var(--accent)" strokeWidth="3" />
      {baseline != null && <g className="weight-baseline">
        <line x1="34" x2="312" y1={y(baseline)} y2={y(baseline)} stroke="#c2c2c2" strokeWidth="2.5" strokeLinecap="round" strokeDasharray="1 5" />
        <text x="312" y={y(baseline) - 6} textAnchor="end">Baseline {baseline} kg</text>
      </g>}
      {entries.map(e => <circle key={e.loggedOn} cx={x(e.loggedOn)} cy={y(e.weightKg)} r={e === focus ? 5 : 2.5} fill="var(--accent)" />)}
    </svg>
    <div className="weight-readout">
      <strong>{readout == null ? '—' : `${readout.toFixed(1)} kg`}</strong>
      <small>{inspected ? shortDate.format(new Date(cursor)) : '7-day average'}</small>
    </div>
    <div className="stat-cards weight-stats">
      <div className="stat" data-testid="stat-change"><b>{trend ? `${signed(trend.change, 1)} kg` : '—'}</b><span>4-week change</span></div>
      <div className="stat" data-testid="stat-rate"><b>{trend ? signed(trend.perWeek, 2) : '—'}</b><span>kg/week</span></div>
      <div className="stat" data-testid="stat-target"><b>{changing ? `${goal!.targetWeightKg} kg` : goal?.goal === 'maintain' ? 'Maintain' : '—'}</b><span>target</span></div>
    </div>
    {percent !== undefined && <div className="weight-goal">
      <div className="weight-goal-label"><strong data-testid="goal-progress">{percent}% to target</strong>
        <span>{baseline} → {goal!.targetWeightKg} kg</span></div>
      <progress aria-label="Progress to target weight" max={100} value={percent} />
    </div>}
  </div>;
}
