import React from "react";
import { QRCodeSVG } from "qrcode.react";
import { cn } from "@/utils/format";
import { useQrSigStamp } from "@/utils/signatureIdentity";

export interface QrSigBadgeProps {
  docType: string;
  docId: string;
  docRef?: string;
  slot?: string;
  signerIdentifier?: string | null;
  issuedAt?: string | null;
  fallbackValue?: string;
  size?: number;
  enabled?: boolean;
  className?: string;
}

export const QrSigBadge: React.FC<QrSigBadgeProps> = ({
  docType,
  docId,
  docRef,
  slot,
  signerIdentifier,
  issuedAt,
  fallbackValue,
  size = 38,
  enabled = true,
  className,
}) => {
  const { stamp } = useQrSigStamp({
    docType,
    docId,
    docRef,
    slot,
    signerIdentifier,
    issuedAt,
    enabled,
  });

  const qrValue =
    stamp?.token ||
    fallbackValue ||
    `https://fhtbs-erp.shared/doc/${docRef || docId}`;

  return (
    <QRCodeSVG
      value={qrValue}
      size={size}
      level="M"
      fgColor="#000000"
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
  title?: string;
  subtitle?: string;
  fallbackValue?: string;
  compact?: boolean;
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
  title = "Verified e-Sign",
  subtitle,
  fallbackValue,
  compact = false,
  enabled = true,
  className,
}) => {
  const { stamp } = useQrSigStamp({
    docType,
    docId,
    docRef,
    slot,
    signerIdentifier,
    issuedAt,
    enabled,
  });

  const qrValue =
    stamp?.token ||
    fallbackValue ||
    `https://fhtbs-erp.shared/doc/${docRef || docId}`;

  const kidShort = stamp?.signer?.kid
    ? stamp.signer.kid.replace(/^qrsig-/, "")
    : subtitle || "Ed25519 QRSig";

  return (
    <div
      className={cn(
        "inline-flex items-center gap-2 border border-emerald-200 bg-emerald-50/70 rounded-lg",
        compact ? "px-2 py-1" : "px-2.5 py-1.5",
        className,
      )}
    >
      <div className="bg-white p-0.5 rounded-xs border border-stone-200 shrink-0 flex items-center justify-center">
        <QRCodeSVG
          value={qrValue}
          size={compact ? 32 : 38}
          level="M"
          fgColor="#000000"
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
