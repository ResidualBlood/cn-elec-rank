import { useEffect, useRef, useState } from 'react';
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
import { useScrollReveal } from '../lib/useScrollReveal';
import { LiveShareCardPreview } from './LiveShareCardPreview';

interface EditorialStatementProps {
  provinces: readonly ProvinceTariff[];
  selectedRegions: Readonly<Record<string, string>>;
  selected: RankedProvinceResult;
  topProvince: RankedProvinceResult;
  bottomProvince: RankedProvinceResult;
  monthlyKwh: number;
  mode: CalculationMode;
  insights: readonly DynamicInsight[];
  onChangeKwh: (kwh: number) => void;
  onChangeMode: (mode: CalculationMode) => void;
  onOpenProvincePicker: () => void;
  onOpenShareCard: () => void;
  onOpenProvinceDetail: (code: string) => void;
  onApplyInsightAction: (action: InsightAction) => void;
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
  topProvince,
  bottomProvince,
  monthlyKwh,
  mode,
  insights,
  onChangeKwh,
  onChangeMode,
  onOpenProvincePicker,
  onOpenShareCard,
  onOpenProvinceDetail,
  onApplyInsightAction,
}: EditorialStatementProps) {
  const [kwhDraft, setKwhDraft] = useState<string>(String(monthlyKwh));
  const spreadRef = useRef<HTMLDivElement | null>(null);
  const spreadRevealed = useScrollReveal(spreadRef);

  useEffect(() => {
    setKwhDraft((prev) => {
      if (prev === '' && monthlyKwh === 0) {
        return '';
      }
      if (prev !== '' && Number.isFinite(Number(prev)) && clampKwh(Number(prev)) === monthlyKwh) {
        return prev;
      }
      return String(monthlyKwh);
    });
  }, [monthlyKwh]);

  const handleNumericInput = (raw: string): void => {
    const parsed = parseKwhInput(raw);
    setKwhDraft(parsed.draft);
    onChangeKwh(parsed.kwh);
  };

  const handleNumericBlur = (): void => {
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
    <section className="editorial-spread-section" id="statement" aria-label="你的电费账单与分享卡片">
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
                    onChange={(event) => handleNumericInput(event.target.value)}
                    onBlur={handleNumericBlur}
                    className="inline-kwh-input tnum"
                    aria-label="直接输入月用电量（0 至 2000 度）"
                  />
                </label>
                <span>度电</span>
              </span>
            </div>

            {(hasMultiRegion || selected.isAnnualProrated || selected.isReverseTierActive) && (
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
              </div>
            )}

            <div className="giant-result-block">
              <div className="giant-result-line tnum">
                <span className="giant-result-amount" data-testid="hero-monthly-bill">
                  ¥{formatYuan(selected.monthlyBill)}
                </span>
                <span className="giant-result-rank" data-testid="hero-rank">
                  {isAllTied ? '/ 月 · 31 省并列' : `/ 月 · 排第 ${selected.rank} 贵`}
                </span>
              </div>
            </div>

            <div className="editorial-sentences">
              <p>
                折合每度 <span className="editorial-num tnum">{formatPrice(selected.avgPrice)}</span>{' '}
                元，当前边际电价{' '}
                <span className="editorial-num tnum">{formatPrice(selected.marginalPrice)}</span>{' '}
                元/度，一年约{' '}
                <span className="editorial-num tnum">¥{formatYuan(selected.annualBill)}</span>。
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
                className="editorial-link-btn"
                data-testid="open-selected-detail-btn"
                onClick={() => onOpenProvinceDetail(selected.province.code)}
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
