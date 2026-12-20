import React, { useEffect, useState } from "react";
import {
  Award,
  Briefcase,
  CheckCircle2,
  ClipboardCheck,
  CreditCard,
  Factory,
  KeyRound,
  Mail,
  Printer,
  ShieldCheck,
  Sparkles,
  UserPlus,
  XCircle,
} from "lucide-react";
import { Modal } from "@/shared/ui/Modal";
import { Button } from "@/shared/ui/Button";
import { Input } from "@/shared/ui/Input";
import { Select } from "@/shared/ui/Select";
import { Textarea } from "@/shared/ui/Textarea";
import { Badge } from "@/shared/ui/Badge";
import { CurrencyInput } from "@/shared/ui/CurrencyInput";
import { AuditTimeline } from "@/shared/erp/AuditTimeline";
import { RecruitmentLifecycleStepper } from "@/features/hris/components/RecruitmentLifecycleStepper";
import { formatRupiah } from "@/utils/format";
import { apiFetch } from "@/utils/api";
import { printOfferingLetter } from "@/utils/hrDocuments";
import {
  ERP_DEPARTMENT_OPTIONS,
  normalizeDepartmentToRole,
} from "@/constants/rbac";
import { PTKP_OPTIONS, WORK_CENTERS } from "@/constants/hris";
import {
  ACTIVE_RECRUITMENT_STAGES,
  REJECTION_REASON_CODES,
  TERMINAL_RECRUITMENT_STAGES,
  isFactoryManpowerRole,
  normalizeRecruitmentStatus,
  normalizeScoreToFiveScale,
} from "@/constants/recruitment";

