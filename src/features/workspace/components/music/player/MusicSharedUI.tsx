import React, { useEffect, useState, memo } from "react";
import { Globe, Lock, Shield, Music2 } from "lucide-react";
import { cn } from "@/utils/format";
import type { MusicPrivacyMode } from "@/features/workspace/components/music/musicTypes";

export const PrivacyIcon = memo(function PrivacyIcon({
  mode,
  className,
}: {
  mode: MusicPrivacyMode;
  className?: string;
}) {
  if (mode === "PUBLIC") return <Globe className={className} />;
  if (mode === "PUBLIC_PASSWORD") return <Lock className={className} />;
  return <Shield className={className} />;
});

export const TrackThumbnail = memo(function TrackThumbnail({
  src,
  alt,
  size = "md",
  className,
}: {
  src?: string | null;
  alt: string;
  size?: "sm" | "md" | "hero";
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const boxClass =
    size === "hero"
      ? "w-12 h-12 sm:w-14 sm:h-14 rounded-xl"
      : size === "sm"
        ? "w-7 h-7 rounded-lg"
        : "w-11 h-11 rounded-xl";

  if (!src || failed) {
    return (
      <div
        className={cn(
          boxClass,
          "bg-stone-100 dark:bg-stone-800 border border-stone-200/80 dark:border-stone-700 flex items-center justify-center text-stone-400 shrink-0 select-none",
          className,
        )}
      >
        <Music2 className={size === "hero" ? "w-5 h-5" : "w-3.5 h-3.5"} />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={cn(
        boxClass,
        "object-cover border border-stone-200/80 dark:border-stone-700 shrink-0 bg-stone-100 select-none",
        className,
      )}
    />
  );
});
