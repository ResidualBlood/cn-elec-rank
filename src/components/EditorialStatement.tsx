import { useEffect, useRef, useState, type MouseEventHandler } from 'react';
import { computeCurveXMax, type ProvinceCrossoverPoint } from '../lib/curve-data';
import {
  clampKwh,
  formatKwh,
  formatPrice,
  formatProvinceWithRegion,
  formatYuan,
  getModeLabel,
  getRegionCompactLabel,
  parseKwhInput,
} from '../lib/format';
import type {
  CalculationMode,
  DynamicInsight,
  InsightAction,
  ProvinceTariff,
  RankedProvinceResult,
} from '../lib/tariff-calc';
import { prefersReducedMotion, useScrollReveal } from '../lib/useScrollReveal';
import { LiveShareCardPreview } from './LiveShareCardPreview';

interface EditorialStatementProps {
  provinces: readonly ProvinceTariff[];
  selectedRegions: Readonly<Record<string, string>>;
  selected: RankedProvinceResult;
  compareResult: RankedProvinceResult | null;
  compareCrossovers: readonly ProvinceCrossoverPoint[];
  topProvince: RankedProvinceResult;
  bottomProvince: RankedProvinceResult;
  monthlyKwh: number;
  mode: CalculationMode;
  shareUrl: string;
  insights: readonly DynamicInsight[];
  isDragging: boolean;
  isKwhTweening: boolean;
  onChangeKwh: (kwh: number) => void;
  onCancelKwhTween: () => number | null;
  onChangeMode: (mode: CalculationMode) => void;
  onOpenProvincePicker: MouseEventHandler<HTMLButtonElement>;
  onOpenComparePicker: MouseEventHandler<HTMLButtonElement>;
  onClearCompare: () => void;
  onOpenShareCard: () => void;
  onCopyShareLink: () => void;
  onOpenProvinceDetail: (code: string, trigger: HTMLButtonElement) => void;
  onApplyInsightAction: (action: InsightAction) => void;
}

interface AnimatedMetrics {
  monthlyBill: number;
  avgPrice: number;
  marginalPrice: number;
  annualBill: number;
}

const METRIC_TWEEN_MS = 240;

function easeOutCubic(progress: number): number {
  const inv = 1 - progress;
  return 1 - inv * inv * inv;
}

const MODE_OPTIONS: Array<{ value: CalculationMode; label: string }> = [
  { value: 'annual_avg', label: '全年均摊' },
  { value: 'summer_jul', label: '7月夏季' },
  { value: 'winter_jan', label: '1月冬季' },
];

