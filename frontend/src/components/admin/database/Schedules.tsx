import { AlertCircle, CalendarClock, Pencil, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { databaseMaintenanceApi } from '../../../api/databaseMaintenanceApi.ts';
import { useShop } from '../../../context/ShopContext.tsx';
import type { BackupSchedule, MaintenanceOverview } from '../../../types/databaseMaintenance.ts';
import { readApiError } from '../../../utils/accountValidation.ts';
import { WEEKDAYS } from '../../../utils/databaseMaintenance.ts';
import { formatDateTime } from '../../../utils/orderStatus.ts';
import ConfirmDialog from '../../common/ConfirmDialog.tsx';
import ScheduleDialog from './ScheduleDialog.tsx';

const describe = (s: BackupSchedule) => {
  const when = s.frequency === 'daily' ? 'Every day' : s.frequency === 'weekly' ? `Every ${WEEKDAYS[s.dayOfWeek ?? 0]}` : `Monthly on day ${s.dayOfMonth}`;
  return `${when} at ${s.time} (${s.timezone}) · ${s.type === 'full' ? 'full' : `${s.collections.length} collections`} · keeps the last ${s.keepLast}`;
};

// Backup schedules: daily, weekly or monthly, each in its own time zone.
export default function Schedules({ config, onChanged }: { config: MaintenanceOverview['config']; onChanged: () => void }) {
  const { notify } = useShop();
  const [data, setData] = useState<{ schedules: BackupSchedule[]; timezones: string[] } | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<BackupSchedule | 'new' | null>(null);
  const [deleting, setDeleting] = useState<BackupSchedule | null>(null);
  const [working, setWorking] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await databaseMaintenanceApi.schedules();
      setData({ schedules: res.schedules, timezones: res.timezones });
      setError('');
    } catch (err) {
      setError(readApiError(err).message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const remove = async () => {
    if (!deleting) return;
    setWorking(true);
    try {
      await databaseMaintenanceApi.deleteSchedule(deleting.id);
      notify('Backups it already made are kept.', { title: 'Schedule deleted', variant: 'success' });
      load();
      onChanged();
    } catch (err) {
      notify(readApiError(err).message, { title: 'Couldn’t delete', variant: 'error' });
    } finally {
      setDeleting(null);
      setWorking(false);
    }
  };

  return (
    <section className="dbm-section" aria-labelledby="dbm-schedules">
      <header className="dbm-section__head">
        <h3 id="dbm-schedules">
          <CalendarClock size={18} aria-hidden="true" /> Schedules
        </h3>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => setEditing('new')} disabled={!data}>
          <Plus size={15} aria-hidden="true" /> Add schedule
        </button>
      </header>
      {error ? (
        <p className="dbm-note dbm-note--error">
          <AlertCircle size={15} aria-hidden="true" /> {error}
        </p>
      ) : !data ? (
        <div className="acc-skeleton-lines" aria-busy="true">
          <span className="skeleton" />
        </div>
      ) : data.schedules.length === 0 ? (
        <p className="dbm-muted">No schedules. Add a daily backup so there is always a recent copy.</p>
      ) : (
        <ul className="dbm-schedules">
          {data.schedules.map((s) => (
            <li key={s.id} className={s.enabled ? '' : 'is-off'}>
              <div className="dbm-cell">
                <strong>
                  {s.name} {!s.enabled && <span className="dbm-badge dbm-badge--off">Off</span>}
                </strong>
                <small className="dbm-muted">{describe(s)}</small>
                <small className="dbm-muted">
                  Next: {s.enabled && s.nextRunAt ? formatDateTime(s.nextRunAt) : '—'} · Last:{' '}
                  {s.lastRunAt ? `${formatDateTime(s.lastRunAt)} (${s.lastStatus ?? '—'})` : 'never'}
                </small>
                {s.lastError && <small className="dbm-error">{s.lastError}</small>}
              </div>
              <div className="dbm-actions">
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => setEditing(s)} aria-label={`Change ${s.name}`}>
                  <Pencil size={14} aria-hidden="true" /> Edit
                </button>
                <button type="button" className="btn btn--ghost btn--sm dbm-danger-btn" onClick={() => setDeleting(s)} aria-label={`Delete ${s.name}`}>
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing && data && (
        <ScheduleDialog
          schedule={editing === 'new' ? null : editing}
          timezones={data.timezones}
          config={config}
          onClose={() => setEditing(null)}
          onSaved={() => {
            notify('The next backup time is shown in the list.', { title: 'Schedule saved', variant: 'success' });
            setEditing(null);
            load();
            onChanged();
          }}
        />
      )}
      <ConfirmDialog
        open={Boolean(deleting)}
        title="Delete this schedule?"
        message={`“${deleting?.name ?? ''}” stops making backups. The backups it already made are kept.`}
        confirmLabel="Delete schedule"
        busy={working}
        onConfirm={remove}
        onCancel={() => setDeleting(null)}
      />
    </section>
  );
}
