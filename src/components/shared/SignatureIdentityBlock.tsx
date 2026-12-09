import React from "react";
import { cn } from "@/utils/format";

export interface SignatureIdentityBlockProps {
  name: string;
  departmentLevel: string;
  compact?: boolean;
  align?: "center" | "left" | "right";
  withTopBorder?: boolean;
  timestamp?: string | null;
  className?: string;
}

/**
 * Standardized document signature identity block:
 * Line 1: Full User Name (bold, larger text)
 * Line 2: Department + Level (Title Case e.g. "Engineering Manager", smaller text)
 */
export const SignatureIdentityBlock: React.FC<SignatureIdentityBlockProps> = ({
  name,
  departmentLevel,
  compact = false,
  align = "center",
  withTopBorder = true,
  timestamp,
  className,
}) => {
  const alignCls =
    align === "left"
      ? "text-left"
      : align === "right"
        ? "text-right"
        : "text-center";

  return (
    <div
      className={cn(
        withTopBorder && "border-t border-stone-200 pt-1.5 mt-1",
        alignCls,
        "normal-case",
        className,
      )}
    >
      <div
        className={cn(
          compact ? "text-[12px]" : "text-[13px]",
          "font-bold text-stone-900 leading-tight normal-case tracking-normal break-words",
        )}
      >
        {name}
      </div>
      <div
        className={cn(
          compact ? "text-[9.5px]" : "text-[10px]",
          "font-medium text-stone-600 leading-tight mt-0.5 normal-case tracking-normal break-words",
        )}
      >
        {departmentLevel}
      </div>
      {timestamp && (
        <div className="text-[8px] font-mono text-stone-400 leading-tight mt-0.5 normal-case">
          {timestamp}
        </div>
      )}
    </div>
  );
};
