import { Undo2 } from 'lucide-react';
import { useState } from 'react';
import { ordersApi } from '../../api/ordersApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import type { Fulfillment, Order } from '../../types/order.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';
import { returnableParts, returnLines } from '../../utils/returns.ts';
import ReturnItemsDialog from './ReturnItemsDialog.tsx';

interface CustomerReturnProps {
  order: Order;
  onSaved: (order: Order) => void;
  /** Someone else changed the order in the meantime. */
  onStale: () => void;
}

/** "Return items" for each delivered package that is still inside its return window. */
export default function CustomerReturn({ order, onSaved, onStale }: CustomerReturnProps) {
  const { notify } = useShop();
  const [open, setOpen] = useState<{ part: Fulfillment; id: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const parts = returnableParts(order);
  if (!parts.length && !open) return null;
  const several = order.fulfillments.length > 1;

  const start = (part: Fulfillment) => {
    setErrors({});
    setOpen((last) => ({ part, id: (last?.id ?? 0) + 1 }));
  };

  const save = async (input: Parameters<typeof ordersApi.requestReturn>[1]) => {
    setBusy(true);
    setErrors({});
    try {
      const res = await ordersApi.requestReturn(order.id, input);
      setOpen(null);
      notify('The seller will look at it soon. We’ll email you their answer.', { title: 'Return requested' });
      onSaved(res.order);
    } catch (err) {
      const { message, fields } = readApiError(err);
      if (Object.keys(fields).length) return setErrors(fields);
      setOpen(null);
      notify(message, { title: 'Couldn’t ask to return', variant: 'error' });
      onStale();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {parts.length > 0 && (
        <div className="cancel-actions return-actions">
          {parts.map((f) => (
            <button key={f.id} type="button" className="btn btn--ghost btn--sm" onClick={() => start(f)}>
              <Undo2 size={16} aria-hidden="true" /> Return items{several && ` from ${f.shopName || 'ShopSphere'}`}
            </button>
          ))}
          <small>
            {parts.length === 1 && parts[0].returnUntil ? `You can ask until ${formatDateTime(parts[0].returnUntil)}.` : 'For a few days after delivery.'} Unused, in the original box.
          </small>
        </div>
      )}
      {open && (
        <ReturnItemsDialog
          key={`return-${open.id}`}
          open
          orderNumber={order.orderNumber}
          fulfillmentId={open.part.id}
          shopName={open.part.shopName}
          until={open.part.returnUntil}
          lines={returnLines(order, open.part)}
          errors={errors}
          busy={busy}
          onConfirm={save}
          onCancel={() => setOpen(null)}
        />
      )}
    </>
  );
}
