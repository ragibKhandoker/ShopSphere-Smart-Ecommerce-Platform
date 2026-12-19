import { useEffect, useRef, useState } from 'react';
import { sellerApi } from '../../../api/sellerApi.ts';
import { useShop } from '../../../context/ShopContext.tsx';
import type { InventoryAlertProduct } from '../../../types/inventoryAlert.ts';
import { readApiError } from '../../../utils/accountValidation.ts';
import Field from '../../common/ProductField.tsx';
import QaDialog from '../../questions/QaDialog.tsx';

/** What is being changed: how many there are, or at how many the seller is alerted. */
export type StockEdit = 'stock' | 'threshold';

interface StockDialogProps {
  /** null: closed. */
  product: InventoryAlertProduct | null;
  edit: StockEdit;
  onClose: () => void;
  onSaved: () => void;
}

// The same limits as the server (validators/productValidator.ts).
const MAX = { stock: 100_000, threshold: 10_000 };
const ADD = [10, 25, 50, 100];

const check = (edit: StockEdit, value: string) => {
  const n = Number(value);
  if (value.trim() === '' || !Number.isInteger(n) || n < 0 || n > MAX[edit]) return `Enter a whole number from 0 to ${MAX[edit]}`;
  return '';
};

/** What the new number means for the alerts, while it is being typed. */
const outcome = (stock: number, threshold: number) => {
  if (stock === 0) return 'Sold out: customers can’t order it.';
  if (stock <= threshold) return `Still at or below the low stock alert (${threshold}).`;
  return `Above the low stock alert (${threshold}): the alert is reset.`;
};

/** Update Stock and Edit Low-Stock Threshold, without leaving the Inventory Alerts page. */
export default function StockDialog({ product, edit, onClose, onSaved }: StockDialogProps) {
  const { notify } = useShop();
  const [value, setValue] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!product) return;
    setValue(String(edit === 'stock' ? product.stock : product.lowStockThreshold));
    setFieldError('');
    setError('');
    // The dialog is open by now, and its close button has the focus.
    requestAnimationFrame(() => input.current?.select());
  }, [product, edit]);

  const change = (next: string) => {
    setValue(next);
    setFieldError('');
    setError('');
  };

  const save = async () => {
    if (!product) return;
    const problem = check(edit, value);
    setFieldError(problem);
    if (problem) return;
    setBusy(true);
    setError('');
    try {
      if (edit === 'stock') {
        await sellerApi.updateProduct(product.id, { stock: Number(value) });
        notify(`“${product.title}” now has ${value} in stock.`, { title: 'Stock updated' });
      } else {
        const { message } = await sellerApi.setLowStockThreshold(product.id, Number(value));
        notify(`${message}.`, { title: 'Low stock alert saved' });
      }
      onSaved();
      onClose();
    } catch (err) {
      const { message, fields } = readApiError(err);
      const own = fields[edit === 'stock' ? 'stock' : 'lowStockThreshold'];
      if (own) setFieldError(own);
      else setError(message);
    } finally {
      setBusy(false);
    }
  };

  const stock = edit === 'stock';
  const valid = !check(edit, value);
  const hint =
    valid && product ? (stock ? outcome(Number(value), product.lowStockThreshold) : value === '0' ? 'Only told when it is sold out.' : outcome(product.stock, Number(value))) : '';

  return (
    <QaDialog
      open={Boolean(product)}
      title={stock ? 'Update stock' : 'Edit low-stock threshold'}
      subtitle={<span className="qa-dialog__product">{product?.title}</span>}
      submitLabel={stock ? 'Save stock' : 'Save threshold'}
      busy={busy}
      error={error}
      onSubmit={save}
      onClose={onClose}
    >
      <div className="inv-dialog">
        <dl className="inv-dialog__now">
          <div>
            <dt>Current stock</dt>
            <dd>{product?.stock ?? 0}</dd>
          </div>
          <div>
            <dt>Low-stock threshold</dt>
            <dd>{product?.lowStockThreshold ?? 0}</dd>
          </div>
        </dl>
        <Field label={stock ? 'New stock quantity' : 'Alert me when this many or fewer are left'} error={fieldError} hint={hint}>
          <input
            ref={input}
            type="number"
            inputMode="numeric"
            min={0}
            max={MAX[edit]}
            step={1}
            value={value}
            onChange={(e) => change(e.target.value)}
            disabled={busy}
          />
        </Field>
        {stock && (
          <div className="inv-dialog__add" role="group" aria-label="Add to the stock">
            {ADD.map((n) => (
              <button key={n} type="button" onClick={() => change(String(Math.min(MAX.stock, (Number(value) || 0) + n)))} disabled={busy}>
                +{n}
              </button>
            ))}
          </div>
        )}
      </div>
    </QaDialog>
  );
}
