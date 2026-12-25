import { useEffect, useState } from 'react';
import {
  formatKwh,
  formatPrice,
  getModeLabel,
  getRegionCompactLabel,
} from '../lib/format';
import {
  calcThreePersonReferenceKwh,
  type CalculationMode,
  type ProvinceTariff,
} from '../lib/tariff-calc';

interface ControlPanelProps {
  provinces: readonly ProvinceTariff[];
  selectedProvince: ProvinceTariff;
  selectedRegionId: string;
  monthlyKwh: number;
  mode: CalculationMode;
  onSelectProvince: (code: string) => void;
  onSelectRegion: (provinceCode: string, regionId: string) => void;
  onChangeKwh: (kwh: number) => void;
  onChangeMode: (mode: CalculationMode) => void;
}

const QUICK_PROVINCES = ['SH', 'BJ', 'GD', 'HI', 'HA', 'SC', 'XZ', 'QH', 'XJ'];
const QUICK_KWH = [150, 240, 300, 400, 600];
const MODE_OPTIONS: Array<{ value: CalculationMode; label: string; hint: string }> = [
  { value: 'annual_avg', label: '全年均摊', hint: '默认 · 12 个月均摊' },
  { value: 'summer_jul', label: '7 月夏季', hint: '看丰水期与夏季档' },
  { value: 'winter_jan', label: '1 月冬季', hint: '看冬季/枯水期档' },
];

