import React, { memo } from "react";
import { cn } from "@/utils/format";
import { Badge } from "@/components/ui/Badge";

export interface ConfidentialBadgeProps {
  className?: string;
  size?: "xs" | "sm" | "md";
}

/**
 * Standard Confidential Financial Censorship Badge.
 * Displayed when an unauthorized role inspects a document containing proprietary prices, totals, or margins.
 */
export const ConfidentialBadge = memo(function ConfidentialBadge({
  className,
  size = "xs",
}: ConfidentialBadgeProps) {
  const mappedSize = size === "md" ? "md" : "sm";

  return (
    <Badge
      variant="danger"
      size={mappedSize}
      className={cn(
        "font-black tracking-wider shadow-2xs",
        size === "xs" && "px-1.5 py-0.5 text-[9.5px] rounded-md",
        className,
      )}
      title="Access Restricted: Confidential Financial Information"
    >
      CONFIDENTIAL
    </Badge>
  );
});

export default ConfidentialBadge;
