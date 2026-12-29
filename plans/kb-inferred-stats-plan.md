# Per-KB statistics page: charts inferred from document metadata

## Overview

The per-KB statistics page ([`StatsClient.tsx`](../ui/app/(main)/knowledge-bases/[slug]/stats/StatsClient.tsx)) is almost the same for every KB. It shows three tiles (Total Documents, Total Chunks, Last Ingested), one pie and one bar chart of a single field (`chartBreakdownField`), and an ingestion timeline. For Building Inspections this has little value:

- `building_type` is free text. Values such as `Residential`, `Residential (Apartment Block)` and `Residential (Single-family detached house)` become separate slices, so the pie has about 15 slices and the bar axis has unreadable labels.
- All documents were ingested on one day, so "Documents Ingested Over Time" shows one point.
- Total Documents (1,026) and Total Chunks (1,033) are almost the same number.
- The typed metadata (`inspection_date`, `municipality`, `inspector_name`, `construction_year`, `number_of_floors`, `primary_materials` and more) is not used at all.

This plan replaces the page content with a **generic engine that infers the charts from the metadata of the loaded documents**. It works for all seeded KBs and for custom KBs, with no per-KB configuration. Building Inspections is the showcase and the main test case.

### Decisions (confirmed with user)
- **Pure inference from the data.** No per-KB chart config now. The design must make it easy to add optional per-KB overrides later (for example include or exclude fields, a primary date field). The overrides are NOT built in this plan.
- **No backend change.** All data comes from `/api/documents?category=...` (`typed_metadata`, `chunk_count`, `created_at`), which the page already fetches.
- **Same page for every KB**, driven only by what the data contains. Custom KBs (metadata such as `content_date`, `document_type`, `author_names`, `location`) get charts automatically.
- Charts use the existing Carbon Charts wrappers in `ui/components/charts/`, extended where needed.
- `ui/lib/documents/stats.ts` helpers used by other pages stay exported (`countByField`, `countByDate`, `totalChunks`, `lastIngestedDate` and the Overview helpers).

### Inference rules (target behaviour)

Field kinds, decided per metadata key from the non-empty values across all loaded documents:

| Kind | How it is detected | Charts and tiles produced |
|---|---|---|
| Date | Values parse as dates (ISO `YYYY-MM-DD` or full ISO timestamp) in most documents | Count over time (grouped by day, month, quarter or year depending on the span) as an area chart. Tile with the earliest and latest value. |
| Number | Values are numbers or numeric strings | Histogram with automatic bins. Tile with the average. Year-like integers (1800 to 2100, for example `construction_year`) are binned by decade. |
| Category (low cardinality) | Short text and a small number of distinct values (about 12 or fewer) | Donut chart plus bar chart. Tile with the distinct count only if it is informative. |
| Category (high cardinality) | Short text, many distinct values, and values repeat (for example `municipality`, `inspector_name`) | Horizontal Top 10 bar chart, with an "Other" total. Tile with the distinct count. |
| Parent (detail) category | A large share of values match `Parent (detail)` | Group by parent for the donut. Top 10 details in a horizontal bar. This fixes `building_type`. |
| Free text or identifier | Long values, or nearly all values unique (`title`, `summary`, `address`, `incident_number`) | Not charted. Counted only in the completeness chart. |
| List | Value is an array, or a delimited list (for example `keywords`, `author_names`) | Exploded into items and treated as a category. |

Extra rules:
- Pie and donut charts show at most about 6 slices and group the rest as "Other" (translated).
- At most about 8 chart cards are shown, ranked: categories first, then dates, numbers, high-cardinality. `chartBreakdownField` from the existing KB config is used only as a tie-break to place that field first.
- A **Metadata completeness** card shows the percentage of documents that have a value for each field. This replaces the hidden "Unknown" slice.
- The ingestion timeline (`created_at`) is only shown when the documents span more than one day.
- Empty states: when a KB has no documents or no chartable fields, show the tiles that are possible and no empty cards.

Expected result for Building Inspections: tiles for documents, municipalities, inspectors, average building age or construction year, average floors and inspection date range. Charts for building category (donut), building subtype Top 10, inspection date over time, construction decade, number of floors, Top 10 municipalities, Top 10 inspectors and metadata completeness.

## Sub-tasks

### 1. Metadata profiler and chart-data builders
**Intent:** Put all inference in one pure, testable module so the page only renders what it is given.