export function ControlPanel({
  provinces,
  selectedProvince,
  selectedRegionId,
  monthlyKwh,
  mode,
  onSelectProvince,
  onSelectRegion,
  onChangeKwh,
  onChangeMode,
}: ControlPanelProps) {
  const ref3PersonKwh = calcThreePersonReferenceKwh(selectedProvince.yearbookPerCapita2023);
  const sliderValue = Math.min(monthlyKwh, 1000);
  const [kwhDraft, setKwhDraft] = useState<string>(String(monthlyKwh));

  useEffect(() => {
    setKwhDraft((prev) => {
      if (prev === '' && monthlyKwh === 0) {
        return '';
      }
      return String(monthlyKwh);
    });
  }, [monthlyKwh]);

  const handleNumericInput = (raw: string): void => {
    const cleaned = raw.replace(/[^0-9]/g, '');
    if (cleaned === '') {
      setKwhDraft('');
      onChangeKwh(0);
      return;
    }
    const parsed = Number(cleaned);
    if (Number.isFinite(parsed)) {
      const clamped = Math.max(0, Math.min(2000, Math.round(parsed)));
      setKwhDraft(String(clamped));
      onChangeKwh(clamped);
    }
  };

  const handleNumericBlur = (): void => {
    setKwhDraft(String(monthlyKwh));
  };

  return (
    <section className="card control-panel" aria-label="用电参数设置">
      <div className="control-grid">
        <div className="control-block">
          <div className="control-label-row">
            <label htmlFor="province-select" className="control-label">
              1. 选择你的省份
            </label>
            <span className="control-meta">
              {selectedProvince.area} · {selectedProvince.voltageLevel}
            </span>
          </div>

          <div className="province-select-wrap">
            <select
              id="province-select"
              className="province-select"
              value={selectedProvince.code}
              onChange={(event) => onSelectProvince(event.target.value)}
            >
              {provinces.map((prov) => (
                <option key={prov.code} value={prov.code}>
                  {prov.province}
                  {prov.regions.length > 1 ? `（${prov.regions.length} 价区）` : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="quick-chip-row" aria-label="热门与特色省份快捷选择">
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
                  className={`chip-btn${active ? ' chip-btn-active' : ''}`}
                  onClick={() => onSelectProvince(code)}
                >
                  {prov.province}
                </button>
              );
            })}
          </div>

          {selectedProvince.regions.length > 1 ? (
            <div className="region-switcher" data-testid="region-switcher">
              <div className="region-switcher-head">
                <span className="region-switcher-title">
                  省内多价区切换（{selectedProvince.province} {selectedProvince.regions.length} 档）
                </span>
                <span className="region-switcher-sub">切换后按该价区参与 31 省实时排名</span>
              </div>
              <div className="region-pills">
                {selectedProvince.regions.map((region) => {
                  const basePrice = region.seasons[0].tiers[0].price;
                  const active = region.id === selectedRegionId;
                  return (
                    <button
                      key={region.id}
                      type="button"
                      data-region-id={region.id}
                      className={`region-pill${active ? ' region-pill-active' : ''}`}
                      onClick={() => onSelectRegion(selectedProvince.code, region.id)}
                      title={region.regionName}
                    >
                      <span className="region-pill-name">{getRegionCompactLabel(region)}</span>
                      <span className="region-pill-price tnum">{formatPrice(basePrice)} 元</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="province-tariff-preview">
              <div className="province-tariff-preview-head">
                <span>{selectedProvince.province}现行阶梯档位速览</span>
                <span className="province-tariff-tags">{selectedProvince.tags.join(' · ')}</span>
              </div>
              <div className="province-tariff-preview-body">
                {selectedProvince.regions[0].seasons.map((season) => {
                  let prevCap = 0;
                  const unitSuffix = season.period === 'annual' ? '度/年' : '度/月';
                  return (
                    <div key={season.seasonName} className="preview-season-row">
                      <span className="preview-season-name">{season.seasonName}</span>
                      <div className="preview-tier-chips tnum">
                        {season.tiers.map((tier) => {
                          const range =
                            season.period === 'flat'
                              ? '全电量'
                              : tier.upTo === null
                                ? `>${prevCap}${unitSuffix}`
                                : `≤${tier.upTo}${unitSuffix}`;
                          if (tier.upTo !== null) {
                            prevCap = tier.upTo;
                          }
                          return (
                            <span key={`${season.seasonName}-${tier.label}`} className="preview-tier-chip">
                              {tier.label}({range}) <strong>{formatPrice(tier.price)}元</strong>
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="control-block">
          <div className="control-label-row">
            <label htmlFor="kwh-slider" className="control-label">
              2. 拖动月用电量
            </label>
            <div className="kwh-input-group">
              <input
                id="kwh-input"
                type="text"
                inputMode="numeric"
                value={kwhDraft}
                onChange={(event) => handleNumericInput(event.target.value)}
                onBlur={handleNumericBlur}
                className="kwh-number-input tnum"
                aria-label="直接输入月用电量（最高 2000 度）"
              />
              <span className="kwh-unit">度 / 月</span>
            </div>
          </div>

          <div className="slider-wrap">
            <input
              id="kwh-slider"
              type="range"
              min={0}
              max={1000}
              step={5}
              value={sliderValue}
              onChange={(event) => onChangeKwh(Number(event.target.value))}
              className="kwh-slider"
              style={{
                background: `linear-gradient(to right, #E05A2B 0%, #E05A2B ${(sliderValue / 1000) * 100}%, #E3DFD6 ${(sliderValue / 1000) * 100}%, #E3DFD6 100%)`,
              }}
            />
            <div className="slider-ticks tnum" aria-hidden="true">
              <span>0</span>
              <span>200</span>
              <span>400</span>
              <span>600</span>
              <span>800</span>
              <span>1000°</span>
            </div>
            {monthlyKwh > 1000 && (
              <div className="slider-over-note tnum">
                当前直接输入 {formatKwh(monthlyKwh)} 度（滑块主区间 0–1000 度，输入框最高 2000 度）
              </div>
            )}
          </div>

          <div className="quick-kwh-row">
            {QUICK_KWH.map((val) => (
              <button
                key={val}
                type="button"
                data-kwh-preset={val}
                className={`chip-btn tnum${monthlyKwh === val ? ' chip-btn-active' : ''}`}
                onClick={() => onChangeKwh(val)}
              >
                {val}°
              </button>
            ))}
            <button
              type="button"
              className="yearbook-ref-btn tnum"
              onClick={() => onChangeKwh(ref3PersonKwh)}
              title={`《中国电力统计年鉴 2024》表 3-6：2023 年${selectedProvince.province}人均生活用电量 ${selectedProvince.yearbookPerCapita2023} 千瓦时/人，按 ×3 折合月度约 ${ref3PersonKwh} 度（仅作人均参考，非家庭排名）`}
            >
              带入{selectedProvince.province} 2023 人均×3 参考（约 {ref3PersonKwh} 度）
            </button>
          </div>
          <p className="yearbook-caption">
            人均参考值据《中国电力统计年鉴 2024》表 3-6（{selectedProvince.province} 2023 年人均{' '}
            <span className="tnum">{selectedProvince.yearbookPerCapita2023}</span> 度/年），仅作标尺参考，不代表家庭排名。
          </p>

          <div className="mode-block">
            <span className="control-label-sub">3. 计费口径</span>
            <div className="mode-segmented" role="tablist" aria-label="计费口径切换">
              {MODE_OPTIONS.map((opt) => {
                const active = opt.value === mode;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-mode={opt.value}
                    className={`mode-btn${active ? ' mode-btn-active' : ''}`}
                    onClick={() => onChangeMode(opt.value)}
                  >
                    <span className="mode-btn-label">{getModeLabel(opt.value)}</span>
                    <span className="mode-btn-hint">{opt.hint}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
