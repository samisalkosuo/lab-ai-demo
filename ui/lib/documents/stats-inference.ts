/**
 * Infers statistics (tiles and chart-ready data) from the typed metadata of a
 * list of documents. Pure module: no React, no translations. Labels are field
 * keys and raw values only; the page translates and formats them.
 *
 * Pipeline:  profileFields -> classifyFields -> buildSections / buildTiles /
 * buildCompleteness. The classification is an input of the builders, so a
 * per-KB override layer can later replace it without changing the builders.
 *
 * Data shapes follow `stats.ts`: `{ name, value }` for slices and bars and
 * `{ date, count }` for time series.
 */

import type { Document } from "@/lib/documents/types";

// ─── Thresholds ───────────────────────────────────────────────────────────────

/** A field needs at least this many documents with a value to be charted. */
export const MIN_FILLED_DOCS = 3;
/** A field needs at least this share of documents with a value to be charted. */
export const MIN_FILL_RATE = 0.1;
/** Share of values that must parse as dates for the Date kind. */
export const DATE_SHARE_MIN = 0.8;
/** Share of values that must be numeric for the Number kind. */
export const NUMBER_SHARE_MIN = 0.9;
/** Share of numeric values that must be year-like integers for decade binning. */
export const YEAR_SHARE_MIN = 0.9;
/** Year-like integer range (inclusive). */
export const YEAR_LIKE_MIN = 1800;
export const YEAR_LIKE_MAX = 2100;
/** Plausible range for dates (years, inclusive). Keeps time series bounded. */
export const DATE_MIN_YEAR = 1900;
export const DATE_MAX_YEAR = 2200;
/** Average text length above which a field is free text. */
export const MAX_CATEGORY_AVG_LENGTH = 60;
/** Row count from which the "nearly all values unique" rule applies. */
export const MIN_ROWS_FOR_UNIQUENESS = 10;
/** Distinct/total ratio at or above which a field is an identifier or free text. */
export const UNIQUE_RATIO_FREE_TEXT = 0.8;
/** A category whose most common value covers this share of rows or more adds no insight (for example a single country). */
export const DOMINANT_SHARE_MAX = 0.9;
/** Share of values that must match `Parent (detail)` for the Parent kind. */
export const PARENT_DETAIL_SHARE_MIN = 0.3;
/** Low-cardinality categories have at most this many distinct values. */
export const LOW_CARDINALITY_MAX = 12;
/** High-cardinality categories need on average this many rows per distinct value. */
export const MIN_REPEAT_FACTOR = 2;
/** Share of documents whose value is a list for the List flag. */
export const LIST_SHARE_MIN = 0.5;
/** Delimited lists: max items per value, max item length, max distinct/total of items. */
export const LIST_MAX_ITEMS = 10;
export const LIST_ITEM_MAX_LENGTH = 40;
export const LIST_ITEM_MAX_UNIQUE_RATIO = 0.3;

/** Donut slices including the "Other" slice. */
export const DONUT_MAX_SLICES = 6;
/** Rows in Top N bar charts. */
export const TOP_N = 10;
/** Date series granularity by span in days (inclusive upper bounds). */
export const DAY_MAX_SPAN_DAYS = 60;
export const MONTH_MAX_SPAN_DAYS = 24 * 31;
export const QUARTER_MAX_SPAN_DAYS = 6 * 366;
/** Histogram: integer fields up to this many distinct steps get one bin per value. */
export const HISTOGRAM_MAX_DISCRETE_BINS = 15;
/** Histogram: target number of bins for other numeric fields. */
export const HISTOGRAM_TARGET_BINS = 8;
/** Maximum number of sections returned. */
export const MAX_SECTIONS = 8;
/** Maximum number of tiles per tile type (the page adds Total Documents itself). */
export const MAX_DISTINCT_TILES = 3;
export const MAX_AVERAGE_TILES = 2;
export const MAX_DATE_TILES = 1;