export const CandidateWorkspaceModal: React.FC<{
  candidate: any | null;
  currentUser: any;
  canFullHr: boolean;
  canPinOverride: boolean;
  onClose: () => void;
  onRequestStageChange: (app: any, targetStage: string) => void;
  onOpenAuthorizeOffer: (app: any) => void;
  onOpenSendOutreach: (app: any) => void;
  onOpenOnboard: (app: any) => void;
  showToast: (msg: string, type?: "success" | "error" | "info") => void;
  onRefresh: () => void;
}> = ({
  candidate,
  currentUser,
  canFullHr,
  canPinOverride,
  onClose,
  onRequestStageChange,
  onOpenAuthorizeOffer,
  onOpenSendOutreach,
  onOpenOnboard,
  showToast,
  onRefresh,
}) => {
  const [activeSection, setActiveSection] = useState<
    "overview" | "evaluation" | "onboarding" | "audit"
  >("overview");
  const [tasks, setTasks] = useState<any[]>([]);
  const [loadingTasks, setLoadingTasks] = useState(false);

  // Evaluation form state
  const [evalInterviewDate, setEvalInterviewDate] = useState("");
  const [evalInterviewerName, setEvalInterviewerName] = useState("");
  const [scoreTech, setScoreTech] = useState(4);
  const [scoreComm, setScoreComm] = useState(4);
  const [scoreRel, setScoreRel] = useState(4);
  const [scoreCult, setScoreCult] = useState(4);
  const [evalOfferedBasic, setEvalOfferedBasic] = useState(5000000);
  const [evalOfferedAllowances, setEvalOfferedAllowances] = useState(500000);
  const [evalContractType, setEvalContractType] = useState("PKWT");
  const [evalContractMonths, setEvalContractMonths] = useState(12);
  const [evalPlannedJoinDate, setEvalPlannedJoinDate] = useState("");
  const [evalNotes, setEvalNotes] = useState("");
  const [isSavingEval, setIsSavingEval] = useState(false);

  useEffect(() => {
    if (!candidate) return;
    setActiveSection("overview");
    setEvalInterviewDate(
      candidate.interview_date || new Date().toISOString().split("T")[0],
    );
    setEvalInterviewerName(
      candidate.interviewer_name ||
        currentUser?.name ||
        currentUser?.username ||
        "HR Manager",
    );
    setScoreTech(normalizeScoreToFiveScale(candidate.score_technical) || 4);
    setScoreComm(normalizeScoreToFiveScale(candidate.score_communication) || 4);
    setScoreRel(normalizeScoreToFiveScale(candidate.score_reliability) || 4);
    setScoreCult(normalizeScoreToFiveScale(candidate.score_culture_fit) || 4);
    setEvalOfferedBasic(
      Number(
        candidate.offered_basic_salary ||
          candidate.job_salary_min ||
          candidate.pos_salary_band_min ||
          5000000,
      ),
    );
    setEvalOfferedAllowances(
      Number(
        candidate.offered_allowances ||
          candidate.pos_default_allowances ||
          500000,
      ),
    );
    setEvalContractType(
      candidate.contract_type ||
        candidate.job_employment_type_default ||
        candidate.pos_default_contract_type ||
        "PKWT",
    );
    setEvalContractMonths(Number(candidate.contract_duration_months || 12));
    setEvalPlannedJoinDate(
      candidate.planned_join_date ||
        new Date(Date.now() + 14 * 86400000).toISOString().split("T")[0],
    );
    setEvalNotes(candidate.notes || "");

    setLoadingTasks(true);
    apiFetch(
      `/api/hr/applications/${candidate.id}/onboarding-tasks`,
      { skipCache: true },
      currentUser?.username,
    )
      .then((res) => {
        if (res.ok && Array.isArray(res.data)) setTasks(res.data);
        else setTasks([]);
      })
      .finally(() => setLoadingTasks(false));
  }, [candidate?.id]);

  if (!candidate) return null;

  const normStatus = normalizeRecruitmentStatus(candidate.status);
  const isOnboarded = Boolean(candidate.hired_user_id) || Number(candidate.token_used) === 1;
  const computedAvg = Number(((scoreTech + scoreComm + scoreRel + scoreCult) / 4).toFixed(2));

  const handleSaveEvaluation = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingEval(true);
    try {
      const res = await apiFetch(
        `/api/hr/applications/${candidate.id}/evaluation`,
        {
          method: "PUT",
          body: JSON.stringify({
            interview_date: evalInterviewDate,
            interviewer_name: evalInterviewerName,
            score_technical: scoreTech,
            score_communication: scoreComm,
            score_reliability: scoreRel,
            score_culture_fit: scoreCult,
            offered_basic_salary: evalOfferedBasic,
            offered_allowances: evalOfferedAllowances,
            contract_type: evalContractType,
            contract_duration_months: evalContractMonths,
            planned_join_date: evalPlannedJoinDate,
            notes: evalNotes,
          }),
        },
        currentUser?.username,
      );
      if (res.ok) {
        showToast(`Saved Scorecard & Offering Terms for ${candidate.name}`, "success");
        onRefresh();
      } else {
        showToast(res.error || "Failed to save evaluation", "error");
      }
    } catch {
      showToast("Error saving evaluation", "error");
    } finally {
      setIsSavingEval(false);
    }
  };

  const handleToggleTask = async (task: any) => {
    const nextDone = task.status !== "COMPLETED";
    try {
      const res = await apiFetch(
        `/api/hr/onboarding-tasks/${task.id}`,
        {
          method: "PUT",
          body: JSON.stringify({ completed: nextDone }),
        },
        currentUser?.username,
      );
      if (res.ok) {
        setTasks((prev) =>
          prev.map((t) =>
            t.id === task.id
              ? { ...t, status: nextDone ? "COMPLETED" : "PENDING" }
              : t,
          ),
        );
        if (res.data?.autoActivatedEmployee) {
          showToast(
            "100% Onboarding Checklist completed — Candidate promoted to ACTIVE ERP!",
            "success",
          );
        } else {
          showToast("Onboarding checklist updated", "info");
        }
        onRefresh();
      } else {
        showToast(res.error || "Failed to update task", "error");
      }
    } catch {
      showToast("Error updating onboarding task", "error");
    }
  };

  return (
    <Modal
      isOpen={Boolean(candidate)}
      onClose={onClose}
      maxWidth="5xl"
      uiTheme="hris"
      title={`Candidate Dossier — ${candidate.name}`}
      description={`${candidate.job_title || "Position"} (${candidate.job_department || "-"}) · ${candidate.email} · ${candidate.phone}`}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2 w-full">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => onOpenSendOutreach(candidate)}
              leftIcon={<Mail className="w-3.5 h-3.5" />}
            >
              Invite / Notify (Email/WA)
            </Button>
            {["INTERVIEW", "OFFERED", "ACCEPTED", "HIRED", "ONBOARDING", "ACTIVE"].includes(
              normStatus,
            ) && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => printOfferingLetter(candidate)}
                leftIcon={<Printer className="w-3.5 h-3.5" />}
              >
                Offering PDF
              </Button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canPinOverride &&
              ["INTERVIEW", "OFFERED", "SHORTLISTED"].includes(normStatus) &&
              candidate.offer_letter_status !== "AUTHORIZED" && (
                <Button
                  type="button"
                  size="sm"
                  variant="amber_soft"
                  onClick={() => onOpenAuthorizeOffer(candidate)}
                  leftIcon={<ShieldCheck className="w-3.5 h-3.5" />}
                >
                  Authorize Offer Stamp
                </Button>
              )}
            {canFullHr &&
              ["ACCEPTED", "OFFERED"].includes(normStatus) &&
              !isOnboarded && (
                <Button
                  type="button"
                  size="sm"
                  variant="success"
                  onClick={() => onOpenOnboard(candidate)}
                  leftIcon={<UserPlus className="w-3.5 h-3.5" />}
                >
                  1-Click Atomic Onboard
                </Button>
              )}
            <Button type="button" variant="secondary" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4 text-left">
        {/* 9-Stage State Machine Stepper */}
        <RecruitmentLifecycleStepper application={candidate} />

        {/* Sub-Navigation Pills */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-stone-200/70">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: "overview", label: "Overview & Guard Rails" },
              { id: "evaluation", label: "Scorecard & Offer Package" },
              { id: "onboarding", label: `Onboarding Tasks (${tasks.length})` },
              { id: "audit", label: "Audit Journal" },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveSection(tab.id as any)}
                className={`min-h-[38px] px-3.5 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
                  activeSection === tab.id
                    ? "bg-[#121318] text-white"
                    : "bg-stone-100 hover:bg-stone-200 text-stone-700"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {canFullHr && (
            <div className="flex items-center gap-2">
              <select
                value={normStatus}
                onChange={(e) => onRequestStageChange(candidate, e.target.value)}
                className="h-9 px-3 rounded-xl bg-white border border-stone-200 text-xs font-extrabold text-stone-900 outline-none cursor-pointer"
                aria-label="Transition Candidate Stage"
              >
                {[...ACTIVE_RECRUITMENT_STAGES, ...TERMINAL_RECRUITMENT_STAGES].map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.label}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {activeSection === "overview" && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="p-4 rounded-2xl bg-stone-50 border border-stone-200 space-y-2">
              <h4 className="font-extrabold uppercase tracking-wider text-stone-700">
                Candidate Profile &amp; Source
              </h4>
              <p>
                <span className="text-stone-500">Source Channel: </span>
                <span className="font-extrabold text-stone-900">
                  {candidate.source_channel || "CAREERS_DIRECT"}
                  {candidate.referral_employee_username
                    ? ` (Referred by @${candidate.referral_employee_username})`
                    : ""}
                </span>
              </p>
              <p>
                <span className="text-stone-500">Experience Summary: </span>
                <span className="font-semibold text-stone-800">
                  {candidate.experience || "-"}
                </span>
              </p>
              {candidate.hired_username && (
                <p className="text-emerald-700 font-bold">
                  Provisioned ERP Account: @{candidate.hired_username} (Work Center:{" "}
                  {candidate.work_center_id || "Office / General"})
                </p>
              )}
              {candidate.notes && (
                <div className="p-3 rounded-xl bg-white border border-stone-200 text-stone-700 whitespace-pre-line font-medium">
                  {candidate.notes}
                </div>
              )}
            </div>

            <div className="p-4 rounded-2xl bg-stone-50 border border-stone-200 space-y-2">
              <h4 className="font-extrabold uppercase tracking-wider text-stone-700">
                Commercial Offer &amp; Identity Readiness
              </h4>
              <p>
                <span className="text-stone-500">Contract Scheme: </span>
                <span className="font-extrabold text-stone-900">
                  {candidate.contract_type || "PKWT"}
                </span>
              </p>
              <p>
                <span className="text-stone-500">Offered Gross: </span>
                <span className="font-mono font-extrabold text-emerald-700">
                  {formatRupiah(
                    Number(candidate.offered_basic_salary || 0) +
                      Number(candidate.offered_allowances || 0),
                  )}
                  /mo
                </span>
              </p>
              <p>
                <span className="text-stone-500">Legal Identity / Tax: </span>
                <span className="font-mono font-bold text-stone-800">
                  NIK: {candidate.nik_ktp || "-"} · PTKP: {candidate.ptkp_status || "TK/0"}
                </span>
              </p>
              <p>
                <span className="text-stone-500">Payroll Bank: </span>
                <span className="font-mono font-bold text-stone-800">
                  {candidate.bank_name || "-"} {candidate.bank_account_number || ""}
                </span>
              </p>
            </div>
          </div>
        )}

        {activeSection === "evaluation" && (
          <form onSubmit={handleSaveEvaluation} className="space-y-4 font-bold">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                type="date"
                label="Interview Date"
                value={evalInterviewDate}
                onChange={(e) => setEvalInterviewDate(e.target.value)}
                className="font-mono"
              />
              <Input
                type="text"
                label="Assessor / Panelist"
                value={evalInterviewerName}
                onChange={(e) => setEvalInterviewerName(e.target.value)}
              />
            </div>

            <div className="p-4 rounded-2xl bg-stone-50 border border-stone-200 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold text-stone-900 flex items-center gap-1.5">
                  <Award className="w-4 h-4 text-amber-600" />
                  <span>4-Pillar Competency Scorecard (1–5 Scale)</span>
                </span>
                <Badge variant="info" size="md">
                  Overall: {computedAvg.toFixed(2)} / 5.0
                </Badge>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[
                  { label: "Technical", val: scoreTech, set: setScoreTech },
                  { label: "Communication", val: scoreComm, set: setScoreComm },
                  { label: "Reliability / HSE", val: scoreRel, set: setScoreRel },
                  { label: "Culture Fit", val: scoreCult, set: setScoreCult },
                ].map((axis) => (
                  <Select
                    key={axis.label}
                    label={axis.label}
                    value={String(axis.val)}
                    onChange={(e) => axis.set(Number(e.target.value))}
                  >
                    {[1, 2, 3, 4, 5].map((n) => (
                      <option key={n} value={n}>
                        {n} ★
                      </option>
                    ))}
                  </Select>
                ))}
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-amber-50/60 border border-amber-200 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold text-amber-950 flex items-center gap-1.5">
                  <Briefcase className="w-4 h-4 text-amber-700" />
                  <span>Offering Package &amp; Contract Terms</span>
                </span>
                <span className="text-xs font-mono font-extrabold text-amber-900">
                  Gross: {formatRupiah(evalOfferedBasic + evalOfferedAllowances)}/mo
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Select
                  label="Contract Scheme"
                  disabled={!canFullHr}
                  value={evalContractType}
                  onChange={(e) => setEvalContractType(e.target.value)}
                >
                  <option value="PKWT">PKWT (Fixed-Term)</option>
                  <option value="PROBATION">Probation</option>
                  <option value="PKWTT">PKWTT (Permanent)</option>
                  <option value="HARIAN_LEPAS">Daily Worker</option>
                </Select>
                <Input
                  type="number"
                  label="Duration (Months)"
                  min={1}
                  max={60}
                  disabled={!canFullHr || evalContractType === "PKWTT"}
                  value={evalContractMonths}
                  onChange={(e) => setEvalContractMonths(Math.max(1, Number(e.target.value)))}
                  className="font-mono"
                />
                <Input
                  type="date"
                  label="Planned Join Date"
                  disabled={!canFullHr}
                  value={evalPlannedJoinDate}
                  onChange={(e) => setEvalPlannedJoinDate(e.target.value)}
                  className="font-mono"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-bold uppercase tracking-wider text-stone-600 block mb-1.5">
                    Offered Basic Salary
                  </label>
                  <CurrencyInput
                    disabled={!canFullHr}
                    value={evalOfferedBasic}
                    onChange={setEvalOfferedBasic}
                    prefix="Rp "
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold uppercase tracking-wider text-stone-600 block mb-1.5">
                    Fixed Monthly Allowances
                  </label>
                  <CurrencyInput
                    disabled={!canFullHr}
                    value={evalOfferedAllowances}
                    onChange={setEvalOfferedAllowances}
                    prefix="Rp "
                  />
                </div>
              </div>
            </div>

            <Textarea
              label="Assessment Notes"
              rows={2}
              value={evalNotes}
              onChange={(e) => setEvalNotes(e.target.value)}
            />

            <div className="flex justify-end">
              <Button type="submit" variant="primary" isLoading={isSavingEval}>
                Save Scorecard &amp; Offer Terms
              </Button>
            </div>
          </form>
        )}

        {activeSection === "onboarding" && (
          <div className="space-y-3">
            {loadingTasks ? (
              <p className="text-xs text-stone-500">Loading onboarding checklist...</p>
            ) : tasks.length === 0 ? (
              <div className="p-6 rounded-2xl bg-stone-50 border border-stone-200 text-center text-xs font-semibold text-stone-600">
                Onboarding tasks are generated automatically when you run 1-Click Atomic Onboard.
              </div>
            ) : (
              <div className="space-y-2">
                {tasks.map((task) => {
                  const done = task.status === "COMPLETED";
                  return (
                    <label
                      key={task.id}
                      className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                        done
                          ? "bg-emerald-50/70 border-emerald-200 text-emerald-950"
                          : "bg-white border-stone-200 text-stone-900 hover:bg-stone-50"
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <input
                          type="checkbox"
                          checked={done}
                          disabled={!canFullHr}
                          onChange={() => handleToggleTask(task)}
                          className="w-4 h-4 accent-emerald-600"
                        />
                        <div>
                          <div className="text-xs font-extrabold">{task.task_title}</div>
                          <div className="text-[10px] font-mono text-stone-500">
                            Owner: {task.owner_role} · Due: {task.due_date || "-"}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${
                          done ? "bg-emerald-100 text-emerald-800" : "bg-amber-50 text-amber-800"
                        }`}
                      >
                        {task.status}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {activeSection === "audit" && (
          <AuditTimeline
            resourceType="APPLICATION"
            resourceId={candidate.id}
            initialLimit={8}
          />
        )}
      </div>
    </Modal>
  );
};

