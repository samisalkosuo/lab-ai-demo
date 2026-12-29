"use client";

import { useTranslations } from "next-intl";
import { Tile } from "@carbon/react";
import { AreaChart } from "@carbon/charts-react";
import { ScaleTypes, type AreaChartOptions } from "@carbon/charts";
import { useTheme } from "@/lib/context/ThemeContext";

interface AreaChartCardProps {
  title: string;
  data: Array<{ date: string; count: number }>;
  /** Tooltip series name. Defaults to the translated "Documents". */
  valueLabel?: string;
}

export function AreaChartCard({ title, data, valueLabel }: AreaChartCardProps) {
  const t = useTranslations("stats");
  const { theme } = useTheme();
  const seriesLabel = valueLabel ?? t("chartValueLabel");

  const chartData = data.map((d) => ({
    group: seriesLabel,
    date: d.date,
    value: d.count,
  }));

  const options: AreaChartOptions = {
    theme,
    axes: {
      bottom: {
        mapsTo: "date",
        scaleType: ScaleTypes.LABELS,
      },
      left: {
        mapsTo: "value",
      },
    },
    height: "280px",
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
        <AreaChart data={chartData} options={options} />
      ) : null}
    </Tile>
  );
}
