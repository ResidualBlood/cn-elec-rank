import type { CalculationMode } from './tariff-calc';
import type { UrlAppState } from './url-state';

export type StoryChapterId = 'story-reversal' | 'story-reverse-tier' | 'story-subregions';
export type FlowStoryFocus = 'XZ' | 'XJ';
export type ReversalStoryFocus = 'SH' | 'QH';

export interface StorySelection<Key extends string = string> {
  key: Key;
  placement: 'text' | 'chart';
}

export type StoryOrigin =
  | { chapter: 'story-reversal'; selection: StorySelection<ReversalStoryFocus> }
  | { chapter: 'story-reverse-tier'; selection: StorySelection<FlowStoryFocus> }
  | { chapter: 'story-subregions'; selection: StorySelection };

export type StoryEntrySelection = StoryOrigin | { chapter: StoryChapterId; selection: null };

export interface StoryEntrySelections {
  'story-reversal'?: StorySelection<ReversalStoryFocus> | null;
  'story-reverse-tier'?: StorySelection<FlowStoryFocus> | null;
  'story-subregions'?: StorySelection | null;
}

export function withStoryEntrySelection(
  selections: StoryEntrySelections | undefined,
  entry: StoryEntrySelection,
): StoryEntrySelections {
  return { ...selections, [entry.chapter]: entry.selection };
}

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