/** Name of the grouped "Other" slice. The page translates it (`isOther: true`). */
export const OTHER_NAME = "other";

// ─── Types ────────────────────────────────────────────────────────────────────

export type FieldKind =
  | "date"
  | "number"
  | "category"
  | "highCardinality"
  | "parentDetail"
  | "freeText" // free text, identifier or constant: only counted in completeness
  | "sparse"; // too few values to chart

type Scalar = string | number;

export type ListKind = "array" | "delimited";

export interface FieldProfile {
  key: string;
  totalDocs: number;
  /** Documents with at least one non-empty value. */
  filledDocs: number;
  /** filledDocs / totalDocs (0 when there are no documents). */
  fillRate: number;
  /** Set when the values are lists; items are then exploded before counting. */
  listKind: ListKind | null;
  /** Number of values after exploding lists. */
  itemCount: number;
  distinct: number;
  avgLength: number;
  /** Shares below are of `itemCount`. */
  dateShare: number;
  numberShare: number;
  /** Share of numeric values that are integers. */
  integerShare: number;
  /** Share of numeric values that are integers in the year-like range. */
  yearShare: number;
  parentDetailShare: number;
  /** Share of `itemCount` taken by the most common value. */
  topShare: number;
}

export type FieldClassification = Record<string, FieldKind>;

/** Optional hints. They change the order or hide chart cards; they never change the field classification. */
export interface InferenceHints {
  /** Field placed first among the sections (existing `chartBreakdownField`). */
  breakdownField?: string;
  /** Preferred date fields, in order (for example `filterFields` of type date). */
  primaryDateFields?: string[];
  /** Fields whose chart cards are not shown. Tiles and completeness are not affected. */
  excludeSectionFields?: string[];
}

export interface Slice {
  name: string;
  value: number;
  /** True for the grouped "Other" slice (`name` is then `OTHER_NAME`). */
  isOther?: boolean;
}

export interface DetailSlice extends Slice {
  /** Parent part of `Parent (detail)`. */
  parent: string;
  /** Detail part of `Parent (detail)`. */
  detail: string;
}

export interface NumberBin {
  /** Raw label, for example "3", "20–29" or "1980" (decade start). */
  name: string;
  value: number;
  /** Lower edge, inclusive. */
  from: number;
  /** Upper edge, exclusive. */
  to: number;
}

export type DateGranularity = "day" | "month" | "quarter" | "year";

interface SectionBase {
  field: string;
  /** Share of documents that have a value, 0..1. */
  fillRate: number;
}

export interface CategorySection extends SectionBase {
  kind: "category";
  isList: boolean;
  /** Number of counted values (documents, or items for list fields). */
  total: number;
  distinct: number;
  /** Donut data: at most DONUT_MAX_SLICES including an "Other" slice. */
  slices: Slice[];
  /** Bar data: all values, sorted descending (at most LOW_CARDINALITY_MAX). */
  bars: Slice[];
}

export interface ParentDetailSection extends SectionBase {
  kind: "parentDetail";
  total: number;
  distinctParents: number;
  /** Donut data grouped by parent, at most DONUT_MAX_SLICES including "Other". */
  slices: Slice[];
  /** Top N full values that have a detail part. `name` is the full original value. */
  details: DetailSlice[];
  /** Count of detail values beyond the Top N. */
  detailsOtherCount: number;
}

export interface HighCardinalitySection extends SectionBase {
  kind: "highCardinality";
  isList: boolean;
  total: number;
  distinct: number;
  /** Top N values, sorted descending. */
  top: Slice[];
  /** Count of values beyond the Top N. */
  otherCount: number;
}

export interface DateSection extends SectionBase {
  kind: "date";
  granularity: DateGranularity;
  /** Earliest and latest day (YYYY-MM-DD). */
  from: string;
  to: string;
  total: number;
  /**
   * Counts per bucket, gaps filled with 0. `date` is YYYY-MM-DD (day),
   * YYYY-MM (month), YYYY-Qn (quarter) or YYYY (year).
   */
  series: Array<{ date: string; count: number }>;
}

