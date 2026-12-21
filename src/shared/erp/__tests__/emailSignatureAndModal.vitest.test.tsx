import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  COMPANY_LOGO_CID,
  buildDocumentEmailHtml,
  buildEmailSignatureHtml,
  buildEmailSignatureText,
} from "../emailSignatureConfig";
import { SendEmailModal } from "../SendEmailModal";

const mockApiFetch = vi.fn();

vi.mock("@/utils/api", () => ({
  apiFetch: (...args: any[]) => mockApiFetch(...args),
}));

vi.mock("@/shared/ui/Modal", () => ({
  Modal: ({ isOpen, title, children, footer }: any) =>
    isOpen ? (
      <div data-testid="mock-modal">
        <div>{title}</div>
        <div>{children}</div>
        <div>{footer}</div>
      </div>
    ) : null,
}));

describe("Unified Email Signature Config", () => {
  it("renders dynamic division headers with uniform footer and proper-fit CID logo", () => {
    const salesHtml = buildEmailSignatureHtml({ division: "sales" });
    const poHtml = buildEmailSignatureHtml({ division: "procurement" });
    const hrHtml = buildEmailSignatureHtml({ division: "hr" });

    expect(salesHtml).toContain("ADMIN SALES");
    expect(salesHtml).toContain("Sales &amp; Marketing");
    expect(poHtml).toContain("ADMIN PURCHASING");
    expect(poHtml).toContain("Procurement Division");
    expect(hrHtml).toContain("HUMAN CAPITAL");
    expect(hrHtml).toContain("Human Capital &amp; Talent Acquisition");

    for (const html of [salesHtml, poHtml, hrHtml]) {
      expect(html).toContain(`src="cid:${COMPANY_LOGO_CID}"`);
      expect(html).toContain('width="54" height="54"');
      expect(html).toContain("object-fit:contain");
      expect(html).toContain("CV. Batu Emas Group");
      expect(html).toContain("pavingjoss@gmail.com");
      expect(html).not.toContain("data:image/");
      expect(html).not.toContain("icons8.com");
    }
  });

  it("escapes HTML injection inside email body before wrapping signature", () => {
    const html = buildDocumentEmailHtml({
      division: "sales",
      body: 'Hello <script>alert("xss")</script>\n\nLine two & more',
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;");
    expect(html).toContain("Line two &amp; more");
    expect(buildEmailSignatureText("procurement")).toContain("ADMIN PURCHASING");
  });
});

describe("SendEmailModal Mailjet & Fallback Flows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows active Mailjet status and sends automated email with PDF attachment", async () => {
    const getPdfAttachment = vi.fn().mockResolvedValue({
      filename: "Quotation_QT-2026-001.pdf",
      contentType: "application/pdf",
      base64Content: "JVBERi0xLjQKJVBERi0xLjQK",
      byteLength: 18,
    });
    const onSendSuccess = vi.fn();
    const onClose = vi.fn();

    mockApiFetch
      .mockResolvedValueOnce({
        ok: true,
        data: {
          configured: true,
          provider: "mailjet",
          senderEmail: "sales@pavingjoss.com",
          senderName: "CV. Batu Emas Group",
          missingVars: [],
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: {
          success: true,
          messageId: "mj-998877",
          attachedFilename: "Quotation_QT-2026-001.pdf",
        },
      });

    render(
      <SendEmailModal
        isOpen={true}
        onClose={onClose}
        division="sales"
        docType="Quotation"
        docNumber="QT-2026-001"
        docId="qt-1"
        defaultRecipientEmail="buyer@client.co.id"
        defaultRecipientName="PT Client"
        defaultSubject="Quotation - QT-2026-001"
        defaultBody="Dear Client, attached is our quotation."
        defaultAttachmentFilename="Quotation_QT-2026-001.pdf"
        getPdfAttachment={getPdfAttachment}
        onSendSuccess={onSendSuccess}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/Mailjet Automated Delivery Active/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Signature Preview/i }));
    expect(screen.getByAltText("CV Batu Emas Group Logo")).toHaveAttribute(
      "src",
      "/pwa-192x192.png",
    );

    fireEvent.click(screen.getByRole("button", { name: /Send Automated Email/i }));

    await waitFor(() => {
      expect(getPdfAttachment).toHaveBeenCalledTimes(1);
      expect(mockApiFetch).toHaveBeenCalledWith(
        "/api/email/send-document",
        expect.objectContaining({
          method: "POST",
          body: expect.objectContaining({
            division: "sales",
            docType: "Quotation",
            docNumber: "QT-2026-001",
            to: "buyer@client.co.id",
            attachment: expect.objectContaining({
              filename: "Quotation_QT-2026-001.pdf",
              contentType: "application/pdf",
            }),
          }),
        }),
      );
      expect(onSendSuccess).toHaveBeenCalledWith(
        expect.objectContaining({
          channel: "MAILJET",
          to: "buyer@client.co.id",
          messageId: "mj-998877",
        }),
      );
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it("shows unconfigured notice and triggers manual mailto fallback + PDF download", async () => {
    const onDownloadPdf = vi.fn().mockResolvedValue(undefined);
    const onSendSuccess = vi.fn();
    const onClose = vi.fn();

    mockApiFetch.mockResolvedValueOnce({
      ok: true,
      data: {
        configured: false,
        provider: "mailjet",
        senderEmail: null,
        senderName: "CV. Batu Emas Group",
        missingVars: ["MJ_APIKEY_PUBLIC", "MJ_APIKEY_PRIVATE", "MJ_SENDER_EMAIL"],
      },
    });

    render(
      <SendEmailModal
        isOpen={true}
        onClose={onClose}
        division="procurement"
        docType="Purchase Order"
        docNumber="PO-2026-042"
        defaultRecipientEmail="vendor@supplier.id"
        defaultSubject="Purchase Order - PO-2026-042"
        defaultBody="Please process this PO."
        onDownloadPdf={onDownloadPdf}
        onSendSuccess={onSendSuccess}
      />,
    );

    await waitFor(() => {
      expect(
        screen.getByText(/Mailjet Not Configured — Manual Fallback Ready/i),
      ).toBeInTheDocument();
      expect(screen.getByText(/MJ_APIKEY_PUBLIC/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Open Email App \(mailto:\)/i }));

    await waitFor(() => {
      expect(onDownloadPdf).toHaveBeenCalledTimes(1);
      expect(onSendSuccess).toHaveBeenCalledWith(
        expect.objectContaining({
          channel: "MAILTO",
          to: "vendor@supplier.id",
        }),
      );
      expect(screen.getByTestId("manual-handoff-panel")).toBeInTheDocument();
      const retryMailto = screen.getByRole("link", { name: /Retry mailto:/i });
      expect(retryMailto).toHaveAttribute(
        "href",
        expect.stringContaining("mailto:vendor@supplier.id"),
      );
      expect(retryMailto).not.toHaveAttribute("target");
      expect(
        screen.getByRole("link", { name: /Open in Gmail Web/i }),
      ).toHaveAttribute(
        "href",
        expect.stringContaining("mail.google.com/mail/"),
      );
      expect(
        screen.getByRole("button", { name: /Copy Message/i }),
      ).toBeInTheDocument();
    });

    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /^Done$/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("surfaces manual fallback button when automated Mailjet send fails", async () => {
    mockApiFetch
      .mockResolvedValueOnce({
        ok: true,
        data: {
          configured: true,
          provider: "mailjet",
          senderEmail: "hr@pavingjoss.com",
          senderName: "CV. Batu Emas Group",
          missingVars: [],
        },
      })
      .mockResolvedValueOnce({
        ok: false,
        error: "Upstream Mailjet quota exceeded",
        status: 502,
      });

    render(
      <SendEmailModal
        isOpen={true}
        onClose={vi.fn()}
        division="hr"
        docType="Candidate Notice"
        docNumber="APP-101"
        defaultRecipientEmail="candidate@example.com"
        defaultSubject="Update Rekrutmen"
        defaultBody="Halo Kandidat"
        onDownloadPdf={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Send Automated Email/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Send Automated Email/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Upstream Mailjet quota exceeded");
      expect(
        screen.getByRole("button", { name: /Send Manually via Email App/i }),
      ).toBeInTheDocument();
    });
  });

  it("sanitizes '/' to '_ ' in displayed and dispatched attachment filenames", async () => {
    const getPdfAttachment = vi.fn().mockResolvedValue({
      filename: "Quotation_QT/BEG/2026/009.pdf",
      contentType: "application/pdf",
      base64Content: "JVBERi0xLjQKJVBERi0xLjQK",
      byteLength: 18,
    });

    mockApiFetch
      .mockResolvedValueOnce({
        ok: true,
        data: {
          configured: true,
          provider: "mailjet",
          senderEmail: "sales@pavingjoss.com",
          senderName: "CV. Batu Emas Group",
          missingVars: [],
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: {
          success: true,
          messageId: "mj-slash-1",
          attachedFilename: "Quotation_QT_ BEG_ 2026_ 009.pdf",
        },
      });

    render(
      <SendEmailModal
        isOpen={true}
        onClose={vi.fn()}
        division="sales"
        docType="Quotation"
        docNumber="QT/BEG/2026/009"
        defaultRecipientEmail="buyer@client.co.id"
        defaultSubject="Quotation - QT/BEG/2026/009"
        defaultBody="Attached."
        defaultAttachmentFilename="Quotation_QT/BEG/2026/009.pdf"
        getPdfAttachment={getPdfAttachment}
      />,
    );

    await waitFor(() => {
      expect(
        screen.getByText("Quotation_QT_ BEG_ 2026_ 009.pdf"),
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Send Automated Email/i }));

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(
        "/api/email/send-document",
        expect.objectContaining({
          body: expect.objectContaining({
            attachment: expect.objectContaining({
              filename: "Quotation_QT_ BEG_ 2026_ 009.pdf",
            }),
          }),
        }),
      );
    });
  });

  it("calls GET /api/email/verify when clicking Verify Sender and displays result", async () => {
    mockApiFetch
      .mockResolvedValueOnce({
        ok: true,
        data: {
          configured: true,
          provider: "mailjet",
          senderEmail: "sales@pavingjoss.com",
          senderName: "CV. Batu Emas Group",
          missingVars: [],
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: {
          ok: true,
          message: "Connected to Mailjet. Sender sales@pavingjoss.com is Active.",
        },
      });

    render(
      <SendEmailModal
        isOpen={true}
        onClose={vi.fn()}
        division="sales"
        docType="Quotation"
        docNumber="QT-VERIFY-1"
        defaultRecipientEmail="buyer@client.co.id"
        defaultSubject="Verify Test"
        defaultBody="Body"
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Verify Sender/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Verify Sender/i }));

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(
        "/api/email/verify",
        expect.objectContaining({ skipCache: true }),
      );
      expect(
        screen.getByText(/Sender sales@pavingjoss\.com is Active/i),
      ).toBeInTheDocument();
    });
  });

  it("shows error alert instead of closing when HTTP response is ok but success is false", async () => {
    const onClose = vi.fn();
    mockApiFetch
      .mockResolvedValueOnce({
        ok: true,
        data: {
          configured: true,
          provider: "mailjet",
          senderEmail: "sales@pavingjoss.com",
          senderName: "CV. Batu Emas Group",
          missingVars: [],
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: {
          success: false,
          error: "Mailjet did not confirm recipient delivery",
        },
      });

    render(
      <SendEmailModal
        isOpen={true}
        onClose={onClose}
        division="sales"
        docType="Quotation"
        docNumber="QT-UNCONFIRMED"
        defaultRecipientEmail="buyer@client.co.id"
        defaultSubject="Test"
        defaultBody="Body"
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Send Automated Email/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Send Automated Email/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Mailjet did not confirm recipient delivery",
      );
      expect(onClose).not.toHaveBeenCalled();
    });
  });

  it("shows warning alert instead of closing when Mailjet returns sandboxMode true", async () => {
    const onClose = vi.fn();
    mockApiFetch
      .mockResolvedValueOnce({
        ok: true,
        data: {
          configured: true,
          provider: "mailjet",
          senderEmail: "sales@pavingjoss.com",
          senderName: "CV. Batu Emas Group",
          missingVars: [],
          sandboxMode: true,
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: {
          success: true,
          sandboxMode: true,
          messageId: "mj-sandbox-1",
        },
      });

    render(
      <SendEmailModal
        isOpen={true}
        onClose={onClose}
        division="sales"
        docType="Quotation"
        docNumber="QT-SANDBOX"
        defaultRecipientEmail="buyer@client.co.id"
        defaultSubject="Test"
        defaultBody="Body"
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/Sandbox Mode ON/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Send Automated Email/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        /Sandbox Mode is ON/i,
      );
      expect(onClose).not.toHaveBeenCalled();
    });
  });
});

