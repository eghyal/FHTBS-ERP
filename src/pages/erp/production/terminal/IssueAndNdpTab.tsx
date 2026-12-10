import React, { useMemo, useRef, useState } from "react";
import {
  AlertOctagon,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ClipboardList,
  RefreshCw,
  ShieldAlert,
  X,
} from "lucide-react";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Select,
  Table,
  TableBody,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
} from "@/components/ui/index";
import type {
  DailyIssueEntry,
  DailyIssueSummary,
  SelectOptionItem,
  TerminalProject,
} from "./types";

interface IssueAndNdpTabProps {
  dailyIssues: DailyIssueEntry[];
  issueSummary: DailyIssueSummary;
  projects: TerminalProject[];
  selectedProjectId: string;
  activeNdps: any[];
  machineOptions: SelectOptionItem[];
  loadingDashboard: boolean;
  onRefresh: () => void;
  ndpCategory: string;
  onNdpCategoryChange: (value: string) => void;
  ndpProjectId: string;
  onNdpProjectIdChange: (value: string) => void;
  ndpMachineId: string;
  onNdpMachineIdChange: (value: string) => void;
  ndpSeverity: string;
  onNdpSeverityChange: (value: string) => void;
  ndpDesc: string;
  onNdpDescChange: (value: string) => void;
  linkedDailyRecord: DailyIssueEntry | null;
  onSelectLinkedDailyRecord: (issue: DailyIssueEntry | null) => void;
  isSubmittingNdp: boolean;
  onSubmitNdp: (e: React.FormEvent) => void;
}

