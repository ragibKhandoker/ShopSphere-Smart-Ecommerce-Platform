import { Share2 } from 'lucide-react';
import { useState } from 'react';
import { useShop } from '../../context/ShopContext.tsx';
import { productShare, type ProductShare, type ShareableProduct } from '../../utils/productShare.ts';
import ShareProductDialog from './ShareProductDialog.tsx';

/** "Share product" on the product page, for guests and customers alike. */
export default function ShareProductButton({ product }: { product: ShareableProduct }) {
  const { notify } = useShop();
  const [share, setShare] = useState<ProductShare | null>(null);

  const open = () => {
    const made = productShare(product);
    if (made) setShare(made);
    else notify('This product can’t be shared right now. Please reload the page and try again.', { variant: 'error' });
  };

  return (
    <>
      <button type="button" className="share-btn" onClick={open} aria-haspopup="dialog" title="Share this product">
        <Share2 size={16} aria-hidden="true" />
        Share product
      </button>
      {share && <ShareProductDialog product={product} share={share} onClose={() => setShare(null)} />}
    </>
  );
}
