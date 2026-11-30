import { AppSettings, Formatur, OrtomType } from '../types';

export const ORTOM_ORDER: OrtomType[] = ['IPM', 'HW', 'TS'];

export interface OrtomMeta {
  code: OrtomType;
  name: string;
  shortName: string;
  description: string;
  defaultChoices: number;
  badgeClass: string;
  activeTabClass: string;
  barGradientClass: string;
  electedBarGradientClass: string;
  headerAccentClass: string;
}

export const ORTOM_META: Record<OrtomType, OrtomMeta> = {
  IPM: {
    code: 'IPM',
    name: 'Ikatan Pelajar Muhammadiyah',
    shortName: 'IPM',
    description: 'Calon Formatur Pimpinan Ikatan Pelajar Muhammadiyah',
    defaultChoices: 7,
    badgeClass: 'bg-amber-100 text-amber-900 border-amber-300',
    activeTabClass: 'bg-amber-500 text-slate-950 border-amber-600 shadow-xs',
    barGradientClass: 'from-amber-400 to-amber-300',
    electedBarGradientClass: 'from-amber-500 via-amber-400 to-yellow-400',
    headerAccentClass: 'from-amber-500 via-amber-600 to-yellow-500',
  },
  HW: {
    code: 'HW',
    name: 'Hizbul Wathan',
    shortName: 'HW',
    description: 'Calon Formatur Gerakan Kepanduan Hizbul Wathan',
    defaultChoices: 5,
    badgeClass: 'bg-emerald-100 text-emerald-900 border-emerald-300',
    activeTabClass: 'bg-emerald-600 text-white border-emerald-700 shadow-xs',
    barGradientClass: 'from-emerald-400 to-emerald-300',
    electedBarGradientClass: 'from-emerald-600 via-emerald-500 to-teal-400',
    headerAccentClass: 'from-emerald-600 via-emerald-700 to-teal-600',
  },
  TS: {
    code: 'TS',
    name: 'Tapak Suci',
    shortName: 'TS',
    description: 'Calon Formatur Perguruan Seni Beladiri Tapak Suci Putera Muhammadiyah',
    defaultChoices: 5,
    badgeClass: 'bg-rose-100 text-rose-900 border-rose-300',
    activeTabClass: 'bg-rose-600 text-white border-rose-700 shadow-xs',
    barGradientClass: 'from-rose-400 to-rose-300',
    electedBarGradientClass: 'from-rose-600 via-rose-500 to-orange-400',
    headerAccentClass: 'from-rose-600 via-red-600 to-amber-600',
  },
};

export function normalizeOrtom(value?: string | null): OrtomType {
  const upper = (value || '').trim().toUpperCase();
  if (upper === 'HW' || upper === 'HIZBUL WATHAN') return 'HW';
  if (upper === 'TS' || upper === 'TAPAK SUCI') return 'TS';
  return 'IPM';
}

export function getFormaturOrtom(formatur: Pick<Formatur, 'ortom'>): OrtomType {
  return normalizeOrtom(formatur.ortom);
}

export function getOrtomChoiceLimit(settings: AppSettings, ortom: OrtomType): number {
  if (ortom === 'IPM') {
    return Math.max(1, Number(settings.max_formatur_choices_ipm ?? settings.max_formatur_choices ?? 7));
  }
  if (ortom === 'HW') {
    return Math.max(1, Number(settings.max_formatur_choices_hw ?? 5));
  }
  return Math.max(1, Number(settings.max_formatur_choices_ts ?? 5));
}

export function getEffectiveRequiredChoicesForOrtom(
  formaturs: Formatur[],
  settings: AppSettings,
  ortom: OrtomType
): number {
  const candidates = formaturs.filter((f) => getFormaturOrtom(f) === ortom);
  if (candidates.length === 0) return 0;
  const configured = getOrtomChoiceLimit(settings, ortom);
  return Math.min(configured, candidates.length);
}

