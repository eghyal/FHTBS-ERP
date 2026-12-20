import React, { memo, useCallback, useEffect, useState } from "react";
import {
  ShieldCheck,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  OctagonAlert,
} from "lucide-react";
import { useAuth } from "@/shared/contexts/AuthContext";
import { useToast } from "@/shared/contexts/ToastContext";
import { apiFetch } from "@/utils/api";
import { Button } from "@/shared/ui/Button";
import { SectionCard } from "@/shared/ui/SectionCard";
import { cn } from "@/utils/format";

interface Isa95GateStage {
  gate_id: string;
  stage_number: number;
  level: "ISA-95 L4" | "ISA-95 L3";
  name: string;
  status: "HEALTHY" | "WARNING" | "BLOCKED";
  total_checked: number;
  compliant_count: number;
  exception_count: number;
  summary: string;
  action_path: string;
  exceptions: Array<{
    id: string;
    ref: string;
    label: string;
    reason: string;
  }>;
}

interface Isa95AuditPayload {
  timestamp: string;
  standard: string;
  overall_status: "HEALTHY" | "ATTENTION" | "BLOCKED";
  healthy_gates: number;
  total_gates: number;
  gates: Isa95GateStage[];
}

export const Isa95GateHealthTab = memo(function Isa95GateHealthTab() {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [audit, setAudit] = useState<Isa95AuditPayload | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const fetchAudit = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await apiFetch("/api/integrity/isa95-audit", {}, user?.username);
      if (res.ok && res.data?.audit) {
        setAudit(res.data.audit);
      } else {
        showToast(res.error || "Failed to load ISA-95 compliance audit", "error");
      }
    } catch (err) {
      console.error("ISA-95 audit fetch error:", err);
      showToast("Failed to load ISA-95 compliance audit", "error");
    } finally {
      setIsLoading(false);
    }
  }, [showToast, user?.username]);

  useEffect(() => {
    fetchAudit();
  }, [fetchAudit]);

  const getStatusMeta = (status: "HEALTHY" | "WARNING" | "BLOCKED") => {
    if (status === "HEALTHY") {
      return {
        label: "Compliant",
        textClass: "text-emerald-700 dark:text-emerald-400",
        Icon: CheckCircle2,
      };
    }
    if (status === "BLOCKED") {
      return {
        label: "Hard Gate Active",
        textClass: "text-rose-700 dark:text-rose-400",
        Icon: OctagonAlert,
      };
    }
    return {
      label: "Attention",
      textClass: "text-amber-700 dark:text-amber-400",
      Icon: AlertTriangle,
    };
  };

  return (
    <div className="space-y-5">
      <SectionCard
        icon={<ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />}
        title="ISA-95 / APICS End-to-End Stage-Gate Compliance"
        subtitle={
          <>
            Audit live 6 gerbang berurutan Level 4 (Business &amp; MRP) hingga Level 3 (MOM/MES &amp; IQC) tanpa bypass.
            {audit && (
              <>
                {" · "}
                <span className="font-mono tabular-nums font-semibold text-stone-700 dark:text-stone-300">
                  {audit.healthy_gates}/{audit.total_gates} gates healthy
                </span>
                {" · "}
                <span className="font-mono tabular-nums">
                  {new Date(audit.timestamp).toLocaleTimeString("en-GB")}
                </span>
              </>
            )}
          </>
        }
        actions={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={fetchAudit}
            disabled={isLoading}
            leftIcon={<RefreshCw className={cn("w-3.5 h-3.5", isLoading && "animate-spin")} />}
          >
            Re-Run Gate Audit
          </Button>
        }
      />

      {isLoading && !audit ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="h-48 rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-stone-900 animate-pulse"
            />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {(audit?.gates || []).map((gate) => {
            const meta = getStatusMeta(gate.status);
            const StatusIcon = meta.Icon;
            return (
              <div
                key={gate.gate_id}
                className="bg-white dark:bg-stone-900 border border-stone-200/80 dark:border-stone-800 rounded-2xl p-4 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] text-stone-500 dark:text-stone-400 font-mono tabular-nums">
                        <span>Gate 0{gate.stage_number}</span>
                        <span aria-hidden="true"> · </span>
                        <span>{gate.level}</span>
                      </div>
                      <h3 className="text-sm font-bold text-stone-900 dark:text-stone-100 mt-0.5">
                        {gate.name}
                      </h3>
                    </div>
                    <div className={cn("inline-flex items-center gap-1 text-xs font-semibold shrink-0", meta.textClass)}>
                      <StatusIcon className="w-3.5 h-3.5" />
                      <span>{meta.label}</span>
                    </div>
                  </div>

                  <div className="flex items-baseline gap-3 font-mono tabular-nums border-t border-stone-100 dark:border-stone-800 pt-2.5">
                    <div>
                      <span className="text-lg font-bold text-stone-900 dark:text-stone-100">
                        {gate.compliant_count}
                      </span>
                      <span className="text-xs text-stone-400 dark:text-stone-500">
                        /{gate.total_checked}
                      </span>
                      <span className="ml-1.5 text-[11px] font-sans text-stone-500 dark:text-stone-400">
                        compliant
                      </span>
                    </div>
                    {gate.exception_count > 0 && (
                      <span className={cn("text-xs font-semibold", meta.textClass)}>
                        · {gate.exception_count} open
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
                    {gate.summary}
                  </p>

                  {gate.exceptions.length > 0 && (
                    <div className="border-t border-stone-100 dark:border-stone-800 pt-2.5 space-y-1.5 max-h-36 overflow-y-auto">
                      {gate.exceptions.map((ex) => (
                        <div
                          key={`${gate.gate_id}-${ex.id}`}
                          className="text-[11px] leading-snug"
                        >
                          <div className="font-semibold text-stone-800 dark:text-stone-200 truncate">
                            <span className="font-mono">{ex.ref}</span>
                            <span className="text-stone-400 dark:text-stone-500"> · </span>
                            <span>{ex.label}</span>
                          </div>
                          <div className="text-stone-500 dark:text-stone-400 truncate">
                            {ex.reason}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
});
