import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';

export default function SectionTitle({ eyebrow, title, linkTo, linkLabel = 'View all', children }) {
  return (
    <div className="section-title">
      <div>
        {eyebrow && <span className="section-title__eyebrow">{eyebrow}</span>}
        <h2 className="section-title__heading">{title}</h2>
      </div>
      <div className="section-title__aside">
        {children}
        {linkTo && (
          <Link to={linkTo} className="section-title__link">
            {linkLabel} <ArrowRight size={16} />
          </Link>
        )}
      </div>
    </div>
  );
}
