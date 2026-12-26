import { useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import type { CurveIntro } from '../lib/curve-intro';
import { formatKwh, formatProvinceWithRegion } from '../lib/format';
import type { CalculationMode, ProvinceTariff, RankedProvinceResult } from '../lib/tariff-calc';
import { TariffCurveStage } from './TariffCurveStage';

const QUICK_KWH = [150, 240, 300, 400, 600];

interface OpeningCurveProps {
  intro: CurveIntro;
  provinces: readonly ProvinceTariff[];
  selectedRegions: Readonly<Record<string, string>>;
  selectedResult: RankedProvinceResult;
  compareResult: RankedProvinceResult | null;
  monthlyKwh: number;
  explored: boolean;
  mode: CalculationMode;
  onChangeKwh: (kwh: number) => void;
  onSelectProvince: (code: string) => void;
  onDraggingChange: (dragging: boolean) => void;
}

export function OpeningCurve({
  intro,
  selectedResult,
  monthlyKwh,
  explored,
  ...stageProps
}: OpeningCurveProps) {
  const frame = useSyncExternalStore(intro.subscribe, intro.getSnapshot);
  const plotRef = useRef<HTMLDivElement>(null);
  const displayedResult = frame?.ranked.find((item) => item.province.code === selectedResult.province.code)
    ?? selectedResult;

  useLayoutEffect(() => {
    const listening = new AbortController();
    const options = { capture: true, passive: true, signal: listening.signal };
    const isSlider = (target: EventTarget | null): boolean =>
      target instanceof HTMLCanvasElement && Boolean(plotRef.current?.contains(target));
    const handlePointerDown = (event: PointerEvent): void => {
      if (isSlider(event.target) && event.isPrimary && event.button === 0) {
        intro.hold();
      } else {
        intro.stop();
      }
    };
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (isSlider(event.target) && (
        event.key.startsWith('Arrow') || event.key === 'Home' || event.key === 'End'
      )) {
        intro.hold();
      } else {
        intro.stop();
      }
    };
    const handleHidden = (): void => {
      if (document.hidden) {
        intro.stop();
      }
    };
    const motion = typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
    const handleMotion = (): void => {
      if (motion?.matches) {
        intro.stop();
      }
    };
    window.addEventListener('pointerdown', handlePointerDown, options);
    window.addEventListener('keydown', handleKeyDown, options);
    document.addEventListener('visibilitychange', handleHidden, options);
    motion?.addEventListener?.('change', handleMotion);
    for (const event of ['click', 'input', 'change', 'scroll', 'wheel', 'hashchange', 'popstate', 'pagehide']) {
      window.addEventListener(event, intro.stop, options);
    }
    window.addEventListener('pointerup', intro.stop, { passive: true, signal: listening.signal });
    window.addEventListener('pointercancel', intro.stop, { passive: true, signal: listening.signal });
    return () => {
      listening.abort();
      motion?.removeEventListener?.('change', handleMotion);
    };
  }, [intro]);

  return (
    <div className="hero-fullbleed-canvas" ref={plotRef} data-curve-demo-compact={frame?.compactTitle}>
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
        {...stageProps}
        intro={intro}
        demo={frame !== null}
        compactTitle={explored || Boolean(frame?.compactTitle)}
        monthlyKwh={frame?.kwh ?? monthlyKwh}
        selectedResult={displayedResult}
      />
    </div>
  );
}

export function HeroLiveSentence({
  intro,
  ranked,
  selected,
  monthlyKwh,
}: {
  intro: CurveIntro;
  ranked: readonly RankedProvinceResult[];
  selected: RankedProvinceResult;
  monthlyKwh: number;
}) {
  const frame = useSyncExternalStore(intro.subscribe, intro.getSnapshot);
  const displayedRanking = frame?.ranked ?? ranked;
  const result = frame?.ranked.find((item) => item.province.code === selected.province.code) ?? selected;
  const allTied = Math.abs(displayedRanking[0].monthlyBill - displayedRanking[displayedRanking.length - 1].monthlyBill) < 1e-9;
  const moreExpensiveCount = displayedRanking.filter((item) => item.rank < result.rank).length;

  return (
    <p className="hero-live-sentence" data-testid="hero-live-sentence">
      {allTied ? (
        <>
          每月 <span className="hero-live-num tnum">0</span> 度电，31 省同为{' '}
          <span className="hero-live-num tnum">¥0.00</span>，暂无排名差异。
        </>
      ) : (
        <>
          <span className="hero-live-clause">
            每月用 <span className="hero-live-num tnum">{formatKwh(frame?.kwh ?? monthlyKwh)}</span> 度电，
          </span>
          <span className="hero-live-clause">
            31 省里有 <span className="hero-live-num tnum">{moreExpensiveCount}</span> 个省比
            <span className="hero-live-prov">{formatProvinceWithRegion(result.province.province, result.region)}</span>更贵。
          </span>
        </>
      )}
    </p>
  );
}

export function HeroKwhPresets({
  children,
  intro,
  targetKwh,
  onSelect,
}: {
  children: ReactNode;
  intro: CurveIntro;
  targetKwh: number;
  onSelect: (kwh: number) => void;
}) {
  const demonstrating = useSyncExternalStore(intro.subscribe, intro.isDemonstrating);
  return (
    <div className="hero-kwh-presets" aria-label="快捷电量刻度">
      <span className="kwh-presets-label">快捷刻度</span>
      {QUICK_KWH.map((kwh) => {
        const active = !demonstrating && targetKwh === kwh;
        return (
          <button
            key={kwh}
            type="button"
            data-kwh-preset={kwh}
            aria-pressed={active}
            className={`kwh-preset-pill tnum${active ? ' kwh-preset-pill-active' : ''}`}
            onClick={() => onSelect(kwh)}
          >
            {kwh}°
          </button>
        );
      })}
      {children}
    </div>
  );
}
