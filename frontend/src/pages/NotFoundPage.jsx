import { Link } from 'react-router-dom';
import { notFoundSeo } from '../../seo/pages.mjs';
import { site } from '../config/seo.ts';
import useSeo from '../hooks/useSeo.ts';

export default function NotFoundPage() {
  useSeo(notFoundSeo(site));
  return (
    <div className="container empty-state not-found">
      <h1>404</h1>
      <p>Sorry, we couldn’t find that page.</p>
      <Link to="/" className="btn btn--primary">
        Back to Home
      </Link>
    </div>
  );
}