export interface NumberSection extends SectionBase {
  kind: "number";
  /** "decade" for year-like integers (bins named by decade start), else "histogram". */
  mode: "histogram" | "decade";
  total: number;
  min: number;
  max: number;
  average: number;
  bins: NumberBin[];
}

export type StatSection =
  | CategorySection
  | ParentDetailSection
  | HighCardinalitySection
  | DateSection
  | NumberSection;

export type StatTile =
  | { type: "distinct"; field: string; value: number }
  | { type: "average"; field: string; value: number; yearLike: boolean }
  | { type: "dateRange"; field: string; from: string; to: string };

export interface CompletenessEntry {
  field: string;
  filled: number;
  total: number;
  /** filled / total, 0..1. */
  fillRate: number;
}

export interface InferredStats {
  documentCount: number;
  fields: FieldProfile[];
  classification: FieldClassification;
  /** Ordered tiles (distinct counts, averages, date range); excludes Total Documents. */
  tiles: StatTile[];
  /** Ranked and capped sections. */
  sections: StatSection[];
  /** One entry per metadata field, sorted by fill rate descending. */
  completeness: CompletenessEntry[];
}

// ─── Value helpers ────────────────────────────────────────────────────────────

const ISO_DATE_RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const NUMERIC_RE = /^[-+]?\d+(\.\d+)?$/;
const PARENT_DETAIL_RE = /^(.+?)\s*\((.+)\)$/;
const DAY_MS = 86_400_000;

/** Non-empty scalar values of a raw metadata value (arrays are flattened). */
function scalarsOf(raw: unknown): Scalar[] {
  if (raw === null || raw === undefined) return [];
  if (Array.isArray(raw)) return raw.flatMap(scalarsOf);
  if (typeof raw === "string") {
    const s = raw.trim().replace(/\s+/g, " ");
    return s ? [s] : [];
  }
  if (typeof raw === "number") return Number.isFinite(raw) ? [raw] : [];
  if (typeof raw === "boolean") return [String(raw)];
  return [];
}

function splitDelimited(s: string): string[] {
  const sep = /[;|]/.test(s) ? /\s*[;|]\s*/ : /\s*,\s*/;
  return s.split(sep).map((p) => p.trim()).filter(Boolean);
}

function isDelimitedList(scalars: Scalar[]): boolean {
  if (scalars.length !== 1 || typeof scalars[0] !== "string") return false;
  const parts = splitDelimited(scalars[0]);
  return (
    parts.length >= 2 &&
    parts.length <= LIST_MAX_ITEMS &&
    parts.every((p) => p.length <= LIST_ITEM_MAX_LENGTH)
  );
}

function explode(scalars: Scalar[], listKind: ListKind | null): Scalar[] {
  if (listKind !== "delimited") return scalars;
  return scalars.flatMap((s): Scalar[] => (typeof s === "string" ? splitDelimited(s) : [s]));
}

/** Parse a value as an ISO date or timestamp. Returns YYYY-MM-DD or null. */
export function parseDay(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const m = ISO_DATE_RE.exec(value.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < DATE_MIN_YEAR || y > DATE_MAX_YEAR) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    return null;
  }
  return `${m[1]}-${m[2]}-${m[3]}`;
}

/** Parse a number or numeric string. Returns null for anything else. */
export function parseNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && NUMERIC_RE.test(value.trim())) return Number(value.trim());
  return null;
}

function parseParentDetail(value: string): { parent: string; detail: string | null } {
  const m = PARENT_DETAIL_RE.exec(value);
  return m ? { parent: m[1].trim(), detail: m[2].trim() } : { parent: value, detail: null };
}

function isYearLike(n: number): boolean {
  return Number.isInteger(n) && n >= YEAR_LIKE_MIN && n <= YEAR_LIKE_MAX;
}

