import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { cancellationApi } from '../../api/cancellationApi.ts';
import AccountPanel from '../../components/account/AccountPanel.tsx';
import CancellationList from '../../components/admin/CancellationList.tsx';
import CancelRequestList from '../../components/admin/CancelRequestList.tsx';
import ReturnList from '../../components/admin/ReturnList.tsx';
import StockMovements from '../../components/orders/StockMovements.tsx';

const TABS = [
  { value: 'records', label: 'Cancellations' },
  { value: 'requests', label: 'Requests' },
  { value: 'refunds', label: 'Refunds' },
  { value: 'returns', label: 'Returns' },
  { value: 'stock', label: 'Stock history' },
] as const;
const ABOUT: Record<(typeof TABS)[number]['value'], string> = {
  records: 'Everything that customers, sellers and ShopSphere cancelled. To cancel an order, go to Manage orders.',
  requests: 'Customers who ask to cancel what is already being prepared. The seller answers, or you do.',
  refunds: 'Cancelled after it was paid for. Send the money back first, then record it here.',
  returns: 'Delivered items that customers asked to send back. Sellers answer for their shops; you answer for ShopSphere’s own products, can step in, and record the refund once items are back.',
  stock: 'What orders took out of stock, and what cancellations and returns put back.',
};
const orderPath = (id: string) => `/my-orders/${id}`;

type Totals = { openRequests: number; openRefunds: number };

// /admin/cancellations?tab=: cancellations, requests of customers, refunds and stock changes of all orders.
export default function AdminCancellationsPage() {
  const [params] = useSearchParams();
  const tab = TABS.find((t) => t.value === params.get('tab'))?.value ?? 'records';
  const [totals, setTotals] = useState<Totals>({ openRequests: 0, openRefunds: 0 });
  const [openReturns, setOpenReturns] = useState(0);
  const badge = { records: 0, requests: totals.openRequests, refunds: totals.openRefunds, returns: openReturns, stock: 0 };

  useEffect(() => {
    document.title = 'Cancellations | ShopSphere admin';
  }, []);

  // The numbers on the tabs are a help, not worth an error of their own.
  const refreshTotals = useCallback(() => {
    cancellationApi.list({ limit: 1 }).then(setTotals, () => {});
    cancellationApi.returns({ limit: 1 }).then((r) => setOpenReturns(r.open), () => {});
  }, []);
  // On phones the tabs scroll sideways: keep the open one in view.
  const tabs = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = tabs.current;
    const active = nav?.querySelector<HTMLElement>('.is-active');
    if (!nav || !active) return;
    const offset = active.getBoundingClientRect().left - nav.getBoundingClientRect().left + nav.scrollLeft;
    nav.scrollTo({ left: offset - (nav.clientWidth - active.offsetWidth) / 2 });
  }, [tab]);

  const listLoads = tab === 'records' || tab === 'refunds';
  useEffect(() => {
    if (!listLoads) refreshTotals();
  }, [listLoads, refreshTotals]);

  return (
    <AccountPanel title="Cancellations" description={ABOUT[tab]}>
      <nav ref={tabs} className="admin-filters cancel-tabs" aria-label="Cancellations">
        {TABS.map((t) => (
          <Link key={t.value} to={`/admin/cancellations${t.value === 'records' ? '' : `?tab=${t.value}`}`} className={tab === t.value ? 'is-active' : ''} aria-current={tab === t.value ? 'page' : undefined}>
            {t.label}
            {badge[t.value] > 0 && <span aria-label={`${badge[t.value]} waiting`}>{badge[t.value]}</span>}
          </Link>
        ))}
      </nav>
      {tab === 'requests' ? (
        <CancelRequestList onAnswered={refreshTotals} />
      ) : tab === 'returns' ? (
        <ReturnList onOpen={setOpenReturns} />
      ) : tab === 'stock' ? (
        <StockMovements load={cancellationApi.stockMovements} orderPath={orderPath} />
      ) : (
        <CancellationList key={tab} refundsOnly={tab === 'refunds'} onTotals={setTotals} />
      )}
    </AccountPanel>
  );
}
