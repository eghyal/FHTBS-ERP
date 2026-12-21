import React, { useEffect, useMemo, useState } from "react";
import { Modal } from "@/shared/ui/Modal";
import { Button } from "@/shared/ui/Button";
import { Input } from "@/shared/ui/Input";
import {
  Mail,
  Send,
  Loader2,
  AlertCircle,
  Phone,
  CheckCircle2,
  AlertTriangle,
  Paperclip,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Copy,
  ShieldCheck,
} from "lucide-react";
import { cn } from "@/utils/format";
import { apiFetch } from "@/utils/api";
import type { PdfAttachmentPayload } from "@/services/pdfExportService";
import {
  buildEmailSignatureText,
  EMAIL_COMPANY_FOOTER,
  formatSafePdfFilename,
  getDivisionProfile,
  type EmailDivisionKey,
} from "./emailSignatureConfig";
import {
  copyTextSafely,
  launchManualMailtoWithSignature,
  type ManualMailtoDispatchResult,
} from "./manualEmailFallback";

export interface MailjetStatusPayload {
  configured: boolean;
  provider: "mailjet";
  senderEmail: string | null;
  senderName: string;
  missingVars: string[];
  maxPdfBytes?: number;
  sandboxMode?: boolean;
  configError?: string | null;
}

interface MailjetVerifyState {
  ok: boolean;
  message: string;
}

export interface SendEmailDispatchSuccess {
  channel: "MAILJET" | "MAILTO" | "WHATSAPP";
  to: string;
  subject: string;
  messageId?: string | null;
  attachedFilename?: string | null;
  copiedSignature?: boolean;
}

export interface SendEmailModalProps {
  isOpen: boolean;
  onClose: () => void;
  division?: EmailDivisionKey;
  docType: string;
  docNumber: string;
  docId?: string;
  defaultRecipientEmail?: string;
  defaultRecipientPhone?: string;
  defaultRecipientName?: string;
  defaultSubject: string;
  defaultBody: string;
  defaultAttachmentFilename?: string;
  allowOptionalAttachment?: boolean;
  getPdfAttachment?: () => Promise<PdfAttachmentPayload | null>;
  onDownloadPdf?: () => Promise<void>;
  onSend?: (data: { to: string; subject: string; body: string }) => Promise<void>;
  onSendSuccess?: (info: SendEmailDispatchSuccess) => Promise<void> | void;
}

function inferDivision(docType: string): EmailDivisionKey {
  const lower = docType.toLowerCase();
  if (lower.includes("quotation")) return "sales";
  if (lower.includes("purchase order") || lower === "po") return "procurement";
  if (lower.includes("candidate") || lower.includes("offer")) return "hr";
  return "general";
}

