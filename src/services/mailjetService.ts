import fs from "fs";
import path from "path";
import Mailjet from "node-mailjet";
import type { SendEmailV3_1 } from "node-mailjet";
import {
  COMPANY_LOGO_CID,
  buildDocumentEmailHtml,
  buildDocumentEmailText,
  getDivisionProfile,
  type EmailDivisionKey,
} from "../shared/erp/emailSignatureConfig.ts";

export const MAX_EMAIL_PDF_RAW_BYTES = 7 * 1024 * 1024; // 7 MB raw PDF (~9.3 MB base64, safely inside 15 MB Mailjet cap)

export interface MailjetConfigStatus {
  configured: boolean;
  provider: "mailjet";
  senderEmail: string | null;
  senderName: string;
  missingVars: string[];
  maxPdfBytes: number;
  sandboxMode: boolean;
  configError: string | null;
}

export interface MailjetVerifyResult {
  ok: boolean;
  senderEmail: string | null;
  senderStatus: string | null;
  message: string;
}

export interface EmailPdfAttachmentInput {
  filename: string;
  contentType: "application/pdf";
  base64Content: string;
}

export interface SendDocumentEmailInput {
  division: EmailDivisionKey;
  docType: string;
  docNumber: string;
  to: string;
  toName?: string;
  subject: string;
  body: string;
  attachment?: EmailPdfAttachmentInput | null;
}

export interface SendDocumentEmailResult {
  success: true;
  provider: "mailjet";
  messageId: string | null;
  messageUuid: string | null;
  to: string;
  attachedFilename: string | null;
  sandboxMode: boolean;
}

export class MailjetNotConfiguredError extends Error {
  readonly code = "MAILJET_NOT_CONFIGURED";
  readonly missingVars: string[];

  constructor(missingVars: string[]) {
    super(
      `Mailjet credentials are incomplete (${missingVars.join(", ")}). Configure them in Secrets or use the manual mailto fallback.`,
    );
    this.name = "MailjetNotConfiguredError";
    this.missingVars = missingVars;
  }
}

export class MailjetDeliveryError extends Error {
  readonly code = "MAILJET_DELIVERY_FAILED";
  readonly statusCode: number;
  readonly errorCode?: string;
  readonly errorRelatedTo?: string[];

  constructor(
    message: string,
    statusCode = 502,
    extra?: { errorCode?: string; errorRelatedTo?: string[] },
  ) {
    super(message);
    this.name = "MailjetDeliveryError";
    this.statusCode = statusCode;
    this.errorCode = extra?.errorCode;
    this.errorRelatedTo = extra?.errorRelatedTo;
  }
}

function cleanEnvValue(raw: string | undefined): string {
  const trimmed = String(raw || "").trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function stripHeaderControls(value: string): string {
  return String(value || "").replace(/[\r\n]+/g, " ").trim();
}

function sanitizeCustomId(docType: string, docNumber: string): string {
  return `${docType}:${docNumber}`
    .replace(/[^A-Za-z0-9._:-]/g, "_")
    .slice(0, 64);
}

const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Singleton in-memory cache for the company logo inline PNG so disk I/O & base64 conversion run once.
let cachedLogoInline: SendEmailV3_1.InlinedAttachment | null = null;
let logoCacheAttempted = false;

export function getCachedCompanyLogoInlineAttachment(): SendEmailV3_1.InlinedAttachment | null {
  if (logoCacheAttempted) {
    return cachedLogoInline;
  }
  logoCacheAttempted = true;

  const candidatePaths = [
    path.join(process.cwd(), "public", "pwa-192x192.png"), // 192x192 PNG (~2.3 KB, 3x density for 54-64px logo)
    path.join(process.cwd(), "public", "logo.png"), // 512x512 PNG (~6.4 KB fallback)
  ];

  for (const filePath of candidatePaths) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const buf = fs.readFileSync(filePath);
      if (buf.length === 0) continue;
      cachedLogoInline = {
        ContentType: "image/png",
        Filename: "company-logo.png",
        ContentID: COMPANY_LOGO_CID,
        Base64Content: buf.toString("base64"),
      };
      return cachedLogoInline;
    } catch (err) {
      console.warn(`[Mailjet] Failed to cache company logo from ${filePath}:`, err);
    }
  }

  return null;
}

