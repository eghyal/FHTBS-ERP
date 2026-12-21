import { formatSafePdfFilename } from "@/shared/erp/emailSignatureConfig";

export { formatSafePdfFilename };

export interface PdfOptions {
  orientation?: "portrait" | "landscape";
  format?: "a4" | "a5" | [number, number];
  marginMm?: number;
  metadata?: {
    title?: string;
    subject?: string;
    author?: string;
    keywords?: string;
    creator?: string;
  };
}

/**
 * High-DPI Lossless PDF Engine
 * Utilizes html-to-image (PNG format with high pixelRatio) and jsPDF
 * to eliminate JPEG compression artifacts and guarantee crisp text and graphics.
 */
export interface PdfAttachmentPayload {
  filename: string;
  contentType: "application/pdf";
  base64Content: string;
  byteLength: number;
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(""));
}

async function captureClonedElement(
  sourceEl: HTMLElement,
  captureFn: (node: HTMLElement, opts: any) => Promise<string>,
  stripSheetChrome: boolean,
  captureOpts?: { pixelRatio?: number; quality?: number },
): Promise<{ dataUrl: string; width: number; height: number }> {
  const targetWidth = sourceEl.offsetWidth || 794;
  const targetHeight = sourceEl.offsetHeight || 1123;

  const clone = sourceEl.cloneNode(true) as HTMLElement;

  // Strip UI-only helpers (toolbars, rulers, selection handles) inside cloned tree
  clone.querySelectorAll(".print\\:hidden").forEach((el) => el.remove());

  const container = document.createElement("div");
  container.style.position = "fixed";
  container.style.left = "0";
  container.style.top = "0";
  container.style.width = `${targetWidth}px`;
  container.style.height = `${targetHeight}px`;
  container.style.zIndex = "-99999";
  container.style.opacity = "0";
  container.style.pointerEvents = "none";
  container.style.overflow = "hidden";
  container.style.backgroundColor = "#ffffff";

  clone.style.transform = "none";
  clone.style.width = `${targetWidth}px`;
  clone.style.height = `${targetHeight}px`;
  clone.style.minWidth = `${targetWidth}px`;
  clone.style.maxWidth = `${targetWidth}px`;
  clone.style.minHeight = `${targetHeight}px`;
  clone.style.maxHeight = `${targetHeight}px`;
  clone.style.margin = "0";
  clone.style.boxSizing = "border-box";
  if (stripSheetChrome) {
    clone.style.border = "none";
    clone.style.borderRadius = "0";
    clone.style.boxShadow = "none";
  }
  (clone.style as any).webkitFontSmoothing = "antialiased";
  (clone.style as any).mozOsxFontSmoothing = "grayscale";
  clone.style.textRendering = "optimizeLegibility";

  container.appendChild(clone);
  document.body.appendChild(container);

  try {
    const imgs = Array.from(clone.querySelectorAll("img"));
    if (imgs.length > 0) {
      await Promise.all(
        imgs.map(
          (img) =>
            new Promise<void>((res) => {
              if (img.complete) return res();
              img.addEventListener("load", () => res(), { once: true });
              img.addEventListener("error", () => res(), { once: true });
              setTimeout(res, 600);
            }),
        ),
      );
    }

    await new Promise((resolve) => setTimeout(resolve, 140));

    const dataUrl = await captureFn(clone, {
      quality: captureOpts?.quality ?? 1.0,
      pixelRatio: captureOpts?.pixelRatio ?? 3.0,
      backgroundColor: "#ffffff",
      width: targetWidth,
      height: targetHeight,
      skipFonts: false,
      style: {
        transform: "none",
        margin: "0",
      },
    });

    return { dataUrl, width: targetWidth, height: targetHeight };
  } finally {
    if (document.body.contains(container)) {
      document.body.removeChild(container);
    }
  }
}

const MM_TO_PT = 72 / 25.4;

function resolvePageDimensionsPt(
  format: PdfOptions["format"] = "a4",
  orientation: PdfOptions["orientation"] = "portrait",
): [number, number] {
  let widthMm = 210;
  let heightMm = 297;

  if (format === "a5") {
    widthMm = 148;
    heightMm = 210;
  } else if (Array.isArray(format) && format.length === 2) {
    widthMm = Number(format[0]) || 210;
    heightMm = Number(format[1]) || 297;
  }

  if (orientation === "landscape" && widthMm < heightMm) {
    [widthMm, heightMm] = [heightMm, widthMm];
  } else if (orientation === "portrait" && widthMm > heightMm) {
    [widthMm, heightMm] = [heightMm, widthMm];
  }

  return [widthMm * MM_TO_PT, heightMm * MM_TO_PT];
}