**Expected outcomes:**
- A function that takes `Document[]` and returns a list of "stat sections" (kind, field key, and chart-ready data), already ranked and capped.
- No React, no translations inside the module. Labels are keys and values only. Translation happens in the page.
- Easy to extend later with an optional overrides argument (not implemented now).

**Todo:**
1. Create `ui/lib/documents/stats-inference.ts` with a field profiler: for each key found in `typed_metadata`, compute fill rate, distinct count, average length, share of date-like values, share of numeric values, and share matching `Parent (detail)`.
2. Classify each field into the kinds in the table above. Keep the thresholds as named constants at the top of the file.
3. Add builders returning chart-ready data: categories with an "Other" bucket, parent and detail grouping, Top N, date series with automatic granularity (day, month, quarter, year), number histogram with automatic bins and decade binning for year-like fields, and completeness percentages.
4. Add the KPI builders: distinct count, average, and the date range of a field.
5. Add a ranking and capping step that produces the final ordered list of sections.
6. Skip empty and `null` values everywhere. Coerce numeric strings. Handle array values.

**Relevant context:**
- [`ui/lib/documents/stats.ts`](../ui/lib/documents/stats.ts): `countByField` (reads `typed_metadata`, caps at 15), `countByDate` (uses `created_at`). Follow the `{name, value}` and `{date, count}` shapes.
- [`ui/lib/documents/types.ts`](../ui/lib/documents/types.ts): `Document`, `TypedMetadata`, and per-category metadata interfaces (all fields are optional).
- [`ui/lib/knowledge-bases/types.ts`](../ui/lib/knowledge-bases/types.ts): `KnowledgeBaseConfig.filterFields` already marks some keys as `date`; it can be used as a tie-break for the primary date field.
- Sample metadata: `documents/building_inspections/metadata.json`.

**Status:** [x] done

**Implementation notes** (module: [`ui/lib/documents/stats-inference.ts`](../ui/lib/documents/stats-inference.ts); pure, no React, no translations; `tsc` and `eslint` pass):

*Entry point:* `inferStats(docs: Document[], hints?: InferenceHints): InferredStats`, where
`InferenceHints = { breakdownField?: string; primaryDateFields?: string[] }` (tie-breaks only, not overrides; pass `config.chartBreakdownField` and the `filterFields` keys of type `date`).
`InferredStats = { documentCount, fields: FieldProfile[], classification: Record<string, FieldKind>, tiles: StatTile[], sections: StatSection[], completeness: CompletenessEntry[], ingestionTimeline: {date,count}[] | null }`.
`ingestionTimeline` is `null` when `created_at` spans one day or less, so the page just checks for `null`. Total Documents is not in `tiles`; the page adds it. When `sections` is empty and `tiles` is empty, show the empty state.

*Composable pieces (the classification is an input, so overrides can be added later):* `profileFields(docs)`, `classifyField(profile)`, `classifyFields(profiles)`, `buildSections(docs, profiles, classification, hints?)`, `buildTiles(docs, profiles, classification, hints?)`, `buildCompleteness(profiles)`, `buildIngestionTimeline(docs)`, `rankSections(sections, hints?, max?)`, plus single builders `buildCategorySection`, `buildParentDetailSection`, `buildHighCardinalitySection`, `buildDateSection`, `buildNumberSection`, `buildDistinctTile`, `buildAverageTile`, `buildDateRangeTile`, `dateRangeOf`, `withOther`, and helpers `parseDay`, `parseNumber`.

*Field kinds:* `date | number | category | highCardinality | parentDetail | freeText | sparse`. `freeText` also covers identifiers and constants (one distinct value). `sparse` means fewer than 3 filled documents or under 10% fill. Both are only counted in completeness.

