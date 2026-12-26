import type { CalculationMode } from './tariff-calc';
import type { UrlAppState } from './url-state';

export type StoryChapterId = 'story-reversal' | 'story-reverse-tier' | 'story-subregions';

export interface StoryJumpTarget {
  provinceCode: string;
  regionId?: string;
  kwh: number;
  mode: CalculationMode;
}

export function storyScenarioState(target: StoryJumpTarget): UrlAppState {
  const { provinceCode, regionId, kwh, mode } = target;
  return {
    provinceCode,
    selectedRegions: regionId ? { [provinceCode]: regionId } : {},
    monthlyKwh: kwh,
    mode,
    compareCode: null,
  };
}
