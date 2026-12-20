import React, { useEffect, useRef } from "react";
import { cn } from "@/utils/format";
import { cleanBoldMarkdown } from "@/features/workspace/components/workspace/studio/studioConfig";

export interface InlineTextProps {
  value: string;
  onChange: (v: string) => void;
  className?: string;
  placeholder?: string;
  editable: boolean;
  multiline?: boolean;
  onEnter?: () => void;
  style?: React.CSSProperties;
  onFocus?: () => void;
  onBlur?: () => void;
}

/** Single-line inline input that blends into the document canvas. */
export const InlineInput = React.memo(function InlineInput({
  value,
  onChange,
  className,
  placeholder,
  editable,
  onEnter,
  style,
  onFocus,
  onBlur,
}: InlineTextProps) {
  const cleanVal = cleanBoldMarkdown(value || "");

  if (!editable) {
    if (!cleanVal) return null;
    return (
      <span style={style} className={cn("block w-full", className)}>
        {cleanVal}
      </span>
    );
  }
  return (
    <input
      type="text"
      value={cleanVal}
      placeholder={placeholder}
      onChange={(e) => onChange(cleanBoldMarkdown(e.target.value))}
      onKeyDown={(e) => {
        if (e.key === "Enter" && onEnter) {
          e.preventDefault();
          onEnter();
        }
        e.stopPropagation();
      }}
      onFocus={() => {
        if (onFocus) onFocus();
      }}
      onBlur={() => {
        if (onBlur) onBlur();
      }}
      onMouseDown={(e) => {
        if (onFocus) onFocus();
        e.stopPropagation();
      }}
      onClick={(e) => e.stopPropagation()}
      style={style}
      className={cn(
        "bg-transparent outline-none w-full p-0 m-0 border-0 rounded-sm transition-colors leading-inherit",
        "hover:bg-stone-100/70 focus:bg-stone-100/90 focus:ring-1 focus:ring-stone-400/60",
        className
      )}
    />
  );
});

/** Auto-growing textarea for paragraph blocks that expands to exact content height while matching static preview typography. */
export const InlineTextarea = React.memo(function InlineTextarea({
  value,
  onChange,
  className,
  placeholder,
  editable,
  style,
  onFocus,
}: InlineTextProps) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const cleanVal = cleanBoldMarkdown(value || "");

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const adjustHeight = () => {
      el.style.height = "auto";
      el.style.height = `${Math.max(el.scrollHeight, 19)}px`;
    };

    adjustHeight();

    const parent = el.parentElement;
    if (!parent || typeof ResizeObserver === "undefined") return;

    const ro = new ResizeObserver(() => {
      adjustHeight();
    });
    ro.observe(parent);

    return () => ro.disconnect();
  }, [cleanVal, editable, style]);

  if (!editable) {
    return (
      <div style={style} className={cn("whitespace-pre-line w-full", className)}>
        {cleanVal}
      </div>
    );
  }
  return (
    <textarea
      ref={ref}
      value={cleanVal}
      placeholder={placeholder}
      rows={1}
      onChange={(e) => onChange(cleanBoldMarkdown(e.target.value))}
      onKeyDown={(e) => e.stopPropagation()}
      onFocus={() => {
        if (onFocus) onFocus();
      }}
      onMouseDown={(e) => {
        if (onFocus) onFocus();
        e.stopPropagation();
      }}
      onClick={(e) => e.stopPropagation()}
      style={style}
      className={cn(
        "bg-transparent outline-none w-full p-0 m-0 border-0 resize-none overflow-hidden rounded-sm transition-colors",
        "hover:bg-stone-100/70 focus:bg-stone-100/90 focus:ring-1 focus:ring-stone-400/60",
        className
      )}
    />
  );
});

export const BlockHeightTracker = React.memo(function BlockHeightTracker({
  blockId,
  enabled,
  onHeight,
  children,
}: {
  blockId: string;
  enabled: boolean;
  onHeight: (blockId: string, heightPx: number) => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled || typeof ResizeObserver === "undefined") return;
    const initialH = Math.round(el.getBoundingClientRect().height);
    if (initialH > 0) onHeight(blockId, initialH);
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const h = Math.round(entry.contentRect.height);
        if (h > 0) onHeight(blockId, h);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [blockId, enabled, onHeight]);

  return <div ref={ref}>{children}</div>;
});
