export type EmailDivisionKey = "sales" | "procurement" | "hr" | "general";

export interface EmailDivisionProfile {
  key: EmailDivisionKey;
  senderTitle: string;
  divisionSubtitle: string;
  departmentTag: string;
}

export const EMAIL_COMPANY_FOOTER = {
  companyName: "CV. Batu Emas Group",
  brandName: "Paving Joss ERP",
  addressLines: [
    "Dusun Petahunan, Gambiran,",
    "Banyuwangi, Jawa Timur",
    "Indonesia",
  ],
  email: "pavingjoss@gmail.com",
  phone: "(+62) 811 1111 3993",
  websiteDisplay: "www.pavingjoss.com",
  websiteUrl: "https://www.pavingjoss.com",
  confidentialityNotice:
    "The content of this email is confidential and intended for the recipient specified in this message only. It is strictly forbidden to share any part of this message with any third party without a written consent of the sender. If you received this message by mistake, please reply to this message and follow with its deletion so that we can ensure such a mistake does not occur in the future.",
} as const;

export const EMAIL_DIVISION_PROFILES: Record<EmailDivisionKey, EmailDivisionProfile> = {
  sales: {
    key: "sales",
    senderTitle: "ADMIN SALES",
    divisionSubtitle: "Sales & Marketing",
    departmentTag: "Sales",
  },
  procurement: {
    key: "procurement",
    senderTitle: "ADMIN PURCHASING",
    divisionSubtitle: "Procurement Division",
    departmentTag: "Procurement",
  },
  hr: {
    key: "hr",
    senderTitle: "HUMAN CAPITAL",
    divisionSubtitle: "Human Capital & Talent Acquisition",
    departmentTag: "Human Capital",
  },
  general: {
    key: "general",
    senderTitle: "CORPORATE ADMIN",
    divisionSubtitle: "Operations & Corporate Support",
    departmentTag: "Operations",
  },
};

export const COMPANY_LOGO_CID = "company-logo";

export function getDivisionProfile(division: EmailDivisionKey): EmailDivisionProfile {
  return EMAIL_DIVISION_PROFILES[division] || EMAIL_DIVISION_PROFILES.general;
}

