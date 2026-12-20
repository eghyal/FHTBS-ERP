import React from "react";
import {
  CheckCircle2,
  KeyRound,
  LogOut,
  Mail,
  Printer,
  ShieldCheck,
  Smartphone,
  XCircle,
} from "lucide-react";
import {
  ACTIVE_RECRUITMENT_STAGES,
  normalizeRecruitmentStatus,
} from "@/constants/recruitment";
import { Badge } from "@/shared/ui/Badge";
import { Button } from "@/shared/ui/Button";
import { Input } from "@/shared/ui/Input";
import { Modal } from "@/shared/ui/Modal";
import { Select } from "@/shared/ui/Select";
import { Textarea } from "@/shared/ui/Textarea";

export interface OfferConfirmFormState {
  join_date: string;
  id_card_number: string;
  npwp: string;
  ptkp_status: string;
  bank_account_info: string;
  candidate_notes: string;
}

export interface TrackedApplicationRecord {
  id: string;
  name?: string;
  email?: string;
  phone?: string;
  job_title?: string;
  department?: string;
  location?: string;
  applied_at: string;
  status: string;
  notes?: string;
  offer_stamp_hash?: string;
  offer_authorized_by?: string;
  onboarding_token?: string;
  contract_type?: string;
  employment_type_default?: string;
  job_type?: string;
  offered_basic_salary?: number | string | null;
  offered_allowances?: number | string | null;
  salary_string?: string;
}

interface CareersTrackingPortalModalProps {
  isOpen: boolean;
  onClose: () => void;
  trackMode: "id" | "otp";
  setTrackMode: (mode: "id" | "otp") => void;
  careerSessionToken: string;
  careerSessionTarget: string;
  careerSessionApps: TrackedApplicationRecord[];
  handleLogoutCareerOtp: () => void;
  trackEmail: string;
  setTrackEmail: (email: string) => void;
  trackId: string;
  setTrackId: (id: string) => void;
  trackingLoading: boolean;
  handleTrackSubmit: (
    e?: React.FormEvent,
    customEmail?: string,
    customId?: string,
  ) => void | Promise<void>;
  otpChannel: "EMAIL" | "WHATSAPP";
  setOtpChannel: (channel: "EMAIL" | "WHATSAPP") => void;
  otpTarget: string;
  setOtpTarget: (target: string) => void;
  otpChallengeId: string | null;
  setOtpChallengeId: (id: string | null) => void;
  otpMaskedTarget: string;
  otpPreviewCode: string | null;
  setOtpPreviewCode: (code: string | null) => void;
  otpCode: string;
  setOtpCode: (code: string) => void;
  otpSending: boolean;
  otpVerifying: boolean;
  handleRequestCareerOtp: (e: React.FormEvent) => void | Promise<void>;
  handleVerifyCareerOtp: (e: React.FormEvent) => void | Promise<void>;
  trackResult: TrackedApplicationRecord | null;
  setTrackResult: (app: TrackedApplicationRecord | null) => void;
  showDeclineForm: boolean;
  setShowDeclineForm: React.Dispatch<React.SetStateAction<boolean>>;
  isPrintingOffer: boolean;
  handlePrintOfferingLetter: () => void | Promise<void>;
  offeringLetterRef: React.RefObject<HTMLDivElement | null>;
  offerConfirmForm: OfferConfirmFormState;
  setOfferConfirmForm: React.Dispatch<
    React.SetStateAction<OfferConfirmFormState>
  >;
  isSubmittingOfferConfirm: boolean;
  handleConfirmOfferSubmit: (e: React.FormEvent) => void | Promise<void>;
  declineReason: string;
  setDeclineReason: (reason: string) => void;
  isDecliningOffer: boolean;
  handleDeclineOfferSubmit: (e: React.FormEvent) => void | Promise<void>;
  formatSalaryString: (val?: string) => string;
}

