import type { Step } from '../api/coach';
import './ToolSteps.css';

/** What each tool call shows: [while it runs, once it is done]. */
const labels: Record<string, [string, string]> = {
  search_foods: ['Searching', 'Searched'],
  show_recipe: ['Making the recipe card', 'Recipe card'],
};

interface ToolStepsProps {
  steps: Step[];
  live: boolean; // the answer is still streaming
}

/**
 * The tool calls of a Coach answer, like an agent's activity log: each one
 * shows while it runs (a spinner, then a check or a dash), and once the answer
 * is in they fold into one line that opens on a tap.
 */
export function ToolSteps({ steps, live }: ToolStepsProps) {
  const list = (
    <ol>
      {steps.map((step) => {
        const [running, done] = labels[step.name] ?? [step.name, step.name];
        const state = !step.done ? 'running' : step.ok ? 'ok' : 'failed';
        return (
          <li key={step.id} className={`step ${state}`}>
            <span className="step-icon" aria-hidden="true" />
            <span>{step.done ? done : running}</span>{' '}
            <span className="step-input">{step.input}</span>{' '}
            {step.done && <span className="step-result">{step.result ?? 'needs a fix'}</span>}
          </li>
        );
      })}
    </ol>
  );
  if (live) return <div className="steps">{list}</div>;
  return (
    <details className="steps">
      <summary>{summary(steps)}</summary>
      {list}
    </details>
  );
}

/** "2 food searches · recipe card" */
function summary(steps: Step[]) {
  const searches = steps.filter((s) => s.name === 'search_foods').length;
  const parts = searches ? [`${searches} food search${searches === 1 ? '' : 'es'}`] : [];
  if (steps.some((s) => s.name === 'show_recipe' && s.ok)) parts.push('recipe card');
  return parts.join(' · ') || 'Tools used';
}