export function getActiveOrtoms(formaturs: Formatur[]): OrtomType[] {
  const active = ORTOM_ORDER.filter((ortom) =>
    formaturs.some((f) => getFormaturOrtom(f) === ortom)
  );
  return active.length > 0 ? active : ['IPM'];
}

export function getTotalRequiredChoicesAllOrtoms(
  formaturs: Formatur[],
  settings: AppSettings
): number {
  return getActiveOrtoms(formaturs).reduce(
    (sum, ortom) => sum + getEffectiveRequiredChoicesForOrtom(formaturs, settings, ortom),
    0
  );
}

const ORTOM_NUMBER_OFFSETS: Record<OrtomType, number> = {
  HW: 100000,
  TS: 200000,
  IPM: 300000,
};

export function decodeDbFormatur(
  rawNumber: number,
  rawOrtom?: string | null
): { number: number; ortom: OrtomType } {
  const num = Number(rawNumber) || 1;
  if (num >= 100000) {
    const mod = num % 1000000;
    if (mod >= 100000 && mod < 200000) {
      return {
        number: mod - 100000,
        ortom: 'HW',
      };
    }
    if (mod >= 200000 && mod < 300000) {
      return {
        number: mod - 200000,
        ortom: 'TS',
      };
    }
    if (mod >= 300000 && mod < 400000) {
      return {
        number: mod - 300000,
        ortom: 'IPM',
      };
    }
  }
  return {
    number: num,
    ortom: normalizeOrtom(rawOrtom),
  };
}

export function encodeFallbackDbNumber(
  ortom: OrtomType,
  displayNumber: number,
  usedRawNumbers: Set<number>
): number {
  const safeNum = Math.max(1, Math.floor(displayNumber));
  let candidate = ORTOM_NUMBER_OFFSETS[ortom] + safeNum;
  while (usedRawNumbers.has(candidate)) {
    candidate += 1000000;
  }
  return candidate;
}

export function encodeDbNumberWithoutOrtomColumn(
  ortom: OrtomType,
  displayNumber: number,
  usedRawNumbers: Set<number>
): number {
  const safeNum = Math.max(1, Math.floor(displayNumber));
  if (ortom === 'IPM' && !usedRawNumbers.has(safeNum)) {
    return safeNum;
  }
  return encodeFallbackDbNumber(ortom, safeNum, usedRawNumbers);
}

export function sortFormatursByOrtomAndNumber(list: Formatur[]): Formatur[] {
  return [...list].sort((a, b) => {
    const orderA = ORTOM_ORDER.indexOf(getFormaturOrtom(a));
    const orderB = ORTOM_ORDER.indexOf(getFormaturOrtom(b));
    if (orderA !== orderB) return orderA - orderB;
    return Number(a.number) - Number(b.number);
  });
}

export function encodePackedOrtomChoices(ipm: number, hw: number, ts: number): number {
  const safeIpm = Math.min(99, Math.max(1, Math.floor(Number(ipm) || 7)));
  const safeHw = Math.min(99, Math.max(1, Math.floor(Number(hw) || 5)));
  const safeTs = Math.min(99, Math.max(1, Math.floor(Number(ts) || 5)));
  return 1000000 + safeIpm * 10000 + safeHw * 100 + safeTs;
}

export function decodePackedOrtomChoices(rawValue?: number | null): {
  isPacked: boolean;
  ipm: number;
  hw?: number;
  ts?: number;
} {
  const num = Number(rawValue);
  if (Number.isFinite(num) && num >= 1000000 && num < 2000000) {
    const rem = num - 1000000;
    const ipm = Math.min(99, Math.max(1, Math.floor(rem / 10000)));
    const hw = Math.min(99, Math.max(1, Math.floor((rem % 10000) / 100)));
    const ts = Math.min(99, Math.max(1, rem % 100));
    return { isPacked: true, ipm, hw, ts };
  }
  return {
    isPacked: false,
    ipm: Number.isFinite(num) && num >= 1 ? Math.floor(num) : 7,
  };
}