export function resetMailjetCachesForTesting(): void {
  cachedLogoInline = null;
  logoCacheAttempted = false;
  cachedClientKey = null;
  cachedClientInstance = null;
}

export function getMailjetConfigStatus(): MailjetConfigStatus {
  const apiKey = cleanEnvValue(process.env.MJ_APIKEY_PUBLIC);
  const apiSecret = cleanEnvValue(process.env.MJ_APIKEY_PRIVATE);
  const senderEmail = cleanEnvValue(process.env.MJ_SENDER_EMAIL);
  const senderName =
    stripHeaderControls(cleanEnvValue(process.env.MJ_SENDER_NAME)) ||
    "CV. Batu Emas Group";
  const sandboxMode =
    cleanEnvValue(process.env.MJ_SANDBOX_MODE).toLowerCase() === "true";

  const missingVars: string[] = [];
  if (!apiKey) missingVars.push("MJ_APIKEY_PUBLIC");
  if (!apiSecret) missingVars.push("MJ_APIKEY_PRIVATE");
  if (!senderEmail) missingVars.push("MJ_SENDER_EMAIL");

  let configError: string | null = null;
  if (senderEmail && !SIMPLE_EMAIL_RE.test(senderEmail)) {
    configError = `MJ_SENDER_EMAIL (${senderEmail}) is not a valid email address.`;
  }

  return {
    configured: missingVars.length === 0 && !configError,
    provider: "mailjet",
    senderEmail: senderEmail || null,
    senderName,
    missingVars,
    maxPdfBytes: MAX_EMAIL_PDF_RAW_BYTES,
    sandboxMode,
    configError,
  };
}

let cachedClientKey: string | null = null;
let cachedClientInstance: ReturnType<typeof Mailjet.apiConnect> | null = null;

function getMailjetClient(apiKey: string, apiSecret: string) {
  const cacheKey = `${apiKey}:${apiSecret}`;
  if (cachedClientInstance && cachedClientKey === cacheKey) {
    return cachedClientInstance;
  }
  cachedClientInstance = Mailjet.apiConnect(apiKey, apiSecret, {
    config: { version: "v3.1" },
    options: {
      timeout: 25_000,
      maxBodyLength: 20 * 1024 * 1024,
      maxContentLength: 20 * 1024 * 1024,
    },
  });
  cachedClientKey = cacheKey;
  return cachedClientInstance;
}

function extractMailjetErrorDetails(err: any): {
  statusCode: number;
  message: string;
  errorCode?: string;
  errorRelatedTo?: string[];
} {
  const data = err?.response?.data;
  const v31Errors: SendEmailV3_1.ResponseError[] =
    data?.Messages?.[0]?.Errors || [];
  const firstV31Error = v31Errors[0];

  const statusCandidate = Number(
    firstV31Error?.StatusCode ||
      err?.statusCode ||
      err?.response?.status ||
      502,
  );
  const statusCode =
    statusCandidate >= 400 && statusCandidate < 600 ? statusCandidate : 502;

  if (firstV31Error?.ErrorMessage) {
    const related =
      Array.isArray(firstV31Error.ErrorRelatedTo) &&
      firstV31Error.ErrorRelatedTo.length > 0
        ? ` [${firstV31Error.ErrorRelatedTo.join(", ")}]`
        : "";
    return {
      statusCode,
      message: `${firstV31Error.ErrorMessage}${related}`,
      errorCode: firstV31Error.ErrorCode,
      errorRelatedTo: firstV31Error.ErrorRelatedTo,
    };
  }

  const fallbackMsg =
    data?.ErrorMessage ||
    data?.ErrorInfo ||
    err?.ErrorMessage ||
    err?.originalMessage ||
    err?.response?.statusText ||
    err?.message ||
    "Failed to deliver email via Mailjet.";

  if (statusCode === 401) {
    return {
      statusCode: 401,
      message: `Mailjet authentication failed (401). Check MJ_APIKEY_PUBLIC and MJ_APIKEY_PRIVATE in Secrets. (${String(fallbackMsg)})`,
      errorCode: data?.ErrorCode || err?.ErrorCode,
    };
  }

  return {
    statusCode,
    message: String(fallbackMsg),
    errorCode: data?.ErrorCode || err?.ErrorCode,
    errorRelatedTo: data?.ErrorRelatedTo || err?.ErrorRelatedTo,
  };
}

