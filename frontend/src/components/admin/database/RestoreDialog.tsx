import { AlertCircle, AlertTriangle, Loader2, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { databaseMaintenanceApi } from '../../../api/databaseMaintenanceApi.ts';
import type { Backup, MaintenanceOverview, MaintenanceRun } from '../../../types/databaseMaintenance.ts';
import { readApiError } from '../../../utils/accountValidation.ts';
import { formatCount, formatSize } from '../../../utils/databaseMaintenance.ts';
import { formatDateTime } from '../../../utils/orderStatus.ts';
import Modal from './Modal.tsx';

interface Props {
  backup: Backup;
  config: MaintenanceOverview['config'];
  onClose: () => void;
  onStarted: (run: MaintenanceRun) => void;
}

// Restoring replaces data. Two steps: what will happen, then typing the backup id (and, in production, the password).
export default function RestoreDialog({ backup, config, onClose, onStarted }: Props) {
  const [step, setStep] = useState<1 | 2>(1);
  const [typed, setTyped] = useState('');
  const [password, setPassword] = useState('');
  const [preBackup, setPreBackup] = useState(true);
  const [understood, setUnderstood] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const matches = typed.trim() === backup.id;
  const restored = backup.type === 'full' ? 'every collection in the backup' : backup.selected.join(', ');

  const start = async () => {
    setSaving(true);
    setError('');
    try {
      const { run } = await databaseMaintenanceApi.restoreBackup(backup.id, {
        confirm: true,
        confirmText: typed.trim(),
        ...(config.production && { password }),
        preRestoreBackup: config.production ? true : preBackup,
      });
      onStarted(run);
    } catch (err) {
      setError(readApiError(err).message);
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      wide
      title={`Restore “${backup.name}”`}
      description={`Backup ${backup.id} · ${formatDateTime(backup.createdAt)}`}
      busy={saving}
      onClose={onClose}
      footer={
        step === 1 ? (
          <>
            <button type="button" className="btn btn--ghost" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="btn btn--danger" onClick={() => setStep(2)} disabled={!understood}>
              Continue
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn--ghost" onClick={() => setStep(1)} disabled={saving}>
              Back
            </button>
            <button type="button" className="btn btn--danger" onClick={start} disabled={saving || !matches || (config.production && !password)}>
              {saving ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <RotateCcw size={15} aria-hidden="true" />} Restore now
            </button>
          </>
        )
      }
    >
      <div className="dbm-form">
        {step === 1 ? (
          <>
            <div className="dbm-danger">
              <AlertTriangle size={20} aria-hidden="true" />
              <div>
                <strong>This replaces live data.</strong>
                <ul>
                  <li>Restored: {restored}. Everything in those collections changes back to {formatDateTime(backup.createdAt)}.</li>
                  <li>Orders, sign-ups, payments and changes made since then in those collections will be gone.</li>
                  <li>The site goes into maintenance mode: shoppers can browse but can’t buy or change anything until it finishes.</li>
                  <li>If sign-in sessions are part of the backup, people who signed in since then will have to sign in again (you may too).</li>
                </ul>
              </div>
            </div>
            <dl className="dbm-facts">
              <div>
                <dt>Type</dt>
                <dd>{backup.type === 'full' ? 'Full' : 'Chosen collections'}</dd>
              </div>
              <div>
                <dt>Documents</dt>
                <dd>{formatCount(backup.documents)}</dd>
              </div>
              <div>
                <dt>Size</dt>
                <dd>{formatSize(backup.sizeBytes)}</dd>
              </div>
              <div>
                <dt>Verified</dt>
                <dd>{backup.verification ? formatDateTime(backup.verification.checkedAt) : 'Yes'}</dd>
              </div>
            </dl>
            <label className="dbm-switch">
              <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} />
              <span>
                <strong>I understand that data created after this backup will be lost.</strong>
              </span>
            </label>
          </>
        ) : (
          <>
            <label className="dbm-switch">
              <input type="checkbox" checked={config.production || preBackup} disabled={config.production} onChange={(e) => setPreBackup(e.target.checked)} />
              <span>
                <strong>Back up the current data first</strong>
                <small>
                  {config.production ? 'Always on in production. ' : ''}Lets you undo the restore. Kept for a few days, then removed by retention.
                </small>
              </span>
            </label>
            <label className="dbm-field">
              <span>
                Type the backup id <code className="dbm-mono">{backup.id}</code> to confirm
              </span>
              <input type="text" value={typed} autoComplete="off" spellCheck={false} onChange={(e) => setTyped(e.target.value)} aria-invalid={typed.length > 0 && !matches} />
            </label>
            {config.production && (
              <label className="dbm-field">
                <span>Your password</span>
                <input type="password" value={password} autoComplete="current-password" onChange={(e) => setPassword(e.target.value)} />
                <small className="dbm-muted">Production restores need your password again.</small>
              </label>
            )}
            {error && (
              <p className="dbm-note dbm-note--error" role="alert">
                <AlertCircle size={15} aria-hidden="true" /> {error}
              </p>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
