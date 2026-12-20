import { ArrowLeft, ArrowRight, Check, CheckCircle2, CircleAlert, Lightbulb, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import ConfirmDialog from '../components/common/ConfirmDialog.tsx';
import GuideActionButton from '../components/guide/GuideActionButton.tsx';
import GuideChecklist from '../components/guide/GuideChecklist.tsx';
import GuideComplete from '../components/guide/GuideComplete.tsx';
import GuideFaq from '../components/guide/GuideFaq.tsx';
import GuideScene from '../components/guide/GuideScene.tsx';
import { useShop } from '../context/ShopContext.tsx';
import { GUIDES } from '../data/guides.ts';
import useGuideProgress from '../hooks/useGuideProgress.ts';
import type { GuideType } from '../types/guide.ts';
import { percent } from '../utils/guideProgress.ts';

const END = 'done';

// /how-it-works/customer and /how-it-works/seller (docs/HOW_IT_WORKS.md): one step at a time. The step is in the
// address (?step=wishlist), so it can be shared and survives a reload; without it the guide goes on where the
// visitor stopped.
export default function GuidePage({ type }: { type: GuideType }) {
  const guide = GUIDES[type];
  const { steps } = guide;
  const { notify } = useShop();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const { progress, problem, retry, change, restart } = useGuideProgress(type);
  const [asking, setAsking] = useState(false);
  const [restarting, setRestarting] = useState(false);

  useEffect(() => {
    document.title = `${guide.name}: How It Works | ShopSphere`;
    return () => {
      document.title = 'ShopSphere | Online Shopping in Bangladesh';
    };
  }, [guide]);

  const wanted = params.get('step');
  const inAddress = steps.findIndex((s) => s.id === wanted);
  const atEnd = wanted === END || (inAddress < 0 && Boolean(progress?.isCompleted));
  const index = inAddress >= 0 ? inAddress : (progress?.currentStep ?? 1) - 1;
  const step = steps[index];

  // After a move the new heading gets the focus, so that it is read out and the keyboard goes on from there.
  const moved = useRef(false);
  const card = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const place = atEnd ? END : step.id;
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    heading.current?.focus({ preventScroll: true });
    // Only when the top of the card is out of sight, under the sticky header too.
    const top = card.current?.getBoundingClientRect().top ?? 0;
    if (top < 150 || top > window.innerHeight * 0.6) card.current?.scrollIntoView({ block: 'start' });
  }, [place]);

  const open = (to: string) => {
    moved.current = to !== place;
    // Replaced, so that Back leaves the guide instead of going through every step again.
    setParams({ step: to }, { replace: true, state: location.state, preventScrollReset: true });
  };
  const goTo = (i: number) => {
    open(steps[i].id);
    change({ currentStep: i + 1 });
  };
  const next = () => {
    const last = index === steps.length - 1;
    open(last ? END : steps[index + 1].id);
    change({ completedSteps: [step.id], currentStep: last ? steps.length : index + 2 });
  };
  const startOver = async () => {
    setRestarting(true);
    const error = await restart();
    setRestarting(false);
    setAsking(false);
    if (error) {
      notify(error, { title: 'Couldn’t restart the guide', variant: 'info' });
      return;
    }
    open(steps[0].id);
    notify('The guide starts from the beginning.', { title: 'Guide restarted', variant: 'success' });
  };

  const position = atEnd ? 100 : percent(index + 1, steps.length);
  const positionText = atEnd ? 'End of the guide' : `Step ${index + 1} of ${steps.length}`;
  const done = progress?.completedSteps ?? [];

  return (
    <div className="container hiw">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link to="/">Home</Link>
        <span aria-hidden="true">/</span>
        <Link to="/how-it-works">How It Works</Link>
        <span aria-hidden="true">/</span>
        <span>{guide.name}</span>
      </nav>

      <header className="hiw-head">
        <div>
          <h1>{guide.title}</h1>
          <p>{guide.intro}</p>
        </div>
        <nav className="hiw-switch" aria-label="Choose a guide">
          {Object.values(GUIDES).map((g) => (
            <Link key={g.type} to={g.path} className={g.type === type ? 'is-active' : ''} aria-current={g.type === type ? 'page' : undefined}>
              <g.icon size={16} aria-hidden="true" /> {g.name}
            </Link>
          ))}
        </nav>
      </header>

      {problem && (
        <p className="form-alert" role="alert">
          <CircleAlert size={18} aria-hidden="true" />
          <span>
            {problem === 'load' ? 'We couldn’t load your saved progress. You can read the guide anyway.' : 'Your latest progress isn’t saved yet.'}{' '}
            <button type="button" className="acc-link" onClick={retry}>
              Try again
            </button>
          </span>
        </p>
      )}

      {!progress ? (
        <div className="hiw-guide" role="status" aria-label="Loading the guide">
          <span className="skeleton hiw-skeleton--list" />
          <span className="skeleton hiw-skeleton--card" />
        </div>
      ) : (
        <>
          <div className="hiw-guide">
            <nav className="hiw-steps" aria-label="Steps of the guide">
              <ol>
                {steps.map((s, i) => {
                  const isDone = done.includes(s.id);
                  const isHere = !atEnd && i === index;
                  return (
                    <li key={s.id} className={`${isDone ? 'is-done' : ''} ${isHere ? 'is-here' : ''}`}>
                      <button type="button" onClick={() => goTo(i)} aria-current={isHere ? 'step' : undefined}>
                        <span className="hiw-steps__mark" aria-hidden="true">
                          {isDone ? <Check size={15} strokeWidth={3} /> : i + 1}
                        </span>
                        <span className="hiw-steps__name">
                          <span className="sr-only">Step {i + 1}: </span>
                          {s.short}
                          {isDone && <span className="sr-only">, completed</span>}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
              <div className="hiw-steps__foot">
                <p>
                  {done.length} of {steps.length} done
                </p>
                {(done.length > 0 || progress.tickedTasks.length > 0) && (
                  <button type="button" className="acc-link" onClick={() => setAsking(true)}>
                    <RotateCcw size={14} aria-hidden="true" /> Restart
                  </button>
                )}
              </div>
            </nav>

            <div className="hiw-card" ref={card}>
              <div className="hiw-progress">
                <p>
                  <strong>{positionText}</strong>
                  <span>{position}%</span>
                </p>
                <div
                  className="hiw-bar"
                  role="progressbar"
                  aria-label="Position in the guide"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={position}
                  aria-valuetext={positionText}
                >
                  <span style={{ width: `${position}%` }} />
                </div>
              </div>

              {atEnd ? (
                <GuideComplete guide={guide} progress={progress} headingRef={heading} onStep={goTo} onRestart={() => setAsking(true)} />
              ) : (
                <>
                  <article className="hiw-step" key={step.id} aria-labelledby="hiw-step-title">
                    <div className="hiw-step__art">
                      <GuideScene guide={type} step={step.id} />
                    </div>
                    <div className="hiw-step__text">
                      <h2 id="hiw-step-title" ref={heading} tabIndex={-1}>
                        <step.icon size={24} aria-hidden="true" />
                        <span>
                          <span className="sr-only">{positionText}: </span>
                          {step.title}
                        </span>
                      </h2>
                      <p className="hiw-step__lead">{step.description}</p>
                      <ul className="hiw-points">
                        {step.points.map((point) => (
                          <li key={point}>
                            <CheckCircle2 size={18} aria-hidden="true" /> <span>{point}</span>
                          </li>
                        ))}
                      </ul>
                      {step.note && (
                        <p className="hiw-note">
                          <Lightbulb size={17} aria-hidden="true" /> <span>{step.note}</span>
                        </p>
                      )}
                      <GuideActionButton action={step.action} />
                    </div>
                  </article>
                  <div className="hiw-nav">
                    <button type="button" className="btn btn--ghost" disabled={index === 0} onClick={() => goTo(index - 1)}>
                      <ArrowLeft size={17} aria-hidden="true" /> Previous
                    </button>
                    <button type="button" className="btn btn--primary" onClick={next}>
                      {index === steps.length - 1 ? (
                        <>
                          <Check size={17} aria-hidden="true" /> Complete Guide
                        </>
                      ) : (
                        <>
                          Next <ArrowRight size={17} aria-hidden="true" />
                        </>
                      )}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>

          <GuideChecklist tasks={guide.tasks} progress={progress} onTick={(task, isDone) => change({ tasks: { [task]: isDone } })} />
        </>
      )}

      <GuideFaq faq={guide.faq} />

      <ConfirmDialog
        open={asking}
        tone="primary"
        title="Restart this guide?"
        message="Your completed steps and the boxes you ticked are cleared. What we confirmed from your account stays."
        confirmLabel="Restart guide"
        busy={restarting}
        onConfirm={startOver}
        onCancel={() => setAsking(false)}
      />
    </div>
  );
}
