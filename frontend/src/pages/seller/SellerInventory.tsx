import { useEffect } from 'react';
import { sellerApi } from '../../api/sellerApi.ts';
import AccountPanel from '../../components/account/AccountPanel.tsx';
import StockMovements from '../../components/orders/StockMovements.tsx';

const orderPath = (id: string) => `/seller/orders/${id}`;

// /seller/inventory: what orders took from the seller's stock, and what cancellations put back.
export default function SellerInventory() {
  useEffect(() => {
    document.title = 'Stock history | Seller Center';
  }, []);
  return (
    <AccountPanel title="Stock history" description="Orders take products out of your stock, and cancelled items go back by themselves.">
      <StockMovements load={sellerApi.stockMovements} orderPath={orderPath} />
    </AccountPanel>
  );
}