const STATUS_LABEL_MAP: Record<string, string> = {
  APPLIED: "Berkas Terkirim",
  SCREENING: "Tahap Skrining",
  SHORTLISTED: "Kandidat Terpilih (Shortlist)",
  INTERVIEW: "Tahap Wawancara",
  OFFERED: "Penawaran Kerja (Offering)",
  ACCEPTED: "Tawaran Diterima",
  HIRED: "Resmi Diterima (Hired)",
  ONBOARDING: "Proses Onboarding HRIS",
  ACTIVE: "Karyawan Aktif ERP",
  OFFER_DECLINED: "Penawaran Ditolak Kandidat",
  REJECTED: "Belum Lolos Seleksi",
  WITHDRAWN: "Lamaran Dibatalkan",
  BLACKLISTED: "Tidak Memenuhi Kualifikasi",
};

const INDONESIAN_RECRUITMENT_STEPS: ReadonlyArray<{
  id: string;
  label: string;
}> = [
  { id: "APPLIED", label: "1. Berkas Masuk" },
  { id: "SCREENING", label: "2. Skrining" },
  { id: "SHORTLISTED", label: "3. Shortlisted" },
  { id: "INTERVIEW", label: "4. Wawancara" },
  { id: "OFFERED", label: "5. Offering" },
  { id: "ACCEPTED", label: "6. Diterima" },
  { id: "HIRED", label: "7. Hired" },
  { id: "ONBOARDING", label: "8. Onboarding" },
  { id: "ACTIVE", label: "9. Aktif" },
];

export const CareersTrackingPortalModal: React.FC<
  CareersTrackingPortalModalProps
