import type { ModerationAuditAction, ModerationAuditResponse } from '@shopsphere/shared';
import { AlertCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { moderationApi } from '../../api/moderationApi.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import Pager from '../common/Pager.tsx';
import { AUDIT_LABELS, ModerationStatusBadge, when } from './moderationUi.tsx';

// Admin > Listing moderation > Audit log: every automatic decision, moderator decision, resubmission and rule change.

const ROLE_LABELS = { system: 'Automatic', admin: 'Moderator', seller: 'Seller' } as const;
type Role = keyof typeof ROLE_LABELS;

export default function ModerationAuditLog({ onOpen }: { onOpen: (productId: string) => void }) {
  const [action, setAction] = useState<ModerationAuditAction | ''>('');
  const [actorRole, setActorRole] = useState<Role | ''>('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ModerationAuditResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    moderationApi
      .auditLogs({ page, limit: 25, ...(action && { action }), ...(actorRole && { actorRole }) }, controller.signal)
      .then((res) => {
        setData(res);
        setError('');
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(readApiError(err).message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [action, actorRole, page, retry]);

  return (
    <section aria-labelledby="mod-audit-title">
      <div className="mod-section-head">
        <h3 id="mod-audit-title">Audit log</h3>
      </div>
      <div className="mod-toolbar">
        <select
          aria-label="Action"
          value={action}
          onChange={(e) => {
            setAction(e.target.value as ModerationAuditAction | '');
            setPage(1);
          }}
        >
          <option value="">All actions</option>
          {Object.entries(AUDIT_LABELS).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        <select
          aria-label="Who"
          value={actorRole}
          onChange={(e) => {
            setActorRole(e.target.value as Role | '');
            setPage(1);
          }}
        >
          <option value="">Everyone</option>
          {Object.entries(ROLE_LABELS).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </div>

      {error ? (
        <div className="hlp-admin-error" role="alert">
          <AlertCircle size={18} aria-hidden="true" />
          <span>{error}</span>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setRetry((n) => n + 1)}>
            Try again
          </button>
        </div>
      ) : !data ? (
        <div className="sa-skeleton sa-skeleton--table" aria-hidden="true" />
      ) : data.logs.length === 0 ? (
        <p className="aia-empty">Nothing has been logged{action || actorRole ? ' for these filters' : ' yet'}.</p>
      ) : (
        <>
          <div className="aia-scroll" aria-busy={loading}>
            <table className="aia-table mod-table">
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col">What</th>
                  <th scope="col">Listing</th>
                  <th scope="col">Status</th>
                  <th scope="col">By</th>
                  <th scope="col">Note</th>
                </tr>
              </thead>
              <tbody>
                {data.logs.map((e) => (
                  <tr key={e.id}>
                    <td className="mod-nowrap">{when(e.at)}</td>
                    <td>
                      <strong>{AUDIT_LABELS[e.action]}</strong>
                      {e.ruleIds.length > 0 && <small className="mod-sub">{e.ruleIds.join(', ')}</small>}
                    </td>
                    <td>
                      {e.productId ? (
                        <button type="button" className="mod-link" onClick={() => onOpen(e.productId as string)}>
                          {e.productTitle || 'Deleted product'}
                        </button>
                      ) : (
                        <span className="mod-muted">—</span>
                      )}
                    </td>
                    <td className="mod-nowrap">
                      {e.previousStatus && <ModerationStatusBadge status={e.previousStatus} />}
                      {e.previousStatus && e.newStatus && <span aria-label="to"> → </span>}
                      {e.newStatus && <ModerationStatusBadge status={e.newStatus} />}
                    </td>
                    <td>
                      {ROLE_LABELS[e.actorRole]}
                      {e.actorName && <small className="mod-sub">{e.actorName}</small>}
                    </td>
                    <td className="mod-note-cell">{e.reason || <span className="mod-muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.pages > 1 && <Pager page={data.page} pages={data.pages} disabled={loading} onPage={setPage} />}
        </>
      )}
    </section>
  );
}
