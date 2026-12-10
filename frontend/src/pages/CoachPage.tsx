import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError, errorMessage } from '../api/client';
import { amountOf, getHealthspan, type HealthMetric, type Healthspan } from '../api/healthspan';
import './CoachPage.css';

interface Message {
  id: number;
  from: 'user' | 'ai';
  body: ReactNode;
}

const MISSING_PROMPT = '📊 What am I missing?';

const list = (labels: string[]) =>
  labels.length <= 1 ? labels.join('') : `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;

export function GapAnalysis({ report }: { report: Healthspan }) {
  const byKey = new Map(report.metrics.map((metric) => [metric.key, metric]));
  const gaps = report.gaps.map((key) => byKey.get(key)).filter((m): m is HealthMetric => !!m);
  const near = report.metrics.filter((metric) => metric.status === 'near');
  const over = report.metrics.filter((metric) => metric.status === 'high');
  const { score, level } = report.compliance;

  if (report.foodsLogged === 0) {
    return <p>You haven't logged any food today yet. Log a meal and I'll check it against longevity research.</p>;
  }

  return (
    <div className="gap-analysis">
      <p>
        Health-span compliance today: <b>{score}/100</b> ({level}).{' '}
        {gaps.length > 0
          ? <>You're missing <b>{list(gaps.map((metric) => metric.label))}</b>.</>
          : <>Great job — you're covering the longevity nutrients research points to.</>}
      </p>
      {gaps.length > 0 && (
        <ul aria-label="Missing nutrients">
          {gaps.map((metric) => (
            <li key={metric.key}>
              <b>{metric.label}</b> <span className="gap-amount">{amountOf(metric)} · {metric.percent}%</span>
              <small>{metric.research}</small>
              <span className="tag">Try: {metric.foods.join(', ')}</span>
            </li>
          ))}
        </ul>
      )}
      {near.length > 0 && <p>Almost there: {list(near.map((metric) => `${metric.label} (${metric.percent}%)`))}.</p>}
      {over.map((metric) => (
        <p key={metric.key} className="gap-over">
          {metric.label} is over the daily limit ({amountOf(metric)}). {metric.research}
        </p>
      ))}
    </div>
  );
}

export function CoachPage() {
  const navigate = useNavigate();
  const [messages, setMessages] = useState<Message[]>([]);
  const [pending, setPending] = useState(false);

  async function askMissing() {
    if (pending) return;
    setPending(true);
    const id = Date.now();
    setMessages((list) => [...list, { id, from: 'user', body: 'What am I missing?' }]);
    let body: ReactNode;
    try {
      body = <GapAnalysis report={await getHealthspan()} />;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        navigate('/login', { replace: true });
        return;
      }
      body = <p role="alert" className="status-error">{errorMessage(err)}</p>;
    }
    setMessages((list) => [...list, { id: id + 1, from: 'ai', body }]);
    setPending(false);
  }

  return (
    <section className="coach">
      <header className="day-nav coach-head">
        <h1>Coach</h1>
        <span className="muted">AI nutrition assistant</span>
      </header>
      <div className="chat" aria-live="polite">
        {messages.length === 0 && (
          <div className="msg ai">Hi! Ask me what your day is missing and I'll compare your logged foods against longevity research.</div>
        )}
        {messages.map((message) => (
          <div key={message.id} className={`msg ${message.from}`}>{message.body}</div>
        ))}
        {pending && <div className="msg ai muted">Analyzing your day…</div>}
      </div>
      <div className="prompt-chips">
        <button type="button" disabled={pending} onClick={askMissing}>{MISSING_PROMPT}</button>
      </div>
    </section>
  );
}
