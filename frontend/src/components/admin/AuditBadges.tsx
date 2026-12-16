import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react';
import type { AuditSeverity, AuditStatus } from '../../types/auditLog.ts';
import { AUDIT_SEVERITY_LABELS, AUDIT_STATUS_LABELS } from '../../utils/auditLog.ts';

// Status and severity of an audit record: colour plus an icon or dot and a word, never colour alone.

export const StatusBadge = ({ status }: { status: AuditStatus }) => {
  const Icon = status === 'SUCCESS' ? CheckCircle2 : status === 'FAILED' ? XCircle : AlertTriangle;
  return (
    <span className={`aud-status aud-status--${status.toLowerCase()}`}>
      <Icon size={13} aria-hidden="true" /> {AUDIT_STATUS_LABELS[status]}
    </span>
  );
};

export const SeverityBadge = ({ severity }: { severity: AuditSeverity }) => (
  <span className={`aud-severity aud-severity--${severity}`} title={`Severity: ${AUDIT_SEVERITY_LABELS[severity]}`}>
    <span className="aud-severity__dot" aria-hidden="true" />
    {AUDIT_SEVERITY_LABELS[severity]}
  </span>
);
