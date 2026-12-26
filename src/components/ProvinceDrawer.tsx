import { useRef } from 'react';
import {
  formatKwh,
  formatMonthsList,
  formatPrice,
  formatYuan,
  getModeLabel,
  getRegionCompactLabel,
} from '../lib/format';
import type { CalculationMode, RankedProvinceResult } from '../lib/tariff-calc';
import { keepDialogTab, useModalDialog } from '../lib/useModalDialog';

interface ProvinceDrawerProps {
  item: RankedProvinceResult;
  nationalYearbook2023: number;
  monthlyKwh: number;
  mode: CalculationMode;
  isSelectedProvince: boolean;
  onClose: () => void;
  onSelectAsMine: (code: string) => void;
  onSelectRegion: (provinceCode: string, regionId: string) => void;
}

const YEARS = ['2019', '2020', '2021', '2022', '2023'] as const;

export function ProvinceDrawer({
  item,
  nationalYearbook2023,
  monthlyKwh,
  mode,
  isSelectedProvince,
  onClose,
  onSelectAsMine,
  onSelectRegion,
}: ProvinceDrawerProps) {
  const dialogRef = useModalDialog();
  const closeRef = useRef<HTMLButtonElement>(null);
  const backdropStarted = useRef(false);
  const { province, region } = item;
  const maxYearbook = Math.max(
    nationalYearbook2023,
    ...YEARS.map((yr) => province.yearbookSeries[yr] ?? 0),
    1,
  );

  return (
    <dialog
      ref={dialogRef}
      className="drawer-dialog"
      data-lock-page
      aria-label={`${province.province}居民电价详情与官方来源`}
      data-testid="province-drawer"
      onKeyDown={keepDialogTab}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onPointerDown={(event) => { backdropStarted.current = event.target === event.currentTarget; }}
      onClick={(event) => {
        if (backdropStarted.current && event.target === event.currentTarget) onClose();
      }}
    >
      <div className="drawer-panel">
        <div className="drawer-header">
          <div>
            <div className="drawer-kicker">
              {province.area} · {province.voltageLevel}
            </div>
            <h2 className="drawer-title">
              {province.province}
              {province.regions.length > 1 && (
                <span className="drawer-region-tag">{getRegionCompactLabel(region)}</span>
              )}
            </h2>
          </div>
          <button
            type="button"
            ref={closeRef}
            className="drawer-close-btn"
            aria-label="关闭详情抽屉"
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <div className="drawer-body" role="region" aria-label="电价详情" tabIndex={0}>
          <div className="drawer-snapshot">
            <div className="drawer-snapshot-main tnum">
              <div className="drawer-snapshot-label">
                {getModeLabel(mode)} · {formatKwh(monthlyKwh)} 度
              </div>
              <div className="drawer-snapshot-bill">
                ¥{formatYuan(item.monthlyBill)}
                <span> / 月（第 {item.rank} / 31 省）</span>
              </div>
            </div>
            {!isSelectedProvince && (
              <button
                type="button"
                className="drawer-pin-btn"
                onClick={() => {
                  closeRef.current?.focus({ preventScroll: true });
                  onSelectAsMine(province.code);
                }}
              >
                在主图表中高亮此省
              </button>
            )}
          </div>

          {province.regions.length > 1 && (
            <section className="drawer-section">
              <h3 className="drawer-section-title">
                省内价区切换（共 {province.regions.length} 个价区）
              </h3>
              <div className="drawer-regions-list">
                {province.regions.map((reg) => {
                  const active = reg.id === region.id;
                  const basePrice = reg.seasons[0].tiers[0].price;
                  return (
                    <button
                      key={reg.id}
                      type="button"
                      className={`drawer-region-card${active ? ' drawer-region-card-active' : ''}`}
                      onClick={() => onSelectRegion(province.code, reg.id)}
                    >
                      <div className="drawer-region-card-top">
                        <strong>{getRegionCompactLabel(reg)}</strong>
                        <span className="tnum">首档 {formatPrice(basePrice)} 元/度</span>
                      </div>
                      <div className="drawer-region-card-desc">{reg.regionName}</div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          <section className="drawer-section">
            <h3 className="drawer-section-title">阶梯分档与电价明细</h3>
            <div className="drawer-seasons">
              {region.seasons.map((season) => {
                let prevCap = 0;
                const unitLabel = season.period === 'annual' ? '度/年' : '度/月';
                return (
                  <div key={season.seasonName} className="season-card">
                    <div className="season-card-head">
                      <strong>{season.seasonName}</strong>
                      <span className="tnum">{formatMonthsList(season.months)}</span>
                      {season.isReverseTier && (
                        <span className="mech-tag mech-tag-teal">倒阶梯降价</span>
                      )}
                    </div>
                    <table className="tier-table">
                      <thead>
                        <tr>
                          <th>档位</th>
                          <th>电量区间</th>
                          <th className="num-col">单价（元/度）</th>
                        </tr>
                      </thead>
                      <tbody>
                        {season.tiers.map((tier) => {
                          let rangeText: string;
                          if (season.period === 'flat') {
                            rangeText = '不限电量（无阶梯）';
                          } else if (tier.upTo === null) {
                            rangeText = `超过 ${prevCap} ${unitLabel}`;
                          } else {
                            rangeText = `${prevCap} – ${tier.upTo} ${unitLabel}`;
                            prevCap = tier.upTo;
                          }
                          return (
                            <tr key={`${season.seasonName}-${tier.label}`}>
                              <td>{tier.label}</td>
                              <td className="tnum">{rangeText}</td>
                              <td className="num-col tnum">{formatPrice(tier.price)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="drawer-section">
            <h3 className="drawer-section-title">计费周期与专项政策</h3>
            <dl className="policy-list">
              <div className="policy-item">
                <dt>计费周期说明</dt>
                <dd>{province.billingCycleNote}</dd>
              </div>
              <div className="policy-item">
                <dt>峰谷分时电价（未计入主排名）</dt>
                <dd>{province.touPolicy}</dd>
              </div>
              <div className="policy-item">
                <dt>一户多人口政策</dt>
                <dd>{province.multiPersonRule}</dd>
              </div>
              <div className="policy-item">
                <dt>生效与最新核验节点</dt>
                <dd>
                  <div>生效：{province.effectiveDate}</div>
                  <div>最新核验：{province.latestConfirmedDate}</div>
                </dd>
              </div>
            </dl>
          </section>

          <section className="drawer-section">
            <h3 className="drawer-section-title">
              2019–2023 人均生活用电量趋势（年鉴参考）
            </h3>
            <p className="drawer-yearbook-note tnum">
              据《中国电力统计年鉴 2024》表 3-6（千瓦时/人），2023 年全国人均 {nationalYearbook2023} 度；本省人均 {province.yearbookPerCapita2023} 度。仅作人均用电参考，非家庭排名。
            </p>
            <div className="yearbook-bars">
              {YEARS.map((yr) => {
                const val = province.yearbookSeries[yr] ?? 0;
                const pct = Math.max(8, (val / maxYearbook) * 100);
                return (
                  <div key={yr} className="yearbook-bar-row tnum">
                    <span className="yearbook-year">{yr}</span>
                    <div className="yearbook-track">
                      <div
                        className={`yearbook-fill${yr === '2023' ? ' yearbook-fill-latest' : ''}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="yearbook-val">{val.toFixed(2)}</span>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="drawer-section" data-testid="drawer-official-sources">
            <h3 className="drawer-section-title">
              一手官方来源（{province.officialSources.length} 条核验记录）
            </h3>
            <div className="sources-list">
              {province.officialSources.map((src, index) => (
                <article key={`${src.url}-${index}`} className="source-card">
                  <div className="source-card-head">
                    <span className="source-issuer">{src.issuer}</span>
                    {src.docNumber && <span className="source-docnum">{src.docNumber}</span>}
                  </div>
                  <h4 className="source-title">{src.title}</h4>
                  <p className="source-quote">「{src.quote}」</p>
                  <a
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="source-link"
                  >
                    打开官方来源 ↗
                  </a>
                </article>
              ))}
            </div>
          </section>
        </div>
      </div>
    </dialog>
  );
}
