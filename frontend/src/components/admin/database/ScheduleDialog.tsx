import { AlertCircle, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { databaseMaintenanceApi } from '../../../api/databaseMaintenanceApi.ts';
import type { BackupFrequency, BackupSchedule, DatabaseCollectionOption, MaintenanceOverview, SaveBackupScheduleRequest } from '../../../types/databaseMaintenance.ts';
import { readApiError } from '../../../utils/accountValidation.ts';
import { WEEKDAYS } from '../../../utils/databaseMaintenance.ts';
import { DESTINATION_LABELS } from './CreateBackupDialog.tsx';
import Modal from './Modal.tsx';

const KEEP: Record<BackupFrequency, number> = { daily: 7, weekly: 4, monthly: 6 };

interface Props {
  schedule: BackupSchedule | null;
  timezones: string[];
  config: MaintenanceOverview['config'];
  onClose: () => void;
  onSaved: () => void;
}

const browserZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return 'Asia/Dhaka';
  }
};

// Adding or changing a backup schedule: how often, when (in a time zone), what, where, and how many to keep.
export default function ScheduleDialog({ schedule, timezones, config, onClose, onSaved }: Props) {
  const [form, setForm] = useState<SaveBackupScheduleRequest>(() =>
    schedule
      ? {
          name: schedule.name,
          enabled: schedule.enabled,
          frequency: schedule.frequency,
          time: schedule.time,
          timezone: schedule.timezone,
          dayOfWeek: schedule.dayOfWeek,
          dayOfMonth: schedule.dayOfMonth,
          type: schedule.type,
          collections: schedule.collections,
          destination: schedule.destination,
          keepLast: schedule.keepLast,
        }
      : {
          name: 'Daily backup',
          enabled: true,
          frequency: 'daily',
          time: '02:00',
          timezone: timezones.includes(browserZone()) ? browserZone() : 'Asia/Dhaka',
          dayOfWeek: 0,
          dayOfMonth: 1,
          type: 'full',
          collections: [],
          destination: config.defaultDestination,
          keepLast: KEEP.daily,
        },
  );
  const [collections, setCollections] = useState<DatabaseCollectionOption[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});

  useEffect(() => {
    if (form.type !== 'selective' || collections) return;
    databaseMaintenanceApi
      .collections()
      .then((res) => setCollections(res.collections))
      .catch(() => setCollections([]));
  }, [form.type, collections]);

  const set = <K extends keyof SaveBackupScheduleRequest>(key: K, value: SaveBackupScheduleRequest[K]) => setForm((f) => ({ ...f, [key]: value }));
  const chosen = form.collections ?? [];

  const save = async () => {
    setSaving(true);
    setError('');
    setFields({});
    const body: SaveBackupScheduleRequest = {
      ...form,
      name: form.name.trim(),
      dayOfWeek: form.frequency === 'weekly' ? form.dayOfWeek : null,
      dayOfMonth: form.frequency === 'monthly' ? form.dayOfMonth : null,
      collections: form.type === 'selective' ? chosen : [],
    };
    try {
      if (schedule) await databaseMaintenanceApi.updateSchedule(schedule.id, body);
      else await databaseMaintenanceApi.createSchedule(body);
      onSaved();
    } catch (err) {
      const problem = readApiError(err);
      setError(problem.message);
      setFields(problem.fields as Record<string, string>);
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      wide
      title={schedule ? 'Change schedule' : 'New backup schedule'}
      description="Scheduled backups are verified, and old ones beyond the limit are removed afterwards (never the newest good backup, nor protected ones)."
      busy={saving}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" onClick={save} disabled={saving || form.name.trim().length < 2 || (form.type === 'selective' && chosen.length === 0)}>
            {saving && <Loader2 size={15} className="spin" aria-hidden="true" />} Save schedule
          </button>
        </>
      }
    >
      <div className="dbm-form">
        <div className="dbm-form__row">
          <label className="dbm-field">
            <span>Name</span>
            <input type="text" value={form.name} maxLength={80} onChange={(e) => set('name', e.target.value)} aria-invalid={Boolean(fields.name)} />
            {fields.name && <small className="dbm-error">{fields.name}</small>}
          </label>
          <label className="dbm-field">
            <span>How often</span>
            <select
              value={form.frequency}
              onChange={(e) => {
                const frequency = e.target.value as BackupFrequency;
                setForm((f) => ({ ...f, frequency, keepLast: schedule ? f.keepLast : KEEP[frequency], name: schedule ? f.name : `${frequency[0].toUpperCase()}${frequency.slice(1)} backup` }));
              }}
            >
              <option value="daily">Every day</option>
              <option value="weekly">Every week</option>
              <option value="monthly">Every month</option>
            </select>
          </label>
        </div>
        <div className="dbm-form__row">
          {form.frequency === 'weekly' && (
            <label className="dbm-field">
              <span>Day</span>
              <select value={form.dayOfWeek ?? 0} onChange={(e) => set('dayOfWeek', Number(e.target.value))}>
                {WEEKDAYS.map((d, i) => (
                  <option key={d} value={i}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
          )}
          {form.frequency === 'monthly' && (
            <label className="dbm-field">
              <span>Day of the month</span>
              <select value={form.dayOfMonth ?? 1} onChange={(e) => set('dayOfMonth', Number(e.target.value))}>
                {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="dbm-field">
            <span>Time</span>
            <input type="time" value={form.time} onChange={(e) => set('time', e.target.value)} aria-invalid={Boolean(fields.time)} />
          </label>
          <label className="dbm-field">
            <span>Time zone</span>
            <select value={form.timezone} onChange={(e) => set('timezone', e.target.value)}>
              {(timezones.includes(form.timezone) ? timezones : [form.timezone, ...timezones]).map((z) => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="dbm-form__row">
          <label className="dbm-field">
            <span>What</span>
            <select value={form.type} onChange={(e) => set('type', e.target.value as SaveBackupScheduleRequest['type'])}>
              <option value="full">Full backup</option>
              <option value="selective">Chosen collections</option>
            </select>
          </label>
          <label className="dbm-field">
            <span>Store in</span>
            <select value={form.destination} onChange={(e) => set('destination', e.target.value as SaveBackupScheduleRequest['destination'])}>
              {(config.destinations.length ? config.destinations : [config.defaultDestination]).map((d) => (
                <option key={d} value={d}>
                  {DESTINATION_LABELS[d]}
                </option>
              ))}
            </select>
          </label>
          <label className="dbm-field">
            <span>Keep the last</span>
            <input type="number" min={1} max={365} value={form.keepLast} onChange={(e) => set('keepLast', Number(e.target.value) || 1)} aria-invalid={Boolean(fields.keepLast)} />
            <small className="dbm-muted">backups from this schedule</small>
          </label>
        </div>
        {form.type === 'selective' && (
          <div className="dbm-collections">
            <div className="dbm-collections__head">
              <strong>Collections</strong>
            </div>
            {!collections ? (
              <div className="acc-skeleton-lines" aria-busy="true">
                <span className="skeleton" />
              </div>
            ) : (
              <div className="dbm-collections__grid">
                {collections.map((c) => (
                  <label key={c.name} className={chosen.includes(c.name) ? 'is-active' : ''}>
                    <input
                      type="checkbox"
                      checked={chosen.includes(c.name)}
                      onChange={() => set('collections', chosen.includes(c.name) ? chosen.filter((n) => n !== c.name) : [...chosen, c.name])}
                    />
                    <span>
                      <strong className="dbm-mono">{c.name}</strong>
                      {c.critical && <small>important</small>}
                    </span>
                  </label>
                ))}
              </div>
            )}
          </div>
        )}
        <label className="dbm-switch">
          <input type="checkbox" checked={form.enabled} onChange={(e) => set('enabled', e.target.checked)} />
          <span>
            <strong>Schedule switched on</strong>
          </span>
        </label>
        {error && (
          <p className="dbm-note dbm-note--error" role="alert">
            <AlertCircle size={15} aria-hidden="true" /> {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
