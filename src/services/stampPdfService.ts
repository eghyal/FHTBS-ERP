import {
  PDFDocument,
  PDFFont,
  StandardFonts,
  rgb,
  pushGraphicsState,
  popGraphicsState,
  translate,
  rotateDegrees,
  scale,
} from "pdf-lib";
import { renderModernQrPngBuffer } from "./modernQrPngService.ts";
import { deriveShortVerificationCode } from "../utils/qrSignature.ts";
import {
  formatAnonymousQrSigCode,
  resolveSealInkPalette,
} from "../utils/sealFormatting.ts";
import {
  doesPlacementApplyToPage,
  hasDynamicTokens,
  resolveStampTokens,
  type StampPlacementBase,
} from "../utils/stampPlacementUtils.ts";

export type StampPlacement = StampPlacementBase;

export interface FlattenStampedPdfOptions {
  sourcePdfBuffer: Buffer;
  placements: StampPlacement[];
  mode: "DIRECT" | "DRAFT" | "APPROVED";
  documentCode?: string;
  actorName?: string | null;
  qrsigToken?: string | null;
  qrsigKid?: string | null;
  approverName?: string | null;
  approverRole?: string | null;
  approvedAt?: string | null;
}

function decodePngDataUrl(dataUrl: string): Buffer | null {
  if (!dataUrl || typeof dataUrl !== "string") return null;
  const match = dataUrl.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return null;
  try {
    return Buffer.from(match[1], "base64");
  } catch {
    return null;
  }
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function fitTextToWidth(text: string, font: PDFFont, size: number, maxWidth: number): string {
  if (!text || maxWidth <= 4) return "";
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && font.widthOfTextAtSize(cut + "…", size) > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return cut.length > 1 ? cut + "…" : "";
}

const DRAFT_SLATE_INK = {
  hex: "#64748B",
  r01: 100 / 255,
  g01: 116 / 255,
  b01: 139 / 255,
};

/**
 * Generates a vector-accurate stamped PDF using pdf-lib.
 * - Preserves original PDF pages, fonts, vectors, and dimensions.
 * - Respects hidden flag, granular page targets (SINGLE/ALL/RANGE/ODD/EVEN),
 *   dynamic token substitution ({DATE}, {TIME}, {PAGE}, {TOTAL_PAGES}, {DOC_CODE}, {USER}),
 *   and single/tiled diagonal watermarks.
 * - Strictly clamps rotated stamps inside page boundaries (zero outframe).
 */
export async function flattenStampedPdfBuffer(
  opts: FlattenStampedPdfOptions,
): Promise<{ buffer: Buffer; pageCount: number }> {
  const pdfDoc = await PDFDocument.load(opts.sourcePdfBuffer, {
    ignoreEncryption: true,
  });
  const pages = pdfDoc.getPages();
  const pageCount = pages.length;

  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await pdfDoc.embedFont(StandardFonts.CourierBold);

  const embeddedPngCache = new Map<string, Awaited<ReturnType<PDFDocument["embedPng"]>>>();

  for (const p of opts.placements) {
    if (p.hidden) continue;
    const imgBuf = decodePngDataUrl(p.imageDataUrl);
    if (!imgBuf) continue;
    if (!embeddedPngCache.has(p.imageDataUrl)) {
      const embedded = await pdfDoc.embedPng(imgBuf);
      embeddedPngCache.set(p.imageDataUrl, embedded);
    }
  }

  const qrPngByInkHex = new Map<string, Awaited<ReturnType<PDFDocument["embedPng"]>>>();
  if (opts.mode === "APPROVED" && opts.qrsigToken) {
    const qrPayloadUrl = deriveShortVerificationCode(opts.qrsigToken).shortUrl;
    const uniqueInkHexes = new Set(
      opts.placements
        .filter((p) => !p.hidden)
        .map((p) => resolveSealInkPalette(p.inkColor).hex),
    );
    for (const inkHex of uniqueInkHexes) {
      try {
        const qrBuf = await renderModernQrPngBuffer(qrPayloadUrl, {
          size: 320,
          margin: 1,
          errorCorrectionLevel: "L",
          fgColor: inkHex,
          bgColor: "#FFFFFF",
        });
        qrPngByInkHex.set(inkHex, await pdfDoc.embedPng(qrBuf));
      } catch (err) {
        console.warn("[StampPdfService] Failed to generate ink-matched QRSig QR PNG:", err);
      }
    }
  }

  const isDraft = opts.mode === "DRAFT";
  const isAuthorizedSeal = opts.mode === "DRAFT" || opts.mode === "APPROVED";
  const now = new Date();

  for (let pageIdx = 0; pageIdx < pageCount; pageIdx++) {
    const page = pages[pageIdx];
    const pageNum = pageIdx + 1;
    const { width: pageW, height: pageH } = page.getSize();

    const activeOnPage = opts.placements.filter((p) =>
      doesPlacementApplyToPage(p, pageNum, pageCount),
    );

    if (activeOnPage.length === 0) continue;

    const tokenCtx = {
      pageNumber: pageNum,
      totalPages: pageCount,
      documentCode: opts.documentCode || "DRAFT",
      actorName: opts.actorName || opts.approverName || "STAFF",
      now,
    };

    for (const p of activeOnPage) {
      const pngImage = embeddedPngCache.get(p.imageDataUrl);
      const deg = Number(p.rotation) || 0;
      const sx = p.flipX ? -1 : 1;
      const sy = p.flipY ? -1 : 1;
      const baseOpacity = clamp(Number(p.opacity) || 0.9, 0.05, 1.0);
      const drawOpacity = isDraft ? Math.min(0.45, baseOpacity * 0.52) : baseOpacity;

      // 1. Tiled Repeating Watermark Overlay (Stirling-PDF style tiled grid)
      if (!isAuthorizedSeal && p.watermarkMeta?.mode === "TILED") {
        const stepX = clamp(Number(p.watermarkMeta.spacingX) || 0.34, 0.16, 0.7) * pageW;
        const stepY = clamp(Number(p.watermarkMeta.spacingY) || 0.24, 0.14, 0.7) * pageH;
        const wmText = p.watermarkMeta.text
          ? resolveStampTokens(p.watermarkMeta.text, tokenCtx).toUpperCase()
          : "";
        const wmInk = resolveSealInkPalette(p.watermarkMeta.color || p.inkColor || "#64748B");
        const fontSize = clamp(Number(p.watermarkMeta.fontSize) || 24, 10, 68);
        const tileW = clamp(Number(p.widthPct) || 0.22, 0.06, 0.5) * pageW;

        for (let gy = stepY * 0.45; gy < pageH; gy += stepY) {
          for (let gx = stepX * 0.45; gx < pageW; gx += stepX) {
            page.pushOperators(
              pushGraphicsState(),
              translate(gx, gy),
              rotateDegrees(-deg),
              scale(sx, sy),
            );
            if (wmText) {
              const tw = fontBold.widthOfTextAtSize(wmText, fontSize);
              page.drawText(wmText, {
                x: -tw / 2,
                y: -fontSize * 0.35,
                size: fontSize,
                font: fontBold,
                color: rgb(wmInk.r01, wmInk.g01, wmInk.b01),
                opacity: clamp(baseOpacity, 0.05, 0.65),
              });
            } else if (pngImage) {
              const imgAspect = pngImage.width / Math.max(1, pngImage.height);
              const drawW = tileW;
              const drawH = drawW / Math.max(0.1, imgAspect);
              page.drawImage(pngImage, {
                x: -drawW / 2,
                y: -drawH / 2,
                width: drawW,
                height: drawH,
                opacity: clamp(baseOpacity, 0.05, 0.65),
              });
            }
            page.pushOperators(popGraphicsState());
          }
        }
        continue;
      }

      const boxW = clamp(Number(p.widthPct) || 0.24, 0.04, 0.92) * pageW;
      const boxH = clamp(Number(p.heightPct) || 0.12, 0.03, 0.92) * pageH;
      const xLeft = clamp(Number(p.xPct) || 0.1, 0, Math.max(0, 1 - boxW / pageW)) * pageW;
      const yTop = clamp(Number(p.yPct) || 0.1, 0, Math.max(0, 1 - boxH / pageH)) * pageH;
      const yBottom = clamp(pageH - yTop - boxH, 2, Math.max(2, pageH - boxH - 2));

      // 2. Dynamic Vector Text Stamp when per-page tokens ({PAGE}, {DATE}, etc.) exist
      const dyn = p.dynamicMeta;
      const usesPerPageTokens =
        !isAuthorizedSeal &&
        dyn &&
        (hasDynamicTokens(dyn.label) ||
          hasDynamicTokens(dyn.subtitle) ||
          hasDynamicTokens(p.tokenTemplate));

      if (usesPerPageTokens && dyn) {
        const ink = resolveSealInkPalette(dyn.inkColor || p.inkColor);
        const mainText = resolveStampTokens(dyn.label || p.stampName, tokenCtx)
          .toUpperCase()
          .slice(0, 32);
        const rawSub = dyn.subtitle ? resolveStampTokens(dyn.subtitle, tokenCtx).toUpperCase() : "";
        const dateStr = now.toISOString().slice(0, 10);
        const subLine = [rawSub, dyn.includeDate ? dateStr : ""].filter(Boolean).join(" · ");

        const rad = (Math.abs(deg) * Math.PI) / 180;
        const rotHalfW =
          (boxW / 2) * Math.abs(Math.cos(rad)) + (boxH / 2) * Math.abs(Math.sin(rad));
        const rotHalfH =
          (boxW / 2) * Math.abs(Math.sin(rad)) + (boxH / 2) * Math.abs(Math.cos(rad));

        const minCx = Math.min(pageW / 2, rotHalfW + 3);
        const maxCx = Math.max(pageW / 2, pageW - rotHalfW - 3);
        const minCy = Math.min(pageH / 2, rotHalfH + 3);
        const maxCy = Math.max(pageH / 2, pageH - rotHalfH - 3);

        const cx = clamp(xLeft + boxW / 2, minCx, maxCx);
        const cy = clamp(yBottom + boxH / 2, minCy, maxCy);

        page.pushOperators(
          pushGraphicsState(),
          translate(cx, cy),
          rotateDegrees(-deg),
          scale(sx, sy),
        );

        const colorRgb = rgb(ink.r01, ink.g01, ink.b01);
        if (dyn.shape === "ROUND_SEAL") {
          const rOuter = Math.max(12, Math.min(boxW, boxH) / 2 - 2);
          page.drawCircle({
            x: 0,
            y: 0,
            size: rOuter,
            borderColor: colorRgb,
            borderWidth: clamp(rOuter * 0.07, 1.5, 3.2),
            borderOpacity: drawOpacity,
          });
          page.drawCircle({
            x: 0,
            y: 0,
            size: Math.max(8, rOuter * 0.86),
            borderColor: colorRgb,
            borderWidth: 0.9,
            borderOpacity: drawOpacity,
          });
        } else if (dyn.shape === "MINIMAL_TAG") {
          page.drawLine({
            start: { x: -boxW / 2 + 4, y: -boxH / 2 + 4 },
            end: { x: boxW / 2 - 4, y: -boxH / 2 + 4 },
            thickness: 1.5,
            color: colorRgb,
            opacity: drawOpacity,
          });
        } else {
          page.drawRectangle({
            x: -boxW / 2 + 1.5,
            y: -boxH / 2 + 1.5,
            width: Math.max(8, boxW - 3),
            height: Math.max(8, boxH - 3),
            borderColor: colorRgb,
            borderWidth: clamp(Math.min(boxW, boxH) * 0.038, 1.4, 3),
            borderOpacity: drawOpacity,
          });
          if (dyn.shape === "DOUBLE_BOX") {
            page.drawRectangle({
              x: -boxW / 2 + 4.5,
              y: -boxH / 2 + 4.5,
              width: Math.max(4, boxW - 9),
              height: Math.max(4, boxH - 9),
              borderColor: colorRgb,
              borderWidth: 0.9,
              borderOpacity: drawOpacity,
            });
          }
        }

        const innerTxtW = Math.max(20, boxW - 16);
        const titleSize = clamp(boxH * (subLine ? 0.28 : 0.38), 7, 22);
        const fittedTitle = fitTextToWidth(mainText, fontBold, titleSize, innerTxtW);
        const titleW = fontBold.widthOfTextAtSize(fittedTitle, titleSize);
        const titleY = subLine ? titleSize * 0.15 : -titleSize * 0.35;

        page.drawText(fittedTitle, {
          x: -titleW / 2,
          y: titleY,
          size: titleSize,
          font: fontBold,
          color: colorRgb,
          opacity: drawOpacity,
        });

        if (subLine) {
          const subSize = clamp(boxH * 0.16, 5.5, 11);
          const fittedSub = fitTextToWidth(subLine, fontMono, subSize, innerTxtW);
          const subW = fontMono.widthOfTextAtSize(fittedSub, subSize);
          page.drawText(fittedSub, {
            x: -subW / 2,
            y: -subSize * 1.15,
            size: subSize,
            font: fontMono,
            color: colorRgb,
            opacity: drawOpacity,
          });
        }

        page.pushOperators(popGraphicsState());
        continue;
      }

      if (!pngImage) continue;

      // 3. Direct stamp (Type 1): transparent rubber-ink artwork / signature / single watermark fitted proportionally (contain) inside boxW x boxH
      if (!isAuthorizedSeal) {
        const imgAspect = pngImage.width / Math.max(1, pngImage.height);
        let drawW = boxW;
        let drawH = drawW / Math.max(0.05, imgAspect);
        if (drawH > boxH) {
          drawH = boxH;
          drawW = drawH * imgAspect;
        }

        const rad = (Math.abs(deg) * Math.PI) / 180;
        const rotHalfW =
          (drawW / 2) * Math.abs(Math.cos(rad)) + (drawH / 2) * Math.abs(Math.sin(rad));
        const rotHalfH =
          (drawW / 2) * Math.abs(Math.sin(rad)) + (drawH / 2) * Math.abs(Math.cos(rad));

        const minCx = Math.min(pageW / 2, rotHalfW + 3);
        const maxCx = Math.max(pageW / 2, pageW - rotHalfW - 3);
        const minCy = Math.min(pageH / 2, rotHalfH + 3);
        const maxCy = Math.max(pageH / 2, pageH - rotHalfH - 3);

        const cx = clamp(xLeft + boxW / 2, minCx, maxCx);
        const cy = clamp(yBottom + boxH / 2, minCy, maxCy);

        page.pushOperators(
          pushGraphicsState(),
          translate(cx, cy),
          rotateDegrees(-deg),
          scale(sx, sy),
        );
        page.drawImage(pngImage, {
          x: -drawW / 2,
          y: -drawH / 2,
          width: drawW,
          height: drawH,
          opacity: drawOpacity,
        });
        page.pushOperators(popGraphicsState());
        continue;
      }

      // 4. Unified Type 2 Seal Frame (DRAFT or APPROVED QRSig)
      const rad = (Math.abs(deg) * Math.PI) / 180;
      const rotHalfW =
        (boxW / 2) * Math.abs(Math.cos(rad)) + (boxH / 2) * Math.abs(Math.sin(rad));
      const rotHalfH =
        (boxW / 2) * Math.abs(Math.sin(rad)) + (boxH / 2) * Math.abs(Math.cos(rad));

      const minCx = Math.min(pageW / 2, rotHalfW + 3);
      const maxCx = Math.max(pageW / 2, pageW - rotHalfW - 3);
      const minCy = Math.min(pageH / 2, rotHalfH + 3);
      const maxCy = Math.max(pageH / 2, pageH - rotHalfH - 3);

      const cx = clamp(xLeft + boxW / 2, minCx, maxCx);
      const cy = clamp(yBottom + boxH / 2, minCy, maxCy);

      const ink = isDraft ? DRAFT_SLATE_INK : resolveSealInkPalette(p.inkColor);

      page.pushOperators(
        pushGraphicsState(),
        translate(cx, cy),
        rotateDegrees(-deg),
      );

      page.drawRectangle({
        x: -boxW / 2,
        y: -boxH / 2,
        width: boxW,
        height: boxH,
        color: isDraft
          ? rgb(0.973, 0.98, 0.988)
          : rgb(
              0.96 + 0.04 * ink.r01,
              0.96 + 0.04 * ink.g01,
              0.96 + 0.04 * ink.b01,
            ),
        borderColor: isDraft
          ? rgb(0.58, 0.63, 0.69)
          : rgb(
              0.66 + 0.34 * ink.r01,
              0.66 + 0.34 * ink.g01,
              0.66 + 0.34 * ink.b01,
            ),
        borderWidth: isDraft ? 0.8 : 0.85,
        opacity: isDraft ? 0.94 : 0.96,
      });

      const pad = clamp(Math.min(boxW, boxH) * 0.055, 3, 6);
      const innerW = Math.max(24, boxW - pad * 2);
      const innerH = Math.max(16, boxH - pad * 2);
      const colGap = clamp(innerW * 0.04, 4, 7);

      const qrBoxSize = clamp(Math.min(innerH, innerW * 0.36), 20, 68);
      const qrBoxX = -innerW / 2;
      const qrBoxY = -qrBoxSize / 2;

      if (isDraft) {
        page.drawRectangle({
          x: qrBoxX,
          y: qrBoxY,
          width: qrBoxSize,
          height: qrBoxSize,
          color: rgb(0.945, 0.96, 0.975),
          borderColor: rgb(0.58, 0.63, 0.69),
          borderWidth: 0.65,
        });
        const qrTagSize = clamp(qrBoxSize * 0.24, 5.5, 8);
        const qrTag = "QR";
        const qrTagW = fontMono.widthOfTextAtSize(qrTag, qrTagSize);
        page.drawText(qrTag, {
          x: qrBoxX + (qrBoxSize - qrTagW) / 2,
          y: qrBoxY + (qrBoxSize - qrTagSize * 0.72) / 2,
          size: qrTagSize,
          font: fontMono,
          color: rgb(0.42, 0.47, 0.54),
        });
      } else {
        page.drawRectangle({
          x: qrBoxX,
          y: qrBoxY,
          width: qrBoxSize,
          height: qrBoxSize,
          color: rgb(1, 1, 1),
          borderColor: rgb(
            0.78 + 0.22 * ink.r01,
            0.78 + 0.22 * ink.g01,
            0.78 + 0.22 * ink.b01,
          ),
          borderWidth: 0.55,
        });
        const qrPngImage = qrPngByInkHex.get(ink.hex);
        if (qrPngImage) {
          const qrPad = clamp(qrBoxSize * 0.05, 1.2, 2.5);
          const qrDrawSize = Math.max(10, qrBoxSize - qrPad * 2);
          page.drawImage(qrPngImage, {
            x: qrBoxX + qrPad,
            y: qrBoxY + qrPad,
            width: qrDrawSize,
            height: qrDrawSize,
          });
        }
      }

      const rightX = -innerW / 2 + qrBoxSize + colGap;
      const rightW = Math.max(18, innerW - qrBoxSize - colGap);
      const infoH = clamp(innerH * 0.29, 14, 24);
      const artGap = clamp(innerH * 0.04, 2.5, 4.5);
      const artH = Math.max(10, innerH - infoH - artGap);
      const artCenterX = rightX + rightW / 2;
      const artCenterY = innerH / 2 - artH / 2;

      const imgAspect = pngImage.width / Math.max(1, pngImage.height);
      let drawW = rightW;
      let drawH = drawW / Math.max(0.1, imgAspect);
      if (drawH > artH) {
        drawH = artH;
        drawW = drawH * imgAspect;
      }

      page.pushOperators(
        pushGraphicsState(),
        translate(artCenterX, artCenterY),
        scale(sx, sy),
      );
      page.drawImage(pngImage, {
        x: -drawW / 2,
        y: -drawH / 2,
        width: drawW,
        height: drawH,
        opacity: drawOpacity,
      });
      page.pushOperators(popGraphicsState());

      const infoTopY = -innerH / 2 + infoH;
      const dividerY = infoTopY + artGap * 0.45;
      page.drawLine({
        start: { x: rightX, y: dividerY },
        end: { x: rightX + rightW, y: dividerY },
        thickness: 0.55,
        color: isDraft
          ? rgb(0.72, 0.76, 0.81)
          : rgb(
              0.78 + 0.22 * ink.r01,
              0.78 + 0.22 * ink.g01,
              0.78 + 0.22 * ink.b01,
            ),
      });

      const titleSize = clamp(infoH * 0.34, 5.2, 7.2);
      const subSize = clamp(infoH * 0.29, 4.6, 6.2);
      const lineGap = clamp(infoH * 0.09, 1.5, 2.4);

      if (isDraft) {
        const titleTxt = fitTextToWidth("DRAFT · AWAITING QRSIG", fontBold, titleSize, rightW);
        const subTxt =
          infoH >= 18 && rightW >= 64
            ? fitTextToWidth("PENDING AUTHORIZATION", fontMono, subSize, rightW)
            : "";

        const blockH =
          titleSize * 0.72 + (subTxt ? subSize * 0.72 + lineGap : 0);
        const line1Y = -innerH / 2 + (infoH + blockH) / 2 - titleSize * 0.72;

        if (titleTxt) {
          page.drawText(titleTxt, {
            x: rightX,
            y: line1Y,
            size: titleSize,
            font: fontBold,
            color: rgb(0.28, 0.33, 0.41),
          });
        }
        if (subTxt) {
          page.drawText(subTxt, {
            x: rightX,
            y: line1Y - lineGap - subSize * 0.72,
            size: subSize,
            font: fontMono,
            color: rgb(0.45, 0.49, 0.55),
          });
        }
      } else if (opts.mode === "APPROVED") {
        const titleRaw = rightW >= 78 ? "DIGITALLY AUTHORIZED" : "VERIFIED E-SIGN";
        const dateStr = opts.approvedAt ? String(opts.approvedAt).slice(0, 10) : "";
        const kidCode = formatAnonymousQrSigCode(opts.qrsigKid, "ED25519 QRSIG");
        const subRaw = dateStr && rightW >= 82 ? `${kidCode} · ${dateStr}` : kidCode;

        const titleTxt = fitTextToWidth(titleRaw, fontBold, titleSize, rightW);
        const subTxt = fitTextToWidth(subRaw, fontMono, subSize, rightW);

        const blockH =
          titleSize * 0.72 + (subTxt ? subSize * 0.72 + lineGap : 0);
        const line1Y = -innerH / 2 + (infoH + blockH) / 2 - titleSize * 0.72;

        if (titleTxt) {
          page.drawText(titleTxt, {
            x: rightX,
            y: line1Y,
            size: titleSize,
            font: fontBold,
            color: rgb(ink.r01, ink.g01, ink.b01),
          });
        }
        if (subTxt) {
          page.drawText(subTxt, {
            x: rightX,
            y: line1Y - lineGap - subSize * 0.72,
            size: subSize,
            font: fontMono,
            color: rgb(
              0.15 + 0.85 * ink.r01,
              0.15 + 0.85 * ink.g01,
              0.15 + 0.85 * ink.b01,
            ),
          });
        }
      }

      page.pushOperators(popGraphicsState());
    }
  }

  const bytes = await pdfDoc.save();
  return {
    buffer: Buffer.from(bytes),
    pageCount,
  };
}