function roundTo(n: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

function readMeta(doc: Document): Record<string, unknown> {
  return (doc.typed_metadata ?? {}) as Record<string, unknown>;
}

// ─── Profiler ─────────────────────────────────────────────────────────────────

/** Compute a profile for every key found in the `typed_metadata` of the documents. */
export function profileFields(docs: Document[]): FieldProfile[] {
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const doc of docs) {
    for (const key of Object.keys(readMeta(doc))) {
      if (!seen.has(key)) {
        seen.add(key);
        keys.push(key);
      }
    }
  }
  return keys.map((key) => profileField(docs, key));
}

function profileField(docs: Document[], key: string): FieldProfile {
  const perDoc: Scalar[][] = [];
  let arrayDocs = 0;
  for (const doc of docs) {
    const raw = readMeta(doc)[key];
    const scalars = scalarsOf(raw);
    if (scalars.length === 0) continue;
    perDoc.push(scalars);
    if (Array.isArray(raw)) arrayDocs++;
  }
  const filledDocs = perDoc.length;

  let listKind: ListKind | null = null;
  if (filledDocs > 0 && arrayDocs / filledDocs >= LIST_SHARE_MIN) {
    listKind = "array";
  } else if (filledDocs > 0) {
    const delimited = perDoc.filter(isDelimitedList);
    if (delimited.length / filledDocs >= LIST_SHARE_MIN) {
      const parts = explode(delimited.flat(), "delimited");
      const uniqueRatio = new Set(parts).size / parts.length;
      if (filledDocs < MIN_ROWS_FOR_UNIQUENESS || uniqueRatio <= LIST_ITEM_MAX_UNIQUE_RATIO) {
        listKind = "delimited";
      }
    }
  }

  const items = perDoc.flatMap((s) => explode(s, listKind));
  const n = items.length;
  const valueCounts = new Map<string, number>();
  for (const v of items) valueCounts.set(String(v), (valueCounts.get(String(v)) ?? 0) + 1);
  const numbers = items.map(parseNumber).filter((v): v is number => v !== null);
  const share = (count: number, of: number) => (of > 0 ? count / of : 0);

  return {
    key,
    totalDocs: docs.length,
    filledDocs,
    fillRate: share(filledDocs, docs.length),
    listKind,
    itemCount: n,
    distinct: new Set(items.map(String)).size,
    avgLength: share(items.reduce<number>((sum, v) => sum + String(v).length, 0), n),
    dateShare: share(items.filter((v) => parseDay(v) !== null).length, n),
    numberShare: share(numbers.length, n),
    integerShare: share(numbers.filter(Number.isInteger).length, numbers.length),
    yearShare: share(numbers.filter(isYearLike).length, numbers.length),
    parentDetailShare: share(
      items.filter((v) => typeof v === "string" && PARENT_DETAIL_RE.test(v)).length,
      n
    ),
    topShare: share(Math.max(0, ...valueCounts.values()), n),
  };
}

/** All values of a field after exploding lists. */
function fieldItems(docs: Document[], profile: FieldProfile): Scalar[] {
  return docs.flatMap((doc) => explode(scalarsOf(readMeta(doc)[profile.key]), profile.listKind));
}

// ─── Classifier ───────────────────────────────────────────────────────────────

