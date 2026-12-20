import { z } from "zod";

export const LoginCredentialsSchema = z.object({
  username: z.string().trim().min(1, "Username or email is required"),
  password: z.string().min(1, "Password is required"),
});

export const AuthUserPayloadSchema = z.object({
  id: z.string().min(1),
  username: z.string().min(1),
  name: z.string().optional().default(""),
  role: z.string().min(1),
  level: z.string().optional(),
  permissions: z.array(z.string()).optional(),
});

export const CandidateOtpRequestSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address"),
});

export const CandidateOtpVerifySchema = z.object({
  email: z.string().trim().email("Please enter a valid email address"),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Verification code must be 6 digits"),
});

export const CareerPortalOtpRequestSchema = z
  .object({
    channel: z.enum(["EMAIL", "WHATSAPP"]),
    target: z.string().trim().min(4, "Masukkan email atau nomor WhatsApp yang valid"),
  })
  .superRefine((val, ctx) => {
    if (val.channel === "EMAIL") {
      if (!z.string().email().safeParse(val.target).success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Format email tidak valid",
          path: ["target"],
        });
      }
    } else {
      const digits = val.target.replace(/\D/g, "");
      if (digits.length < 8) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Nomor WhatsApp minimal 8 digit angka",
          path: ["target"],
        });
      }
    }
  });

export const CareerPortalOtpVerifySchema = z.object({
  channel: z.enum(["EMAIL", "WHATSAPP"]),
  target: z.string().trim().min(4, "Kontak wajib diisi"),
  otp_code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Kode OTP wajib 6 digit angka"),
});

export const VacancyApplicationSchema = z.object({
  full_name: z.string().trim().min(2, "Full name is required"),
  email: z.string().trim().email("Valid email address is required"),
  phone: z.string().trim().min(6, "Phone number is required"),
  education_level: z.string().trim().optional().default(""),
  years_experience: z.coerce.number().min(0).max(60).optional().default(0),
  expected_salary: z.coerce.number().min(0).optional().nullable(),
  portfolio_url: z.string().trim().optional().default(""),
  cover_letter: z.string().trim().optional().default(""),
});

export const CustomerUpsertSchema = z.object({
  name: z.string().trim().min(2, "Customer name is required"),
  email: z.string().trim().email("Valid email is required").or(z.literal("")),
  phone: z.string().trim().optional().default(""),
  address: z.string().trim().optional().default(""),
  npwp: z.string().trim().optional().default(""),
  pic_name: z.string().trim().optional().default(""),
});

export const ApiTimeResponseSchema = z.object({
  epochMs: z.number().optional(),
  iso: z.string().optional(),
  timestamp: z.union([z.string(), z.number()]).optional(),
  time: z.union([z.string(), z.number()]).optional(),
});

export type LoginCredentialsInput = z.infer<typeof LoginCredentialsSchema>;
export type CandidateOtpRequestInput = z.infer<typeof CandidateOtpRequestSchema>;
export type CandidateOtpVerifyInput = z.infer<typeof CandidateOtpVerifySchema>;
export type VacancyApplicationInput = z.infer<typeof VacancyApplicationSchema>;
export type CustomerUpsertInput = z.infer<typeof CustomerUpsertSchema>;
