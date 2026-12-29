"use client";

import { Tile } from "@carbon/react";
import { DonutChart, PieChart } from "@carbon/charts-react";
import type { DonutChartOptions, PieChartOptions } from "@carbon/charts";
import { useTheme } from "@/lib/context/ThemeContext";

interface PieChartCardProps {
  title: string;
  data: Array<{ name: string; value: number }>;
  /** Render a donut instead of a pie. Defaults to `false`. */
  donut?: boolean;
  /** Text under the total in the donut centre (already translated). Only used when `donut` is true. */
  centerLabel?: string;
}

export function PieChartCard({
  title,
  data,
  donut = false,
  centerLabel,
}: PieChartCardProps) {
  const { theme } = useTheme();
  const chartData = data.map((d) => ({
    group: d.name,
    value: d.value,
  }));

  const options: PieChartOptions = {
    theme,
    height: "280px",
    resizable: true,
    toolbar: {
      enabled: false,
    },
    pie: {
      alignment: "center",
    },
  };

  const donutOptions: DonutChartOptions = {
    ...options,
    donut: {
      alignment: "center",
      center: centerLabel ? { label: centerLabel } : undefined,
    },
  };

  return (
    <Tile>
      <h3 className="cds--productive-heading-02" style={{ marginBottom: "1rem" }}>
        {title}
      </h3>
      {chartData.length > 0 ? (
        donut ? (
          <DonutChart data={chartData} options={donutOptions} />
        ) : (
          <PieChart data={chartData} options={options} />
        )
      ) : null}
    </Tile>
  );
}
