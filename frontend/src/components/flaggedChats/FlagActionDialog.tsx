import type { ChatFlagAssigneesResponse, ChatFlagDetails, ChatFlagTeam } from '@shopsphere/shared';
import { useEffect, useState } from 'react';
import { flaggedChatApi } from '../../api/flaggedChatApi.ts';
import { ApiError } from '../../api/client.ts';
import { useShop } from '../../context/ShopContext.tsx';
import { readApiError } from '../../utils/accountValidation.ts';
import { LEVEL_LABELS, TEAM_LABELS } from '../../utils/flaggedChats.ts';
import ConfirmDialog from '../common/ConfirmDialog.tsx';

export type FlagAction = 'review' | 'reopen' | 'assign' | 'escalate' | 'resolve' | 'dismiss' | 'export';

interface Copy {
  title: string;
  message: string;
  confirm: string;
  done: string;
  /** The text field. min 0: may stay empty. */
  field: string;
  min: number;
  max: number;
  tone: 'primary' | 'danger';
}
const COPY: Record<FlagAction, Copy> = {
  review: { title: 'Start the review?', message: 'Other admins see that somebody is looking at it.', confirm: 'Start review', done: 'Review started', field: 'Comment (optional)', min: 0, max: 300, tone: 'primary' },
  reopen: { title: 'Open this flag again?', message: 'It goes back to “Under review” with a new deadline.', confirm: 'Open again', done: 'Flag opened again', field: 'Why is it opened again?', min: 5, max: 300, tone: 'primary' },
  assign: { title: 'Assign this flag', message: 'They are told about it. Only admins who may work on it are listed.', confirm: 'Assign', done: 'Assignment saved', field: 'Comment (optional)', min: 0, max: 300, tone: 'primary' },
  escalate: { title: 'Escalate this flag?', message: 'The team you choose gets access to this conversation and is told about it.', confirm: 'Escalate', done: 'Flag escalated', field: 'Why is it escalated?', min: 5, max: 1000, tone: 'primary' },
  resolve: { title: 'Resolve this flag?', message: 'For something that really happened and was dealt with. This closes the flag; the customer isn’t told.', confirm: 'Resolve', done: 'Flag resolved', field: 'What was done?', min: 5, max: 2000, tone: 'primary' },
  dismiss: { title: 'Dismiss this flag?', message: 'For a false alarm. What was detected stays on record and counts as a false positive.', confirm: 'Dismiss', done: 'Flag dismissed', field: 'Why is it no problem?', min: 5, max: 2000, tone: 'danger' },
  export: { title: 'Export this conversation?', message: 'You get a text file with contact details, card numbers and passwords masked. The export and your reason are recorded.', confirm: 'Export', done: 'Export downloaded', field: 'Why do you need the file?', min: 5, max: 300, tone: 'primary' },
};

const download = (fileName: string, content: string) => {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
};

interface Props {
  action: FlagAction;
  flag: ChatFlagDetails;
  onClose: () => void;
  onChanged: (flag: ChatFlagDetails) => void;
  /** Somebody else changed it first. */
  onStale: () => void;
}

/** Asks before anything is done with a flag, and for the reason where one is needed. */
export default function FlagActionDialog({ action, flag, onClose, onChanged, onStale }: Props) {
  const { notify } = useShop();
  const copy = COPY[action];
  const [text, setText] = useState('');
  const [team, setTeam] = useState<ChatFlagTeam>(flag.teams.length === 1 && flag.teams[0] === 'security' ? 'compliance' : 'security');
  const [admins, setAdmins] = useState<ChatFlagAssigneesResponse['admins'] | null>(null);
  const [to, setTo] = useState(flag.assignedTo?.id ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (action !== 'assign') return;
    let alive = true;
    flaggedChatApi
      .assignees(flag.id)
      .then((r) => alive && setAdmins(r.admins))
      .catch((err) => alive && setError(readApiError(err).message));
    return () => {
      alive = false;
    };
  }, [action, flag.id]);

  const run = async () => {
    const value = text.trim();
    switch (action) {
      case 'review':
      case 'reopen':
        return flaggedChatApi.startReview(flag.id, value);
      case 'assign':
        return flaggedChatApi.assign(flag.id, to || null, value);
      case 'escalate':
        return flaggedChatApi.escalate(flag.id, team, value);
      case 'resolve':
        return flaggedChatApi.resolve(flag.id, value);
      case 'dismiss':
        return flaggedChatApi.dismiss(flag.id, value);
      case 'export': {
        const file = await flaggedChatApi.export(flag.id, value);
        download(file.fileName, file.content);
        return null;
      }
    }
  };
  const confirm = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await run();
      notify(copy.done, { variant: 'success' });
      if (res) onChanged(res.flag);
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'CHAT_FLAG_CONFLICT') {
        notify(err.message, { variant: 'error' });
        onStale();
        onClose();
        return;
      }
      setError(readApiError(err).message);
    } finally {
      setBusy(false);
    }
  };

  const length = text.trim().length;
  const incomplete = length < copy.min || (action === 'assign' && (!admins || to === (flag.assignedTo?.id ?? '')));
  return (
    <ConfirmDialog open title={copy.title} message={copy.message} confirmLabel={copy.confirm} tone={copy.tone} busy={busy} confirmDisabled={incomplete} onConfirm={confirm} onCancel={onClose}>
      <div className="fc-dialog">
        {action === 'assign' && (
          <label className="hlp-field">
            <span>Admin</span>
            <select value={to} onChange={(e) => setTo(e.target.value)} disabled={!admins}>
              <option value="">{admins ? 'Nobody' : 'Loading…'}</option>
              {admins?.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({LEVEL_LABELS[a.level]})
                </option>
              ))}
            </select>
          </label>
        )}
        {action === 'escalate' && (
          <label className="hlp-field">
            <span>Team</span>
            <select value={team} onChange={(e) => setTeam(e.target.value as ChatFlagTeam)}>
              {(['security', 'compliance'] as const).map((t) => (
                <option key={t} value={t}>
                  {TEAM_LABELS[t]}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="hlp-field">
          <span>{copy.field}</span>
          <textarea rows={3} maxLength={copy.max} value={text} onChange={(e) => setText(e.target.value)} aria-describedby="fc-dialog-hint" />
          <small id="fc-dialog-hint">{copy.min && length < copy.min ? `At least ${copy.min} characters` : `${text.length}/${copy.max}`}</small>
        </label>
        {error && (
          <p className="hlp-field__error" role="alert">
            {error}
          </p>
        )}
      </div>
    </ConfirmDialog>
  );
}