export const StageOverrideModal: React.FC<{
  pending: { app: any; targetStage: string; prompt: string } | null;
  onClose: () => void;
  onConfirm: (pin: string, reason: string) => Promise<void>;
  isSubmitting: boolean;
}> = ({ pending, onClose, onConfirm, isSubmitting }) => {
  const [pin, setPin] = useState("");
  const [reason, setReason] = useState("");

  useEffect(() => {
    if (pending) {
      setPin("");
      setReason("");
    }
  }, [pending]);

  if (!pending) return null;

  return (
    <Modal
      isOpen={Boolean(pending)}
      onClose={onClose}
      maxWidth="md"
      uiTheme="hris"
      title="HR Manager PIN Override Required"
      description={pending.prompt}
      footer={
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="stage-override-form"
            variant="primary"
            isLoading={isSubmitting}
            disabled={!/^\d{6}$/.test(pin) || !reason.trim()}
          >
            Authorize Stage Jump
          </Button>
        </div>
      }
    >
      <form
        id="stage-override-form"
        onSubmit={(e) => {
          e.preventDefault();
          onConfirm(pin, reason);
        }}
        className="space-y-4 text-left"
      >
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs font-bold text-amber-900">
          Moving {pending.app.name} directly from{" "}
          <span className="font-mono">{pending.app.status}</span> →{" "}
          <span className="font-mono">{pending.targetStage}</span>
        </div>
        <Input
          label="Mandatory Justification"
          required
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. Fast-track urgent plant weld operator replacement approved by HR Manager"
        />
        <div>
          <label className="text-[10px] font-bold uppercase tracking-wider text-stone-600 block mb-1.5">
            HR Manager / FC 6-Digit Daily Auth PIN
          </label>
          <div className="relative">
            <KeyRound className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              required
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="6-digit PIN"
              className="w-full h-11 pl-10 pr-4 rounded-xl bg-white border border-stone-200 text-center font-mono font-bold tracking-[0.4em] text-sm text-stone-900 outline-none"
            />
          </div>
        </div>
      </form>
    </Modal>
  );
};

