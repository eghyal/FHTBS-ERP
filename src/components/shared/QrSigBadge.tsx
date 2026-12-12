import React from "react";
import { cn } from "@/utils/format";
import { useQrSigStamp } from "@/utils/signatureIdentity";
import { ModernQrCode } from "./ModernQrCode";
import { formatAnonymousQrSigCode } from "@/utils/sealFormatting";

export interface QrSigBadgeProps {
  docType: string;
  docId: string;
  docRef?: string;
  slot?: string;
  signerIdentifier?: string | null;
  issuedAt?: string | null;
  token?: string | null;
  fallbackValue?: string;
  size?: number;
  fgColor?: string;
  bgColor?: string;
  enabled?: boolean;
  className?: string;
}

export function resolveQrSigCodeValue(
  token?: string | null,
  shortUrl?: string | null,
  fallbackValue?: string,
  docRefOrId?: string,
): string {
  if (shortUrl) return shortUrl;
  if (token && token.startsWith("QRSIG1.")) {
    const parts = token.split(".");
    const sigPart = parts[2] || parts[1] || token;
    const clean = sigPart.replace(/[^A-Za-z0-9]/g, "").slice(0, 10).toUpperCase();
    return `https://fhtbs-erp.shared/v/SIG-${clean || "VERIFIED"}`;
  }
  if (fallbackValue) return fallbackValue;
  if (docRefOrId) return `https://fhtbs-erp.shared/doc/${encodeURIComponent(docRefOrId)}`;
  return "https://fhtbs-erp.shared";
}

export const QrSigBadge: React.FC<QrSigBadgeProps> = ({
  docType,
  docId,
  docRef,
  slot,
  signerIdentifier,
  issuedAt,
  token,
  fallbackValue,
  size = 38,
  fgColor = "#000000",
  bgColor = "#FFFFFF",
  enabled = true,
  className,
}) => {
  const hasCanonicalToken = Boolean(token && token.startsWith("QRSIG1."));
  const { stamp } = useQrSigStamp({
    docType,
    docId,
    docRef,
    slot,
    signerIdentifier,
    issuedAt,
    enabled: enabled && !hasCanonicalToken,
  });

  const effectiveToken = hasCanonicalToken ? token : stamp?.token;
  const effectiveShortUrl = stamp?.shortUrl;
  const qrValue = resolveQrSigCodeValue(
    effectiveToken,
    effectiveShortUrl,
    fallbackValue,
    docRef || docId,
  );

  return (
    <ModernQrCode
      value={qrValue}
      size={size}
      fgColor={fgColor}
      bgColor={bgColor}
      errorCorrectionLevel="L"
      className={className}
    />
  );
};

export interface QrSigStampCardProps {
  docType: string;
  docId: string;
  docRef?: string;
  slot?: string;
  signerIdentifier?: string | null;
  issuedAt?: string | null;
  token?: string | null;
  kidOverride?: string | null;
  title?: string;
  subtitle?: string;
  fallbackValue?: string;
  compact?: boolean;
  qrSize?: number;
  enabled?: boolean;
  className?: string;
}

export const QrSigStampCard: React.FC<QrSigStampCardProps> = ({
  docType,
  docId,
  docRef,
  slot,
  signerIdentifier,
  issuedAt,
  token,
  kidOverride,
  title = "Verified e-Sign",
  subtitle,
  fallbackValue,
  compact = false,
  qrSize,
  enabled = true,
  className,
}) => {
  const hasCanonicalToken = Boolean(token && token.startsWith("QRSIG1."));
  const { stamp } = useQrSigStamp({
    docType,
    docId,
    docRef,
    slot,
    signerIdentifier,
    issuedAt,
    enabled: enabled && !hasCanonicalToken,
  });

  const effectiveToken = hasCanonicalToken ? token : stamp?.token;
  const effectiveShortUrl = stamp?.shortUrl;
  const qrValue = resolveQrSigCodeValue(
    effectiveToken,
    effectiveShortUrl,
    fallbackValue,
    docRef || docId,
  );

  const effectiveKid = kidOverride || stamp?.signer?.kid;
  const kidShort = subtitle
    ? subtitle
    : formatAnonymousQrSigCode(effectiveKid);

  const resolvedQrSize = qrSize ?? (compact ? 32 : 38);

  return (
    <div
      className={cn(
        "inline-flex items-center gap-2 border border-emerald-200 bg-emerald-50/70 rounded-lg max-w-full overflow-hidden",
        compact ? "px-2 py-1" : "px-2.5 py-1.5",
        className,
      )}
    >
      <div className="bg-white p-0.5 rounded-xs border border-stone-200 shrink-0 flex items-center justify-center">
        <ModernQrCode
          value={qrValue}
          size={resolvedQrSize}
          fgColor="#000000"
          bgColor="#FFFFFF"
          errorCorrectionLevel="L"
        />
      </div>
      <div className="text-left min-w-0">
        <div
          className={cn(
            compact ? "text-[8.5px]" : "text-[9px]",
            "font-black text-emerald-900 uppercase leading-none mb-0.5 truncate",
          )}
        >
          {title}
        </div>
        <div
          className={cn(
            compact ? "text-[7.5px]" : "text-[8px]",
            "font-mono text-emerald-700 leading-none truncate",
          )}
        >
          {kidShort}
        </div>
      </div>
    </div>
  );
};
