import { useCallback, useMemo, useState } from 'react';
import {
  readCompletedWalkthroughs,
  WALKTHROUGHS,
  writeCompletedWalkthroughs,
  type WalkthroughItem,
} from '@/data/walkthroughs';
import type { NotifyOptions } from './useToasts';

export function useWalkthroughController<K extends string>(
  setActiveTab: (next: K) => void,
  notify: (message: string, tone?: 'olive' | 'amber' | 'cobalt' | 'red', options?: NotifyOptions) => void,
) {
  const [walkthroughHubOpen, setWalkthroughHubOpen] = useState(false);
  const [activeWalkthrough, setActiveWalkthrough] = useState<WalkthroughItem | null>(null);
  const [walkthroughStepIndex, setWalkthroughStepIndex] = useState(0);
  const [tourSequence, setTourSequence] = useState<string[] | null>(null);
  const [completedWalkthroughs, setCompletedWalkthroughs] = useState<Set<string>>(() =>
    readCompletedWalkthroughs(),
  );
  const [tourExpandGoalSeq, setTourExpandGoalSeq] = useState(0);

  const buildTourSequence = useCallback((startTab?: string): string[] => {
    const allIds = WALKTHROUGHS.map((w) => w.id);
    if (startTab === 'timetable') {
      const idx = allIds.indexOf('timetable-setup');
      if (idx > 0) return [...allIds.slice(idx), ...allIds.slice(0, idx)];
    }
    return allIds;
  }, []);

  const startFullGuidedTour = useCallback(
    (startTab?: string) => {
      const seq = buildTourSequence(startTab);
      const first = WALKTHROUGHS.find((w) => w.id === seq[0]);
      if (!first) return;
      setWalkthroughHubOpen(false);
      setTourSequence(seq);
      setActiveWalkthrough(first);
      setWalkthroughStepIndex(0);
      setActiveTab(first.tab as K);
    },
    [buildTourSequence, setActiveTab],
  );

  const handleTourExpandGoal = useCallback(() => {
    setTourExpandGoalSeq((n) => n + 1);
  }, []);

  const handleCloseWalkthrough = useCallback(() => {
    setActiveWalkthrough(null);
    setTourSequence(null);
  }, []);

  const handleBackToWalkthroughHub = useCallback(() => {
    setActiveWalkthrough(null);
    setTourSequence(null);
    setWalkthroughHubOpen(true);
  }, []);

  const handleStartWalkthrough = useCallback(
    (item: WalkthroughItem) => {
      setWalkthroughHubOpen(false);
      setTourSequence(null);
      setActiveWalkthrough(item);
      setWalkthroughStepIndex(0);
      setActiveTab(item.tab as K);
    },
    [setActiveTab],
  );

  const handleCompleteWalkthrough = useCallback(
    (walkthroughId: string) => {
      setCompletedWalkthroughs((prev) => {
        const next = new Set(prev);
        next.add(walkthroughId);
        writeCompletedWalkthroughs(next);
        return next;
      });

      if (tourSequence) {
        const idx = tourSequence.indexOf(walkthroughId);
        const nextId = idx >= 0 && idx < tourSequence.length - 1 ? tourSequence[idx + 1] : null;
        const nextTour = nextId ? WALKTHROUGHS.find((w) => w.id === nextId) : null;
        if (nextTour) {
          setActiveWalkthrough(nextTour);
          setWalkthroughStepIndex(0);
          setActiveTab(nextTour.tab as K);
          return;
        }
        setActiveWalkthrough(null);
        setTourSequence(null);
        notify(`All ${tourSequence.length} feature walkthroughs completed! Replay anytime from Guide.`, 'olive');
        return;
      }

      setActiveWalkthrough(null);
      notify('Walkthrough completed! Open Guide anytime to replay or explore more.', 'olive');
    },
    [notify, tourSequence, setActiveTab],
  );

  const handleResetWalkthroughs = useCallback(() => {
    const empty = new Set<string>();
    setCompletedWalkthroughs(empty);
    writeCompletedWalkthroughs(empty);
    notify('Walkthrough progress reset.', 'cobalt');
  }, [notify]);

  const sequenceInfo = useMemo(() => {
    if (!tourSequence || !activeWalkthrough) return undefined;
    const idx = tourSequence.indexOf(activeWalkthrough.id);
    if (idx < 0) return undefined;
    const nextId = idx < tourSequence.length - 1 ? tourSequence[idx + 1] : null;
    const nextItem = nextId ? WALKTHROUGHS.find((w) => w.id === nextId) : null;
    return {
      current: idx + 1,
      total: tourSequence.length,
      nextTitle: nextItem?.title,
    };
  }, [tourSequence, activeWalkthrough]);

  return {
    walkthroughHubOpen,
    setWalkthroughHubOpen,
    activeWalkthrough,
    walkthroughStepIndex,
    setWalkthroughStepIndex,
    completedWalkthroughs,
    tourExpandGoalSeq,
    sequenceInfo,
    startFullGuidedTour,
    handleTourExpandGoal,
    handleCloseWalkthrough,
    handleBackToWalkthroughHub,
    handleStartWalkthrough,
    handleCompleteWalkthrough,
    handleResetWalkthroughs,
  };
}
