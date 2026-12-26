import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { AmbientPaperBackdrop } from './components/AmbientPaperBackdrop';
import { ChapterRuler } from './components/ChapterRuler';
import { CurveShareCaption } from './components/CurveShareCaption';
import { EditorialStatement } from './components/EditorialStatement';
import { MethodologySection } from './components/MethodologySection';
import { HeroKwhPresets, HeroLiveSentence, OpeningCurve } from './components/OpeningCurve';
import { ProvinceDrawer } from './components/ProvinceDrawer';
import { ProvincePickerModal } from './components/ProvincePickerModal';
import { RankingBoard } from './components/RankingBoard';
import { ShareCardModal } from './components/ShareCardModal';
import { StoryChapters } from './components/StoryChapters';
import { StoryPreview } from './components/StoryPreview';
import { StoryReader } from './components/StoryReader';
import { computeCurveXMax, computeProvinceCrossovers } from './lib/curve-data';
import { canPlayCurveIntro, createCurveIntro } from './lib/curve-intro';
import { createCurveShareImage } from './lib/curve-share-card';
import { TARIFF_DATASET } from './lib/data';
import { createBillShareImage } from './lib/share-card';
import { copyShareText, type ShareImage } from './lib/share-image';
import { buildStoryData } from './lib/story-charts';
import {
  storyScenarioState,
  withStoryEntrySelection,
  type StoryChapterId,
  type StoryEntrySelection,
  type StoryEntrySelections,
  type StoryJumpTarget,
  type StoryOrigin,
} from './lib/story-state';
import {
  clampKwh,
  formatPrice,
  getRegionCompactLabel,
} from './lib/format';
import {
  calcThreePersonReferenceKwh,
  computeDynamicInsights,
  rankProvinces,
  resolveRegion,
  type CalculationMode,
  type InsightAction,
} from './lib/tariff-calc';
import { buildShareUrl, parseUrlState, serializeUrlState } from './lib/url-state';
import { useModalTrigger } from './lib/useModalDialog';
import { prefersReducedMotion } from './lib/useScrollReveal';

const QUICK_PROVINCES = ['JS', 'BJ', 'SH', 'GD', 'HI', 'HA', 'SC', 'XZ', 'QH', 'XJ'];
const KWH_TWEEN_DURATION_MS = 360;
const SEASON_OPTIONS: Array<{ value: CalculationMode; label: string }> = [
  { value: 'annual_avg', label: '全年均摊' },
  { value: 'summer_jul', label: '7月夏季' },
  { value: 'winter_jan', label: '1月冬季' },
];

interface StoryReturn {
  origin: StoryOrigin;
  buttonId: string;
  viewportTop: number;
  explored: boolean;
}

interface StoryHistoryState {
  billScope?: number;
  chapterOffset?: number | null;
  storyReturn?: StoryReturn | null;
  storySelections?: StoryEntrySelections;
}

function restoreChapterPosition(hash: string, offset: number | null): void {
  window.requestAnimationFrame(() => {
    if (window.location.hash !== hash) {
      return;
    }
    const anchor = document.getElementById(hash.slice(1));
    if (anchor && offset === null) {
      anchor.scrollIntoView({ behavior: 'instant', block: 'start' });
    } else {
      const anchorY = anchor ? window.scrollY + anchor.getBoundingClientRect().top : 0;
      window.scrollTo({ top: anchorY + (offset ?? 0), behavior: 'instant' });
    }
  });
}

function easeOutCubic(progress: number): number {
  const inv = 1 - progress;
  return 1 - inv * inv * inv;
}

function positionShareAnchor(id: string, behavior: ScrollBehavior): (() => void) | undefined {
  const anchor = document.getElementById(id);
  if (!anchor) {
    return;
  }
  const hash = window.location.hash;
  const align = (): void => {
    if (window.location.hash === hash) {
      anchor.focus({ preventScroll: true });
      anchor.scrollIntoView({ behavior, block: 'start' });
    }
  };
  const frame = window.requestAnimationFrame(align);
  const hero = document.getElementById('curve');
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(align);
  if (hero) {
    observer?.observe(hero);
  }
  const listening = new AbortController();
  const options = { capture: true, passive: true, signal: listening.signal };
  const finish = (): void => {
    window.cancelAnimationFrame(frame);
    window.clearTimeout(timer);
    observer?.disconnect();
    listening.abort();
  };
  const timer = window.setTimeout(finish, 1200);
  window.addEventListener('pointerdown', finish, options);
  window.addEventListener('wheel', finish, options);
  window.addEventListener('keydown', finish, options);
  return finish;
}

