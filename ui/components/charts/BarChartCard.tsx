"use client";

import { useTranslations } from "next-intl";
import { Tile } from "@carbon/react";
import { SimpleBarChart } from "@carbon/charts-react";
import { ScaleTypes, type BarChartOptions } from "@carbon/charts";
import { useTheme } from "@/lib/context/ThemeContext";

/** Chart height (px) for vertical bars and the minimum for horizontal bars. */
const BASE_HEIGHT_PX = 280;
/** Height added per bar in horizontal mode, so long Top N lists stay readable. */
const HORIZONTAL_BAR_HEIGHT_PX = 32;
/** Space (px) for the horizontal chart's value axis and padding. */
const HORIZONTAL_AXIS_HEIGHT_PX = 64;

interface BarChartCardProps {
  title: string;
  data: Array<{ name: string; value: number }>;
  /** Tooltip series name. Defaults to the translated "Count". */
  valueLabel?: string;
  /**
   * Draw horizontal bars (labels on the left, values on the bottom) and grow
   * the chart height with the number of bars. Defaults to `false` (vertical).
   */
  horizontal?: boolean;
}

export function BarChartCard({
  title,
  data,
  valueLabel,
  horizontal = false,
}: BarChartCardProps) {
  const t = useTranslations("stats");
  const { theme } = useTheme();
  const seriesLabel = valueLabel ?? t("chartCountLabel");

  // Carbon draws the first label of a horizontal chart at the bottom. Reverse the
  // data so the first item (the largest in a Top N list) is shown at the top.
  const ordered = horizontal ? [...data].reverse() : data;
  const chartData = ordered.map((d) => ({
    group: seriesLabel,
    key: d.name,
    value: d.value,
  }));

  const height = horizontal
    ? Math.max(
        BASE_HEIGHT_PX,
        chartData.length * HORIZONTAL_BAR_HEIGHT_PX + HORIZONTAL_AXIS_HEIGHT_PX,
      )
    : BASE_HEIGHT_PX;

  const options: BarChartOptions = {
    theme,
    axes: horizontal
      ? {
          left: {
            mapsTo: "key",
            scaleType: ScaleTypes.LABELS,
          },
          bottom: {
            mapsTo: "value",
          },
        }
      : {
          left: {
            mapsTo: "value",
          },
          bottom: {
            mapsTo: "key",
            scaleType: ScaleTypes.LABELS,
          },
        },
    height: `${height}px`,
    legend: {
      enabled: false,
    },
    toolbar: {
      enabled: false,
    },
    resizable: true,
  };

  return (
    <Tile>
      <h3 className="cds--productive-heading-02" style={{ marginBottom: "1rem" }}>
        {title}
      </h3>
      {chartData.length > 0 ? (
        <SimpleBarChart data={chartData} options={options} />
      ) : null}
    </Tile>
  );
}
