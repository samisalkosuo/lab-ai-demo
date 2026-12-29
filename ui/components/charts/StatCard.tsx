import { Tile } from "@carbon/react";

interface StatCardProps {
  label: string;
  value: string | number;
  sub?: string;
}

export function StatCard({ label, value, sub }: StatCardProps) {
  return (
    <Tile>
      <p className="cds--label">{label}</p>
      <p className="cds--productive-heading-04" style={{ fontVariantNumeric: "tabular-nums" }}>
        {value}
      </p>
      {sub && <p className="cds--helper-text">{sub}</p>}
    </Tile>
  );
}
