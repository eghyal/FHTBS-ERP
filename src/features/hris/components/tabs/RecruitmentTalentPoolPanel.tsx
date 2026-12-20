import React, { useEffect, useMemo, useState } from "react";
import {
  Search,
  Sparkles,
  UserCheck,
  Mail,
  Phone,
  Award,
  Send,
  Tag,
} from "lucide-react";
import { apiFetch } from "@/utils/api";
import { Button } from "@/shared/ui/Button";

interface RecruitmentTalentPoolPanelProps {
  jobs: any[];
  currentUser: any;
  canInvite: boolean;
  showToast: (msg: string, type?: "success" | "error" | "info") => void;
  onInvited: () => void;
}

export const RecruitmentTalentPoolPanel: React.FC<RecruitmentTalentPoolPanelProps> = ({
  jobs,
  currentUser,
  canInvite,
  showToast,
  onInvited,
}) => {
  const [pool, setPool] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [targetJobById, setTargetJobById] = useState<Record<string, string>>({});
  const [invitingId, setInvitingId] = useState<string | null>(null);

  const openJobs = useMemo(
    () =>
      (jobs || []).filter((j) => {
        const st = String(j.status || "").toUpperCase();
        return st === "PUBLISHED" || st === "OPEN";
      }),
    [jobs],
  );

  const loadPool = async () => {
    setLoading(true);
    try {
      const res = await apiFetch("/api/hr/talent-pool", { skipCache: true }, currentUser?.username);
      if (res.ok && Array.isArray(res.data)) {
        setPool(res.data);
      }
    } catch {
      showToast("Failed to load Talent Pool", "error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPool();
  }, []);

  const parseTags = (raw: any): string[] => {
    if (Array.isArray(raw)) return raw;
    try {
      const parsed = JSON.parse(raw || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return String(raw || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    }
  };

  const filteredPool = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return pool;
    return pool.filter((item) => {
      const tags = parseTags(item.skill_tags).join(" ").toLowerCase();
      return (
        String(item.name || "").toLowerCase().includes(q) ||
        String(item.job_title || "").toLowerCase().includes(q) ||
        String(item.experience || "").toLowerCase().includes(q) ||
        tags.includes(q)
      );
    });
  }, [pool, searchQuery]);

  const handleInvite = async (candidate: any) => {
    const targetJobId = targetJobById[candidate.id] || openJobs[0]?.id;
    if (!targetJobId) {
      showToast("No published vacancy available to invite candidate", "error");
      return;
    }
    setInvitingId(candidate.id);
    try {
      const res = await apiFetch(
        `/api/hr/talent-pool/${candidate.id}/invite`,
        {
          method: "POST",
          body: JSON.stringify({ target_job_id: targetJobId }),
        },
        currentUser?.username,
      );
      if (res.ok) {
        showToast(`Invited ${candidate.name} to selected vacancy as SHORTLISTED`, "success");
        onInvited();
      } else {
        showToast(res.error || "Failed to invite candidate", "error");
      }
    } catch {
      showToast("Error inviting candidate", "error");
    } finally {
      setInvitingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="hris-glass-panel p-5 rounded-[28px] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-sky-50 text-sky-700 border border-sky-200 flex items-center justify-center shrink-0">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-extrabold text-[#121318]">
              Silver-Medalist Talent Pool ({filteredPool.length})
            </h3>
            <p className="text-[11px] font-medium text-[#8E929F]">
              Re-engage past candidates with verified scores and skill tags directly into new vacancies.
            </p>
          </div>
        </div>

        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-[#8E929F] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter by skill tag, name, or previous role..."
            className="w-full h-10 pl-10 pr-4 bg-white border border-stone-200 rounded-2xl text-xs font-bold text-[#121318] outline-none"
          />
        </div>
      </div>

      {loading ? (
        <div className="hris-glass-panel p-10 rounded-[28px] text-center text-xs font-bold text-[#646876]">
          Loading Talent Pool profiles...
        </div>
      ) : filteredPool.length === 0 ? (
        <div className="hris-glass-panel p-12 rounded-[28px] text-center space-y-2">
          <UserCheck className="w-8 h-8 text-stone-300 mx-auto" />
          <p className="text-xs font-bold text-[#646876]">
            No archived or silver-medalist profiles match your search.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredPool.map((item) => {
            const tags = parseTags(item.skill_tags);
            const rawScore = Number(item.interview_overall_score || 0);
            const scoreFive = rawScore > 5 ? Number((rawScore / 20).toFixed(1)) : rawScore;
            return (
              <div
                key={item.id}
                className="hris-glass-card p-5 rounded-[26px] flex flex-col justify-between space-y-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h4 className="text-sm font-extrabold text-[#121318] truncate">
                        {item.name}
                      </h4>
                      <p className="text-[11px] font-bold text-emerald-700 truncate">
                        Prev: {item.job_title || "Applicant"} ({item.job_department || "-"})
                      </p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase border shrink-0 ${
                        item.talent_pool_status === "POOL_ACTIVE"
                          ? "bg-sky-50 text-sky-800 border-sky-200"
                          : "bg-stone-100 text-stone-700 border-stone-200"
                      }`}
                    >
                      {item.talent_pool_status === "POOL_ACTIVE" ? "Pool Star" : item.status}
                    </span>
                  </div>

                  {scoreFive > 0 && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-extrabold">
                      <Award className="w-3 h-3" />
                      Prior Score: {scoreFive.toFixed(1)}/5.0
                    </span>
                  )}

                  {tags.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {tags.map((t, i) => (
                        <span
                          key={i}
                          className="px-2 py-0.5 rounded-lg bg-stone-100 text-stone-700 border border-stone-200 text-[10px] font-bold inline-flex items-center gap-1"
                        >
                          <Tag className="w-2.5 h-2.5" />
                          {t}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="text-[11px] text-[#646876] space-y-1 pt-1">
                    <div className="flex items-center gap-1.5 truncate">
                      <Mail className="w-3 h-3 shrink-0" />
                      <span className="truncate">{item.email}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Phone className="w-3 h-3 shrink-0" />
                      <span>{item.phone}</span>
                    </div>
                  </div>
                </div>

                {canInvite && (
                  <div className="pt-3 border-t border-stone-200/60 space-y-2">
                    <select
                      value={targetJobById[item.id] || openJobs[0]?.id || ""}
                      onChange={(e) =>
                        setTargetJobById((prev) => ({
                          ...prev,
                          [item.id]: e.target.value,
                        }))
                      }
                      className="w-full h-9 px-2.5 rounded-xl bg-white border border-stone-200 text-[11px] font-bold text-[#121318] outline-none"
                    >
                      {openJobs.length === 0 ? (
                        <option value="">No live vacancy open</option>
                      ) : (
                        openJobs.map((j) => (
                          <option key={j.id} value={j.id}>
                            {j.title} ({j.department})
                          </option>
                        ))
                      )}
                    </select>
                    <Button
                      type="button"
                      size="sm"
                      variant="primary"
                      isLoading={invitingId === item.id}
                      disabled={openJobs.length === 0}
                      onClick={() => handleInvite(item)}
                      leftIcon={<Send className="w-3.5 h-3.5" />}
                      className="w-full"
                    >
                      Invite to Vacancy (Shortlist)
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
