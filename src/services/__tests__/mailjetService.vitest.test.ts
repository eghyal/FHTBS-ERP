import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Mailjet from "node-mailjet";
import {
  MailjetDeliveryError,
  MailjetNotConfiguredError,
  getCachedCompanyLogoInlineAttachment,
  getMailjetConfigStatus,
  resetMailjetCachesForTesting,
  sendDocumentEmailViaMailjet,
  verifyMailjetSenderConnection,
} from "../mailjetService";

const mockRequest = vi.fn();
const mockGetRequest = vi.fn();
const mockPost = vi.fn(() => ({ request: mockRequest }));
const mockGet = vi.fn(() => ({ request: mockGetRequest }));

vi.mock("node-mailjet", () => ({
  default: {
    apiConnect: vi.fn(() => ({
      post: mockPost,
      get: mockGet,
    })),
  },
}));

describe("mailjetService", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    resetMailjetCachesForTesting();
    delete process.env.MJ_APIKEY_PUBLIC;
    delete process.env.MJ_APIKEY_PRIVATE;
    delete process.env.MJ_SENDER_EMAIL;
    delete process.env.MJ_SENDER_NAME;
    delete process.env.MJ_REPLY_TO_EMAIL;
    delete process.env.MJ_SANDBOX_MODE;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    resetMailjetCachesForTesting();
  });

  it("reports missing configuration variables cleanly without exposing secrets", () => {
    const status = getMailjetConfigStatus();
    expect(status.configured).toBe(false);
    expect(status.missingVars).toEqual([
      "MJ_APIKEY_PUBLIC",
      "MJ_APIKEY_PRIVATE",
      "MJ_SENDER_EMAIL",
    ]);
    expect(status.senderEmail).toBeNull();
  });

  it("throws MailjetNotConfiguredError when attempting send without credentials", async () => {
    await expect(
      sendDocumentEmailViaMailjet({
        division: "sales",
        docType: "Quotation",
        docNumber: "QT-001",
        to: "client@example.com",
        subject: "Quotation QT-001",
        body: "Body",
      }),
    ).rejects.toBeInstanceOf(MailjetNotConfiguredError);
  });

  it("caches a compact inline company PNG logo singleton (< 10KB base64)", () => {
    const first = getCachedCompanyLogoInlineAttachment();
    const second = getCachedCompanyLogoInlineAttachment();
    expect(first).not.toBeNull();
    expect(first).toBe(second);
    expect(first?.ContentType).toBe("image/png");
    expect(first?.ContentID).toBe("company-logo");
    expect(first?.Base64Content.length).toBeLessThan(12_000);
  });

  it("dispatches Mailjet v3.1 message with CID logo, PDF attachment, and division header", async () => {
    process.env.MJ_APIKEY_PUBLIC = "pub-key-test";
    process.env.MJ_APIKEY_PRIVATE = "priv-key-test";
    process.env.MJ_SENDER_EMAIL = "erp@pavingjoss.com";
    process.env.MJ_SENDER_NAME = "CV. Batu Emas Group";

    mockRequest.mockResolvedValueOnce({
      body: {
        Messages: [
          {
            Status: "success",
            To: [{ Email: "vendor@supplier.id", MessageID: 123456789, MessageUUID: "uuid-1" }],
          },
        ],
      },
    });

    const result = await sendDocumentEmailViaMailjet({
      division: "procurement",
      docType: "Purchase Order",
      docNumber: "PO-2026-088",
      to: "vendor@supplier.id",
      toName: "PT Supplier Utama",
      subject: "Purchase Order - PO-2026-088",
      body: "Dear Supplier,\nPlease find attached our PO.",
      attachment: {
        filename: "PO_PO-2026-088.pdf",
        contentType: "application/pdf",
        base64Content: "JVBERi0xLjQK",
      },
    });

    expect(Mailjet.apiConnect).toHaveBeenCalledWith(
      "pub-key-test",
      "priv-key-test",
      {
        config: { version: "v3.1" },
        options: {
          timeout: 25_000,
          maxBodyLength: 20 * 1024 * 1024,
          maxContentLength: 20 * 1024 * 1024,
        },
      },
    );
    expect(mockPost).toHaveBeenCalledWith("send", { version: "v3.1" });
    expect(mockRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        AdvanceErrorHandling: true,
        Messages: [
          expect.objectContaining({
            From: {
              Email: "erp@pavingjoss.com",
              Name: "ADMIN PURCHASING - CV. Batu Emas Group",
            },
            To: [{ Email: "vendor@supplier.id", Name: "PT Supplier Utama" }],
            Subject: "Purchase Order - PO-2026-088",
            HTMLPart: expect.stringContaining('src="cid:company-logo"'),
            InlinedAttachments: [
              expect.objectContaining({
                ContentID: "company-logo",
                ContentType: "image/png",
              }),
            ],
            Attachments: [
              {
                ContentType: "application/pdf",
                Filename: "PO_PO-2026-088.pdf",
                Base64Content: "JVBERi0xLjQK",
              },
            ],
          }),
        ],
      }),
    );

    expect(result).toEqual({
      success: true,
      provider: "mailjet",
      messageId: "123456789",
      messageUuid: "uuid-1",
      to: "vendor@supplier.id",
      attachedFilename: "PO_PO-2026-088.pdf",
      sandboxMode: false,
    });
  });

  it("extracts Mailjet v3.1 Messages[0].Errors details on rejected HTTP 400", async () => {
    process.env.MJ_APIKEY_PUBLIC = "pub-key";
    process.env.MJ_APIKEY_PRIVATE = "priv-key";
    process.env.MJ_SENDER_EMAIL = "erp@pavingjoss.com";

    mockRequest.mockRejectedValueOnce({
      statusCode: 400,
      response: {
        status: 400,
        data: {
          Messages: [
            {
              Status: "error",
              Errors: [
                {
                  ErrorCode: "send-0006",
                  StatusCode: 400,
                  ErrorMessage: "Sender address is not active",
                  ErrorRelatedTo: ["From"],
                },
              ],
            },
          ],
        },
      },
    });

    await expect(
      sendDocumentEmailViaMailjet({
        division: "sales",
        docType: "Quotation",
        docNumber: "QT-400",
        to: "client@example.com",
        subject: "Quotation QT-400",
        body: "Body",
      }),
    ).rejects.toMatchObject({
      name: "MailjetDeliveryError",
      statusCode: 400,
      errorCode: "send-0006",
      errorRelatedTo: ["From"],
      message: "Sender address is not active [From]",
    });
  });

  it("rejects Mailjet success responses without recipient MessageID confirmation", async () => {
    process.env.MJ_APIKEY_PUBLIC = "pub-key";
    process.env.MJ_APIKEY_PRIVATE = "priv-key";
    process.env.MJ_SENDER_EMAIL = "erp@pavingjoss.com";

    mockRequest.mockResolvedValueOnce({
      body: {
        Messages: [{ Status: "success", To: [] }],
      },
    });

    await expect(
      sendDocumentEmailViaMailjet({
        division: "sales",
        docType: "Quotation",
        docNumber: "QT-EMPTY",
        to: "client@example.com",
        subject: "Quotation QT-EMPTY",
        body: "Body",
      }),
    ).rejects.toBeInstanceOf(MailjetDeliveryError);
  });

  it("sanitizes CustomID to 64 chars and strips surrounding quotes from env vars", async () => {
    process.env.MJ_APIKEY_PUBLIC = ' "pub-quoted" ';
    process.env.MJ_APIKEY_PRIVATE = "'priv-quoted'";
    process.env.MJ_SENDER_EMAIL = '"erp@pavingjoss.com"';

    const status = getMailjetConfigStatus();
    expect(status.configured).toBe(true);
    expect(status.senderEmail).toBe("erp@pavingjoss.com");

    mockRequest.mockResolvedValueOnce({
      body: {
        Messages: [
          {
            Status: "success",
            To: [{ Email: "client@example.com", MessageID: 999 }],
          },
        ],
      },
    });

    await sendDocumentEmailViaMailjet({
      division: "hr",
      docType: "Candidate Notice Very Long Document Type Name",
      docNumber: "APP/2026/00001/EXTENDED/SEGMENT/EXTRA/1234567890",
      to: "client@example.com",
      subject: "Subject\r\nInjected",
      body: "Body",
    });

    expect(Mailjet.apiConnect).toHaveBeenCalledWith(
      "pub-quoted",
      "priv-quoted",
      expect.any(Object),
    );
    const payload = mockRequest.mock.calls[0][0];
    const customId = payload.Messages[0].CustomID as string;
    expect(customId.length).toBeLessThanOrEqual(64);
    expect(customId).toMatch(/^[A-Za-z0-9._:-]+$/);
    expect(payload.Messages[0].Subject).toBe("Subject Injected");
  });

  it("verifies Active and unverified senders via Mailjet v3 /sender", async () => {
    process.env.MJ_APIKEY_PUBLIC = "pub-key";
    process.env.MJ_APIKEY_PRIVATE = "priv-key";
    process.env.MJ_SENDER_EMAIL = "erp@pavingjoss.com";

    mockGetRequest.mockResolvedValueOnce({
      body: {
        Data: [{ Email: "erp@pavingjoss.com", Status: "Active" }],
      },
    });

    const activeRes = await verifyMailjetSenderConnection();
    expect(mockGet).toHaveBeenCalledWith("sender", { version: "v3" });
    expect(activeRes.ok).toBe(true);
    expect(activeRes.senderStatus).toBe("Active");

    mockGetRequest.mockResolvedValueOnce({
      body: {
        Data: [{ Email: "erp@pavingjoss.com", Status: "Inactive" }],
      },
    });

    const inactiveRes = await verifyMailjetSenderConnection();
    expect(inactiveRes.ok).toBe(false);
    expect(inactiveRes.senderStatus).toBe("Inactive");
    expect(inactiveRes.message).toContain("Inactive");
  });
});