export const RejectionReasonModal: React.FC<{
  pending: { app: any; targetStage: string } | null;
  onClose: () => void;
  onConfirm: (data: {
    reason: string;
    saveToPool: boolean;
    skillTags: string[];
  }) => Promise<void>;
  isSubmitting: boolean;
}> = ({ pending, onClose, onConfirm, isSubmitting }) => {
  const [reasonCode, setReasonCode] = useState<string>(REJECTION_REASON_CODES[0]);
  const [customNote, setCustomNote] = useState("");
  const [saveToPool, setSaveToPool] = useState(true);
  const [tagsText, setTagsText] = useState("Manufaktur, Paving Press");

  useEffect(() => {
    if (pending) {
      setReasonCode(REJECTION_REASON_CODES[0]);
      setCustomNote("");
      setSaveToPool(pending.targetStage !== "BLACKLISTED");
      setTagsText("");
    }
  }, [pending]);

  if (!pending) return null;

  return (
    <Modal
      isOpen={Boolean(pending)}
      onClose={onClose}
      maxWidth="lg"
      uiTheme="hris"
      title={`Archive Candidate (${pending.targetStage}) — ${pending.app.name}`}
      description="Closing an application requires an explicit reason code for compliance, analytics, and optional Silver-Medalist Talent Pool tagging."
      footer={
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="rejection-reason-form"
            variant="danger"
            isLoading={isSubmitting}
          >
            Confirm {pending.targetStage}
          </Button>
        </div>
      }
    >
      <form
        id="rejection-reason-form"
        onSubmit={(e) => {
          e.preventDefault();
          const finalReason = customNote.trim()
            ? `${reasonCode}: ${customNote.trim()}`
            : reasonCode;
          const skillTags = tagsText
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean);
          onConfirm({ reason: finalReason, saveToPool, skillTags });
        }}
        className="space-y-4 text-left"
      >
        <Select
          label="Rejection / Termination Reason Code"
          value={reasonCode}
          onChange={(e) => setReasonCode(e.target.value)}
        >
          {REJECTION_REASON_CODES.map((code) => (
            <option key={code} value={code}>
              {code.replace(/_/g, " ")}
            </option>
          ))}
        </Select>

        <Textarea
          label="Additional Feedback Note"
          rows={2}
          required
          value={customNote}
          onChange={(e) => setCustomNote(e.target.value)}
          placeholder="Record concise evaluation reason for compliance & future re-engagement..."
        />

        {pending.targetStage !== "BLACKLISTED" && (
          <div className="p-4 rounded-2xl bg-sky-50/70 border border-sky-200 space-y-3">
            <label className="flex items-center gap-2.5 text-xs font-extrabold text-sky-950 cursor-pointer">
              <input
                type="checkbox"
                checked={saveToPool}
                onChange={(e) => setSaveToPool(e.target.checked)}
                className="w-4 h-4 accent-sky-700"
              />
              <Sparkles className="w-4 h-4 text-sky-700" />
              <span>Save Candidate to Silver-Medalist Talent Pool</span>
            </label>
            {saveToPool && (
              <Input
                label="Skill Tags (Comma-separated)"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="e.g. Hydraulic Press, QC Lab, Forklift SIM B1"
              />
            )}
          </div>
        )}
      </form>
    </Modal>
  );
};

