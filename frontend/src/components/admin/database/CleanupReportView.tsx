import { AlertTriangle, ShieldCheck } from 'lucide-react';
import type { CleanupReport } from '../../../types/databaseMaintenance.ts';
import { formatCount, formatSize } from '../../../utils/databaseMaintenance.ts';

/** What a clean-up preview found, or what a clean-up removed. */
export default function CleanupReportView({ report, executed }: { report: CleanupReport; executed: boolean }) {
  return (
    <div className="dbm-report">
      <dl className="dbm-report__totals">
        <div>
          <dt>Checked</dt>
          <dd>{formatCount(report.scanned)}</dd>
        </div>
        <div>
          <dt>{executed ? 'Matched' : 'Would be removed'}</dt>
          <dd>{formatCount(report.eligible)}</dd>
        </div>
        <div>
          <dt>Kept on purpose</dt>
          <dd>{formatCount(report.excluded)}</dd>
        </div>
        {executed && (
          <div>
            <dt>Removed</dt>
            <dd>{formatCount(report.deleted)}</dd>
          </div>
        )}
        <div>
          <dt>Space (estimate)</dt>
          <dd>{formatSize(report.estimatedBytes)}</dd>
        </div>
      </dl>

      {report.targets.length > 0 && (
        <div className="admin-table-wrap">
          <table className="admin-table dbm-report__table">
            <thead>
              <tr>
                <th>What</th>
                <th>Checked</th>
                <th>{executed ? 'Removed' : 'To remove'}</th>
                <th>Kept</th>
              </tr>
            </thead>
            <tbody>
              {report.targets.map((t) => (
                <tr key={t.target + t.label}>
                  <td data-label="What">
                    <strong>{t.label}</strong>
                    {t.samples.length > 0 && <small className="dbm-muted dbm-mono">e.g. {t.samples.slice(0, 3).join(', ')}</small>}
                  </td>
                  <td data-label="Checked">{formatCount(t.scanned)}</td>
                  <td data-label={executed ? 'Removed' : 'To remove'}>{formatCount(executed ? t.deleted : t.eligible)}</td>
                  <td data-label="Kept">
                    {formatCount(t.excluded)}
                    {t.excludedReason && t.excluded > 0 && <small className="dbm-muted">{t.excludedReason}</small>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {report.risks.length > 0 && (
        <ul className="dbm-report__risks">
          {report.risks.map((r) => (
            <li key={r}>
              <ShieldCheck size={15} aria-hidden="true" /> {r}
            </li>
          ))}
        </ul>
      )}
      {report.errors.length > 0 && (
        <ul className="dbm-report__errors" role="alert">
          {report.errors.map((e) => (
            <li key={e}>
              <AlertTriangle size={15} aria-hidden="true" /> {e}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
