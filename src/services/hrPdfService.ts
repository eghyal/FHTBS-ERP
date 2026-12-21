import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { formatRupiah } from "@/utils/format";
import {
  uint8ArrayToBase64,
  type PdfAttachmentPayload,
} from "@/services/pdfExportService";
import { formatSafePdfFilename } from "@/shared/erp/emailSignatureConfig";

let cachedLogoBytesPromise: Promise<Uint8Array | null> | null = null;

async function getCompanyLogoBytes(): Promise<Uint8Array | null> {
  if (typeof window === "undefined" || typeof fetch !== "function") {
    return null;
  }
  if (!cachedLogoBytesPromise) {
    cachedLogoBytesPromise = fetch("/pwa-192x192.png")
      .then(async (res) => {
        if (!res.ok) return null;
        const buf = await res.arrayBuffer();
        return buf.byteLength > 0 ? new Uint8Array(buf) : null;
      })
      .catch(() => null);
  }
  return cachedLogoBytesPromise;
}

function toWinAnsiSafe(text: unknown): string {
  return String(text ?? "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2022/g, "*")
    .replace(/\u2026/g, "...")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function wrapTextLines(
  text: string,
  font: PDFFont,
  size: number,
  maxWidth: number,
): string[] {
  const safe = toWinAnsiSafe(text);
  if (!safe) return [];
  const words = safe.split(" ");
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function isOfferStageCandidate(status?: string | null): boolean {
  const norm = String(status || "").trim().toUpperCase();
  return ["OFFERED", "ACCEPTED", "HIRED", "ONBOARDING"].includes(norm);
}

export function getHrNoticePdfFilename(candidate: any): string {
  const rawId = String(candidate?.id || "CANDIDATE")
    .trim()
    .replace(/[/\\]+/g, "_ ")
    .slice(0, 80) || "CANDIDATE";
  const rawName = isOfferStageCandidate(candidate?.status)
    ? `Offering_Letter_${rawId}.pdf`
    : `Candidate_Notice_${rawId}.pdf`;
  return formatSafePdfFilename(rawName);
}

export async function generateHrCandidatePdfAttachment(
  candidate: any,
): Promise<PdfAttachmentPayload & { bytes: Uint8Array }> {
  const filename = getHrNoticePdfFilename(candidate);
  const isOffer = isOfferStageCandidate(candidate?.status);

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(filename.replace(/\.pdf$/i, ""));
  pdfDoc.setAuthor("CV. Batu Emas Group - Human Capital");
  pdfDoc.setCreator("Paving Joss HRIS Document Engine");

  const page = pdfDoc.addPage([595.28, 841.89]); // A4 portrait
  const { width, height } = page.getSize();
  const marginX = 48;
  const contentWidth = width - marginX * 2;

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await pdfDoc.embedFont(StandardFonts.CourierBold);

  const crimson = rgb(176 / 255, 37 / 255, 36 / 255);
  const darkInk = rgb(28 / 255, 25 / 255, 23 / 255);
  const mutedInk = rgb(87 / 255, 83 / 255, 78 / 255);
  const borderGray = rgb(214 / 255, 211 / 255, 209 / 255);
  const softStone = rgb(250 / 255, 250 / 255, 249 / 255);
  const emeraldInk = rgb(4 / 255, 120 / 255, 87 / 255);

  let y = height - 48;

  // Header Logo (cached, proper-fit 42x42 square)
  const logoBytes = await getCompanyLogoBytes();
  let textStartX = marginX;
  if (logoBytes) {
    try {
      const embeddedLogo = await pdfDoc.embedPng(logoBytes);
      page.drawImage(embeddedLogo, {
        x: marginX,
        y: y - 34,
        width: 40,
        height: 40,
      });
      textStartX = marginX + 52;
    } catch {
      // Proceed cleanly without embedded bitmap if image decoding fails
    }
  }

  page.drawText("CV. BATU EMAS GROUP - PAVING JOSS", {
    x: textStartX,
    y: y - 6,
    size: 14,
    font: fontBold,
    color: crimson,
  });
  page.drawText("Human Capital & Talent Acquisition Division", {
    x: textStartX,
    y: y - 21,
    size: 9.5,
    font: fontRegular,
    color: mutedInk,
  });
  page.drawText("Dusun Petahunan, Gambiran, Banyuwangi, Jawa Timur - www.pavingjoss.com", {
    x: textStartX,
    y: y - 33,
    size: 8,
    font: fontRegular,
    color: mutedInk,
  });

  const dateText = toWinAnsiSafe(
    new Date().toLocaleDateString("en-GB", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "Asia/Jakarta",
    }),
  );
  const dateWidth = fontBold.widthOfTextAtSize(dateText, 9);
  page.drawText(dateText, {
    x: width - marginX - dateWidth,
    y: y - 6,
    size: 9,
    font: fontBold,
    color: mutedInk,
  });

  y -= 50;
  page.drawLine({
    start: { x: marginX, y },
    end: { x: width - marginX, y },
    thickness: 2,
    color: crimson,
  });

  y -= 28;
  const docHeading = isOffer
    ? "OFFICIAL EMPLOYMENT OFFER LETTER"
    : "OFFICIAL RECRUITMENT STATUS NOTICE";
  const headingWidth = fontBold.widthOfTextAtSize(docHeading, 13.5);
  page.drawText(docHeading, {
    x: (width - headingWidth) / 2,
    y,
    size: 13.5,
    font: fontBold,
    color: darkInk,
  });

  y -= 16;
  const refNo = isOffer
    ? `OL/HR-BEG/${new Date().getFullYear()}/${String(new Date().getMonth() + 1).padStart(2, "0")}/${String(candidate?.id || "001").slice(-4)}`
    : `HR-NOTICE/${toWinAnsiSafe(candidate?.id || "CANDIDATE")}`;
  const refText = `Reference No: ${refNo}`;
  const refWidth = fontMono.widthOfTextAtSize(refText, 9.5);
  page.drawText(refText, {
    x: (width - refWidth) / 2,
    y,
    size: 9.5,
    font: fontMono,
    color: mutedInk,
  });

  y -= 28;
  const candidateName = toWinAnsiSafe(candidate?.name || "Candidate");
  const candidateEmail = toWinAnsiSafe(candidate?.email || "-");
  const candidatePhone = toWinAnsiSafe(candidate?.phone || "-");
  const jobTitle = toWinAnsiSafe(candidate?.job_title || "Staff Position");
  const department = toWinAnsiSafe(candidate?.department || "Operations");
  const statusLabel = toWinAnsiSafe(candidate?.status || "APPLIED").toUpperCase();

  page.drawText("To:", { x: marginX, y, size: 10, font: fontRegular, color: mutedInk });
  y -= 14;
  page.drawText(candidateName, { x: marginX, y, size: 11.5, font: fontBold, color: darkInk });
  y -= 13;
  page.drawText(`${candidateEmail}  |  ${candidatePhone}`, {
    x: marginX,
    y,
    size: 9.5,
    font: fontRegular,
    color: mutedInk,
  });

  y -= 24;
  const introText = isOffer
    ? `Dear ${candidateName}, following the completion of your evaluation and interview process, Management of CV. Batu Emas Group (Paving Joss) is pleased to extend a formal employment offer with the details below:`
    : `Dear ${candidateName}, please find your official recruitment pipeline status update for the ${jobTitle} position at CV. Batu Emas Group (Paving Joss):`;

  for (const line of wrapTextLines(introText, fontRegular, 10, contentWidth)) {
    page.drawText(line, { x: marginX, y, size: 10, font: fontRegular, color: darkInk });
    y -= 15;
  }

  y -= 8;
  const rows: Array<{ label: string; value: string; accent?: "crimson" | "emerald" }> = [
    { label: "Tracking / Application ID", value: toWinAnsiSafe(candidate?.id || "-") },
    { label: "Position / Title", value: jobTitle },
    { label: "Department / Division", value: department },
    { label: "Current Recruitment Stage", value: statusLabel },
  ];

  if (isOffer) {
    const basicSalary = Number(candidate?.offered_basic_salary || 0);
    const allowances = Number(candidate?.offered_allowances || 0);
    const totalPkg = basicSalary + allowances;
    const contractType = String(candidate?.contract_type || "PKWT").toUpperCase();
    const duration = Number(candidate?.contract_duration_months || 12);
    const contractLabel =
      contractType === "PKWTT" || contractType === "PERMANENT"
        ? "Permanent Employment (PKWTT)"
        : contractType === "PROBATION"
          ? `Probation Period (${duration} Months)`
          : `Fixed-Term Contract (${duration} Months)`;
    const joinDate = candidate?.planned_join_date
      ? toWinAnsiSafe(
          new Date(candidate.planned_join_date).toLocaleDateString("en-GB", {
            day: "numeric",
            month: "long",
            year: "numeric",
          }),
        )
      : "Immediate / Upon Agreement";

    rows.push(
      { label: "Employment Type", value: contractLabel },
      { label: "Planned Start Date", value: joinDate },
      { label: "Basic Monthly Salary", value: `${toWinAnsiSafe(formatRupiah(basicSalary))} / Month`, accent: "crimson" },
      { label: "Fixed Allowances", value: `${toWinAnsiSafe(formatRupiah(allowances))} / Month`, accent: "emerald" },
      { label: "Total Gross Package", value: `${toWinAnsiSafe(formatRupiah(totalPkg))} / Month` },
    );

    if (candidate?.offer_stamp_hash) {
      rows.push({
        label: "Digital Authorization Seal",
        value: toWinAnsiSafe(
          `${candidate.offer_stamp_hash}${candidate.offer_authorized_by ? ` (@${candidate.offer_authorized_by})` : ""}`,
        ),
        accent: "emerald",
      });
    }
  }

  const rowHeight = 22;
  const boxHeight = rows.length * rowHeight + 16;
  page.drawRectangle({
    x: marginX,
    y: y - boxHeight,
    width: contentWidth,
    height: boxHeight,
    color: softStone,
    borderColor: borderGray,
    borderWidth: 1,
  });

  let rowY = y - 19;
  rows.forEach((row, idx) => {
    page.drawText(toWinAnsiSafe(row.label), {
      x: marginX + 14,
      y: rowY,
      size: 9,
      font: fontBold,
      color: mutedInk,
    });
    const valColor =
      row.accent === "crimson" ? crimson : row.accent === "emerald" ? emeraldInk : darkInk;
    page.drawText(toWinAnsiSafe(row.value), {
      x: marginX + 185,
      y: rowY,
      size: 9.5,
      font: fontBold,
      color: valColor,
    });
    if (idx < rows.length - 1) {
      page.drawLine({
        start: { x: marginX + 12, y: rowY - 7 },
        end: { x: width - marginX - 12, y: rowY - 7 },
        thickness: 0.5,
        color: borderGray,
      });
    }
    rowY -= rowHeight;
  });

  y -= boxHeight + 22;
  const nextSteps = isOffer
    ? "To accept this employment offer, kindly confirm via the Careers Portal (/careers) using your Tracking ID and complete your onboarding bank and tax documentation."
    : "You may monitor real-time interview schedules and status updates anytime via the Careers Portal (/careers) using your Tracking ID above.";

  for (const line of wrapTextLines(nextSteps, fontRegular, 9.5, contentWidth)) {
    page.drawText(line, { x: marginX, y, size: 9.5, font: fontRegular, color: darkInk });
    y -= 14;
  }

  y -= 28;
  page.drawText("Sincerely,", { x: marginX, y, size: 9.5, font: fontRegular, color: mutedInk });
  page.drawText("Candidate Confirmation,", {
    x: width - marginX - 180,
    y,
    size: 9.5,
    font: fontRegular,
    color: mutedInk,
  });
  y -= 13;
  page.drawText("CV. Batu Emas Group", { x: marginX, y, size: 9.5, font: fontBold, color: darkInk });

  y -= 42;
  page.drawLine({
    start: { x: marginX, y: y + 12 },
    end: { x: marginX + 170, y: y + 12 },
    thickness: 0.8,
    color: mutedInk,
  });
  page.drawText("Head of Human Capital", { x: marginX, y, size: 9.5, font: fontBold, color: darkInk });

  page.drawLine({
    start: { x: width - marginX - 180, y: y + 12 },
    end: { x: width - marginX, y: y + 12 },
    thickness: 0.8,
    color: mutedInk,
  });
  page.drawText(candidateName, {
    x: width - marginX - 180,
    y,
    size: 9.5,
    font: fontBold,
    color: darkInk,
  });

  // Footer strip
  page.drawLine({
    start: { x: marginX, y: 54 },
    end: { x: width - marginX, y: 54 },
    thickness: 0.6,
    color: borderGray,
  });
  page.drawText(
    "CV. Batu Emas Group • Email: pavingjoss@gmail.com • Tel: (+62) 811 1111 3993 • www.pavingjoss.com",
    {
      x: marginX,
      y: 40,
      size: 8,
      font: fontRegular,
      color: mutedInk,
    },
  );

  const bytes = await pdfDoc.save();
  return {
    filename,
    contentType: "application/pdf",
    base64Content: uint8ArrayToBase64(bytes),
    byteLength: bytes.byteLength,
    bytes,
  };
}

export async function downloadHrCandidateNoticePdf(candidate: any): Promise<void> {
  const result = await generateHrCandidatePdfAttachment(candidate);
  const blob = new Blob([result.bytes.slice().buffer], {
    type: "application/pdf",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = result.filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