export function classifyField(p: FieldProfile): FieldKind {
  if (p.filledDocs < MIN_FILLED_DOCS || p.fillRate < MIN_FILL_RATE) return "sparse";

  const uniqueRatio = p.itemCount > 0 ? p.distinct / p.itemCount : 0;
  const manyRows = p.itemCount >= MIN_ROWS_FOR_UNIQUENESS;

  if (p.listKind === null) {
    if (p.dateShare >= DATE_SHARE_MIN) return p.distinct >= 1 ? "date" : "freeText";
    if (p.numberShare >= NUMBER_SHARE_MIN) {
      if (p.distinct < 2) return "freeText";
      const identifier =
        manyRows &&
        p.integerShare >= NUMBER_SHARE_MIN &&
        p.yearShare < YEAR_SHARE_MIN &&
        uniqueRatio >= UNIQUE_RATIO_FREE_TEXT;
      return identifier ? "freeText" : "number";
    }
  }

  if (p.avgLength > MAX_CATEGORY_AVG_LENGTH) return "freeText";
  if (manyRows && uniqueRatio >= UNIQUE_RATIO_FREE_TEXT) return "freeText";
  if (p.distinct < 2) return "freeText";
  if (p.parentDetailShare >= PARENT_DETAIL_SHARE_MIN) return "parentDetail";
  if (manyRows && p.topShare >= DOMINANT_SHARE_MAX) return "freeText";
  if (p.distinct <= LOW_CARDINALITY_MAX) return "category";
  if (p.itemCount / p.distinct >= MIN_REPEAT_FACTOR) return "highCardinality";
  return "freeText";
}

export function classifyFields(profiles: FieldProfile[]): FieldClassification {
  const result: FieldClassification = {};
  for (const p of profiles) result[p.key] = classifyField(p);
  return result;
}

// ─── Category builders ────────────────────────────────────────────────────────

function countValues(items: Scalar[]): Slice[] {
  const counts = new Map<string, number>();
  for (const v of items) {
    const name = String(v);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return sortSlices(Array.from(counts, ([name, value]) => ({ name, value })));
}

function sortSlices<T extends Slice>(slices: T[]): T[] {
  return slices.sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
}

/** Keep the largest slices and group the rest as "Other" (total = `maxSlices`). */
export function withOther(sorted: Slice[], maxSlices = DONUT_MAX_SLICES): Slice[] {
  if (sorted.length <= maxSlices) return sorted;
  const kept = sorted.slice(0, maxSlices - 1);
  const rest = sorted.slice(maxSlices - 1).reduce((sum, s) => sum + s.value, 0);
  return [...kept, { name: OTHER_NAME, value: rest, isOther: true }];
}

function topN<T extends Slice>(sorted: T[], n = TOP_N): { top: T[]; otherCount: number } {
  return {
    top: sorted.slice(0, n),
    otherCount: sorted.slice(n).reduce((sum, s) => sum + s.value, 0),
  };
}

export function buildCategorySection(docs: Document[], p: FieldProfile): CategorySection | null {
  const bars = countValues(fieldItems(docs, p));
  if (bars.length === 0) return null;
  return {
    kind: "category",
    field: p.key,
    fillRate: p.fillRate,
    isList: p.listKind !== null,
    total: p.itemCount,
    distinct: bars.length,
    slices: withOther(bars),
    bars,
  };
}

export function buildParentDetailSection(
  docs: Document[],
  p: FieldProfile
): ParentDetailSection | null {
  const items = fieldItems(docs, p).map(String);
  if (items.length === 0) return null;

  const parentCounts = new Map<string, number>();
  const detailCounts = new Map<string, DetailSlice>();
  for (const value of items) {
    const { parent, detail } = parseParentDetail(value);
    parentCounts.set(parent, (parentCounts.get(parent) ?? 0) + 1);
    if (detail !== null) {
      const existing = detailCounts.get(value);
      if (existing) existing.value++;
      else detailCounts.set(value, { name: value, value: 1, parent, detail });
    }
  }
  const parents = sortSlices(Array.from(parentCounts, ([name, value]) => ({ name, value })));
  const { top, otherCount } = topN(sortSlices(Array.from(detailCounts.values())));
  return {
    kind: "parentDetail",
    field: p.key,
    fillRate: p.fillRate,
    total: items.length,
    distinctParents: parents.length,
    slices: withOther(parents),
    details: top,
    detailsOtherCount: otherCount,
  };
}

export function buildHighCardinalitySection(
  docs: Document[],
  p: FieldProfile
): HighCardinalitySection | null {
  const counted = countValues(fieldItems(docs, p));
  if (counted.length === 0) return null;
  const { top, otherCount } = topN(counted);
  return {
    kind: "highCardinality",
    field: p.key,
    fillRate: p.fillRate,
    isList: p.listKind !== null,
    total: p.itemCount,
    distinct: counted.length,
    top,
    otherCount,
  };
}

// ─── Date builder ─────────────────────────────────────────────────────────────

function dayToTime(day: string): number {
  return Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)));
}

