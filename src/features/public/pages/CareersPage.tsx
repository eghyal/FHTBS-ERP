import React, { useState, useEffect, useRef, useMemo, useDeferredValue } from "react";
import {
  Briefcase,
  MapPin,
  Clock,
  Coins,
  ArrowLeft,
  CheckCircle2,
  Send,
  FileText,
  ChevronRight,
  Building,
  ArrowRight,
  AlertCircle,
  UploadCloud,
  X,
  Sparkles,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { useToast } from "@/shared/contexts/ToastContext";
import { apiFetch } from "@/utils/api";
import { Input } from "@/shared/ui/Input";
import { Textarea } from "@/shared/ui/Textarea";
import { CareersTrackingPortalModal } from "@/features/public/components/CareersTrackingPortalModal";
import { generatePDF } from "@/services/pdfExportService";
import { gsap, useGSAP } from "@/utils/gsapSetup";
import { useSmoothScroll } from "@/shared/contexts/SmoothScrollContext";
import { ParallaxLayer, useStaggerBatch } from "@/shared/motion/GsapMotion";

import {
  PublicHeader,
  PublicFooter,
  usePublicCmsConfig,
} from "@/shared/layouts/PublicLayout";
import {
  harmonizeScenePalette,
  isAnnualEventActive,
} from "@/constants/cmsDefaults";
import { trackPageView, trackJobView, trackJobApplyClick, trackFilter } from "@/services/visitorAnalyticsService";
import {
  getLatestCmsSnapshot,
  recordServerCmsSnapshot,
  subscribeToCmsUpdates,
} from "@/utils/cmsLiveSync";
import {
  normalizeDepartmentToRole,
  getDepartmentLabel,
} from "@/constants/rbac";
import {
  CareerPortalOtpRequestSchema,
  CareerPortalOtpVerifySchema,
  VacancyApplicationSchema,
} from "@/schemas/clientSchemas";

const formatSalaryString = (val?: string) => {
  if (!val) return "Kompetitif / Sesuai Kualifikasi";
  // Standardize the separator to "s/d" and remove the second "Rp"
  return val.replace(
    /(Rp\s*[\d.,-]+)\s*(?:-|s\/d)\s*Rp\s*([\d.,-]+)/gi,
    "$1 s/d $2",
  );
};

interface Job {
  id: string;
  position_id?: string;
  position_code?: string;
  title: string;
  department: string;
  grade_level?: string;
  employment_type_default?: string;
  headcount_quota?: number;
  hired_count?: number;
  location: string;
  type: string;
  description: string;
  requirements: string; // JSON array or string
  benefits: string; // JSON array or string
  salary_string?: string;
  status: string;
  pamphlet_bg_color?: string;
  pamphlet_accent_color?: string;
  created_at: string;
}

export default function Careers() {
  const { scrollTo } = useSmoothScroll();
  const careersHeroRef = useRef<HTMLElement | null>(null);
  const jobsGridRef = useRef<HTMLDivElement | null>(null);

  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState(false); // Graceful Degradation
  const [selectedJob, setSelectedJob] = useState<Job | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedDept, setSelectedDept] = useState("All");

  // CMS & Team
  const [cmsContent, setCmsContent] = useState<any>(
    () => getLatestCmsSnapshot("careers") || {},
  );
  const [teamMembers, setTeamMembers] = useState<any[]>([]);

  // Referral & Deep-Link Attribution
  const [referralCode] = useState<string>(() => {
    try {
      return new URLSearchParams(window.location.search).get("ref")?.trim() || "";
    } catch {
      return "";
    }
  });
  const [deepLinkJobId, setDeepLinkJobId] = useState<string>(() => {
    try {
      return new URLSearchParams(window.location.search).get("job")?.trim() || "";
    } catch {
      return "";
    }
  });

  // Tracking Application, OTP Login & Self-Service Offering Confirmation State
  const [isTracking, setIsTracking] = useState(false);
  const [trackMode, setTrackMode] = useState<"id" | "otp">("id");
  const [trackEmail, setTrackEmail] = useState("");
  const [trackId, setTrackId] = useState("");
  const [trackResult, setTrackResult] = useState<any>(null);
  const [trackingLoading, setTrackingLoading] = useState(false);
  const [otpChannel, setOtpChannel] = useState<"EMAIL" | "WHATSAPP">("EMAIL");
  const [otpTarget, setOtpTarget] = useState("");
  const [otpChallengeId, setOtpChallengeId] = useState<string | null>(null);
  const [otpMaskedTarget, setOtpMaskedTarget] = useState("");
  const [otpPreviewCode, setOtpPreviewCode] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState("");
  const [otpSending, setOtpSending] = useState(false);
  const [otpVerifying, setOtpVerifying] = useState(false);
  const [careerSessionToken, setCareerSessionToken] = useState<string>(() => {
    try {
      return localStorage.getItem("fhtbs_career_session") || "";
    } catch {
      return "";
    }
  });
  const [careerSessionApps, setCareerSessionApps] = useState<any[]>([]);
  const [careerSessionTarget, setCareerSessionTarget] = useState("");
  const [isPrintingOffer, setIsPrintingOffer] = useState(false);
  const [isSubmittingOfferConfirm, setIsSubmittingOfferConfirm] = useState(false);
  const [showDeclineForm, setShowDeclineForm] = useState(false);
  const [declineReason, setDeclineReason] = useState("");
  const [isDecliningOffer, setIsDecliningOffer] = useState(false);
  const [offerConfirmForm, setOfferConfirmForm] = useState({
    join_date: new Date(Date.now() + 7 * 86400000).toISOString().split("T")[0],
    id_card_number: "",
    npwp: "",
    ptkp_status: "TK/0",
    bank_account_info: "",
    candidate_notes: "",
  });
  const offeringLetterRef = React.useRef<HTMLDivElement>(null);

  // Application Form State
  const [isApplying, setIsApplying] = useState(false);
  const [formData, setFormData] = useState({
    name: "",
    email: "",
    phone: "",
    linkedin: "",
    experience: "",
    coverLetter: "",
  });
  const [formSubmitting, setFormSubmitting] = useState(false);
  const [formSuccess, setFormSuccess] = useState(false);
  const [applicationId, setApplicationId] = useState("");

  // Resume Upload State
  const [uploadedFileUrl, setUploadedFileUrl] = useState("");
  const [uploadedFileName, setUploadedFileName] = useState("");
  const [uploadingFile, setUploadingFile] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  const { showToast } = useToast();

  useEffect(() => {
    const controller = new AbortController();
    const unsubscribeLive = subscribeToCmsUpdates<any>("careers", (data) => {
      if (data && typeof data === "object") {
        setCmsContent(data);
      }
    });
    void fetchData(controller.signal);
    trackPageView("CAREERS", "Portal Lowongan & Karir Pabrik Paving Joss", "/careers");
    return () => {
      controller.abort();
      unsubscribeLive();
    };
  }, []);

  useEffect(() => {
    if (!careerSessionToken) return;
    const controller = new AbortController();
    apiFetch(
      "/api/careers/session",
      {
        headers: { "x-career-session": careerSessionToken },
        signal: controller.signal,
      },
    )
      .then((res) => {
        if (controller.signal.aborted || res.aborted) return;
        if (res.ok && res.data?.applications) {
          setCareerSessionApps(res.data.applications);
          setCareerSessionTarget(res.data.target || "");
          if (res.data.applications.length > 0 && !trackResult) {
            setTrackResult(res.data.applications[0]);
          }
        } else if (!res.ok) {
          try {
            localStorage.removeItem("fhtbs_career_session");
          } catch {}
          setCareerSessionToken("");
        }
      })
      .catch(() => {});
    return () => {
      controller.abort();
    };
  }, [careerSessionToken]);

  const fetchData = async (signal?: AbortSignal) => {
    try {
      setLoading(true);
      setApiError(false);

      const [jobsRes, cmsRes, teamRes] = await Promise.all([
        apiFetch("/api/hr/jobs-public", { signal }),
        apiFetch("/api/cms/careers", { signal }),
        apiFetch("/api/public/team", { signal }),
      ]);

      if (signal?.aborted) return;

      if (cmsRes.ok && cmsRes.data && !cmsRes.aborted) {
        recordServerCmsSnapshot("careers", cmsRes.data);
        setCmsContent(cmsRes.data);
      }
      if (teamRes.ok && Array.isArray(teamRes.data) && !teamRes.aborted) {
        setTeamMembers(teamRes.data);
      }

      if (jobsRes.aborted) return;

      if (jobsRes.ok) {
        const list = Array.isArray(jobsRes.data) ? jobsRes.data : [];
        setJobs(list);
        if (deepLinkJobId) {
          const matched = list.find((j: Job) => j.id === deepLinkJobId);
          if (matched) {
            setSelectedJob(matched);
            setIsApplying(true);
            trackJobView({
              id: matched.id,
              title: matched.title,
              department: matched.department,
              location: matched.location,
            });
          }
          setDeepLinkJobId("");
        }
      } else {
        console.warn("[CareersPage] Jobs endpoint returned non-OK status:", jobsRes.error || jobsRes.status);
        setJobs([]);
        setApiError(true);
      }
    } catch (err) {
      if (!signal?.aborted) {
        console.warn("[CareersPage] Unable to load public vacancies:", err);
        setJobs([]);
        setApiError(true);
      }
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  };

  const handleTrackSubmit = async (e?: React.FormEvent, customEmail?: string, customId?: string) => {
    if (e) e.preventDefault();
    const targetEmail = (customEmail ?? trackEmail).trim();
    const targetId = (customId ?? trackId).trim();
    if (!targetEmail || !targetId) return;
    setTrackingLoading(true);
    try {
      const res = await apiFetch("/api/hr/track", {
        method: "POST",
        body: JSON.stringify({ email: targetEmail, tracking_id: targetId }),
      });
      if (res.ok) {
        setTrackResult(res.data);
        setShowDeclineForm(false);
      } else {
        showToast(res.error || "Berkas lamaran atau Tracking ID tidak ditemukan", "error");
        setTrackResult(null);
      }
    } catch (err) {
      showToast("Gagal memeriksa status berkas lamaran", "error");
    } finally {
      setTrackingLoading(false);
    }
  };

  const handleRequestCareerOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = CareerPortalOtpRequestSchema.safeParse({
      channel: otpChannel,
      target: otpTarget,
    });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || "Target kontak tidak valid", "error");
      return;
    }
    setOtpSending(true);
    try {
      const res = await apiFetch("/api/careers/otp/request", {
        method: "POST",
        body: JSON.stringify(parsed.data),
      });
      if (res.ok && res.data?.data) {
        const d = res.data.data;
        setOtpChallengeId(d.challenge_id);
        setOtpMaskedTarget(d.masked_target || otpTarget);
        setOtpPreviewCode(d.preview_code || null);
        showToast(
          `Kode OTP 6 digit telah dikirim ke ${d.masked_target || otpTarget}`,
          "success",
        );
      } else {
        showToast(res.error || "Gagal mengirim kode OTP", "error");
      }
    } catch {
      showToast("Gagal mengirim kode OTP", "error");
    } finally {
      setOtpSending(false);
    }
  };

  const handleVerifyCareerOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = CareerPortalOtpVerifySchema.safeParse({
      channel: otpChannel,
      target: otpTarget,
      otp_code: otpCode,
    });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || "Kode OTP tidak valid", "error");
      return;
    }
    setOtpVerifying(true);
    try {
      const res = await apiFetch("/api/careers/otp/verify", {
        method: "POST",
        body: JSON.stringify({
          challenge_id: otpChallengeId || undefined,
          channel: parsed.data.channel,
          target: parsed.data.target,
          otp_code: parsed.data.otp_code,
        }),
      });
      if (res.ok && res.data?.data) {
        const d = res.data.data;
        try {
          localStorage.setItem("fhtbs_career_session", d.session_token);
        } catch {}
        setCareerSessionToken(d.session_token);
        const apps = Array.isArray(d.applications) ? d.applications : [];
        setCareerSessionApps(apps);
        setCareerSessionTarget(d.target || otpTarget);
        setOtpChallengeId(null);
        setOtpCode("");
        setOtpPreviewCode(null);
        if (apps.length > 0) {
          setTrackResult(apps[0]);
          setShowDeclineForm(false);
          showToast(`Login berhasil! Ditemukan ${apps.length} riwayat lamaran.`, "success");
        } else {
          showToast("Login berhasil, namun belum ada lamaran terdaftar untuk kontak ini.", "info");
        }
      } else {
        showToast(res.error || "Verifikasi OTP gagal", "error");
      }
    } catch {
      showToast("Gagal memverifikasi OTP", "error");
    } finally {
      setOtpVerifying(false);
    }
  };

  const handleLogoutCareerOtp = () => {
    try {
      localStorage.removeItem("fhtbs_career_session");
    } catch {}
    setCareerSessionToken("");
    setCareerSessionApps([]);
    setCareerSessionTarget("");
    setOtpChallengeId(null);
    setOtpCode("");
    setOtpPreviewCode(null);
  };

  const handleConfirmOfferSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trackResult) return;
    setIsSubmittingOfferConfirm(true);
    try {
      const res = await apiFetch("/api/hr/track/respond", {
        method: "POST",
        body: JSON.stringify({
          email: trackResult.email || trackEmail,
          tracking_id: trackResult.id || trackId,
          decision: "ACCEPT",
          ...offerConfirmForm,
        }),
      });
      if (res.ok && res.data) {
        const updated = res.data.data || res.data;
        setTrackResult(updated);
        setCareerSessionApps((prev) =>
          prev.map((a) => (a.id === updated.id ? { ...a, ...updated } : a)),
        );
        showToast(
          res.data.message || "Konfirmasi penerimaan Offering Letter berhasil dikirim ke HRIS!",
          "success",
        );
      } else {
        showToast(res.error || "Gagal menyimpan konfirmasi penawaran kerja", "error");
      }
    } catch {
      showToast("Kesalahan jaringan saat menyimpan konfirmasi", "error");
    } finally {
      setIsSubmittingOfferConfirm(false);
    }
  };

  const handleDeclineOfferSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trackResult) return;
    if (!declineReason.trim()) {
      showToast("Mohon tuliskan alasan penolakan penawaran kerja.", "error");
      return;
    }
    setIsDecliningOffer(true);
    try {
      const res = await apiFetch("/api/hr/track/respond", {
        method: "POST",
        body: JSON.stringify({
          email: trackResult.email || trackEmail,
          tracking_id: trackResult.id || trackId,
          decision: "DECLINE",
          decline_reason: declineReason.trim(),
        }),
      });
      if (res.ok && res.data) {
        const updated = res.data.data || res.data;
        setTrackResult(updated);
        setCareerSessionApps((prev) =>
          prev.map((a) => (a.id === updated.id ? { ...a, ...updated } : a)),
        );
        setShowDeclineForm(false);
        setDeclineReason("");
        showToast("Penolakan Offering Letter telah dicatat ke sistem HRIS.", "info");
      } else {
        showToast(res.error || "Gagal memproses penolakan penawaran", "error");
      }
    } catch {
      showToast("Kesalahan jaringan saat mengirim respon", "error");
    } finally {
      setIsDecliningOffer(false);
    }
  };

  const handlePrintOfferingLetter = async () => {
    if (!trackResult || !offeringLetterRef.current) return;
    setIsPrintingOffer(true);
    try {
      await generatePDF(
        offeringLetterRef.current,
        `Offering_Letter_${trackResult.id}_${(trackResult.name || "Kandidat").replace(/\s+/g, "_")}.pdf`,
      );
      showToast("Offering Letter Resmi (PDF) berhasil diunduh!", "success");
    } catch {
      showToast("Gagal membuat dokumen PDF Offering Letter", "error");
    } finally {
      setIsPrintingOffer(false);
    }
  };

  const handleFileUpload = async (file: File) => {
    // Validate file type
    const allowedTypes = [
      "application/pdf",
      "application/msword",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "image/jpeg",
      "image/png",
    ];

    if (!allowedTypes.includes(file.type)) {
      showToast(
        "Hanya dokumen PDF, DOC, DOCX, JPG, atau PNG yang diperbolehkan.",
        "error",
      );
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      // 5MB limit
      showToast("Ukuran berkas melebihi batas maksimal 5MB.", "error");
      return;
    }

    try {
      setUploadingFile(true);
      const data = new FormData();
      data.append("file", file);

      const res = await apiFetch("/api/upload", {
        method: "POST",
        body: data,
      });

      if (res.ok) {
        setUploadedFileUrl(res.data.url || res.data.fileUrl);
        setUploadedFileName(file.name);
        showToast("Berkas resume berhasil diunggah!", "success");
      } else {
        throw new Error(res.error || "Gagal mengunggah berkas");
      }
    } catch (e) {
      console.error(e);
      showToast("Terjadi kesalahan saat mengunggah berkas.", "error");
    } finally {
      setUploadingFile(false);
    }
  };

  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragenter" || e.type === "dragover") {
      setDragActive(true);
    } else if (e.type === "dragleave") {
      setDragActive(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleFileUpload(e.dataTransfer.files[0]);
    }
  };

  const handleChangeFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    e.preventDefault();
    if (e.target.files && e.target.files[0]) {
      handleFileUpload(e.target.files[0]);
    }
  };

  const deferredSearchQuery = useDeferredValue(searchQuery);

  const departments = useMemo(
    () => [
      "All",
      ...Array.from(
        new Set(jobs.map((j) => normalizeDepartmentToRole(j.department))),
      ),
    ],
    [jobs],
  );

  const filteredJobs = useMemo(
    () =>
      jobs.filter((job) => {
        const q = deferredSearchQuery.toLowerCase();
        const matchesSearch =
          job.title.toLowerCase().includes(q) ||
          job.description.toLowerCase().includes(q);
        const matchesDept =
          selectedDept === "All" ||
          normalizeDepartmentToRole(job.department) === selectedDept;
        return matchesSearch && matchesDept;
      }),
    [jobs, deferredSearchQuery, selectedDept],
  );

  const handleApplySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedJob) return;

    const appValidation = VacancyApplicationSchema.safeParse({
      full_name: formData.name,
      email: formData.email,
      phone: formData.phone,
      portfolio_url: formData.linkedin,
      cover_letter: formData.coverLetter,
    });
    if (!appValidation.success) {
      showToast(
        appValidation.error.issues[0]?.message || "Harap lengkapi semua kolom wajib.",
        "error",
      );
      return;
    }

    if (!uploadedFileUrl) {
      showToast(
        "Harap pilih dan unggah dokumen CV / Resume Anda terlebih dahulu.",
        "error",
      );
      return;
    }

    try {
      setFormSubmitting(true);
      trackJobApplyClick({ id: selectedJob.id, title: selectedJob.title });

      // Combine resume url and cover letter details in resume_text
      const finalResumeText = `[RESUME FILE]: ${uploadedFileUrl}\n\n${formData.coverLetter}`;

      const payload = {
        job_id: selectedJob.id,
        name: formData.name,
        email: formData.email,
        phone: formData.phone,
        linkedin_url: formData.linkedin,
        experience: formData.experience,
        resume_text: finalResumeText,
        referral_code: referralCode || undefined,
        source_channel: referralCode ? "REFERRAL" : "CAREERS_DIRECT",
      };

      const res = await apiFetch("/api/hr/applications", {
        method: "POST",
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        const submittedEmail = formData.email;
        const generatedId = res.data?.id || "N/A";
        setFormSuccess(true);
        setApplicationId(generatedId);
        setTrackEmail(submittedEmail);
        setTrackId(generatedId);
        showToast("Lamaran pekerjaan Anda berhasil dikirim ke tim HRD!", "success");
        setFormData({
          name: "",
          email: "",
          phone: "",
          linkedin: "",
          experience: "",
          coverLetter: "",
        });
        setUploadedFileUrl("");
        setUploadedFileName("");
      } else {
        throw new Error(res.error || "Gagal mengirim berkas lamaran");
      }
    } catch (err: any) {
      console.error(err);
      showToast(
        err.message || "Terjadi kesalahan sistem. Silakan coba kembali.",
        "error",
      );
    } finally {
      setFormSubmitting(false);
    }
  };

  // Helper to parse lists
  const parseList = (jsonOrString: string): string[] => {
    try {
      if (!jsonOrString) return [];
      if (jsonOrString.startsWith("[")) {
        return JSON.parse(jsonOrString);
      }
      return jsonOrString.split("\n").filter((line) => line.trim().length > 0);
    } catch (e) {
      return [jsonOrString];
    }
  };

  const publicCms = usePublicCmsConfig();
  const publicEventActive = isAnnualEventActive(publicCms);
  const sceneThemeActive = publicEventActive && publicCms.event_scene_auto_theme;
  const harmonized = sceneThemeActive
    ? harmonizeScenePalette({
        primary: publicCms.event_primary_color || "#047857",
        secondary: publicCms.event_secondary_color || "#b45309",
        surfaceTint: publicCms.event_surface_tint || "#ecfdf5",
        badgeText: publicCms.event_badge_text_color || "#065f46",
      })
    : {
        primary: "#b02524",
        secondary: "#8d1d1c",
        surfaceTint: "#fff1f2",
        badgeText: "#8d1d1c",
      };

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add(
        {
          reduce: "(prefers-reduced-motion: reduce)",
          motion: "(prefers-reduced-motion: no-preference)",
        },
        (context) => {
          if (context.conditions?.reduce) {
            gsap.set(".careers-hero-item", { clearProps: "all" });
            return;
          }
          gsap.from(".careers-hero-item", {
            autoAlpha: 0,
            y: 20,
            duration: 0.6,
            stagger: 0.08,
            ease: "power3.out",
            clearProps: "transform,opacity,visibility",
          });
        },
      );
      return () => mm.revert();
    },
    { scope: careersHeroRef },
  );

  useStaggerBatch(jobsGridRef, {
    selector: "[data-gsap-card]",
    deps: [loading, filteredJobs.length, selectedJob?.id, selectedDept],
  });

  return (
    <div className="bg-[#FAF9F6] min-h-screen text-stone-900 font-sans pb-0 flex flex-col">
      <PublicHeader />

      {/* Hero Banner with Harmonized Monochromatic Scene Gradient & Seamless Top/Bottom Dissolve */}
      <section
        ref={careersHeroRef}
        className="text-white pt-14 pb-20 lg:pt-20 lg:pb-24 px-4 relative overflow-hidden"
        style={{
          background: `linear-gradient(175deg, ${harmonized.primary} 0%, ${harmonized.secondary} 78%, #1c1917 100%)`,
        }}
      >
        {/* Top Soft Atmospheric Feather from Header/Ornament into Hero */}
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-14 z-0"
          style={{
            background: `linear-gradient(180deg, ${harmonized.surfaceTint}38 0%, rgba(0,0,0,0) 100%)`,
          }}
          aria-hidden="true"
        />

        <ParallaxLayer speed={-28} ariaHidden className="absolute inset-0 opacity-10 pointer-events-none">
          {/* Subtle grid pattern background */}
          <div
            className="w-full h-full"
            style={{
              backgroundImage:
                "radial-gradient(ellipse at center, #fff 1px, transparent 1px)",
              backgroundSize: "16px 16px",
            }}
          />
        </ParallaxLayer>

        <div className="container mx-auto max-w-5xl text-center relative z-10 transition-all duration-300">
          <div className="careers-hero-item inline-flex items-center gap-3 text-[11px] font-mono font-bold text-white/85 mb-5 uppercase tracking-[0.22em]">
            <span className="h-px w-6 bg-white/60" aria-hidden="true" />
            <span>
              {cmsContent?.hero_label || "Bergabung Bersama Kami"}
            </span>
            <span className="h-px w-6 bg-white/60" aria-hidden="true" />
          </div>
          <h1 className="careers-hero-item public-editorial-heading text-3xl md:text-5xl font-semibold text-white mb-4">
            {cmsContent?.hero_title || "Membangun Masa Depan Infrastruktur Berkualitas"}
          </h1>
          <p className="careers-hero-item text-white/90 text-sm md:text-base max-w-2xl mx-auto leading-relaxed">
            {cmsContent?.hero_subtitle ||
              "Kami percaya keunggulan bermula dari dedikasi insan terbaik. Bergabunglah bersama CV Batu Emas Group untuk membangun karir cemerlang di industri manufaktur paving block dan beton pracetak modern."}
          </p>
          <div className="careers-hero-item mt-8 flex flex-wrap justify-center gap-3.5">
            <button
              type="button"
              onClick={() => {
                scrollTo("#jobs-section", { offset: -20 });
              }}
              className="public-focus-ring min-h-[44px] px-6 bg-white hover:bg-stone-100 font-bold rounded-lg text-xs sm:text-sm uppercase tracking-wider transition-all cursor-pointer"
              style={{ color: harmonized.badgeText }}
            >
              Jelajahi Lowongan Kerja
            </button>
            <button
              type="button"
              onClick={() => setIsTracking(true)}
              className="public-focus-ring min-h-[44px] px-6 bg-white/12 border border-white/30 hover:bg-white/20 text-white font-semibold rounded-lg text-xs sm:text-sm uppercase tracking-wider transition-colors cursor-pointer"
            >
              Lacak Status Berkas Lamaran
            </button>
          </div>
        </div>

        {/* Seamless Bottom Fade-Out Gradient into #FAF9F6 Mineral Canvas */}
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 h-20"
          style={{
            background:
              "linear-gradient(180deg, rgba(250,249,246,0) 0%, rgba(250,249,246,0.5) 60%, #faf9f6 100%)",
          }}
          aria-hidden="true"
        />
      </section>

      {/* Main Content Area (Clean composed spacing without negative overlap) */}
      <main
        id="jobs-section"
        className="container mx-auto px-4 py-10 lg:py-14 max-w-7xl flex-1 relative z-20"
      >
        <AnimatePresence mode="wait">
          {apiError ? (
            <motion.div
              key="error-fallback"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="bg-white border-2 border-red-100 rounded-3xl p-12 text-center max-w-2xl mx-auto shadow-sm"
            >
              <h3 className="text-xl font-bold text-red-900 mb-2">
                Layanan Saat Ini Sedang Sibuk
              </h3>
              <p className="text-red-700 text-sm mb-6">
                Sistem HRIS internal kami sedang tidak dapat terhubung. Anda
                dapat mengirimkan CV Anda melalui surel ke{" "}
                <b>hrd@batuemas.com</b>.
              </p>
              <button
                onClick={() => fetchData()}
                className="text-xs font-bold uppercase tracking-wider bg-red-50 text-red-700 py-2 px-4 rounded-xl hover:bg-red-100"
              >
                Coba Ulang Hubungan
              </button>
            </motion.div>
          ) : !selectedJob ? (
            <motion.div
              key="list-view"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="space-y-8"
            >
              {/* Search & Filter Bar */}
              <div className="bg-white border border-stone-200 rounded-xl p-5 flex flex-col md:flex-row gap-4 items-center justify-between">
                <div className="w-full md:max-w-md">
                  <Input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cari posisi lowongan atau keahlian yang dibutuhkan..."
                    leftIcon={
                      <svg
                        className="w-4 h-4"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                        />
                      </svg>
                    }
                  />
                </div>

                {/* Department Filters */}
                <div className="flex flex-wrap gap-2 w-full md:w-auto justify-start md:justify-end overflow-x-auto pb-1 md:pb-0">
                  {departments.map((dept) => (
                    <button
                      type="button"
                      key={dept}
                      onClick={() => {
                        setSelectedDept(dept);
                        trackFilter("Departemen Karir", dept, "CAREERS");
                      }}
                      className={`public-focus-ring min-h-[40px] px-3.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap uppercase tracking-wider cursor-pointer ${
                        selectedDept === dept
                          ? "bg-[#b02524] text-white"
                          : "bg-stone-50 hover:bg-stone-100 text-stone-700 border border-stone-200"
                      }`}
                    >
                      {dept === "All" ? "Semua Divisi" : getDepartmentLabel(dept)}
                    </button>
                  ))}
                </div>
              </div>

              {/* Jobs Grid/List */}
              {loading ? (
                <div className="flex flex-col items-center justify-center py-20">
                  <div className="w-10 h-10 border-4 border-stone-200 border-t-[#b02524] rounded-full animate-spin mb-4" />
                  <p className="text-stone-500 font-semibold text-xs uppercase tracking-wider">
                    Memuat Lowongan Pekerjaan...
                  </p>
                </div>
              ) : filteredJobs.length === 0 ? (
                <div className="bg-white border border-stone-200 rounded-2xl p-12 text-center max-w-xl mx-auto">
                  <div className="w-14 h-14 bg-stone-50 rounded-xl flex items-center justify-center mx-auto mb-4 border border-stone-200">
                    <Briefcase className="w-6 h-6 text-stone-400" />
                  </div>
                  <h3 className="public-editorial-heading text-xl font-semibold text-stone-900 mb-1.5">
                    Belum Ada Lowongan Terbuka
                  </h3>
                  <p className="text-stone-600 text-sm mb-6">
                    Saat ini belum ada posisi lowongan yang cocok dengan kriteria pencarian Anda. Silakan cek kembali secara berkala atau atur ulang filter pencarian!
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      setSelectedDept("All");
                    }}
                    className="public-focus-ring min-h-[44px] px-5 bg-[#b02524] hover:bg-[#8e1d1c] text-white text-xs font-bold uppercase tracking-wider rounded-lg transition-all cursor-pointer"
                  >
                    Atur Ulang Filter
                  </button>
                </div>
              ) : (
                <div ref={jobsGridRef} className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                  {filteredJobs.map((job) => (
                    <div
                      key={job.id}
                      data-gsap-card
                      onClick={() => {
                        setSelectedJob(job);
                        trackJobView({ id: job.id, title: job.title, department: job.department, location: job.location });
                      }}
                      className="bg-white border border-stone-200 hover:border-stone-400 rounded-xl p-6 hover:shadow-[0_14px_30px_-14px_rgba(28,25,23,0.12)] transition-all duration-200 cursor-pointer flex flex-col justify-between group"
                    >
                      <div>
                        {/* Clean Unboxed Division Eyebrow */}
                        <div className="text-[11px] font-mono font-bold text-[#b02524] uppercase tracking-[0.14em] mb-2">
                          {getDepartmentLabel(job.department)}
                        </div>

                        {/* Position Title */}
                        <h3 className="font-bold text-lg text-stone-900 group-hover:text-[#b02524] transition-colors line-clamp-2 leading-snug">
                          {job.title}
                        </h3>

                        {/* Specs */}
                        <div className="flex flex-col gap-2 mt-4 text-xs text-stone-600 font-medium">
                          <div className="flex items-center gap-2">
                            <MapPin className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                            <span>{job.location}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <Clock className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                            <span>{job.type}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <Coins className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                            <span className="text-stone-900 font-mono tabular-nums font-semibold">
                              {formatSalaryString(job.salary_string)}
                            </span>
                          </div>
                        </div>

                        <p className="text-stone-600 text-xs line-clamp-3 mt-4 leading-relaxed">
                          {job.description}
                        </p>
                      </div>

                      {/* Apply button link */}
                      <div className="mt-5 pt-4 border-t border-stone-100 flex items-center justify-between">
                        <span className="text-[11px] font-semibold font-mono tabular-nums text-stone-400 uppercase tracking-wider">
                          ID: {job.id.slice(0, 10)}
                        </span>
                        <div className="inline-flex items-center gap-1 text-xs font-bold text-[#b02524] group-hover:translate-x-0.5 transition-transform">
                          <span>Selengkapnya</span>
                          <ChevronRight className="w-4 h-4" />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </motion.div>
          ) : (
            <motion.div
              key="detail-view"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              className="max-w-4xl mx-auto"
            >
              {/* Back Button */}
              <button
                type="button"
                onClick={() => {
                  setSelectedJob(null);
                  setIsApplying(false);
                  setFormSuccess(false);
                }}
                className="public-focus-ring min-h-[40px] px-2 -ml-2 rounded-lg inline-flex items-center gap-2 text-stone-600 hover:text-stone-900 transition-colors font-semibold text-xs uppercase tracking-wider mb-5 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                Kembali ke Daftar Lowongan
              </button>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                {/* Description Column */}
                <div className="lg:col-span-2 space-y-5">
                  {/* Job Detail Header Card */}
                  <div className="bg-white border border-stone-200 rounded-2xl p-6 sm:p-8">
                    <span className="inline-block text-[11px] font-mono font-bold uppercase tracking-[0.16em] text-[#b02524] mb-2">
                      {getDepartmentLabel(selectedJob.department)}
                    </span>
                    <h2 className="public-editorial-heading text-2xl md:text-3xl font-semibold text-stone-900 mb-4">
                      {selectedJob.title}
                    </h2>

                    <div className="flex flex-wrap gap-x-6 gap-y-3 text-xs text-stone-600 font-semibold pt-4 border-t border-stone-100">
                      <div className="flex items-center gap-1.5">
                        <MapPin className="w-4 h-4 text-stone-400" />
                        <span>{selectedJob.location}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Clock className="w-4 h-4 text-stone-400" />
                        <span>{selectedJob.type}</span>
                      </div>
                      {selectedJob.employment_type_default && (
                        <span className="px-2 py-0.5 rounded bg-stone-100 border border-stone-200 font-mono text-[10px] font-bold text-stone-700">
                          {selectedJob.employment_type_default}
                          {selectedJob.grade_level ? ` • ${selectedJob.grade_level}` : ""}
                        </span>
                      )}
                      <div className="flex items-center gap-1.5">
                        <Coins className="w-4 h-4 text-stone-400" />
                        <span className="text-stone-900 font-mono tabular-nums">
                          {formatSalaryString(selectedJob.salary_string)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Responsibilities */}
                  <div className="bg-white border border-stone-200 rounded-2xl p-6 sm:p-8 space-y-4">
                    <h3 className="font-bold text-sm text-stone-900 uppercase tracking-wider pb-2 border-b border-stone-100">
                      Tanggung Jawab &amp; Ruang Lingkup Pekerjaan
                    </h3>
                    <p className="text-stone-600 text-sm leading-relaxed whitespace-pre-line">
                      {selectedJob.description}
                    </p>
                  </div>

                  {/* Requirements list */}
                  {parseList(selectedJob.requirements).length > 0 && (
                    <div className="bg-white border border-stone-200 rounded-2xl p-6 sm:p-8 space-y-4">
                      <h3 className="font-bold text-sm text-stone-900 uppercase tracking-wider pb-2 border-b border-stone-100">
                        Kualifikasi &amp; Persyaratan Kandidat
                      </h3>
                      <ul className="space-y-3">
                        {parseList(selectedJob.requirements).map((req, idx) => (
                          <li
                            key={idx}
                            className="flex gap-3 text-stone-600 text-sm leading-relaxed"
                          >
                            <span className="w-1.5 h-1.5 rounded-full bg-[#b02524] shrink-0 mt-2" />
                            <span>{req}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Benefits */}
                  {parseList(selectedJob.benefits).length > 0 && (
                    <div className="bg-white border border-stone-200 rounded-2xl p-6 sm:p-8 space-y-4">
                      <h3 className="font-bold text-sm text-stone-900 uppercase tracking-wider pb-2 border-b border-stone-100">
                        Fasilitas &amp; Kompensasi Kerja
                      </h3>
                      <ul className="space-y-3">
                        {parseList(selectedJob.benefits).map((benefit, idx) => (
                          <li
                            key={idx}
                            className="flex gap-3 text-stone-600 text-sm leading-relaxed"
                          >
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                            <span>{benefit}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                {/* Sidebar Sticky Apply Form */}
                <div className="lg:col-span-1">
                  <div className="bg-white border border-stone-200 rounded-2xl p-6 sticky top-24 space-y-6">
                    {!isApplying ? (
                      <div className="text-center py-4 space-y-4">
                        <div className="w-12 h-12 bg-stone-50 border border-stone-200 rounded-xl flex items-center justify-center mx-auto text-stone-500">
                          <Building className="w-5 h-5" />
                        </div>
                        <div className="space-y-1">
                          <h4 className="font-bold text-sm text-stone-900">
                            Bergabung Bersama Tim Paving Joss
                          </h4>
                          <p className="text-xs text-stone-500">
                            Kirimkan berkas lamaran Anda hari ini! Tim rekrutmen kami akan meninjau kualifikasi dan menghubungi kandidat terpilih.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setIsApplying(true)}
                          className="public-focus-ring w-full min-h-[44px] bg-[#b02524] hover:bg-[#8e1d1c] text-white font-bold text-xs uppercase tracking-widest rounded-lg transition-all active:scale-[0.98] flex items-center justify-center gap-2 cursor-pointer"
                        >
                          <span>Lamar Posisi Ini</span>
                          <ArrowRight className="w-4 h-4" />
                        </button>
                      </div>
                    ) : formSuccess ? (
                      <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        className="text-center py-8 space-y-4"
                      >
                        <div className="w-16 h-16 bg-emerald-100 border border-emerald-200 rounded-full flex items-center justify-center mx-auto text-emerald-600">
                          <CheckCircle2 className="w-8 h-8" />
                        </div>
                        <div className="space-y-1.5">
                          <h4 className="font-extrabold text-base text-stone-950">
                            Lamaran Berhasil Diterima!
                          </h4>
                          <p className="text-xs text-stone-500 leading-relaxed">
                            Terima kasih atas minat Anda. Berkas profil kandidat Anda telah tercatat dengan aman di database HRIS kami.
                          </p>
                          <div className="bg-stone-50 p-4 border border-stone-200 rounded-xl my-4">
                            <p className="text-[10px] text-stone-500 font-bold uppercase tracking-wider mb-1">
                              Nomor ID Pelacakan Anda
                            </p>
                            <p className="text-xl font-mono text-stone-900 font-bold select-all">
                              {applicationId}
                            </p>
                            <p className="text-xs text-stone-500 mt-2">
                              Gunakan ID Pelacakan ini bersama alamat email Anda untuk memeriksa perkembangan seleksi kapan saja.
                            </p>
                          </div>
                        </div>
                        <div className="space-y-2">
                          <button
                            type="button"
                            onClick={() => {
                              setIsTracking(true);
                              handleTrackSubmit(undefined, trackEmail, applicationId);
                            }}
                            className="w-full py-3 bg-stone-100 hover:bg-stone-200 text-stone-800 border border-stone-200 font-bold text-xs uppercase tracking-wider rounded-lg transition-all cursor-pointer shadow-xs"
                          >
                            Lacak Status Lamaran Sekarang
                          </button>
                          <button
                            onClick={() => {
                              setSelectedJob(null);
                              setIsApplying(false);
                              setFormSuccess(false);
                              setUploadedFileUrl("");
                              setUploadedFileName("");
                            }}
                            className="w-full py-3 bg-[#b02524] hover:bg-[#961f1e] text-white font-bold text-xs uppercase tracking-wider rounded-xl transition-all cursor-pointer shadow-xs"
                          >
                            Kembali ke Daftar Lowongan
                          </button>
                        </div>
                      </motion.div>
                    ) : (
                      <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        className="space-y-4"
                      >
                        <div className="flex justify-between items-center pb-3 border-b border-stone-150">
                          <h4 className="font-extrabold text-sm text-stone-900 uppercase tracking-tight">
                            Formulir Pendaftaran Kerja
                          </h4>
                          <button
                            onClick={() => {
                              setIsApplying(false);
                              setUploadedFileUrl("");
                              setUploadedFileName("");
                            }}
                            className="text-xs text-stone-400 hover:text-stone-900 font-bold cursor-pointer"
                          >
                            Batal
                          </button>
                        </div>

                        <form
                          onSubmit={handleApplySubmit}
                          className="space-y-3.5"
                        >
                          {referralCode && (
                            <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 flex items-center gap-2 text-xs text-amber-900 font-semibold">
                              <Sparkles className="w-4 h-4 text-amber-600 shrink-0" />
                              <span>
                                Program Referral Aktif:{" "}
                                <span className="font-mono font-bold">{referralCode}</span>
                              </span>
                            </div>
                          )}
                          <Input
                            label="Nama Lengkap *"
                            type="text"
                            required
                            placeholder="Contoh: Budi Santoso"
                            value={formData.name}
                            onChange={(e) =>
                              setFormData({
                                ...formData,
                                name: e.target.value,
                              })
                            }
                          />

                          <Input
                            label="Alamat Email *"
                            type="email"
                            required
                            placeholder="Contoh: budi.santoso@gmail.com"
                            value={formData.email}
                            onChange={(e) =>
                              setFormData({
                                ...formData,
                                email: e.target.value,
                              })
                            }
                          />

                          <Input
                            label="Nomor WhatsApp / Telepon *"
                            type="tel"
                            required
                            placeholder="Contoh: 0812-3456-7890"
                            value={formData.phone}
                            onChange={(e) =>
                              setFormData({
                                ...formData,
                                phone: e.target.value,
                              })
                            }
                            className="font-mono tabular-nums"
                          />

                          <Input
                            label="Tautan Profil LinkedIn (Opsional)"
                            type="url"
                            placeholder="Contoh: linkedin.com/in/budisantoso"
                            value={formData.linkedin}
                            onChange={(e) =>
                              setFormData({
                                ...formData,
                                linkedin: e.target.value,
                              })
                            }
                          />

                          <Textarea
                            label="Ringkasan Pengalaman Kerja / Profil Singkat *"
                            required
                            rows={3}
                            placeholder="Tuliskan ringkasan pengalaman dan keahlian Anda (contoh: 3 tahun di industri manufaktur atau operator mesin)..."
                            value={formData.experience}
                            onChange={(e) =>
                              setFormData({
                                ...formData,
                                experience: e.target.value,
                              })
                            }
                          />

                          <Textarea
                            label="Surat Lamaran / Catatan Tambahan"
                            rows={3}
                            placeholder="Perkenalkan diri Anda secara singkat dan ceritakan motivasi Anda melamar posisi ini..."
                            value={formData.coverLetter}
                            onChange={(e) =>
                              setFormData({
                                ...formData,
                                coverLetter: e.target.value,
                              })
                            }
                          />

                          {/* Beautiful Interactive Drag and Drop Resume File field */}
                          <div className="space-y-1.5">
                            <label className="text-[10px] font-bold text-stone-400 uppercase tracking-wider block">
                              Unggah Dokumen CV / Resume *
                            </label>

                            {!uploadedFileUrl ? (
                              <div
                                onDragEnter={handleDrag}
                                onDragOver={handleDrag}
                                onDragLeave={handleDrag}
                                onDrop={handleDrop}
                                className={`border-2 border-dashed rounded-xl p-5 text-center transition-all ${
                                  dragActive
                                    ? "border-[#b02524] bg-[#b02524]/5"
                                    : "border-stone-250 bg-stone-50 hover:bg-stone-100/60"
                                } flex flex-col items-center justify-center cursor-pointer relative min-h-[110px]`}
                              >
                                {uploadingFile ? (
                                  <div className="flex flex-col items-center gap-2">
                                    <div className="w-5 h-5 border-2 border-stone-300 border-t-[#b02524] rounded-full animate-spin" />
                                    <span className="text-[10px] text-stone-500 font-bold uppercase tracking-wider animate-pulse">
                                      Sedang mengunggah berkas...
                                    </span>
                                  </div>
                                ) : (
                                  <>
                                    <UploadCloud className="w-8 h-8 text-stone-400 mb-1.5" />
                                    <p className="text-xs font-semibold text-stone-700">
                                      Tarik berkas ke sini atau klik untuk memilih
                                    </p>
                                    <p className="text-[9px] text-stone-400 uppercase font-semibold">
                                      Maksimal 5MB (Format: PDF, DOCX, JPG, PNG)
                                    </p>
                                    <input
                                      type="file"
                                      accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
                                      onChange={handleChangeFile}
                                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                                    />
                                  </>
                                )}
                              </div>
                            ) : (
                              <div className="flex items-center justify-between bg-stone-50 border border-stone-200 rounded-xl p-3">
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <FileText className="w-5 h-5 text-[#b02524] shrink-0" />
                                  <div className="min-w-0">
                                    <p className="text-xs font-bold text-stone-800 truncate">
                                      {uploadedFileName}
                                    </p>
                                    <p className="text-[9px] text-emerald-600 font-semibold uppercase tracking-wider">
                                      BERKAS SIAP DIKIRIM
                                    </p>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setUploadedFileUrl("");
                                    setUploadedFileName("");
                                  }}
                                  className="p-1.5 hover:bg-stone-250 rounded-lg text-stone-400 hover:text-stone-700 transition cursor-pointer"
                                  aria-label="Hapus Berkas"
                                >
                                  <X className="w-4 h-4" />
                                </button>
                              </div>
                            )}
                          </div>

                          <button
                            type="submit"
                            disabled={formSubmitting || uploadingFile}
                            className="w-full py-4 bg-[#b02524] hover:bg-[#921e1d] disabled:opacity-50 text-white font-extrabold text-[10px] uppercase tracking-[0.2em] rounded-xl transition-all shadow-md active:scale-[0.98] flex items-center justify-center gap-2 cursor-pointer"
                          >
                            <Send className="w-3.5 h-3.5" />
                            {formSubmitting
                              ? "Mengirimkan Berkas Lamaran..."
                              : "Kirim Lamaran Sekarang"}
                          </button>
                        </form>
                      </motion.div>
                    )}
                  </div>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      <CareersTrackingPortalModal
        isOpen={isTracking}
        onClose={() => setIsTracking(false)}
        trackMode={trackMode}
        setTrackMode={setTrackMode}
        careerSessionToken={careerSessionToken}
        careerSessionTarget={careerSessionTarget}
        careerSessionApps={careerSessionApps}
        handleLogoutCareerOtp={handleLogoutCareerOtp}
        trackEmail={trackEmail}
        setTrackEmail={setTrackEmail}
        trackId={trackId}
        setTrackId={setTrackId}
        trackingLoading={trackingLoading}
        handleTrackSubmit={handleTrackSubmit}
        otpChannel={otpChannel}
        setOtpChannel={setOtpChannel}
        otpTarget={otpTarget}
        setOtpTarget={setOtpTarget}
        otpChallengeId={otpChallengeId}
        setOtpChallengeId={setOtpChallengeId}
        otpMaskedTarget={otpMaskedTarget}
        otpPreviewCode={otpPreviewCode}
        setOtpPreviewCode={setOtpPreviewCode}
        otpCode={otpCode}
        setOtpCode={setOtpCode}
        otpSending={otpSending}
        otpVerifying={otpVerifying}
        handleRequestCareerOtp={handleRequestCareerOtp}
        handleVerifyCareerOtp={handleVerifyCareerOtp}
        trackResult={trackResult}
        setTrackResult={setTrackResult}
        showDeclineForm={showDeclineForm}
        setShowDeclineForm={setShowDeclineForm}
        isPrintingOffer={isPrintingOffer}
        handlePrintOfferingLetter={handlePrintOfferingLetter}
        offeringLetterRef={offeringLetterRef}
        offerConfirmForm={offerConfirmForm}
        setOfferConfirmForm={setOfferConfirmForm}
        isSubmittingOfferConfirm={isSubmittingOfferConfirm}
        handleConfirmOfferSubmit={handleConfirmOfferSubmit}
        declineReason={declineReason}
        setDeclineReason={setDeclineReason}
        isDecliningOffer={isDecliningOffer}
        handleDeclineOfferSubmit={handleDeclineOfferSubmit}
        formatSalaryString={formatSalaryString}
      />

      <PublicFooter />
    </div>
  );
}
