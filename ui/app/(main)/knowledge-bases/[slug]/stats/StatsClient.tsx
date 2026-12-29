"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { ChevronLeft } from "@carbon/icons-react";
import { Button, SkeletonPlaceholder, Tile } from "@carbon/react";
import { StatCard } from "@/components/charts/StatCard";
import { BarChartCard } from "@/components/charts/BarChartCard";
import { PieChartCard } from "@/components/charts/PieChartCard";
import { AreaChartCard } from "@/components/charts/AreaChartCard";
import {
  inferStats,
  OTHER_NAME,
  TOP_N,
  type DateGranularity,
  type Slice,
  type StatSection,
  type StatTile,
} from "@/lib/documents/stats-inference";
import type { Document, KnowledgeBaseConfig } from "@/lib/knowledge-bases/types";

interface Props {
  config: KnowledgeBaseConfig;
}

// auto-fit collapses empty tracks, so the tiles stretch to fill the full width.
const TILE_GRID_STYLE = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(10rem, 1fr))",
  gap: "1rem",
} as const;

const CHART_GRID_STYLE = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(20rem, 1fr))",
  gap: "1rem",
} as const;

function StatsContent({ config }: Props) {
  const t = useTranslations("stats");
  const td = useTranslations("documents");
  const format = useFormatter();
  const [docs, setDocs] = useState<Document[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(`/api/documents?category=${encodeURIComponent(config.storedCategory)}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((d: Document[]) => setDocs(d))
      .finally(() => setLoading(false));
  }, [config.storedCategory]);

  const stats = useMemo(
    () =>
      inferStats(docs, {
        breakdownField: config.chartBreakdownField,
        primaryDateFields: config.filterFields
          .filter((f) => f.type === "date")
          .map((f) => f.key),
        excludeSectionFields: config.statsExcludeFields,
      }),
    [docs, config.chartBreakdownField, config.filterFields, config.statsExcludeFields],
  );

  if (loading) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
        <div style={TILE_GRID_STYLE}>
          {Array.from({ length: 3 }).map((_, i) => (
            <SkeletonPlaceholder key={i} style={{ height: "6rem", width: "100%" }} />
          ))}
        </div>
        <div style={CHART_GRID_STYLE}>
          {Array.from({ length: 2 }).map((_, i) => (
            <SkeletonPlaceholder key={i} style={{ height: "18rem", width: "100%" }} />
          ))}
        </div>
      </div>
    );
  }

  // ── Label and value formatting ──────────────────────────────────────────────

  const fieldLabel = (key: string): string => {
    const msgKey = `metadataKeys.${key}` as Parameters<typeof td>[0];
    return td.has(msgKey) ? td(msgKey) : key.replace(/_/g, " ");
  };

  const plainNumber = (n: number) =>
    format.number(n, { useGrouping: false, maximumFractionDigits: 0 });

  const formatDay = (key: string) =>
    format.dateTime(new Date(`${key}T00:00:00Z`), {
      timeZone: "UTC",
      year: "numeric",
      month: "numeric",
      day: "numeric",
    });

  /** Formats a date-series key (YYYY-MM-DD, YYYY-MM, YYYY-Qn or YYYY) by granularity. */
  const formatDateKey = (key: string, granularity: DateGranularity): string => {
    switch (granularity) {
      case "day":
        return formatDay(key);
      case "month": {
        const [year, month] = key.split("-").map(Number);
        return format.dateTime(new Date(Date.UTC(year, month - 1, 1)), {
          timeZone: "UTC",
          year: "numeric",
          month: "short",
        });
      }
      case "quarter": {
        const [year, quarter] = key.split("-Q");
        return t("quarterLabel", { quarter: Number(quarter), year: plainNumber(Number(year)) });
      }
      default:
        return plainNumber(Number(key));
    }
  };

  /** Translates the grouped "Other" slice; other names are raw values. */
  const sliceName = (s: Slice): string => (s.isOther || s.name === OTHER_NAME ? t("other") : s.name);
  const translateSlices = (slices: Slice[]) =>
    slices.map((s) => ({ name: sliceName(s), value: s.value }));

  // ── Tiles ───────────────────────────────────────────────────────────────────

  const renderTile = (tile: StatTile): ReactNode => {
    const field = fieldLabel(tile.field);
    switch (tile.type) {
      case "distinct":
        return (
          <StatCard
            key={`distinct-${tile.field}`}
            label={t("tileDistinct", { field })}
            value={format.number(tile.value)}
          />
        );
      case "average":
        return (
          <StatCard
            key={`average-${tile.field}`}
            label={t("tileAverage", { field })}
            value={
              tile.yearLike
                ? plainNumber(tile.value)
                : format.number(tile.value, { maximumFractionDigits: 1 })
            }
          />
        );
      case "dateRange":
        return (
          <StatCard
            key={`dateRange-${tile.field}`}
            label={t("tileDateRange", { field })}
            value={t("dateRangeValue", { from: formatDay(tile.from), to: formatDay(tile.to) })}
          />
        );
    }
  };

  // ── Chart cards ─────────────────────────────────────────────────────────────

  const renderSection = (section: StatSection): ReactNode => {
    const field = fieldLabel(section.field);
    const id = `${section.kind}-${section.field}`;
    switch (section.kind) {
      case "category":
        return [
          <PieChartCard
            key={`${id}-donut`}
            title={t("distributionByField", { field })}
            data={translateSlices(section.slices)}
            donut
            centerLabel={section.isList ? t("items") : t("chartValueLabel")}
          />,
          <BarChartCard
            key={`${id}-bar`}
            title={t("byField", { field })}
            data={translateSlices(section.bars)}
          />,
        ];
      case "parentDetail":
        return [
          <PieChartCard
            key={`${id}-donut`}
            title={t("distributionByField", { field })}
            data={translateSlices(section.slices)}
            donut
            centerLabel={t("chartValueLabel")}
          />,
          <BarChartCard
            key={`${id}-details`}
            title={t("topDetailsByField", { count: TOP_N, field })}
            data={section.details.map((d) => ({ name: d.name, value: d.value }))}
            horizontal
          />,
        ];
      case "highCardinality":
        return (
          <BarChartCard
            key={id}
            title={t("topByField", { count: TOP_N, field })}
            data={translateSlices(section.top)}
            horizontal
          />
        );
      case "date":
        return (
          <AreaChartCard
            key={id}
            title={t("overTime", { field, granularity: section.granularity })}
            data={section.series.map((p) => ({
              date: formatDateKey(p.date, section.granularity),
              count: p.count,
            }))}
          />
        );
      case "number": {
        const decade = section.mode === "decade";
        return (
          <BarChartCard
            key={id}
            title={decade ? t("byDecade", { field }) : t("distribution", { field })}
            data={section.bins.map((b) => ({
              name: decade ? t("decadeLabel", { decade: b.name }) : b.name,
              value: b.value,
            }))}
          />
        );
      }
    }
  };

  // ── Page ────────────────────────────────────────────────────────────────────

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
      <div style={TILE_GRID_STYLE}>
        <StatCard label={t("totalDocuments")} value={format.number(docs.length)} />
        {stats.tiles.map(renderTile)}
      </div>

      {docs.length === 0 && (
        <Tile>
          <p>{t("noDocuments")}</p>
        </Tile>
      )}
      {docs.length > 0 && stats.sections.length === 0 && (
        <Tile>
          <p>{t("noChartableMetadata")}</p>
        </Tile>
      )}

      {stats.sections.length > 0 && (
        <div style={CHART_GRID_STYLE}>{stats.sections.map(renderSection)}</div>
      )}
    </div>
  );
}

export function KnowledgeBaseStatsClient({ config }: Props) {
  const t = useTranslations("stats");
  const tc = useTranslations("common");
  const td = useTranslations("documents");
  const locale = useLocale();

  // For custom KBs config.name is set; for seeded KBs use the i18n key.
  const i18nKey = `knowledgeBases.${config.slug}` as Parameters<typeof tc>[0];
  const label = config.name ?? (tc.has(i18nKey) ? tc(i18nKey) : config.slug);

  return (
    <div style={{ padding: "1.5rem", display: "flex", flexDirection: "column", gap: "1rem" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
        <Link href={`/knowledge-bases/${config.slug}`} style={{ textDecoration: "none" }}>
          <Button
            kind="ghost"
            size="sm"
            hasIconOnly
            renderIcon={ChevronLeft}
            iconDescription={td("breadcrumbBack")}
          />
        </Link>
        <div>
          <h2 className="cds--productive-heading-04">
            {t("typeStatsTitle", { label })}
          </h2>
          <p style={{ color: "var(--cds-text-secondary)", fontSize: "0.875rem", marginTop: "0.125rem" }}>
            {t("typeStatsDescription", { label: label.toLocaleLowerCase(locale) })}
          </p>
        </div>
      </div>
      <StatsContent config={config} />
    </div>
  );
}
