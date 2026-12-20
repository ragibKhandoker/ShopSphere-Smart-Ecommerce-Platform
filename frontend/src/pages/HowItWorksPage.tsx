import { ArrowRight, Headset } from 'lucide-react';
import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import GuideScene from '../components/guide/GuideScene.tsx';
import { useAuth } from '../context/AuthContext.jsx';
import { GUIDES } from '../data/guides.ts';
import { store } from '../data/siteContent.js';
import useGuideProgress from '../hooks/useGuideProgress.ts';
import type { GuideType } from '../types/guide.ts';

const CARDS: Record<GuideType, { title: string; text: string; cta: string; scene: 'discover' | 'performance' }> = {
  customer: {
    title: 'Shop as a Customer',
    text: 'Discover products, shop from your favourite sellers, place orders, and enjoy a smooth shopping experience.',
    cta: 'Explore Customer Guide',
    scene: 'discover',
  },
  seller: {
    title: 'Sell on ShopSphere',
    text: 'Create your seller account, list products, manage orders, track inventory, and grow your business.',
    cta: 'Explore Seller Guide',
    scene: 'performance',
  },
};

// /how-it-works (docs/HOW_IT_WORKS.md): the way to the two guides.
export default function HowItWorksPage() {
  const { user } = useAuth();

  useEffect(() => {
    document.title = 'How It Works | ShopSphere';
    return () => {
      document.title = 'ShopSphere | Online Shopping in Bangladesh';
    };
  }, []);

  return (
    <div className="container hiw">
      <header className="hiw-hero">
        <h1>How Does ShopSphere Work?</h1>
        <p>Whether you’re here to shop or grow your business, ShopSphere makes everything simple. Follow our step-by-step guide to get started.</p>
      </header>

      <div className="hiw-options">
        <GuideCard type="customer" forYou={user?.role === 'customer'} />
        <GuideCard type="seller" forYou={user?.role === 'seller'} />
      </div>

      <section className="hiw-help">
        <Headset size={24} aria-hidden="true" />
        <div>
          <h2>Prefer to ask someone?</h2>
          <p>
            Call <a href={`tel:${store.hotline.replace(/[^+\d]/g, '')}`}>{store.hotline}</a> or write to <a href={`mailto:${store.email}`}>{store.email}</a>.
          </p>
        </div>
      </section>
    </div>
  );
}

function GuideCard({ type, forYou }: { type: GuideType; forYou: boolean }) {
  const guide = GUIDES[type];
  const { title, text, cta, scene } = CARDS[type];
  const { progress } = useGuideProgress(type);
  const done = progress?.completedSteps.length ?? 0;

  return (
    <article className={`hiw-option ${forYou ? 'is-for-you' : ''}`}>
      <div className="hiw-option__art">
        <GuideScene guide={type} step={scene} />
        {forYou && <span className="hiw-option__badge">Recommended for you</span>}
      </div>
      <div className="hiw-option__body">
        <h2>
          <guide.icon size={22} aria-hidden="true" /> {title}
        </h2>
        <p>{text}</p>
        <ol className="hiw-option__steps" aria-label="Steps">
          {guide.steps.map((s) => (
            <li key={s.id}>{s.short}</li>
          ))}
        </ol>
        {progress && done > 0 && (
          <div className="hiw-option__progress">
            <span className="hiw-bar" aria-hidden="true">
              <span style={{ width: `${progress.completionPercentage}%` }} />
            </span>
            {progress.isCompleted ? 'Completed' : `${done} of ${guide.steps.length} steps completed`}
          </div>
        )}
        <Link to={guide.path} className="btn btn--primary">
          {cta} <ArrowRight size={17} aria-hidden="true" />
        </Link>
      </div>
    </article>
  );
}