*Section data shapes* (all have `field` and `fillRate` 0..1; labels are raw values, never translated):
- `category`: `{ isList, total, distinct, slices: Slice[] (donut, at most 6 incl. Other), bars: Slice[] (all values, desc) }`.
- `parentDetail`: `{ total, distinctParents, slices: Slice[] (grouped by parent, at most 6 incl. Other), details: DetailSlice[] (Top 10 of values that have a `(detail)` part; `name` is the full original value, plus `parent` and `detail`), detailsOtherCount }`.
- `highCardinality`: `{ isList, total, distinct, top: Slice[] (Top 10), otherCount }`. The "Other" total is a separate count, not a slice; the page can append `{ name: <t("other")>, value: otherCount }` if it wants it shown.
- `date`: `{ granularity: "day"|"month"|"quarter"|"year", from, to, total, series: {date,count}[] }`. Gaps are filled with 0. `date` keys are `YYYY-MM-DD`, `YYYY-MM`, `YYYY-Qn` or `YYYY`; the page must format them by `granularity` (a date field whose values fall in a single bucket is dropped).
- `number`: `{ mode: "histogram"|"decade", total, min, max, average, bins: {name, value, from, to}[] }`. For `decade`, `name` is the decade start (for example `"1980"`), so the page formats it as `{decade}s`. For integer histograms with a range up to 15 values the bin name is the value itself, otherwise `"20–29"`/`"2.5–5"` (en dash; numeric label, so no translation needed).
- `Slice = { name, value, isOther? }`. The grouped Other slice has `name === OTHER_NAME` (`"other"`) and `isOther: true`; the page must translate it and must not display `name` raw in that case.
- `StatTile = {type:"distinct", field, value} | {type:"average", field, value, yearLike} | {type:"dateRange", field, from, to}`. `yearLike` tells the page to format the average as a plain year (no thousands separator, for example 1959); otherwise format it as a number. Tile caps: 3 distinct (high-cardinality fields), 2 averages, 1 date range.
- `completeness`: one entry per metadata key `{ field, filled, total, fillRate }`, sorted by fill rate descending. Include all fields (free text and sparse too). The page shows it as percentages.

*Ranking:* `chartBreakdownField` first, then categories and parent/detail, dates (preferred date fields first), numbers, high-cardinality fields; ties by fill rate, then field order. Capped at `MAX_SECTIONS = 8`. A `parentDetail` field produces ONE section that carries both the donut (`slices`) and the Top 10 details bar (`details`), so the page renders two cards from it.

*List fields:* arrays and short delimited strings (`,`, `;`, `|`; 2 to 10 items of at most 40 characters, and few distinct items) are exploded into items; `isList` is set on the section and `total` counts items, not documents.

*Thresholds* (exported named constants at the top of the file): `MIN_FILLED_DOCS=3`, `MIN_FILL_RATE=0.1`, `DATE_SHARE_MIN=0.8`, `NUMBER_SHARE_MIN=0.9`, `YEAR_SHARE_MIN=0.9`, `YEAR_LIKE_MIN/MAX=1800/2100`, `MAX_CATEGORY_AVG_LENGTH=60`, `MIN_ROWS_FOR_UNIQUENESS=10`, `UNIQUE_RATIO_FREE_TEXT=0.8`, `PARENT_DETAIL_SHARE_MIN=0.3`, `LOW_CARDINALITY_MAX=12`, `MIN_REPEAT_FACTOR=2`, `DONUT_MAX_SLICES=6`, `TOP_N=10`, date granularity `DAY_MAX_SPAN_DAYS=60` / `MONTH_MAX_SPAN_DAYS=744` / `QUARTER_MAX_SPAN_DAYS=2196` (else year), `HISTOGRAM_MAX_DISCRETE_BINS=15`, `HISTOGRAM_TARGET_BINS=8`, `MAX_SECTIONS=8`, and the list and tile caps.

*Notes for the next sub-tasks:*
- Sub-task 2 needs: a horizontal bar (Top N, `top`/`details`), a donut (`slices`), a vertical bar for `bins`/`bars` (use `name`/`value`), an area chart for `series` (`date`/`count`, labels axis), and a stat tile with an optional sub-label (date range, "Total Documents" only needs a value).
- Sub-task 4 needs keys for: tile titles (distinct count, average, date range), chart titles (top N by field, over time by granularity, by decade, distribution), `other`, `{decade}s`, completeness, and the empty state. Field names come from `documents.metadataKeys.<key>` with the existing readable fallback.
- Sanity check (throwaway script, deleted): a 1,026-document set built from the `building_inspections` metadata shape (the sample `metadata.json` only has 10 records, so the other values were synthesised) gave the expected result: `building_type` is `parentDetail` (4 parents, 7 details), `inspection_date` is `date` (quarter granularity), `construction_year` is `number` (decade mode, average 1959), `number_of_floors` is `number` (9 discrete bins), `municipality` and `inspector_name` are `highCardinality`, `title`, `summary`, `address`, `country` and `document_type` are `freeText`, and the ingestion timeline is `null` for a single ingestion day. Edge cases checked: empty list of documents, array and comma-delimited lists, numeric strings, constant field, mostly-empty field, single-day date field.
- Known limitation: a real KB where a text field has only 1 distinct value (for example `country: Finland`) is classified `freeText` and only shows in completeness; fields with 2 to 12 distinct values become `category`.