export const AtomicOnboardModal: React.FC<{
  candidate: any | null;
  currentUser: any;
  onClose: () => void;
  showToast: (msg: string, type?: "success" | "error" | "info") => void;
  onRefresh: () => void;
}> = ({ candidate, currentUser, onClose, showToast, onRefresh }) => {
  const [username, setUsername] = useState("");
  const [role, setRole] = useState("OPERATOR");
  const [level, setLevel] = useState("STAFF");
  const [basicSalary, setBasicSalary] = useState(5000000);
  const [allowances, setAllowances] = useState(500000);
  const [contractType, setContractType] = useState("PKWT");
  const [contractMonths, setContractMonths] = useState(12);
  const [joinDate, setJoinDate] = useState("");
  const [workCenterId, setWorkCenterId] = useState("WC-FAB");
  const [nikKtp, setNikKtp] = useState("");
  const [npwp, setNpwp] = useState("");
  const [ptkp, setPtkp] = useState("TK/0");
  const [bankName, setBankName] = useState("");
  const [bankAccount, setBankAccount] = useState("");
  const [isOnboarding, setIsOnboarding] = useState(false);

  useEffect(() => {
    if (!candidate) return;
    const suggested = (
      candidate.email?.split("@")[0] ||
      candidate.name?.toLowerCase().replace(/[^a-z0-9]/g, "") ||
      "staff"
    )
      .trim()
      .toLowerCase();
    const mappedRole =
      candidate.pos_erp_role_id ||
      (candidate.job_department
        ? normalizeDepartmentToRole(candidate.job_department)
        : "PRODUCTION");

    setUsername(suggested);
    setRole(mappedRole);
    setLevel(candidate.pos_default_level || "STAFF");
    setBasicSalary(
      Number(
        candidate.offered_basic_salary ||
          candidate.job_salary_min ||
          candidate.pos_salary_band_min ||
          5000000,
      ),
    );
    setAllowances(
      Number(
        candidate.offered_allowances || candidate.pos_default_allowances || 500000,
      ),
    );
    setContractType(
      candidate.contract_type ||
        candidate.job_employment_type_default ||
        candidate.pos_default_contract_type ||
        "PKWT",
    );
    setContractMonths(Number(candidate.contract_duration_months || 12));
    setJoinDate(candidate.planned_join_date || new Date().toISOString().split("T")[0]);
    setWorkCenterId(
      candidate.work_center_id ||
        (isFactoryManpowerRole(mappedRole) ? "WC-FAB" : ""),
    );
    setNikKtp(candidate.nik_ktp || "");
    setNpwp(candidate.npwp || "");
    setPtkp(candidate.ptkp_status || "TK/0");
    setBankName(candidate.bank_name || "");
    setBankAccount(candidate.bank_account_number || "");
  }, [candidate?.id]);

  if (!candidate) return null;

  const isManpowerSynced = isFactoryManpowerRole(role);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsOnboarding(true);
    try {
      const res = await apiFetch(
        `/api/hr/applications/${candidate.id}/onboard`,
        {
          method: "POST",
          body: JSON.stringify({
            username: username.trim().toLowerCase(),
            role,
            level,
            basic_salary: basicSalary,
            allowances,
            hourly_rate: Math.round(basicSalary / 173),
            contract_type: contractType,
            contract_duration_months: contractMonths,
            join_date: joinDate,
            work_center_id: isManpowerSynced ? workCenterId || "WC-FAB" : null,
            nik_ktp: nikKtp,
            npwp,
            ptkp_status: ptkp,
            bank_name: bankName,
            bank_account_number: bankAccount,
          }),
        },
        currentUser?.username,
      );
      if (res.ok) {
        const nip = res.data?.employee_no || "EMP";
        showToast(
          `Onboarded ${candidate.name} (${nip}) → Directory, Salary, ${isManpowerSynced ? "Shop Floor ManPower + " : ""}KPI Baseline & Onboarding Checklist!`,
          "success",
        );
        onClose();
        onRefresh();
      } else {
        showToast(res.error || "Failed to onboard candidate", "error");
      }
    } catch {
      showToast("Error during atomic onboarding", "error");
    } finally {
      setIsOnboarding(false);
    }
  };

  return (
    <Modal
      isOpen={Boolean(candidate)}
      onClose={onClose}
      maxWidth="4xl"
      uiTheme="hris"
      title={`1-Click Atomic Onboard & Placement — ${candidate.name}`}
      description="Atomically creates ERP user, Master Salary, Onboarding Checklist, KPI Baseline (/5 scale), Shop Floor ManPower + Work Center placement, and updates Vacancy Quota."
      footer={
        <div className="flex flex-wrap justify-end gap-2.5">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="atomic-onboard-form"
            variant="primary"
            isLoading={isOnboarding}
          >
            Confirm &amp; Atomic Onboard
          </Button>
        </div>
      }
    >
      <form
        id="atomic-onboard-form"
        onSubmit={handleSubmit}
        className="space-y-4 text-left font-bold"
      >
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Input
            type="text"
            label="Assigned ERP Username"
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            className="font-mono"
          />
          <Select
            label="Mapped ERP Role"
            value={role}
            onChange={(e) => setRole(e.target.value)}
          >
            {ERP_DEPARTMENT_OPTIONS.map((d) => (
              <option key={d.value} value={d.value}>
                {isFactoryManpowerRole(d.value)
                  ? `${d.value} (Syncs Shop Floor ManPower)`
                  : `${d.value} — ${d.label}`}
              </option>
            ))}
          </Select>
          <Select
            label="Access Level"
            value={level}
            onChange={(e) => setLevel(e.target.value)}
          >
            <option value="STAFF">STAFF</option>
            <option value="SUPERVISOR">SUPERVISOR</option>
            <option value="MANAGER">MANAGER</option>
          </Select>
        </div>

        <div className="p-4 rounded-2xl bg-emerald-50/60 border border-emerald-200/80 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold text-emerald-950 flex items-center gap-1.5">
              <CreditCard className="w-4 h-4 text-emerald-700" />
              Master Compensation &amp; Contract Sync
            </span>
            <span className="text-[11px] font-mono font-extrabold text-emerald-800">
              COGS Rate: {formatRupiah(Math.round(basicSalary / 173))}/hr
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[10px] font-bold uppercase tracking-wider text-stone-600 block mb-1.5">
                Basic Monthly Salary
              </label>
              <CurrencyInput value={basicSalary} onChange={setBasicSalary} prefix="Rp " />
            </div>
            <div>
              <label className="text-[10px] font-bold uppercase tracking-wider text-stone-600 block mb-1.5">
                Fixed Monthly Allowances
              </label>
              <CurrencyInput value={allowances} onChange={setAllowances} prefix="Rp " />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Select
              label="Contract Scheme"
              value={contractType}
              onChange={(e) => setContractType(e.target.value)}
            >
              <option value="PKWT">PKWT (Fixed-Term)</option>
              <option value="PROBATION">Probation</option>
              <option value="PKWTT">PKWTT (Permanent)</option>
              <option value="HARIAN_LEPAS">Daily Worker</option>
            </Select>
            <Input
              type="number"
              label="Duration (Months)"
              min={1}
              max={60}
              disabled={contractType === "PKWTT"}
              value={contractMonths}
              onChange={(e) => setContractMonths(Math.max(1, Number(e.target.value)))}
              className="font-mono"
            />
            <Input
              type="date"
              label="Effective Join Date"
              required
              value={joinDate}
              onChange={(e) => setJoinDate(e.target.value)}
              className="font-mono"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Input
            type="text"
            label="National ID (16 Digits)"
            value={nikKtp}
            onChange={(e) => setNikKtp(e.target.value)}
            placeholder="3510xxxxxxxxxxxx"
            className="font-mono"
          />
          <Input
            type="text"
            label="Tax ID (NPWP)"
            value={npwp}
            onChange={(e) => setNpwp(e.target.value)}
            className="font-mono"
          />
          <Select label="PTKP Tax Status" value={ptkp} onChange={(e) => setPtkp(e.target.value)}>
            {PTKP_OPTIONS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </Select>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Input
            type="text"
            label="Payroll Bank Name"
            value={bankName}
            onChange={(e) => setBankName(e.target.value)}
            placeholder="BCA / Mandiri / BRI"
          />
          <Input
            type="text"
            label="Bank Account Number"
            value={bankAccount}
            onChange={(e) => setBankAccount(e.target.value)}
            className="font-mono"
          />
          <Select
            label={
              <span>
                <Factory className="w-3 h-3 inline mr-1" />
                Work Center Placement (Onboarding)
              </span>
            }
            disabled={!isManpowerSynced}
            value={isManpowerSynced ? workCenterId || "WC-FAB" : ""}
            onChange={(e) => setWorkCenterId(e.target.value)}
          >
            {!isManpowerSynced ? (
              <option value="">Non-Factory / Office Role</option>
            ) : (
              WORK_CENTERS.map((wc) => (
                <option key={wc.id} value={wc.id}>
                  {wc.label}
                </option>
              ))
            )}
          </Select>
        </div>
      </form>
    </Modal>
  );
};
