import { describe, expect, it } from "vitest";
import {
  CareerPortalOtpRequestSchema,
  CareerPortalOtpVerifySchema,
  CustomerUpsertSchema,
  LoginCredentialsSchema,
  VacancyApplicationSchema,
} from "@/schemas/clientSchemas";

describe("clientSchemas Zod validation", () => {
  it("validates login credentials and rejects blank inputs", () => {
    expect(
      LoginCredentialsSchema.safeParse({
        username: "  fc_admin ",
        password: "secret",
      }).success,
    ).toBe(true);

    const missing = LoginCredentialsSchema.safeParse({
      username: "   ",
      password: "",
    });
    expect(missing.success).toBe(false);
  });

  it("enforces email and WhatsApp formats on CareerPortalOtpRequestSchema", () => {
    expect(
      CareerPortalOtpRequestSchema.safeParse({
        channel: "EMAIL",
        target: "candidate@example.com",
      }).success,
    ).toBe(true);

    const badEmail = CareerPortalOtpRequestSchema.safeParse({
      channel: "EMAIL",
      target: "not-an-email",
    });
    expect(badEmail.success).toBe(false);

    expect(
      CareerPortalOtpRequestSchema.safeParse({
        channel: "WHATSAPP",
        target: "0812-3456-7890",
      }).success,
    ).toBe(true);

    const shortPhone = CareerPortalOtpRequestSchema.safeParse({
      channel: "WHATSAPP",
      target: "0812",
    });
    expect(shortPhone.success).toBe(false);
  });

  it("validates 6-digit OTP verification codes", () => {
    expect(
      CareerPortalOtpVerifySchema.safeParse({
        channel: "EMAIL",
        target: "budi@example.com",
        otp_code: "123456",
      }).success,
    ).toBe(true);

    expect(
      CareerPortalOtpVerifySchema.safeParse({
        channel: "EMAIL",
        target: "budi@example.com",
        otp_code: "12ab56",
      }).success,
    ).toBe(false);
  });

  it("coerces numeric fields in VacancyApplicationSchema", () => {
    const parsed = VacancyApplicationSchema.parse({
      full_name: "Budi Santoso",
      email: "budi@example.com",
      phone: "081234567890",
      years_experience: "4",
      expected_salary: "6500000",
    });

    expect(parsed.years_experience).toBe(4);
    expect(parsed.expected_salary).toBe(6500000);
  });

  it("validates CustomerUpsertSchema allowing optional empty email", () => {
    expect(
      CustomerUpsertSchema.safeParse({
        name: "PT Karya Konstruksi",
        email: "",
        phone: "081111113993",
      }).success,
    ).toBe(true);

    expect(
      CustomerUpsertSchema.safeParse({
        name: "A",
        email: "bad-email",
      }).success,
    ).toBe(false);
  });
});