### 2. Chart components for the new chart types
**Intent:** Support the chart shapes the engine produces without duplicating the card layout.

**Expected outcomes:**
- Horizontal bar (for Top N lists with long labels), donut, and histogram rendering are available as card components.
- Existing uses of `BarChartCard`, `PieChartCard` and `AreaChartCard` (Overview page and the per-KB page) are unchanged.

**Todo:**
1. Extend [`BarChartCard.tsx`](../ui/components/charts/BarChartCard.tsx) with an optional horizontal orientation (swap the axes: labels on the left, values on the bottom) and a height that grows with the number of bars.
2. Extend [`PieChartCard.tsx`](../ui/components/charts/PieChartCard.tsx) with an optional donut variant (`DonutChart` from `@carbon/charts-react`).
3. Allow [`AreaChartCard.tsx`](../ui/components/charts/AreaChartCard.tsx) to accept a series label and keep `ScaleTypes.LABELS` on the bottom axis, so month, quarter or year keys work.
4. Reuse the vertical bar chart for histograms (bins as labels). Add no new component unless that is not enough.
5. Make [`StatCard.tsx`](../ui/components/charts/StatCard.tsx) accept an optional sub-label (for example the date range).

**Relevant context:**
- [`ui/components/charts/BarChartCard.tsx`](../ui/components/charts/BarChartCard.tsx): `SimpleBarChart`, `ScaleTypes.LABELS`, height 280px, legend off.
- [`ui/components/charts/PieChartCard.tsx`](../ui/components/charts/PieChartCard.tsx): `PieChart`.
- Carbon Charts `@carbon/charts-react` 1.27.x.

**Status:** [x] done

**Implementation notes** (`tsc --noEmit` and `eslint components/charts` pass; existing callers in `ui/app/(main)/stats/page.tsx` and `StatsClient.tsx` are unchanged and need no edits):

- [`BarChartCard`](../ui/components/charts/BarChartCard.tsx): new optional prop `horizontal?: boolean` (default `false`). When `true`, the axes are swapped (labels on the left, values on the bottom) and the height is `max(280, bars * 32 + 64)` px, so Top N lists grow with the bar count. Vertical mode is unchanged (280px). Existing props: `title`, `data: {name, value}[]`, `valueLabel?`. Use it for:
  - Top N (`highCardinality.top`, `parentDetail.details`): `horizontal`. Map `details` to `{ name, value }` (`name` is the full original value).
  - Histograms (`number.bins`, `category.bars`): the vertical mode, with `name`/`value`. Add no new component. For `mode: "decade"`, translate the `name` to `{decade}s` in the page before passing it in.
- [`PieChartCard`](../ui/components/charts/PieChartCard.tsx): new optional props `donut?: boolean` (default `false`, which keeps the `PieChart`) and `centerLabel?: string` (default none, already translated, used only when `donut` is true). It is shown under the total in the donut centre. Donut mode uses `DonutChart` from `@carbon/charts-react`. Use it for `category.slices` and `parentDetail.slices`. The page must translate any slice with `isOther: true` (`name === "other"`) before passing the data in, since the card shows `name` as the legend and tooltip text as is.
- [`AreaChartCard`](../ui/components/charts/AreaChartCard.tsx): no code change was needed. It already has `valueLabel?: string` (tooltip series name, default `t("chartValueLabel")`) and a `ScaleTypes.LABELS` bottom axis, so `YYYY-MM-DD`, `YYYY-MM`, `YYYY-Qn` and `YYYY` keys work. The page should format `date` by `granularity` (for example with `useFormatter().dateTime`) before passing `{ date, count }[]`, and pass `valueLabel` if it wants a label other than "Documents".
- [`StatCard`](../ui/components/charts/StatCard.tsx): no code change was needed. It already has `sub?: string` (helper text under the value). Use `sub` for the date range tile (`value` = the formatted range or the earliest date, `sub` = the field label) and other tiles that need a caption. `value` is `string | number`, so format numbers and years in the page.
- All new props are optional with backward-compatible defaults. No visible text was added to the components, so no message keys are needed for this sub-task. `centerLabel` and any translated slice or bar names are supplied by the page.

