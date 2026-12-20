import React, { useState, useEffect, useMemo } from "react";
import {
  Briefcase,
  Plus,
  Pencil,
  MapPin,
  Clock,
  DollarSign,
  Search,
  CheckCircle2,
  Sparkles,
  Globe,
  Users,
  Calendar,
  FileCheck2,
  Archive,
  Lock,
  Unlock,
  Share2,
  Copy,
  Layers,
  ShieldCheck,
  AlertTriangle,
} from "lucide-react";
import { Modal } from "@/shared/ui/Modal";
import { Button } from "@/shared/ui/Button";
import { Input } from "@/shared/ui/Input";
import { Select } from "@/shared/ui/Select";
import { Textarea } from "@/shared/ui/Textarea";
import { CurrencyInput } from "@/shared/ui/CurrencyInput";
import { formatRupiah } from "@/utils/format";
import { apiFetch } from "@/utils/api";
import {
  ERP_DEPARTMENT_OPTIONS,
  normalizeDepartmentToRole,
} from "@/constants/rbac";
import {
  GRADE_OPTIONS,
  PAYROLL_COMPONENT_SETS,
  WORK_SCHEDULE_OPTIONS,
} from "@/constants/recruitment";

interface HrVacanciesTabProps {
  jobs: any[];
  positions?: any[];
  currentUser: any;
  showToast: (msg: string, type?: "success" | "error" | "info") => void;
  onRefresh: () => void;
}

