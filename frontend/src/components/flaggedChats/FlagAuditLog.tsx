import type { ChatFlagAuditCheckResponse, ChatFlagAuditQuery, ChatFlagAuditResponse } from '@shopsphere/shared';
import { ScrollText, ShieldCheck, ShieldX } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { flaggedChatApi } from '../../api/flaggedChatApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import { readApiError } from '../../utils/accountValidation.ts';
import { AUDIT_ACTION_LABELS, keysOf, RESULT_LABELS, stateChange } from '../../utils/flaggedChats.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';
import Pager from '../common/Pager.tsx';
import { Busy, LoadError, Skeleton } from './flagUi.tsx';

/** Who did what, read-only: of one flag, or of all of them with filters and the check of the log. */
export default function FlagAuditLog({ flagId, version = 0 }: { flagId?: string; version?: number }) {
  const { notify } = useShop();
  const [query, setQuery] = useState<ChatFlagAuditQuery>({ action: 'all', result: 'all' });
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ChatFlagAuditResponse | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [check, setCheck] = useState<ChatFlagAuditCheckResponse | null>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    (flagId ? flaggedChatApi.flagAuditLog(flagId, page, controller.signal) : flaggedChatApi.auditLog({ ...query, page }, controller.signal))
      .then(setData)
      .catch((err) => !controller.signal.aborted && setError(readApiError(err).message))
      .finally(() => !controller.signal.aborted && setLoading(false));
    return () => controller.abort();
  }, [flagId, query, page, attempt, version]);

  const filter = (next: Partial<ChatFlagAuditQuery>) => {
    setQuery((q) => ({ ...q, ...next }));
    setPage(1);
  };
  const verify = async () => {
    setChecking(true);
    try {
      setCheck(await flaggedChatApi.verifyAuditLog());
    } catch (err) {
      notify(readApiError(err).message, { variant: 'error' });
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="pa">
      {!flagId && (
        <>
          <div className="pa-filters" role="group" aria-label="Filters">
            <label>
              <span>Action</span>
              <select value={query.action} onChange={(e) => filter({ action: e.target.value as ChatFlagAuditQuery['action'] })}>
                <option value="all">Any</option>
                {keysOf(AUDIT_ACTION_LABELS).map((a) => (
                  <option key={a} value={a}>
                    {AUDIT_ACTION_LABELS[a]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>Result</span>
              <select value={query.result} onChange={(e) => filter({ result: e.target.value as ChatFlagAuditQuery['result'] })}>
                <option value="all">Any</option>
                {keysOf(RESULT_LABELS).map((r) => (
                  <option key={r} value={r}>
                    {RESULT_LABELS[r]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>From</span>
              <input type="date" value={query.from ?? ''} max={query.to} onChange={(e) => filter({ from: e.target.value || undefined })} />
            </label>
            <label>
              <span>To</span>
              <input type="date" value={query.to ?? ''} min={query.from} onChange={(e) => filter({ to: e.target.value || undefined })} />
            </label>
            <button type="button" className="btn btn--ghost btn--sm fc-push" onClick={verify} disabled={checking}>
              {checking ? <Busy when /> : <ShieldCheck size={15} aria-hidden="true" />} Check the log
            </button>
          </div>
          {check && (
            <p className={`fc-check ${check.intact ? 'is-good' : 'is-bad'}`} role="status">
              {check.intact ? <ShieldCheck size={18} aria-hidden="true" /> : <ShieldX size={18} aria-hidden="true" />}
              <span>{check.intact ? `All ${check.checked.toLocaleString()} records are complete and unchanged.` : check.problem}</span>
            </p>
          )}
        </>
      )}
      {error ? (
        <LoadError message={error} onRetry={() => setAttempt((n) => n + 1)} />
      ) : !data ? (
        <Skeleton />
      ) : !data.entries.length ? (
        <div className="mod-empty">
          <ScrollText size={28} aria-hidden="true" />
          <strong>No records</strong>
          <p>{flagId ? 'Nobody has opened this flag yet.' : 'Nothing matches these filters.'}</p>
        </div>
      ) : (
        <>
          <div className={`hlp-admin-table ${loading ? 'is-loading' : ''}`}>
            <table className="aia-table fc-table fc-table--log">
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col">Who</th>
                  <th scope="col">What</th>
                  {!flagId && <th scope="col">Flag</th>}
                  <th scope="col">Result</th>
                  <th scope="col">Details</th>
                  <th scope="col">From</th>
                </tr>
              </thead>
              <tbody>
                {data.entries.map((e) => (
                  <tr key={e.id}>
                    <th scope="row" data-label="When">
                      {formatDateTime(e.createdAt)}
                      <small>#{e.seq}</small>
                    </th>
                    <td data-label="Who">
                      {e.adminName || (e.adminId ? 'Not an admin' : 'Nobody')}
                      <small>{e.adminRole.replace(':', ', ')}</small>
                    </td>
                    <td data-label="What">
                      {AUDIT_ACTION_LABELS[e.action]}
                      <small>{e.relatedAction}</small>
                    </td>
                    {!flagId && <td data-label="Flag">{e.flagId ? <Link to={`/admin/flagged-chats/${e.flagId}`}>{e.flagReference}</Link> : '—'}</td>}
                    <td data-label="Result">
                      <span className={`fc-badge fc-result is-${e.result}`}>{RESULT_LABELS[e.result]}</span>
                    </td>
                    <td data-label="Details" className="fc-wrap">
                      {e.reason || '—'}
                      <small>{stateChange(e.previousState, e.newState)}</small>
                    </td>
                    <td data-label="From" className="fc-wrap">
                      {e.ipAddress || '—'}
                      <small className="fc-agent" title={e.userAgent}>
                        {e.userAgent}
                      </small>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={data.page} pages={data.pages} disabled={loading} onPage={setPage} />
        </>
      )}
    </div>
  );
}