/**
 * Verifies Mailjet API credentials and checks whether MJ_SENDER_EMAIL is registered
 * and Active via Mailjet REST v3 /sender (does NOT send an email).
 */
export async function verifyMailjetSenderConnection(): Promise<MailjetVerifyResult> {
  const status = getMailjetConfigStatus();
  if (!status.configured || !status.senderEmail) {
    throw new MailjetNotConfiguredError(
      status.missingVars.length > 0 ? status.missingVars : ["MJ_SENDER_EMAIL"],
    );
  }

  const apiKey = cleanEnvValue(process.env.MJ_APIKEY_PUBLIC);
  const apiSecret = cleanEnvValue(process.env.MJ_APIKEY_PRIVATE);
  const client = getMailjetClient(apiKey, apiSecret);

  try {
    const response = await client
      .get("sender", { version: "v3" })
      .request({}, { Email: status.senderEmail });
    const rows = Array.isArray((response?.body as any)?.Data)
      ? ((response.body as any).Data as Array<{ Email?: string; Status?: string }>)
      : [];
    const exactMatch = rows.find(
      (r) => String(r?.Email || "").toLowerCase() === status.senderEmail!.toLowerCase(),
    );
    const domain = status.senderEmail.split("@")[1]?.toLowerCase() || "";
    const domainMatch = rows.find(
      (r) =>
        String(r?.Email || "").toLowerCase() === `*@${domain}` &&
        String(r?.Status || "").toLowerCase() === "active",
    );
    const matched = exactMatch || domainMatch || null;
    const senderStatus = matched?.Status || "Not found";

    if (senderStatus.toLowerCase() === "active") {
      return {
        ok: true,
        senderEmail: status.senderEmail,
        senderStatus,
        message: `Connected to Mailjet. Sender ${status.senderEmail} is Active${status.sandboxMode ? " (Sandbox Mode ON — emails will NOT be delivered)" : ""}.`,
      };
    }

    return {
      ok: false,
      senderEmail: status.senderEmail,
      senderStatus,
      message: `Mailjet credentials are valid, but sender ${status.senderEmail} status is "${senderStatus}". Verify this sender address/domain in your Mailjet dashboard.`,
    };
  } catch (err: any) {
    const details = extractMailjetErrorDetails(err);
    return {
      ok: false,
      senderEmail: status.senderEmail,
      senderStatus: null,
      message: details.message,
    };
  }
}

