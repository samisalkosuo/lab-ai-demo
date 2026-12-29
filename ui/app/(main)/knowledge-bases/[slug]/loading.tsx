import { SkeletonPlaceholder, SkeletonText } from "@carbon/react";

export default function Loading() {
  return (
    <div style={{ padding: "1.5rem", display: "flex", flexDirection: "column", gap: "1.5rem" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ width: "12rem" }}><SkeletonText /></div>
        <div style={{ width: "7rem" }}><SkeletonText /></div>
      </div>
      <div style={{ display: "flex", gap: "0.75rem" }}>
        <div style={{ flex: 1 }}><SkeletonText /></div>
        <div style={{ width: "8rem" }}><SkeletonText /></div>
        <div style={{ width: "8rem" }}><SkeletonText /></div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(15rem, 1fr))", gap: "1rem" }}>
        {Array.from({ length: 6 }).map((_, i) => (
          <SkeletonPlaceholder key={i} style={{ height: "12rem", width: "100%" }} />
        ))}
      </div>
    </div>
  );
}