export function EditorialStatement({
  provinces,
  selectedRegions,
  selected,
  compareResult,
  compareCrossovers,
  topProvince,
  bottomProvince,
  monthlyKwh,
  mode,
  shareUrl,
  insights,
  isDragging,
  isKwhTweening,
  onChangeKwh,
  onCancelKwhTween,
  onChangeMode,
  onOpenProvincePicker,
  onOpenComparePicker,
  onClearCompare,
  onOpenShareCard,
  onCopyShareLink,
  onOpenProvinceDetail,
  onApplyInsightAction,
}: EditorialStatementProps) {
  const [kwhDraft, setKwhDraft] = useState<string>(String(monthlyKwh));
  const [displayMetrics, setDisplayMetrics] = useState<AnimatedMetrics>(() => ({
    monthlyBill: selected.monthlyBill,
    avgPrice: selected.avgPrice,
    marginalPrice: selected.marginalPrice,
    annualBill: selected.annualBill,
  }));
  const displayMetricsRef = useRef<AnimatedMetrics>(displayMetrics);
  const metricRafRef = useRef<number | null>(null);
  const isInputFocusedRef = useRef<boolean>(false);
  const spreadRef = useRef<HTMLDivElement | null>(null);
  const spreadRevealed = useScrollReveal(spreadRef);

  useEffect(() => {
    if (metricRafRef.current !== null) {
      window.cancelAnimationFrame(metricRafRef.current);
      metricRafRef.current = null;
    }

    const target: AnimatedMetrics = {
      monthlyBill: selected.monthlyBill,
      avgPrice: selected.avgPrice,
      marginalPrice: selected.marginalPrice,
      annualBill: selected.annualBill,
    };
    const start = displayMetricsRef.current;

    const unchanged =
      Math.abs(start.monthlyBill - target.monthlyBill) < 1e-6 &&
      Math.abs(start.avgPrice - target.avgPrice) < 1e-6 &&
      Math.abs(start.marginalPrice - target.marginalPrice) < 1e-6 &&
      Math.abs(start.annualBill - target.annualBill) < 1e-6;

    if (unchanged || isDragging || isKwhTweening || prefersReducedMotion()) {
      displayMetricsRef.current = target;
      setDisplayMetrics(target);
      return;
    }

    let startTime: number | null = null;
    const step = (now: number): void => {
      if (startTime === null) {
        startTime = now - 16;
      }
      const progress = Math.min(1, Math.max(0, (now - startTime) / METRIC_TWEEN_MS));
      const eased = easeOutCubic(progress);
      const next: AnimatedMetrics =
        progress >= 1
          ? target
          : {
              monthlyBill: start.monthlyBill + (target.monthlyBill - start.monthlyBill) * eased,
              avgPrice: start.avgPrice + (target.avgPrice - start.avgPrice) * eased,
              marginalPrice:
                start.marginalPrice + (target.marginalPrice - start.marginalPrice) * eased,
              annualBill: start.annualBill + (target.annualBill - start.annualBill) * eased,
            };
      displayMetricsRef.current = next;
      setDisplayMetrics(next);
      if (progress < 1) {
        metricRafRef.current = window.requestAnimationFrame(step);
      } else {
        metricRafRef.current = null;
      }
    };

    metricRafRef.current = window.requestAnimationFrame(step);
    return () => {
      if (metricRafRef.current !== null) {
        window.cancelAnimationFrame(metricRafRef.current);
        metricRafRef.current = null;
      }
    };
  }, [
    isDragging,
    isKwhTweening,
    selected.annualBill,
    selected.avgPrice,
    selected.marginalPrice,
    selected.monthlyBill,
  ]);

  useEffect(() => {
    setKwhDraft((prev) => {
      if (prev === '' && monthlyKwh === 0) {
        return '';
      }
      if (prev !== '' && Number.isFinite(Number(prev)) && clampKwh(Number(prev)) === monthlyKwh) {
        return prev;
      }
      if (isInputFocusedRef.current) {
        return prev;
      }
      return String(monthlyKwh);
    });
  }, [monthlyKwh]);

  const handleNumericFocus = (): void => {
    isInputFocusedRef.current = true;
    const settled = onCancelKwhTween();
    if (settled !== null) {
      setKwhDraft(String(settled));
    }
  };

  const handleNumericInput = (raw: string): void => {
    const parsed = parseKwhInput(raw);
    setKwhDraft(parsed.draft);
    onChangeKwh(parsed.kwh);
  };

  const handleNumericBlur = (): void => {
    isInputFocusedRef.current = false;
    setKwhDraft(String(monthlyKwh));
  };

  const isAllTied = Math.abs(topProvince.monthlyBill - bottomProvince.monthlyBill) < 1e-9;
  const diffFromTop = topProvince.monthlyBill - selected.monthlyBill;
  const diffFromBottom = selected.monthlyBill - bottomProvince.monthlyBill;
  const topLabel = formatProvinceWithRegion(topProvince.province.province, topProvince.region);
  const bottomLabel = formatProvinceWithRegion(
    bottomProvince.province.province,
    bottomProvince.region,
  );
  const hasMultiRegion = selected.province.regions.length > 1;
  const activeBreakdown = selected.breakdown.filter((seg) => seg.kwh > 1e-6);
  const reversePillText =
    mode === 'summer_jul' ? '丰水期倒阶梯 · 用越多单价越低' : '含丰水期倒阶梯';

  const inputChars = Math.max(2, Math.min(5, (kwhDraft || '0').length));

  return (
    <section className="editorial-spread-section" id="statement" aria-label="你的电费账单与分享卡片" tabIndex={-1}>
      <div className="editorial-container">
        <div
          ref={spreadRef}
          className={`editorial-spread-grid scroll-reveal-group${spreadRevealed ? ' scroll-reveal-visible' : ''}`}
        >
          <div className="editorial-spread-copy scroll-reveal-item">
            <p className="editorial-kicker">你的电费账单，排在全国第几</p>

            <div className="conversational-headline">
              <button
                type="button"
                className="inline-prov-trigger"
                onClick={onOpenProvincePicker}
                aria-label={`当前省份 ${selected.province.province}，点击切换省份`}
              >
                <span>{selected.province.province}</span>
                <span className="inline-trigger-hint">换</span>
              </button>
              <span>在</span>
              <span className="inline-season-group" role="tablist" aria-label="计费口径切换">
                {MODE_OPTIONS.map((opt) => {
                  const active = opt.value === mode;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      data-mode={opt.value}
                      className={`inline-season-btn${active ? ' inline-season-btn-active' : ''}`}
                      onClick={() => onChangeMode(opt.value)}
                    >
                      <span className="inline-radio-dot" aria-hidden="true">
                        {active ? '●' : '○'}
                      </span>
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </span>
              <span>下，</span>
              <span className="inline-kwh-phrase">
                <span>用</span>
                <label className="inline-kwh-field" htmlFor="kwh-input">
                  <input
                    id="kwh-input"
                    type="text"
                    inputMode="decimal"
                    value={kwhDraft}
                    style={{ width: `${inputChars + 1.1}ch` }}
                    onFocus={handleNumericFocus}
                    onChange={(event) => handleNumericInput(event.target.value)}
                    onBlur={handleNumericBlur}
                    className="inline-kwh-input tnum"
                    aria-label="直接输入月用电量（0 至 2000 度）"
                  />
                </label>
                <span>度电</span>
              </span>
            </div>

            {(hasMultiRegion ||
              selected.isAnnualProrated ||
              selected.isReverseTierActive ||
              compareResult) && (
              <div className="statement-meta-pills">
                {hasMultiRegion && (
                  <span className="meta-note-pill">
                    当前价区：{getRegionCompactLabel(selected.region)}
                  </span>
                )}
                {selected.isAnnualProrated && (
                  <span className="meta-note-pill">按年累计，折算月均</span>
                )}
                {selected.isReverseTierActive && (
                  <span className="meta-jade-pill" data-testid="reverse-tier-pill">
                    {reversePillText}
                  </span>
                )}
                {compareResult && (
                  <span className="meta-pk-pill">
                    <span>
                      PK 对比：{formatProvinceWithRegion(compareResult.province.province, compareResult.region)}
                    </span>
                    <button
                      type="button"
                      className="meta-pk-clear-btn"
                      aria-label="取消双省对比"
                      onClick={onClearCompare}
                    >
                      ✕
                    </button>
                  </span>
                )}
              </div>
            )}

            <div className="giant-result-block">
              <div className="giant-result-line tnum">
                <span className="giant-result-amount" data-testid="hero-monthly-bill">
                  ¥{formatYuan(displayMetrics.monthlyBill)}
                </span>
                <span className="giant-result-rank" data-testid="hero-rank">
                  {isAllTied ? '/ 月 · 31 省并列' : `/ 月 · 排第 ${selected.rank} 贵`}
                </span>
              </div>
            </div>

            <div className="editorial-sentences">
              <p>
                折合每度 <span className="editorial-num tnum">{formatPrice(displayMetrics.avgPrice)}</span>{' '}
                元，当前边际电价{' '}
                <span className="editorial-num tnum">{formatPrice(displayMetrics.marginalPrice)}</span>{' '}
                元/度，一年约{' '}
                <span className="editorial-num tnum">¥{formatYuan(displayMetrics.annualBill)}</span>。
              </p>

              <p data-testid="hero-bill-diff">
                {isAllTied ? (
                  <span>
                    每月 0 度电，31 省同为{' '}
                    <span className="editorial-num tnum">¥{formatYuan(selected.monthlyBill)}</span>
                    ，暂无排名差异。
                  </span>
                ) : selected.province.code === topProvince.province.code ? (
                  <span>
                    当前电量下全国最贵，比最省的{bottomLabel}每月多花{' '}
                    <span className="editorial-num-vermilion tnum">
                      ¥{formatYuan(diffFromBottom)}
                    </span>
                    。
                  </span>
                ) : selected.province.code === bottomProvince.province.code ? (
                  <span>
                    当前电量下全国最省，比最贵的{topLabel}每月少花{' '}
                    <span className="editorial-num-jade tnum">¥{formatYuan(diffFromTop)}</span>。
                  </span>
                ) : (
                  <span>
                    比最贵的{topLabel}少花{' '}
                    <span className="editorial-num-jade tnum">¥{formatYuan(diffFromTop)}</span>
                    ，比最省的{bottomLabel}多花{' '}
                    <span className="editorial-num-vermilion tnum">
                      ¥{formatYuan(diffFromBottom)}
                    </span>
                    。
                  </span>
                )}
              </p>

              <p>
                {monthlyKwh === 0 ? (
                  <span>
                    当前用电量为 0 度，尚未触发阶梯计费（首档起步单价{' '}
                    <span className="editorial-num tnum">{formatPrice(selected.avgPrice)}</span>{' '}
                    元/度）。
                  </span>
                ) : selected.province.billingCycle === 'flat' ? (
                  <span>
                    {selected.province.province}实行无阶梯一口价，全部{' '}
                    <span className="editorial-num tnum">{formatKwh(monthlyKwh)}</span> 度均按{' '}
                    <span className="editorial-num tnum">{formatPrice(selected.avgPrice)}</span>{' '}
                    元/度计费。
                  </span>
                ) : (
                  <span>
                    <span className="editorial-num tnum">{formatKwh(monthlyKwh)}</span> 度拆成{' '}
                    {activeBreakdown.length} 段：
                    {activeBreakdown.map((seg, idx) => (
                      <span key={seg.key}>
                        {idx > 0 ? ' + ' : ''}
                        {seg.label}{' '}
                        <span className="editorial-num tnum">{formatKwh(seg.kwh)}</span> 度（
                        <span className="editorial-num tnum">¥{formatYuan(seg.cost)}</span>）
                      </span>
                    ))}
                    。
                  </span>
                )}
              </p>

              {compareResult && (
                <p className="pk-statement-line" data-testid="pk-comparison-summary">
                  {(() => {
                    const diffM = selected.monthlyBill - compareResult.monthlyBill;
                    const diffY = selected.annualBill - compareResult.annualBill;
                    const cmpLabel = formatProvinceWithRegion(
                      compareResult.province.province,
                      compareResult.region,
                    );
                    const rangeMax = computeCurveXMax(monthlyKwh);
                    const formatCrossItem = (c: ProvinceCrossoverPoint): string => {
                      const overtaker =
                        c.overtakerCode === selected.province.code
                          ? selected.province.province
                          : compareResult.province.province;
                      const overtaken =
                        c.overtakenCode === selected.province.code
                          ? selected.province.province
                          : compareResult.province.province;
                      return `${c.kwh} 度${overtaker}反超${overtaken}`;
                    };
                    const crossText =
                      compareCrossovers.length === 0
                        ? `；0°–${rangeMax}° 区间内两省走势无交叉`
                        : compareCrossovers.length === 1
                          ? `；两省在 ${formatCrossItem(compareCrossovers[0])}`
                          : `；两省在 0°–${rangeMax}° 共发生 ${compareCrossovers.length} 次交叉（${compareCrossovers.map(formatCrossItem).join('、')}）`;
                    if (Math.abs(diffM) < 0.005) {
                      return (
                        <>
                          双省 PK：与{cmpLabel}当前电费持平（均约{' '}
                          <span className="editorial-num tnum">
                            ¥{formatYuan(selected.monthlyBill)}
                          </span>
                          /月）{crossText}。
                        </>
                      );
                    }
                    return (
                      <>
                        双省 PK：相比{cmpLabel}（
                        <span className="editorial-num tnum">
                          ¥{formatYuan(compareResult.monthlyBill)}
                        </span>
                        /月），{selected.province.province}每月
                        {diffM > 0 ? '多花 ' : '少花 '}
                        <span
                          className={
                            diffM > 0 ? 'editorial-num-vermilion tnum' : 'editorial-num-jade tnum'
                          }
                        >
                          ¥{formatYuan(Math.abs(diffM))}
                        </span>
                        ，一年相差{' '}
                        <span className="editorial-num tnum">¥{formatYuan(Math.abs(diffY))}</span>
                        {crossText}。
                      </>
                    );
                  })()}
                </p>
              )}

              {insights.length > 0 && (
                <div className="editorial-insights-strip" aria-label="动态电价观察">
                  {insights.map((item) => (
                    <div key={item.id} className="editorial-insight-row">
                      <span className="editorial-insight-badge">{item.badge}</span>
                      <div className="editorial-insight-text">
                        <strong>{item.headline}</strong>
                        <span>{item.detail}</span>
                        {item.action && (
                          <button
                            type="button"
                            className="editorial-inline-action"
                            onClick={() => onApplyInsightAction(item.action!)}
                          >
                            {item.action.label} →
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="spread-actions-row">
              <button
                type="button"
                className="ink-pill-cta"
                data-testid="open-share-card-btn"
                onClick={onOpenShareCard}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 16 16"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M8 2.25v7.5m0 0L5 6.85m3 2.9 3-2.9M2.75 11.75v1.5h10.5v-1.5"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                <span>保存这张卡片</span>
              </button>

              <button
                type="button"
                className="editorial-pill"
                data-testid="statement-copy-link-btn"
                onClick={onCopyShareLink}
              >
                复制此页链接
              </button>

              <button
                type="button"
                className="editorial-pill"
                data-testid="statement-compare-btn"
                onClick={compareResult ? onClearCompare : onOpenComparePicker}
              >
                {compareResult ? `清除 PK (${compareResult.province.province})` : '+ 对比另一省'}
              </button>

              <button
                type="button"
                className="editorial-link-btn"
                data-testid="open-selected-detail-btn"
                onClick={(event) => onOpenProvinceDetail(selected.province.code, event.currentTarget)}
              >
                查看{selected.province.province}官方文件
              </button>

              <a className="editorial-link-btn" href="#ranking">
                看 31 省完整排榜 ↓
              </a>
            </div>
          </div>

          <div className="editorial-spread-card-col scroll-reveal-item scroll-reveal-delay">
            <LiveShareCardPreview
              provinces={provinces}
              selectedRegions={selectedRegions}
              selected={selected}
              topProvince={topProvince}
              bottomProvince={bottomProvince}
              monthlyKwh={monthlyKwh}
              mode={mode}
              shareUrl={shareUrl}
              onOpenShareCard={onOpenShareCard}
            />
            <p className="live-card-caption">
              点击卡片或左侧按钮，导出高清 1080×1440 PNG 海报（{getModeLabel(mode)}）
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
