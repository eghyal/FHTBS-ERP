import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  Send,
  ClipboardList,
  AlertTriangle,
  RefreshCw,
  Layers,
  ChevronRight,
  Flag,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Select } from "@/components/ui/Select";
import { useToast } from "@/contexts/ToastContext";
import { apiFetch } from "@/utils/api";
import { cn } from "@/utils/format";

type DailyScope = "PROJECT" | "WOT" | "STATION" | "PROCESS";

interface DailyRecordPanelProps {
  projectId: string;
  projectName?: string;
  selectedStepId?: string;
  selectedStationId?: string;
  user: any;
  onRecordCreated?: () => void;
  className?: string;
}

export const DailyRecordPanel: React.FC<DailyRecordPanelProps> = ({
  projectId,
  projectName,
  selectedStepId,
  selectedStationId: propStationId,
  user,
  onRecordCreated,
  className,
}) => {
  const { showToast } = useToast();

  const [scope, setScope] = useState<DailyScope>("WOT");
  const [wots, setWots] = useState<any[]>([]);
  const [stations, setStations] = useState<any[]>([]);
  const [processes, setProcesses] = useState<any[]>([]);

  const [selectedWotId, setSelectedWotId] = useState<string>("");
  const [selectedStationId, setSelectedStationId] = useState<string>(propStationId || "");
  const [selectedProcessId, setSelectedProcessId] = useState<string>(selectedStepId || "");

  const [recordDate, setRecordDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [activity, setActivity] = useState("");
  const [issue, setIssue] = useState("");
  const [progressPct, setProgressPct] = useState<string>("");
  const [blockerFlag, setBlockerFlag] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [recentRecords, setRecentRecords] = useState<any[]>([]);
  const [rollup, setRollup] = useState<any | null>(null);
  const [isLoadingRecords, setIsLoadingRecords] = useState(false);

  useEffect(() => {
    if (propStationId) setSelectedStationId(propStationId);
  }, [propStationId]);

  useEffect(() => {
    if (selectedStepId) setSelectedProcessId(selectedStepId);
  }, [selectedStepId]);

  // Load hierarchical scope options (WOTs, Stations, Processes)
  const loadScopeOptions = useCallback(async () => {
    if (!projectId) return;
    try {
      const res = await apiFetch(
        `/api/production/terminal/projects/${projectId}/scope-options`,
        {},
        user?.username,
      );
      if (res.ok && res.data) {
        const wList = Array.isArray(res.data.wots) ? res.data.wots : [];
        const sList = Array.isArray(res.data.stations) ? res.data.stations : [];
        const pList = Array.isArray(res.data.processes) ? res.data.processes : [];
        setWots(wList);
        setStations(sList);
        setProcesses(pList);
        if (wList.length > 0 && !selectedWotId) {
          setSelectedWotId(wList[0].id);
        }
        if (sList.length > 0 && !selectedStationId) {
          setSelectedStationId(sList[0].id);
        }
        if (pList.length > 0 && !selectedProcessId) {
          setSelectedProcessId(pList[0].id);
        }
      }
    } catch {
      // ignore
    }
  }, [projectId, user?.username]);

  const fetchRecentAndRollup = useCallback(async () => {
    if (!projectId) return;
    setIsLoadingRecords(true);
    try {
      const [recRes, rollRes] = await Promise.all([
        apiFetch(
          `/api/production/terminal/projects/${projectId}/daily-records`,
          {},
          user?.username,
        ),
        apiFetch(`/api/production/scope-rollup/${projectId}`, {}, user?.username),
      ]);
      if (recRes.ok && recRes.data) {
        setRecentRecords(recRes.data.records || recRes.data.data || []);
      }
      if (rollRes.ok && rollRes.data?.ok) {
        setRollup(rollRes.data);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setIsLoadingRecords(false);
    }
  }, [projectId, user?.username]);

  useEffect(() => {
    loadScopeOptions();
    fetchRecentAndRollup();
  }, [loadScopeOptions, fetchRecentAndRollup]);

  const filteredProcesses = useMemo(() => {
    if (!selectedStationId || scope !== "PROCESS") return processes;
    const byStation = processes.filter((p) => p.station_id === selectedStationId);
    return byStation.length > 0 ? byStation : processes;
  }, [processes, selectedStationId, scope]);

  const canSubmit = useMemo(() => {
    if (!activity.trim()) return false;
    if (scope === "WOT" && !selectedWotId) return false;
    if (scope === "STATION" && !selectedStationId) return false;
    if (scope === "PROCESS" && !selectedProcessId) return false;
    return true;
  }, [activity, scope, selectedWotId, selectedStationId, selectedProcessId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) {
      showToast("Lengkapi target hierarki dan aktivitas pekerjaan terlebih dahulu", "error");
      return;
    }

    setIsSubmitting(true);
    try {
      const parsedPct =
        progressPct.trim() !== "" && Number.isFinite(Number(progressPct))
          ? Math.max(0, Math.min(100, Number(progressPct)))
          : undefined;

      const payload = {
        scope,
        project_id: projectId,
        wot_id: scope === "WOT" || (scope !== "PROJECT" && selectedWotId) ? selectedWotId || undefined : undefined,
        station_id: scope === "STATION" || scope === "PROCESS" ? selectedStationId || undefined : undefined,
        process_step_id: scope === "PROCESS" ? selectedProcessId || undefined : undefined,
        progress_pct: parsedPct,
        blocker_flag: blockerFlag || Boolean(issue.trim()),
        record_date: recordDate,
        activity: activity.trim(),
        issue: issue.trim() || undefined,
        reported_by: user?.name || user?.username || "Shop Floor Operator",
      };

      const res = await apiFetch(
        "/api/production/terminal/daily-records",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
        user?.username,
      );

      if (res.ok && (res.data?.ok || res.data?.success)) {
        showToast(`Catatan harian (${scope}) berhasil disimpan`, "success");
        setActivity("");
        setIssue("");
        setProgressPct("");
        setBlockerFlag(false);
        fetchRecentAndRollup();
        if (onRecordCreated) onRecordCreated();
      } else {
        showToast(res.data?.error || res.error || "Gagal menyimpan catatan harian", "error");
      }
    } catch (err: any) {
      console.error(err);
      showToast(err.message || "Gagal menyimpan catatan harian", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className={cn(
        "bg-white border border-stone-200/90 rounded-2xl p-5 shadow-2xs space-y-4",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 border-b border-stone-200/80 pb-3">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600">
            <ClipboardList className="w-4 h-4" />
          </div>
          <div>
            <h4 className="font-bold text-slate-900 text-sm">
              Input Catatan Aktual Harian (Shop Floor)
            </h4>
            <p className="text-[11px] text-stone-500">
              {projectName ? `${projectName} · ` : ""}Laporkan per Project, WOT, Station, atau Process
            </p>
          </div>
        </div>

        <Button
          type="button"
          size="icon-xs"
          variant="secondary"
          onClick={fetchRecentAndRollup}
          disabled={isLoadingRecords}
          title="Refresh Log & Rollup"
        >
          <RefreshCw className={cn("w-3.5 h-3.5", isLoadingRecords && "animate-spin")} />
        </Button>
      </div>

      {/* Live Weighted Hierarchical Roll-up Banner */}
      {rollup && (
        <div className="rounded-xl bg-stone-50 border border-stone-200/80 px-3 py-2.5 space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-bold text-slate-700 flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-emerald-600" />
              Roll-up Progres Proyek (Process ▸ Station ▸ Project)
            </span>
            <span className="font-mono font-bold text-emerald-700">
              {rollup.project_progress_pct ?? 0}%
            </span>
          </div>
          <div className="w-full h-1.5 bg-stone-200 rounded-full overflow-hidden">
            <div
              className="h-full bg-emerald-600 transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(0, Number(rollup.project_progress_pct || 0)))}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[10px] text-stone-500 font-mono">
            <span>{rollup.total_records_count || 0} log tercatat</span>
            {Number(rollup.active_blockers_count || 0) > 0 && (
              <span className="text-rose-600 font-bold">
                {rollup.active_blockers_count} blocker aktif
              </span>
            )}
          </div>
        </div>
      )}

      {/* Cascading Breadcrumb Scope Selector */}
      <div className="space-y-1.5">
        <span className="block text-[10px] font-bold uppercase tracking-wider text-stone-500">
          Scope Pelaporan
        </span>
        <div className="flex flex-wrap items-center gap-1 bg-stone-100 p-1 rounded-xl border border-stone-200">
          {(["PROJECT", "WOT", "STATION", "PROCESS"] as DailyScope[]).map((s, idx) => (
            <React.Fragment key={s}>
              {idx > 0 && <ChevronRight className="w-3 h-3 text-stone-400 shrink-0" />}
              <button
                type="button"
                onClick={() => setScope(s)}
                className={cn(
                  "px-2 py-1 rounded-lg text-[10.5px] font-bold transition-colors cursor-pointer",
                  scope === s
                    ? "bg-stone-900 text-white shadow-2xs"
                    : "text-stone-600 hover:text-stone-900 hover:bg-white/60",
                )}
              >
                {s}
              </button>
            </React.Fragment>
          ))}
        </div>
      </div>

      {/* Input Form */}
      <form onSubmit={handleSubmit} className="space-y-3 text-xs text-slate-700">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {scope === "WOT" && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                WOT / Sub-Lot Target <span className="text-rose-500">*</span>
              </label>
              <Select
                value={selectedWotId}
                onChange={(e) => setSelectedWotId(e.target.value)}
                className="text-xs h-8"
              >
                {wots.length === 0 ? (
                  <option value="">Tidak ada WOT aktif</option>
                ) : (
                  wots.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.display_wot_number || w.lot_number} ({w.status || "PLANNED"})
                    </option>
                  ))
                )}
              </Select>
            </div>
          )}

          {(scope === "STATION" || scope === "PROCESS") && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Station Target {scope === "STATION" && <span className="text-rose-500">*</span>}
              </label>
              <Select
                value={selectedStationId}
                onChange={(e) => setSelectedStationId(e.target.value)}
                className="text-xs h-8"
              >
                <option value="">Pilih Station...</option>
                {stations.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.station_code ? `[${st.station_code}] ` : ""}
                    {st.station_name}
                  </option>
                ))}
              </Select>
            </div>
          )}

          {scope === "PROCESS" && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Process Step Target <span className="text-rose-500">*</span>
              </label>
              <Select
                value={selectedProcessId}
                onChange={(e) => setSelectedProcessId(e.target.value)}
                className="text-xs h-8"
              >
                <option value="">Pilih Process Step...</option>
                {filteredProcesses.map((p) => (
                  <option key={p.id} value={p.id}>
                    #{p.step_sequence} · {p.process_name}
                  </option>
                ))}
              </Select>
            </div>
          )}

          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              Tanggal Pelaporan
            </label>
            <Input
              type="date"
              value={recordDate}
              onChange={(e) => setRecordDate(e.target.value)}
              className="text-xs h-8"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              Progres (%) <span className="text-stone-400 font-normal">Opsional</span>
            </label>
            <Input
              type="number"
              min={0}
              max={100}
              step={5}
              value={progressPct}
              onChange={(e) => setProgressPct(e.target.value)}
              placeholder="0 - 100"
              className="text-xs h-8 font-mono"
            />
          </div>
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
            Aktivitas Pekerjaan Hari Ini <span className="text-rose-500">*</span>
          </label>
          <Textarea
            value={activity}
            onChange={(e) => setActivity(e.target.value)}
            placeholder="Contoh: Selesai proses bending 120 pcs, lanjut perakitan frame sisi kiri..."
            rows={2}
            required
            className="text-xs"
          />
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-[11px] font-semibold text-slate-700">
              Kendala / Masalah (Bila Ada)
            </label>
            <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-rose-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={blockerFlag}
                onChange={(e) => setBlockerFlag(e.target.checked)}
                className="rounded border-rose-300 text-rose-600 focus:ring-rose-500"
              />
              <Flag className="w-3 h-3" />
              Tandai Blocker
            </label>
          </div>
          <Input
            value={issue}
            onChange={(e) => setIssue(e.target.value)}
            placeholder="Contoh: Pisau potong tumpul, menunggu pergantian dies..."
            className="text-xs h-8"
          />
        </div>

        <Button
          type="submit"
          disabled={isSubmitting || !canSubmit}
          className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs py-2 shadow-xs gap-1.5"
        >
          <Send className="w-3.5 h-3.5" />
          <span>{isSubmitting ? "Menyimpan Catatan..." : `Kirim Catatan (${scope})`}</span>
        </Button>
      </form>

      {/* Recent Activity Feed */}
      <div className="pt-3 border-t border-stone-200/80 space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="font-bold text-slate-800 text-[11px] uppercase tracking-wider">
            Riwayat Catatan Terbaru
          </span>
          <span className="text-[10px] text-stone-500 font-mono">
            {recentRecords.length} Catatan
          </span>
        </div>

        {recentRecords.length === 0 ? (
          <div className="p-4 bg-stone-50 rounded-xl text-center text-stone-400 text-xs">
            Belum ada catatan harian untuk proyek ini.
          </div>
        ) : (
          <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
            {recentRecords.map((rec) => {
              const isBlocker = Boolean(rec.blocker_flag) || Boolean(rec.has_issue);
              return (
                <div
                  key={rec.id}
                  className={cn(
                    "p-2.5 rounded-xl border text-xs space-y-1 transition-all",
                    isBlocker
                      ? "bg-rose-50/70 border-rose-200 text-rose-950"
                      : "bg-stone-50/80 border-stone-200 text-slate-800",
                  )}
                >
                  <div className="flex items-center justify-between gap-1.5 text-[10px] text-stone-500 font-mono flex-wrap">
                    <span className="font-semibold text-slate-700">
                      {rec.record_date} · {rec.reported_by || "Operator"}
                    </span>
                    <div className="flex items-center gap-1">
                      <span className="px-1.5 py-0.2 rounded font-bold bg-stone-200/80 text-stone-700">
                        {rec.scope || "WOT"}
                      </span>
                      {rec.progress_pct !== null && rec.progress_pct !== undefined && (
                        <span className="px-1.5 py-0.2 rounded font-bold bg-blue-50 text-blue-700 border border-blue-200">
                          {rec.progress_pct}%
                        </span>
                      )}
                      {isBlocker ? (
                        <span className="px-1.5 py-0.2 rounded font-bold bg-rose-100 text-rose-700 border border-rose-300">
                          BLOCKER
                        </span>
                      ) : (
                        <span className="px-1.5 py-0.2 rounded font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          OK
                        </span>
                      )}
                    </div>
                  </div>
                  {(rec.display_wot_number || rec.station_name || rec.process_name) && (
                    <div className="text-[10.5px] text-stone-500 font-medium">
                      {[rec.display_wot_number, rec.station_name, rec.process_name].filter(Boolean).join(" › ")}
                    </div>
                  )}
                  <div className="text-xs leading-snug">{rec.activity}</div>
                  {rec.issue && (
                    <div className="text-[11px] text-rose-700 italic pt-0.5 border-t border-rose-200/60 mt-1 flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3 shrink-0" />
                      <span>{rec.issue}</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

