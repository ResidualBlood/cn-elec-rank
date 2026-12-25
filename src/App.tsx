import { useMemo, useState } from 'react';
import { ControlPanel } from './components/ControlPanel';
import { MethodologySection } from './components/MethodologySection';
import { ProvinceDrawer } from './components/ProvinceDrawer';
import { RankingBoard } from './components/RankingBoard';
import { ResultSummary } from './components/ResultSummary';
import { ShareCardModal } from './components/ShareCardModal';
import { TARIFF_DATASET } from './lib/data';
import { formatKwh, getModeLabel } from './lib/format';
import {
  computeDynamicInsights,
  rankProvinces,
  resolveRegion,
  type CalculationMode,
  type InsightAction,
} from './lib/tariff-calc';

export function App() {
  const provinces = TARIFF_DATASET.provinces;
  const [selectedProvinceCode, setSelectedProvinceCode] = useState<string>('SH');
  const [selectedRegions, setSelectedRegions] = useState<Record<string, string>>({});
  const [monthlyKwh, setMonthlyKwh] = useState<number>(300);
  const [mode, setMode] = useState<CalculationMode>('annual_avg');
  const [drawerProvinceCode, setDrawerProvinceCode] = useState<string | null>(null);
  const [shareModalOpen, setShareModalOpen] = useState<boolean>(false);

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
      setMonthlyKwh(action.kwh);
    }
    if (action.mode) {
      setMode(action.mode);
    }
  };

  const topProvince = ranked[0];
  const bottomProvince = ranked[ranked.length - 1];

  return (
    <div className="page-shell">
      <div className="top-accent-bar" aria-hidden="true">
        <span className="accent-orange" />
        <span className="accent-teal" />
      </div>

      <header className="masthead">
        <div className="masthead-inner">
          <div className="masthead-left">
            <div className="masthead-badge-row">
              <span className="issue-badge">2026-12 官方文件核验</span>
              <span className="issue-meta">31 省（自治区、直辖市）实时阶梯电价引擎</span>
            </div>
            <h1 className="masthead-title">中国 31 省居民电费实时排名</h1>
            <p className="masthead-subtitle">
              2026-12 官方文件核验 · 不满 1kV 一户一表基础阶梯价（非峰谷）
            </p>
          </div>

          <div className="masthead-meter tnum" aria-hidden="true">
            <div className="meter-cell">
              <span className="meter-k">当前电量</span>
              <strong className="meter-v">{formatKwh(monthlyKwh)} kWh</strong>
            </div>
            <div className="meter-divider" />
            <div className="meter-cell">
              <span className="meter-k">当前口径</span>
              <strong className="meter-v">{getModeLabel(mode)}</strong>
            </div>
          </div>
        </div>
      </header>

      <main className="main-container">
        <ControlPanel
          provinces={provinces}
          selectedProvince={selectedProvince}
          selectedRegionId={selectedRegionId}
          monthlyKwh={monthlyKwh}
          mode={mode}
          onSelectProvince={setSelectedProvinceCode}
          onSelectRegion={handleSelectRegion}
          onChangeKwh={setMonthlyKwh}
          onChangeMode={setMode}
        />

        <ResultSummary
          selected={selectedResult}
          topProvince={topProvince}
          bottomProvince={bottomProvince}
          monthlyKwh={monthlyKwh}
          mode={mode}
          insights={insights}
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
          onOpenProvinceDetail={setDrawerProvinceCode}
        />
      </main>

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
