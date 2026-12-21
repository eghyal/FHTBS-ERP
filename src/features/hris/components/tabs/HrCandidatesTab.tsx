import React, { useState, useMemo, useDeferredValue } from "react";
import {
  Printer,
  UserPlus,
  Mail,
  Phone,
  CheckCircle2,
  Search,
  ArrowRight,
  Columns,
  LayoutGrid,
  Award,
  ClipboardCheck,
  Clock,
  AlertTriangle,
  ShieldCheck,
  Sparkles,
  BarChart3,
  Users,
  XCircle,
  Send,
} from "lucide-react";
import { apiFetch } from "@/utils/api";
import { formatRupiah } from "@/utils/format";
import { printOfferingLetter } from "@/utils/hrDocuments";
import { AuthorizeDocModal } from "@/shared/erp/AuthorizeDocModal";
import { SendEmailModal } from "@/shared/erp/SendEmailModal";
import {
  downloadHrCandidateNoticePdf,
  generateHrCandidatePdfAttachment,
  getHrNoticePdfFilename,
  isOfferStageCandidate,
} from "@/services/hrPdfService";
import { RecruitmentTalentPoolPanel } from "./RecruitmentTalentPoolPanel";
import { RecruitmentAnalyticsPanel } from "./RecruitmentAnalyticsPanel";
import {
  AtomicOnboardModal,
  CandidateWorkspaceModal,
  RejectionReasonModal,
  StageOverrideModal,
} from "./RecruitmentCandidateModals";
import {
  ACTIVE_RECRUITMENT_STAGES,
  evaluateStageTransition,
  getNextSequentialStage,
  isTerminalRecruitmentStatus,
  normalizeRecruitmentStatus,
  normalizeScoreToFiveScale,
} from "@/constants/recruitment";

interface HrCandidatesTabProps {
  applications: any[];
  jobs?: any[];
  currentUser: any;
  showToast: (msg: string, type?: "success" | "error" | "info") => void;
  onRefresh: () => void;
}

const KANBAN_LANES = [
  ...ACTIVE_RECRUITMENT_STAGES,
  {
    id: "TERMINAL",
    canonicalOrder: 99,
    label: "Archived / Declined",
    shortLabel: "Archived",
    slaHours: 0,
    accent: "bg-rose-50 text-rose-700 border-rose-200",
    dot: "bg-rose-500",
  },
];

