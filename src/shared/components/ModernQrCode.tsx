import React, { useMemo } from "react";
import { buildModernQrModel, MODERN_QR_GEOMETRY } from "@/utils/modernQrEngine";

export interface ModernQrCodeProps extends React.SVGProps<SVGSVGElement> {
  value: string;
  size?: number;
  fgColor?: string;
  bgColor?: string;
  errorCorrectionLevel?: "L" | "M" | "Q" | "H";
  margin?: number;
  moduleSize?: number;
  moduleRadius?: number;
  className?: string;
}

/**
 * Modern Elegant QR Code React Component
 * Renders thick smooth-corner squircle data modules with curved finder eyes and rounded pupils.
 */
export const ModernQrCode: React.FC<ModernQrCodeProps> = ({
  value,
  size = 38,
  fgColor = "#000000",
  bgColor = "transparent",
  errorCorrectionLevel = "L",
  margin = 1,
  moduleSize = MODERN_QR_GEOMETRY.moduleSize,
  moduleRadius = MODERN_QR_GEOMETRY.moduleRadius,
  className,
  style,
  ...rest
}) => {
  const model = useMemo(() => {
    try {
      return buildModernQrModel(value, {
        errorCorrectionLevel,
        margin,
        moduleSize,
        moduleRadius,
      });
    } catch (err) {
      console.warn("[ModernQrCode] Build model warning:", err);
      return null;
    }
  }, [value, errorCorrectionLevel, margin, moduleSize, moduleRadius]);

  if (!model) {
    return (
      <div
        style={{ width: size, height: size }}
        className="bg-stone-100 rounded flex items-center justify-center text-[8px] font-mono text-stone-400"
      >
        QR
      </div>
    );
  }

  const { totalSize, finders, dots } = model;
  const inset = (1 - moduleSize) / 2;

  return (
    <svg
      viewBox={`0 0 ${totalSize} ${totalSize}`}
      width={size}
      height={size}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      style={{
        display: "block",
        shapeRendering: "geometricPrecision",
        ...style,
      }}
      {...rest}
    >
      {/* Optional solid background */}
      {bgColor && bgColor !== "transparent" && (
        <rect
          x="0"
          y="0"
          width={totalSize}
          height={totalSize}
          rx={Math.max(1, totalSize * 0.06)}
          fill={bgColor}
        />
      )}

      {/* 3 Modern Curved Finder Eyes */}
      {finders.map((f, i) => (
        <g key={`finder-${i}`}>
          {/* Outer Curved Squircle Frame */}
          <rect
            x={f.x + 0.5}
            y={f.y + 0.5}
            width={f.size - 1}
            height={f.size - 1}
            rx={MODERN_QR_GEOMETRY.finderOuterStrokeRx}
            ry={MODERN_QR_GEOMETRY.finderOuterStrokeRx}
            fill="none"
            stroke={fgColor}
            strokeWidth={MODERN_QR_GEOMETRY.finderOuterStrokeWidth}
            strokeLinejoin="round"
          />
          {/* Inner Smooth Rounded Pupil */}
          <rect
            x={f.x + 2}
            y={f.y + 2}
            width={MODERN_QR_GEOMETRY.finderPupilSize}
            height={MODERN_QR_GEOMETRY.finderPupilSize}
            rx={MODERN_QR_GEOMETRY.finderPupilRadius}
            ry={MODERN_QR_GEOMETRY.finderPupilRadius}
            fill={fgColor}
          />
        </g>
      ))}

      {/* Thick Smooth-Corner Squircle Data Modules */}
      {dots.map((d, i) => (
        <rect
          key={`mod-${i}`}
          x={d.x + inset}
          y={d.y + inset}
          width={moduleSize}
          height={moduleSize}
          rx={moduleRadius}
          ry={moduleRadius}
          fill={fgColor}
        />
      ))}
    </svg>
  );
};
