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
  { id: 'multi_region', label: '省内多价区' },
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
    <section className="ranking-section" id="ranking" aria-label="31 省完整排榜">
      <div className="editorial-container">
        <div className="ranking-top-head">
          <div>
            <p className="editorial-kicker">
              31 省完整排榜 · {getModeLabel(mode)} · 点击任意省份查官方来源
            </p>
            <h2 className="ranking-serif-title">
              在 <span className="ranking-kwh-accent tnum">{formatKwh(monthlyKwh)}</span>{' '}
              度/月下，全国电价阶梯一览
            </h2>
          </div>

          <div className="ranking-legend" aria-hidden="true">
            <span className="ranking-legend-item">
              <i className="ranking-dot" style={{ backgroundColor: '#2A8C82' }} />
              一档 / 倒阶梯 / 一口价
            </span>
            <span className="ranking-legend-item">
              <i className="ranking-dot" style={{ backgroundColor: '#D99B26' }} />
              二档
            </span>
            <span className="ranking-legend-item">
              <i className="ranking-dot" style={{ backgroundColor: '#C84B31' }} />
              三档
            </span>
          </div>
        </div>

        <div className="ranking-toolbar">
          <div className="ranking-filter-group" role="group" aria-label="按计费机制筛选">
            {FILTERS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`editorial-pill${filter === opt.id ? ' editorial-pill-active' : ''}`}
                onClick={() => setFilter(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="editorial-pill locate-pill"
            onClick={handleLocateMine}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="8" cy="8" r="3" stroke="currentColor" strokeWidth="1.4" />
              <path
                d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
            </svg>
            <span>定位到我</span>
          </button>
        </div>

        <div className="ranking-gallery-list" data-testid="ranking-list">
          {visibleRows.map((item) => {
            const isSelected = item.province.code === selectedProvinceCode;
            const totalWidthPct =
              item.monthlyBill > 0 ? Math.max(3, (item.monthlyBill / maxBill) * 100) : 0;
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
                className={`gallery-rank-row${isSelected ? ' gallery-rank-row-selected' : ''}`}
                onClick={() => onOpenProvinceDetail(item.province.code)}
              >
                <div className="gallery-col-identity">
                  <span className="gallery-rank-num tnum">
                    {String(item.rank).padStart(2, '0')}
                  </span>
                  <div className="gallery-name-wrap">
                    <div className="gallery-name-line">
                      <span className="gallery-prov-name">{item.province.province}</span>
                      {isSelected && <span className="gallery-me-tag">你</span>}
                      {showRegionBadge && (
                        <span className="gallery-region-tag">
                          {getRegionCompactLabel(item.region)}
                        </span>
                      )}
                    </div>
                    <div className="gallery-mech-line">
                      {item.province.tags.map((tag) => (
                        <span
                          key={tag}
                          className={`gallery-mech-tag${
                            tag === '丰水期倒阶梯' || tag === '无阶梯一口价'
                              ? ' gallery-mech-tag-jade'
                              : ''
                          }`}
                        >
                          {tag}
                        </span>
                      ))}
                      {item.isAnnualProrated && (
                        <span className="gallery-mech-tag">按年累计，折算月均</span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="gallery-col-bar" aria-hidden="true">
                  <div className="gallery-bar-track">
                    <div
                      className="gallery-bar-fill"
                      style={{ width: `${totalWidthPct}%` }}
                    >
                      {monthlyKwh > 0 &&
                        activeSegs.map((seg) => (
                          <span
                            key={seg.key}
                            className="gallery-bar-seg"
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

                <div className="gallery-col-price tnum">
                  <span
                    className="gallery-bill-val"
                    data-testid={`rank-bill-${item.province.code}`}
                  >
                    ¥{formatYuan(item.monthlyBill)}
                  </span>
                  <span className="gallery-avg-val">{formatPrice(item.avgPrice)} 元/度</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
