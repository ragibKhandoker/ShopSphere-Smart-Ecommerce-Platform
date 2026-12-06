import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

interface SectionTitleProps {
  title: string;
  eyebrow?: string;
  linkTo?: string;
  linkLabel?: string;
  children?: ReactNode;
}

export default function SectionTitle({ eyebrow, title, linkTo, linkLabel = 'View all', children }: SectionTitleProps) {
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
            {linkLabel}
          </Link>
        )}
      </div>
    </div>
  );
}
