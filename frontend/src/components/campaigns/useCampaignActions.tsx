import { useState } from 'react';
import { adminCampaignApi } from '../../api/campaignApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import type { AdminCampaign } from '../../types/campaign.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import ConfirmDialog from '../common/ConfirmDialog.tsx';

export type CampaignAction = 'pause' | 'resume' | 'cancel' | 'delete';

const COPY: Record<CampaignAction, { title: string; message: string; label: string; tone: 'danger' | 'primary'; note: boolean }> = {
  pause: {
    title: 'Pause this campaign?',
    message: 'Its prices stop at once and it disappears from the shop. Its schedule is kept; resume it any time before it ends.',
    label: 'Pause campaign',
    tone: 'primary',
    note: true,
  },
  resume: { title: 'Resume this campaign?', message: 'Its prices apply again right away if its start time has passed.', label: 'Resume', tone: 'primary', note: false },
  cancel: {
    title: 'Cancel this campaign?',
    message: 'Its prices stop for good and it can’t be resumed. Orders already placed keep their prices.',
    label: 'Cancel campaign',
    tone: 'danger',
    note: true,
  },
  delete: { title: 'Delete this campaign?', message: 'It is removed from every list. Only campaigns without orders can be deleted.', label: 'Delete', tone: 'danger', note: false },
};

/** Pause, resume, cancel and delete, each behind a confirmation. */
export default function useCampaignActions(onDone: (action: CampaignAction) => void) {
  const { notify } = useShop();
  const [pending, setPending] = useState<{ campaign: Pick<AdminCampaign, 'id' | 'name'>; action: CampaignAction } | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const ask = (campaign: Pick<AdminCampaign, 'id' | 'name'>, action: CampaignAction) => {
    setNote('');
    setPending({ campaign, action });
  };

  const run = async () => {
    if (!pending) return;
    const { campaign, action } = pending;
    setBusy(true);
    try {
      const res =
        action === 'pause'
          ? await adminCampaignApi.pause(campaign.id, note.trim())
          : action === 'resume'
            ? await adminCampaignApi.resume(campaign.id)
            : action === 'cancel'
              ? await adminCampaignApi.cancel(campaign.id, note.trim())
              : await adminCampaignApi.remove(campaign.id);
      notify(res.message, { variant: 'success' });
      setPending(null);
      onDone(action);
    } catch (err) {
      notify(readApiError(err).message, { variant: 'error', title: 'Not done' });
    } finally {
      setBusy(false);
    }
  };

  const copy = pending ? COPY[pending.action] : null;
  const dialog = (
    <ConfirmDialog
      open={Boolean(pending)}
      title={copy?.title ?? ''}
      message={pending ? `“${pending.campaign.name}”: ${copy!.message}` : ''}
      confirmLabel={copy?.label}
      cancelLabel="Keep it"
      tone={copy?.tone ?? 'primary'}
      busy={busy}
      onConfirm={run}
      onCancel={() => setPending(null)}
    >
      {copy?.note && (
        <label className="qa-field qa-field--compact">
          <span>Note for the record (optional)</span>
          <textarea rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why, for other admins" />
        </label>
      )}
    </ConfirmDialog>
  );
  return { ask, dialog };
}

/** Which actions make sense for a campaign in this status. */
export const actionsFor = (c: Pick<AdminCampaign, 'status' | 'hasOrders'>): CampaignAction[] => {
  switch (c.status) {
    case 'draft':
      return ['delete'];
    case 'scheduled':
    case 'active':
      return ['pause', 'cancel'];
    case 'paused':
      return ['resume', 'cancel'];
    case 'cancelled':
      return c.hasOrders ? [] : ['delete'];
    default:
      return [];
  }
};