export async function sendDocumentEmailViaMailjet(
  input: SendDocumentEmailInput,
): Promise<SendDocumentEmailResult> {
  const status = getMailjetConfigStatus();
  if (status.configError) {
    throw new MailjetDeliveryError(status.configError, 400);
  }
  if (!status.configured || !status.senderEmail) {
    throw new MailjetNotConfiguredError(status.missingVars);
  }

  const apiKey = cleanEnvValue(process.env.MJ_APIKEY_PUBLIC);
  const apiSecret = cleanEnvValue(process.env.MJ_APIKEY_PRIVATE);
  const profile = getDivisionProfile(input.division);
  const logoInline = getCachedCompanyLogoInlineAttachment();

  const htmlPart = buildDocumentEmailHtml({
    division: input.division,
    body: input.body,
    logoSrc: `cid:${COMPANY_LOGO_CID}`,
    includeConfidentiality: true,
  });

  const textPart = buildDocumentEmailText({
    division: input.division,
    body: input.body,
  });

  const cleanBase64Attachment = input.attachment?.base64Content
    ? input.attachment.base64Content
        .replace(/^data:application\/pdf;base64,/i, "")
        .replace(/\s+/g, "")
    : null;

  const recipientEmail = input.to.trim();
  const recipientName = input.toName
    ? stripHeaderControls(input.toName)
    : "";

  const message: SendEmailV3_1.Message = {
    From: {
      Email: status.senderEmail,
      Name: stripHeaderControls(`${profile.senderTitle} - ${status.senderName}`),
    },
    To: [
      {
        Email: recipientEmail,
        ...(recipientName ? { Name: recipientName } : {}),
      },
    ],
    Subject: stripHeaderControls(input.subject),
    TextPart: textPart,
    HTMLPart: htmlPart,
    CustomID: sanitizeCustomId(input.docType, input.docNumber),
    ...(logoInline ? { InlinedAttachments: [logoInline] } : {}),
    ...(input.attachment && cleanBase64Attachment
      ? {
          Attachments: [
            {
              ContentType: "application/pdf",
              Filename: input.attachment.filename,
              Base64Content: cleanBase64Attachment,
            },
          ],
        }
      : {}),
  };

  const replyToEmail = cleanEnvValue(process.env.MJ_REPLY_TO_EMAIL);
  if (replyToEmail && SIMPLE_EMAIL_RE.test(replyToEmail)) {
    message.ReplyTo = {
      Email: replyToEmail,
      Name: stripHeaderControls(`${profile.divisionSubtitle} - ${status.senderName}`),
    };
  }

  const client = getMailjetClient(apiKey, apiSecret);
  const requestPayload: SendEmailV3_1.Body = {
    Messages: [message],
    AdvanceErrorHandling: true,
    ...(status.sandboxMode ? { SandboxMode: true } : {}),
  };

  try {
    const response = await client
      .post("send", { version: "v3.1" })
      .request(requestPayload);

    const body = response.body as unknown as SendEmailV3_1.Response;
    const msgResult = body?.Messages?.[0];

    if (!msgResult || msgResult.Status !== "success") {
      const firstErr = msgResult?.Errors?.[0];
      const related =
        Array.isArray(firstErr?.ErrorRelatedTo) &&
        firstErr.ErrorRelatedTo.length > 0
          ? ` [${firstErr.ErrorRelatedTo.join(", ")}]`
          : "";
      const errMsg = firstErr?.ErrorMessage
        ? `${firstErr.ErrorMessage}${related}`
        : "Mailjet rejected the email dispatch request.";
      console.error(
        `[Mailjet] Rejected ${input.docType} ${input.docNumber} -> ${recipientEmail}:`,
        msgResult?.Errors || msgResult || "Empty response",
      );
      throw new MailjetDeliveryError(errMsg, firstErr?.StatusCode || 502, {
        errorCode: firstErr?.ErrorCode,
        errorRelatedTo: firstErr?.ErrorRelatedTo,
      });
    }

    const recipientResult = msgResult.To?.[0];
    if (!recipientResult) {
      console.error(
        `[Mailjet] Success status without recipient confirmation for ${input.docType} ${input.docNumber}`,
      );
      throw new MailjetDeliveryError(
        "Mailjet returned success without a confirmed recipient MessageID.",
        502,
      );
    }

    const messageId = recipientResult.MessageID
      ? String(recipientResult.MessageID)
      : null;

    console.info(
      `[Mailjet] Queued ${input.docType} ${input.docNumber} -> ${recipientEmail} (MessageID: ${messageId || "n/a"}${status.sandboxMode ? ", SANDBOX" : ""})`,
    );

    return {
      success: true,
      provider: "mailjet",
      messageId,
      messageUuid: recipientResult.MessageUUID || null,
      to: recipientEmail,
      attachedFilename: input.attachment?.filename || null,
      sandboxMode: status.sandboxMode,
    };
  } catch (err: any) {
    if (
      err instanceof MailjetDeliveryError ||
      err instanceof MailjetNotConfiguredError
    ) {
      throw err;
    }
    const details = extractMailjetErrorDetails(err);
    console.error(
      `[Mailjet] Delivery error (${details.statusCode}) for ${input.docType} ${input.docNumber} -> ${recipientEmail}: ${details.message}`,
    );
    throw new MailjetDeliveryError(details.message, details.statusCode, {
      errorCode: details.errorCode,
      errorRelatedTo: details.errorRelatedTo,
    });
  }
}
