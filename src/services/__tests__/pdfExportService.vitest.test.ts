import { beforeEach, describe, expect, it, vi } from "vitest";
import { formatSafePdfFilename, generatePdfBase64 } from "../pdfExportService";

// 1x1 transparent PNG data URL
const TINY_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

const mockToPng = vi.fn().mockResolvedValue(TINY_PNG_DATA_URL);
const mockToJpeg = vi.fn().mockResolvedValue(TINY_PNG_DATA_URL);

vi.mock("html-to-image", () => ({
  toPng: (...args: any[]) => mockToPng(...args),
  toJpeg: (...args: any[]) => mockToJpeg(...args),
}));

describe("pdfExportService (local pdf-lib engine)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("generates a valid in-memory PDF attachment without external jsPDF CDN imports", async () => {
    const el = document.createElement("div");
    el.innerHTML = "<p>PO Document</p>";

    const payload = await generatePdfBase64(el, "PO_2026_001.pdf");

    expect(mockToPng).toHaveBeenCalledTimes(1);
    expect(payload.filename).toBe("PO_2026_001.pdf");
    expect(payload.contentType).toBe("application/pdf");
    expect(payload.byteLength).toBeGreaterThan(100);
    // Standard PDF magic bytes "%PDF-" base64 prefix is "JVBERi0"
    expect(payload.base64Content.startsWith("JVBERi0")).toBe(true);
  });

  it("converts '/' to '_ ' in PDF filenames so slashed document numbers produce safe attachments", async () => {
    expect(formatSafePdfFilename("Quotation_QT/BEG/2026/001.pdf")).toBe(
      "Quotation_QT_ BEG_ 2026_ 001.pdf",
    );
    expect(formatSafePdfFilename("PO_PO/BEG/IV/2026/088")).toBe(
      "PO_PO_ BEG_ IV_ 2026_ 088.pdf",
    );
    expect(formatSafePdfFilename("../../secret/doc.pdf")).toBe(
      "__ __ secret_ doc.pdf",
    );

    const el = document.createElement("div");
    el.innerHTML = "<p>Quotation</p>";
    const payload = await generatePdfBase64(el, "Quotation_QT/BEG/2026/001.pdf");
    expect(payload.filename).toBe("Quotation_QT_ BEG_ 2026_ 001.pdf");
  });
});

