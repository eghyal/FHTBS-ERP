import React, { useEffect, useState } from "react";
import {
  BarChart3,
  Clock,
  AlertTriangle,
  Users,
  Sparkles,
  TrendingUp,
  Share2,
} from "lucide-react";
import { apiFetch } from "@/utils/api";

interface RecruitmentAnalyticsPanelProps {
  currentUser: any;
  showToast: (msg: string, type?: "success" | "error" | "info") => void;
}

export const RecruitmentAnalyticsPanel: React.FC<RecruitmentAnalyticsPanelProps> = ({
  currentUser,
  showToast,
}) => {
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);

  const loadAnalytics = async () => {
    setLoading(true);
    try {
      const res = await apiFetch(
        "/api/hr/recruitment-analytics",
        { skipCache: true },
        currentUser?.username,
      );
      if (res.ok && res.data) {
        setData(res.data);
      }
    } catch {
      showToast("Failed to load Recruitment Analytics", "error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAnalytics();
  }, []);

  if (loading && !data) {
    return (
      <div className="hris-glass-panel p-12 rounded-[28px] text-center text-xs font-bold text-[#646876]">
        Computing recruitment funnel metrics &amp; SLA analytics...
      </div>
    );
  }

  if (!data) return null;

  const s = data.summary || {};

  return (
    <div className="space-y-5">
      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="hris-glass-card p-5 rounded-[26px] space-y-1.5">
          <div className="flex items-center justify-between text-xs font-bold text-[#646876]">
            <span>Avg Time-to-Hire</span>
            <Clock className="w-4 h-4 text-[#F25730]" />
          </div>
          <div className="text-2xl font-black text-[#121318] font-mono tabular-nums">
            {s.avgTimeToHireDays || 0} Days
          </div>
          <span className="text-[11px] font-medium text-[#8E929F]">
            From Applied to Hired/Onboarded
          </span>
        </div>

        <div className="hris-glass-card p-5 rounded-[26px] space-y-1.5">
          <div className="flex items-center justify-between text-xs font-bold text-[#646876]">
            <span>Hire Conversion Rate</span>
            <TrendingUp className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-black text-emerald-700 font-mono tabular-nums">
            {s.overallConversionPct || 0}%
          </div>
          <span className="text-[11px] font-medium text-[#8E929F]">
            {s.totalHires || 0} hired from {s.totalApplicants || 0} applicants
          </span>
        </div>

        <div className="hris-glass-card p-5 rounded-[26px] space-y-1.5">
          <div className="flex items-center justify-between text-xs font-bold text-[#646876]">
            <span>Stage SLA Breaches</span>
            <AlertTriangle
              className={`w-4 h-4 ${(s.slaBreaches || 0) > 0 ? "text-rose-600" : "text-emerald-600"}`}
            />
          </div>
          <div
            className={`text-2xl font-black font-mono tabular-nums ${
              (s.slaBreaches || 0) > 0 ? "text-rose-700" : "text-[#121318]"
            }`}
          >
            {s.slaBreaches || 0}
          </div>
          <span className="text-[11px] font-medium text-[#8E929F]">
            Candidates overdue on stage SLA
          </span>
        </div>

        <div className="hris-glass-card p-5 rounded-[26px] space-y-1.5">
          <div className="flex items-center justify-between text-xs font-bold text-[#646876]">
            <span>Silver-Medalist Pool</span>
            <Sparkles className="w-4 h-4 text-sky-600" />
          </div>
          <div className="text-2xl font-black text-sky-700 font-mono tabular-nums">
            {s.talentPoolCount || 0}
          </div>
          <span className="text-[11px] font-medium text-[#8E929F]">
            {s.publishedVacancies || 0} live published vacancies
          </span>
        </div>
      </div>

      {/* Funnel & Source Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 hris-glass-panel p-6 rounded-[28px] space-y-4">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-extrabold text-[#121318] flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-[#F25730]" />
              <span>9-Stage Recruitment Conversion Funnel</span>
            </h4>
            <span className="text-[11px] font-mono text-[#646876]">
              {s.activeEmployeesConverted || 0} Active in ERP
            </span>
          </div>

          <div className="space-y-2.5">
            {(data.funnel || []).map((row: any) => (
              <div key={row.stage} className="space-y-1">
                <div className="flex items-center justify-between text-xs font-bold">
                  <span className="text-[#32353E]">{row.stage}</span>
                  <span className="font-mono text-[#121318] tabular-nums">
                    {row.count} ({row.ratePct}%)
                  </span>
                </div>
                <div className="w-full h-2.5 rounded-full bg-stone-200/70 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#121318] to-emerald-600 transition-all"
                    style={{ width: `${row.count > 0 ? Math.max(6, row.ratePct) : 0}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-5 space-y-5">
          {/* Source-of-Hire */}
          <div className="hris-glass-panel p-6 rounded-[28px] space-y-3">
            <h4 className="text-sm font-extrabold text-[#121318] flex items-center gap-2">
              <Share2 className="w-4 h-4 text-emerald-600" />
              <span>Source-of-Hire &amp; Referrals</span>
            </h4>
            <div className="space-y-2">
              {(data.sources || []).map((src: any) => (
                <div
                  key={src.source}
                  className="p-3 rounded-2xl bg-white/85 border border-stone-200/70 flex items-center justify-between text-xs"
                >
                  <span className="font-bold text-[#32353E]">{src.source}</span>
                  <span className="font-mono font-extrabold text-[#121318] tabular-nums">
                    {src.count} candidates
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Department Quota Utilization */}
          <div className="hris-glass-panel p-6 rounded-[28px] space-y-3">
            <h4 className="text-sm font-extrabold text-[#121318] flex items-center gap-2">
              <Users className="w-4 h-4 text-amber-600" />
              <span>Department Quota Fulfillment</span>
            </h4>
            <div className="space-y-2 max-h-[240px] overflow-y-auto pr-1">
              {(data.departments || []).map((dept: any) => (
                <div
                  key={dept.department}
                  className="p-3 rounded-2xl bg-white/85 border border-stone-200/70 flex items-center justify-between text-xs"
                >
                  <div>
                    <div className="font-extrabold text-[#121318]">{dept.department}</div>
                    <div className="text-[11px] text-[#646876]">
                      {dept.applicants} applicants · {dept.hired} hired
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-xl bg-stone-100 font-mono font-extrabold text-[#121318]">
                    {dept.filledQuota}/{dept.openQuota} Filled
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
