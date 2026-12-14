import { useState, type ReactNode } from 'react';
import { sellerApi } from '../api/sellerApi.ts';
import CancelOrderDialog from '../components/seller/orders/CancelOrderDialog.tsx';
import UpdateOrderDialog from '../components/seller/orders/UpdateOrderDialog.tsx';
import { useShop } from '../context/ShopContext.tsx';
import type { SellerOrder, SellerOrderDetails } from '../types/seller.ts';
import { readApiError } from '../utils/accountValidation.ts';

type FieldErrors = Record<string, string | undefined>;

export interface SellerOrderActions {
  startUpdate: (order: SellerOrder) => void;
  startCancel: (order: SellerOrder) => void;
  /** Render once on the page. */
  dialogs: ReactNode;
}

/**
 * "Update status" and "Cancel order" of the Seller Center: the dialogs, the calls and the messages.
 * `onSaved` gets the order as it is now; `onStale` is called when it was changed by someone else.
 */
export default function useSellerOrderActions(onSaved: (order: SellerOrderDetails) => void, onStale: () => void): SellerOrderActions {
  const { notify } = useShop();
  const [open, setOpen] = useState<{ kind: 'update' | 'cancel'; order: SellerOrder; id: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});

  const start = (kind: 'update' | 'cancel') => (order: SellerOrder) => {
    setErrors({});
    // A new id each time, so the dialog starts empty.
    setOpen((last) => ({ kind, order, id: (last?.id ?? 0) + 1 }));
  };
  const close = () => setOpen(null);

  const save = async (call: () => ReturnType<typeof sellerApi.updateOrder>, title: string) => {
    setBusy(true);
    setErrors({});
    try {
      const { order, message } = await call();
      close();
      notify(`#${order.orderNumber}: ${message}. The customer gets an email.`, { title });
      onSaved(order);
    } catch (err) {
      const { message, fields } = readApiError(err);
      // Wrong input stays in the dialog. Anything else is about the order, which may look different now.
      if (Object.keys(fields).some((f) => f !== 'status')) return setErrors(fields);
      close();
      notify(message, { title: 'Couldn’t update the order', variant: 'info' });
      onStale();
    } finally {
      setBusy(false);
    }
  };

  const order = open?.order;
  return {
    startUpdate: start('update'),
    startCancel: start('cancel'),
    dialogs: (
      <>
        <UpdateOrderDialog
          key={`update-${open?.id ?? 0}`}
          order={open?.kind === 'update' ? open.order : null}
          errors={errors}
          busy={busy}
          onConfirm={(input) => order && save(() => sellerApi.updateOrder(order.id, input), 'Order updated')}
          onCancel={close}
        />
        <CancelOrderDialog
          key={`cancel-${open?.id ?? 0}`}
          order={open?.kind === 'cancel' ? open.order : null}
          error={errors.reason}
          busy={busy}
          onConfirm={(reason) => order && save(() => sellerApi.cancelOrder(order.id, { reason }), 'Order cancelled')}
          onCancel={close}
        />
      </>
    ),
  };
}
