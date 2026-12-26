export const PICKER_AREAS = [
  ['northwest', '西北'],
  ['north', '华北'],
  ['northeast', '东北'],
  ['southwest', '西南'],
  ['central', '华中'],
  ['east', '华东'],
  ['south', '华南'],
] as const;

const PROVINCE_PINYIN: Readonly<Record<string, readonly [string, string]>> = {
  BJ: ['beijing', 'bj'],
  TJ: ['tianjin', 'tj'],
  HE: ['hebei', 'hb'],
  SX: ['shanxi', 'sx'],
  NM: ['neimenggu', 'nmg'],
  LN: ['liaoning', 'ln'],
  JL: ['jilin', 'jl'],
  HL: ['heilongjiang', 'hlj'],
  SH: ['shanghai', 'sh'],
  JS: ['jiangsu', 'js'],
  ZJ: ['zhejiang', 'zj'],
  AH: ['anhui', 'ah'],
  FJ: ['fujian', 'fj'],
  JX: ['jiangxi', 'jx'],
  SD: ['shandong', 'sd'],
  HA: ['henan', 'hn'],
  HB: ['hubei', 'hb'],
  HN: ['hunan', 'hn'],
  GD: ['guangdong', 'gd'],
  GX: ['guangxi', 'gx'],
  HI: ['hainan', 'hn'],
  CQ: ['chongqing', 'cq'],
  SC: ['sichuan', 'sc'],
  GZ: ['guizhou', 'gz'],
  YN: ['yunnan', 'yn'],
  XZ: ['xizang', 'xz'],
  SN: ['shaanxi', 'sx'],
  GS: ['gansu', 'gs'],
  QH: ['qinghai', 'qh'],
  NX: ['ningxia', 'nx'],
  XJ: ['xinjiang', 'xj'],
};

export function normalizePickerQuery(query: string): string {
  return query.normalize('NFKD').toLowerCase()
    .replace(/[\s'’·-]/gu, '')
    .replace(/^sha\u030cn/u, 'shaan')
    .replace(/\p{Mark}/gu, '');
}

export function matchesPickerQuery(code: string, name: string, query: string): boolean {
  return name.includes(query) || Boolean(PROVINCE_PINYIN[code]?.some(value => value.startsWith(query)));
}
