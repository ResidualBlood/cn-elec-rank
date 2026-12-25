import { useMemo, useRef, useState } from 'react';
import {
  formatKwh,
  formatPrice,
  formatYuan,
  getModeLabel,
  getRegionCompactLabel,
  getTierColor,
} from '../lib/format';
import type { CalculationMode, RankedProvinceResult } from '../lib/tariff-calc';

type FilterType = 'all' | 'annual' | 'seasonal_monthly' | 'multi_region' | 'flat';

interface RankingBoardProps {
  ranked: readonly RankedProvinceResult[];
  selectedProvinceCode: string;
  monthlyKwh: number;
  mode: CalculationMode;
  onOpenProvinceDetail: (code: string) => void;
}

const FILTERS: Array<{ id: FilterType; label: string }> = [
  { id: 'all', label: '全部 31 省' },
  { id: 'annual', label: '按年累计' },
  { id: 'seasonal_monthly', label: '分季按月' },
  { id: 'multi_region', label: '多价区' },
  { id: 'flat', label: '无阶梯一口价' },
];

function matchesFilter(item: RankedProvinceResult, filter: FilterType): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'annual':
      return item.province.billingCycle === 'annual';
    case 'seasonal_monthly':
      return item.province.billingCycle === 'seasonal_monthly';
    case 'multi_region':
      return item.province.regions.length > 1;
    case 'flat':
      return item.province.billingCycle === 'flat';
  }
}

export function RankingBoard({
  ranked,
  selectedProvinceCode,
  monthlyKwh,
  mode,
  onOpenProvinceDetail,
}: RankingBoardProps) {
  const [filter, setFilter] = useState<FilterType>('all');
  const rowRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const visibleRows = useMemo(
    () => ranked.filter((item) => matchesFilter(item, filter)),
    [ranked, filter],
  );

  const maxBill = ranked.length > 0 ? Math.max(ranked[0].monthlyBill, 1) : 1;

  const handleLocateMine = (): void => {
    const isVisible = visibleRows.some((item) => item.province.code === selectedProvinceCode);
    if (!isVisible) {
      setFilter('all');
      window.setTimeout(() => {
        rowRefs.current[selectedProvinceCode]?.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        });
      }, 40);
      return;
    }
    rowRefs.current[selectedProvinceCode]?.scrollIntoView({
      behavior: 'smooth',
      block: 'center',
    });
  };

  return (
    <section className="card ranking-card" aria-label="31 省实时电费排名榜">
      <div className="ranking-header">
        <div>
          <h2 className="section-title">31 省实时电费排名榜</h2>
          <p className="section-sub tnum">
            {getModeLabel(mode)} · 月用电 {formatKwh(monthlyKwh)} 度 · 从贵到省排序 · 点击任意省份查看官方来源与细则
          </p>
        </div>
        <button type="button" className="locate-btn" onClick={handleLocateMine}>
          定位到我的省份
        </button>
      </div>

      <div className="filter-bar" role="group" aria-label="按计费机制筛选">
        {FILTERS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            className={`filter-pill${filter === opt.id ? ' filter-pill-active' : ''}`}
            onClick={() => setFilter(opt.id)}
          >
            {opt.label}
          </button>
        ))}
        <span className="filter-count tnum">显示 {visibleRows.length} / 31 省</span>
      </div>

      <div className="ranking-legend" aria-hidden="true">
        <span className="legend-item">
          <i className="legend-swatch" style={{ backgroundColor: '#1F7A72' }} />
          一档 / 倒阶梯 / 一口价
        </span>
        <span className="legend-item">
          <i className="legend-swatch" style={{ backgroundColor: '#D4931E' }} />
          二档
        </span>
        <span className="legend-item">
          <i className="legend-swatch" style={{ backgroundColor: '#E05A2B' }} />
          三档高价
        </span>
      </div>

      <div className="ranking-list" data-testid="ranking-list">
        {visibleRows.map((item) => {
          const isSelected = item.province.code === selectedProvinceCode;
          const totalWidthPct =
            item.monthlyBill > 0 ? Math.max(2, (item.monthlyBill / maxBill) * 100) : 0;
          const activeSegs = item.breakdown.filter((seg) => seg.kwh > 1e-6);
          const showRegionBadge =
            item.province.regions.length > 1 && (!item.region.isDefault || isSelected);

          return (
            <button
              key={item.province.code}
              ref={(node) => {
                rowRefs.current[item.province.code] = node;
              }}
              type="button"
              data-testid={`rank-row-${item.province.code}`}
              data-province-code={item.province.code}
              data-rank={item.rank}
              className={`rank-row${isSelected ? ' rank-row-selected' : ''}`}
              onClick={() => onOpenProvinceDetail(item.province.code)}
            >
              <div className="rank-col-num tnum">
                <span
                  className={`rank-badge${
                    item.rank <= 3
                      ? ' rank-badge-high'
                      : item.rank >= 29
                        ? ' rank-badge-low'
                        : ''
                  }`}
                >
                  #{item.rank}
                </span>
              </div>

              <div className="rank-col-main">
                <div className="rank-name-line">
                  <span className="rank-province-name">{item.province.province}</span>
                  {isSelected && <span className="me-pill">你</span>}
                  {showRegionBadge && (
                    <span className="subregion-pill">{getRegionCompactLabel(item.region)}</span>
                  )}
                  <div className="rank-tags">
                    {item.province.tags.map((tag) => (
                      <span
                        key={tag}
                        className={`mech-tag${
                          tag === '丰水期倒阶梯' || tag === '无阶梯一口价'
                            ? ' mech-tag-teal'
                            : tag === '四段制'
                              ? ' mech-tag-amber'
                              : ''
                        }`}
                      >
                        {tag}
                      </span>
                    ))}
                    {item.isAnnualProrated && (
                      <span className="mech-tag mech-tag-muted">按年累计，折算月均</span>
                    )}
                  </div>
                </div>

                <div className="rank-bar-outer">
                  <div
                    className="rank-bar-fill"
                    style={{ width: `${totalWidthPct}%` }}
                  >
                    {monthlyKwh > 0 &&
                      activeSegs.map((seg) => (
                        <span
                          key={seg.key}
                          className="rank-bar-seg"
                          style={{
                            width: `${(seg.kwh / monthlyKwh) * 100}%`,
                            backgroundColor: getTierColor(
                              seg.tierIndex,
                              seg.isReverseTier,
                              seg.isFlat,
                              seg.totalTiers,
                            ),
                          }}
                        />
                      ))}
                  </div>
                </div>
              </div>

              <div className="rank-col-price tnum">
                <span className="rank-bill" data-testid={`rank-bill-${item.province.code}`}>
                  ¥{formatYuan(item.monthlyBill)}
                </span>
                <span className="rank-avg">{formatPrice(item.avgPrice)} 元/度</span>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
