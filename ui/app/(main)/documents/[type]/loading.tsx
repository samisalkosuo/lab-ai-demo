import { SkeletonPlaceholder, SkeletonText } from "@carbon/react";

export default function Loading() {
  return (
    <div style={{ padding: "1.5rem", display: "flex", flexDirection: "column", gap: "1rem" }}>
      <div style={{ width: "12rem" }}><SkeletonText /></div>
      <div style={{ width: "100%" }}><SkeletonText /></div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(15rem, 1fr))", gap: "1rem" }}>
        {Array.from({ length: 9 }).map((_, i) => (
          <SkeletonPlaceholder key={i} style={{ height: "10rem", width: "100%" }} />
        ))}
      </div>
    </div>
  );
}
