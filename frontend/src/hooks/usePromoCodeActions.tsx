import { useState } from 'react';
import { promoCodeApi } from '../api/promoCodeApi.ts';
import { useShop } from '../context/ShopContext.tsx';
import type { PromoCode } from '../types/coupon.ts';
import { readApiError } from '../utils/accountValidation.ts';
import ConfirmDialog from '../components/common/ConfirmDialog.tsx';

/**
 * Switching a promo code on or off, and deleting it. Switching off and deleting ask first; render `dialogs`
 * somewhere on the page.
 */
export default function usePromoCodeActions(onChanged: () => void, onDeleted: () => void = onChanged) {
  const { notify } = useShop();
  const [asking, setAsking] = useState<{ code: PromoCode; what: 'disable' | 'delete' } | null>(null);
  /** The id of the code being changed. */
  const [busy, setBusy] = useState('');

  const run = async (code: PromoCode, what: 'enable' | 'disable' | 'delete') => {
    if (busy) return;
    setBusy(code.id);
    try {
      if (what === 'delete') await promoCodeApi.remove(code.id);
      else await promoCodeApi.setEnabled(code.id, what === 'enable');
      notify(`${code.code} was ${what === 'delete' ? 'deleted' : what === 'enable' ? 'switched on' : 'switched off'}.`);
      (what === 'delete' ? onDeleted : onChanged)();
    } catch (err) {
      notify(readApiError(err).message, { title: `Couldn’t change ${code.code}`, variant: 'error' });
      onChanged(); // it may have been used or deleted meanwhile
    } finally {
      setBusy('');
      setAsking(null);
    }
  };

  const deleting = asking?.what === 'delete';
  return {
    busy,
    toggle: (code: PromoCode) => (code.enabled ? setAsking({ code, what: 'disable' }) : run(code, 'enable')),
    askDelete: (code: PromoCode) => setAsking({ code, what: 'delete' }),
    dialogs: (
      <ConfirmDialog
        open={Boolean(asking)}
        title={`${deleting ? 'Delete' : 'Switch off'} ${asking?.code.code ?? ''}?`}
        message={
          deleting
            ? 'No order was placed with this code yet. Deleting it can’t be undone.'
            : 'Customers can’t use it until you switch it on again. Orders that were already placed keep their discount.'
        }
        confirmLabel={deleting ? 'Delete code' : 'Switch off'}
        busy={Boolean(busy)}
        onConfirm={() => asking && run(asking.code, asking.what)}
        onCancel={() => setAsking(null)}
      />
    ),
  };
}