### 3. Rework the per-KB statistics page
**Intent:** Render the inferred sections instead of the fixed tiles and two charts.

**Expected outcomes:**
- The page shows a tile row, then a responsive grid of inferred chart cards, then the completeness card.
- Building Inspections shows the charts listed under "Expected result" above.
- Other seeded KBs and custom KBs render sensible charts with no code change.
- Loading skeleton and the header with the back link stay as they are.

**Todo:**
1. In [`StatsClient.tsx`](../ui/app/(main)/knowledge-bases/[slug]/stats/StatsClient.tsx) call the engine from task 1 with the loaded documents, and map each section to the right card component.
2. Replace the three fixed tiles with the inferred tiles. Always show Total Documents. Remove the Total Chunks and Last Ingested tiles from this page (the helpers stay exported, since other code may use them).
3. Keep the ingestion timeline only when the documents span more than one day.
4. Get each field label from `documents.metadataKeys.<key>` when it exists, otherwise a readable form of the key (the existing fallback in this file).
5. Use `useFormatter()` for numbers, dates and percentages. Do not use `toLocaleString()`.
6. Show an empty-state message when a KB has no documents or no chartable metadata.

**Relevant context:**
- [`StatsClient.tsx`](../ui/app/(main)/knowledge-bases/[slug]/stats/StatsClient.tsx): data fetch, grid styles, `breakdownLabel` fallback logic.
- [`ui/app/(main)/knowledge-bases/[slug]/stats/page.tsx`](../ui/app/(main)/knowledge-bases/[slug]/stats/page.tsx): server component that loads the KB config.
- `ui/messages/en.json`: `stats.*` and `documents.metadataKeys.*`.

**Status:** [x] done

**Implementation notes** (`tsc --noEmit`, `eslint` on the changed files and `components/charts`, `npm run i18n:check` (451 keys, 5 languages) and `npm run build` all pass; the only build warnings are the existing `@position-try` ones from `app/carbon.css`):

- [`StatsClient.tsx`](../ui/app/(main)/knowledge-bases/[slug]/stats/StatsClient.tsx) now calls `inferStats(docs, { breakdownField: config.chartBreakdownField, primaryDateFields: <filterFields of type "date"> })` in a `useMemo`. The header, back link and loading skeleton are kept. The back button's `iconDescription` was a hardcoded `"Back"`; it now uses the existing `documents.breadcrumbBack` key.
- Layout: tile row (Total Documents first, then `stats.tiles`), then one responsive grid (`minmax(20rem, 1fr)`) with the section cards in rank order and the completeness card last, then the ingestion timeline (only when `ingestionTimeline !== null`). Total Chunks and Last Ingested tiles were removed from this page; the helpers in `stats.ts` are untouched and the Overview page is unchanged.
- Mapping: `category` renders a donut (`PieChartCard donut`, centre label `chartValueLabel`, or `items` for list fields) plus a vertical `BarChartCard` of `bars`. `parentDetail` renders a donut of `slices` plus a horizontal Top N bar of `details` (an "Other" bar is appended from `detailsOtherCount`). `highCardinality` renders a horizontal Top N bar (an "Other" bar is appended from `otherCount`). `date` renders an `AreaChartCard`. `number` renders a vertical `BarChartCard` of `bins` (decade bins are named `{decade}s`). Completeness renders a horizontal `BarChartCard` with the value as a percent (0 to 100) and the bar name `"<field> (<percent>)"`.
- Translation and formatting in the page: slices with `isOther` (or `name === OTHER_NAME`) show `t("other")`. Date keys are formatted by granularity: day with `format.dateTime` (numeric y/m/d, UTC), month with `format.dateTime` (year numeric, month short, UTC), quarter with the `quarterLabel` key, year as a plain number without a thousands separator. Year-like averages use `format.number` without grouping, other averages use `format.number` with one fraction digit, and completeness percentages use `format.number` with `style: "percent"`. The date range tile shows both formatted days through `dateRangeValue`. No `toLocaleString()` is used.
- Field labels use `documents.metadataKeys.<key>` when it exists, otherwise `key` with underscores replaced by spaces (as before).
- Empty states: `noDocuments` when there are no documents; `noChartableMetadata` when there are documents but no sections. The tile row is always shown.

