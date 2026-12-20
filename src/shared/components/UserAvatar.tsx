import React, { useEffect, useState } from "react";
import { cn, getInitials } from "@/utils/format";

export type UserAvatarSize = "xs" | "sm" | "md" | "lg" | "xl" | "2xl";
export type UserAvatarRounded = "full" | "lg" | "xl" | "2xl";

const SIZE_CLASSES: Record<UserAvatarSize, string> = {
  xs: "w-5 h-5 text-[8.5px]",
  sm: "w-7 h-7 text-[10px]",
  md: "w-9 h-9 text-xs",
  lg: "w-11 h-11 text-sm",
  xl: "w-14 h-14 text-base",
  "2xl": "w-16 h-16 text-lg",
};

const ROUNDED_CLASSES: Record<UserAvatarRounded, string> = {
  full: "rounded-full",
  lg: "rounded-lg",
  xl: "rounded-xl",
  "2xl": "rounded-2xl",
};

export interface UserAvatarProps {
  src?: string | null;
  name?: string | null;
  username?: string | null;
  size?: UserAvatarSize;
  rounded?: UserAvatarRounded;
  className?: string;
  fallbackClassName?: string;
  imgClassName?: string;
  alt?: string;
}

export const UserAvatar: React.FC<UserAvatarProps> = React.memo(function UserAvatar({
  src,
  name,
  username,
  size = "md",
  rounded = "full",
  className,
  fallbackClassName,
  imgClassName,
  alt,
}) {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [src]);

  const displayLabel = name || username || "User";
  const initials = getInitials(displayLabel);
  const cleanSrc = typeof src === "string" && src.trim().length > 0 ? src.trim() : null;
  const showImage = Boolean(cleanSrc && !imgError);

  return (
    <div
      className={cn(
        "relative shrink-0 overflow-hidden select-none flex items-center justify-center font-bold border",
        SIZE_CLASSES[size],
        ROUNDED_CLASSES[rounded],
        showImage
          ? "bg-stone-100 border-stone-200/80"
          : fallbackClassName || "bg-stone-200/60 border-stone-300/70 text-stone-700",
        className,
      )}
    >
      {showImage ? (
        <img
          src={cleanSrc!}
          alt={alt || `${displayLabel} profile photo`}
          onError={() => setImgError(true)}
          className={cn("w-full h-full object-cover", imgClassName)}
          loading="lazy"
          decoding="async"
        />
      ) : (
        <span className="leading-none tracking-tight">{initials}</span>
      )}
    </div>
  );
});
