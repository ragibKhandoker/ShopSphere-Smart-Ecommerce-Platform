import type { ChatAccessLevel, ChatFlagAdminsResponse } from '@shopsphere/shared';
import { useEffect, useState } from 'react';
import { flaggedChatApi } from '../../api/flaggedChatApi.ts';
import { useAuth } from '../../context/AuthContext.jsx';
import { useShop } from '../../context/ShopContext.tsx';
import { forgetChatFlagAccess } from '../../hooks/useChatFlagAccess.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { keysOf, LEVEL_HELP, LEVEL_LABELS } from '../../utils/flaggedChats.ts';
import ConfirmDialog from '../common/ConfirmDialog.tsx';
import { LoadError, Skeleton } from './flagUi.tsx';

type Admin = ChatFlagAdminsResponse['admins'][number];

/** Which admin may do what with flagged chats. For super admins. */
export default function FlagAccess() {
  const { notify } = useShop();
  const { user } = useAuth() as { user: { id: string } };
  const [admins, setAdmins] = useState<Admin[] | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [change, setChange] = useState<{ admin: Admin; level: ChatAccessLevel | null } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    flaggedChatApi
      .admins(controller.signal)
      .then((r) => setAdmins(r.admins))
      .catch((err) => !controller.signal.aborted && setError(readApiError(err).message));
    return () => controller.abort();
  }, [attempt]);

  const save = async () => {
    if (!change) return;
    setBusy(true);
    try {
      setAdmins((await flaggedChatApi.setAccess(change.admin.id, change.level)).admins);
      if (change.admin.id === user.id) {
        // Their own rights changed: everything on this page depends on them.
        forgetChatFlagAccess();
        window.location.reload();
        return;
      }
      notify(change.level ? `${change.admin.name} now has ${LEVEL_LABELS[change.level].toLowerCase()} access` : `${change.admin.name} has no access any more`, { variant: 'success' });
      setChange(null);
    } catch (err) {
      notify(readApiError(err).message, { variant: 'error' });
      setChange(null);
    } finally {
      setBusy(false);
    }
  };

  if (error) return <LoadError message={error} onRetry={() => setAttempt((n) => n + 1)} />;
  if (!admins) return <Skeleton rows={4} />;
  return (
    <div className="pa">
      <dl className="fc-levels">
        {keysOf(LEVEL_LABELS).map((l) => (
          <div key={l}>
            <dt>{LEVEL_LABELS[l]}</dt>
            <dd>{LEVEL_HELP[l]}</dd>
          </div>
        ))}
      </dl>
      <div className="hlp-admin-table">
        <table className="aia-table fc-table">
          <thead>
            <tr>
              <th scope="col">Admin</th>
              <th scope="col">Access to flagged chats</th>
            </tr>
          </thead>
          <tbody>
            {admins.map((a) => (
              <tr key={a.id}>
                <th scope="row" data-label="Admin">
                  {a.name}
                  {a.id === user.id && ' (you)'}
                  <small>
                    {a.email}
                    {!a.isActive && ', blocked'}
                  </small>
                </th>
                <td data-label="Access">
                  <select className="fc-select" aria-label={`Access of ${a.name}`} value={a.level ?? ''} onChange={(e) => setChange({ admin: a, level: (e.target.value || null) as ChatAccessLevel | null })}>
                    <option value="">No access</option>
                    {keysOf(LEVEL_LABELS).map((l) => (
                      <option key={l} value={l}>
                        {LEVEL_LABELS[l]}
                      </option>
                    ))}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ConfirmDialog
        open={change !== null}
        title={change?.level ? `Make ${change.admin.name} a ${LEVEL_LABELS[change.level].toLowerCase()}?` : `Take away ${change?.admin.name ?? ''}’s access?`}
        message={
          change?.level
            ? `${LEVEL_HELP[change.level]}. This is recorded in the access log.`
            : 'They can’t open flagged conversations any more, and what was assigned to them is free again. This is recorded in the access log.'
        }
        confirmLabel={change?.level ? 'Give access' : 'Take away'}
        tone={change?.level ? 'primary' : 'danger'}
        busy={busy}
        onConfirm={save}
        onCancel={() => setChange(null)}
      />
    </div>
  );
}
