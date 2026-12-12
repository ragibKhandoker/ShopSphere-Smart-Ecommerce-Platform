import ProductCard from './ProductCard.tsx';

function SkeletonCard() {
  return (
    <div className="product-card product-card--skeleton" aria-hidden="true">
      <div className="product-card__media skeleton" />
      <div className="product-card__body">
        <span className="skeleton skeleton--line" style={{ width: '40%' }} />
        <span className="skeleton skeleton--line" />
        <span className="skeleton skeleton--line" style={{ width: '60%' }} />
      </div>
    </div>
  );
}

export default function ProductGrid({ products, loading, skeletons = 8, emptyText = 'No products found.', showStock = false, showAvailability = false }) {
  if (loading) {
    return (
      <div className="product-grid">
        {Array.from({ length: skeletons }, (_, i) => (
          <SkeletonCard key={i} />
        ))}
      </div>
    );
  }

  if (!products?.length) return <div className="empty-state">{emptyText}</div>;

  return (
    <div className="product-grid">
      {products.map((p) => (
        <ProductCard key={p.id} product={p} showStock={showStock} showAvailability={showAvailability} />
      ))}
    </div>
  );
}