function pickGranularity(spanDays: number): DateGranularity {
  if (spanDays <= DAY_MAX_SPAN_DAYS) return "day";
  if (spanDays <= MONTH_MAX_SPAN_DAYS) return "month";
  if (spanDays <= QUARTER_MAX_SPAN_DAYS) return "quarter";
  return "year";
}

function bucketKey(day: string, g: DateGranularity): string {
  switch (g) {
    case "day":
      return day;
    case "month":
      return day.slice(0, 7);
    case "quarter":
      return `${day.slice(0, 4)}-Q${Math.floor((Number(day.slice(5, 7)) - 1) / 3) + 1}`;
    case "year":
      return day.slice(0, 4);
  }
}

/** Every bucket key from `minDay` to `maxDay`, without gaps. */
function bucketKeys(minDay: string, maxDay: string, g: DateGranularity): string[] {
  const keys: string[] = [];
  if (g === "day") {
    for (let t = dayToTime(minDay); t <= dayToTime(maxDay); t += DAY_MS) {
      keys.push(new Date(t).toISOString().slice(0, 10));
    }
    return keys;
  }
  const last = bucketKey(maxDay, g);
  const perYear = g === "month" ? 12 : g === "quarter" ? 4 : 1;
  const month = Number(minDay.slice(5, 7));
  let year = Number(minDay.slice(0, 4));
  let index = g === "month" ? month : g === "quarter" ? Math.floor((month - 1) / 3) + 1 : 1;
  for (;;) {
    const key =
      g === "month"
        ? `${year}-${String(index).padStart(2, "0")}`
        : g === "quarter"
          ? `${year}-Q${index}`
          : String(year);
    keys.push(key);
    if (key === last) return keys;
    index++;
    if (index > perYear) {
      index = 1;
      year++;
    }
  }
}

/** Earliest and latest day of a date field, or null when there are no dates. */
export function dateRangeOf(docs: Document[], p: FieldProfile): { from: string; to: string } | null {
  const days = fieldItems(docs, p)
    .map(parseDay)
    .filter((d): d is string => d !== null)
    .sort();
  return days.length > 0 ? { from: days[0], to: days[days.length - 1] } : null;
}

