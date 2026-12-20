import { useCallback, useEffect, useRef, useState } from 'react';
import { guideApi } from '../api/guideApi.ts';
import { useAuth } from '../context/AuthContext.jsx';
import type { GuideChange, GuideProgress, GuideType } from '../types/guide.ts';
import { readApiError } from '../utils/accountValidation.ts';
import { emptyProgress, guideDraft, joinChanges, withChange } from '../utils/guideProgress.ts';

/**
 * How far the visitor is in a guide. Signed in: kept in the account. Guest: kept in this tab, and moved to the
 * account at the sign-in.
 *
 * Changes show at once and are sent one after the other in the background; what piles up meanwhile goes out
 * together. If that fails nothing is lost: it is sent with the next change, or by `retry`.
 */
export default function useGuideProgress(guide: GuideType) {
  const { user, initializing } = useAuth();
  const userId: string | null = user?.id ?? null;
  // null while it loads.
  const [progress, setProgress] = useState<GuideProgress | null>(null);
  const [problem, setProblem] = useState<'' | 'load' | 'save'>('');
  const [attempt, setAttempt] = useState(0);

  const account = useRef<string | null>(null);
  const waiting = useRef<GuideChange | null>(null);
  const sending = useRef<Promise<void> | null>(null);

  useEffect(() => {
    if (initializing) return;
    account.current = userId;
    waiting.current = null;
    setProblem('');
    const draft = guideDraft.get(guide);
    if (!userId) {
      setProgress(draft ?? emptyProgress(guide));
      return;
    }
    let stale = false;
    setProgress(null);
    const loading = draft
      ? guideApi.save(guide, {
          currentStep: draft.currentStep,
          completedSteps: draft.completedSteps,
          tasks: Object.fromEntries(draft.tickedTasks.map((t) => [t, true])),
        })
      : guideApi.progress(guide);
    loading
      .then((res) => {
        if (draft) guideDraft.clear(guide);
        if (!stale) setProgress(res.progress);
      })
      .catch(() => {
        if (stale) return;
        // The guide can be read anyway. Nothing saved is lost: steps are only ever added.
        setProgress(draft ?? emptyProgress(guide));
        setProblem('load');
      });
    return () => {
      stale = true;
    };
  }, [guide, userId, initializing, attempt]);

  const flush = useCallback(() => {
    sending.current ??= (async () => {
      const owner = account.current;
      while (waiting.current && account.current === owner) {
        const change = waiting.current;
        waiting.current = null;
        try {
          const res = await guideApi.save(guide, change);
          if (account.current !== owner) break;
          setProblem('');
          // Changes made meanwhile are newer than this answer.
          if (!waiting.current) setProgress(res.progress);
        } catch {
          if (account.current === owner) {
            waiting.current = waiting.current ? joinChanges(change, waiting.current) : change;
            setProblem('save');
          }
          break;
        }
      }
    })().finally(() => {
      sending.current = null;
    });
    return sending.current;
  }, [guide]);

  const change = useCallback(
    (next: GuideChange) => {
      if (!progress) return;
      const changed = withChange(progress, next);
      setProgress(changed);
      if (!userId) return guideDraft.save(changed);
      waiting.current = joinChanges(waiting.current, next);
      void flush();
    },
    [progress, userId, flush],
  );

  /** Starts over. The error message if the server refused, else ''. */
  const restart = useCallback(async (): Promise<string> => {
    if (userId) {
      waiting.current = null;
      // A change still on its way must not arrive after the reset.
      await sending.current;
      waiting.current = null;
      try {
        const res = await guideApi.reset(guide);
        setProgress(res.progress);
      } catch (err) {
        return readApiError(err).message;
      }
    } else {
      setProgress(emptyProgress(guide));
    }
    guideDraft.clear(guide);
    setProblem('');
    return '';
  }, [guide, userId]);

  const retry = useCallback(() => {
    if (problem === 'load') setAttempt((n) => n + 1);
    else void flush();
  }, [problem, flush]);

  return { progress, problem, retry, change, restart };
}
