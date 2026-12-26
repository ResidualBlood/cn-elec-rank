import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AmbientPaperBackdrop } from './components/AmbientPaperBackdrop';
import { ChapterRuler } from './components/ChapterRuler';
import { EditorialStatement } from './components/EditorialStatement';
import { MethodologySection } from './components/MethodologySection';
import { ProvinceDrawer } from './components/ProvinceDrawer';
import { ProvincePickerModal } from './components/ProvincePickerModal';
import { RankingBoard } from './components/RankingBoard';
import { ShareCardModal } from './components/ShareCardModal';
import { StoryChapters } from './components/StoryChapters';
import { StoryPreview } from './components/StoryPreview';
import { TariffCurveStage } from './components/TariffCurveStage';
import { computeCurveXMax, computeProvinceCrossovers } from './lib/curve-data';
import { TARIFF_DATASET } from './lib/data';
import { createBillShareImage } from './lib/share-card';
import { copyShareText, type ShareImage } from './lib/share-image';
import { buildStoryData } from './lib/story-charts';
import { storyScenarioState, type StoryJumpTarget, type StoryOrigin } from './lib/story-state';
import {
  clampKwh,
  formatKwh,
  formatPrice,
  formatProvinceWithRegion,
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
import { prefersReducedMotion } from './lib/useScrollReveal';

const QUICK_PROVINCES = ['JS', 'BJ', 'SH', 'GD', 'HI', 'HA', 'SC', 'XZ', 'QH', 'XJ'];
const QUICK_KWH = [150, 240, 300, 400, 600];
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
  const [storyReturn, setStoryReturn] = useState<StoryReturn | null>(null);
  const [previewOrigin, setPreviewOrigin] = useState<StoryOrigin | null>(null);
  const [sourcesExpanded, setSourcesExpanded] = useState<boolean>(false);
  const [isCurveDragging, setIsCurveDragging] = useState<boolean>(false);
  const [hasDraggedCurve, setHasDraggedCurve] = useState(false);
  const [isKwhTweening, setIsKwhTweening] = useState<boolean>(false);
  const [scrollProgress, setScrollProgress] = useState<number>(0);
  const [showBackToTop, setShowBackToTop] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const currentKwhRef = useRef<number>(initialState.monthlyKwh);
  const targetKwhRef = useRef<number>(initialState.monthlyKwh);
  const tweenRafRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const urlSyncTimerRef = useRef<number | null>(null);
  const storyBillPendingRef = useRef(false);
  const skipNextUrlSyncRef = useRef<boolean>(false);
  const lastSyncedSearchRef = useRef<string>(
    typeof window !== 'undefined' ? window.location.search : '',
  );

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
      cancelKwhTween();
      const clamped = clampKwh(nextKwh);
      currentKwhRef.current = clamped;
      targetKwhRef.current = clamped;
      setTargetKwh(clamped);
      setMonthlyKwh(clamped);
    },
    [cancelKwhTween],
  );

  const animateKwhTo = useCallback(
    (nextKwh: number): void => {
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
    [cancelKwhTween],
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

  useLayoutEffect(() => {
    if (storyBillPendingRef.current) {
      storyBillPendingRef.current = false;
      return positionShareAnchor('statement', prefersReducedMotion() ? 'instant' : 'smooth');
    }
  }, [urlStatePayload]);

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
      const { storyReturn: restoredStory, ...entryState } = (event.state ?? {}) as {
        storyReturn?: StoryReturn;
      };
      setShareCard(null);
      setStoryReturn(restoredStory ?? null);
      if (restoredStory) {
        window.history.replaceState(entryState, '');
        setHasDraggedCurve(restoredStory.explored);
      }
      if (!restoredStory && window.location.search === lastSyncedSearchRef.current) {
        return;
      }
      lastSyncedSearchRef.current = window.location.search;
      cancelKwhTween();
      const restored = parseUrlState(window.location.search, provinces);
      skipNextUrlSyncRef.current = true;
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
  }, [cancelKwhTween, provinces]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.history?.replaceState) {
      return;
    }
    if (urlSyncTimerRef.current !== null) {
      window.clearTimeout(urlSyncTimerRef.current);
      urlSyncTimerRef.current = null;
    }
    if (skipNextUrlSyncRef.current) {
      skipNextUrlSyncRef.current = false;
      return;
    }
    if (isCurveDragging || isKwhTweening) {
      return;
    }
    const query = serializeUrlState(urlStatePayload, provinces);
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
        lastSyncedSearchRef.current = window.location.search;
      } catch {
        return;
      }
    }, 250);
    return () => {
      if (urlSyncTimerRef.current !== null) {
        window.clearTimeout(urlSyncTimerRef.current);
        urlSyncTimerRef.current = null;
      }
    };
  }, [isCurveDragging, isKwhTweening, provinces, urlStatePayload]);

  const handleCopyShareLink = useCallback(async (): Promise<void> => {
    const copied = await copyShareText(shareUrl);
    showToast(copied ? '已复制当前对比链接' : '复制不可用，可在分享卡片中手动复制链接');
  }, [shareUrl, showToast]);

  const handleOpenBillShare = (): void => {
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

  const handleSelectPrimaryProvince = useCallback((code: string): void => {
    setSelectedProvinceCode(code);
    setCompareProvinceCode((prev) => (prev === code ? null : prev));
  }, []);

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

  const handleOpenStoryPreview = useCallback((origin: StoryOrigin): void => {
    setPreviewOrigin({ ...origin });
  }, []);

  const handleStoryViewBill = (target: StoryJumpTarget, trigger: HTMLButtonElement, origin: StoryOrigin): void => {
    const scenario = storyScenarioState(target);
    const query = serializeUrlState(scenario, provinces);
    if (urlSyncTimerRef.current !== null) {
      window.clearTimeout(urlSyncTimerRef.current);
      urlSyncTimerRef.current = null;
    }
    const { pathname, hash } = window.location;
    const previousQuery = serializeUrlState(urlStatePayload, provinces);
    const previousStory: StoryReturn = {
      origin,
      buttonId: trigger.id,
      viewportTop: trigger.getBoundingClientRect().top,
      explored: hasDraggedCurve,
    };
    try {
      window.history.replaceState(
        { ...window.history.state, storyReturn: previousStory },
        '',
        `${pathname}${previousQuery}${hash}`,
      );
      window.history.pushState(null, '', `${pathname}${query}#statement`);
      lastSyncedSearchRef.current = query;
    } catch {
      lastSyncedSearchRef.current = window.location.search;
    }
    setStoryReturn(null);
    setPreviewOrigin(null);
    storyBillPendingRef.current = true;
    setSelectedProvinceCode(scenario.provinceCode);
    setSelectedRegions(scenario.selectedRegions);
    setCompareProvinceCode(scenario.compareCode);
    setMode(scenario.mode);
    setKwhImmediate(scenario.monthlyKwh);
  };

  const topProvince = ranked[0];
  const bottomProvince = ranked[ranked.length - 1];
  const isAllTied = Math.abs(topProvince.monthlyBill - bottomProvince.monthlyBill) < 1e-9;
  const moreExpensiveCount = ranked.filter((item) => item.rank < selectedResult.rank).length;
  const selectedDisplayName = formatProvinceWithRegion(
    selectedResult.province.province,
    selectedResult.region,
  );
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
      <AmbientPaperBackdrop />
      <ChapterRuler />
      <div className="editorial-page">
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
          <div className="hero-fullbleed-canvas">
            <div className="hero-editorial-head">
              <p className="editorial-kicker">
                2026 年 12 月 · 31 省发改委与电网官方文件核验
              </p>
              <h1 className="hero-display-title">
                <span className="hero-title-line">同样用电，</span>
                <span className="hero-title-line">哪里更贵？</span>
              </h1>
            </div>

            <TariffCurveStage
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
          </div>

          <div className="hero-controls-shell">
            <div className="hero-controls-strip">
              <div className="hero-controls-left">
                <p className="hero-live-sentence" data-testid="hero-live-sentence">
                  {isAllTied ? (
                    <>
                      每月 <span className="hero-live-num tnum">0</span> 度电，31 省同为{' '}
                      <span className="hero-live-num tnum">¥0.00</span>，暂无排名差异。
                    </>
                  ) : (
                    <>
                      <span className="hero-live-clause">
                        每月用{' '}
                        <span className="hero-live-num tnum">{formatKwh(monthlyKwh)}</span>{' '}
                        度电，
                      </span>
                      <span className="hero-live-clause">
                        31 省里有{' '}
                        <span className="hero-live-num tnum">{moreExpensiveCount}</span> 个省比
                        <span className="hero-live-prov">{selectedDisplayName}</span>更贵。
                      </span>
                    </>
                  )}
                </p>

                <div className="hero-province-bar">
                  <button
                    type="button"
                    className="ink-province-btn"
                    data-testid="open-province-picker-btn"
                    onClick={() => setPickerMode('select')}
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
                        onClick={() => setPickerMode('compare')}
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
                      onClick={() => setPickerMode('compare')}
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
                <StoryPreview data={storyData} onOpen={handleOpenStoryPreview} />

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

                <div className="hero-kwh-presets" aria-label="快捷电量刻度">
                  <span className="kwh-presets-label">快捷刻度</span>
                  {QUICK_KWH.map((val) => (
                    <button
                      key={val}
                      type="button"
                      data-kwh-preset={val}
                      className={`kwh-preset-pill tnum${targetKwh === val ? ' kwh-preset-pill-active' : ''}`}
                      onClick={() => animateKwhTo(val)}
                    >
                      {val}°
                    </button>
                  ))}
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
                </div>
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
          onOpenProvincePicker={() => setPickerMode('select')}
          onOpenComparePicker={() => setPickerMode('compare')}
          onClearCompare={() => setCompareProvinceCode(null)}
          onOpenShareCard={handleOpenBillShare}
          onCopyShareLink={handleCopyShareLink}
          onOpenProvinceDetail={setDrawerProvinceCode}
          onApplyInsightAction={handleApplyInsightAction}
        />

        <StoryChapters
          provinces={provinces}
          data={storyData}
          returnOrigin={previewOrigin ?? storyReturn?.origin ?? null}
          onViewBill={handleStoryViewBill}
          onShare={setShareCard}
        />

        <RankingBoard
          ranked={ranked}
          selectedProvinceCode={selectedProvince.code}
          monthlyKwh={monthlyKwh}
          mode={mode}
          onOpenProvinceDetail={setDrawerProvinceCode}
        />

        <MethodologySection
          dataset={TARIFF_DATASET}
          sourcesExpanded={sourcesExpanded}
          onToggleSources={() => setSourcesExpanded((prev) => !prev)}
          onExpandSourcesAndScroll={handleExpandSourcesAndScroll}
          onOpenProvinceDetail={setDrawerProvinceCode}
        />
      </main>

      <ProvincePickerModal
        open={pickerMode !== null}
        provinces={provinces}
        selectedProvinceCode={
          pickerMode === 'compare'
            ? effectiveCompareCode ?? ''
            : selectedProvince.code
        }
        disabledCode={pickerMode === 'compare' ? selectedProvince.code : undefined}
        kicker={pickerMode === 'compare' ? '双省 PK 对比' : '31 省居民电价目录'}
        title={pickerMode === 'compare' ? '选择要 PK 对比的省份' : '选择你的省份'}
        onSelect={(code) => {
          if (pickerMode === 'compare') {
            setCompareProvinceCode(code);
          } else {
            handleSelectPrimaryProvince(code);
          }
        }}
        onClose={() => setPickerMode(null)}
      />

      <ProvinceDrawer
        item={drawerItem}
        nationalYearbook2023={TARIFF_DATASET.yearbookSource.national2023}
        monthlyKwh={monthlyKwh}
        mode={mode}
        isSelectedProvince={drawerItem?.province.code === selectedProvince.code}
        onClose={() => setDrawerProvinceCode(null)}
        onSelectAsMine={handleSelectPrimaryProvince}
        onSelectRegion={handleSelectRegion}
      />

      {shareCard && <ShareCardModal card={shareCard} onClose={() => setShareCard(null)} />}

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
