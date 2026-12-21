import { driver, type Driver, type PopoverDOM } from 'driver.js';
import 'driver.js/dist/driver.css';
import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import { useOnboarding } from '../../context/OnboardingContext.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import { TOUR_END, tourSteps, type TourStep } from './tourSteps.ts';

// The guided tour, on the real pages. This file, driver.js and its styles are loaded when a tour starts.
//
// driver.js only lights something up and puts the box beside it. Which step is open, what is saved and which page
// it is on is decided here, because a step may have to open another page first.

/** How long a page may take to show what a step points at. After that the step is left out. */
const PATIENCE_MS = 5_000;
const LOOK_MS = 80;

const visible = (el: Element) => {
  const { width, height } = el.getBoundingClientRect();
  return width > 0 && height > 0 && getComputedStyle(el).visibility !== 'hidden';
};
const find = (step: TourStep) => {
  for (const name of step.targets) {
    const el = [...document.querySelectorAll(`[data-tour="${name}"]`)].find(visible);
    if (el) return el;
  }
  return null;
};

/** The element of a step, once it is on the page, in view and standing still. null: it isn't there. */
const settled = async (step: TourStep, gone: () => boolean) => {
  const until = Date.now() + PATIENCE_MS;
  let last = '';
  let brought: Element | null = null;
  while (!gone() && Date.now() < until) {
    const el = find(step);
    if (el) {
      if (brought !== el) {
        el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
        brought = el;
      }
      const { top, left, width, height } = el.getBoundingClientRect();
      const now = [top, left, width, height].map(Math.round).join();
      if (now === last) return el;
      last = now;
    }
    await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
  }
  return null;
};

export default function SiteTour() {
  const { user } = useAuth();
  const { status, step, goTo, closeTour } = useOnboarding();
  const { setCartOpen, notify } = useShop();
  const navigate = useNavigate();
  const { pathname } = useLocation();

  const role = user?.role === 'seller' ? 'seller' : 'customer';
  const steps = tourSteps(role, user?.seller?.status === 'approved');
  const index = Math.min(step ?? 1, steps.length) - 1;
  const current = steps[index];
  const isLast = index === steps.length - 1;
  const percentage = status?.setup.percentage ?? 100;

  const box = useRef<Driver | null>(null);
  /** Which way they are going: a step that isn't there is left out in the same direction. */
  const back = useRef(false);
  /** The page the open step belongs to. null while it is being opened. */
  const page = useRef<string | null>(null);
  const path = useRef(pathname);
  path.current = pathname;

  const move = (by: 1 | -1) => {
    back.current = by < 0;
    goTo(index + 1 + by);
  };
  const pause = () => {
    closeTour('paused');
    notify('Go on whenever you like: “Site tour” is in the menu of your account.', { title: 'Tour paused', variant: 'info' });
  };
  const finish = () => {
    closeTour('completed');
    navigate(TOUR_END[role].to);
  };
  // The buttons of a box that is open already do what is right now.
  const act = useRef({ move, pause, finish });
  act.current = { move, pause, finish };

  // Open for as long as the tour is. Leaves the page as it was.
  useEffect(() => {
    let ours = false;
    const d = driver({
      animate: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      duration: 300,
      smoothScroll: false,
      overlayOpacity: 0.6,
      stagePadding: 6,
      stageRadius: 12,
      popoverClass: 'tour',
      // A slip beside the box doesn't end the tour; the buttons, the cross and Escape do.
      overlayClickBehavior: () => {},
      // Pointed at, not used: a click would lead away from the tour.
      disableActiveInteraction: true,
      onDestroyed: () => {
        if (!ours) act.current.pause();
      },
    });
    box.current = d;
    return () => {
      ours = true;
      d.destroy();
      box.current = null;
      setCartOpen(false);
    };
  }, [setCartOpen]);

  const open = (element: Element | null) => {
    page.current = path.current;
    const rest = `<p>Your ${role === 'seller' ? 'store setup' : 'profile'} is <strong>${percentage}%</strong> complete. The rest is waiting on your dashboard.</p>`;
    box.current?.highlight({
      ...(element && { element }),
      popover: {
        title: current.title,
        description: isLast && percentage < 100 ? current.text + rest : current.text,
        showButtons: index ? ['next', 'previous', 'close'] : ['next', 'close'],
        nextBtnText: isLast ? TOUR_END[role].label : 'Next',
        prevBtnText: 'Previous',
        onNextClick: () => (isLast ? act.current.finish() : act.current.move(1)),
        onPrevClick: () => act.current.move(-1),
        onPopoverRender: (popover) => dress(popover, { index, total: steps.length, skip: isLast ? null : () => closeTour('skipped') }),
      },
    });
  };
  const openNow = useRef(open);
  openNow.current = open;

  useEffect(() => {
    const step = tourSteps(role, true)[index];
    let left = false;
    page.current = null;
    setCartOpen(Boolean(step.cart));
    if (!step.targets.length) {
      openNow.current(null);
      return;
    }
    if (step.path && path.current !== step.path) navigate(step.path);
    void settled(step, () => left).then((element) => {
      if (left) return;
      if (element) return openNow.current(element);
      // Not on this page or this screen. Nothing comes before the first step: from there it goes on.
      act.current.move(back.current && index ? -1 : 1);
    });
    return () => {
      left = true;
    };
  }, [index, role, navigate, setCartOpen]);

  // They went somewhere else by themselves (the back button, say): that is what they want to see now.
  useEffect(() => {
    if (page.current && pathname !== page.current) act.current.pause();
  }, [pathname]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!page.current || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key === 'ArrowRight' && !isLast) act.current.move(1);
      if (e.key === 'ArrowLeft' && index) act.current.move(-1);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [index, isLast]);

  return null;
}

/** "Step 3 of 8", the bar and "Skip tour": driver.js has no place for them without its own list of steps. */
function dress({ wrapper, footer, progress, closeButton }: PopoverDOM, { index, total, skip }: { index: number; total: number; skip: (() => void) | null }) {
  closeButton.setAttribute('aria-label', 'Close the tour. You can go on later');
  progress.style.display = 'block';
  progress.textContent = `Step ${index + 1} of ${total}`;

  for (const old of wrapper.querySelectorAll('.tour__bar, .tour__skip')) old.remove();
  const bar = document.createElement('div');
  bar.className = 'tour__bar';
  bar.setAttribute('aria-hidden', 'true'); // "Step 3 of 8" says the same
  const fill = document.createElement('span');
  fill.style.width = `${((index + 1) / total) * 100}%`;
  bar.append(fill);
  wrapper.insertBefore(bar, footer);

  if (!skip) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tour__skip';
  button.textContent = 'Skip tour';
  button.addEventListener('click', skip);
  wrapper.append(button);
}
