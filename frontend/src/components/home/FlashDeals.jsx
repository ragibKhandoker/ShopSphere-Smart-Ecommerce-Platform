import { Zap } from 'lucide-react';
import useCountdown from '../../hooks/useCountdown.js';
import { pad2 } from '../../utils/format.js';
import SectionTitle from '../common/SectionTitle.jsx';
import ProductGrid from '../product/ProductGrid.jsx';

function Countdown() {
  const { hours, minutes, seconds } = useCountdown();
  return (
    <div className="countdown" aria-label="Time left">
      <span className="countdown__label">Ends in</span>
      {[
        [hours, 'Hrs'],
        [minutes, 'Min'],
        [seconds, 'Sec'],
      ].map(([v, l]) => (
        <span key={l} className="countdown__box">
          <strong>{pad2(v)}</strong>
          <small>{l}</small>
        </span>
      ))}
    </div>
  );
}

export default function FlashDeals({ products, loading }) {
  return (
    <section className="section container">
      <div className="flash">
        <SectionTitle
          eyebrow={
            <>
              <Zap size={14} fill="currentColor" /> Today’s Deals
            </>
          }
          title="Flash Sale"
          linkTo="/shop?deal=flash"
        >
          <Countdown />
        </SectionTitle>
        <ProductGrid products={products} loading={loading} skeletons={5} showStock />
      </div>
    </section>
  );
}
