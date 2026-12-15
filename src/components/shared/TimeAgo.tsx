import React, { memo, useMemo } from "react";
import { useMinuteBucket } from "@/hooks/useNow";

interface TimeAgoProps {
  timestamp: string | number | Date | null | undefined;
  className?: string;
  fallback?: string;
}

function parseTimestampMs(ts: string | number | Date | null | undefined): number | null {
  if (ts === null || ts === undefined || ts === "") return null;
  if (typeof ts === "number") return Number.isFinite(ts) ? ts : null;
  if (ts instanceof Date) {
    const t = ts.getTime();
    return Number.isFinite(t) ? t : null;
  }
  const parsed = Date.parse(String(ts));
  return Number.isFinite(parsed) ? parsed : null;
}

function formatRelativeLabel(diffMs: number): string {
  const absSec = Math.max(0, Math.floor(Math.abs(diffMs) / 1000));
  if (absSec < 60) return "just now";
  const mins = Math.floor(absSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  return `${months}mo ago`;
}

export const TimeAgo = memo(function TimeAgo({
  timestamp,
  className,
  fallback = "-",
}: TimeAgoProps) {
  const minuteBucket = useMinuteBucket();

  const label = useMemo(() => {
    const ms = parseTimestampMs(timestamp);
    if (ms === null) return fallback;
    const approxNowMs = minuteBucket * 60_000;
    return formatRelativeLabel(approxNowMs - ms);
  }, [timestamp, minuteBucket, fallback]);

  return <span className={className}>{label}</span>;
});
