"use client";

import { useEffect, useState } from "react";

/** Live mm:ss until `until` (ISO). Shows `doneText` at zero. */
export function Countdown({ until, doneText = "0:00", className }: { until: string; doneText?: string; className?: string }) {
  const end = new Date(until).getTime();
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setLeft(Math.max(0, end - Date.now()));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [end]);
  if (left === null) return <span className={className}>…</span>;
  if (left === 0) return <span className={className}>{doneText}</span>;
  const s = Math.ceil(left / 1000);
  return (
    <span className={`tabular-nums ${className ?? ""}`}>
      {Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}
    </span>
  );
}
