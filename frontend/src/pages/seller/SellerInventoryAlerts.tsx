import { PackageX, RefreshCw, TriangleAlert, Truck } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { sellerApi } from '../../api/sellerApi.ts';
import AccountPanel from '../../components/account/AccountPanel.tsx';
import StatisticsCard from '../../components/admin/StatisticsCard.tsx';
import AlertHistory from '../../components/seller/inventory/AlertHistory.tsx';
import RestockTable from '../../components/seller/inventory/RestockTable.tsx';
import StockDialog, { type StockEdit } from '../../components/seller/inventory/StockDialog.tsx';
import SellerStatusBanner from '../../components/seller/SellerStatusBanner.tsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useNotifications } from '../../context/NotificationContext.tsx';
import type { InventoryAlertProduct, InventoryAlertSummary } from '../../types/inventoryAlert.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatCount } from '../../utils/dashboard.ts';

// /seller/inventory-alerts (docs/INVENTORY_ALERTS.md): what is low or sold out now, and every alert so far.
// A sale in the meantime arrives as a live notification, and both lists follow it.
export default function SellerInventoryAlerts() {
  const { user } = useAuth();
  const { version } = useNotifications();
  const approved = user?.seller?.status === 'approved';
  const [summary, setSummary] = useState<InventoryAlertSummary | null>(null);
  const [error, setError] = useState('');
  const [unread, setUnread] = useState(0);
  /** Own changes; the live ones are in `version`. */
  const [saves, setSaves] = useState(0);
  const [editing, setEditing] = useState<{ product: InventoryAlertProduct; edit: StockEdit } | null>(null);
  // The dialog keeps its last texts while it closes.
  const [edit, setEdit] = useState<StockEdit>('stock');

  const load = useCallback(async () => {
    setError('');
    try {
      setSummary((await sellerApi.alertSummary()).summary);
    } catch (err) {
      setError(readApiError(err).message);
    }
  }, []);

  useEffect(() => {
    document.title = 'Inventory alerts | Seller Center';
  }, []);
  useEffect(() => {
    load();
  }, [load, version, saves]);

  const s = summary;
  return (
    <div className="seller-page">
      {user?.seller && <SellerStatusBanner seller={user.seller} />}

      {error && (
        <div className="inv-error" role="alert">
          <TriangleAlert size={17} aria-hidden="true" />
          <span>Couldn’t count your products: {error}</span>
          <button type="button" className="btn btn--ghost btn--sm" onClick={load}>
            <RefreshCw size={14} aria-hidden="true" /> Try again
          </button>
        </div>
      )}
      {(s || !error) && (
        <div className="dash-stats inv-stats">
          <StatisticsCard loading={!s} title="Total Low-Stock Products" icon={TriangleAlert} tone="warning" value={s && formatCount(s.lowStock)} hint="At or below their threshold" />
          <StatisticsCard loading={!s} title="Total Sold-Out Products" icon={PackageX} tone="danger" value={s && formatCount(s.soldOut)} hint="Customers can’t order them" />
          <StatisticsCard
            loading={!s}
            title="Products Requiring Restocking"
            icon={Truck}
            value={s && formatCount(s.needRestocking)}
            hint={s && `Of ${formatCount(s.products)} ${s.products === 1 ? 'product' : 'products'} on sale`}
          />
        </div>
      )}

      <AccountPanel title="Inventory Alerts" description="Products that are running low or sold out right now.">
        <RestockTable
          summary={summary}
          version={version + saves}
          canEdit={approved}
          onEdit={(product, what) => {
            setEdit(what);
            setEditing({ product, edit: what });
          }}
        />
      </AccountPanel>

      <AccountPanel
        title={unread ? `Alert history (${unread} unread)` : 'Alert history'}
        description="You get one alert when a product reaches its threshold and one when it sells out. After restocking it starts again."
      >
        <AlertHistory onUnread={setUnread} />
      </AccountPanel>

      <StockDialog product={editing?.product ?? null} edit={edit} onClose={() => setEditing(null)} onSaved={() => setSaves((n) => n + 1)} />
    </div>
  );
}
