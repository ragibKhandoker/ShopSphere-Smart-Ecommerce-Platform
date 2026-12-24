import { useState, type ReactNode } from 'react';
import { sellerApi } from '../api/sellerApi.ts';
import AnswerRequestDialog from '../components/orders/AnswerRequestDialog.tsx';
import CancelItemsDialog from '../components/orders/CancelItemsDialog.tsx';
import UpdateOrderDialog from '../components/seller/orders/UpdateOrderDialog.tsx';
import { useShop } from '../context/ShopContext.tsx';
import type { SellerOrder, SellerOrderDetails } from '../types/seller.ts';
import { readApiError } from '../utils/accountValidation.ts';
import { sellerLines } from '../utils/cancellation.ts';

type FieldErrors = Record<string, string | undefined>;
type Kind = 'update' | 'cancel' | 'accept' | 'decline';

export interface SellerOrderActions {
  startUpdate: (order: SellerOrder) => void;
  startCancel: (order: SellerOrder) => void;
  /** Yes or no to a customer who asked to cancel. */
  startAnswer: (order: SellerOrder, decision: 'accept' | 'decline') => void;
  /** Render once on the page. */
  dialogs: ReactNode;
}

/**
 * "Update status", "Cancel order" and the answer to a cancellation request in the Seller Center: the dialogs, the calls and the messages.
 * `onSaved` gets the order as it is now; `onStale` is called when it was changed by someone else.
 */
export default function useSellerOrderActions(onSaved: (order: SellerOrderDetails) => void, onStale: () => void): SellerOrderActions {
  const { notify } = useShop();
  const [open, setOpen] = useState<{ kind: Kind; order: SellerOrder; id: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});

  const start = (kind: Kind) => (order: SellerOrder) => {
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
      notify(message, { title: 'Couldn’t update the order', variant: 'error' });
      onStale();
    } finally {
      setBusy(false);
    }
  };

  const order = open?.order;
  return {
    startUpdate: start('update'),
    startCancel: start('cancel'),
    startAnswer: (target, decision) => start(decision)(target),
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
        <CancelItemsDialog
          key={`cancel-${open?.id ?? 0}`}
          role="seller"
          open={open?.kind === 'cancel'}
          orderNumber={order?.orderNumber ?? ''}
          lines={order ? sellerLines(order) : []}
          paid={order?.paymentStatus === 'paid'}
          errors={errors}
          busy={busy}
          onConfirm={(input) => order && save(() => sellerApi.cancelOrder(order.id, input), 'Cancelled')}
          onCancel={close}
        />
        <AnswerRequestDialog
          key={`answer-${open?.id ?? 0}`}
          decision={open?.kind === 'accept' || open?.kind === 'decline' ? open.kind : null}
          orderNumber={order?.orderNumber ?? ''}
          errors={errors}
          busy={busy}
          onConfirm={(input) => order && save(() => sellerApi.answerCancelRequest(order.id, input), 'Request answered')}
          onCancel={close}
        />
      </>
    ),
  };
}
