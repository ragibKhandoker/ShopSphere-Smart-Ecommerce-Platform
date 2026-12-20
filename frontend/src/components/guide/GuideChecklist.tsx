import { BadgeCheck } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import type { GuideTaskContent } from '../../data/guides.ts';
import type { GuideProgress, GuideTask } from '../../types/guide.ts';
import { percent } from '../../utils/guideProgress.ts';

interface GuideChecklistProps {
  tasks: GuideTaskContent[];
  progress: GuideProgress;
  onTick: (task: GuideTask, done: boolean) => void;
}

// Things to try in the shop. People tick them; what the account's own data shows (an order, a review…) is ticked
// for them and can't be unticked.
export default function GuideChecklist({ tasks, progress, onTick }: GuideChecklistProps) {
  const { user } = useAuth();
  const location = useLocation();
  const confirmed = new Set(progress.confirmedTasks);
  const ticked = new Set(progress.tickedTasks);
  const done = tasks.filter((t) => confirmed.has(t.id) || ticked.has(t.id)).length;

  return (
    <section className="acc-panel hiw-check" aria-labelledby="hiw-check-title">
      <header className="acc-panel__head">
        <div>
          <h2 id="hiw-check-title">Your getting-started checklist</h2>
          <p>Optional. Tick what you have done. {user && 'We tick what we can see in your account.'}</p>
        </div>
        <p className="hiw-check__sum" role="status">
          <strong>{percent(done, tasks.length)}%</strong>
          <span>
            {done} done, {tasks.length - done} left
          </span>
        </p>
      </header>
      <div className="acc-panel__body">
        <ul>
          {tasks.map((t) => {
            const fact = confirmed.has(t.id);
            return (
              <li key={t.id}>
                <label className={fact || ticked.has(t.id) ? 'is-done' : ''}>
                  <input type="checkbox" checked={fact || ticked.has(t.id)} disabled={fact} onChange={(e) => onTick(t.id, e.target.checked)} />
                  <span>{t.label}</span>
                  {fact && (
                    <em>
                      <BadgeCheck size={14} aria-hidden="true" /> Confirmed
                    </em>
                  )}
                </label>
              </li>
            );
          })}
        </ul>
        {!user && (
          <p className="hiw-check__guest">
            Your progress is kept until you close this tab.{' '}
            <Link to="/login" state={{ from: location }} className="acc-link">
              Sign in
            </Link>{' '}
            to keep it in your account.
          </p>
        )}
      </div>
    </section>
  );
}
