import {
  buildEmailSignatureHtml,
  buildEmailSignatureText,
  type EmailDivisionKey,
} from "./emailSignatureConfig";

export interface ManualMailtoDispatchInput {
  to: string;
  subject: string;
  body: string;
  division: EmailDivisionKey;
}

export interface ManualMailtoDispatchResult {
  copiedSignature: boolean;
  copiedFullMessage: boolean;
  mailtoUrl: string;
  gmailUrl: string;
  bodyWasTruncated: boolean;
}

const MAX_MAILTO_URL_LENGTH = 1900;
const CLIPBOARD_TIMEOUT_MS = 900;

function raceTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(fallback);
      }
    }, ms);
    promise.then(
      (value) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(value);
        }
      },
      () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(fallback);
        }
      },
    );
  });
}

export function buildGmailComposeUrl(input: {
  to: string;
  subject: string;
  body: string;
}): string {
  const params = new URLSearchParams({
    view: "cm",
    fs: "1",
    to: input.to.trim(),
    su: input.subject.trim(),
    body: input.body.trim().slice(0, 3500),
  });
  return `https://mail.google.com/mail/?${params.toString()}`;
}

export function buildSafeMailtoUrl(input: {
  to: string;
  subject: string;
  body: string;
}): { mailtoUrl: string; bodyWasTruncated: boolean } {
  const encodedTo = encodeURIComponent(input.to.trim()).replace(/%40/g, "@");
  const base = `mailto:${encodedTo}?subject=${encodeURIComponent(
    input.subject.trim(),
  )}&body=`;
  const fullBody = input.body.trim();
  const fullEncoded = encodeURIComponent(fullBody);

  if (base.length + fullEncoded.length <= MAX_MAILTO_URL_LENGTH) {
    return {
      mailtoUrl: `${base}${fullEncoded}`,
      bodyWasTruncated: false,
    };
  }

  const suffix = "\n\n[Message shortened for mailto limit - paste full text from clipboard]";
  const budget = Math.max(120, MAX_MAILTO_URL_LENGTH - base.length - encodeURIComponent(suffix).length);

  // Binary search longest prefix whose URI encoding fits safely within mailto limits
  let low = 0;
  let high = fullBody.length;
  let best = 0;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    if (encodeURIComponent(fullBody.slice(0, mid)).length <= budget) {
      best = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  const trimmedBody = fullBody.slice(0, best).trimEnd() + suffix;
  return {
    mailtoUrl: `${base}${encodeURIComponent(trimmedBody)}`,
    bodyWasTruncated: true,
  };
}

export async function copyTextSafely(text: string): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator?.clipboard?.writeText) {
    return false;
  }
  return raceTimeout(
    navigator.clipboard.writeText(text).then(() => true).catch(() => false),
    CLIPBOARD_TIMEOUT_MS,
    false,
  );
}

/**
 * Reliable browser mailto fallback:
 * - Uses public origin PNG URL instead of fetching & converting base64 blobs on every click.
 * - Guards ClipboardItem writes with a timeout so sandboxed iframes never hang.
 * - Bounds mailto URL length under 1900 chars so Outlook/Chrome never silently drop it.
 * - Triggers the mailto anchor WITHOUT target="_blank" (which browsers block inside iframes).
 * - Returns both mailtoUrl and a Gmail Web compose URL for users without a local email app.
 */
export async function launchManualMailtoWithSignature(
  input: ManualMailtoDispatchInput,
): Promise<ManualMailtoDispatchResult> {
  const origin =
    typeof window !== "undefined" && window.location?.origin
      ? window.location.origin
      : "https://www.pavingjoss.com";
  const publicLogoUrl = `${origin}/pwa-192x192.png`;

  const htmlSignature = buildEmailSignatureHtml({
    division: input.division,
    logoSrc: publicLogoUrl,
    includeConfidentiality: true,
  });
  const plainSignature = buildEmailSignatureText(input.division);
  const fullPlainMessage = `${input.body.trim()}\n${plainSignature}`;

  let copiedSignature = false;
  if (
    typeof window !== "undefined" &&
    typeof window.ClipboardItem !== "undefined" &&
    navigator?.clipboard?.write
  ) {
    copiedSignature = await raceTimeout(
      (async () => {
        try {
          const htmlBlob = new Blob([htmlSignature], { type: "text/html" });
          const textBlob = new Blob([plainSignature], { type: "text/plain" });
          const item = new window.ClipboardItem({
            "text/html": htmlBlob,
            "text/plain": textBlob,
          });
          await navigator.clipboard.write([item]);
          return true;
        } catch {
          return false;
        }
      })(),
      CLIPBOARD_TIMEOUT_MS,
      false,
    );
  }

  let copiedFullMessage = false;
  const bodyForDraft = copiedSignature
    ? `${input.body.trim()}\n\n[PASTE (CTRL+V) YOUR EMAIL SIGNATURE HERE]`
    : fullPlainMessage;

  const { mailtoUrl, bodyWasTruncated } = buildSafeMailtoUrl({
    to: input.to,
    subject: input.subject,
    body: bodyForDraft,
  });

  if (bodyWasTruncated || !copiedSignature) {
    copiedFullMessage = await copyTextSafely(fullPlainMessage);
  }

  const gmailUrl = buildGmailComposeUrl({
    to: input.to,
    subject: input.subject,
    body: fullPlainMessage,
  });

  if (typeof document !== "undefined") {
    const a = document.createElement("a");
    a.href = mailtoUrl;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  return {
    copiedSignature,
    copiedFullMessage,
    mailtoUrl,
    gmailUrl,
    bodyWasTruncated,
  };
}
