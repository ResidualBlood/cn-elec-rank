import tariffsRaw from '../../data/tariffs-31.json';
import yearbookRaw from '../../data/yearbook-2024.json';
import type { TariffDataset, YearbookDataset } from './tariff-calc';

export const TARIFF_DATASET = tariffsRaw as TariffDataset;
export const YEARBOOK_DATASET = yearbookRaw as YearbookDataset;
