import { Check } from 'lucide-react';

export interface SignupStep {
  label: string;
  done: boolean;
}

interface SignupProgressProps {
  steps: SignupStep[];
}

// Live checklist above the register form: each step lights up once its fields are valid,
// so the user always sees how close they are to a finished account.
export default function SignupProgress({ steps }: SignupProgressProps) {
  const done = steps.filter((s) => s.done).length;
  const pct = Math.round((done / steps.length) * 100);

  return (
    <div className="signup-progress">
      <div className="signup-progress__head">
        <span>{done === steps.length ? 'All set, you can create your account' : 'Your progress'}</span>
        <strong>{pct}%</strong>
      </div>
      <div
        className="signup-progress__track"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Sign-up progress"
      >
        <span style={{ width: `${pct}%` }} />
      </div>
      <ol className="signup-progress__steps">
        {steps.map((step) => (
          <li key={step.label} className={step.done ? 'is-done' : ''}>
            <span className="signup-progress__dot" aria-hidden="true">
              {step.done && <Check size={11} strokeWidth={3.5} />}
            </span>
            {step.label}
            <span className="sr-only">{step.done ? ' (done)' : ' (to do)'}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
