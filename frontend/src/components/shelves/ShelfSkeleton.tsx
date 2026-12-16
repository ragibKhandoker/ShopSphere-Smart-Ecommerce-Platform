/** Placeholder cards while a shelf loads, the same size as the real ones so nothing jumps. */
export default function ShelfSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div className="carousel" aria-busy="true" aria-label="Loading products">
      <div className="carousel__track">
        {Array.from({ length: count }, (_, i) => (
          <div key={i} className="product-card product-card--skeleton" aria-hidden="true">
            <div className="product-card__media skeleton" />
            <div className="product-card__body">
              <span className="skeleton skeleton--line" style={{ width: '40%' }} />
              <span className="skeleton skeleton--line" />
              <span className="skeleton skeleton--line" style={{ width: '60%' }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
