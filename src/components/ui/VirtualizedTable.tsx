import React, { useRef } from "react";
import { useVirtualizer, type VirtualItem } from "@tanstack/react-virtual";

export interface UseVirtualTableOptions {
  count: number;
  estimateSize?: number;
  overscan?: number;
  threshold?: number;
}

export interface UseVirtualTableResult {
  scrollRef: React.RefObject<HTMLDivElement | null>;
  isVirtualized: boolean;
  virtualItems: VirtualItem[];
  paddingTop: number;
  paddingBottom: number;
  totalSize: number;
}

/**
 * Windowed table row virtualizer for HTML <table> layouts.
 * Below `threshold` rows, renders directly with zero virtualizer overhead
 * and preserves intrinsic page height. Above `threshold` rows, renders
 * inside a bounded scroll container with spacer <tr> padding so column
 * alignment and sticky <thead> remain identical.
 */
export function useVirtualTableRows({
  count,
  estimateSize = 56,
  overscan = 8,
  threshold = 40,
}: UseVirtualTableOptions): UseVirtualTableResult {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const isVirtualized = count > threshold;

  const virtualizer = useVirtualizer({
    count: isVirtualized ? count : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => estimateSize,
    overscan,
  });

  if (!isVirtualized) {
    return {
      scrollRef,
      isVirtualized: false,
      virtualItems: [],
      paddingTop: 0,
      paddingBottom: 0,
      totalSize: 0,
    };
  }

  const virtualItems = virtualizer.getVirtualItems();
  const totalSize = virtualizer.getTotalSize();
  const paddingTop = virtualItems.length > 0 ? virtualItems[0].start : 0;
  const paddingBottom =
    virtualItems.length > 0
      ? Math.max(0, totalSize - virtualItems[virtualItems.length - 1].end)
      : 0;

  return {
    scrollRef,
    isVirtualized: true,
    virtualItems,
    paddingTop,
    paddingBottom,
    totalSize,
  };
}

export function VirtualSpacerRow({
  height,
  colSpan,
}: {
  height: number;
  colSpan: number;
}) {
  if (height <= 0) return null;
  return (
    <tr aria-hidden="true">
      <td
        colSpan={colSpan}
        style={{ height: `${height}px`, padding: 0, border: 0 }}
      />
    </tr>
  );
}
