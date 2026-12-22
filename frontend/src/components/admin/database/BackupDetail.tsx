import { AlertCircle, CheckCircle2 } from 'lucide-react';
import type { Backup } from '../../../types/databaseMaintenance.ts';
import { formatCount } from '../../../utils/databaseMaintenance.ts';
import { formatDateTime } from '../../../utils/orderStatus.ts';

/** Everything recorded about one backup: where it is (as a label, never a path), its checks and contents. */
export default function BackupDetail({ backup: b }: { backup: Backup }) {
  const rows: [string, string][] = [
    ['Stored in', b.locationLabel],
    ['Encrypted', b.encrypted ? 'Yes (AES-256-GCM)' : 'No'],
    ['Consistency', b.consistency === 'snapshot' ? 'One moment in time (snapshot)' : b.consistency === 'best-effort' ? 'Read while the site was running' : '—'],
    ['Started', b.startedAt ? formatDateTime(b.startedAt) : '—'],
    ['Finished', b.completedAt ? formatDateTime(b.completedAt) : '—'],
    ['Last restored', b.lastRestoredAt ? formatDateTime(b.lastRestoredAt) : 'Never'],
    ['App / MongoDB', `${b.appVersion}${b.mongoVersion ? ` / ${b.mongoVersion}` : ''}`],
  ];
  return (
    <div className="dbm-detail">
      <dl className="dbm-facts">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {b.error && (
        <p className="dbm-note dbm-note--error">
          <AlertCircle size={15} aria-hidden="true" /> {b.error}
        </p>
      )}
      {b.verification && (
        <div>
          <h4 className="dbm-detail__title">Verification · {formatDateTime(b.verification.checkedAt)}</h4>
          <ul className="dbm-checks">
            {b.verification.checks.map((c) => (
              <li key={c.name} className={c.ok ? 'is-ok' : 'is-bad'}>
                {c.ok ? <CheckCircle2 size={14} aria-hidden="true" /> : <AlertCircle size={14} aria-hidden="true" />}
                <strong>{c.name}</strong> <span>{c.detail}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {b.collections.length > 0 && (
        <details className="dbm-detail__colls">
          <summary>
            {b.collections.length} collections · {formatCount(b.documents)} documents
          </summary>
          <ul className="dbm-colls">
            {b.collections.map((c) => (
              <li key={c.name}>
                <span className="dbm-mono">{c.name}</span> <small className="dbm-muted">{formatCount(c.documents)}</small>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
