import { ShieldAlert, UserRound, X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { SeverityBadge, StatusBadge } from './AuditBadges.tsx';
import type { AuditLogEntry } from '../../types/auditLog.ts';
import { AUDIT_ACTION_LABELS, AUDIT_CATEGORY_LABELS, metadataLabel, metadataValue, resourceLabel } from '../../utils/auditLog.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';

interface AuditLogDetailsDialogProps {
  log: AuditLogEntry | null;
  onClose: () => void;
  /** Lists everything this account did. */
  onShowUser: (userId: string) => void;
}

// One audit record in full. Read only. Metadata was cleaned by the server: no passwords, codes or tokens.
export default function AuditLogDetailsDialog({ log, onClose, onShowUser }: AuditLogDetailsDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (log && !dialog.open) dialog.showModal();
    if (!log && dialog.open) dialog.close();
  }, [log]);

  const meta = log ? Object.entries(log.metadata ?? {}) : [];

  return (
    <dialog
      ref={ref}
      className="confirm-dialog aud-dialog"
      aria-labelledby="aud-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      {log && (
        <div className="aud-dialog__box">
          <header className="aud-dialog__head">
            <div>
              <p className="aud-dialog__eyebrow">{AUDIT_CATEGORY_LABELS[log.category]}</p>
              <h2 id="aud-dialog-title">{AUDIT_ACTION_LABELS[log.action] ?? log.action}</h2>
              <div className="aud-dialog__badges">
                <StatusBadge status={log.status} />
                {log.severity !== 'info' && <SeverityBadge severity={log.severity} />}
              </div>
            </div>
            <button type="button" className="aud-dialog__close" aria-label="Close" onClick={onClose} autoFocus>
              <X size={18} />
            </button>
          </header>

          {log.description && <p className="aud-dialog__desc">{log.description}</p>}

          <dl className="aud-dialog__grid">
            <Row label="User">
              {log.userName || (log.userId ? 'Unknown user' : 'Not signed in')}
              {log.userEmail && <small>{log.userEmail}</small>}
            </Row>
            <Row label="Date & time">
              <time dateTime={log.createdAt}>{formatDateTime(log.createdAt)}</time>
            </Row>
            <Row label="Action code">
              <code>{log.action}</code>
            </Row>
            <Row label="Resource">
              {log.resourceType ? resourceLabel(log.resourceType) : '—'}
              {log.resourceId && <code className="aud-dialog__id">{log.resourceId}</code>}
            </Row>
            <Row label="IP address">{log.ipAddress ? <code>{log.ipAddress}</code> : '—'}</Row>
            <Row label="Device">{log.device}</Row>
            <Row label="User agent" wide>
              {log.userAgent ? <code className="aud-dialog__ua">{log.userAgent}</code> : '—'}
            </Row>
          </dl>

          <section className="aud-dialog__meta" aria-label="Details">
            <h3>Details</h3>
            {meta.length ? (
              <dl>
                {meta.map(([key, value]) => (
                  <div key={key}>
                    <dt>{metadataLabel(key)}</dt>
                    <dd>{metadataValue(value)}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="aud-muted">No further details were recorded.</p>
            )}
            <p className="aud-dialog__note">
              <ShieldAlert size={14} aria-hidden="true" /> Passwords, codes, tokens and payment details are never recorded.
            </p>
          </section>

          <div className="confirm-dialog__actions">
            {log.userId && (
              <button type="button" className="btn btn--ghost" onClick={() => onShowUser(log.userId as string)}>
                <UserRound size={15} aria-hidden="true" /> All activity of this user
              </button>
            )}
            <button type="button" className="btn btn--primary" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}

function Row({ label, wide, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={wide ? 'is-wide' : undefined}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
