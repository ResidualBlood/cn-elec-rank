import {
  formatKwh,
  formatPrice,
  formatProvinceWithRegion,
  formatYuan,
  getModeLabel,
  getRegionCompactLabel,
  getTierColor,
} from '../lib/format';
import type {
  CalculationMode,
  DynamicInsight,
  InsightAction,
  RankedProvinceResult,
} from '../lib/tariff-calc';

interface ResultSummaryProps {
  selected: RankedProvinceResult;
  topProvince: RankedProvinceResult;
  bottomProvince: RankedProvinceResult;
  monthlyKwh: number;
  mode: CalculationMode;
  insights: readonly DynamicInsight[];
  onOpenShareCard: () => void;
  onOpenProvinceDetail: (code: string) => void;
  onApplyInsightAction: (action: InsightAction) => void;
}

export function ResultSummary({
  selected,
  topProvince,
  bottomProvince,
  monthlyKwh,
  mode,
  insights,
  onOpenShareCard,
  onOpenProvinceDetail,
  onApplyInsightAction,
}: ResultSummaryProps) {
  const diffFromTop = topProvince.monthlyBill - selected.monthlyBill;
  const diffFromBottom = selected.monthlyBill - bottomProvince.monthlyBill;
  const isAllTied = Math.abs(topProvince.monthlyBill - bottomProvince.monthlyBill) < 1e-9;
  const topLabel = formatProvinceWithRegion(topProvince.province.province, topProvince.region);
  const bottomLabel = formatProvinceWithRegion(
    bottomProvince.province.province,
    bottomProvince.region,
  );
  const activeBreakdown = selected.breakdown.filter((seg) => seg.kwh > 1e-6);
  const displayBreakdown = activeBreakdown.length > 0 ? activeBreakdown : selected.breakdown;
  const hasMultiRegion = selected.province.regions.length > 1;
  const reversePillText =
    mode === 'summer_jul' ? '丰水期倒阶梯 · 用越多单价越低' : '含丰水期倒阶梯';

  return (
    <section className="card result-card" aria-label="你的电费结果">
      <div className="result-top-bar">
        <div className="result-identity">
          <span className="result-kicker">你的电费测算</span>
          <h2 className="result-province-title">
            <span>{selected.province.province}</span>
            {hasMultiRegion && (
              <span className="result-region-pill">{getRegionCompactLabel(selected.region)}</span>
            )}
          </h2>
          <span className="result-mode-pill">
            {getModeLabel(mode)} · {selected.activeSeasonName}
          </span>
          {selected.isAnnualProrated && (
            <span className="result-note-pill">按年累计，折算月均</span>
          )}
          {selected.isReverseTierActive && (
            <span className="result-reverse-pill" data-testid="reverse-tier-pill">
              {reversePillText}
            </span>
          )}
        </div>

        <div className="result-actions-top">
          <button
            type="button"
            className="ghost-btn"
            onClick={() => onOpenProvinceDetail(selected.province.code)}
          >
            查看本省政策与来源
          </button>
          <button
            type="button"
            className="primary-cta-btn"
            data-testid="open-share-card-btn"
            onClick={onOpenShareCard}
          >
            生成分享卡片
          </button>
        </div>
      </div>

      <div className="result-hero-grid">
        <div className="result-main-figure">
          <div className="bill-label">本月预计电费（{formatKwh(monthlyKwh)} 度）</div>
          <div className="bill-amount-row tnum" data-testid="hero-monthly-bill">
            <span className="bill-currency">¥</span>
            <span className="bill-value">{formatYuan(selected.monthlyBill)}</span>
            <span className="bill-unit">元</span>
          </div>
          <div className="bill-diff-row tnum" data-testid="hero-bill-diff">
            {isAllTied ? (
              <span>各省同为 ¥{formatYuan(selected.monthlyBill)}，暂无排名差异</span>
            ) : selected.province.code === topProvince.province.code ? (
              <span>
                当前电量下全国最贵 · 比最省省（{bottomLabel}）每月多{' '}
                <strong>¥{formatYuan(diffFromBottom)}</strong>
              </span>
            ) : selected.province.code === bottomProvince.province.code ? (
              <span>
                当前电量下全国最省 · 比最贵省（{topLabel}）每月省{' '}
                <strong>¥{formatYuan(diffFromTop)}</strong>
              </span>
            ) : (
              <span>
                比最贵省（{topLabel}）省{' '}
                <strong className="diff-teal">¥{formatYuan(diffFromTop)}</strong>
                <span className="dot-sep">·</span>
                比最省省（{bottomLabel}）贵{' '}
                <strong className="diff-orange">¥{formatYuan(diffFromBottom)}</strong>
              </span>
            )}
          </div>
        </div>

        <div className="result-rank-card">
          <div className="rank-card-label">全国排名（从贵到省）</div>
          <div className="rank-card-value tnum" data-testid="hero-rank">
            第 <strong>{selected.rank}</strong>
            <span className="rank-card-total"> / 31 省</span>
          </div>
          <div className="rank-card-sub" data-testid="hero-rank-sub">
            {isAllTied
              ? '各省电费相同，暂无排名差异'
              : selected.rank <= 5
                ? '位居全国高电价梯队'
                : selected.rank >= 27
                  ? '位居全国低电价梯队'
                  : '处于全国中游电价区间'}
          </div>
        </div>

        <div className="result-secondary-metrics">
          <div className="metric-cell">
            <span className="metric-label">折合均价</span>
            <span className="metric-value tnum">{formatPrice(selected.avgPrice)} 元/度</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">当前边际电价</span>
            <span className="metric-value tnum">{formatPrice(selected.marginalPrice)} 元/度</span>
          </div>
          <div className="metric-cell">
            <span className="metric-label">估算全年电费</span>
            <span className="metric-value tnum">¥{formatYuan(selected.annualBill)}</span>
          </div>
        </div>
      </div>

      <div className="breakdown-section">
        <div className="breakdown-header">
          <span className="breakdown-title">分段阶梯电量与电费拆解</span>
          <span className="breakdown-sub tnum">
            共 {formatKwh(monthlyKwh)} 度 = ¥{formatYuan(selected.monthlyBill)}
          </span>
        </div>

        <div className="tier-bar-track" aria-label="分段阶梯比例条">
          {monthlyKwh > 0 ? (
            activeBreakdown.map((seg) => {
              const widthPct = (seg.kwh / monthlyKwh) * 100;
              return (
                <div
                  key={seg.key}
                  className="tier-bar-segment"
                  style={{
                    width: `${widthPct}%`,
                    backgroundColor: getTierColor(
                      seg.tierIndex,
                      seg.isReverseTier,
                      seg.isFlat,
                      seg.totalTiers,
                    ),
                  }}
                  title={`${seg.label}：${formatKwh(seg.kwh)} 度 × ${formatPrice(seg.price)} 元/度 = ¥${formatYuan(seg.cost)}`}
                />
              );
            })
          ) : (
            <div className="tier-bar-empty" />
          )}
        </div>

        <div className="breakdown-list">
          {displayBreakdown.map((seg) => (
            <div key={seg.key} className="breakdown-item">
              <span
                className="tier-dot"
                style={{
                  backgroundColor: getTierColor(
                    seg.tierIndex,
                    seg.isReverseTier,
                    seg.isFlat,
                    seg.totalTiers,
                  ),
                }}
              />
              <span className="breakdown-item-label">{seg.label}</span>
              <span className="breakdown-item-calc tnum">
                {formatKwh(seg.kwh)} 度 × {formatPrice(seg.price)} 元
              </span>
              <span className="breakdown-item-cost tnum">¥{formatYuan(seg.cost)}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="insights-grid" aria-label="动态反常识看点">
        {insights.map((insight) => (
          <div key={insight.id} className="insight-card">
            <div className="insight-head">
              <span className="insight-badge">{insight.badge}</span>
              {insight.action && (
                <button
                  type="button"
                  className="insight-action-btn"
                  onClick={() => onApplyInsightAction(insight.action!)}
                >
                  {insight.action.label} →
                </button>
              )}
            </div>
            <div className="insight-headline">{insight.headline}</div>
            <p className="insight-detail">{insight.detail}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
