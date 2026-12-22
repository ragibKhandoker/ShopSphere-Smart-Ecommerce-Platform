import { AlertCircle, AlertTriangle, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { databaseMaintenanceApi } from '../../../api/databaseMaintenanceApi.ts';
import type { BackupDestination, BackupType, DatabaseCollectionOption, MaintenanceOverview } from '../../../types/databaseMaintenance.ts';
import { readApiError } from '../../../utils/accountValidation.ts';
import { formatCount, formatSize } from '../../../utils/databaseMaintenance.ts';
import Modal from './Modal.tsx';

interface Props {
  config: MaintenanceOverview['config'];
  onClose: () => void;
  onStarted: (backupId: string) => void;
}

export const DESTINATION_LABELS: Record<BackupDestination, string> = { local: 'Server disk (private folder)', cloudinary: 'Cloudinary (private, encrypted)' };

// "Create backup": the whole database, or chosen collections (with a warning when related ones are left out).
export default function CreateBackupDialog({ config, onClose, onStarted }: Props) {
  const [type, setType] = useState<BackupType>('full');
  const [name, setName] = useState('');
  const [destination, setDestination] = useState<BackupDestination>(config.defaultDestination);
  const [collections, setCollections] = useState<DatabaseCollectionOption[] | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    databaseMaintenanceApi
      .collections()
      .then((res) => setCollections(res.collections))
      .catch((err) => setLoadError(readApiError(err).message));
  }, []);

  const totalBytes = (collections ?? []).filter((c) => type === 'full' || chosen.includes(c.name)).reduce((sum, c) => sum + (c.sizeBytes ?? 0), 0);
  const leftOutCritical = type === 'selective' && collections ? collections.filter((c) => c.critical && !chosen.includes(c.name)) : [];
  const noDestination = config.destinations.length === 0;

  const toggle = (name: string) => setChosen((list) => (list.includes(name) ? list.filter((n) => n !== name) : [...list, name]));

  const start = async () => {
    setSaving(true);
    setError('');
    try {
      const { backup } = await databaseMaintenanceApi.createBackup({
        type,
        ...(type === 'selective' && { collections: chosen }),
        ...(name.trim() && { name: name.trim() }),
        destination,
      });
      onStarted(backup.id);
    } catch (err) {
      setError(readApiError(err).message);
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      wide
      title="Create a backup"
      description="Runs in the background. The site keeps working; the backup is verified as soon as it is written."
      busy={saving}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" onClick={start} disabled={saving || noDestination || (type === 'selective' && chosen.length === 0)}>
            {saving && <Loader2 size={15} className="spin" aria-hidden="true" />} Start backup
          </button>
        </>
      }
    >
      <div className="dbm-form">
        {noDestination && (
          <p className="dbm-note dbm-note--error" role="alert">
            <AlertCircle size={15} aria-hidden="true" /> No backup storage is set up on the server. See docs/DATABASE_MAINTENANCE.md.
          </p>
        )}
        <fieldset className="dbm-choice">
          <legend>What to back up</legend>
          <label className={type === 'full' ? 'is-active' : ''}>
            <input type="radio" name="dbm-type" checked={type === 'full'} onChange={() => setType('full')} />
            <span>
              <strong>Full backup</strong>
              <small>Every collection and its indexes. Recommended.</small>
            </span>
          </label>
          <label className={type === 'selective' ? 'is-active' : ''}>
            <input type="radio" name="dbm-type" checked={type === 'selective'} onChange={() => setType('selective')} />
            <span>
              <strong>Chosen collections</strong>
              <small>Only what you pick, e.g. before changing products.</small>
            </span>
          </label>
        </fieldset>

        <div className="dbm-form__row">
          <label className="dbm-field">
            <span>Name (optional)</span>
            <input type="text" value={name} maxLength={120} placeholder="e.g. Before the price update" onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="dbm-field">
            <span>Store in</span>
            <select value={destination} onChange={(e) => setDestination(e.target.value as BackupDestination)} disabled={config.destinations.length < 2}>
              {(config.destinations.length ? config.destinations : [config.defaultDestination]).map((d) => (
                <option key={d} value={d}>
                  {DESTINATION_LABELS[d]}
                </option>
              ))}
            </select>
          </label>
        </div>

        {type === 'selective' && (
          <div className="dbm-collections">
            <div className="dbm-collections__head">
              <strong>Collections</strong>
              {collections && (
                <span>
                  <button type="button" className="dbm-link" onClick={() => setChosen(collections.map((c) => c.name))}>
                    All
                  </button>
                  {' · '}
                  <button type="button" className="dbm-link" onClick={() => setChosen([])}>
                    None
                  </button>
                </span>
              )}
            </div>
            {loadError ? (
              <p className="dbm-note dbm-note--error">{loadError}</p>
            ) : !collections ? (
              <div className="acc-skeleton-lines" aria-busy="true">
                <span className="skeleton" />
                <span className="skeleton" />
              </div>
            ) : (
              <div className="dbm-collections__grid">
                {collections.map((c) => (
                  <label key={c.name} className={chosen.includes(c.name) ? 'is-active' : ''}>
                    <input type="checkbox" checked={chosen.includes(c.name)} onChange={() => toggle(c.name)} />
                    <span>
                      <strong className="dbm-mono">{c.name}</strong>
                      <small>
                        {formatCount(c.documents)} docs · {formatSize(c.sizeBytes)}
                        {c.critical && ' · important'}
                      </small>
                    </span>
                  </label>
                ))}
              </div>
            )}
          </div>
        )}

        {leftOutCritical.length > 0 && chosen.length > 0 && (
          <p className="dbm-note dbm-note--warn">
            <AlertTriangle size={15} aria-hidden="true" />
            <span>
              Left out: {leftOutCritical.map((c) => c.name).join(', ')}. Restoring only some collections can leave records pointing at data from another
              time (e.g. orders without their users). A full backup is safer.
            </span>
          </p>
        )}

        <p className="dbm-muted">
          Estimated size before compression: {formatSize(totalBytes)}
          {config.freeDiskBytes !== null && destination === 'local' && ` · free on the server disk: ${formatSize(config.freeDiskBytes)}`}
          {config.encryption ? ' · encrypted (AES-256)' : ' · not encrypted (no key set)'}. Product photos are not part of database backups.
        </p>

        {error && (
          <p className="dbm-note dbm-note--error" role="alert">
            <AlertCircle size={15} aria-hidden="true" /> {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