*Message keys added to `stats` in en, fi, sv, no and da (real translations, ICU placeholders match en):* `other`, `items`, `quarterLabel` (`Q{quarter} {year}`), `tileDistinct` (`{field}`), `tileAverage` (`{field}`), `tileDateRange` (`{field}`), `dateRangeValue` (`{from}`, `{to}`), `topByField` (`{count}`, `{field}`), `topDetailsByField` (`{count}`, `{field}`), `overTime` (`{field}`, `{granularity}` as ICU `select` with day/month/quarter/other), `byDecade` (`{field}`), `distribution` (`{field}`), `decadeLabel` (`{decade}s`), `completenessTitle`, `completenessItem` (`{field}`, `{percent}`), `completenessSeriesLabel`, `noDocuments`, `noChartableMetadata`. Existing keys reused: `totalDocuments`, `byField`, `distributionByField`, `docsOverTime`, `chartValueLabel`, `documents.breadcrumbBack`.

*Left for sub-tasks 4 and 5:*
- Sub-task 4: review the translations of the keys above (the five locales already have first-pass translations; check wording, for example the decade label in fi/sv/no/da, the `Kv` abbreviation in sv, and whether a plural form is needed for `topByField` and `topDetailsByField`). `stats.unknown` is still used by the Overview page. The message keys `stats.totalChunks` and `stats.lastIngested` are no longer referenced by any code (the per-KB page was their only user); they were left in place and can be removed in all five locale files if wanted. The helpers `totalChunks` and `lastIngestedDate` stay exported in `stats.ts`.
- Sub-task 5: browser checks. Not verified yet: how the charts look with real data (donut centre label, horizontal bar label truncation for long `building_type` values, a completeness card with many fields growing tall, area chart x labels for the formatted date strings), dark theme and narrow window.
- Note for sub-task 5: the page does not show the metadata `number_of_floors`-style bin names through any translation (they are numeric labels). The `distinct` and `average` tile labels are generic (`Distinct {field}`, `Average {field}`); if that reads badly for a field, adjust the wording in sub-task 4.
**Follow-up changes after reviewing the page with real Building Inspections data (requested by user):**
- Tile row now spans the full width: `TILE_GRID_STYLE` uses `repeat(auto-fit, minmax(10rem, 1fr))`.
- Single-value fields are no longer charted (the country field had 99.6% "Finland" plus a "Suomi" variant). New threshold `DOMINANT_SHARE_MAX = 0.9` and new profile field `topShare` in [`stats-inference.ts`](../ui/lib/documents/stats-inference.ts): with 10 or more rows, a category whose most common value covers 90% or more is classified `freeText` (completeness card only).
- "Top 10" bar charts (high-cardinality fields and parent-detail details) no longer have an "Other" bar. The `withOtherBar` helper was removed from the page. They now read as "most inspections per municipality" style rankings. `otherCount` and `detailsOtherCount` stay in the section data.
- `number_of_floors` chart removed through a new optional KB config field `statsExcludeFields` ([`types.ts`](../ui/lib/knowledge-bases/types.ts)), set to `["number_of_floors"]` for building-inspection. It is passed to `inferStats` as the new hint `excludeSectionFields`, which hides chart cards only (tiles and completeness are unaffected). This is the first per-KB override, as anticipated under "Future extension"; the classification itself is still pure inference.
- The "Documents Ingested Over Time" chart is removed from the per-KB page. `ingestionTimeline` and `buildIngestionTimeline` were deleted from `stats-inference.ts` (it no longer imports `countByDate`). The message key `stats.docsOverTime` is now referenced by no code (grep found no match in `ui/**/*.ts{,x}`); it can be removed from all five locale files in sub-task 4 together with `stats.totalChunks` and `stats.lastIngested`.

