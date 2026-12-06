import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

const shopLink = (b) => (b.category ? `/shop?category=${b.category}` : '/shop?deal=flash');

export default function HeroSection({ slides = [], sideBanners = [], loading = false }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const count = slides.length;

  useEffect(() => {
    if (paused || count < 2) return;
    const t = setInterval(() => setIndex((i) => (i + 1) % count), 6000);
    return () => clearInterval(t);
  }, [paused, count]);

  const go = (dir) => setIndex((i) => (i + dir + count) % count);

  if (loading) {
    return (
      <section className="hero container" aria-busy="true">
        <div className="hero__slider hero__slider--loading skeleton" />
        <div className="hero__side">
          <div className="side-banner skeleton" />
          <div className="side-banner skeleton" />
        </div>
      </section>
    );
  }

  if (!count) return null;

  return (
    <section className="hero container">
      <div className="hero__slider" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}>
        {slides.map((s, i) => (
          <div
            key={s._id}
            className={`hero__slide hero__slide--${s.theme} ${i === index ? 'is-active' : ''}`}
            aria-hidden={i !== index}
          >
            <img src={s.image} alt="" className="hero__image" fetchPriority={i === 0 ? 'high' : 'low'} />
            <div className="hero__content">
              <span className="hero__tag">{s.tag}</span>
              <h1 className="hero__title">{s.title}</h1>
              <p className="hero__subtitle">{s.subtitle}</p>
              <Link to={shopLink(s)} className="btn btn--primary btn--lg" tabIndex={i === index ? 0 : -1}>
                {s.cta} <ArrowRight size={18} />
              </Link>
            </div>
          </div>
        ))}

        {count > 1 && (
          <>
            <button className="hero__arrow hero__arrow--prev" onClick={() => go(-1)} aria-label="Previous slide">
              <ChevronLeft size={22} />
            </button>
            <button className="hero__arrow hero__arrow--next" onClick={() => go(1)} aria-label="Next slide">
              <ChevronRight size={22} />
            </button>
            <div className="hero__dots">
              {slides.map((s, i) => (
                <button
                  key={s._id}
                  className={i === index ? 'is-active' : ''}
                  onClick={() => setIndex(i)}
                  aria-label={`Go to slide ${i + 1}`}
                />
              ))}
            </div>
          </>
        )}
      </div>

      <div className="hero__side">
        {sideBanners.map((b) => (
          <Link key={b._id} to={shopLink(b)} className="side-banner">
            <img src={b.image} alt="" />
            <div className="side-banner__content">
              <span className="side-banner__tag">{b.tag}</span>
              <h3>{b.title}</h3>
              <span className="side-banner__cta">
                {b.cta} <ArrowRight size={15} />
              </span>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
