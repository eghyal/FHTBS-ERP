import { Router, type Response } from "express";
import { z } from "zod";
import db from "../db/database.ts";
import {
  EXECUTIVE_ROLES,
  getActor,
  requireAuth,
  type AuthenticatedRequest,
} from "../middleware/auth.ts";
import { logAudit } from "../utils/audit.ts";
import {
  MAX_EMAIL_PDF_RAW_BYTES,
  MailjetDeliveryError,
  MailjetNotConfiguredError,
  getMailjetConfigStatus,
  sendDocumentEmailViaMailjet,
  verifyMailjetSenderConnection,
} from "../services/mailjetService.ts";

const emailAttachmentSchema = z
  .object({
    filename: z.preprocess(
      (v) =>
        typeof v === "string"
          ? v.trim().replace(/[/\\]+/g, "_ ").replace(/\s{2,}/g, " ")
          : v,
      z
        .string()
        .trim()
        .min(1)
        .max(180)
        .regex(
          /^[A-Za-z0-9._ -]+\.pdf$/i,
          "Attachment filename must be a safe .pdf name.",
        )
        .refine(
          (val) => !val.includes(".."),
          "Attachment filename must be a safe .pdf name.",
        ),
    ),
    contentType: z.literal("application/pdf"),
    base64Content: z.string().trim().min(16).max(10_500_000),
  })
  .superRefine((val, ctx) => {
    const cleaned = val.base64Content
      .replace(/^data:application\/pdf;base64,/i, "")
      .replace(/\s+/g, "");
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Attachment base64Content is malformed.",
      });
      return;
    }
    const approxBytes = Math.floor((cleaned.length * 3) / 4);
    if (approxBytes > MAX_EMAIL_PDF_RAW_BYTES) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `PDF attachment exceeds maximum allowed size of ${Math.round(MAX_EMAIL_PDF_RAW_BYTES / (1024 * 1024))} MB.`,
      });
    }
  });

const sendDocumentEmailSchema = z.object({
  division: z.enum(["sales", "procurement", "hr", "general"]),
  docType: z.string().trim().min(1).max(80),
  docNumber: z.string().trim().min(1).max(120),
  docId: z.string().trim().max(120).optional(),
  to: z.string().trim().email("Invalid recipient email address.").max(254),
  toName: z.string().trim().max(160).optional(),
  subject: z.string().trim().min(1, "Email subject is required.").max(240),
  body: z.string().trim().min(1, "Email body is required.").max(20_000),
  attachment: emailAttachmentSchema.nullable().optional(),
});

const DIVISION_ALLOWED_ROLES: Record<
  z.infer<typeof sendDocumentEmailSchema>["division"],
  string[] | null
> = {
  sales: ["SALES", "ENGINEERING"],
  procurement: ["PURCHASING"],
  hr: ["HR"],
  general: null,
};

function hasDivisionAccess(
  req: AuthenticatedRequest,
  division: z.infer<typeof sendDocumentEmailSchema>["division"],
): boolean {
  const allowed = DIVISION_ALLOWED_ROLES[division];
  if (!allowed) return true;
  const roleUpper = (req.userRole || "").toString().trim().toUpperCase();
  const levelUpper = (req.userLevel || "").toString().trim().toUpperCase();
  if (
    EXECUTIVE_ROLES.includes(roleUpper) ||
    levelUpper === "SUPER_ADMIN" ||
    roleUpper === "GOD_MODE"
  ) {
    return true;
  }
  return allowed.includes(roleUpper);
}

export const emailRouter = Router();

emailRouter.get("/api/email/status", requireAuth, (_req, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  res.json(getMailjetConfigStatus());
});

emailRouter.get(
  "/api/email/verify",
  requireAuth,
  async (_req: AuthenticatedRequest, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const result = await verifyMailjetSenderConnection();
      return res.status(result.ok ? 200 : 422).json(result);
    } catch (err: any) {
      if (err instanceof MailjetNotConfiguredError) {
        return res.status(503).json({
          ok: false,
          senderEmail: null,
          senderStatus: null,
          message: err.message,
          missingVars: err.missingVars,
        });
      }
      return res.status(502).json({
        ok: false,
        senderEmail: null,
        senderStatus: null,
        message: err?.message || "Failed to verify Mailjet sender configuration.",
      });
    }
  },
);

emailRouter.post(
  "/api/email/send-document",
  requireAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    const parsed = sendDocumentEmailSchema.safeParse(req.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      const fieldPrefix =
        firstIssue?.path?.length ? `${firstIssue.path.join(".")}: ` : "";
      return res.status(400).json({
        error: firstIssue
          ? `${fieldPrefix}${firstIssue.message}`
          : "Invalid email payload.",
        issues: parsed.error.issues,
      });
    }

    const payload = parsed.data;
    if (!hasDivisionAccess(req, payload.division)) {
      return res.status(403).json({
        error: `Access denied. Your role cannot dispatch ${payload.division} documents via automated email.`,
      });
    }

    try {
      const result = await sendDocumentEmailViaMailjet({
        division: payload.division,
        docType: payload.docType,
        docNumber: payload.docNumber,
        to: payload.to,
        toName: payload.toName,
        subject: payload.subject,
        body: payload.body,
        attachment: payload.attachment ?? null,
      });

      const actor = getActor(req);
      const resourceType =
        payload.division === "sales"
          ? "QUOTATION"
          : payload.division === "procurement"
            ? "PO"
            : payload.division === "hr"
              ? "APPLICATION"
              : "DOCUMENT";
      const resourceId = payload.docId || payload.docNumber;

      if (payload.division === "hr" && payload.docId) {
        try {
          const appRow = db
            .prepare(
              "SELECT id, status, offer_letter_status FROM hr_applications WHERE id = ?",
            )
            .get(payload.docId) as
            | { id: string; status?: string; offer_letter_status?: string }
            | undefined;
          if (
            appRow &&
            String(appRow.status || "").trim().toUpperCase() === "OFFERED" &&
            appRow.offer_letter_status === "AUTHORIZED"
          ) {
            db.prepare(
              "UPDATE hr_applications SET offer_letter_status = 'SENT' WHERE id = ?",
            ).run(appRow.id);
          }
        } catch (err) {
          console.warn(
            "[EmailRoutes] Non-fatal HR offer status update error:",
            err,
          );
        }
      }

      logAudit(
        actor,
        "EMAIL_SENT",
        resourceType,
        resourceId,
        `Automated Mailjet email sent for ${payload.docType} ${payload.docNumber} to ${payload.to}${result.attachedFilename ? ` (PDF: ${result.attachedFilename})` : ""}${result.messageId ? ` [MJ:${result.messageId}]` : ""}`,
      );

      return res.json(result);
    } catch (err: any) {
      if (err instanceof MailjetNotConfiguredError) {
        return res.status(503).json({
          error: err.message,
          code: err.code,
          missingVars: err.missingVars,
          fallbackAllowed: true,
        });
      }
      if (err instanceof MailjetDeliveryError) {
        return res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
          errorCode: err.errorCode,
          errorRelatedTo: err.errorRelatedTo,
          fallbackAllowed: true,
        });
      }
      console.error("[EmailRoutes] Unexpected email send error:", err);
      return res.status(500).json({
        error: "Unexpected error while sending automated email.",
        fallbackAllowed: true,
      });
    }
  },
);