export function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const commaIdx = dataUrl.indexOf(",");
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function buildPdfBytesFromElement(
  element: HTMLElement,
  filename: string,
  options: PdfOptions | undefined,
  mode: {
    imageFormat: "PNG" | "JPEG";
    pixelRatio: number;
    quality: number;
  },
): Promise<Uint8Array> {
  if (typeof document !== "undefined" && document.fonts) {
    await document.fonts.ready;
  }

  const [{ toPng, toJpeg }, { PDFDocument }] = await Promise.all([
    import("html-to-image"),
    import("pdf-lib"),
  ]);

  const captureFn = mode.imageFormat === "JPEG" ? toJpeg : toPng;

  const pageNodes = element.hasAttribute("data-studio-page")
    ? [element]
    : Array.from(element.querySelectorAll<HTMLElement>("[data-studio-page]"));

  const orientation = options?.orientation || "portrait";
  const format = options?.format || "a4";
  const [pageWidthPt, pageHeightPt] = resolvePageDimensionsPt(format, orientation);

  const pdfDoc = await PDFDocument.create();

  if (options?.metadata) {
    pdfDoc.setTitle(options.metadata.title || filename);
    pdfDoc.setSubject(options.metadata.subject || "Paving Joss Official ERP Document");
    pdfDoc.setAuthor(options.metadata.author || "Paving Joss ERP");
    if (options.metadata.keywords) {
      pdfDoc.setKeywords(
        options.metadata.keywords
          .split(",")
          .map((k) => k.trim())
          .filter(Boolean),
      );
    }
    pdfDoc.setCreator(
      options.metadata.creator || "Paving Joss Cryptographic Document Engine",
    );
  }

  const targetNodes = pageNodes.length > 0 ? pageNodes : [element];
  const stripChrome = pageNodes.length > 0;

  for (const node of targetNodes) {
    const { dataUrl } = await captureClonedElement(node, captureFn, stripChrome, {
      pixelRatio: mode.pixelRatio,
      quality: mode.quality,
    });
    const imgBytes = dataUrlToUint8Array(dataUrl);
    const embeddedImage =
      mode.imageFormat === "JPEG"
        ? await pdfDoc.embedJpg(imgBytes)
        : await pdfDoc.embedPng(imgBytes);
    const page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);
    page.drawImage(embeddedImage, {
      x: 0,
      y: 0,
      width: pageWidthPt,
      height: pageHeightPt,
    });
  }

  return pdfDoc.save({ useObjectStreams: true });
}

function triggerPdfBrowserDownload(bytes: Uint8Array, filename: string): void {
  const safeFilename = formatSafePdfFilename(filename);
  const blob = new Blob([bytes.slice().buffer], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = safeFilename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const generatePDF = async (
  element: HTMLElement,
  filename: string,
  options?: PdfOptions,
): Promise<void> => {
  try {
    const pdfBytes = await buildPdfBytesFromElement(element, filename, options, {
      imageFormat: "PNG",
      pixelRatio: 3.0,
      quality: 1.0,
    });
    triggerPdfBrowserDownload(pdfBytes, filename);
  } catch (error: any) {
    console.error("Print Engine Failure:", error);
    throw new Error(
      `Print generation failed: ${error?.message || String(error)}`,
      { cause: error },
    );
  }
};

/**
 * Generates an in-memory PDF Base64 attachment payload sized safely for automated
 * email delivery without saving duplicate downloads to disk.
 */
export const generatePdfBase64 = async (
  element: HTMLElement,
  filename: string,
  options?: PdfOptions & { maxBytes?: number },
): Promise<PdfAttachmentPayload> => {
  const maxBytes = options?.maxBytes ?? 6_500_000;
  try {
    let bytes = await buildPdfBytesFromElement(element, filename, options, {
      imageFormat: "PNG",
      pixelRatio: 2.0,
      quality: 1.0,
    });

    if (bytes.byteLength > maxBytes) {
      bytes = await buildPdfBytesFromElement(element, filename, options, {
        imageFormat: "JPEG",
        pixelRatio: 1.65,
        quality: 0.86,
      });
    }

    return {
      filename: formatSafePdfFilename(filename),
      contentType: "application/pdf",
      base64Content: uint8ArrayToBase64(bytes),
      byteLength: bytes.byteLength,
    };
  } catch (error: any) {
    console.error("Email PDF Attachment Engine Failure:", error);
    throw new Error(
      `Failed to prepare PDF attachment: ${error?.message || String(error)}`,
      { cause: error },
    );
  }
};