export function App() {
  const paperPressCoreRef = useRef<HTMLCanvasElement | null>(null);
  const provinces = TARIFF_DATASET.provinces;
  const storyData = useMemo(() => buildStoryData(provinces), [provinces]);
  const initialState = useMemo(
    () =>
      parseUrlState(
        typeof window !== 'undefined' ? window.location.search : '',
        provinces,
      ),
    [provinces],
  );
  const [curveIntro] = useState(() => createCurveIntro(
    canPlayCurveIntro(),
    initialState.monthlyKwh,
    (kwh) => rankProvinces(provinces, kwh, initialState.mode, initialState.selectedRegions),
  ));

  const [selectedProvinceCode, setSelectedProvinceCode] = useState<string>(
    initialState.provinceCode,
  );
  const [compareProvinceCode, setCompareProvinceCode] = useState<string | null>(
    initialState.compareCode,
  );
  const [selectedRegions, setSelectedRegions] = useState<Record<string, string>>(
    initialState.selectedRegions,
  );
  const [monthlyKwh, setMonthlyKwh] = useState<number>(initialState.monthlyKwh);
  const [targetKwh, setTargetKwh] = useState<number>(initialState.monthlyKwh);
  const [mode, setMode] = useState<CalculationMode>(initialState.mode);
  const [drawerProvinceCode, setDrawerProvinceCode] = useState<string | null>(null);
  const [pickerMode, setPickerMode] = useState<'select' | 'compare' | null>(null);
  const [shareCard, setShareCard] = useState<ShareImage | null>(null);
  const [storyReader, setStoryReader] = useState<{
    chapter: StoryChapterId;
    selections: StoryEntrySelections | null;
  } | null>(null);
  const [storyReturn, setStoryReturn] = useState<StoryReturn | null>(null);
  const [storySelections, setStorySelections] = useState<StoryEntrySelections | null>(() =>
    (window.history.state as StoryHistoryState | null)?.storySelections ?? null);
  const [sourcesExpanded, setSourcesExpanded] = useState<boolean>(false);
  const [isCurveDragging, setIsCurveDragging] = useState<boolean>(false);
  const [hasDraggedCurve, setHasDraggedCurve] = useState(false);
  const [isKwhTweening, setIsKwhTweening] = useState<boolean>(false);
  const [scrollProgress, setScrollProgress] = useState<number>(0);
  const [showBackToTop, setShowBackToTop] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const compareTriggerRef = useRef<HTMLButtonElement | null>(null);
  const recordPickerTrigger = useModalTrigger(pickerMode !== null, compareTriggerRef);
  const recordDrawerTrigger = useModalTrigger(drawerProvinceCode !== null);
  const recordReaderTrigger = useModalTrigger(storyReader !== null);
  const currentKwhRef = useRef<number>(initialState.monthlyKwh);
  const targetKwhRef = useRef<number>(initialState.monthlyKwh);
  const tweenRafRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const urlSyncTimerRef = useRef<number | null>(null);
  const storyBillPendingRef = useRef(false);
  const previewAnchorRef = useRef<StoryOrigin['chapter'] | null>(null);
  const currentSearchRef = useRef(window.location.search);
  const billScopeRef = useRef((window.history.state as StoryHistoryState | null)?.billScope);

  const cancelUrlSync = useCallback((): void => {
    if (urlSyncTimerRef.current !== null) {
      window.clearTimeout(urlSyncTimerRef.current);
      urlSyncTimerRef.current = null;
    }
  }, []);

  useLayoutEffect(() => {
    const id = window.location.hash.slice(1);
    if (window.scrollY === 0 && (id === 'statement' || id.startsWith('story-'))) {
      return positionShareAnchor(id, 'instant');
    }
  }, []);

  const showToast = useCallback((message: string): void => {
    setToastMessage(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 2400);
  }, []);

  useEffect(
    () => () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    let rafId: number | null = null;
    const updateScrollState = (): void => {
      rafId = null;
      const maxScroll = Math.max(
        1,
        document.documentElement.scrollHeight - window.innerHeight,
      );
      const ratio = Math.max(0, Math.min(1, window.scrollY / maxScroll));
      setScrollProgress(ratio);
      setShowBackToTop(window.scrollY > 420);
    };
    const onScroll = (): void => {
      if (rafId !== null) {
        return;
      }
      rafId = window.requestAnimationFrame(updateScrollState);
    };
    updateScrollState();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, []);

  const cancelKwhTween = useCallback((): void => {
    if (tweenRafRef.current !== null) {
      window.cancelAnimationFrame(tweenRafRef.current);
      tweenRafRef.current = null;
    }
    setIsKwhTweening(false);
  }, []);

  const settleKwhTween = useCallback((): number | null => {
    if (tweenRafRef.current !== null) {
      window.cancelAnimationFrame(tweenRafRef.current);
      tweenRafRef.current = null;
      const destination = targetKwhRef.current;
      currentKwhRef.current = destination;
      setMonthlyKwh(destination);
      setIsKwhTweening(false);
      return destination;
    }
    setIsKwhTweening(false);
    return null;
  }, []);

  const setKwhImmediate = useCallback(
    (nextKwh: number): void => {
      curveIntro.stop();
      cancelKwhTween();
      const clamped = clampKwh(nextKwh);
      currentKwhRef.current = clamped;
      targetKwhRef.current = clamped;
      setTargetKwh(clamped);
      setMonthlyKwh(clamped);
    },
    [cancelKwhTween, curveIntro],
  );

  const animateKwhTo = useCallback(
    (nextKwh: number): void => {
      curveIntro.stop();
      cancelKwhTween();
      const destination = clampKwh(nextKwh);
      targetKwhRef.current = destination;
      setTargetKwh(destination);
      const start = currentKwhRef.current;
      if (start === destination || prefersReducedMotion()) {
        currentKwhRef.current = destination;
        setMonthlyKwh(destination);
        setIsKwhTweening(false);
        return;
      }

      setIsKwhTweening(true);
      let startTime: number | null = null;
      const step = (now: number): void => {
        if (startTime === null) {
          startTime = now - 16;
        }
        const elapsed = Math.max(0, now - startTime);
        const progress = Math.min(1, elapsed / KWH_TWEEN_DURATION_MS);
        const eased = easeOutCubic(progress);
        const value =
          progress >= 1 ? destination : Math.round(start + (destination - start) * eased);
        currentKwhRef.current = value;
        setMonthlyKwh(value);
        if (progress < 1) {
          tweenRafRef.current = window.requestAnimationFrame(step);
        } else {
          tweenRafRef.current = null;
          setIsKwhTweening(false);
        }
      };
      tweenRafRef.current = window.requestAnimationFrame(step);
    },
    [cancelKwhTween, curveIntro],
  );

  useEffect(() => cancelKwhTween, [cancelKwhTween]);

  const ranked = useMemo(
    () => rankProvinces(provinces, monthlyKwh, mode, selectedRegions),
    [provinces, monthlyKwh, mode, selectedRegions],
  );

  const selectedProvince = useMemo(
    () => provinces.find((item) => item.code === selectedProvinceCode) ?? provinces[0],
    [provinces, selectedProvinceCode],
  );

  const selectedRegionId = useMemo(
    () => resolveRegion(selectedProvince, selectedRegions[selectedProvince.code]).id,
    [selectedProvince, selectedRegions],
  );

  const selectedResult = useMemo(
    () => ranked.find((item) => item.province.code === selectedProvince.code) ?? ranked[0],
    [ranked, selectedProvince.code],
  );

  const effectiveCompareCode =
    compareProvinceCode && compareProvinceCode !== selectedProvince.code
      ? compareProvinceCode
      : null;

  const compareResult = useMemo(
    () =>
      effectiveCompareCode
        ? ranked.find((item) => item.province.code === effectiveCompareCode) ?? null
        : null,
    [ranked, effectiveCompareCode],
  );

  const compareProvince = compareResult?.province;
  const compareRegionId = compareResult?.region.id;
  const compareXMax = computeCurveXMax(monthlyKwh);
  const compareCrossovers = useMemo(() => {
    if (!compareProvince) {
      return [];
    }
    return computeProvinceCrossovers(
      selectedResult.province,
      selectedResult.region.id,
      compareProvince,
      compareRegionId,
      mode,
      compareXMax,
    );
  }, [compareProvince, compareRegionId, compareXMax, mode, selectedResult.province, selectedResult.region.id]);

  const urlStatePayload = useMemo(
    () => ({
      provinceCode: selectedProvince.code,
      selectedRegions,
      monthlyKwh: targetKwh,
      mode,
      compareCode: effectiveCompareCode,
    }),
    [effectiveCompareCode, mode, selectedProvince.code, selectedRegions, targetKwh],
  );

  const shareUrl = useMemo(
    () => `${buildShareUrl(urlStatePayload, provinces)}#statement`,
    [provinces, urlStatePayload],
  );

  const committedSearch = useMemo(() => serializeUrlState(urlStatePayload, provinces), [urlStatePayload, provinces]);
  useLayoutEffect(() => {
    currentSearchRef.current = committedSearch;
  }, [committedSearch]);

  useLayoutEffect(() => {
    if (storyBillPendingRef.current) {
      storyBillPendingRef.current = false;
      return positionShareAnchor('statement', prefersReducedMotion() ? 'instant' : 'smooth');
    }
  }, [urlStatePayload]);

  useLayoutEffect(() => {
    const chapter = previewAnchorRef.current;
    if (chapter) {
      previewAnchorRef.current = null;
      return positionShareAnchor(chapter, prefersReducedMotion() ? 'instant' : 'smooth');
    }
  }, [storySelections]);

  useLayoutEffect(() => {
    if (!storyReturn) {
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      const trigger = document.getElementById(storyReturn.buttonId);
      if (trigger) {
        trigger.focus({ preventScroll: true });
        window.scrollBy({
          top: trigger.getBoundingClientRect().top - storyReturn.viewportTop,
          behavior: 'instant',
        });
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [storyReturn]);

  useEffect(() => {
    const handlePopState = (event: PopStateEvent): void => {
      const { storyReturn: restoredStory, ...entryState } = (event.state ?? {}) as StoryHistoryState;
      const { pathname, search, hash } = window.location;
      const isScenarioChange = entryState.billScope !== billScopeRef.current;
      const selections = restoredStory
        ? withStoryEntrySelection(entryState.storySelections, restoredStory.origin)
        : { ...entryState.storySelections };
      previewAnchorRef.current = null;
      setShareCard(null);
      recordPickerTrigger(null);
      setPickerMode(null);
      recordDrawerTrigger(null);
      setDrawerProvinceCode(null);
      recordReaderTrigger(null);
      setStoryReader(null);
      setStoryReturn(restoredStory ?? null);
      setStorySelections(selections);
      cancelUrlSync();
      const nextSearch = isScenarioChange ? search : currentSearchRef.current;
      if (restoredStory || !entryState.storySelections || search !== nextSearch) {
        window.history.replaceState({ ...entryState, storySelections: selections }, '', `${pathname}${nextSearch}${hash}`);
      }
      if (restoredStory) {
        setHasDraggedCurve(restoredStory.explored);
      } else if (entryState.chapterOffset !== undefined) {
        restoreChapterPosition(hash, entryState.chapterOffset);
      }
      if (!isScenarioChange) {
        return;
      }
      billScopeRef.current = entryState.billScope;
      cancelKwhTween();
      const restored = parseUrlState(search, provinces);
      currentSearchRef.current = serializeUrlState(restored, provinces);
      currentKwhRef.current = restored.monthlyKwh;
      targetKwhRef.current = restored.monthlyKwh;
      setSelectedProvinceCode(restored.provinceCode);
      setSelectedRegions(restored.selectedRegions);
      setMonthlyKwh(restored.monthlyKwh);
      setTargetKwh(restored.monthlyKwh);
      setMode(restored.mode);
      setCompareProvinceCode(restored.compareCode);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [cancelKwhTween, cancelUrlSync, provinces, recordDrawerTrigger, recordPickerTrigger, recordReaderTrigger]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.history?.replaceState) {
      return;
    }
    cancelUrlSync();
    if (isCurveDragging || isKwhTweening) {
      return;
    }
    const query = committedSearch;
    const nextUrl = `${window.location.pathname}${query}${window.location.hash}`;
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextUrl === currentUrl) {
      return;
    }
    urlSyncTimerRef.current = window.setTimeout(() => {
      urlSyncTimerRef.current = null;
      try {
        window.history.replaceState(
          window.history.state,
          '',
          `${window.location.pathname}${query}${window.location.hash}`,
        );
      } catch {
        return;
      }
    }, 250);
    return cancelUrlSync;
  }, [cancelUrlSync, committedSearch, isCurveDragging, isKwhTweening]);

  const handleCopyShareLink = useCallback(async (): Promise<void> => {
    curveIntro.stop();
    const copied = await copyShareText(shareUrl);
    showToast(copied ? '已复制当前对比链接' : '复制不可用，可在分享卡片中手动复制链接');
  }, [curveIntro, shareUrl, showToast]);

  const handleOpenBillShare = (): void => {
    curveIntro.stop();
    const shareKwh = settleKwhTween() ?? monthlyKwh;
    const settled = shareKwh === monthlyKwh;
    const shareRanked = settled ? ranked : rankProvinces(provinces, shareKwh, mode, selectedRegions);
    const shareSelected = shareRanked.find((item) => item.province.code === selectedProvince.code) ?? shareRanked[0];
    const shareInsight = settled ? insights[0] : computeDynamicInsights(
      provinces, shareRanked, selectedProvince.code, shareKwh, mode, selectedRegions,
    )[0];
    const visibleBillUrl = `${buildShareUrl({ ...urlStatePayload, monthlyKwh: shareKwh }, provinces)}#statement`;
    setShareCard(createBillShareImage({
      selected: shareSelected,
      ranked: shareRanked,
      monthlyKwh: shareKwh,
      mode,
      insight: shareInsight,
      shareUrl: visibleBillUrl,
    }));
  };

  const handleOpenCurveShare = (): void => {
    curveIntro.stop();
    const monthlyKwh = settleKwhTween() ?? targetKwhRef.current;
    setShareCard(createCurveShareImage(provinces, { ...urlStatePayload, monthlyKwh }));
  };

  function openProvincePicker(kind: 'select' | 'compare', trigger: HTMLButtonElement): void {
    recordPickerTrigger(trigger);
    curveIntro.stop();
    setPickerMode(kind);
  }

  function openProvinceDrawer(code: string, trigger: HTMLButtonElement): void {
    recordDrawerTrigger(trigger);
    setDrawerProvinceCode(code);
  }

  const handleSelectPrimaryProvince = useCallback((code: string): void => {
    curveIntro.stop();
    setSelectedProvinceCode(code);
    setCompareProvinceCode((prev) => (prev === code ? null : prev));
  }, [curveIntro]);

  const drawerItem = useMemo(
    () =>
      drawerProvinceCode
        ? ranked.find((item) => item.province.code === drawerProvinceCode) ?? null
        : null,
    [ranked, drawerProvinceCode],
  );

  const insights = useMemo(
    () =>
      computeDynamicInsights(
        provinces,
        ranked,
        selectedProvince.code,
        monthlyKwh,
        mode,
        selectedRegions,
      ),
    [provinces, ranked, selectedProvince.code, monthlyKwh, mode, selectedRegions],
  );

  const handleSelectRegion = (provinceCode: string, regionId: string): void => {
    setSelectedRegions((prev) => ({
      ...prev,
      [provinceCode]: regionId,
    }));
  };

  const handleApplyInsightAction = (action: InsightAction): void => {
    if (action.provinceCode) {
      setSelectedProvinceCode(action.provinceCode);
    }
    if (action.provinceCode && action.regionId) {
      setSelectedRegions((prev) => ({
        ...prev,
        [action.provinceCode!]: action.regionId!,
      }));
    }
    if (typeof action.kwh === 'number') {
      animateKwhTo(action.kwh);
    }
    if (action.mode) {
      setMode(action.mode);
    }
  };

  const handleExpandSourcesAndScroll = (): void => {
    setSourcesExpanded(true);
    window.setTimeout(() => {
      document.getElementById('source-index')?.scrollIntoView({ behavior: 'smooth' });
    }, 40);
  };

  const handleChapterLink = (event: MouseEvent<HTMLElement>, retainSelections = false): void => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    const link = (event.target as Element).closest('a[href^="#"]');
    const targetHash = link?.getAttribute('href');
    const anchor = targetHash && document.getElementById(targetHash.slice(1));
    if (!targetHash || !anchor) {
      return;
    }
    event.preventDefault();
    curveIntro.stop();
    const { pathname, hash } = window.location;
    if (hash !== targetHash) {
      const entryState = window.history.state as StoryHistoryState | null;
      const selections = retainSelections ? { ...entryState?.storySelections } : {};
      const previousAnchor = document.getElementById(hash.slice(1));
      const chapterOffset = previousAnchor ? -previousAnchor.getBoundingClientRect().top : window.scrollY;
      cancelUrlSync();
      window.history.replaceState({ ...entryState, chapterOffset }, '', `${pathname}${committedSearch}${hash}`);
      window.history.pushState({
        billScope: billScopeRef.current, chapterOffset: null, storySelections: selections,
      }, '', `${pathname}${committedSearch}${targetHash}`);
      setStoryReturn(null);
      if (!retainSelections) {
        setStorySelections(selections);
      }
    }
    window.requestAnimationFrame(() => {
      if (window.location.hash === targetHash) {
        anchor.tabIndex = -1;
        anchor.focus({ preventScroll: true });
        anchor.scrollIntoView({ behavior: prefersReducedMotion() ? 'instant' : 'smooth', block: 'start' });
      }
    });
  };

  const handleOpenStoryPreview = useCallback((origin: StoryOrigin): void => {
    curveIntro.stop();
    const { pathname, search, hash } = window.location;
    const query = serializeUrlState(urlStatePayload, provinces);
    const chapterHash = `#${origin.chapter}`;
    const entryState = window.history.state as StoryHistoryState | null;
    const selections = withStoryEntrySelection(hash === chapterHash ? entryState?.storySelections : undefined, origin);
    cancelUrlSync();
    if (hash === chapterHash) {
      window.history.replaceState(
        { ...entryState, storyReturn: null, storySelections: selections },
        '', `${pathname}${query}${chapterHash}`,
      );
    } else {
      if (query !== search) {
        window.history.replaceState(window.history.state, '', `${pathname}${query}${hash}`);
      }
      window.history.pushState({ billScope: billScopeRef.current, storySelections: selections }, '', `${pathname}${query}${chapterHash}`);
    }
    previewAnchorRef.current = origin.chapter;
    setStoryReturn(null);
    setStorySelections(selections);
  }, [cancelUrlSync, curveIntro, provinces, urlStatePayload]);

  const handleStorySelectionChange = useCallback((selection: StoryEntrySelection): void => {
    const entryState = window.history.state as StoryHistoryState | null;
    const selections = withStoryEntrySelection(entryState?.storySelections, selection);
    window.history.replaceState({ ...entryState, storySelections: selections }, '');
  }, []);

  const handleOpenStoryReader = (chapter: StoryChapterId, opener: HTMLButtonElement): void => {
    const entry = window.history.state as StoryHistoryState | null;
    recordReaderTrigger(opener);
    setStoryReader({ chapter, selections: entry?.storySelections ?? null });
  };

  const handleStoryViewBill = (target: StoryJumpTarget, trigger: HTMLButtonElement, origin: StoryOrigin): void => {
    const scenario = storyScenarioState(target);
    const query = serializeUrlState(scenario, provinces);
    cancelUrlSync();
    const { pathname, hash } = window.location;
    const previousQuery = serializeUrlState(urlStatePayload, provinces);
    const previousStory: StoryReturn = {
      origin,
      buttonId: trigger.id,
      viewportTop: trigger.getBoundingClientRect().top,
      explored: hasDraggedCurve,
    };
    const billScope = performance.timeOrigin + performance.now();
    try {
      window.history.replaceState(
        { ...window.history.state, storyReturn: previousStory },
        '',
        `${pathname}${previousQuery}${hash}`,
      );
      window.history.pushState({ billScope, storySelections: {} }, '', `${pathname}${query}#statement`);
      billScopeRef.current = billScope;
    } catch {
      billScopeRef.current = (window.history.state as StoryHistoryState | null)?.billScope;
    }
    setStoryReturn(null);
    setStorySelections({});
    storyBillPendingRef.current = true;
    setSelectedProvinceCode(scenario.provinceCode);
    setSelectedRegions(scenario.selectedRegions);
    setCompareProvinceCode(scenario.compareCode);
    setMode(scenario.mode);
    setKwhImmediate(scenario.monthlyKwh);
  };

  const topProvince = ranked[0];
  const bottomProvince = ranked[ranked.length - 1];
  const ref3PersonKwh = calcThreePersonReferenceKwh(selectedProvince.yearbookPerCapita2023);
  const leadInsight = insights[0];
  const leadAction = leadInsight?.action;
  const actionProvince = leadAction?.provinceCode
    ? storyData.provincesByCode.get(leadAction.provinceCode)?.province
    : undefined;
  const leadActionLabel = leadAction && actionProvince && !leadAction.label.includes(actionProvince)
    ? `${actionProvince} · ${leadAction.label}`
    : leadAction?.label;

  return (
    <>
      <AmbientPaperBackdrop pressCoreRef={paperPressCoreRef} />
      <ChapterRuler onClick={(event) => handleChapterLink(event, true)} />
      <div className="editorial-page" onClick={handleChapterLink}>
      <canvas ref={paperPressCoreRef} className="ambient-paper-press-core" aria-hidden="true" hidden />
      <header className="editorial-nav-bar">
        <div
          className="scroll-progress-track"
          aria-hidden="true"
        >
          <div
            className="scroll-progress-bar"
            data-testid="scroll-progress-bar"
            data-progress={scrollProgress.toFixed(3)}
            style={{ transform: `scaleX(${Math.max(0.04, scrollProgress).toFixed(4)})` }}
          />
        </div>
        <nav className="nav-full-container editorial-nav-inner" aria-label="主导航">
          <div className="editorial-brand-cluster">
            <a
              className="editorial-brand"
              href="#curve"
              onClick={(event) => {
                if (showBackToTop) {
                  event.preventDefault();
                  window.scrollTo({
                    top: 0,
                    behavior: prefersReducedMotion() ? 'auto' : 'smooth',
                  });
                }
              }}
            >
              <span className="brand-vermilion-dot" aria-hidden="true" />
              <span className="brand-title">中国 31 省电价观察</span>
            </a>
            <button
              type="button"
              className={`brand-back-top-btn${showBackToTop ? ' brand-back-top-visible' : ''}`}
              data-testid="brand-back-to-top"
              aria-hidden={!showBackToTop}
              tabIndex={showBackToTop ? 0 : -1}
              onClick={() =>
                window.scrollTo({
                  top: 0,
                  behavior: prefersReducedMotion() ? 'auto' : 'smooth',
                })
              }
            >
              ↑ 回顶部
            </button>
          </div>
          <div className="editorial-nav-links">
            <a href="#curve">折线</a>
            <a href="#story-reversal">机制反转</a>
            <a href="#ranking">31 省榜</a>
            <a href="#methodology">口径与来源</a>
            {showBackToTop && (
              <button
                type="button"
                className="story-reader-dock"
                aria-label="读图，打开章图阅读器"
                aria-haspopup="dialog"
                onClick={(event) => handleOpenStoryReader('story-reversal', event.currentTarget)}
              >
                读图
              </button>
            )}
          </div>
        </nav>
      </header>

      <main>
        <section
          className="hero-stage-section"
          id="curve"
          aria-label="31 省电价折线互动舞台"
          data-curve-explored={hasDraggedCurve}
        >
          <OpeningCurve
            intro={curveIntro}
            provinces={provinces}
            selectedRegions={selectedRegions}
            selectedResult={selectedResult}
            compareResult={compareResult}
            monthlyKwh={monthlyKwh}
            explored={hasDraggedCurve}
            mode={mode}
            onChangeKwh={setKwhImmediate}
            onSelectProvince={handleSelectPrimaryProvince}
            onDraggingChange={(dragging) => {
              setIsCurveDragging(dragging);
              if (dragging) {
                setHasDraggedCurve(true);
              }
            }}
          />

          <div className="hero-controls-shell">
            <div className="hero-controls-strip">
              <div className="hero-controls-left">
                <CurveShareCaption onShare={handleOpenCurveShare}>
                  <HeroLiveSentence intro={curveIntro} ranked={ranked} selected={selectedResult} monthlyKwh={monthlyKwh} />
                </CurveShareCaption>

                <div className="hero-province-bar">
                  <button
                    type="button"
                    className="ink-province-btn"
                    data-testid="open-province-picker-btn"
                    onClick={(event) => openProvincePicker('select', event.currentTarget)}
                  >
                    <span className="ink-btn-muted">选你的省份</span>
                    <span className="ink-btn-name">{selectedProvince.province}</span>
                    <span className="ink-btn-swap">换</span>
                  </button>

                  {compareResult ? (
                    <span className="compare-active-pill" data-testid="compare-active-pill">
                      <button
                        type="button"
                        className="compare-active-change"
                        ref={compareTriggerRef}
                        onClick={(event) => openProvincePicker('compare', event.currentTarget)}
                      >
                        PK {compareResult.province.province}
                      </button>
                      <button
                        type="button"
                        className="compare-active-clear"
                        data-testid="compare-clear-btn"
                        aria-label="取消双省对比"
                        onClick={() => setCompareProvinceCode(null)}
                      >
                        ✕
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="editorial-pill compare-trigger-pill"
                      data-testid="compare-picker-btn"
                      ref={compareTriggerRef}
                      onClick={(event) => openProvincePicker('compare', event.currentTarget)}
                    >
                      + 对比另一省
                    </button>
                  )}

                  <div className="quick-prov-pills" aria-label="常用省份快选">
                    {QUICK_PROVINCES.map((code) => {
                      const prov = provinces.find((item) => item.code === code);
                      if (!prov) {
                        return null;
                      }
                      const active = prov.code === selectedProvince.code;
                      return (
                        <button
                          key={code}
                          type="button"
                          data-quick-province={code}
                          className={`editorial-pill${active ? ' editorial-pill-active' : ''}`}
                          onClick={() => handleSelectPrimaryProvince(code)}
                        >
                          {prov.province}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {selectedProvince.regions.length > 1 && (
                  <div className="hero-subregion-bar" data-testid="region-switcher">
                    <span className="subregion-bar-label">
                      省内价区（{selectedProvince.province} {selectedProvince.regions.length} 档）：
                    </span>
                    <div className="subregion-pill-list">
                      {selectedProvince.regions.map((region) => {
                        const basePrice = region.seasons[0].tiers[0].price;
                        const active = region.id === selectedRegionId;
                        return (
                          <button
                            key={region.id}
                            type="button"
                            data-region-id={region.id}
                            className={`subregion-pill-btn${active ? ' subregion-pill-btn-active' : ''}`}
                            onClick={() => handleSelectRegion(selectedProvince.code, region.id)}
                            title={region.regionName}
                          >
                            <span>{getRegionCompactLabel(region)}</span>
                            <span className="subregion-pill-price tnum">
                              {formatPrice(basePrice)}元
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              <div className="hero-controls-right">
                <StoryPreview data={storyData} provinces={provinces} onOpen={handleOpenStoryPreview} />

                <div className="hero-mode-ref-row">
                  <div className="season-pill-track" role="tablist" aria-label="季节口径">
                    {SEASON_OPTIONS.map((opt) => {
                      const active = opt.value === mode;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          data-hero-mode={opt.value}
                          className={`season-pill-btn${active ? ' season-pill-btn-active' : ''}`}
                          onClick={() => setMode(opt.value)}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    className="editorial-pill per-capita-pill tnum"
                    data-testid="per-capita-ref-btn"
                    onClick={() => animateKwhTo(ref3PersonKwh)}
                    title={`据《中国电力统计年鉴 2024》表 3-6：2023 年${selectedProvince.province}人均生活用电 ${selectedProvince.yearbookPerCapita2023} 度/年，按 ×3 折合月度约 ${ref3PersonKwh} 度（仅作人均参考，不做家庭排名）`}
                  >
                    带入本省 2023 人均×3 参考 (约 {ref3PersonKwh}°)
                  </button>
                </div>

                <HeroKwhPresets intro={curveIntro} targetKwh={targetKwh} onSelect={animateKwhTo}>
                  {leadAction && (
                    <button
                      type="button"
                      className="story-preview-shortcut"
                      data-testid="hero-insight-btn"
                      title={leadInsight.headline}
                      onClick={() => handleApplyInsightAction(leadAction)}
                    >
                      {leadActionLabel} <span aria-hidden="true">→</span>
                    </button>
                  )}
                </HeroKwhPresets>
              </div>
            </div>
          </div>
        </section>

        <EditorialStatement
          provinces={provinces}
          selectedRegions={selectedRegions}
          selected={selectedResult}
          compareResult={compareResult}
          compareCrossovers={compareCrossovers}
          topProvince={topProvince}
          bottomProvince={bottomProvince}
          monthlyKwh={monthlyKwh}
          mode={mode}
          shareUrl={shareUrl}
          insights={insights}
          isDragging={isCurveDragging}
          isKwhTweening={isKwhTweening}
          onChangeKwh={setKwhImmediate}
          onCancelKwhTween={settleKwhTween}
          onChangeMode={setMode}
          onOpenProvincePicker={(event) => openProvincePicker('select', event.currentTarget)}
          onOpenComparePicker={(event) => openProvincePicker('compare', event.currentTarget)}
          onClearCompare={() => setCompareProvinceCode(null)}
          onOpenShareCard={handleOpenBillShare}
          onCopyShareLink={handleCopyShareLink}
          onOpenProvinceDetail={openProvinceDrawer}
          onApplyInsightAction={handleApplyInsightAction}
        />

        <StoryChapters
          provinces={provinces}
          data={storyData}
          entrySelections={storySelections}
          onSelectionChange={handleStorySelectionChange}
          onViewBill={handleStoryViewBill}
          onShare={setShareCard}
          onRead={handleOpenStoryReader}
        />

        <RankingBoard
          ranked={ranked}
          selectedProvinceCode={selectedProvince.code}
          monthlyKwh={monthlyKwh}
          mode={mode}
          onOpenProvinceDetail={openProvinceDrawer}
        />

        <MethodologySection
          dataset={TARIFF_DATASET}
          sourcesExpanded={sourcesExpanded}
          onToggleSources={() => setSourcesExpanded((prev) => !prev)}
          onExpandSourcesAndScroll={handleExpandSourcesAndScroll}
          onOpenProvinceDetail={openProvinceDrawer}
        />
      </main>

      {pickerMode && (
        <ProvincePickerModal
          ranked={ranked}
          monthlyKwh={monthlyKwh}
          mode={mode}
          reference={pickerMode === 'compare' ? compareResult ?? selectedResult : selectedResult}
          selectedProvinceCode={pickerMode === 'compare' ? effectiveCompareCode : selectedProvince.code}
          disabledCode={pickerMode === 'compare' ? selectedProvince.code : undefined}
          onSelect={(code) => {
            if (pickerMode === 'compare') {
              setCompareProvinceCode(code);
            } else {
              handleSelectPrimaryProvince(code);
            }
            setPickerMode(null);
          }}
          onClose={() => setPickerMode(null)}
        />
      )}

      {drawerItem && (
        <ProvinceDrawer
          item={drawerItem}
          nationalYearbook2023={TARIFF_DATASET.yearbookSource.national2023}
          monthlyKwh={monthlyKwh}
          mode={mode}
          isSelectedProvince={drawerItem.province.code === selectedProvince.code}
          onClose={() => setDrawerProvinceCode(null)}
          onSelectAsMine={handleSelectPrimaryProvince}
          onSelectRegion={handleSelectRegion}
        />
      )}

      {shareCard && <ShareCardModal card={shareCard} onClose={() => setShareCard(null)} />}

      {storyReader && (
        <StoryReader
          start={storyReader.chapter}
          data={storyData}
          provinces={provinces}
          selections={storyReader.selections}
          onClose={() => setStoryReader(null)}
        />
      )}

      {toastMessage && (
        <div
          className="app-toast"
          role="status"
          aria-live="polite"
          data-testid="app-toast"
        >
          {toastMessage}
        </div>
      )}
      </div>
    </>
  );
}
