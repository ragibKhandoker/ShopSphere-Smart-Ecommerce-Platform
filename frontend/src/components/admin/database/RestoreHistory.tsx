import { RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { databaseMaintenanceApi } from '../../../api/databaseMaintenanceApi.ts';
import type { MaintenanceRun } from '../../../types/databaseMaintenance.ts';
import { readApiError } from '../../../utils/accountValidation.ts';
import { formatDuration, RUN_STATUS_LABELS } from '../../../utils/databaseMaintenance.ts';
import { formatDateTime } from '../../../utils/orderStatus.ts';
import Pager from '../../common/Pager.tsx';

/** Every restore: who, when, how it went (with the advice the server gave when one failed). */
export default function RestoreHistory() {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ runs: MaintenanceRun[]; pages: number } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    databaseMaintenanceApi
      .restoreHistory({ page, limit: 5 })
      .then((res) => live && setData({ runs: res.runs, pages: res.pages }))
      .catch((err) => live && setError(readApiError(err).message));
    return () => {
      live = false;
    };
  }, [page]);

  return (
    <section className="dbm-section" aria-labelledby="dbm-restores">
      <header className="dbm-section__head">
        <h3 id="dbm-restores">
          <RotateCcw size={18} aria-hidden="true" /> Restore history
        </h3>
      </header>
      {error ? (
        <p className="dbm-note dbm-note--error">{error}</p>
      ) : !data ? (
        <div className="acc-skeleton-lines" aria-busy="true">
          <span className="skeleton" />
        </div>
      ) : data.runs.length === 0 ? (
        <p className="dbm-muted">No restores yet.</p>
      ) : (
        <>
          <ul className="dbm-runs dbm-runs--flat">
            {data.runs.map((run) => (
              <li key={run.id}>
                <div className="dbm-runs__head">
                  <span className={`dbm-badge dbm-badge--${run.status}`}>{RUN_STATUS_LABELS[run.status]}</span>
                  <strong>{run.name}</strong>
                  <span className="dbm-muted">
                    {formatDateTime(run.startedAt)} · {run.initiatedBy?.name ?? run.trigger} · {formatDuration(run.durationMs)}
                  </span>
                </div>
                <p className="dbm-runs__summary">{run.errorSummary || run.summary}</p>
              </li>
            ))}
          </ul>
          <Pager page={page} pages={data.pages} disabled={false} onPage={setPage} />
        </>
      )}
    </section>
  );
}