export function IssueAndNdpTab({
  dailyIssues,
  issueSummary,
  projects,
  selectedProjectId,
  activeNdps,
  machineOptions,
  loadingDashboard,
  onRefresh,
  ndpCategory,
  onNdpCategoryChange,
  ndpProjectId,
  onNdpProjectIdChange,
  ndpMachineId,
  onNdpMachineIdChange,
  ndpSeverity,
  onNdpSeverityChange,
  ndpDesc,
  onNdpDescChange,
  linkedDailyRecord,
  onSelectLinkedDailyRecord,
  isSubmittingNdp,
  onSubmitNdp,
}: IssueAndNdpTabProps) {
  const [issueScopeFilter, setIssueScopeFilter] = useState<"ALL" | "SELECTED_PROJECT">("ALL");
  const [issueStatusFilter, setIssueStatusFilter] = useState<"ALL" | "OPEN" | "ESCALATED">("ALL");
  const formRef = useRef<HTMLDivElement | null>(null);

  const projectOptions = useMemo(
    () => [
      { value: "", label: "General (No Project)" },
      ...projects.map((p) => ({
        value: p.id,
        label: p.spk_number ? `[${p.spk_number}] ${p.name}` : p.name,
      })),
    ],
    [projects],
  );

  const filteredIssues = useMemo(() => {
    return dailyIssues.filter((row) => {
      if (
        issueScopeFilter === "SELECTED_PROJECT" &&
        selectedProjectId &&
        row.project_id !== selectedProjectId
      ) {
        return false;
      }
      if (issueStatusFilter === "OPEN" && row.escalated_ndp_id) return false;
      if (issueStatusFilter === "ESCALATED" && !row.escalated_ndp_id) return false;
      return true;
    });
  }, [dailyIssues, issueScopeFilter, issueStatusFilter, selectedProjectId]);

  const handleEscalateIssue = (issueRow: DailyIssueEntry) => {
    onSelectLinkedDailyRecord(issueRow);
    if (issueRow.project_id) {
      onNdpProjectIdChange(issueRow.project_id);
    }
    if (issueRow.machine_id) {
      onNdpMachineIdChange(issueRow.machine_id);
    }
    const wotLabel = issueRow.display_wot_number || issueRow.wot_number || issueRow.wot_id;
    const woPart = issueRow.wo_number ? ` / WO ${issueRow.wo_number}` : "";
    const detailText = `[Daily Record ${issueRow.record_date} · ${wotLabel}${woPart}] ${issueRow.issue || ""}`;
    onNdpDescChange(detailText);
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Consolidated Daily Record Issue Summary */}
      <Card padding="lg" className="space-y-4">
        <CardHeader
          title="Daily Issues"
          subtitle="Issues logged in daily records"
          icon={<ClipboardList />}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="warning" size="sm" className="font-mono tabular-nums">
                {issueSummary.open_issues} Open
              </Badge>
              <Badge variant="neutral" size="sm" className="font-mono tabular-nums">
                {issueSummary.escalated_issues} Escalated
              </Badge>
              <Button
                variant="secondary"
                size="xs"
                leftIcon={<RefreshCw />}
                isLoading={loadingDashboard}
                onClick={onRefresh}
              >
                Refresh
              </Button>
            </div>
          }
        />

        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={issueStatusFilter}
              onChange={(e) =>
                setIssueStatusFilter(e.target.value as "ALL" | "OPEN" | "ESCALATED")
              }
              wrapperClassName="w-40"
              options={[
                { value: "ALL", label: "All Statuses" },
                { value: "OPEN", label: "Open" },
                { value: "ESCALATED", label: "Escalated to NDP" },
              ]}
            />
            {selectedProjectId && (
              <Select
                value={issueScopeFilter}
                onChange={(e) =>
                  setIssueScopeFilter(e.target.value as "ALL" | "SELECTED_PROJECT")
                }
                wrapperClassName="w-44"
                options={[
                  { value: "ALL", label: "All Projects" },
                  { value: "SELECTED_PROJECT", label: "Selected Project" },
                ]}
              />
            )}
          </div>
          <span className="text-[11px] font-mono tabular-nums text-stone-500">
            {filteredIssues.length} of {dailyIssues.length} issues
          </span>
        </div>

        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              <TableHead>Project & WOT</TableHead>
              <TableHead>Issue & Activity</TableHead>
              <TableHead>Reporter</TableHead>
              <TableHead>NDP Status</TableHead>
              <TableHead className="text-right">Action</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredIssues.length === 0 ? (
              <TableEmpty
                colSpan={6}
                message="No daily issues found."
                icon={<CheckCircle2 />}
              />
            ) : (
              filteredIssues.map((row) => {
                const isEscalated = Boolean(row.escalated_ndp_id);
                const wotLabel = row.display_wot_number || row.wot_number || "WOT";
                return (
                  <TableRow key={row.id}>
                    <TableCell className="font-mono tabular-nums text-xs font-bold text-stone-800 whitespace-nowrap">
                      {row.record_date}
                    </TableCell>
                    <TableCell>
                      <p className="text-xs font-bold text-stone-900">
                        {row.project_name || row.project_id}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                        <span className="text-[10.5px] font-mono tabular-nums font-semibold text-stone-700">
                          {wotLabel}
                        </span>
                        {row.wo_number && (
                          <span className="text-[10px] font-mono tabular-nums px-1.5 py-0.2 rounded bg-stone-100 text-stone-600">
                            WO: {row.wo_number}
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <p className="text-xs font-semibold text-amber-950 bg-amber-50/70 border border-amber-200/70 rounded-lg px-2.5 py-1.5">
                        {row.issue}
                      </p>
                      <p className="text-[11px] text-stone-500 mt-1 line-clamp-2">
                        {row.activity}
                      </p>
                    </TableCell>
                    <TableCell className="text-xs text-stone-600 whitespace-nowrap">
                      {row.reported_by || "Operator"}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {isEscalated ? (
                        <Badge variant="danger" size="sm" className="font-mono tabular-nums">
                          {row.ndp_number || "NDP ACTIVE"}
                        </Badge>
                      ) : (
                        <Badge variant="warning" size="sm">
                          Open
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      {isEscalated ? (
                        <span className="text-[11px] font-medium text-stone-400">
                          Escalated
                        </span>
                      ) : (
                        <Button
                          type="button"
                          variant="danger_soft"
                          size="xs"
                          rightIcon={<ArrowUpRight />}
                          onClick={() => handleEscalateIssue(row)}
                        >
                          Escalate to NDP
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </Card>

      {/* Trigger NDP Form + Active NDP Lockdowns */}
      <div
        ref={formRef}
        className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-start"
      >
        <Card className="lg:col-span-5" padding="lg">
          <CardHeader
            title="Notice to Down Process (NDP)"
            subtitle="Lock affected machine or line"
            icon={<AlertOctagon />}
          />

          {linkedDailyRecord && (
            <div className="mb-3.5 p-2.5 rounded-xl bg-amber-50 border border-amber-200 flex items-start justify-between gap-2">
              <div className="text-[11px] text-amber-900 min-w-0">
                <p className="font-bold uppercase tracking-wider">
                  Linked Daily Issue
                </p>
                <p className="truncate font-mono tabular-nums mt-0.5">
                  {linkedDailyRecord.display_wot_number || linkedDailyRecord.wot_number} ·{" "}
                  {linkedDailyRecord.record_date}
                </p>
              </div>
              <button
                type="button"
                aria-label="Unlink issue"
                onClick={() => onSelectLinkedDailyRecord(null)}
                className="p-1 text-amber-700 hover:text-amber-950 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <form onSubmit={onSubmitNdp} className="space-y-3.5">
            <Select
              label="Incident Category"
              value={ndpCategory}
              onChange={(e) => onNdpCategoryChange(e.target.value)}
              options={[
                {
                  value: "MACHINE_BREAKDOWN",
                  label: "Machine Breakdown",
                },
                {
                  value: "MATERIAL_SHORTAGE",
                  label: "Material Shortage",
                },
                {
                  value: "QUALITY_DEFECT",
                  label: "Quality Defect",
                },
                {
                  value: "POWER_OUTAGE",
                  label: "Power / Facility Outage",
                },
              ]}
            />

            <Select
              label="Project (Optional)"
              searchable
              value={ndpProjectId}
              onChange={(e) => onNdpProjectIdChange(e.target.value)}
              options={projectOptions}
            />

            <Select
              label="Affected Machine / Asset"
              searchable
              value={ndpMachineId}
              onChange={(e) => onNdpMachineIdChange(e.target.value)}
              options={machineOptions}
            />

            <div className="space-y-1.5">
              <label className="block text-[10px] font-bold text-stone-600 uppercase tracking-wider select-none">
                Severity
              </label>
              <div className="grid grid-cols-3 gap-2">
                {(["CRITICAL", "HIGH", "MEDIUM"] as const).map((lvl) => (
                  <Button
                    key={lvl}
                    type="button"
                    variant={ndpSeverity === lvl ? "danger" : "secondary"}
                    size="sm"
                    onClick={() => onNdpSeverityChange(lvl)}
                  >
                    {lvl}
                  </Button>
                ))}
              </div>
            </div>

            <Textarea
              label="Failure Details"
              rows={3}
              required
              placeholder="Describe the critical failure or line stoppage..."
              value={ndpDesc}
              onChange={(e) => onNdpDescChange(e.target.value)}
            />

            <Button
              type="submit"
              variant="danger"
              fullWidth
              isLoading={isSubmittingNdp}
              leftIcon={<AlertTriangle />}
            >
              Trigger NDP
            </Button>
          </form>
        </Card>

        <Card className="lg:col-span-7" padding="lg">
          <CardHeader
            title="Active NDP Lockdowns"
            subtitle="Halted machines and processes"
            icon={<ShieldAlert />}
            actions={
              <Button
                variant="secondary"
                size="xs"
                leftIcon={<RefreshCw />}
                isLoading={loadingDashboard}
                onClick={onRefresh}
              >
                Refresh
              </Button>
            }
          />

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>NDP & Category</TableHead>
                <TableHead>Machine / Scope</TableHead>
                <TableHead>Details</TableHead>
                <TableHead>Severity</TableHead>
                <TableHead>Reporter</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {activeNdps.length === 0 ? (
                <TableEmpty
                  colSpan={5}
                  message="No active NDP lockdowns."
                  icon={<CheckCircle2 />}
                />
              ) : (
                activeNdps.map((ndp, idx) => (
                  <TableRow key={ndp.id || idx}>
                    <TableCell className="whitespace-nowrap">
                      {ndp.ndp_number && (
                        <span className="block text-[10.5px] font-mono tabular-nums font-bold text-rose-700">
                          {ndp.ndp_number}
                        </span>
                      )}
                      <span className="font-bold text-stone-900 text-xs">
                        {ndp.reason_category || "MACHINE_BREAKDOWN"}
                      </span>
                    </TableCell>
                    <TableCell className="font-mono tabular-nums text-xs whitespace-nowrap">
                      {ndp.machine_code || ndp.machine_name || "General Workstation"}
                    </TableCell>
                    <TableCell className="text-xs text-stone-600">
                      {ndp.reason_detail || ndp.description || "—"}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={ndp.severity === "CRITICAL" ? "danger" : "warning"}
                        size="sm"
                      >
                        {ndp.severity || "HIGH"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-stone-500 whitespace-nowrap">
                      {ndp.authorized_by || ndp.reported_by || "Operator"}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </Card>
      </div>
    </div>
  );
}
