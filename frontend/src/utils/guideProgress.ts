import { GUIDES } from '../data/guides.ts';
import type { GuideChange, GuideProgress, GuideStep, GuideTask, GuideType } from '../types/guide.ts';

export const emptyProgress = (guideType: GuideType): GuideProgress => ({
  guideType,
  currentStep: 1,
  completedSteps: [],
  completionPercentage: 0,
  isCompleted: false,
  completedAt: null,
  tickedTasks: [],
  confirmedTasks: [],
  updatedAt: null,
});

export const percent = (part: number, whole: number) => Math.round((part / whole) * 100);

/** The progress with a change applied, as the server does it. Names this guide doesn't have are left out. */
export const withChange = (p: GuideProgress, { currentStep, completedSteps = [], tasks = {} }: GuideChange): GuideProgress => {
  const { steps, tasks: all } = GUIDES[p.guideType];
  const done = steps.map((s) => s.id).filter((id) => p.completedSteps.includes(id) || completedSteps.includes(id));
  return {
    ...p,
    currentStep: Math.min(Math.max(currentStep ?? p.currentStep, 1), steps.length),
    completedSteps: done,
    completionPercentage: percent(done.length, steps.length),
    isCompleted: done.length === steps.length,
    tickedTasks: all.map((t) => t.id).filter((id) => tasks[id] ?? p.tickedTasks.includes(id)),
  };
};

/** Two changes as one; the later one wins. */
export const joinChanges = (a: GuideChange | null, b: GuideChange): GuideChange =>
  a
    ? {
        ...a,
        ...b,
        ...((a.completedSteps || b.completedSteps) && { completedSteps: [...new Set([...(a.completedSteps ?? []), ...(b.completedSteps ?? [])])] }),
        ...((a.tasks || b.tasks) && { tasks: { ...a.tasks, ...b.tasks } }),
      }
    : b;

// ---------- Guests ----------
// Their progress stays in this tab. When they sign in or sign up, it moves to the account (hooks/useGuideProgress.ts).

const KEY = 'ss_guide';
interface Draft {
  currentStep: number;
  completedSteps: GuideStep[];
  tickedTasks: GuideTask[];
}
type Drafts = Partial<Record<GuideType, Draft>>;

const read = (): Drafts => {
  try {
    return (JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Drafts | null) ?? {};
  } catch {
    return {};
  }
};
const write = (drafts: Drafts) => {
  try {
    if (Object.keys(drafts).length) sessionStorage.setItem(KEY, JSON.stringify(drafts));
    else sessionStorage.removeItem(KEY);
  } catch {
    // Storage is blocked: the guide works, and starts at the beginning next time.
  }
};

export const guideDraft = {
  /** null: nothing was done yet. What isn't in the guide (any more) is left out. */
  get(guide: GuideType): GuideProgress | null {
    const d = read()[guide];
    if (!d || !Array.isArray(d.completedSteps) || !Array.isArray(d.tickedTasks)) return null;
    const tasks = Object.fromEntries(d.tickedTasks.map((t) => [t, true]));
    return withChange(emptyProgress(guide), { currentStep: Number.isInteger(d.currentStep) ? d.currentStep : 1, completedSteps: d.completedSteps, tasks });
  },
  save({ guideType, currentStep, completedSteps, tickedTasks }: GuideProgress) {
    write({ ...read(), [guideType]: { currentStep, completedSteps, tickedTasks } });
  },
  clear(guide: GuideType) {
    const { [guide]: _, ...rest } = read();
    write(rest);
  },
};
