import { initials } from '../../utils/format.js';
import SectionTitle from '../common/SectionTitle.jsx';
import Rating from '../product/Rating.jsx';

export default function Testimonials({ items }) {
  if (!items.length) return null;
  return (
    <section className="section container">
      <SectionTitle eyebrow="Testimonials" title="What Our Customers Say" />
      <div className="testimonials">
        {items.map((t) => (
          <figure key={t._id} className="testimonial">
            <Rating value={t.rating} size={16} />
            <blockquote>{t.text}</blockquote>
            <figcaption>
              <span className="testimonial__avatar">{initials(t.name)}</span>
              <span>
                <strong>{t.name}</strong>
                <small>
                  {t.location}, verified buyer
                </small>
              </span>
            </figcaption>
            {t.product && <p className="testimonial__product">Purchased: {t.product}</p>}
          </figure>
        ))}
      </div>
    </section>
  );
}
