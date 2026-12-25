import { clampKwh } from './format';
import type { CalculationMode, ProvinceTariff } from './tariff-calc';

export interface UrlAppState {
  provinceCode: string;
  selectedRegions: Record<string, string>;
  monthlyKwh: number;
  mode: CalculationMode;
  compareCode: string | null;
}

export const DEFAULT_CANONICAL_URL = 'https://residualblood.github.io/cn-elec-rank/';
const DEFAULT_PROVINCE = 'JS';
const DEFAULT_KWH = 300;
const DEFAULT_MODE: CalculationMode = 'annual_avg';
const VALID_MODES = new Set<CalculationMode>(['annual_avg', 'summer_jul', 'winter_jan']);

export function parseUrlState(
  search: string,
  provinces: readonly ProvinceTariff[],
): UrlAppState {
  const byCode = new Map(provinces.map((p) => [p.code, p]));
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);

  const rawProvince = params.get('p')?.trim().toUpperCase() ?? '';
  const provinceCode = byCode.has(rawProvince) ? rawProvince : DEFAULT_PROVINCE;

  const rawKwh = params.get('k');
  let monthlyKwh = DEFAULT_KWH;
  if (rawKwh !== null && rawKwh.trim() !== '') {
    const parsed = Number(rawKwh);
    if (Number.isFinite(parsed) && parsed >= 0) {
      monthlyKwh = clampKwh(parsed);
    }
  }

  const rawMode = params.get('m')?.trim() as CalculationMode | undefined;
  const mode: CalculationMode =
    rawMode && VALID_MODES.has(rawMode) ? rawMode : DEFAULT_MODE;

  const selectedRegions: Record<string, string> = {};
  const rawRegions = params.get('r')?.trim() ?? '';
  if (rawRegions) {
    for (const token of rawRegions.split(',')) {
      const [rawCode, rawRegId] = token.split(':');
      const code = rawCode?.trim().toUpperCase();
      const regId = rawRegId?.trim();
      if (!code || !regId) {
        continue;
      }
      const prov = byCode.get(code);
      if (!prov) {
        continue;
      }
      const matched = prov.regions.find((reg) => reg.id === regId);
      if (matched && !matched.isDefault) {
        selectedRegions[code] = matched.id;
      }
    }
  }

  const rawCompare = params.get('c')?.trim().toUpperCase() ?? '';
  const compareCode =
    rawCompare && byCode.has(rawCompare) && rawCompare !== provinceCode
      ? rawCompare
      : null;

  return {
    provinceCode,
    selectedRegions,
    monthlyKwh,
    mode,
    compareCode,
  };
}

export function serializeUrlState(
  state: UrlAppState,
  provinces: readonly ProvinceTariff[],
): string {
  const byCode = new Map(provinces.map((p) => [p.code, p]));
  const params = new URLSearchParams();

  const validProvince = byCode.has(state.provinceCode)
    ? state.provinceCode
    : DEFAULT_PROVINCE;
  const validKwh = clampKwh(state.monthlyKwh);
  const validMode = VALID_MODES.has(state.mode) ? state.mode : DEFAULT_MODE;

  const regionEntries: string[] = [];
  for (const code of Object.keys(state.selectedRegions).sort()) {
    const prov = byCode.get(code);
    const regId = state.selectedRegions[code];
    if (!prov || !regId) {
      continue;
    }
    const matched = prov.regions.find((r) => r.id === regId);
    if (matched && !matched.isDefault) {
      regionEntries.push(`${code}:${matched.id}`);
    }
  }

  const validCompare =
    state.compareCode &&
    byCode.has(state.compareCode) &&
    state.compareCode !== validProvince
      ? state.compareCode
      : null;

  const isDefault =
    validProvince === DEFAULT_PROVINCE &&
    validKwh === DEFAULT_KWH &&
    validMode === DEFAULT_MODE &&
    regionEntries.length === 0 &&
    validCompare === null;

  if (isDefault) {
    return '';
  }

  params.set('p', validProvince);
  if (regionEntries.length > 0) {
    params.set('r', regionEntries.join(','));
  }
  params.set('k', String(validKwh));
  if (validMode !== DEFAULT_MODE) {
    params.set('m', validMode);
  }
  if (validCompare) {
    params.set('c', validCompare);
  }

  return `?${params.toString()}`;
}

export function buildShareUrl(
  state: UrlAppState,
  provinces: readonly ProvinceTariff[],
  baseUrl?: string,
): string {
  const resolvedBase =
    baseUrl ??
    (typeof window !== 'undefined' && window.location.origin.startsWith('http')
      ? `${window.location.origin}${window.location.pathname}`
      : DEFAULT_CANONICAL_URL);
  const query = serializeUrlState(state, provinces);
  return `${resolvedBase}${query}`;
}
