import React from "react";
import {
  CheckCircle2,
  Clock,
  AlertTriangle,
  ShieldCheck,
  XCircle,
  UserCheck,
  FileSignature,
  ClipboardList,
  Briefcase,
} from "lucide-react";
import {
  ACTIVE_RECRUITMENT_STAGES,
  TERMINAL_RECRUITMENT_STAGES,
  getRecruitmentStageIndex,
  isTerminalRecruitmentStatus,
  normalizeRecruitmentStatus,
} from "@/constants/recruitment";
import { cn } from "@/utils/format";

interface RecruitmentLifecycleStepperProps {
  application: any;
  className?: string;
}

export const RecruitmentLifecycleStepper: React.FC<RecruitmentLifecycleStepperProps> = ({
  application,
  className,
}) => {
  if (!application) return null;

  const normStatus = normalizeRecruitmentStatus(application.status);
  const currentIdx = getRecruitmentStageIndex(normStatus);
  const isTerminal = isTerminalRecruitmentStatus(normStatus);
  const terminalMeta = TERMINAL_RECRUITMENT_STAGES.find((s) => s.id === normStatus);

  const slaDate = application.sla_due_at ? new Date(application.sla_due_at) : null;
  const nowMs = Date.now();
  const slaHoursRemaining =
    slaDate && !Number.isNaN(slaDate.getTime())
      ? Math.round((slaDate.getTime() - nowMs) / 3600000)
      : null;
  const isSlaBreached = slaHoursRemaining !== null && slaHoursRemaining < 0 && !isTerminal;
  const isSlaWarning =
    slaHoursRemaining !== null && slaHoursRemaining >= 0 && slaHoursRemaining <= 12 && !isTerminal;

  return (
    <div
      className={cn(
        "bg-white rounded-2xl border border-stone-200 p-4 sm:p-5 shadow-2xs space-y-4",
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-stone-100 pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-black uppercase tracking-wider text-stone-900 inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-600" />
            Recruitment Lifecycle State Machine
          </span>
          <span className="px-2 py-0.5 rounded-md bg-stone-100 border border-stone-200 text-[10px] font-mono font-bold text-stone-700">
            {application.id}
          </span>
          {application.offer_stamp_hash && (
            <span className="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-[10px] font-mono font-bold text-emerald-800 inline-flex items-center gap-1">
              <ShieldCheck className="w-3 h-3" />
              SEAL: {application.offer_stamp_hash}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {slaHoursRemaining !== null && !isTerminal && (
            <span
              className={cn(
                "px-2.5 py-1 rounded-full text-[10px] font-bold inline-flex items-center gap-1 border",
                isSlaBreached
                  ? "bg-rose-50 text-rose-700 border-rose-200"
                  : isSlaWarning
                    ? "bg-amber-50 text-amber-800 border-amber-200"
                    : "bg-stone-50 text-stone-700 border-stone-200",
              )}
            >
              {isSlaBreached ? (
                <AlertTriangle className="w-3 h-3" />
              ) : (
                <Clock className="w-3 h-3" />
              )}
              <span>
                {isSlaBreached
                  ? `SLA Breached (${Math.abs(slaHoursRemaining)}h overdue)`
                  : `SLA: ${slaHoursRemaining}h remaining`}
              </span>
            </span>
          )}

          {isTerminal && terminalMeta && (
            <span
              className={cn(
                "px-2.5 py-1 rounded-full text-[10px] font-extrabold uppercase border inline-flex items-center gap-1",
                terminalMeta.accent,
              )}
            >
              <XCircle className="w-3 h-3" />
              <span>{terminalMeta.label}</span>
            </span>
          )}
        </div>
      </div>

      {/* 9-Stage Horizontal Grid */}
      <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-2">
        {ACTIVE_RECRUITMENT_STAGES.map((stage, idx) => {
          const isCompleted = !isTerminal && currentIdx > idx;
          const isCurrent = !isTerminal && currentIdx === idx;
          return (
            <div
              key={stage.id}
              className={cn(
                "rounded-xl border p-2.5 flex flex-col justify-between transition-all",
                isCompleted
                  ? "bg-emerald-50/70 border-emerald-200 text-emerald-950"
                  : isCurrent
                    ? "bg-stone-900 border-stone-900 text-white shadow-xs"
                    : "bg-stone-50/70 border-stone-200/80 text-stone-500",
              )}
            >
              <div className="flex items-center justify-between gap-1 mb-1.5">
                <span
                  className={cn(
                    "text-[9px] font-mono font-bold px-1.5 py-0.5 rounded",
                    isCompleted
                      ? "bg-emerald-100 text-emerald-800"
                      : isCurrent
                        ? "bg-white/15 text-white"
                        : "bg-stone-200/70 text-stone-600",
                  )}
                >
                  0{idx + 1}
                </span>
                {isCompleted ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                ) : isCurrent ? (
                  stage.id === "OFFERED" ? (
                    <FileSignature className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  ) : stage.id === "ONBOARDING" ? (
                    <ClipboardList className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  ) : stage.id === "ACTIVE" ? (
                    <UserCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  ) : (
                    <Clock className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                  )
                ) : (
                  <Briefcase className="w-3 h-3 text-stone-400 shrink-0" />
                )}
              </div>
              <div
                className={cn(
                  "text-[11px] font-extrabold leading-tight",
                  isCurrent ? "text-white" : isCompleted ? "text-emerald-950" : "text-stone-600",
                )}
              >
                {stage.shortLabel}
              </div>
            </div>
          );
        })}
      </div>

      {(application.rejection_reason || application.last_transition_reason) && (
        <div className="p-3 rounded-xl bg-stone-50 border border-stone-200/80 text-xs text-stone-700 flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="font-extrabold text-stone-900">
              {isTerminal ? "Termination / Archive Reason: " : "Transition Audit Note: "}
            </span>
            <span>{application.rejection_reason || application.last_transition_reason}</span>
          </div>
          {application.last_transition_by && (
            <span className="text-[11px] font-mono text-stone-500">
              by @{application.last_transition_by}
            </span>
          )}
        </div>
      )}
    </div>
  );
};
