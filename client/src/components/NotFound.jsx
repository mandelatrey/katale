import { Link, useLocation } from 'react-router-dom';
import { ROUTES } from '../routes';

// Shown inside the app shell, so the sidebar stays as the way back.
export default function NotFound() {
  const { pathname } = useLocation();
  return (
    <div className="dashboard refined-dashboard">
      <section className="not-found" aria-labelledby="nf-title">
        <p className="not-found-code figure">404</p>
        <h1 id="nf-title" className="page-title">There’s no page at this address</h1>
        <p className="page-lede">
          <span className="figure">{pathname}</span> isn’t part of Agribridge. The link may be
          old, or the address may have a typo. Everything you can open is in the menu on the left.
        </p>
        <div className="not-found-actions">
          <Link to={ROUTES.TRANSACTIONS} className="btn-primary">Go to transactions</Link>
          <Link to={ROUTES.MAP} className="not-found-link">See today’s prices</Link>
        </div>
      </section>
    </div>
  );
}