/** Returns null when the dates fall in a single bucket (nothing to plot). */
export function buildDateSection(docs: Document[], p: FieldProfile): DateSection | null {
  const days = fieldItems(docs, p)
    .map(parseDay)
    .filter((d): d is string => d !== null)
    .sort();
  if (days.length === 0) return null;
  const from = days[0];
  const to = days[days.length - 1];
  const granularity = pickGranularity((dayToTime(to) - dayToTime(from)) / DAY_MS);

  const counts = new Map<string, number>();
  for (const day of days) {
    const key = bucketKey(day, granularity);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const series = bucketKeys(from, to, granularity).map((date) => ({
    date,
    count: counts.get(date) ?? 0,
  }));
  if (series.length < 2) return null;
  return {
    kind: "date",
    field: p.key,
    fillRate: p.fillRate,
    granularity,
    from,
    to,
    total: days.length,
    series,
  };
}

// ─── Number builders ──────────────────────────────────────────────────────────

function numbersOf(docs: Document[], p: FieldProfile): number[] {
  return fieldItems(docs, p)
    .map(parseNumber)
    .filter((v): v is number => v !== null);
}

function niceStep(rawStep: number): number {
  const base = 10 ** Math.floor(Math.log10(rawStep));
  const frac = rawStep / base;
  const nice = frac <= 1 ? 1 : frac <= 2 ? 2 : frac <= 2.5 ? 2.5 : frac <= 5 ? 5 : 10;
  return roundTo(nice * base, 9);
}

function histogramBins(values: number[]): NumberBin[] {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const allInt = values.every(Number.isInteger);
  let step = 1;
  if (max > min && !(allInt && max - min + 1 <= HISTOGRAM_MAX_DISCRETE_BINS)) {
    step = niceStep((max - min) / HISTOGRAM_TARGET_BINS);
    if (allInt && step < 1) step = 1;
  }
  const start = roundTo(Math.floor(roundTo(min / step, 9)) * step, 9);
  const binCount = Math.floor(roundTo((max - start) / step, 9)) + 1;
  const bins: NumberBin[] = Array.from({ length: binCount }, (_, i) => {
    const from = roundTo(start + i * step, 9);
    const to = roundTo(from + step, 9);
    const name = allInt && step === 1 ? String(from) : allInt ? `${from}–${to - 1}` : `${from}–${to}`;
    return { name, value: 0, from, to };
  });
  for (const v of values) {
    const i = Math.min(binCount - 1, Math.floor(roundTo((v - start) / step, 9)));
    bins[i].value++;
  }
  return bins;
}

function decadeBins(values: number[]): NumberBin[] {
  const first = Math.floor(Math.min(...values) / 10) * 10;
  const last = Math.floor(Math.max(...values) / 10) * 10;
  const bins: NumberBin[] = [];
  for (let decade = first; decade <= last; decade += 10) {
    bins.push({ name: String(decade), value: 0, from: decade, to: decade + 10 });
  }
  for (const v of values) bins[Math.floor(v / 10) - first / 10].value++;
  return bins;
}

export function buildNumberSection(docs: Document[], p: FieldProfile): NumberSection | null {
  const values = numbersOf(docs, p);
  if (values.length === 0) return null;
  const yearLike = p.yearShare >= YEAR_SHARE_MIN;
  // Year-like fields: ignore the few values outside the year range when binning by decade.
  const binned = yearLike ? values.filter(isYearLike) : values;
  return {
    kind: "number",
    field: p.key,
    fillRate: p.fillRate,
    mode: yearLike ? "decade" : "histogram",
    total: binned.length,
    min: Math.min(...binned),
    max: Math.max(...binned),
    average: roundTo(binned.reduce((a, b) => a + b, 0) / binned.length, yearLike ? 0 : 2),
    bins: yearLike ? decadeBins(binned) : histogramBins(binned),
  };
}

// ─── KPI builders ─────────────────────────────────────────────────────────────

export function buildDistinctTile(p: FieldProfile): StatTile {
  return { type: "distinct", field: p.key, value: p.distinct };
}

export function buildAverageTile(docs: Document[], p: FieldProfile): StatTile | null {
  const section = buildNumberSection(docs, p);
  return section
    ? { type: "average", field: p.key, value: section.average, yearLike: section.mode === "decade" }
    : null;
}

export function buildDateRangeTile(docs: Document[], p: FieldProfile): StatTile | null {
  const range = dateRangeOf(docs, p);
  return range ? { type: "dateRange", field: p.key, ...range } : null;
}

// ─── Completeness ─────────────────────────────────────────────────────────────

export function buildCompleteness(profiles: FieldProfile[]): CompletenessEntry[] {
  return profiles
    .map((p) => ({
      field: p.key,
      filled: p.filledDocs,
      total: p.totalDocs,
      fillRate: p.fillRate,
    }))
    .sort((a, b) => b.fillRate - a.fillRate);
}

// ─── Sections, tiles, ranking ─────────────────────────────────────────────────

const GROUP_RANK: Record<StatSection["kind"], number> = {
  category: 0,
  parentDetail: 0,
  date: 1,
  number: 2,
  highCardinality: 3,
};

function dateHintRank(field: string, hints: InferenceHints): number {
  const i = hints.primaryDateFields?.indexOf(field) ?? -1;
  return i < 0 ? Number.MAX_SAFE_INTEGER : i;
}

/**
 * Order sections: the breakdown field first, then categories, dates, numbers
 * and high-cardinality fields. Ties: preferred date fields, then higher fill
 * rate, then field order. Caps the list at `max`.
 */
export function rankSections(
  sections: StatSection[],
  hints: InferenceHints = {},
  max = MAX_SECTIONS
): StatSection[] {
  return sections
    .map((section, index) => ({ section, index }))
    .sort((a, b) => {
      const breakdown =
        Number(b.section.field === hints.breakdownField) -
        Number(a.section.field === hints.breakdownField);
      if (breakdown !== 0) return breakdown;
      const group = GROUP_RANK[a.section.kind] - GROUP_RANK[b.section.kind];
      if (group !== 0) return group;
      if (a.section.kind === "date" && b.section.kind === "date") {
        const hint = dateHintRank(a.section.field, hints) - dateHintRank(b.section.field, hints);
        if (hint !== 0) return hint;
      }
      return b.section.fillRate - a.section.fillRate || a.index - b.index;
    })
    .slice(0, max)
    .map((entry) => entry.section);
}

/** Build the chart data for every charted field, ranked and capped. */
export function buildSections(
  docs: Document[],
  profiles: FieldProfile[],
  classification: FieldClassification,
  hints: InferenceHints = {}
): StatSection[] {
  const sections: StatSection[] = [];
  const excluded = new Set(hints.excludeSectionFields ?? []);
  for (const p of profiles) {
    if (excluded.has(p.key)) continue;
    let section: StatSection | null = null;
    switch (classification[p.key]) {
      case "category":
        section = buildCategorySection(docs, p);
        break;
      case "parentDetail":
        section = buildParentDetailSection(docs, p);
        break;
      case "highCardinality":
        section = buildHighCardinalitySection(docs, p);
        break;
      case "date":
        section = buildDateSection(docs, p);
        break;
      case "number":
        section = buildNumberSection(docs, p);
        break;
      default:
        break;
    }
    if (section) sections.push(section);
  }
  return rankSections(sections, hints);
}

/** Tiles in order: distinct counts, averages, date range. Excludes Total Documents. */
export function buildTiles(
  docs: Document[],
  profiles: FieldProfile[],
  classification: FieldClassification,
  hints: InferenceHints = {}
): StatTile[] {
  const ofKind = (kind: FieldKind) =>
    profiles
      .map((p, index) => ({ p, index }))
      .filter((e) => classification[e.p.key] === kind)
      .sort((a, b) => b.p.fillRate - a.p.fillRate || a.index - b.index)
      .map((e) => e.p);

  const distinct = ofKind("highCardinality")
    .slice(0, MAX_DISTINCT_TILES)
    .map(buildDistinctTile);
  const averages = ofKind("number")
    .map((p) => buildAverageTile(docs, p))
    .filter((t): t is StatTile => t !== null)
    .slice(0, MAX_AVERAGE_TILES);
  const dates = ofKind("date")
    .sort((a, b) => dateHintRank(a.key, hints) - dateHintRank(b.key, hints))
    .map((p) => buildDateRangeTile(docs, p))
    .filter((t): t is StatTile => t !== null)
    .slice(0, MAX_DATE_TILES);
  return [...distinct, ...averages, ...dates];
}

// ─── Entry point ──────────────────────────────────────────────────────────────

export function inferStats(docs: Document[], hints: InferenceHints = {}): InferredStats {
  const fields = profileFields(docs);
  const classification = classifyFields(fields);
  return {
    documentCount: docs.length,
    fields,
    classification,
    tiles: buildTiles(docs, fields, classification, hints),
    sections: buildSections(docs, fields, classification, hints),
    completeness: buildCompleteness(fields),
  };
}