export const HrVacanciesTab: React.FC<HrVacanciesTabProps> = React.memo(
  ({ jobs, positions: initialPositions = [], currentUser, showToast, onRefresh }) => {
    const [activeSubView, setActiveSubView] = useState<"vacancies" | "blueprints">("vacancies");
    const [positions, setPositions] = useState<any[]>(initialPositions);
    const [searchQuery, setSearchQuery] = useState("");
    const [deptFilter, setDeptFilter] = useState("ALL");
    const [statusFilter, setStatusFilter] = useState("ALL");
    const [selectedJobId, setSelectedJobId] = useState<string | null>(null);

    // Slim Post / Edit Vacancy Modal State
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingJob, setEditingJob] = useState<any | null>(null);
    const [selectedPositionId, setSelectedPositionId] = useState<string>("");
    const [title, setTitle] = useState("");
    const [department, setDepartment] = useState("PRODUCTION");
    const [gradeLevel, setGradeLevel] = useState("G2");
    const [location, setLocation] = useState("Gambiran Plant, Banyuwangi");
    const [workSchedule, setWorkSchedule] = useState("Full-time");
    const [employmentTypeDefault, setEmploymentTypeDefault] = useState("PKWT");
    const [status, setStatus] = useState("PUBLISHED");
    const [headcountQuota, setHeadcountQuota] = useState(2);
    const [hiredCount, setHiredCount] = useState(0);
    const [targetJoinDate, setTargetJoinDate] = useState("");
    const [salaryMin, setSalaryMin] = useState(5000000);
    const [salaryMax, setSalaryMax] = useState(7500000);
    const [salaryString, setSalaryString] = useState("Rp 5.000.000 - Rp 7.500.000");
    const [allowSalaryOverride, setAllowSalaryOverride] = useState(false);
    const [salaryOverrideReason, setSalaryOverrideReason] = useState("");
    const [description, setDescription] = useState("");
    const [requirementsText, setRequirementsText] = useState("");
    const [benefitsText, setBenefitsText] = useState("");
    const [isSaving, setIsSaving] = useState(false);

    // Referral Sharing State
    const [isCreatingReferral, setIsCreatingReferral] = useState(false);
    const [referralResult, setReferralResult] = useState<{
      jobId: string;
      code: string;
      referral_url: string;
      forum_post_id?: string | null;
    } | null>(null);

    // Master Position Blueprint Modal State
    const [isBlueprintModalOpen, setIsBlueprintModalOpen] = useState(false);
    const [editingBlueprint, setEditingBlueprint] = useState<any | null>(null);
    const [bpCode, setBpCode] = useState("");
    const [bpTitle, setBpTitle] = useState("");
    const [bpDept, setBpDept] = useState("PRODUCTION");
    const [bpGrade, setBpGrade] = useState("G2");
    const [bpLevel, setBpLevel] = useState("STAFF");
    const [bpContract, setBpContract] = useState("PKWT");
    const [bpSchedule, setBpSchedule] = useState("Shift Worker");
    const [bpSalMin, setBpSalMin] = useState(4800000);
    const [bpSalMax, setBpSalMax] = useState(6500000);
    const [bpAllowances, setBpAllowances] = useState(600000);
    const [bpErpRole, setBpErpRole] = useState("OPERATOR");
    const [bpPayrollSet, setBpPayrollSet] = useState("PLANT_SHIFT_OPERATOR");
    const [bpDesc, setBpDesc] = useState("");
    const [bpReqs, setBpReqs] = useState("");
    const [bpBenefits, setBpBenefits] = useState("");
    const [isSavingBlueprint, setIsSavingBlueprint] = useState(false);

    const canManageVacancies = useMemo(() => {
      const role = String(currentUser?.role || "").toUpperCase();
      return ["HR", "FC", "BOD", "ADMIN", "DIRECTOR", "SUPERADMIN", "GOD_MODE"].includes(role);
    }, [currentUser?.role]);

    useEffect(() => {
      if (initialPositions.length > 0) {
        setPositions(initialPositions);
      }
    }, [initialPositions]);

    const loadPositions = async () => {
      try {
        const res = await apiFetch("/api/hr/positions", { skipCache: true }, currentUser?.username);
        if (res.ok && Array.isArray(res.data)) {
          setPositions(res.data);
        }
      } catch {
        // silent fallback to passed prop
      }
    };

    useEffect(() => {
      if (initialPositions.length === 0) {
        loadPositions();
      }
    }, []);

    const parseJsonList = (raw: any): string[] => {
      if (!raw) return [];
      if (Array.isArray(raw)) return raw;
      try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [String(raw)];
      } catch {
        return String(raw)
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean);
      }
    };

    const syncSalaryDisplay = (minVal: number, maxVal: number) => {
      if (minVal > 0 && maxVal > minVal) {
        setSalaryString(
          `Rp ${minVal.toLocaleString("id-ID")} - Rp ${maxVal.toLocaleString("id-ID")}`,
        );
      } else if (minVal > 0) {
        setSalaryString(`Rp ${minVal.toLocaleString("id-ID")}`);
      }
    };

    const selectedBlueprint = useMemo(
      () => positions.find((p) => String(p.id) === String(selectedPositionId)) || null,
      [positions, selectedPositionId],
    );

    const isBlueprintLocked = Boolean(selectedBlueprint);

    const applyBlueprintDefaults = (pos: any) => {
      setSelectedPositionId(pos.id);
      setTitle(pos.title || "");
      setDepartment(pos.default_department || "PRODUCTION");
      setGradeLevel(pos.default_grade || "G2");
      setEmploymentTypeDefault(pos.default_contract_type || "PKWT");
      setWorkSchedule(pos.default_work_schedule || "Full-time");
      const bMin = Number(pos.salary_band_min || 4800000);
      const bMax = Number(pos.salary_band_max || bMin);
      setSalaryMin(bMin);
      setSalaryMax(bMax);
      syncSalaryDisplay(bMin, bMax);
      setAllowSalaryOverride(false);
      setSalaryOverrideReason("");
      if (pos.description_template) setDescription(pos.description_template);
      const reqList = parseJsonList(pos.requirements_template);
      if (reqList.length > 0) setRequirementsText(reqList.join("\n"));
      const benList = parseJsonList(pos.benefits_template);
      if (benList.length > 0) setBenefitsText(benList.join("\n"));
    };

    const filteredJobs = useMemo(() => {
      return (jobs || []).filter((j) => {
        if (
          deptFilter !== "ALL" &&
          normalizeDepartmentToRole(j.department) !== deptFilter
        )
          return false;
        const jobStatus = String(j.status || "PUBLISHED").toUpperCase();
        if (statusFilter === "PUBLISHED") {
          if (jobStatus !== "PUBLISHED" && jobStatus !== "OPEN") return false;
        } else if (statusFilter !== "ALL" && jobStatus !== statusFilter) {
          return false;
        }
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase().trim();
          const mTitle = String(j.title || "").toLowerCase().includes(q);
          const mDept = String(j.department || "").toLowerCase().includes(q);
          const mLoc = String(j.location || "").toLowerCase().includes(q);
          const mGrade = String(j.grade_level || j.pos_default_grade || "").toLowerCase().includes(q);
          if (!mTitle && !mDept && !mLoc && !mGrade) return false;
        }
        return true;
      });
    }, [jobs, deptFilter, statusFilter, searchQuery]);

    const activeJob = useMemo(() => {
      if (selectedJobId) {
        const found = filteredJobs.find((j) => String(j.id) === String(selectedJobId));
        if (found) return found;
      }
      return filteredJobs[0] || null;
    }, [filteredJobs, selectedJobId]);

    const handleOpenCreate = () => {
      setEditingJob(null);
      setLocation("Gambiran Plant, Banyuwangi");
      setStatus("PUBLISHED");
      setHeadcountQuota(2);
      setHiredCount(0);
      const defaultJoin = new Date(Date.now() + 21 * 86400000).toISOString().split("T")[0];
      setTargetJoinDate(defaultJoin);
      setAllowSalaryOverride(false);
      setSalaryOverrideReason("");
      if (positions.length > 0) {
        applyBlueprintDefaults(positions[0]);
      } else {
        setSelectedPositionId("");
        setTitle("");
        setDepartment("PRODUCTION");
        setGradeLevel("G2");
        setEmploymentTypeDefault("PKWT");
        setWorkSchedule("Full-time");
        setSalaryMin(5000000);
        setSalaryMax(7000000);
        syncSalaryDisplay(5000000, 7000000);
        setDescription("");
        setRequirementsText(
          "Minimum 1 year experience in related field\nDisciplined and safety-minded team player",
        );
        setBenefitsText(
          "Health & Social Security Insurance (BPJS)\nKPI Incentives & Measured Overtime",
        );
      }
      setIsModalOpen(true);
    };

    const handleOpenEdit = (job: any) => {
      setEditingJob(job);
      setSelectedPositionId(job.position_id || "");
      setTitle(job.title || "");
      setDepartment(normalizeDepartmentToRole(job.department || "PRODUCTION"));
      setGradeLevel(job.grade_level || job.pos_default_grade || "G2");
      setLocation(job.location || "Gambiran Plant, Banyuwangi");
      setWorkSchedule(job.work_schedule || job.type || "Full-time");
      setEmploymentTypeDefault(job.employment_type_default || "PKWT");
      setStatus(String(job.status || "PUBLISHED").toUpperCase());
      setHeadcountQuota(Math.max(1, Number(job.headcount_quota) || 1));
      setHiredCount(Math.max(0, Number(job.hired_count) || 0));
      const sMin = Number(job.salary_min) || 5000000;
      const sMax = Number(job.salary_max) || Math.max(sMin, 7000000);
      setSalaryMin(sMin);
      setSalaryMax(sMax);
      setSalaryString(
        job.salary_string ||
          `Rp ${sMin.toLocaleString("id-ID")} - Rp ${sMax.toLocaleString("id-ID")}`,
      );
      const bp = positions.find((p) => String(p.id) === String(job.position_id));
      const hasOverride =
        Boolean(job.salary_override_reason) ||
        (bp &&
          (Math.abs(sMin - Number(bp.salary_band_min || 0)) > 1 ||
            Math.abs(sMax - Number(bp.salary_band_max || 0)) > 1));
      setAllowSalaryOverride(Boolean(hasOverride));
      setSalaryOverrideReason(job.salary_override_reason || "");
      setTargetJoinDate(job.target_join_date || job.closing_date || "");
      setDescription(job.description || "");
      setRequirementsText(parseJsonList(job.requirements).join("\n"));
      setBenefitsText(parseJsonList(job.benefits).join("\n"));
      setIsModalOpen(true);
    };

    const handleSaveJob = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!title.trim() || !description.trim()) {
        showToast("Position title and role overview are required", "error");
        return;
      }

      if (selectedBlueprint) {
        const bMin = Number(selectedBlueprint.salary_band_min || 0);
        const bMax = Number(selectedBlueprint.salary_band_max || 0);
        const isOverridden =
          Math.abs(salaryMin - bMin) > 1 || Math.abs(salaryMax - bMax) > 1;
        if (isOverridden && !salaryOverrideReason.trim()) {
          showToast(
            "Override Salary Band di luar standar grade wajib menyertakan alasan tertulis.",
            "error",
          );
          return;
        }
      }

      setIsSaving(true);
      try {
        const reqArr = requirementsText
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean);
        const benArr = benefitsText
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean);

        const endpoint = editingJob ? `/api/hr/jobs/${editingJob.id}` : "/api/hr/jobs";
        const method = editingJob ? "PUT" : "POST";

        const res = await apiFetch(
          endpoint,
          {
            method,
            body: JSON.stringify({
              position_id: selectedPositionId || null,
              title: title.trim(),
              department,
              location,
              type: workSchedule,
              status,
              headcount_quota: Math.max(1, Number(headcountQuota) || 1),
              hired_count: Math.max(0, Number(hiredCount) || 0),
              salary_min: salaryMin,
              salary_max: Math.max(salaryMin, salaryMax),
              salary_string: salaryString,
              salary_override_reason: allowSalaryOverride
                ? salaryOverrideReason.trim()
                : null,
              employment_type_default: employmentTypeDefault,
              closing_date: targetJoinDate || null,
              target_join_date: targetJoinDate || null,
              description: description.trim(),
              requirements: JSON.stringify(reqArr),
              benefits: JSON.stringify(benArr),
            }),
          },
          currentUser?.username,
        );

        if (res.ok) {
          showToast(
            editingJob
              ? "Vacancy updated & synced with Master Position"
              : status === "DRAFT"
                ? "Vacancy saved as Draft"
                : "Vacancy published to /careers",
            "success",
          );
          setIsModalOpen(false);
          onRefresh();
        } else {
          showToast(res.error || "Failed to save vacancy", "error");
        }
      } catch {
        showToast("Error saving job vacancy", "error");
      } finally {
        setIsSaving(false);
      }
    };

    const handleArchiveJob = async (id: string) => {
      try {
        const res = await apiFetch(
          `/api/hr/jobs/${id}`,
          { method: "DELETE" },
          currentUser?.username,
        );
        if (res.ok) {
          showToast("Job vacancy archived", "success");
          onRefresh();
        } else {
          showToast(res.error || "Failed to archive vacancy", "error");
        }
      } catch {
        showToast("Failed to archive job vacancy", "error");
      }
    };

    const handleShareReferral = async (job: any, shareToForum: boolean) => {
      setIsCreatingReferral(true);
      try {
        const res = await apiFetch(
          `/api/hr/jobs/${job.id}/referral`,
          {
            method: "POST",
            body: JSON.stringify({ share_to_forum: shareToForum }),
          },
          currentUser?.username,
        );
        if (res.ok && res.data) {
          const fullUrl =
            typeof window !== "undefined"
              ? `${window.location.origin}${res.data.referral_url}`
              : res.data.referral_url;
          setReferralResult({
            jobId: job.id,
            code: res.data.code,
            referral_url: fullUrl,
            forum_post_id: res.data.forum_post_id,
          });
          if (typeof navigator !== "undefined" && navigator.clipboard) {
            navigator.clipboard.writeText(fullUrl).catch(() => {});
          }
          showToast(
            shareToForum
              ? `Referral link shared to Internal Forum (${res.data.code}) & copied!`
              : `Referral link (${res.data.code}) copied to clipboard!`,
            "success",
          );
        } else {
          showToast(res.error || "Failed to generate referral link", "error");
        }
      } catch {
        showToast("Error generating referral link", "error");
      } finally {
        setIsCreatingReferral(false);
      }
    };

    const handleOpenBlueprintModal = (bp?: any) => {
      if (bp) {
        setEditingBlueprint(bp);
        setBpCode(bp.code || "");
        setBpTitle(bp.title || "");
        setBpDept(bp.default_department || "PRODUCTION");
        setBpGrade(bp.default_grade || "G2");
        setBpLevel(bp.default_level || "STAFF");
        setBpContract(bp.default_contract_type || "PKWT");
        setBpSchedule(bp.default_work_schedule || "Full-time");
        setBpSalMin(Number(bp.salary_band_min || 4800000));
        setBpSalMax(Number(bp.salary_band_max || 6500000));
        setBpAllowances(Number(bp.default_allowances || 600000));
        setBpErpRole(bp.erp_role_id || "PRODUCTION");
        setBpPayrollSet(bp.payroll_component_set || "OFFICE_REGULAR");
        setBpDesc(bp.description_template || "");
        setBpReqs(parseJsonList(bp.requirements_template).join("\n"));
        setBpBenefits(parseJsonList(bp.benefits_template).join("\n"));
      } else {
        setEditingBlueprint(null);
        setBpCode("");
        setBpTitle("");
        setBpDept("PRODUCTION");
        setBpGrade("G2");
        setBpLevel("STAFF");
        setBpContract("PKWT");
        setBpSchedule("Full-time");
        setBpSalMin(4800000);
        setBpSalMax(6500000);
        setBpAllowances(600000);
        setBpErpRole("PRODUCTION");
        setBpPayrollSet("OFFICE_REGULAR");
        setBpDesc("");
        setBpReqs("Minimal pendidikan sesuai bidang\nSiap bekerja dalam target tim");
        setBpBenefits("BPJS Kesehatan & Ketenagakerjaan\nInsentif KPI Bulanan");
      }
      setIsBlueprintModalOpen(true);
    };

    const handleSaveBlueprint = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!bpTitle.trim()) {
        showToast("Master Position Title is required", "error");
        return;
      }
      setIsSavingBlueprint(true);
      try {
        const endpoint = editingBlueprint
          ? `/api/hr/positions/${editingBlueprint.id}`
          : "/api/hr/positions";
        const method = editingBlueprint ? "PUT" : "POST";
        const res = await apiFetch(
          endpoint,
          {
            method,
            body: JSON.stringify({
              id: editingBlueprint?.id,
              code: bpCode.trim(),
              title: bpTitle.trim(),
              default_department: bpDept,
              default_grade: bpGrade,
              default_level: bpLevel,
              default_contract_type: bpContract,
              default_work_schedule: bpSchedule,
              salary_band_min: bpSalMin,
              salary_band_max: Math.max(bpSalMin, bpSalMax),
              default_allowances: bpAllowances,
              erp_role_id: bpErpRole,
              payroll_component_set: bpPayrollSet,
              description_template: bpDesc.trim(),
              requirements_template: bpReqs
                .split("\n")
                .map((s) => s.trim())
                .filter(Boolean),
              benefits_template: bpBenefits
                .split("\n")
                .map((s) => s.trim())
                .filter(Boolean),
            }),
          },
          currentUser?.username,
        );
        if (res.ok) {
          showToast("Master Position Blueprint saved", "success");
          setIsBlueprintModalOpen(false);
          await loadPositions();
          onRefresh();
        } else {
          showToast(res.error || "Failed to save Master Position Blueprint", "error");
        }
      } catch {
        showToast("Error saving Master Position Blueprint", "error");
      } finally {
        setIsSavingBlueprint(false);
      }
    };

    const isJobLive = (st?: string) => {
      const up = String(st || "").toUpperCase();
      return up === "PUBLISHED" || up === "OPEN";
    };

    return (
      <div className="space-y-5 animate-in fade-in duration-200">
        {/* TOP SUB-NAVIGATION BAR */}
        <div className="hris-glass-panel p-3.5 sm:p-4 rounded-[24px] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveSubView("vacancies")}
              className={`min-h-[44px] px-4 rounded-2xl text-xs font-extrabold inline-flex items-center gap-2 transition-all cursor-pointer ${
                activeSubView === "vacancies"
                  ? "bg-[#121318] text-white shadow-xs"
                  : "bg-white/80 text-[#646876] hover:bg-white border border-white"
              }`}
            >
              <Briefcase className="w-4 h-4" />
              <span>Job Requisitions ({jobs.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSubView("blueprints")}
              className={`min-h-[44px] px-4 rounded-2xl text-xs font-extrabold inline-flex items-center gap-2 transition-all cursor-pointer ${
                activeSubView === "blueprints"
                  ? "bg-[#121318] text-white shadow-xs"
                  : "bg-white/80 text-[#646876] hover:bg-white border border-white"
              }`}
            >
              <Layers className="w-4 h-4" />
              <span>Position Blueprints ({positions.length})</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            {activeSubView === "blueprints" && canManageVacancies && (
              <button
                type="button"
                onClick={() => handleOpenBlueprintModal()}
                className="min-h-[44px] px-4 bg-[#121318] hover:bg-[#1E2028] text-white text-xs font-bold rounded-2xl inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
              >
                <Plus className="w-4 h-4 text-emerald-400" />
                <span>New Position Blueprint</span>
              </button>
            )}
            {activeSubView === "vacancies" && canManageVacancies && (
              <button
                type="button"
                onClick={handleOpenCreate}
                className="min-h-[44px] px-4 bg-[#F25730] hover:bg-[#e04720] text-white text-xs font-bold rounded-2xl inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Post Slim Vacancy</span>
              </button>
            )}
          </div>
        </div>

        {activeSubView === "blueprints" ? (
          /* MASTER POSITION BLUEPRINTS & ERP ROLE MAPPING DIRECTORY */
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {positions.map((pos) => (
              <div
                key={pos.id}
                className="hris-glass-card p-5 rounded-[26px] flex flex-col justify-between space-y-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[10px] font-mono font-extrabold text-[#F25730] uppercase tracking-wider">
                        {pos.code}
                      </span>
                      <h4 className="text-base font-extrabold text-[#121318] leading-snug mt-0.5">
                        {pos.title}
                      </h4>
                    </div>
                    <span className="px-2.5 py-1 rounded-full bg-stone-900 text-white text-[10px] font-mono font-extrabold">
                      {pos.default_grade}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="px-2.5 py-0.5 rounded-full bg-stone-100 text-stone-800 border border-stone-200 text-[10px] font-extrabold">
                      {pos.default_department}
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-extrabold">
                      {pos.default_contract_type}
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full bg-sky-50 text-sky-800 border border-sky-200 text-[10px] font-extrabold">
                      {pos.default_work_schedule}
                    </span>
                  </div>

                  <div className="p-3 rounded-2xl bg-stone-50 border border-stone-200/80 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-[#646876] font-semibold">Grade Salary Band</span>
                      <span className="font-mono font-extrabold text-[#121318]">
                        {formatRupiah(pos.salary_band_min)} – {formatRupiah(pos.salary_band_max)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[#646876] font-semibold">Default Allowances</span>
                      <span className="font-mono font-bold text-emerald-700">
                        +{formatRupiah(pos.default_allowances)}/mo
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[#646876] font-semibold">ERP Role Bridge</span>
                      <span className="font-mono font-extrabold text-stone-900">
                        {pos.erp_role_id} ({pos.default_level})
                      </span>
                    </div>
                  </div>
                </div>

                {canManageVacancies && (
                  <div className="pt-3 border-t border-stone-200/60 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => handleOpenBlueprintModal(pos)}
                      className="min-h-[40px] px-3 py-1.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>Edit Blueprint</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveSubView("vacancies");
                        handleOpenCreate();
                        applyBlueprintDefaults(pos);
                      }}
                      className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[#F25730] hover:bg-[#e04720] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Post Vacancy</span>
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : (
          /* EDITORIAL SPLIT-SCREEN JOB BOARD */
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* LEFT 5 COLS: POSITION INDEX & FILTERS */}
            <div className="lg:col-span-5 space-y-4">
              <div className="hris-glass-panel p-5 rounded-[28px] space-y-3.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="w-10 h-10 rounded-2xl bg-rose-50 text-rose-600 border border-rose-200/60 flex items-center justify-center">
                      <Briefcase className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-sm font-extrabold text-[#121318]">
                        Open Requisitions
                      </h3>
                      <p className="text-[11px] font-medium text-[#8E929F]">
                        {filteredJobs.length} of {jobs.length} roles listed
                      </p>
                    </div>
                  </div>
                </div>

                <div className="relative">
                  <Search className="w-4 h-4 text-[#8E929F] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search title, grade (G1-G6), or plant..."
                    className="w-full h-10 pl-10 pr-4 bg-white/85 border border-white rounded-2xl text-xs font-bold text-[#121318] outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={deptFilter}
                    onChange={(e) => setDeptFilter(e.target.value)}
                    className="h-10 px-3 bg-white/85 border border-white rounded-xl text-xs font-bold text-[#32353E] outline-none cursor-pointer"
                  >
                    <option value="ALL">All Divisions</option>
                    {ERP_DEPARTMENT_OPTIONS.map((d) => (
                      <option key={d.value} value={d.value}>
                        {d.value} — {d.label}
                      </option>
                    ))}
                  </select>

                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="h-10 px-3 bg-white/85 border border-white rounded-xl text-xs font-bold text-[#32353E] outline-none cursor-pointer"
                  >
                    <option value="ALL">All Status</option>
                    <option value="PUBLISHED">PUBLISHED / OPEN</option>
                    <option value="DRAFT">DRAFT</option>
                    <option value="CLOSED">CLOSED</option>
                  </select>
                </div>
              </div>

              {/* Selectable Job List */}
              {filteredJobs.length === 0 ? (
                <div className="hris-glass-panel p-10 rounded-[28px] text-center">
                  <Briefcase className="w-8 h-8 text-stone-300 mx-auto mb-2" />
                  <p className="text-xs font-bold text-[#646876]">
                    No job vacancies match your filter.
                  </p>
                </div>
              ) : (
                <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1 custom-scrollbar">
                  {filteredJobs.map((job) => {
                    const isSelected = activeJob?.id === job.id;
                    const quota = Math.max(1, Number(job.headcount_quota) || 1);
                    const hired = Math.max(0, Number(job.hired_count) || 0);
                    const quotaPct = Math.min(100, Math.round((hired / quota) * 100));
                    const live = isJobLive(job.status);
                    return (
                      <div
                        key={job.id}
                        onClick={() => setSelectedJobId(String(job.id))}
                        className={`p-5 rounded-[26px] transition-all cursor-pointer ${
                          isSelected
                            ? "bg-[#121318] text-white shadow-[0_18px_36px_rgba(18,19,24,0.16)]"
                            : "hris-glass-card hover:bg-white/95 text-[#121318]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider ${
                                isSelected
                                  ? "bg-white/15 text-white"
                                  : "bg-stone-100 text-[#32353E]"
                              }`}
                            >
                              {job.department}
                            </span>
                            {(job.grade_level || job.pos_default_grade) && (
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                                  isSelected
                                    ? "bg-sky-400/20 text-sky-300"
                                    : "bg-sky-50 text-sky-800 border border-sky-200/70"
                                }`}
                              >
                                {job.grade_level || job.pos_default_grade}
                              </span>
                            )}
                            {job.employment_type_default && (
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                  isSelected
                                    ? "bg-amber-400/20 text-amber-300"
                                    : "bg-amber-50 text-amber-800 border border-amber-200/70"
                                }`}
                              >
                                {job.employment_type_default}
                              </span>
                            )}
                          </div>
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${
                              live
                                ? isSelected
                                  ? "bg-emerald-500/20 text-emerald-300 border border-emerald-400/30"
                                  : "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                : String(job.status || "").toUpperCase() === "DRAFT"
                                  ? "bg-amber-100 text-amber-800"
                                  : "bg-stone-200/70 text-stone-500"
                            }`}
                          >
                            {job.status || "PUBLISHED"}
                          </span>
                        </div>

                        <h4 className="text-base font-extrabold tracking-tight mt-2.5">
                          {job.title}
                        </h4>

                        <div
                          className={`mt-2.5 flex flex-wrap items-center gap-3 text-xs font-medium ${
                            isSelected ? "text-white/75" : "text-[#646876]"
                          }`}
                        >
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5" />
                            {job.location || "Gambiran Plant"}
                          </span>
                          <span>•</span>
                          <span className="inline-flex items-center gap-1 font-mono">
                            <Users className="w-3.5 h-3.5" />
                            {hired}/{quota} Hired
                          </span>
                        </div>

                        <div className="mt-3 space-y-1">
                          <div
                            className={`w-full h-1.5 rounded-full overflow-hidden ${
                              isSelected ? "bg-white/15" : "bg-stone-200/80"
                            }`}
                          >
                            <div
                              className={`h-full rounded-full transition-all ${
                                hired >= quota ? "bg-rose-500" : "bg-emerald-500"
                              }`}
                              style={{ width: `${Math.max(quotaPct, hired > 0 ? 12 : 0)}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* RIGHT 7 COLS: LIVE ROLE INSPECTOR */}
            <div className="lg:col-span-7 lg:sticky lg:top-20">
              {activeJob ? (
                <div className="hris-glass-panel p-7 sm:p-8 rounded-[32px] relative overflow-hidden space-y-6">
                  <div className="absolute -right-14 -top-14 w-56 h-56 rounded-full bg-gradient-to-bl from-rose-300/20 via-amber-200/15 to-transparent blur-3xl pointer-events-none" />

                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-stone-200/60 pb-5">
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-3 py-1 rounded-full bg-rose-50 text-rose-700 border border-rose-200/60 text-[11px] font-extrabold uppercase tracking-wider">
                          {activeJob.department}
                        </span>
                        {(activeJob.grade_level || activeJob.pos_default_grade) && (
                          <span className="px-2.5 py-1 rounded-full bg-sky-50 text-sky-800 border border-sky-200 text-[11px] font-mono font-extrabold">
                            Grade {activeJob.grade_level || activeJob.pos_default_grade}
                          </span>
                        )}
                        <span className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200/70 text-[11px] font-extrabold uppercase inline-flex items-center gap-1">
                          <Lock className="w-3 h-3" />
                          {activeJob.employment_type_default || "PKWT"}
                        </span>
                        {activeJob.position_code && (
                          <span className="px-2.5 py-1 rounded-full bg-stone-100 text-stone-700 border border-stone-200 text-[11px] font-mono font-bold">
                            {activeJob.position_code}
                          </span>
                        )}
                        {isJobLive(activeJob.status) && (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#646876]">
                            <Globe className="w-3.5 h-3.5 text-emerald-600" />
                            Live on /careers
                          </span>
                        )}
                      </div>
                      <h2 className="text-2xl sm:text-3xl font-extrabold text-[#121318] tracking-tight">
                        {activeJob.title}
                      </h2>
                      <div className="flex flex-wrap items-center gap-4 text-xs font-semibold text-[#646876]">
                        <span className="inline-flex items-center gap-1.5">
                          <MapPin className="w-4 h-4 text-[#F25730]" />
                          {activeJob.location || "Gambiran Plant"}
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <Clock className="w-4 h-4 text-stone-600" />
                          {activeJob.work_schedule || activeJob.type || "Full-time"}
                        </span>
                        {(activeJob.target_join_date || activeJob.closing_date) && (
                          <span className="inline-flex items-center gap-1.5">
                            <Calendar className="w-4 h-4 text-amber-600" />
                            Target Join / Close: {activeJob.target_join_date || activeJob.closing_date}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {isJobLive(activeJob.status) && (
                        <button
                          type="button"
                          disabled={isCreatingReferral}
                          onClick={() => handleShareReferral(activeJob, true)}
                          className="min-h-[44px] px-3.5 py-2 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                          title="Generate employee referral link & post to Internal Forum"
                        >
                          <Share2 className="w-3.5 h-3.5" />
                          <span>Refer &amp; Share</span>
                        </button>
                      )}
                      {canManageVacancies && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(activeJob)}
                            className="min-h-[44px] px-4 py-2 rounded-2xl bg-[#121318] hover:bg-[#1E2028] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                          >
                            <Pencil className="w-3.5 h-3.5 text-emerald-400" />
                            <span>Edit Role</span>
                          </button>
                          <Button
                            type="button"
                            variant="amber_soft"
                            size="sm"
                            onClick={() => handleArchiveJob(activeJob.id)}
                            leftIcon={<Archive className="w-3.5 h-3.5" />}
                            title="Archive Vacancy"
                          >
                            Archive
                          </Button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Active Referral Link Box */}
                  {referralResult && referralResult.jobId === activeJob.id && (
                    <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-0.5 min-w-0">
                        <span className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-800 block">
                          Employee Referral Link Active ({referralResult.code})
                        </span>
                        <p className="text-xs font-mono text-emerald-900 truncate">
                          {referralResult.referral_url}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(referralResult.referral_url);
                          showToast("Referral URL copied!", "info");
                        }}
                        className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white border border-emerald-200 text-emerald-800 text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy URL</span>
                      </button>
                    </div>
                  )}

                  {/* Compensation & Headcount Quota Banner */}
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                    <div className="md:col-span-7 p-4 rounded-2xl bg-gradient-to-r from-[#1E2028] to-[#121318] text-white space-y-1.5">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center shrink-0">
                            <DollarSign className="w-5 h-5 text-emerald-400" />
                          </div>
                          <div>
                            <span className="text-[10px] font-bold uppercase tracking-wider text-white/60 block">
                              Approved Salary Budget Band
                            </span>
                            <span className="text-sm sm:text-base font-extrabold tabular-nums font-mono">
                              {Number(activeJob.salary_min) > 0
                                ? `${formatRupiah(activeJob.salary_min)} – ${formatRupiah(activeJob.salary_max || activeJob.salary_min)}`
                                : activeJob.salary_string || "Competitive"}
                            </span>
                          </div>
                        </div>
                        <span className="px-3 py-1 rounded-full bg-white/10 text-[11px] font-bold">
                          {activeJob.status || "PUBLISHED"}
                        </span>
                      </div>
                      {activeJob.salary_override_reason && (
                        <div className="text-[10px] text-amber-300 font-semibold pt-1 border-t border-white/10">
                          Override Justification: {activeJob.salary_override_reason}
                        </div>
                      )}
                    </div>

                    <div className="md:col-span-5 p-4 rounded-2xl bg-white/85 border border-white flex flex-col justify-between">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#646876] flex items-center gap-1">
                          <Users className="w-3.5 h-3.5 text-emerald-600" />
                          Headcount Quota Control
                        </span>
                        <span className="text-xs font-black font-mono text-[#121318]">
                          {Number(activeJob.hired_count || 0)} / {Math.max(1, Number(activeJob.headcount_quota || 1))} Hired
                        </span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-stone-200/80 overflow-hidden my-2">
                        <div
                          className={`h-full rounded-full transition-all ${
                            Number(activeJob.hired_count || 0) >=
                            Math.max(1, Number(activeJob.headcount_quota || 1))
                              ? "bg-rose-500"
                              : "bg-emerald-500"
                          }`}
                          style={{
                            width: `${Math.min(
                              100,
                              Math.round(
                                (Number(activeJob.hired_count || 0) /
                                  Math.max(1, Number(activeJob.headcount_quota || 1))) *
                                  100,
                              ),
                            )}%`,
                          }}
                        />
                      </div>
                      <span className="text-[10px] font-semibold text-[#8E929F]">
                        Work Center placement assigned during Onboarding stage
                      </span>
                    </div>
                  </div>

                  {/* Role Description */}
                  <div className="space-y-2">
                    <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#8E929F]">
                      Role Overview &amp; Mandate
                    </h4>
                    <p className="text-sm text-[#32353E] leading-relaxed bg-white/75 p-4 rounded-2xl border border-white">
                      {activeJob.description}
                    </p>
                  </div>

                  {/* Requirements & Benefits Split */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="p-4 rounded-2xl bg-white/80 border border-white space-y-2.5">
                      <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#121318] flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                        <span>Qualifications</span>
                      </h4>
                      <ul className="space-y-1.5 text-xs text-[#646876] font-medium">
                        {parseJsonList(activeJob.requirements).length === 0 ? (
                          <li>Standard position qualifications apply.</li>
                        ) : (
                          parseJsonList(activeJob.requirements).map((req, idx) => (
                            <li key={idx} className="flex items-start gap-2">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 mt-1.5 shrink-0" />
                              <span>{req}</span>
                            </li>
                          ))
                        )}
                      </ul>
                    </div>

                    <div className="p-4 rounded-2xl bg-white/80 border border-white space-y-2.5">
                      <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#121318] flex items-center gap-1.5">
                        <Sparkles className="w-4 h-4 text-[#F25730]" />
                        <span>Perks &amp; Benefits</span>
                      </h4>
                      <ul className="space-y-1.5 text-xs text-[#646876] font-medium">
                        {parseJsonList(activeJob.benefits).length === 0 ? (
                          <li>Competitive salary &amp; Social Security coverage.</li>
                        ) : (
                          parseJsonList(activeJob.benefits).map((ben, idx) => (
                            <li key={idx} className="flex items-start gap-2">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#F25730] mt-1.5 shrink-0" />
                              <span>{ben}</span>
                            </li>
                          ))
                        )}
                      </ul>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="hris-glass-panel p-14 rounded-[32px] text-center">
                  <Briefcase className="w-10 h-10 text-stone-300 mx-auto mb-3" />
                  <p className="text-sm font-extrabold text-[#121318]">
                    Select a vacancy on the left to inspect its full specification.
                  </p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* SLIM POST / EDIT VACANCY MODAL (NO WORK CENTER, POSITION BLUEPRINT LOCKED) */}
        <Modal
          isOpen={isModalOpen}
          onClose={() => setIsModalOpen(false)}
          title={editingJob ? "Edit Job Vacancy & Quota" : "Post Slim Job Vacancy"}
          description="Select a Master Position Blueprint to auto-fill & lock Contract Scheme and Work Schedule. Work Center placement is set later during Onboarding."
          maxWidth="4xl"
          uiTheme="hris"
          footer={
            <div className="flex flex-wrap justify-end gap-2.5">
              <Button type="button" variant="secondary" onClick={() => setIsModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" form="hris-vacancy-form" variant="primary" isLoading={isSaving}>
                {status === "DRAFT" ? "Save as Draft" : "Save & Publish Vacancy"}
              </Button>
            </div>
          }
        >
          <form
            id="hris-vacancy-form"
            onSubmit={handleSaveJob}
            className="space-y-4 text-left font-bold"
          >
            {/* 1. Master Position Blueprint Selector */}
            <div className="p-4 rounded-2xl bg-stone-50 border border-stone-200 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                <div className="sm:col-span-7">
                  <Select
                    label="1. Master Position Blueprint"
                    value={selectedPositionId}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (!val) {
                        setSelectedPositionId("");
                        return;
                      }
                      const found = positions.find((p) => String(p.id) === val);
                      if (found) applyBlueprintDefaults(found);
                    }}
                  >
                    <option value="">-- Custom / Unlinked Position --</option>
                    {positions.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title} ({p.default_department} • Grade {p.default_grade})
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="sm:col-span-5 flex flex-wrap items-center gap-2 pb-1">
                  <span className="px-2.5 py-1 rounded-xl bg-white border border-stone-200 text-xs font-extrabold text-stone-800">
                    Dept: {department}
                  </span>
                  <span className="px-2.5 py-1 rounded-xl bg-sky-50 border border-sky-200 text-xs font-mono font-extrabold text-sky-900">
                    Grade: {gradeLevel}
                  </span>
                  {isBlueprintLocked && (
                    <span className="px-2.5 py-1 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] font-bold text-emerald-800 inline-flex items-center gap-1">
                      <Lock className="w-3 h-3" />
                      Blueprint Policy Active
                    </span>
                  )}
                </div>
              </div>

              {!isBlueprintLocked && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <Input
                    type="text"
                    label="Custom Position Title"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Hydraulic Machine Operator"
                  />
                  <Select
                    label="Department / Division"
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                  >
                    {ERP_DEPARTMENT_OPTIONS.map((d) => (
                      <option key={d.value} value={d.value}>
                        {d.value} — {d.label}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
            </div>

            {/* 2. Locked Contract/Schedule + Quota + Status + Target Join Date */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div>
                <Select
                  label="Contract Scheme (Locked)"
                  disabled={isBlueprintLocked}
                  value={employmentTypeDefault}
                  onChange={(e) => setEmploymentTypeDefault(e.target.value)}
                >
                  <option value="PKWT">PKWT (Fixed-Term)</option>
                  <option value="PKWTT">PKWTT (Permanent)</option>
                  <option value="PROBATION">Probation</option>
                  <option value="HARIAN_LEPAS">Daily Worker</option>
                </Select>
              </div>
              <div>
                <Select
                  label="Work Schedule (Locked)"
                  disabled={isBlueprintLocked}
                  value={workSchedule}
                  onChange={(e) => setWorkSchedule(e.target.value)}
                >
                  {WORK_SCHEDULE_OPTIONS.map((w) => (
                    <option key={w} value={w}>
                      {w}
                    </option>
                  ))}
                </Select>
              </div>
              <Input
                type="number"
                label="Headcount Quota"
                min={1}
                max={100}
                required
                value={headcountQuota}
                onChange={(e) => setHeadcountQuota(Math.max(1, Number(e.target.value) || 1))}
                className="font-mono"
              />
              <Input
                type="date"
                label="Target Join Date"
                value={targetJoinDate}
                onChange={(e) => setTargetJoinDate(e.target.value)}
                className="font-mono"
              />
              <Select
                label="Publication Status"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                <option value="DRAFT">DRAFT (Internal Only)</option>
                <option value="PUBLISHED">PUBLISHED (/careers)</option>
                <option value="CLOSED">CLOSED</option>
              </Select>
            </div>

            {/* 3. Location */}
            <Input
              type="text"
              label="Plant / Office Location"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
            />

            {/* 4. Grade Salary Band with Controlled Override */}
            <div className="p-4 rounded-2xl bg-stone-50 border border-stone-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-black uppercase text-stone-700 flex items-center gap-1.5">
                  <FileCheck2 className="w-4 h-4 text-emerald-600" />
                  Grade Salary Band ({salaryString})
                </span>
                {isBlueprintLocked && (
                  <button
                    type="button"
                    onClick={() => {
                      const next = !allowSalaryOverride;
                      setAllowSalaryOverride(next);
                      if (!next && selectedBlueprint) {
                        const bMin = Number(selectedBlueprint.salary_band_min || 4800000);
                        const bMax = Number(selectedBlueprint.salary_band_max || bMin);
                        setSalaryMin(bMin);
                        setSalaryMax(bMax);
                        syncSalaryDisplay(bMin, bMax);
                        setSalaryOverrideReason("");
                      }
                    }}
                    className={`min-h-[36px] px-3 py-1 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border cursor-pointer transition-colors ${
                      allowSalaryOverride
                        ? "bg-amber-100 border-amber-300 text-amber-900"
                        : "bg-white border-stone-200 text-stone-700 hover:bg-stone-100"
                    }`}
                  >
                    {allowSalaryOverride ? (
                      <>
                        <Unlock className="w-3.5 h-3.5" />
                        <span>Reset to Grade Band</span>
                      </>
                    ) : (
                      <>
                        <Lock className="w-3.5 h-3.5" />
                        <span>Override Grade Band</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-bold uppercase tracking-wider text-stone-600 block mb-1.5">
                    Minimum Base Salary (Rp)
                  </label>
                  <CurrencyInput
                    value={salaryMin}
                    disabled={isBlueprintLocked && !allowSalaryOverride}
                    onChange={(val) => {
                      setSalaryMin(val);
                      const nextMax = Math.max(val, salaryMax);
                      setSalaryMax(nextMax);
                      syncSalaryDisplay(val, nextMax);
                    }}
                    prefix="Rp "
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold uppercase tracking-wider text-stone-600 block mb-1.5">
                    Maximum Base Salary (Rp)
                  </label>
                  <CurrencyInput
                    value={salaryMax}
                    disabled={isBlueprintLocked && !allowSalaryOverride}
                    onChange={(val) => {
                      setSalaryMax(val);
                      syncSalaryDisplay(salaryMin, val);
                    }}
                    prefix="Rp "
                  />
                </div>
              </div>

              {isBlueprintLocked && allowSalaryOverride && (
                <div className="pt-2 border-t border-amber-200/80 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-800">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>Written justification required when overriding master grade salary band</span>
                  </div>
                  <Input
                    type="text"
                    required
                    value={salaryOverrideReason}
                    onChange={(e) => setSalaryOverrideReason(e.target.value)}
                    placeholder="e.g. Scarce CNC operator certification approved by Finance Controller"
                  />
                </div>
              )}
            </div>

            {/* 5. Role Overview & Qualification Templates */}
            <Textarea
              label="Role Overview & Mandate"
              rows={3}
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Textarea
                label="Requirements (One per line)"
                rows={3}
                value={requirementsText}
                onChange={(e) => setRequirementsText(e.target.value)}
              />
              <Textarea
                label="Benefits (One per line)"
                rows={3}
                value={benefitsText}
                onChange={(e) => setBenefitsText(e.target.value)}
              />
            </div>
          </form>
        </Modal>

        {/* MASTER POSITION BLUEPRINT MODAL */}
        <Modal
          isOpen={isBlueprintModalOpen}
          onClose={() => setIsBlueprintModalOpen(false)}
          title={editingBlueprint ? `Edit Blueprint — ${editingBlueprint.title}` : "Create Master Position Blueprint"}
          description="Defines locked contract & work schedule defaults, grade salary band, and ERP role mapping used across vacancies and onboarding."
          maxWidth="4xl"
          uiTheme="hris"
          footer={
            <div className="flex flex-wrap justify-end gap-2.5">
              <Button type="button" variant="secondary" onClick={() => setIsBlueprintModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" form="hris-blueprint-form" variant="primary" isLoading={isSavingBlueprint}>
                <ShieldCheck className="w-4 h-4 mr-1" />
                Save Master Blueprint
              </Button>
            </div>
          }
        >
          <form
            id="hris-blueprint-form"
            onSubmit={handleSaveBlueprint}
            className="space-y-4 text-left font-bold"
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Input
                type="text"
                label="Position Code"
                value={bpCode}
                onChange={(e) => setBpCode(e.target.value)}
                placeholder="POS-PROD-OPR"
                className="font-mono"
              />
              <div className="sm:col-span-2">
                <Input
                  type="text"
                  label="Official Position Title"
                  required
                  value={bpTitle}
                  onChange={(e) => setBpTitle(e.target.value)}
                  placeholder="e.g. Operator Mesin Paving Press"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Select
                label="Default Department"
                value={bpDept}
                onChange={(e) => setBpDept(e.target.value)}
              >
                {ERP_DEPARTMENT_OPTIONS.map((d) => (
                  <option key={d.value} value={d.value}>
                    {d.value} — {d.label}
                  </option>
                ))}
              </Select>
              <Select label="Grade Level" value={bpGrade} onChange={(e) => setBpGrade(e.target.value)}>
                {GRADE_OPTIONS.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </Select>
              <Select label="ERP Access Level" value={bpLevel} onChange={(e) => setBpLevel(e.target.value)}>
                <option value="STAFF">STAFF</option>
                <option value="SUPERVISOR">SUPERVISOR</option>
                <option value="MANAGER">MANAGER</option>
              </Select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <Select
                label="Locked Contract Scheme"
                value={bpContract}
                onChange={(e) => setBpContract(e.target.value)}
              >
                <option value="PKWT">PKWT (Fixed-Term)</option>
                <option value="PKWTT">PKWTT (Permanent)</option>
                <option value="PROBATION">Probation</option>
                <option value="HARIAN_LEPAS">Daily Worker</option>
              </Select>
              <Select
                label="Locked Work Schedule"
                value={bpSchedule}
                onChange={(e) => setBpSchedule(e.target.value)}
              >
                {WORK_SCHEDULE_OPTIONS.map((w) => (
                  <option key={w} value={w}>
                    {w}
                  </option>
                ))}
              </Select>
              <Select
                label="ERP Role Bridge"
                value={bpErpRole}
                onChange={(e) => setBpErpRole(e.target.value)}
              >
                {ERP_DEPARTMENT_OPTIONS.map((d) => (
                  <option key={d.value} value={d.value}>
                    {d.value}
                  </option>
                ))}
              </Select>
              <Select
                label="Payroll Component Set"
                value={bpPayrollSet}
                onChange={(e) => setBpPayrollSet(e.target.value)}
              >
                {PAYROLL_COMPONENT_SETS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </Select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="text-[10px] font-bold uppercase tracking-wider text-stone-600 block mb-1.5">
                  Grade Min Salary (Rp)
                </label>
                <CurrencyInput value={bpSalMin} onChange={setBpSalMin} prefix="Rp " />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase tracking-wider text-stone-600 block mb-1.5">
                  Grade Max Salary (Rp)
                </label>
                <CurrencyInput value={bpSalMax} onChange={setBpSalMax} prefix="Rp " />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase tracking-wider text-stone-600 block mb-1.5">
                  Default Fixed Allowances (Rp)
                </label>
                <CurrencyInput value={bpAllowances} onChange={setBpAllowances} prefix="Rp " />
              </div>
            </div>

            <Textarea
              label="Role Overview Template"
              rows={2}
              value={bpDesc}
              onChange={(e) => setBpDesc(e.target.value)}
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Textarea
                label="Requirements Template (One per line)"
                rows={3}
                value={bpReqs}
                onChange={(e) => setBpReqs(e.target.value)}
              />
              <Textarea
                label="Benefits Template (One per line)"
                rows={3}
                value={bpBenefits}
                onChange={(e) => setBpBenefits(e.target.value)}
              />
            </div>
          </form>
        </Modal>
      </div>
    );
  },
);
