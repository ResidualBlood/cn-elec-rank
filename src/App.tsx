import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EditorialStatement } from './components/EditorialStatement';
import { MethodologySection } from './components/MethodologySection';
import { ProvinceDrawer } from './components/ProvinceDrawer';
import { ProvincePickerModal } from './components/ProvincePickerModal';
import { RankingBoard } from './components/RankingBoard';
import { ShareCardModal } from './components/ShareCardModal';
import { TariffCurveStage } from './components/TariffCurveStage';
import { TARIFF_DATASET } from './lib/data';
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
import { prefersReducedMotion } from './lib/useScrollReveal';

const QUICK_PROVINCES = ['JS', 'BJ', 'SH', 'GD', 'HI', 'HA', 'SC', 'XZ', 'QH', 'XJ'];
const QUICK_KWH = [150, 240, 300, 400, 600];
const KWH_TWEEN_DURATION_MS = 360;
const SEASON_OPTIONS: Array<{ value: CalculationMode; label: string }> = [
  { value: 'annual_avg', label: '全年均摊' },
  { value: 'summer_jul', label: '7月夏季' },
  { value: 'winter_jan', label: '1月冬季' },
];

function easeOutCubic(progress: number): number {
  const inv = 1 - progress;
  return 1 - inv * inv * inv;
}

export function App() {
  const provinces = TARIFF_DATASET.provinces;
  const [selectedProvinceCode, setSelectedProvinceCode] = useState<string>('JS');
  const [selectedRegions, setSelectedRegions] = useState<Record<string, string>>({});
  const [monthlyKwh, setMonthlyKwh] = useState<number>(300);
  const [targetKwh, setTargetKwh] = useState<number>(300);
  const [mode, setMode] = useState<CalculationMode>('annual_avg');
  const [drawerProvinceCode, setDrawerProvinceCode] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState<boolean>(false);
  const [shareModalOpen, setShareModalOpen] = useState<boolean>(false);
  const [sourcesExpanded, setSourcesExpanded] = useState<boolean>(false);

  const currentKwhRef = useRef<number>(300);
  const tweenRafRef = useRef<number | null>(null);

  const cancelKwhTween = useCallback((): void => {
    if (tweenRafRef.current !== null) {
      window.cancelAnimationFrame(tweenRafRef.current);
      tweenRafRef.current = null;
    }
  }, []);

  const setKwhImmediate = useCallback(
    (nextKwh: number): void => {
      cancelKwhTween();
      const clamped = clampKwh(nextKwh);
      currentKwhRef.current = clamped;
      setTargetKwh(clamped);
      setMonthlyKwh(clamped);
    },
    [cancelKwhTween],
  );

  const animateKwhTo = useCallback(
    (nextKwh: number): void => {
      cancelKwhTween();
      const destination = clampKwh(nextKwh);
      setTargetKwh(destination);
      const start = currentKwhRef.current;
      if (start === destination || prefersReducedMotion()) {
        currentKwhRef.current = destination;
        setMonthlyKwh(destination);
        return;
      }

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

  return (
    <div className="editorial-page">
      <header className="editorial-nav-bar">
        <nav className="nav-full-container editorial-nav-inner" aria-label="主导航">
          <a className="editorial-brand" href="#curve">
            <span className="brand-vermilion-dot" aria-hidden="true" />
            <span className="brand-title">中国 31 省电价观察</span>
          </a>
          <div className="editorial-nav-links">
            <a href="#curve">折线</a>
            <a href="#ranking">31 省榜</a>
            <a href="#methodology">口径与来源</a>
          </div>
        </nav>
      </header>

      <main>
        <section className="hero-stage-section" id="curve" aria-label="31 省电价折线互动舞台">
          <div className="hero-fullbleed-canvas">
            <div className="hero-editorial-head">
              <p className="editorial-kicker">
                2026 年 12 月 · 31 省发改委与电网官方文件核验
              </p>
              <h1 className="hero-display-title">
                <span className="hero-title-line">同样一度电，</span>
                <span className="hero-title-line">在 31 个省走出 31 条折线</span>
              </h1>
            </div>

            <TariffCurveStage
              provinces={provinces}
              selectedRegions={selectedRegions}
              selectedResult={selectedResult}
              ranked={ranked}
              monthlyKwh={monthlyKwh}
              mode={mode}
              onChangeKwh={setKwhImmediate}
              onSelectProvince={setSelectedProvinceCode}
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
                    onClick={() => setPickerOpen(true)}
                  >
                    <span className="ink-btn-muted">选你的省份</span>
                    <span className="ink-btn-name">{selectedProvince.province}</span>
                    <span className="ink-btn-swap">换</span>
                  </button>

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
                          onClick={() => setSelectedProvinceCode(code)}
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
                {leadInsight && (
                  <div className="hero-observation-line">
                    {leadInsight.action ? (
                      <button
                        type="button"
                        className="hero-observation-btn"
                        data-testid="hero-insight-btn"
                        onClick={() => handleApplyInsightAction(leadInsight.action!)}
                      >
                        <span className="hero-observation-text">{leadInsight.headline}</span>
                        <span className="hero-observation-arrow">
                          {leadInsight.action.label} →
                        </span>
                      </button>
                    ) : (
                      <p className="hero-observation-static">{leadInsight.headline}</p>
                    )}
                  </div>
                )}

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
                </div>
              </div>
            </div>
          </div>
        </section>

        <EditorialStatement
          provinces={provinces}
          selectedRegions={selectedRegions}
          selected={selectedResult}
          topProvince={topProvince}
          bottomProvince={bottomProvince}
          monthlyKwh={monthlyKwh}
          mode={mode}
          insights={insights}
          onChangeKwh={setKwhImmediate}
          onChangeMode={setMode}
          onOpenProvincePicker={() => setPickerOpen(true)}
          onOpenShareCard={() => setShareModalOpen(true)}
          onOpenProvinceDetail={setDrawerProvinceCode}
          onApplyInsightAction={handleApplyInsightAction}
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
        open={pickerOpen}
        provinces={provinces}
        selectedProvinceCode={selectedProvince.code}
        onSelect={setSelectedProvinceCode}
        onClose={() => setPickerOpen(false)}
      />

      <ProvinceDrawer
        item={drawerItem}
        nationalYearbook2023={TARIFF_DATASET.yearbookSource.national2023}
        monthlyKwh={monthlyKwh}
        mode={mode}
        isSelectedProvince={drawerItem?.province.code === selectedProvince.code}
        onClose={() => setDrawerProvinceCode(null)}
        onSelectAsMine={(code) => setSelectedProvinceCode(code)}
        onSelectRegion={handleSelectRegion}
      />

      <ShareCardModal
        open={shareModalOpen}
        payload={{
          selected: selectedResult,
          ranked,
          monthlyKwh,
          mode,
          insight: insights[0],
        }}
        onClose={() => setShareModalOpen(false)}
      />
    </div>
  );
}