export const HrCandidatesTab: React.FC<HrCandidatesTabProps> = React.memo(
  ({ applications, jobs = [], currentUser, showToast, onRefresh }) => {
    const [activeSubView, setActiveSubView] = useState<
      "pipeline" | "talent_pool" | "analytics"
    >("pipeline");
    const [stageFilter, setStageFilter] = useState("ALL");
    const [searchQuery, setSearchQuery] = useState("");
    const [viewMode, setViewMode] = useState<"kanban" | "cards">("kanban");
    const [updatingId, setUpdatingId] = useState<string | null>(null);

    const [workspaceCandidateId, setWorkspaceCandidateId] = useState<string | null>(null);
    const [onboardCandidate, setOnboardCandidate] = useState<any | null>(null);
    const [authorizeOfferCandidate, setAuthorizeOfferCandidate] = useState<any | null>(null);
    const [isAuthorizingOffer, setIsAuthorizingOffer] = useState(false);
    const [sendOutreachCandidate, setSendOutreachCandidate] = useState<any | null>(null);

    const [pendingOverride, setPendingOverride] = useState<{
      app: any;
      targetStage: string;
      prompt: string;
    } | null>(null);
    const [pendingRejection, setPendingRejection] = useState<{
      app: any;
      targetStage: string;
    } | null>(null);
    const [isSubmittingTransition, setIsSubmittingTransition] = useState(false);

    // Recruitment RBAC Permissions
    const userRole = String(currentUser?.role || "").toUpperCase();
    const userLevel = String(currentUser?.level || "").toUpperCase();

    const canFullHr = useMemo(
      () =>
        ["HR", "FC", "BOD", "ADMIN", "DIRECTOR", "SUPERADMIN", "GOD_MODE"].includes(
          userRole,
        ),
      [userRole],
    );

    const canPinOverride = useMemo(
      () =>
        ["FC", "BOD", "ADMIN", "DIRECTOR", "SUPERADMIN", "GOD_MODE"].includes(userRole) ||
        (userRole === "HR" && ["MANAGER", "HEAD", "DIRECTOR"].includes(userLevel)),
      [userRole, userLevel],
    );

    const deferredSearchQuery = useDeferredValue(searchQuery);

    const workspaceCandidate = useMemo(() => {
      if (!workspaceCandidateId) return null;
      return (
        (applications || []).find(
          (a) => String(a.id) === String(workspaceCandidateId),
        ) || null
      );
    }, [applications, workspaceCandidateId]);

    const filteredApps = useMemo(() => {
      return (applications || []).filter((a) => {
        const norm = normalizeRecruitmentStatus(a.status);
        if (stageFilter === "TERMINAL") {
          if (!isTerminalRecruitmentStatus(norm)) return false;
        } else if (stageFilter !== "ALL" && norm !== stageFilter) {
          return false;
        }
        if (deferredSearchQuery.trim()) {
          const q = deferredSearchQuery.toLowerCase().trim();
          const mName = String(a.name || "").toLowerCase().includes(q);
          const mJob = String(a.job_title || "").toLowerCase().includes(q);
          const mEmail = String(a.email || "").toLowerCase().includes(q);
          const mRef = String(a.referral_code || "").toLowerCase().includes(q);
          if (!mName && !mJob && !mEmail && !mRef) return false;
        }
        return true;
      });
    }, [applications, stageFilter, deferredSearchQuery]);

    const executeStageTransition = async (
      app: any,
      targetStage: string,
      extra?: {
        pin?: string;
        transition_reason?: string;
        save_to_talent_pool?: boolean;
        skill_tags?: string[];
      },
    ) => {
      setUpdatingId(app.id);
      setIsSubmittingTransition(true);
      try {
        const res = await apiFetch(
          `/api/hr/applications/${app.id}/status`,
          {
            method: "PUT",
            body: JSON.stringify({
              status: targetStage,
              ...(extra || {}),
            }),
          },
          currentUser?.username,
        );
        if (res.ok) {
          showToast(`${app.name} transitioned to ${targetStage}`, "success");
          setPendingOverride(null);
          setPendingRejection(null);
          onRefresh();
        } else {
          showToast(res.error || "Failed to update candidate stage", "error");
        }
      } catch {
        showToast("Error updating candidate stage", "error");
      } finally {
        setUpdatingId(null);
        setIsSubmittingTransition(false);
      }
    };

    const handleRequestStageChange = (app: any, targetStage: string) => {
      const check = evaluateStageTransition(app.status, targetStage);
      if (check.normalizedFrom === check.normalizedTo) return;

      if (isTerminalRecruitmentStatus(check.normalizedTo)) {
        setPendingRejection({ app, targetStage: check.normalizedTo });
        return;
      }

      if (check.requiresPinOverride) {
        if (!canPinOverride) {
          showToast(
            "Stage skipping requires HR Manager / FC PIN authority.",
            "error",
          );
          return;
        }
        setPendingOverride({
          app,
          targetStage: check.normalizedTo,
          prompt: check.reasonPrompt,
        });
        return;
      }

      executeStageTransition(app, check.normalizedTo);
    };

    const handleAuthorizeOffer = async (pin: string) => {
      if (!authorizeOfferCandidate) return;
      setIsAuthorizingOffer(true);
      try {
        const res = await apiFetch(
          `/api/hr/applications/${authorizeOfferCandidate.id}/authorize-offer`,
          {
            method: "POST",
            body: JSON.stringify({ pin }),
          },
          currentUser?.username,
        );
        if (res.ok) {
          showToast(
            `Offering Letter officially stamped (${res.data?.offer_stamp_hash})`,
            "success",
          );
          setAuthorizeOfferCandidate(null);
          onRefresh();
        } else {
          showToast(res.error || "Failed to authorize Offering Letter", "error");
        }
      } catch {
        showToast("Error authorizing Offering Letter", "error");
      } finally {
        setIsAuthorizingOffer(false);
      }
    };

    const getSlaIndicator = (app: any) => {
      const norm = normalizeRecruitmentStatus(app.status);
      if (isTerminalRecruitmentStatus(norm) || !app.sla_due_at) return null;
      const dueMs = new Date(app.sla_due_at).getTime();
      if (Number.isNaN(dueMs)) return null;
      const hoursLeft = Math.round((dueMs - Date.now()) / 3600000);
      if (hoursLeft < 0) {
        return { breached: true, label: `SLA -${Math.abs(hoursLeft)}h` };
      }
      if (hoursLeft <= 12) {
        return { breached: false, warning: true, label: `SLA ${hoursLeft}h` };
      }
      return null;
    };

    return (
      <div className="space-y-5 animate-in fade-in duration-200">
        {/* TOP MODULE SWITCHER: PIPELINE | TALENT POOL | ANALYTICS */}
        <div className="hris-glass-panel p-3.5 sm:p-4 rounded-[24px] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveSubView("pipeline")}
              className={`min-h-[44px] px-4 rounded-2xl text-xs font-extrabold inline-flex items-center gap-2 transition-all cursor-pointer ${
                activeSubView === "pipeline"
                  ? "bg-[#121318] text-white shadow-xs"
                  : "bg-white/80 text-[#646876] hover:bg-white border border-white"
              }`}
            >
              <Users className="w-4 h-4" />
              <span>Candidate Pipeline ({applications.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSubView("talent_pool")}
              className={`min-h-[44px] px-4 rounded-2xl text-xs font-extrabold inline-flex items-center gap-2 transition-all cursor-pointer ${
                activeSubView === "talent_pool"
                  ? "bg-[#121318] text-white shadow-xs"
                  : "bg-white/80 text-[#646876] hover:bg-white border border-white"
              }`}
            >
              <Sparkles className="w-4 h-4" />
              <span>Talent Pool</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSubView("analytics")}
              className={`min-h-[44px] px-4 rounded-2xl text-xs font-extrabold inline-flex items-center gap-2 transition-all cursor-pointer ${
                activeSubView === "analytics"
                  ? "bg-[#121318] text-white shadow-xs"
                  : "bg-white/80 text-[#646876] hover:bg-white border border-white"
              }`}
            >
              <BarChart3 className="w-4 h-4" />
              <span>Recruitment Analytics</span>
            </button>
          </div>

          {!canFullHr && (
            <span className="px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] font-bold text-amber-800">
              Interviewer / Department Scope (Evaluation &amp; Review Only)
            </span>
          )}
        </div>

        {activeSubView === "talent_pool" ? (
          <RecruitmentTalentPoolPanel
            jobs={jobs}
            currentUser={currentUser}
            canInvite={canFullHr}
            showToast={showToast}
            onInvited={() => {
              onRefresh();
              setActiveSubView("pipeline");
            }}
          />
        ) : activeSubView === "analytics" ? (
          <RecruitmentAnalyticsPanel currentUser={currentUser} showToast={showToast} />
        ) : (
          <>
            {/* PIPELINE COMMAND BAR */}
            <div className="hris-glass-panel p-4 rounded-[28px] flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setStageFilter("ALL")}
                  className={`min-h-[40px] px-3.5 rounded-2xl text-xs font-extrabold transition-all cursor-pointer ${
                    stageFilter === "ALL"
                      ? "bg-[#121318] text-white shadow-xs"
                      : "bg-white/80 text-[#646876] hover:bg-white border border-white"
                  }`}
                >
                  All ({applications.length})
                </button>
                {KANBAN_LANES.map((stg) => {
                  const count = (applications || []).filter((a) => {
                    const norm = normalizeRecruitmentStatus(a.status);
                    return stg.id === "TERMINAL"
                      ? isTerminalRecruitmentStatus(norm)
                      : norm === stg.id;
                  }).length;
                  return (
                    <button
                      key={stg.id}
                      type="button"
                      onClick={() => setStageFilter(stg.id)}
                      className={`min-h-[40px] px-3 rounded-2xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                        stageFilter === stg.id
                          ? "bg-[#121318] text-white shadow-xs"
                          : "bg-white/80 text-[#32353E] hover:bg-white border border-white"
                      }`}
                    >
                      <span className={`w-2 h-2 rounded-full ${stg.dot}`} />
                      <span>{stg.shortLabel}</span>
                      <span className="opacity-70 tabular-nums">({count})</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2.5 shrink-0">
                <div className="relative flex-1 lg:w-64">
                  <Search className="w-4 h-4 text-[#8E929F] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search applicant, job, or referral..."
                    className="w-full h-10 pl-10 pr-4 bg-white/85 border border-white rounded-2xl text-xs font-bold text-[#121318] outline-none"
                  />
                </div>

                <div className="flex items-center p-1 rounded-2xl bg-stone-200/60 border border-white">
                  <button
                    type="button"
                    onClick={() => setViewMode("kanban")}
                    className={`min-h-[36px] px-3 py-1 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                      viewMode === "kanban"
                        ? "bg-white text-[#121318] shadow-2xs"
                        : "text-[#646876]"
                    }`}
                  >
                    <Columns className="w-3.5 h-3.5" />
                    <span>Kanban</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode("cards")}
                    className={`min-h-[36px] px-3 py-1 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                      viewMode === "cards"
                        ? "bg-white text-[#121318] shadow-2xs"
                        : "text-[#646876]"
                    }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                    <span>Grid</span>
                  </button>
                </div>
              </div>
            </div>

            {/* KANBAN OR GRID VIEW */}
            {viewMode === "kanban" ? (
              <div className="flex gap-3.5 overflow-x-auto pb-3 items-start custom-scrollbar">
                {KANBAN_LANES.filter(
                  (s) => stageFilter === "ALL" || stageFilter === s.id,
                ).map((stage) => {
                  const laneApps = filteredApps.filter((a) => {
                    const norm = normalizeRecruitmentStatus(a.status);
                    return stage.id === "TERMINAL"
                      ? isTerminalRecruitmentStatus(norm)
                      : norm === stage.id;
                  });
                  return (
                    <div
                      key={stage.id}
                      className="hris-glass-panel p-3.5 rounded-[26px] space-y-3 min-h-[420px] min-w-[270px] w-[280px] shrink-0 flex flex-col"
                    >
                      <div className="flex items-center justify-between px-1 pb-2 border-b border-stone-200/60">
                        <div className="flex items-center gap-1.5">
                          <span className={`w-2.5 h-2.5 rounded-full ${stage.dot}`} />
                          <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-[#121318]">
                            {stage.label}
                          </h4>
                        </div>
                        <span className="px-2 py-0.5 rounded-full bg-white text-[#121318] font-extrabold text-[10px] border border-stone-200/70 tabular-nums">
                          {laneApps.length}
                        </span>
                      </div>

                      <div className="space-y-3 flex-1">
                        {laneApps.length === 0 ? (
                          <div className="h-44 rounded-2xl border border-dashed border-stone-300/70 flex items-center justify-center text-[11px] font-medium text-[#8E929F]">
                            Empty stage
                          </div>
                        ) : (
                          laneApps.map((app) => {
                            const norm = normalizeRecruitmentStatus(app.status);
                            const isOnboarded =
                              Boolean(app.hired_user_id) || Number(app.token_used) === 1;
                            const nextStage = getNextSequentialStage(norm);
                            const overallScore = normalizeScoreToFiveScale(
                              app.interview_overall_score,
                            );
                            const offeredBasic = Number(app.offered_basic_salary || 0);
                            const sla = getSlaIndicator(app);

                            return (
                              <div
                                key={app.id}
                                className="p-3.5 rounded-2xl bg-white/95 border border-white shadow-xs space-y-2.5 flex flex-col justify-between"
                              >
                                <div>
                                  <div className="flex items-start justify-between gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => setWorkspaceCandidateId(app.id)}
                                      className="text-left min-w-0 cursor-pointer group"
                                    >
                                      <h5 className="text-xs font-extrabold text-[#121318] group-hover:text-[#F25730] truncate">
                                        {app.name}
                                      </h5>
                                      <p className="text-[11px] font-bold text-emerald-700 truncate">
                                        {app.job_title}
                                      </p>
                                    </button>

                                    {sla && (
                                      <span
                                        className={`px-1.5 py-0.5 rounded-md text-[9px] font-extrabold inline-flex items-center gap-0.5 shrink-0 border ${
                                          sla.breached
                                            ? "bg-rose-50 text-rose-700 border-rose-200"
                                            : "bg-amber-50 text-amber-800 border-amber-200"
                                        }`}
                                      >
                                        {sla.breached ? (
                                          <AlertTriangle className="w-2.5 h-2.5" />
                                        ) : (
                                          <Clock className="w-2.5 h-2.5" />
                                        )}
                                        {sla.label}
                                      </span>
                                    )}
                                  </div>

                                  <div className="mt-2 flex flex-wrap items-center gap-1">
                                    {overallScore > 0 && (
                                      <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 border border-amber-200/70 text-[10px] font-extrabold inline-flex items-center gap-1 tabular-nums">
                                        <Award className="w-2.5 h-2.5" />
                                        {overallScore.toFixed(1)}/5.0
                                      </span>
                                    )}
                                    {app.offer_stamp_hash && (
                                      <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-mono font-extrabold inline-flex items-center gap-0.5">
                                        <ShieldCheck className="w-2.5 h-2.5" />
                                        Stamped
                                      </span>
                                    )}
                                    {app.referral_employee_username && (
                                      <span className="px-2 py-0.5 rounded-md bg-sky-50 text-sky-800 border border-sky-200 text-[10px] font-bold">
                                        Ref @{app.referral_employee_username}
                                      </span>
                                    )}
                                    {offeredBasic > 0 && (
                                      <span className="px-2 py-0.5 rounded-md bg-stone-100 text-stone-700 text-[10px] font-bold tabular-nums">
                                        {formatRupiah(offeredBasic)}
                                      </span>
                                    )}
                                  </div>

                                  <div className="mt-2 space-y-1 text-[11px] text-[#646876] font-medium">
                                    <div className="flex items-center gap-1.5 truncate">
                                      <Mail className="w-3 h-3 text-[#8E929F] shrink-0" />
                                      <span className="truncate">{app.email}</span>
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                      <Phone className="w-3 h-3 text-[#8E929F] shrink-0" />
                                      <span>{app.phone}</span>
                                    </div>
                                  </div>
                                </div>

                                <div className="pt-2 border-t border-stone-100 space-y-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setWorkspaceCandidateId(app.id)}
                                    className="w-full min-h-[36px] py-1.5 px-2.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-800 border border-stone-200 text-[11px] font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                                  >
                                    <ClipboardCheck className="w-3 h-3" />
                                    <span>Inspect &amp; Evaluate</span>
                                  </button>

                                  {canFullHr &&
                                    nextStage &&
                                    !isTerminalRecruitmentStatus(norm) &&
                                    norm !== "HIRED" &&
                                    norm !== "ONBOARDING" && (
                                      <button
                                        type="button"
                                        disabled={updatingId === app.id}
                                        onClick={() =>
                                          handleRequestStageChange(app, nextStage)
                                        }
                                        className="w-full min-h-[36px] py-1.5 px-2.5 rounded-xl bg-stone-100 hover:bg-[#121318] text-[#121318] hover:text-white text-[11px] font-bold flex items-center justify-between transition-colors cursor-pointer"
                                      >
                                        <span>Next: {nextStage}</span>
                                        <ArrowRight className="w-3 h-3" />
                                      </button>
                                    )}

                                  {canFullHr && !isTerminalRecruitmentStatus(norm) && !isOnboarded && (
                                    <div className="flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => setSendOutreachCandidate(app)}
                                        className="flex-1 min-h-[36px] py-1 px-2 rounded-xl bg-white hover:bg-stone-50 border border-stone-200 text-stone-700 text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                                        title="Send Invitation or Status Update"
                                      >
                                        <Send className="w-3 h-3 text-emerald-600" />
                                        <span>Notify</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleRequestStageChange(app, "REJECTED")
                                        }
                                        className="min-h-[36px] py-1 px-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                                        title="Reject with mandatory reason"
                                      >
                                        <XCircle className="w-3 h-3" />
                                        <span>Reject</span>
                                      </button>
                                    </div>
                                  )}

                                  {canPinOverride &&
                                    norm === "OFFERED" &&
                                    app.offer_letter_status !== "AUTHORIZED" && (
                                      <button
                                        type="button"
                                        onClick={() => setAuthorizeOfferCandidate(app)}
                                        className="w-full min-h-[36px] py-1.5 px-2.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                                      >
                                        <ShieldCheck className="w-3 h-3" />
                                        <span>Authorize Offer Stamp</span>
                                      </button>
                                    )}

                                  {["OFFERED", "ACCEPTED", "HIRED", "ONBOARDING"].includes(
                                    norm,
                                  ) && (
                                    <button
                                      type="button"
                                      onClick={() => printOfferingLetter(app)}
                                      className="w-full min-h-[36px] py-1.5 px-2.5 rounded-xl bg-white hover:bg-stone-50 text-stone-800 border border-stone-200 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                                    >
                                      <Printer className="w-3 h-3" />
                                      <span>Offering PDF</span>
                                    </button>
                                  )}

                                  {canFullHr &&
                                    ["ACCEPTED", "OFFERED"].includes(norm) &&
                                    (isOnboarded ? (
                                      <div className="w-full py-1.5 px-2.5 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-bold flex items-center justify-center gap-1">
                                        <CheckCircle2 className="w-3.5 h-3.5" />
                                        <span>Provisioned ({app.onboarding_tasks_completed || 0}/{app.onboarding_tasks_total || 0})</span>
                                      </div>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => setOnboardCandidate(app)}
                                        className="w-full min-h-[38px] py-2 px-3 rounded-xl bg-[#121318] hover:bg-[#1E2028] text-white text-[11px] font-bold flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
                                      >
                                        <UserPlus className="w-3.5 h-3.5 text-emerald-400" />
                                        <span>1-Click Onboard</span>
                                      </button>
                                    ))}
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              /* GRID VIEW */
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredApps.map((app) => {
                  const norm = normalizeRecruitmentStatus(app.status);
                  const isOnboarded =
                    Boolean(app.hired_user_id) || Number(app.token_used) === 1;
                  const overallScore = normalizeScoreToFiveScale(
                    app.interview_overall_score,
                  );
                  const offeredBasic = Number(app.offered_basic_salary || 0);
                  return (
                    <div
                      key={app.id}
                      className="hris-glass-card p-5 rounded-[26px] flex flex-col justify-between space-y-4"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <span className="text-[10px] font-mono text-[#8E929F]">
                              {app.id}
                            </span>
                            <h4 className="text-base font-extrabold text-[#121318] truncate">
                              {app.name}
                            </h4>
                            <p className="text-xs font-bold text-emerald-700 truncate">
                              {app.job_title} ({app.job_department})
                            </p>
                          </div>
                          <span className="px-2.5 py-1 rounded-xl bg-stone-100 border border-stone-200 text-[10px] font-extrabold uppercase text-[#121318] shrink-0">
                            {norm}
                          </span>
                        </div>

                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                          {overallScore > 0 && (
                            <span className="px-2.5 py-0.5 rounded-lg bg-amber-50 text-amber-700 border border-amber-200 text-[11px] font-extrabold inline-flex items-center gap-1">
                              <Award className="w-3 h-3" />
                              {overallScore.toFixed(2)} / 5.0
                            </span>
                          )}
                          {offeredBasic > 0 && (
                            <span className="px-2.5 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-extrabold tabular-nums">
                              {formatRupiah(offeredBasic)}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="pt-3 border-t border-stone-200/50 flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setWorkspaceCandidateId(app.id)}
                          className="min-h-[38px] px-3 py-1.5 bg-stone-100 hover:bg-stone-200 text-stone-800 border border-stone-200 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <ClipboardCheck className="w-3.5 h-3.5" />
                          <span>Open Dossier</span>
                        </button>
                        {canFullHr && ["ACCEPTED", "OFFERED"].includes(norm) && !isOnboarded && (
                          <button
                            type="button"
                            onClick={() => setOnboardCandidate(app)}
                            className="min-h-[38px] px-3.5 py-1.5 bg-[#121318] hover:bg-[#1E2028] text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                          >
                            <UserPlus className="w-3.5 h-3.5" />
                            <span>Onboard</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {/* CANDIDATE WORKSPACE, SCORECARD, CHECKLIST & AUDIT MODAL */}
        <CandidateWorkspaceModal
          candidate={workspaceCandidate}
          currentUser={currentUser}
          canFullHr={canFullHr}
          canPinOverride={canPinOverride}
          onClose={() => setWorkspaceCandidateId(null)}
          onRequestStageChange={handleRequestStageChange}
          onOpenAuthorizeOffer={(app) => setAuthorizeOfferCandidate(app)}
          onOpenSendOutreach={(app) => setSendOutreachCandidate(app)}
          onOpenOnboard={(app) => setOnboardCandidate(app)}
          showToast={showToast}
          onRefresh={onRefresh}
        />

        {/* PIN OVERRIDE MODAL FOR NON-SEQUENTIAL STAGE JUMPS */}
        <StageOverrideModal
          pending={pendingOverride}
          onClose={() => setPendingOverride(null)}
          isSubmitting={isSubmittingTransition}
          onConfirm={(pin, reason) =>
            pendingOverride
              ? executeStageTransition(pendingOverride.app, pendingOverride.targetStage, {
                  pin,
                  transition_reason: reason,
                })
              : Promise.resolve()
          }
        />

        {/* MANDATORY REJECTION REASON & TALENT POOL MODAL */}
        <RejectionReasonModal
          pending={pendingRejection}
          onClose={() => setPendingRejection(null)}
          isSubmitting={isSubmittingTransition}
          onConfirm={({ reason, saveToPool, skillTags }) =>
            pendingRejection
              ? executeStageTransition(pendingRejection.app, pendingRejection.targetStage, {
                  transition_reason: reason,
                  save_to_talent_pool: saveToPool,
                  skill_tags: skillTags,
                })
              : Promise.resolve()
          }
        />

        {/* OFFER LETTER DIGITAL PIN AUTHORIZATION */}
        <AuthorizeDocModal
          isOpen={Boolean(authorizeOfferCandidate)}
          onClose={() => setAuthorizeOfferCandidate(null)}
          docType="Offering Letter"
          docNumber={authorizeOfferCandidate?.id || ""}
          docId={authorizeOfferCandidate?.id}
          status={authorizeOfferCandidate?.status || "OFFERED"}
          partnerLabel="Candidate"
          partnerName={authorizeOfferCandidate?.name}
          projectName={authorizeOfferCandidate?.job_title}
          amount={
            Number(authorizeOfferCandidate?.offered_basic_salary || 0) +
            Number(authorizeOfferCandidate?.offered_allowances || 0)
          }
          isSubmitting={isAuthorizingOffer}
          onAuthorize={handleAuthorizeOffer}
          submitLabel="Authorize & Stamp Offer"
        />

        {/* REAL EMAIL / WHATSAPP CANDIDATE OUTREACH */}
        <SendEmailModal
          isOpen={Boolean(sendOutreachCandidate)}
          onClose={() => setSendOutreachCandidate(null)}
          division="hr"
          docType="Candidate Notice"
          docNumber={sendOutreachCandidate?.id || ""}
          docId={sendOutreachCandidate?.id || ""}
          defaultRecipientEmail={sendOutreachCandidate?.email || ""}
          defaultRecipientPhone={sendOutreachCandidate?.phone || ""}
          defaultRecipientName={sendOutreachCandidate?.name || "Candidate"}
          defaultSubject={`[CV Batu Emas Group] Update Rekrutmen: ${sendOutreachCandidate?.job_title || "Posisi"} (${sendOutreachCandidate?.id || ""})`}
          defaultBody={`Yth. Sdr/i ${sendOutreachCandidate?.name || ""},\n\nBerikut kami sampaikan pembaruan proses rekrutmen untuk posisi ${sendOutreachCandidate?.job_title || ""} di CV Batu Emas Group (Status saat ini: ${sendOutreachCandidate?.status || "APPLIED"}).\nTracking ID Anda: ${sendOutreachCandidate?.id || ""}\nPantau status & konfirmasi penawaran Anda melalui: ${typeof window !== "undefined" ? `${window.location.origin}/careers` : "/careers"}\n\nSalam,\nHuman Capital CV Batu Emas Group`}
          defaultAttachmentFilename={
            sendOutreachCandidate
              ? getHrNoticePdfFilename(sendOutreachCandidate)
              : undefined
          }
          allowOptionalAttachment={
            !isOfferStageCandidate(sendOutreachCandidate?.status)
          }
          getPdfAttachment={async () =>
            sendOutreachCandidate
              ? generateHrCandidatePdfAttachment(sendOutreachCandidate)
              : null
          }
          onDownloadPdf={async () => {
            if (!sendOutreachCandidate) return;
            await downloadHrCandidateNoticePdf(sendOutreachCandidate);
          }}
          onSendSuccess={async ({ channel, to, subject }) => {
            if (!sendOutreachCandidate) return;
            if (channel === "MAILJET") {
              showToast(
                `Candidate notice emailed automatically via Mailjet to ${to}`,
                "success",
              );
              onRefresh();
              return;
            }
            await apiFetch(
              `/api/hr/applications/${sendOutreachCandidate.id}/notify`,
              {
                method: "POST",
                body: {
                  channel: channel === "WHATSAPP" ? "WHATSAPP" : "EMAIL",
                  to,
                  subject,
                },
              },
              currentUser?.username,
            );
            showToast(`Email outreach recorded & launched for ${to}`, "success");
            onRefresh();
          }}
        />

        {/* 1-CLICK ATOMIC ONBOARD & WORK CENTER PLACEMENT MODAL */}
        <AtomicOnboardModal
          candidate={onboardCandidate}
          currentUser={currentUser}
          onClose={() => setOnboardCandidate(null)}
          showToast={showToast}
          onRefresh={onRefresh}
        />
      </div>
    );
  },
);
