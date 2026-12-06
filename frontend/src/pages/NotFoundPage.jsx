import { Link } from 'react-router-dom';

export default function NotFoundPage() {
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