> = ({
  isOpen,
  onClose,
  trackMode,
  setTrackMode,
  careerSessionToken,
  careerSessionTarget,
  careerSessionApps,
  handleLogoutCareerOtp,
  trackEmail,
  setTrackEmail,
  trackId,
  setTrackId,
  trackingLoading,
  handleTrackSubmit,
  otpChannel,
  setOtpChannel,
  otpTarget,
  setOtpTarget,
  otpChallengeId,
  setOtpChallengeId,
  otpMaskedTarget,
  otpPreviewCode,
  setOtpPreviewCode,
  otpCode,
  setOtpCode,
  otpSending,
  otpVerifying,
  handleRequestCareerOtp,
  handleVerifyCareerOtp,
  trackResult,
  setTrackResult,
  showDeclineForm,
  setShowDeclineForm,
  isPrintingOffer,
  handlePrintOfferingLetter,
  offeringLetterRef,
  offerConfirmForm,
  setOfferConfirmForm,
  isSubmittingOfferConfirm,
  handleConfirmOfferSubmit,
  declineReason,
  setDeclineReason,
  isDecliningOffer,
  handleDeclineOfferSubmit,
  formatSalaryString,
}) => {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="3xl"
      title={
        <h3 className="text-xl font-bold text-stone-900 tracking-tight">
          Portal Kandidat, Pelacakan Lamaran &amp; Offering Letter
        </h3>
      }
    >
      {/* Mode Switcher: Tracking ID vs Passwordless OTP */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-4 mb-4 border-b border-stone-200">
        <div className="inline-flex p-1 rounded-xl bg-stone-100 border border-stone-200">
          <button
            type="button"
            onClick={() => setTrackMode("id")}
            className={`min-h-[38px] px-3.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              trackMode === "id"
                ? "bg-white text-stone-900 shadow-xs"
                : "text-stone-500 hover:text-stone-800"
            }`}
          >
            Cari Tracking ID
          </button>
          <button
            type="button"
            onClick={() => setTrackMode("otp")}
            className={`min-h-[38px] px-3.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
              trackMode === "otp"
                ? "bg-[#b02524] text-white shadow-xs"
                : "text-stone-600 hover:text-stone-900"
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>Login OTP Kandidat</span>
          </button>
        </div>

        {careerSessionToken && (
          <div className="flex items-center gap-2 text-xs">
            <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold">
              Sesi Aktif: {careerSessionTarget}
            </span>
            <button
              type="button"
              onClick={handleLogoutCareerOtp}
              className="min-h-[34px] px-2.5 rounded-lg border border-stone-200 hover:bg-stone-100 text-stone-600 font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Keluar</span>
            </button>
          </div>
        )}
      </div>

      {trackMode === "id" ? (
        <>
          <p className="text-xs sm:text-sm text-stone-500 mb-4">
            Masukkan alamat email dan nomor referensi Tracking ID Anda untuk
            memantau tahapan seleksi, mengunduh{" "}
            <strong>Offering Letter Resmi (PDF)</strong>, serta mengonfirmasi
            kesiapan bergabung.
          </p>
          <form
            onSubmit={(e) => handleTrackSubmit(e)}
            className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
          >
            <div className="sm:col-span-5">
              <Input
                label="Alamat Email Kandidat"
                type="email"
                value={trackEmail}
                onChange={(e) => setTrackEmail(e.target.value)}
                required
                placeholder="candidate@example.com"
              />
            </div>
            <div className="sm:col-span-4">
              <Input
                label="Tracking ID Lamaran"
                type="text"
                value={trackId}
                onChange={(e) => setTrackId(e.target.value)}
                required
                className="font-mono tabular-nums font-bold"
                placeholder="APP-XXXXXX"
              />
            </div>
            <div className="sm:col-span-3">
              <Button
                type="submit"
                variant="primary"
                isLoading={trackingLoading}
                className="w-full bg-[#b02524] hover:bg-[#961f1e] border-[#b02524]"
              >
                {trackingLoading ? "Mencari..." : "Cek Status"}
              </Button>
            </div>
          </form>
        </>
      ) : (
        <div className="space-y-4">
          {!careerSessionToken ? (
            <>
              <p className="text-xs sm:text-sm text-stone-500">
                Masuk tanpa password menggunakan kode OTP 6 digit yang dikirim
                ke Email atau WhatsApp yang Anda gunakan saat melamar untuk
                melihat seluruh riwayat lamaran Anda.
              </p>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setOtpChannel("EMAIL");
                    setOtpChallengeId(null);
                  }}
                  className={`min-h-[40px] px-4 rounded-xl text-xs font-bold inline-flex items-center gap-2 border cursor-pointer ${
                    otpChannel === "EMAIL"
                      ? "bg-stone-900 text-white border-stone-900"
                      : "bg-white text-stone-600 border-stone-200 hover:bg-stone-50"
                  }`}
                >
                  <Mail className="w-3.5 h-3.5" />
                  <span>Email OTP</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOtpChannel("WHATSAPP");
                    setOtpChallengeId(null);
                  }}
                  className={`min-h-[40px] px-4 rounded-xl text-xs font-bold inline-flex items-center gap-2 border cursor-pointer ${
                    otpChannel === "WHATSAPP"
                      ? "bg-emerald-700 text-white border-emerald-700"
                      : "bg-white text-stone-600 border-stone-200 hover:bg-stone-50"
                  }`}
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  <span>WhatsApp OTP</span>
                </button>
              </div>

              {!otpChallengeId ? (
                <form
                  onSubmit={handleRequestCareerOtp}
                  className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
                >
                  <div className="sm:col-span-8">
                    <Input
                      label={
                        otpChannel === "EMAIL"
                          ? "Email Pelamar"
                          : "Nomor WhatsApp Pelamar"
                      }
                      type={otpChannel === "EMAIL" ? "email" : "tel"}
                      value={otpTarget}
                      onChange={(e) => setOtpTarget(e.target.value)}
                      required
                      placeholder={
                        otpChannel === "EMAIL"
                          ? "budi@gmail.com"
                          : "081234567890"
                      }
                    />
                  </div>
                  <div className="sm:col-span-4">
                    <Button
                      type="submit"
                      variant="primary"
                      isLoading={otpSending}
                      className="w-full bg-[#b02524] hover:bg-[#961f1e] border-[#b02524]"
                    >
                      {otpSending ? "Mengirim..." : "Kirim Kode OTP"}
                    </Button>
                  </div>
                </form>
              ) : (
                <form
                  onSubmit={handleVerifyCareerOtp}
                  className="space-y-3 p-4 rounded-2xl bg-stone-50 border border-stone-200"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-stone-700 font-semibold">
                      OTP dikirim ke{" "}
                      <strong className="font-mono">{otpMaskedTarget}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setOtpChallengeId(null);
                        setOtpCode("");
                        setOtpPreviewCode(null);
                      }}
                      className="text-[#b02524] font-bold hover:underline cursor-pointer"
                    >
                      Ganti Kontak
                    </button>
                  </div>

                  {otpPreviewCode && (
                    <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] font-mono text-amber-900">
                      Kode OTP Sandbox (Server Dev):{" "}
                      <strong>{otpPreviewCode}</strong>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                    <div className="sm:col-span-7">
                      <Input
                        label="Kode OTP (6 Digit)"
                        type="text"
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value)}
                        required
                        maxLength={6}
                        className="font-mono tracking-[0.25em] font-bold"
                        placeholder="123456"
                      />
                    </div>
                    <div className="sm:col-span-5">
                      <Button
                        type="submit"
                        variant="success"
                        isLoading={otpVerifying}
                        className="w-full"
                      >
                        {otpVerifying
                          ? "Memverifikasi..."
                          : "Verifikasi & Masuk"}
                      </Button>
                    </div>
                  </div>
                </form>
              )}
            </>
          ) : (
            <div className="space-y-2">
              <p className="text-xs font-bold uppercase tracking-wider text-stone-500">
                Riwayat Lamaran Terhubung ({careerSessionApps.length})
              </p>
              {careerSessionApps.length === 0 ? (
                <div className="p-4 rounded-xl bg-stone-50 border border-stone-200 text-xs text-stone-500">
                  Belum ada lamaran yang tercatat untuk akun{" "}
                  {careerSessionTarget}.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {careerSessionApps.map((app) => {
                    const active = trackResult?.id === app.id;
                    const st = normalizeRecruitmentStatus(app.status);
                    return (
                      <button
                        key={app.id}
                        type="button"
                        onClick={() => {
                          setTrackResult(app);
                          setShowDeclineForm(false);
                        }}
                        className={`text-left p-3 rounded-xl border transition-all cursor-pointer ${
                          active
                            ? "bg-red-50/60 border-[#b02524] shadow-2xs"
                            : "bg-white border-stone-200 hover:border-stone-400"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[10px] font-bold text-stone-500">
                            {app.id}
                          </span>
                          <span className="text-[10px] font-extrabold px-2 py-0.5 rounded bg-stone-100 text-stone-700">
                            {st}
                          </span>
                        </div>
                        <div className="font-bold text-sm text-stone-900 mt-1 truncate">
                          {app.job_title}
                        </div>
                        <div className="text-[11px] text-stone-500">
                          {app.department} •{" "}
                          {new Date(app.applied_at).toLocaleDateString("id-ID")}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {trackResult &&
        (() => {
          const trackStatus = normalizeRecruitmentStatus(trackResult.status);
          const isDeclinedOrRejected = [
            "REJECTED",
            "OFFER_DECLINED",
            "WITHDRAWN",
            "BLACKLISTED",
          ].includes(trackStatus);
          const orderIds = ACTIVE_RECRUITMENT_STAGES.map((s) => s.id);
          const currentIdx = orderIds.indexOf(trackStatus);

          return (
            <div className="mt-6 space-y-4">
              {/* Candidate Summary Header */}
              <div className="p-4 bg-stone-50 rounded-2xl border border-stone-200 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <span className="text-[10px] uppercase font-bold text-stone-400 tracking-widest block">
                      Kandidat Terdaftar •{" "}
                      <span className="font-mono text-stone-700">
                        {trackResult.id}
                      </span>
                    </span>
                    <h4 className="text-base font-extrabold text-stone-900 mt-0.5">
                      {trackResult.name || "Kandidat"} — {trackResult.job_title}
                    </h4>
                    <p className="text-xs font-semibold text-stone-500">
                      Divisi {trackResult.department} •{" "}
                      {trackResult.location || "Head Office"} • Melamar pada{" "}
                      {new Date(trackResult.applied_at).toLocaleDateString(
                        "id-ID",
                        {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                        },
                      )}
                    </p>
                  </div>

                  <Badge
                    variant={
                      ["ACCEPTED", "HIRED", "ONBOARDING", "ACTIVE"].includes(
                        trackStatus,
                      )
                        ? "success"
                        : trackStatus === "OFFERED"
                          ? "warning"
                          : isDeclinedOrRejected
                            ? "danger"
                            : "info"
                    }
                    size="md"
                  >
                    {STATUS_LABEL_MAP[trackStatus] || trackStatus}
                  </Badge>
                </div>

                {/* 9-Stage Canonical Recruitment Progress Stepper */}
                {!isDeclinedOrRejected && (
                  <div className="pt-3 border-t border-stone-200/80">
                    <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-1.5 text-center">
                      {INDONESIAN_RECRUITMENT_STEPS.map((st, idx) => {
                        const isDone = currentIdx >= idx;
                        const isCurrent = currentIdx === idx;
                        return (
                          <div
                            key={st.id}
                            className={`p-1.5 rounded-xl border text-[10px] font-bold transition-all leading-tight flex items-center justify-center min-h-[38px] ${
                              isCurrent
                                ? "bg-[#b02524] text-white border-[#b02524] shadow-2xs"
                                : isDone
                                  ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                                  : "bg-white text-stone-400 border-stone-200/70"
                            }`}
                          >
                            {st.label}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {trackResult.notes && (
                  <div className="p-3 rounded-xl bg-white border border-stone-200 text-xs text-stone-600 whitespace-pre-line">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-stone-400 block mb-0.5">
                      Catatan &amp; Riwayat Seleksi HRD:
                    </span>
                    {trackResult.notes}
                  </div>
                )}
              </div>

              {/* Offering Letter & Self-Service Confirmation Hub */}
              {[
                "INTERVIEW",
                "OFFERED",
                "ACCEPTED",
                "HIRED",
                "ONBOARDING",
                "ACTIVE",
              ].includes(trackStatus) && (
                <div className="p-4 sm:p-5 rounded-2xl bg-amber-50/60 border border-amber-200/90 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-amber-200/70">
                    <div>
                      <span className="text-[10px] font-extrabold uppercase tracking-widest text-amber-800 block">
                        Dokumen Resmi HRIS &amp; Onboarding
                      </span>
                      <h5 className="text-sm font-black text-stone-900">
                        Surat Penawaran Kerja (Offering Letter) &amp; Konfirmasi
                        Kandidat
                      </h5>
                    </div>
                    <button
                      type="button"
                      disabled={isPrintingOffer}
                      onClick={handlePrintOfferingLetter}
                      className="min-h-[40px] px-4 py-2 rounded-lg bg-[#b02524] hover:bg-[#8e1d1c] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-2 shadow-xs cursor-pointer shrink-0"
                    >
                      <Printer className="w-3.5 h-3.5 text-white" />
                      <span>
                        {isPrintingOffer
                          ? "Menyiapkan PDF..."
                          : "Cetak Offering Letter (PDF)"}
                      </span>
                    </button>
                  </div>

                  {/* Digital Authorization Seal */}
                  {trackResult.offer_stamp_hash && (
                    <div className="p-3 rounded-xl bg-white border border-emerald-200 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                        <div>
                          <span className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-700 block">
                            Terotentikasi Digital HR Manager / Finance
                            Controller
                          </span>
                          <span className="text-xs text-stone-600">
                            Disahkan oleh{" "}
                            <strong>
                              @{trackResult.offer_authorized_by || "HR"}
                            </strong>
                          </span>
                        </div>
                      </div>
                      <span className="font-mono text-[11px] font-bold text-emerald-900 bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200 select-all">
                        STAMP: {String(trackResult.offer_stamp_hash).slice(0, 18)}
                      </span>
                    </div>
                  )}

                  {trackResult.onboarding_token && (
                    <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 block">
                          Token Onboarding Aktif (Tersinkronisasi ke HRIS)
                        </span>
                        <span className="text-xs text-emerald-900 font-medium">
                          Simpan token ini untuk aktivasi akun karyawan &amp;
                          ESS bersama tim HRD.
                        </span>
                      </div>
                      <span className="font-mono font-black text-sm text-emerald-900 bg-white px-3 py-1.5 rounded-lg border border-emerald-200 select-all">
                        {trackResult.onboarding_token}
                      </span>
                    </div>
                  )}

                  <form onSubmit={handleConfirmOfferSubmit} className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <Input
                        label="Kesiapan Tanggal Mulai *"
                        type="date"
                        required
                        value={offerConfirmForm.join_date}
                        onChange={(e) =>
                          setOfferConfirmForm({
                            ...offerConfirmForm,
                            join_date: e.target.value,
                          })
                        }
                        className="font-mono tabular-nums"
                      />
                      <Input
                        label="Nomor NIK KTP (Onboarding) *"
                        type="text"
                        required
                        placeholder="16 Digit NIK KTP"
                        value={offerConfirmForm.id_card_number}
                        onChange={(e) =>
                          setOfferConfirmForm({
                            ...offerConfirmForm,
                            id_card_number: e.target.value,
                          })
                        }
                        className="font-mono tabular-nums"
                      />
                      <Select
                        label="Status PTKP (Pajak PPh 21)"
                        value={offerConfirmForm.ptkp_status}
                        onChange={(e) =>
                          setOfferConfirmForm({
                            ...offerConfirmForm,
                            ptkp_status: e.target.value,
                          })
                        }
                        options={[
                          "TK/0",
                          "TK/1",
                          "TK/2",
                          "TK/3",
                          "K/0",
                          "K/1",
                          "K/2",
                          "K/3",
                        ].map((ptkp) => ({ value: ptkp, label: ptkp }))}
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <Input
                        label="Nomor NPWP (Opsional)"
                        type="text"
                        placeholder="Nomor NPWP Pribadi"
                        value={offerConfirmForm.npwp}
                        onChange={(e) =>
                          setOfferConfirmForm({
                            ...offerConfirmForm,
                            npwp: e.target.value,
                          })
                        }
                        className="font-mono tabular-nums"
                      />
                      <Input
                        label="Info Bank & No. Rekening Payroll"
                        type="text"
                        placeholder="BCA / Mandiri - No. Rek"
                        value={offerConfirmForm.bank_account_info}
                        onChange={(e) =>
                          setOfferConfirmForm({
                            ...offerConfirmForm,
                            bank_account_info: e.target.value,
                          })
                        }
                      />
                    </div>

                    <Input
                      label="Pernyataan Konfirmasi & Catatan Tambahan"
                      type="text"
                      placeholder="Contoh: Saya menerima penawaran kerja ini dan siap melengkapi dokumen fisik saat hari pertama."
                      value={offerConfirmForm.candidate_notes}
                      onChange={(e) =>
                        setOfferConfirmForm({
                          ...offerConfirmForm,
                          candidate_notes: e.target.value,
                        })
                      }
                    />

                    <div className="flex flex-col sm:flex-row gap-2.5">
                      <Button
                        type="submit"
                        variant="success"
                        isLoading={isSubmittingOfferConfirm}
                        leftIcon={<CheckCircle2 className="w-4 h-4" />}
                        className="flex-1"
                      >
                        {isSubmittingOfferConfirm
                          ? "Menyimpan ke HRIS..."
                          : "Terima Penawaran Kerja & Kirim Data Onboarding ke HRIS"}
                      </Button>

                      {trackStatus === "OFFERED" && (
                        <button
                          type="button"
                          onClick={() => setShowDeclineForm((v) => !v)}
                          className="min-h-[44px] px-4 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                        >
                          <XCircle className="w-4 h-4" />
                          <span>Tolak Penawaran</span>
                        </button>
                      )}
                    </div>
                  </form>

                  {trackStatus === "OFFERED" && showDeclineForm && (
                    <form
                      onSubmit={handleDeclineOfferSubmit}
                      className="p-3.5 rounded-xl bg-rose-50/90 border border-rose-200 space-y-2.5"
                    >
                      <p className="text-xs font-bold text-rose-900">
                        Konfirmasi Penolakan Penawaran Kerja (Offering Letter)
                      </p>
                      <Textarea
                        label="Alasan Penolakan *"
                        rows={2}
                        required
                        placeholder="Tuliskan alasan Anda menolak penawaran kerja ini (misal: memilih tawaran lain / pertimbangan kompensasi)..."
                        value={declineReason}
                        onChange={(e) => setDeclineReason(e.target.value)}
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setShowDeclineForm(false)}
                          className="min-h-[38px] px-3 rounded-lg border border-stone-200 bg-white text-xs font-bold text-stone-600 cursor-pointer"
                        >
                          Batal
                        </button>
                        <Button
                          type="submit"
                          variant="danger"
                          isLoading={isDecliningOffer}
                        >
                          {isDecliningOffer
                            ? "Mengirim..."
                            : "Konfirmasi Tolak Penawaran"}
                        </Button>
                      </div>
                    </form>
                  )}
                </div>
              )}

              {/* Offscreen A4 Offering Letter Template for PDF Generation */}
              <div className="fixed -left-[9999px] top-0 pointer-events-none">
                <div
                  ref={offeringLetterRef}
                  className="w-[794px] min-h-[1123px] bg-white p-12 text-stone-900 font-sans flex flex-col justify-between"
                >
                  <div className="space-y-6">
                    <div className="border-b-2 border-[#b02524] pb-5 flex items-start justify-between">
                      <div>
                        <h1 className="text-2xl font-black uppercase tracking-tight text-stone-900">
                          CV. BATU EMAS GROUP (PAVING JOSS)
                        </h1>
                        <p className="text-xs text-stone-600 mt-1">
                          Dusun Petahunan, Kecamatan Gambiran, Kabupaten
                          Banyuwangi, Jawa Timur 68486
                        </p>
                        <p className="text-xs text-stone-500 font-mono mt-0.5">
                          Telp: 0811-1111-3993 • Email: hrd@batuemas.com /
                          pavingjoss@gmail.com
                        </p>
                      </div>
                      <div className="text-right">
                        <span className="text-[10px] font-bold uppercase tracking-widest text-[#b02524] bg-red-50 px-2.5 py-1 rounded border border-red-200">
                          OFFICIAL OFFERING LETTER
                        </span>
                        <p className="text-xs font-mono font-bold text-stone-700 mt-2">
                          Ref: OL/{new Date().getFullYear()}/{trackResult.id}
                        </p>
                      </div>
                    </div>

                    <div className="text-xs text-stone-700 space-y-1">
                      <p>
                        Banyuwangi,{" "}
                        {new Date().toLocaleDateString("id-ID", {
                          day: "numeric",
                          month: "long",
                          year: "numeric",
                        })}
                      </p>
                      <p className="font-bold pt-2">Kepada Yth.</p>
                      <p className="text-sm font-black text-stone-900">
                        {trackResult.name}
                      </p>
                      <p className="font-mono text-stone-600">
                        {trackResult.email} • {trackResult.phone}
                      </p>
                    </div>

                    <div className="space-y-3 text-xs leading-relaxed text-stone-800">
                      <p className="font-bold text-sm text-stone-900">
                        Perihal: Surat Penawaran Kerja Resmi (Offering Letter) —{" "}
                        {trackResult.job_title}
                      </p>
                      <p>
                        Berdasarkan hasil evaluasi kualifikasi dan tahapan
                        seleksi yang telah Anda lalui dengan sangat baik,
                        Manajemen{" "}
                        <strong>CV. Batu Emas Group (Paving Joss)</strong> dengan
                        bangga menyampaikan penawaran kerja resmi kepada Anda
                        dengan rincian sebagai berikut:
                      </p>
                    </div>

                    <div className="p-5 rounded-xl bg-stone-50 border border-stone-200 grid grid-cols-2 gap-4 text-xs">
                      <div>
                        <span className="text-[10px] font-bold uppercase text-stone-400 block">
                          Jabatan / Posisi
                        </span>
                        <span className="font-bold text-stone-900 text-sm">
                          {trackResult.job_title}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold uppercase text-stone-400 block">
                          Departemen / Divisi
                        </span>
                        <span className="font-bold text-stone-900 text-sm">
                          {trackResult.department}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold uppercase text-stone-400 block">
                          Lokasi Penempatan
                        </span>
                        <span className="font-semibold text-stone-800">
                          {trackResult.location ||
                            "Pabrik Utama Gambiran, Banyuwangi"}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold uppercase text-stone-400 block">
                          Status Kekaryawanan
                        </span>
                        <span className="font-semibold text-stone-800">
                          {trackResult.contract_type ||
                            trackResult.employment_type_default ||
                            trackResult.job_type ||
                            "PKWT"}
                        </span>
                      </div>
                      <div className="col-span-2 pt-2 border-t border-stone-200">
                        <span className="text-[10px] font-bold uppercase text-stone-400 block">
                          Paket Kompensasi &amp; Remunerasi Bulanan
                        </span>
                        <span className="font-mono font-black text-base text-[#b02524]">
                          {Number(trackResult.offered_basic_salary || 0) > 0
                            ? `Rp ${Number(trackResult.offered_basic_salary).toLocaleString("id-ID")} (Gaji Pokok) + Rp ${Number(trackResult.offered_allowances || 0).toLocaleString("id-ID")} (Tunjangan)`
                            : formatSalaryString(trackResult.salary_string)}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-2 text-xs leading-relaxed text-stone-700">
                      <p>
                        Penawaran ini terintegrasi langsung dengan sistem{" "}
                        <strong>HRIS &amp; Payroll CV. Batu Emas Group</strong>.
                        Setelah Anda mengonfirmasi penerimaan tawaran kerja ini
                        melalui Portal Karir, akun pengguna ERP/ESS, pengaturan
                        gaji pokok, serta penugasan divisi Anda akan segera
                        diaktifkan.
                      </p>
                    </div>
                  </div>

                  <div className="pt-10 border-t border-stone-200 flex items-end justify-between text-xs">
                    <div>
                      <p className="font-bold text-stone-900">
                        Divisi Human Capital &amp; HRIS
                      </p>
                      <p className="text-stone-500 mb-6">CV. Batu Emas Group</p>
                      <div className="inline-block px-3 py-1.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 font-mono text-[10px] font-bold">
                        {trackResult.offer_stamp_hash
                          ? `SEAL ${String(trackResult.offer_stamp_hash).slice(0, 16)} • AUTH @${trackResult.offer_authorized_by || "HR"}`
                          : `DIGITALLY VERIFIED • ${trackResult.id}`}
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="font-bold text-stone-900">
                        Persetujuan Kandidat,
                      </p>
                      <p className="text-stone-500 mb-10">
                        Dikonfirmasi Secara Elektronik
                      </p>
                      <p className="font-bold text-stone-900 underline">
                        {trackResult.name}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          );
        })()}
    </Modal>
  );
};