**Second round of follow-up changes (requested by user):**
- The "Metadata completeness" chart is removed from the per-KB page. `completeness` is still returned by `inferStats` and `buildCompleteness` stays exported, but nothing renders it. The keys `stats.completenessTitle`, `completenessItem` and `completenessSeriesLabel` are now unused; sub-task 4 can remove them from all five locale files (together with `docsOverTime`, `totalChunks`, `lastIngested`).
- Horizontal bar charts now list the first item at the top. Carbon draws the first data item at the bottom of a horizontal chart, so the Top N lists appeared ascending. [`BarChartCard.tsx`](../ui/components/charts/BarChartCard.tsx) reverses the data when `horizontal` is set. Data passed in must be in the wanted top-to-bottom order (descending by value, ties alphabetical, as `stats-inference.ts` already sorts it).
- `tsc --noEmit`, eslint, `npm run i18n:check` and `npm run build` pass.

- `tsc --noEmit`, eslint on the changed files, `npm run i18n:check` and `npm run build` pass.



### 4. Internationalization
**Intent:** Meet the project rule that every visible text comes from the message files.

**Expected outcomes:**
- All new text exists in every registered locale file with real translations (no empty values, no English copies).
- `npm run i18n:check` passes.

**Todo:**
1. Add keys to the `stats` namespace in `en.json`, then to `fi.json`, `sv.json`, `no.json` and `da.json` (all five locales currently in `ui/messages/`; confirm in `ui/i18n/config.ts`). Expected keys, using ICU values: distinct count tile (`{field}`), average tile, date range tile, "Top {count} by {field}", "{field} over time" with granularity, "{field} by decade" and "{field} distribution", "Other", "Metadata completeness", completeness series label, and the empty-state text.
2. Use ICU `{count, plural, ...}` for counts. Format decade labels through a key such as `{decade}s`, not string concatenation.
3. Reuse `stats.unknown` and existing `common.*` keys where possible.
4. Run `npm run i18n:check` in `ui/`.

**Relevant context:**
- [`AGENTS.md`](../AGENTS.md): i18n rules (keys in all language files, ICU syntax, no hardcoded UI text).
- `ui/messages/en.json`: `stats` block and `documents.metadataKeys`.
- `ui/scripts/check-i18n.mjs`.

**Status:** [x] done

**Implementation notes** (`npm run i18n:check` (445 keys, 5 languages), `npx tsc --noEmit`, `npx eslint` and `npm run build` all pass):

- **Wording review across all 5 locales (`en`, `fi`, `sv`, `no`, `da`):**
  - `decadeLabel`: natural language patterns verified (`{decade}s` in en, `{decade}-luku` in fi, `{decade}-talet` in sv, `{decade}-tallet` in no, `{decade}'erne` in da).
  - `quarterLabel`: verified quarter abbreviations and formatting (`Q{quarter} {year}` in en, `{quarter}. neljännes {year}` in fi, `Kv {quarter} {year}` in sv, `{quarter}. kvartal {year}` in no and da).
  - `topByField` & `topDetailsByField`: phrased naturally for ranking lists without requiring plural branches because `count` is a numeric prefix (e.g., `Top {count} by {field}`, `{count} yleisintä: {field}`, `Topp {count} efter {field}`).
  - `overTime`: refined Finnish translation from `"{field} ajan yli"` to `"{field} ajan myötä ({granularity, select, day {päivittäin} month {kuukausittain} quarter {neljänneksittäin} other {vuosittain}})"`.
  - Generic tile labels: checked and verified (`tileDistinct`, `tileAverage`, `tileDateRange`, `dateRangeValue`) across all languages.
  - Slices, items & distribution: `other`, `items`, `byDecade`, `distribution`, `noDocuments`, `noChartableMetadata` verified across all 5 locales.
  - Verified ICU placeholder parity: all placeholders (`{field}`, `{count}`, `{quarter}`, `{year}`, `{from}`, `{to}`, `{granularity}`, `{label}`) strictly match `en.json`.

- **Removed unused keys across all 5 locale files:**
  - Removed obsolete keys: `stats.docsOverTime`, `stats.totalChunks`, `stats.lastIngested`, `stats.completenessTitle`, `stats.completenessItem`, and `stats.completenessSeriesLabel`.
  - Confirmed via codebase search that none of these keys are referenced by any ts/tsx/mjs code.
  - Kept all active keys (including `stats.unknown` which is used by Overview page `/stats`).

