import React, { useMemo } from "react";
import { QRCodeSVG } from "qrcode.react";
import { ShieldCheck, ExternalLink, Fingerprint } from "lucide-react";
import {
  buildGuillocheSvgPath,
  deriveVisualProfileFromFingerprint,
  encodeCode128B,
} from "@/utils/signatureSealVisuals";

export interface SignatureSealInfo {
  sealCode?: string;
  signerFingerprint?: string;
  signerName?: string;
  signerRole?: string;
  signerDepartment?: string;
  contentSha256?: string;
  issuedAt?: string;
  documentVersion?: number;
  hmacShort?: string;
}

interface SignatureSealBadgeProps {
  seal?: SignatureSealInfo | null;
  fallbackRef: string;
  department: string;
  roleTier: string;
  signatoryName?: string;
  compact?: boolean;
  interactive?: boolean;
}

/**
 * High-Security Per-User Anti-Copy Signature Seal Badge.
 * Renders:
 *  1) Unique per-user visual security identity (deterministic ink palette, mathematical
 *     guilloche rosette ring, and centered 2-letter signer monogram over EC-H 2D QR).
 *  2) Scannable 1D ISO Code128B serial barcode bound to the server HMAC seal code.
 * Memoized with React.memo to prevent SVG/QR re-renders during unrelated canvas typing.
 */
export const SignatureSealBadge: React.FC<SignatureSealBadgeProps> = React.memo(
  ({
    seal,
    fallbackRef,
    department,
    roleTier,
    signatoryName,
    compact = false,
    interactive = true,
  }) => {
    const effectiveSignerName = seal?.signerName || signatoryName || "Authorized Officer";
    const effectiveFingerprint =
      seal?.signerFingerprint ||
      `FP-PREV-${department}-${roleTier}-${effectiveSignerName}`;
    const effectiveSealCode =
      seal?.sealCode ||
      `PJ-REF-${String(fallbackRef || "DOC")
        .replace(/[^A-Za-z0-9]/g, "")
        .slice(-8)
        .toUpperCase()}`;

    const profile = useMemo(
      () => deriveVisualProfileFromFingerprint(effectiveFingerprint, effectiveSignerName),
      [effectiveFingerprint, effectiveSignerName],
    );

    const guillochePath = useMemo(
      () =>
        buildGuillocheSvgPath(
          profile.guillocheVariant,
          profile.ringNodes,
          profile.phaseAngle,
          46,
        ),
      [profile.guillocheVariant, profile.ringNodes, profile.phaseAngle],
    );

    const code128 = useMemo(
      () => encodeCode128B(effectiveSealCode),
      [effectiveSealCode],
    );

    const verifyUrl = useMemo(() => {
      const origin =
        typeof window !== "undefined" && window.location?.origin
          ? window.location.origin
          : "https://erp.pavingjoss.local";
      return `${origin}/verify/${encodeURIComponent(effectiveSealCode)}`;
    }, [effectiveSealCode]);

    const qrSize = compact ? 52 : 64;

    return (
      <div
        className="w-full rounded-lg border text-left transition-colors"
        style={{
          backgroundColor: profile.palette.surfaceTint,
          borderColor: profile.palette.borderTint,
          padding: compact ? "6px 8px" : "8px 10px",
        }}
      >
        <div className="flex items-center gap-2.5">
          {/* Per-user unique guilloche security frame + EC-H QR + monogram center */}
          <div
            className="relative shrink-0 flex items-center justify-center bg-white rounded-md p-1 border"
            style={{
              width: qrSize + 14,
              height: qrSize + 14,
              borderColor: profile.palette.borderTint,
            }}
          >
            <svg
              viewBox="0 0 100 100"
              className="absolute inset-0 w-full h-full pointer-events-none opacity-35"
              aria-hidden="true"
            >
              <path
                d={guillochePath}
                fill="none"
                stroke={profile.palette.accentRing}
                strokeWidth="1.2"
              />
              <circle
                cx="50"
                cy="50"
                r="47"
                fill="none"
                stroke={profile.palette.primaryInk}
                strokeWidth="0.6"
                strokeDasharray="2 2"
              />
            </svg>
            <QRCodeSVG
              value={verifyUrl}
              size={qrSize}
              level="H"
              fgColor={profile.palette.primaryInk}
              bgColor="#FFFFFF"
              className="relative z-10"
            />
            <span
              className="absolute z-20 flex items-center justify-center rounded-sm font-mono font-bold shadow-xs select-none"
              style={{
                backgroundColor: profile.palette.badgeBg,
                color: profile.palette.badgeText,
                fontSize: compact ? "7px" : "8px",
                width: compact ? "16px" : "18px",
                height: compact ? "14px" : "16px",
                lineHeight: 1,
                border: "1px solid #ffffff",
              }}
              title={`Unique Signer Monogram (${profile.palette.label})`}
            >
              {profile.monogram}
            </span>
          </div>

          {/* Cryptographic Seal Identity & Live Verify Link */}
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-1">
              <div
                className="flex items-center gap-1 text-[9px] font-bold uppercase tracking-wide truncate"
                style={{ color: profile.palette.primaryInk }}
              >
                <ShieldCheck className="w-3 h-3 shrink-0" />
                <span>Verified Seal</span>
              </div>
              {interactive && seal?.sealCode && (
                <a
                  href={`/verify/${encodeURIComponent(seal.sealCode)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="inline-flex items-center gap-0.5 text-[8px] font-mono underline opacity-80 hover:opacity-100 print:hidden shrink-0"
                  style={{ color: profile.palette.primaryInk }}
                  title="Open Document Verification Portal"
                >
                  <span>Verify</span>
                  <ExternalLink className="w-2.5 h-2.5" />
                </a>
              )}
            </div>

            <div className="text-[8.5px] font-mono text-stone-700 truncate mt-0.5 tabular-nums">
              {department} · {seal?.signerRole || roleTier}
            </div>

            <div className="flex items-center gap-1 text-[8px] font-mono text-stone-600 mt-0.5 tabular-nums">
              <Fingerprint className="w-2.5 h-2.5 shrink-0 opacity-70" />
              <span className="truncate">{profile.shortFingerprint}</span>
            </div>

            {seal?.contentSha256 && (
              <div className="text-[7.5px] font-mono text-stone-500 truncate tabular-nums">
                SHA: {seal.contentSha256.slice(0, 12).toUpperCase()}
              </div>
            )}
          </div>
        </div>

        {/* Dual Barcode Strip: Crisp Vector 1D Code128B Serial */}
        <div
          className="mt-1.5 pt-1.5 border-t flex flex-col items-center"
          style={{ borderColor: profile.palette.borderTint }}
        >
          <svg
            viewBox={`0 0 ${code128.totalModules} 22`}
            preserveAspectRatio="none"
            className="w-full h-5 bg-white px-1 py-0.5 rounded-xs"
            role="img"
            aria-label={`Code128 barcode ${code128.encodedText}`}
          >
            {code128.bars.map((bar, idx) => (
              <rect
                key={idx}
                x={bar.x}
                y={0}
                width={bar.width}
                height={22}
                fill={profile.palette.primaryInk}
              />
            ))}
          </svg>
          <div
            className="mt-0.5 flex items-center justify-between w-full text-[7.5px] font-mono font-semibold tracking-wider tabular-nums"
            style={{ color: profile.palette.primaryInk }}
          >
            <span>{code128.encodedText}</span>
            <span className="opacity-70">{profile.palette.label}</span>
          </div>
        </div>
      </div>
    );
  },
);

SignatureSealBadge.displayName = "SignatureSealBadge";