export function SendEmailModal({
  isOpen,
  onClose,
  division,
  docType,
  docNumber,
  docId,
  defaultRecipientEmail = "",
  defaultRecipientPhone = "",
  defaultRecipientName = "",
  defaultSubject,
  defaultBody,
  defaultAttachmentFilename,
  allowOptionalAttachment = false,
  getPdfAttachment,
  onDownloadPdf,
  onSend,
  onSendSuccess,
}: SendEmailModalProps) {
  const resolvedDivision = division || inferDivision(docType);
  const divisionProfile = useMemo(
    () => getDivisionProfile(resolvedDivision),
    [resolvedDivision],
  );
  const resolvedAttachmentFilename = useMemo(
    () =>
      formatSafePdfFilename(
        defaultAttachmentFilename ||
          `${docType.replace(/\s+/g, "_")}_${docNumber}.pdf`,
      ),
    [defaultAttachmentFilename, docType, docNumber],
  );

  const [recipientEmail, setRecipientEmail] = useState(defaultRecipientEmail);
  const [recipientPhone, setRecipientPhone] = useState(defaultRecipientPhone);
  const [subject, setSubject] = useState(defaultSubject);
  const [body, setBody] = useState(defaultBody);
  const [attachPdf, setAttachPdf] = useState(true);
  const [showSignaturePreview, setShowSignaturePreview] = useState(false);

  const [isCheckingStatus, setIsCheckingStatus] = useState(false);
  const [mailjetStatus, setMailjetStatus] = useState<MailjetStatusPayload | null>(null);
  const [statusFetchFailed, setStatusFetchFailed] = useState(false);
  const [isVerifyingSender, setIsVerifyingSender] = useState(false);
  const [verifyState, setVerifyState] = useState<MailjetVerifyState | null>(null);

  const [isSubmittingEmail, setIsSubmittingEmail] = useState(false);
  const [isPreparingPdf, setIsPreparingPdf] = useState(false);
  const [isSubmittingManual, setIsSubmittingManual] = useState(false);
  const [isSubmittingWa, setIsSubmittingWa] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showFallbackAction, setShowFallbackAction] = useState(false);
  const [manualHandoff, setManualHandoff] = useState<
    (ManualMailtoDispatchResult & { to: string }) | null
  >(null);
  const [copiedManualNotice, setCopiedManualNotice] = useState(false);
  const errorAlertRef = React.useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (errorMessage && errorAlertRef.current) {
      errorAlertRef.current.scrollIntoView?.({
        block: "nearest",
        behavior: "smooth",
      });
    }
  }, [errorMessage]);

  useEffect(() => {
    if (!isOpen) return;
    setRecipientEmail(defaultRecipientEmail || "");
    setRecipientPhone(defaultRecipientPhone || "");
    setSubject(defaultSubject || "");
    setBody(defaultBody || "");
    setAttachPdf(true);
    setErrorMessage(null);
    setShowFallbackAction(false);
    setVerifyState(null);
    setManualHandoff(null);
    setCopiedManualNotice(false);

    const controller = new AbortController();
    setIsCheckingStatus(true);
    setStatusFetchFailed(false);

    apiFetch<MailjetStatusPayload>("/api/email/status", {
      signal: controller.signal,
      skipCache: true,
    })
      .then((res) => {
        if (controller.signal.aborted || res.aborted) return;
        if (res.ok && res.data) {
          setMailjetStatus(res.data);
          setShowFallbackAction(!res.data.configured);
        } else {
          setStatusFetchFailed(true);
          setShowFallbackAction(true);
        }
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setStatusFetchFailed(true);
        setShowFallbackAction(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsCheckingStatus(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [
    isOpen,
    defaultRecipientEmail,
    defaultRecipientPhone,
    defaultSubject,
    defaultBody,
    docNumber,
  ]);

  const formatWhatsAppNumber = (phone: string) => {
    if (!phone) return "";
    let cleaned = phone.replace(/\D/g, "");
    if (cleaned.startsWith("0")) {
      cleaned = "62" + cleaned.substring(1);
    }
    return cleaned;
  };

  const trimmedEmail = recipientEmail.trim();
  const trimmedSubject = subject.trim();
  const trimmedBody = body.trim();
  const formattedWaPhone = formatWhatsAppNumber(recipientPhone.trim());

  const hasEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail);
  const hasSubject = trimmedSubject.length > 0;
  const hasBody = trimmedBody.length > 0;
  const hasPhone = formattedWaPhone.length >= 8;
  const canSendEmail = hasEmail && hasSubject && hasBody;

  const isBusy =
    isSubmittingEmail ||
    isPreparingPdf ||
    isSubmittingManual ||
    isSubmittingWa;

  const hasPdfCapability = Boolean(getPdfAttachment || onDownloadPdf);
  const isMailjetConfigured = Boolean(mailjetStatus?.configured);

  const handleVerifySender = async () => {
    setIsVerifyingSender(true);
    setVerifyState(null);
    try {
      const res = await apiFetch<{ ok?: boolean; message?: string }>(
        "/api/email/verify",
        { skipCache: true, timeoutMs: 15_000 },
      );
      if (res.ok && res.data?.ok) {
        setVerifyState({
          ok: true,
          message: res.data.message || "Mailjet sender verified and Active.",
        });
      } else {
        setVerifyState({
          ok: false,
          message:
            res.error ||
            res.data?.message ||
            "Could not verify Mailjet sender configuration.",
        });
        setShowFallbackAction(true);
      }
    } catch (err: any) {
      setVerifyState({
        ok: false,
        message: err?.message || "Failed to contact Mailjet verification endpoint.",
      });
    } finally {
      setIsVerifyingSender(false);
    }
  };

  const handleAutomatedSend = async () => {
    if (!hasEmail) {
      setErrorMessage("Please enter a valid recipient email address before sending.");
      return;
    }
    if (!hasSubject || !hasBody) {
      setErrorMessage("Subject and message body are required before sending.");
      return;
    }

    setErrorMessage(null);
    setManualHandoff(null);
    setIsSubmittingEmail(true);

    try {
      let attachmentPayload: PdfAttachmentPayload | null = null;
      if (attachPdf && getPdfAttachment) {
        setIsPreparingPdf(true);
        try {
          attachmentPayload = await getPdfAttachment();
        } finally {
          setIsPreparingPdf(false);
        }
      }

      const res = await apiFetch<{
        success?: boolean;
        messageId?: string | null;
        attachedFilename?: string | null;
        fallbackAllowed?: boolean;
        sandboxMode?: boolean;
        error?: string;
        errorCode?: string;
      }>("/api/email/send-document", {
        method: "POST",
        body: {
          division: resolvedDivision,
          docType,
          docNumber,
          docId,
          to: trimmedEmail,
          toName: defaultRecipientName || undefined,
          subject: trimmedSubject,
          body: trimmedBody,
          attachment: attachmentPayload
            ? {
                filename: formatSafePdfFilename(attachmentPayload.filename),
                contentType: attachmentPayload.contentType,
                base64Content: attachmentPayload.base64Content,
              }
            : null,
        },
        timeoutMs: 35_000,
      });

      if (!res.ok || res.data?.success !== true) {
        setShowFallbackAction(true);
        setErrorMessage(
          res.error ||
            res.data?.error ||
            "Mailjet automated delivery was not confirmed. Check your Mailjet Secrets/sender status or use the manual fallback below.",
        );
        return;
      }

      if (res.data?.sandboxMode) {
        setErrorMessage(
          "Mailjet Sandbox Mode is ON (MJ_SANDBOX_MODE=true): Mailjet accepted the request in test mode, so the email was NOT actually delivered to the recipient.",
        );
        return;
      }

      await onSendSuccess?.({
        channel: "MAILJET",
        to: trimmedEmail,
        subject: trimmedSubject,
        messageId: res.data?.messageId || null,
        attachedFilename:
          res.data?.attachedFilename || attachmentPayload?.filename || null,
      });
      onClose();
    } catch (err: any) {
      setShowFallbackAction(true);
      setErrorMessage(
        err?.message ||
          "Failed to dispatch automated email. Please try the manual mailto fallback.",
      );
    } finally {
      setIsPreparingPdf(false);
      setIsSubmittingEmail(false);
    }
  };

  const handleManualMailtoClick = async () => {
    if (!hasEmail) {
      setErrorMessage("Please enter a valid recipient email address before sending.");
      return;
    }
    if (!hasSubject || !hasBody) {
      setErrorMessage("Subject and message body are required before sending.");
      return;
    }

    setErrorMessage(null);
    setIsSubmittingManual(true);

    try {
      if (attachPdf && onDownloadPdf) {
        setIsPreparingPdf(true);
        try {
          await onDownloadPdf();
        } finally {
          setIsPreparingPdf(false);
        }
      }

      if (onSend) {
        await onSend({
          to: trimmedEmail,
          subject: trimmedSubject,
          body: trimmedBody,
        });
        await onSendSuccess?.({
          channel: "MAILTO",
          to: trimmedEmail,
          subject: trimmedSubject,
          attachedFilename: attachPdf ? resolvedAttachmentFilename : null,
        });
        onClose();
        return;
      }

      const result = await launchManualMailtoWithSignature({
        to: trimmedEmail,
        subject: trimmedSubject,
        body: trimmedBody,
        division: resolvedDivision,
      });

      setManualHandoff({
        ...result,
        to: trimmedEmail,
      });

      await onSendSuccess?.({
        channel: "MAILTO",
        to: trimmedEmail,
        subject: trimmedSubject,
        attachedFilename: attachPdf ? resolvedAttachmentFilename : null,
        copiedSignature: result.copiedSignature || result.copiedFullMessage,
      });
    } catch (err: any) {
      setErrorMessage(
        err?.message || "Failed to open email client. Please try again.",
      );
    } finally {
      setIsPreparingPdf(false);
      setIsSubmittingManual(false);
    }
  };

  const handleCopyManualMessage = async () => {
    const fullText = `${trimmedBody}\n${buildEmailSignatureText(resolvedDivision)}`;
    const ok = await copyTextSafely(fullText);
    setCopiedManualNotice(ok);
    if (!ok) {
      setErrorMessage("Clipboard access was blocked by the browser. Please copy the message text manually.");
    }
  };

  const handleWaClick = async () => {
    if (!hasPhone) {
      setErrorMessage("Please enter a valid WhatsApp phone number before sending.");
      return;
    }
    setErrorMessage(null);
    setIsSubmittingWa(true);
    try {
      if (attachPdf && onDownloadPdf) {
        setIsPreparingPdf(true);
        try {
          await onDownloadPdf();
        } finally {
          setIsPreparingPdf(false);
        }
      }
      const waUrl = `https://wa.me/${formattedWaPhone}?text=${encodeURIComponent(trimmedBody)}`;
      const a = document.createElement("a");
      a.href = waUrl;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);

      await onSendSuccess?.({
        channel: "WHATSAPP",
        to: recipientPhone.trim(),
        subject: trimmedSubject,
      });
      onClose();
    } catch (err: any) {
      setErrorMessage(err?.message || "Failed to open WhatsApp. Please try again.");
    } finally {
      setIsPreparingPdf(false);
      setIsSubmittingWa(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="lg"
      title={
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-stone-100 border border-stone-200 flex items-center justify-center shrink-0">
            <Send className="w-4 h-4 text-stone-700" />
          </div>
          <div>
            <h3 className="text-base font-bold text-stone-900 leading-tight">
              Send Document
            </h3>
            <p className="text-[10px] text-stone-400 font-bold uppercase tracking-widest mt-0.5">
              {docType.toUpperCase()} - {docNumber}
            </p>
          </div>
        </div>
      }
      contentClassName="p-0 flex flex-col min-h-0"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2 w-full">
          <span className="text-[11px] text-stone-500 font-medium">
            Division: <strong className="text-stone-800">{divisionProfile.divisionSubtitle}</strong>
          </span>
          <Button
            variant="secondary"
            type="button"
            onClick={onClose}
            disabled={isBusy}
          >
            Close
          </Button>
        </div>
      }
    >
      <div className="p-5 sm:p-6 space-y-4">
        {/* Mailjet Live Configuration Status Banner */}
        <div
          data-testid="mailjet-status-banner"
          className={cn(
            "p-3.5 rounded-2xl border flex items-start gap-3 transition-colors",
            isCheckingStatus
              ? "bg-stone-50 border-stone-200 text-stone-700"
              : isMailjetConfigured
                ? "bg-emerald-50/80 border-emerald-200 text-emerald-900"
                : "bg-amber-50/90 border-amber-200 text-amber-900",
          )}
        >
          {isCheckingStatus ? (
            <Loader2 className="w-4 h-4 animate-spin shrink-0 mt-0.5 text-stone-500" />
          ) : isMailjetConfigured ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
          )}
          <div className="text-xs leading-relaxed flex-1 min-w-0">
            {isCheckingStatus ? (
              <span className="font-semibold">
                Checking Mailjet automated email configuration...
              </span>
            ) : isMailjetConfigured ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-emerald-900">
                    Mailjet Automated Delivery Active
                    {mailjetStatus?.sandboxMode ? " (Sandbox Mode ON)" : ""}
                  </div>
                  <button
                    type="button"
                    onClick={handleVerifySender}
                    disabled={isVerifyingSender || isBusy}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-emerald-300 bg-white/80 hover:bg-white text-[11px] font-bold text-emerald-800 cursor-pointer disabled:opacity-60"
                  >
                    {isVerifyingSender ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <ShieldCheck className="w-3 h-3" />
                    )}
                    <span>Verify Sender</span>
                  </button>
                </div>
                <div className="text-emerald-800/90 mt-0.5">
                  Sending directly as{" "}
                  <strong>{divisionProfile.senderTitle}</strong> ({mailjetStatus?.senderEmail})
                  {hasPdfCapability && attachPdf
                    ? " with automatic PDF attachment and inline company logo."
                    : " with standardized division signature."}
                </div>
                {mailjetStatus?.sandboxMode && (
                  <div className="mt-1.5 px-2.5 py-1.5 rounded-lg bg-amber-100 border border-amber-300 text-amber-900 font-semibold text-[11px]">
                    Warning: MJ_SANDBOX_MODE is enabled. Mailjet will simulate sending without delivering emails.
                  </div>
                )}
                {verifyState && (
                  <div
                    className={cn(
                      "mt-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold",
                      verifyState.ok
                        ? "bg-emerald-100/80 border-emerald-300 text-emerald-900"
                        : "bg-rose-50 border-rose-200 text-rose-800",
                    )}
                  >
                    {verifyState.message}
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="font-bold text-amber-900">
                  {statusFetchFailed
                    ? "Email Status Unavailable — Manual Fallback Ready"
                    : mailjetStatus?.configError
                      ? "Mailjet Configuration Error — Manual Fallback Ready"
                      : "Mailjet Not Configured — Manual Fallback Ready"}
                </div>
                <div className="text-amber-800/90 mt-0.5">
                  {mailjetStatus?.configError
                    ? `${mailjetStatus.configError} `
                    : mailjetStatus?.missingVars?.length
                      ? `Missing server Secrets: ${mailjetStatus.missingVars.join(", ")}. `
                      : "Automated Mailjet delivery is currently offline. "}
                  Use <strong>Open Email App (mailto:)</strong> or <strong>Gmail Web</strong> to send manually with downloaded PDF &amp; signature.
                </div>
              </>
            )}
          </div>
        </div>

        {/* Recipient Contact Details */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input
            label="Recipient Email"
            type="email"
            value={recipientEmail}
            onChange={(e) => {
              setRecipientEmail(e.target.value);
              if (errorMessage) setErrorMessage(null);
            }}
            placeholder="partner@company.com"
            leftIcon={<Mail className="w-3.5 h-3.5" />}
            disabled={isBusy}
          />
          <Input
            label="WhatsApp Number"
            type="tel"
            value={recipientPhone}
            onChange={(e) => {
              setRecipientPhone(e.target.value);
              if (errorMessage) setErrorMessage(null);
            }}
            placeholder="08xx / +628xx"
            leftIcon={<Phone className="w-3.5 h-3.5" />}
            disabled={isBusy}
          />
        </div>

        {/* Subject & Message Body */}
        <Input
          label="Email Subject"
          type="text"
          value={subject}
          onChange={(e) => {
            setSubject(e.target.value);
            if (errorMessage) setErrorMessage(null);
          }}
          placeholder="Document subject"
          disabled={isBusy}
        />

        <div className="space-y-1.5">
          <label
            htmlFor="send-email-body"
            className="block text-xs font-semibold text-stone-700"
          >
            Message Body
          </label>
          <textarea
            id="send-email-body"
            rows={5}
            value={body}
            onChange={(e) => {
              setBody(e.target.value);
              if (errorMessage) setErrorMessage(null);
            }}
            disabled={isBusy}
            className="w-full rounded-xl border border-stone-200 bg-white px-3.5 py-2.5 text-xs text-stone-800 leading-relaxed focus:outline-none focus:ring-2 focus:ring-stone-900/15 focus:border-stone-400 disabled:bg-stone-50"
          />
        </div>

        {/* PDF Attachment Badge */}
        {hasPdfCapability && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-stone-50 border border-stone-200 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <Paperclip className="w-4 h-4 text-rose-700 shrink-0" />
              <div className="min-w-0">
                <div className="font-semibold text-stone-900 truncate">
                  {resolvedAttachmentFilename}
                </div>
                <div className="text-[11px] text-stone-500">
                  {attachPdf
                    ? isMailjetConfigured
                      ? "Attached automatically to Mailjet email"
                      : "Automatically downloaded for manual email/WhatsApp attachment"
                    : "PDF attachment skipped for this notice"}
                </div>
              </div>
            </div>
            {allowOptionalAttachment && (
              <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-stone-700 cursor-pointer select-none min-h-[32px] px-1">
                <input
                  type="checkbox"
                  checked={attachPdf}
                  onChange={(e) => setAttachPdf(e.target.checked)}
                  disabled={isBusy}
                  className="rounded border-stone-300 text-stone-900 focus:ring-stone-900"
                />
                <span>Attach PDF</span>
              </label>
            )}
          </div>
        )}

        {/* Standardized Signature Preview */}
        <div className="rounded-xl border border-stone-200 bg-white overflow-hidden">
          <button
            type="button"
            onClick={() => setShowSignaturePreview((prev) => !prev)}
            className="w-full min-h-[44px] px-3.5 py-2 flex items-center justify-between text-xs font-semibold text-stone-700 hover:bg-stone-50 transition-colors cursor-pointer"
          >
            <span>
              Signature Preview ({divisionProfile.senderTitle} · {divisionProfile.divisionSubtitle})
            </span>
            {showSignaturePreview ? (
              <ChevronUp className="w-4 h-4 text-stone-400" />
            ) : (
              <ChevronDown className="w-4 h-4 text-stone-400" />
            )}
          </button>
          {showSignaturePreview && (
            <div className="px-4 pb-4 pt-3 border-t border-stone-200 bg-stone-50/50 space-y-3">
              <div className="border-t-2 border-[#b02524] pt-2.5 bg-white p-3.5 rounded-lg border border-stone-200">
                <div className="text-sm font-extrabold text-[#b02524] tracking-wide">
                  {divisionProfile.senderTitle}
                </div>
                <div className="text-[11px] text-stone-500 font-semibold">
                  {divisionProfile.divisionSubtitle} · {EMAIL_COMPANY_FOOTER.companyName}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-3.5">
                  <div className="w-16 h-16 rounded-lg border border-stone-200 bg-stone-50 p-1.5 flex items-center justify-center shrink-0">
                    <img
                      src="/pwa-192x192.png"
                      alt="CV Batu Emas Group Logo"
                      width={52}
                      height={52}
                      className="w-[52px] h-[52px] object-contain block"
                    />
                  </div>
                  <div className="text-[11px] text-stone-600 leading-snug border-l-2 border-stone-200 pl-3">
                    <div className="font-bold text-stone-900">
                      {EMAIL_COMPANY_FOOTER.companyName}
                    </div>
                    {EMAIL_COMPANY_FOOTER.addressLines.map((line) => (
                      <div key={line}>{line}</div>
                    ))}
                  </div>
                  <div className="text-[11px] text-stone-600 leading-snug border-l-2 border-stone-200 pl-3 space-y-0.5">
                    <div>
                      <span className="font-bold text-[#b02524] uppercase text-[9px] mr-1.5">
                        Email
                      </span>
                      {EMAIL_COMPANY_FOOTER.email}
                    </div>
                    <div>
                      <span className="font-bold text-[#b02524] uppercase text-[9px] mr-1.5">
                        Tel
                      </span>
                      {EMAIL_COMPANY_FOOTER.phone}
                    </div>
                    <div>
                      <span className="font-bold text-[#b02524] uppercase text-[9px] mr-1.5">
                        Web
                      </span>
                      {EMAIL_COMPANY_FOOTER.websiteDisplay}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {errorMessage && (
          <div
            ref={errorAlertRef}
            role="alert"
            className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-start gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMessage}</span>
          </div>
        )}

        {manualHandoff && (
          <div
            data-testid="manual-handoff-panel"
            className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 text-amber-950 text-xs space-y-2.5"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="leading-relaxed">
                <div className="font-bold">
                  Draft prepared — email is NOT sent automatically via mailto:
                </div>
                <p className="text-amber-900/90 mt-0.5">
                  Your browser tried to open a draft to <strong>{manualHandoff.to}</strong>.
                  {manualHandoff.bodyWasTruncated
                    ? " Because the message was long for mailto:, the full text & signature were copied to your clipboard (press Ctrl+V)."
                    : manualHandoff.copiedSignature
                      ? " Your division signature was copied to your clipboard (press Ctrl+V)."
                      : ""}
                  {" "}If no email app opened (common in browsers without a default mail handler), use Gmail Web or copy the message below:
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <a
                href={manualHandoff.mailtoUrl}
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg bg-stone-900 hover:bg-stone-800 text-white font-semibold"
              >
                <Mail className="w-3.5 h-3.5" />
                <span>Retry mailto:</span>
              </a>
              <a
                href={manualHandoff.gmailUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg bg-white hover:bg-amber-100 border border-amber-300 text-amber-950 font-semibold"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open in Gmail Web</span>
              </a>
              <button
                type="button"
                onClick={handleCopyManualMessage}
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg bg-white hover:bg-amber-100 border border-amber-300 text-amber-950 font-semibold cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{copiedManualNotice ? "Copied!" : "Copy Message"}</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="ml-auto inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg bg-amber-200/80 hover:bg-amber-200 text-amber-950 font-bold cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        )}

        {/* Primary Action Options */}
        <div className="flex flex-col sm:flex-row items-stretch gap-2.5">
          {isMailjetConfigured ? (
            <Button
              type="button"
              variant={canSendEmail ? "primary" : "secondary"}
              onClick={handleAutomatedSend}
              disabled={!canSendEmail || isBusy}
              className={cn(
                "flex-1 flex items-center justify-center gap-2.5 py-3 h-auto rounded-xl shadow-xs transition-colors",
                canSendEmail
                  ? "bg-stone-900 hover:bg-stone-800 text-white hover:text-white border border-stone-900 hover:border-stone-800"
                  : "bg-stone-100 text-stone-600 hover:bg-stone-100 hover:text-stone-600 border border-stone-200 disabled:opacity-70",
              )}
            >
              {isSubmittingEmail || isPreparingPdf ? (
                <Loader2 className="w-5 h-5 animate-spin shrink-0" />
              ) : (
                <Mail className="w-5 h-5 shrink-0" />
              )}
              <div className="flex flex-col items-start text-left min-w-0">
                <span className="font-semibold text-sm leading-tight">
                  {isPreparingPdf
                    ? "Preparing PDF..."
                    : isSubmittingEmail
                      ? "Sending via Mailjet..."
                      : "Send Automated Email"}
                </span>
                <span className="text-[11px] opacity-85 font-medium truncate w-full max-w-[220px]">
                  {hasEmail ? trimmedEmail : "Enter valid email above"}
                </span>
              </div>
            </Button>
          ) : (
            <Button
              type="button"
              variant={canSendEmail ? "primary" : "secondary"}
              onClick={handleManualMailtoClick}
              disabled={!canSendEmail || isBusy}
              className={cn(
                "flex-1 flex items-center justify-center gap-2.5 py-3 h-auto rounded-xl shadow-xs transition-colors",
                canSendEmail
                  ? "bg-stone-900 hover:bg-stone-800 text-white hover:text-white border border-stone-900 hover:border-stone-800"
                  : "bg-stone-100 text-stone-600 hover:bg-stone-100 hover:text-stone-600 border border-stone-200 disabled:opacity-70",
              )}
            >
              {isSubmittingManual || isPreparingPdf ? (
                <Loader2 className="w-5 h-5 animate-spin shrink-0" />
              ) : (
                <ExternalLink className="w-5 h-5 shrink-0" />
              )}
              <div className="flex flex-col items-start text-left min-w-0">
                <span className="font-semibold text-sm leading-tight">
                  Open Email App (mailto:)
                </span>
                <span className="text-[11px] opacity-85 font-medium truncate w-full max-w-[220px]">
                  {hasEmail ? `Manual fallback to ${trimmedEmail}` : "Enter valid email above"}
                </span>
              </div>
            </Button>
          )}

          <Button
            type="button"
            variant={hasPhone ? "success" : "secondary"}
            onClick={handleWaClick}
            disabled={!hasPhone || isBusy}
            aria-label={
              hasPhone
                ? `Send via WhatsApp (${recipientPhone.trim()})`
                : "Send via WhatsApp (number required)"
            }
            title={
              hasPhone
                ? `Send via WhatsApp (${recipientPhone.trim()})`
                : "Enter a valid phone number above"
            }
            className={cn(
              "sm:w-16 flex-shrink-0 flex items-center justify-center self-stretch h-auto py-3 rounded-xl shadow-xs transition-colors",
              hasPhone
                ? "bg-emerald-600 hover:bg-emerald-700 text-white hover:text-white border border-emerald-600 hover:border-emerald-700"
                : "bg-stone-100 text-stone-600 hover:bg-stone-100 hover:text-stone-600 border border-stone-200 disabled:opacity-70",
            )}
          >
            {isSubmittingWa && !isPreparingPdf ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : (
              <svg
                viewBox="0 0 24 24"
                className="w-6 h-6 fill-current"
                xmlns="http://www.w3.org/2000/svg"
              >
                <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51a12.8 12.8 0 0 0-.57-.01c-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z" />
              </svg>
            )}
          </Button>
        </div>

        {/* Explicit Fallback Button when Mailjet is configured but failed */}
        {isMailjetConfigured && showFallbackAction && (
          <Button
            type="button"
            variant="secondary"
            onClick={handleManualMailtoClick}
            disabled={!canSendEmail || isBusy}
            className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-bold"
          >
            <ExternalLink className="w-4 h-4 shrink-0" />
            <span>Send Manually via Email App (mailto: + Download PDF)</span>
          </Button>
        )}
      </div>
    </Modal>
  );
}