export function escapeHtml(input: string): string {
  return String(input || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function plainTextBodyToEmailHtml(body: string): string {
  const normalized = String(body || "").replace(/\r\n/g, "\n").trim();
  if (!normalized) return "";
  const paragraphs = normalized.split(/\n{2,}/);
  return paragraphs
    .map((para) => {
      const escapedLines = para
        .split("\n")
        .map((line) => escapeHtml(line))
        .join("<br/>");
      return `<p style="margin:0 0 12px 0;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#1c1917;">${escapedLines}</p>`;
    })
    .join("");
}

export interface BuildSignatureOptions {
  division: EmailDivisionKey;
  logoSrc?: string;
  includeConfidentiality?: boolean;
}

/**
 * Generates an email-client-compatible table signature with a dynamic division header,
 * uniform company footer, zero external tracker hotlinks, and a proper-fit 64x64 logo
 * (matching the 1:1 square company PNG asset without distortion or memory bloat).
 */
export function buildEmailSignatureHtml({
  division,
  logoSrc = `cid:${COMPANY_LOGO_CID}`,
  includeConfidentiality = true,
}: BuildSignatureOptions): string {
  const profile = getDivisionProfile(division);
  const safeLogoSrc = escapeHtml(logoSrc);
  const addressHtml = EMAIL_COMPANY_FOOTER.addressLines
    .map((line) => escapeHtml(line))
    .join("<br/>");

  const confidentialityRow = includeConfidentiality
    ? `
  <tr>
    <td colspan="3" style="padding-top:16px;font-size:9px;color:#78716c;line-height:1.45;text-align:justify;">
      <span style="color:#78716c;">${escapeHtml(EMAIL_COMPANY_FOOTER.confidentialityNotice)}</span>
    </td>
  </tr>`
    : "";

  return `<table cellpadding="0" cellspacing="0" border="0" role="presentation" style="width:100%;max-width:640px;font-family:Arial,Helvetica,sans-serif;background-color:#ffffff;margin-top:20px;border-top:2px solid #b02524;padding-top:16px;border-collapse:collapse;">
  <tr>
    <td colspan="3" style="padding:14px 0 14px 0;">
      <strong style="font-size:16px;color:#b02524;letter-spacing:0.6px;line-height:1.25;">${escapeHtml(profile.senderTitle)}</strong>
      <br/>
      <span style="font-size:12px;color:#57534e;font-weight:600;">${escapeHtml(profile.divisionSubtitle)} &middot; ${escapeHtml(EMAIL_COMPANY_FOOTER.companyName)}</span>
    </td>
  </tr>
  <tr>
    <td width="76" style="width:76px;vertical-align:middle;padding:4px 16px 4px 0;">
      <div style="width:64px;height:64px;border-radius:10px;border:1px solid #e7e5e4;background-color:#fafaf9;padding:4px;box-sizing:border-box;">
        <img src="${safeLogoSrc}" alt="${escapeHtml(EMAIL_COMPANY_FOOTER.companyName)} Logo" width="54" height="54" style="display:block;width:54px;height:54px;max-width:54px;max-height:54px;object-fit:contain;border:0;margin:0 auto;" />
      </div>
    </td>
    <td style="vertical-align:middle;padding:4px 18px;border-left:2px solid #e7e5e4;font-size:12px;color:#44403c;line-height:1.5;">
      <strong style="color:#1c1917;font-size:12px;">${escapeHtml(EMAIL_COMPANY_FOOTER.companyName)}</strong><br/>
      <span>${addressHtml}</span>
    </td>
    <td style="vertical-align:middle;padding:4px 0 4px 18px;border-left:2px solid #e7e5e4;">
      <table cellpadding="0" cellspacing="0" border="0" role="presentation" style="border-collapse:collapse;">
        <tr>
          <td style="vertical-align:middle;padding-right:8px;padding-bottom:5px;font-size:10px;font-weight:700;color:#b02524;text-transform:uppercase;">Email</td>
          <td style="vertical-align:middle;font-size:12px;color:#44403c;padding-bottom:5px;">
            <a href="mailto:${escapeHtml(EMAIL_COMPANY_FOOTER.email)}" style="color:#44403c;text-decoration:none;">${escapeHtml(EMAIL_COMPANY_FOOTER.email)}</a>
          </td>
        </tr>
        <tr>
          <td style="vertical-align:middle;padding-right:8px;padding-bottom:5px;font-size:10px;font-weight:700;color:#b02524;text-transform:uppercase;">Tel</td>
          <td style="vertical-align:middle;font-size:12px;color:#44403c;padding-bottom:5px;">
            <span>${escapeHtml(EMAIL_COMPANY_FOOTER.phone)}</span>
          </td>
        </tr>
        <tr>
          <td style="vertical-align:middle;padding-right:8px;font-size:10px;font-weight:700;color:#b02524;text-transform:uppercase;">Web</td>
          <td style="vertical-align:middle;font-size:12px;color:#44403c;">
            <a href="${escapeHtml(EMAIL_COMPANY_FOOTER.websiteUrl)}" style="color:#44403c;text-decoration:none;">${escapeHtml(EMAIL_COMPANY_FOOTER.websiteDisplay)}</a>
          </td>
        </tr>
      </table>
    </td>
  </tr>${confidentialityRow}
</table>`;
}

export function buildEmailSignatureText(division: EmailDivisionKey): string {
  const profile = getDivisionProfile(division);
  return [
    "",
    "--",
    profile.senderTitle,
    profile.divisionSubtitle,
    "----------------------------------------",
    EMAIL_COMPANY_FOOTER.companyName,
    EMAIL_COMPANY_FOOTER.addressLines.join(" "),
    `Email : ${EMAIL_COMPANY_FOOTER.email}`,
    `Phone : ${EMAIL_COMPANY_FOOTER.phone}`,
    `Web   : ${EMAIL_COMPANY_FOOTER.websiteDisplay}`,
  ].join("\n");
}

export function buildDocumentEmailHtml(params: {
  division: EmailDivisionKey;
  body: string;
  logoSrc?: string;
  includeConfidentiality?: boolean;
}): string {
  const bodyHtml = plainTextBodyToEmailHtml(params.body);
  const signatureHtml = buildEmailSignatureHtml({
    division: params.division,
    logoSrc: params.logoSrc,
    includeConfidentiality: params.includeConfidentiality,
  });

  return `<div style="font-family:Arial,Helvetica,sans-serif;background-color:#ffffff;color:#1c1917;max-width:660px;margin:0 auto;padding:8px 4px;">
  <div>${bodyHtml}</div>
  ${signatureHtml}
</div>`;
}

export function buildDocumentEmailText(params: {
  division: EmailDivisionKey;
  body: string;
}): string {
  const cleanBody = String(params.body || "").trim();
  const signature = buildEmailSignatureText(params.division);
  return `${cleanBody}\n${signature}`;
}

/**
 * Formats any document filename into a safe `.pdf` name:
 * - Converts "/" and "\\" into "_ " (e.g. "Quotation_QT/2026/001.pdf" -> "Quotation_QT_ 2026_ 001.pdf")
 * - Removes parent-directory traversal ("..") and unsafe characters
 * - Guarantees a single ".pdf" extension within 180 characters
 */
export function formatSafePdfFilename(rawName: string): string {
  const withoutExt = String(rawName || "Document")
    .trim()
    .replace(/\.pdf$/i, "");
  const sanitized = withoutExt
    .replace(/[/\\]+/g, "_ ")
    .replace(/\.{2,}/g, "_")
    .replace(/[^A-Za-z0-9._ -]/g, "_")
    .replace(/\s{2,}/g, " ")
    .replace(/^\.+/, "")
    .trim();
  const safeBase = (sanitized || "Document").slice(0, 175).trim() || "Document";
  return `${safeBase}.pdf`;
}