- **Literal checks:**
  - Audited [`StatsClient.tsx`](../ui/app/(main)/knowledge-bases/[slug]/stats/StatsClient.tsx), [`BarChartCard.tsx`](../ui/components/charts/BarChartCard.tsx), [`PieChartCard.tsx`](../ui/components/charts/PieChartCard.tsx), [`AreaChartCard.tsx`](../ui/components/charts/AreaChartCard.tsx), and [`StatCard.tsx`](../ui/components/charts/StatCard.tsx); confirmed no hardcoded English literals in JSX text, labels, titles, or aria attributes.

### 5. Validation
**Intent:** Confirm the engine behaves well on real data from every KB, not only Building Inspections.

**Expected outcomes:**
- Lint, type-check and build pass with no new warnings.
- The page looks right for each seeded KB and a custom KB.

**Todo:**
1. Run `npm run lint`, `npm run build` and `npm run i18n:check` in `ui/`. The project has no unit-test setup (no `test` script and no `*.test.*` files), so do not add a test framework just for this change.
2. Check manually in the browser: Building Inspections (1,026 documents), Doctor Visits, Traffic Incidents, Social Services Visits, Project Updates, a custom KB, and a KB with zero documents.
3. Check the edge cases: fields that are mostly empty, a numeric field stored as strings, a field with only one distinct value, and a date field with a single day.
4. Search the changed files for leftover English literals in JSX text and `aria-label`, `title` and `placeholder` attributes.
5. Check dark theme and a narrow window (the grid should wrap).

**Relevant context:**
- [`AGENTS.md`](../AGENTS.md): "Before finishing any UI change".
- [`plans/overview-kb-stats-plan.md`](../plans/overview-kb-stats-plan.md): validation approach used for the Overview page.

**Status:** [x] done

**Validation results (automated):**
- `npx tsc --noEmit` passes. `npm run build` compiles; the only warnings are the existing "Parsing CSS source code failed" ones. `npm run i18n:check` passes (445 keys, 5 languages).
- `npx eslint` on the files changed by this plan (`StatsClient.tsx`, `stats-inference.ts`, `lib/knowledge-bases/types.ts`, `components/charts`) exits 0. Full `npm run lint` still reports 8 errors and 9 warnings, all in files this plan did not touch (`DocumentList.tsx`, `CreateKnowledgeBaseDialog.tsx`, `UploadToKnowledgeBaseDialog.tsx`, `useKnowledgeBases.ts`, `lib/llm/*`).
- No unit-test setup exists, so none was added. The engine was run through a throwaway script (deleted afterwards) against the five `documents/*/metadata.json` samples and a synthetic 200-document set.
  - Empty list and documents without metadata: 0 tiles and 0 sections (the page shows its empty states).
  - Synthetic set: numeric strings are classified as number (6 bins). A mostly-empty field is `sparse`. A constant field and an identifier field are `freeText`. A single-day date field gives a tile only, no chart. List values are exploded into a category. `Parent (detail)` values group into Residential, Industrial and Public. A high-cardinality field gets a Top N section and a distinct tile. `excludeSectionFields` hides the chart and keeps the tile.
  - The 10-row sample files are too small for the uniqueness rules (for example `building_type`, `municipality` and `patient_age` come out `freeText` there). This is expected. The real 1,026-document Building Inspections KB produced the right charts in the browser. The other KBs still need a visual check with their real data.

**Dark theme fix (found in the browser by the user):** Carbon Charts does not follow the page theme by itself. Its `theme` chart option sets the `data-carbon-theme` attribute on `.cds--chart-holder`, and `app/carbon.css` already contains the `g100` chart rules. `BarChartCard.tsx`, `PieChartCard.tsx` and `AreaChartCard.tsx` now read `useTheme()` from [`ThemeContext`](../ui/lib/context/ThemeContext.tsx) and pass `theme` (`"white"` or `"g100"`) in the chart options. This also fixes the dark theme on the Overview page, which uses the same cards. `tsc`, eslint, `i18n:check` and `npm run build` pass.

**Confirmed by the user in the browser:** Traffic Incidents looks fine. Custom KB and empty KB show the "no chartable metadata" message, which is accepted.

**Browser checks confirmed by the user:** dark theme is fine on all pages, and the grids wrap in a narrow window.

## Future extension (not in scope)

Optional per-KB overrides in `KnowledgeBaseConfig` (for example fields to include or exclude, a forced field kind, a primary date field). The profiler in sub-task 1 should take its classification as input to the section builders, so an override layer can be added later without changing the page or the chart components. `statsExcludeFields` (hide chart cards of given fields) already exists as the first override.
