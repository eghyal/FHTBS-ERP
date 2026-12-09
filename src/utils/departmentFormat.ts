export const ROLE_DISPLAY_MAP: Record<string, string> = {
  PRODUCTION: "Production",
  PRODUKSI: "Production",
  ENGINEERING: "Engineering",
  RND: "Engineering",
  RND_LAB: "Engineering",
  QA_QC: "QA & QC",
  QC_QA: "QA & QC",
  QC: "QA & QC",
  QA: "QA & QC",
  HR: "HR",
  GA: "HR",
  GA_UMUM: "HR",
  WAREHOUSE: "Warehouse",
  LOGISTIC: "Warehouse",
  LOGISTICS: "Warehouse",
  PURCHASING: "Purchasing",
  PROCUREMENT: "Purchasing",
  FINANCE: "Finance",
  ACCOUNTING: "Finance",
  SALES: "Sales",
  COMMERCIAL: "Sales",
  PPIC: "PPIC",
  FC: "FC",
  BOD: "BOD",
  DIRECTOR: "Director",
  ADMIN: "Admin",
  SUPERADMIN: "Admin",
  SUPER_ADMIN: "Admin",
  GOD_MODE: "FC",
  OPERATOR: "Operator",
  STAFF: "Staff",
};

export const LEVEL_DISPLAY_MAP: Record<string, string> = {
  MANAGER: "Manager",
  SUPERVISOR: "Supervisor",
  STAFF: "Staff",
  DIRECTOR: "Director",
  SUPER_ADMIN: "Admin",
  LEAD: "Lead",
  OPERATOR: "Operator",
};

export const PRESERVED_ACRONYMS = new Set([
  "FC",
  "HR",
  "PPIC",
  "BOD",
  "QC",
  "QA",
  "IT",
  "GA",
  "PO",
  "PR",
  "GRN",
  "BOP",
  "BOM",
  "NDP",
  "NTP",
]);

export function toDepartmentTitleCase(raw: string): string {
  return raw
    .replace(/[_-]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      if (word === "&") return "&";
      const upper = word.toUpperCase();
      if (PRESERVED_ACRONYMS.has(upper)) return upper;
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(" ");
}

export function formatDepartmentLevel(
  role?: string | null,
  level?: string | null,
): string {
  const cleanRole = String(role || "").trim();
  const cleanLevel = String(level || "").trim();
  const roleKey = cleanRole.toUpperCase();
  const levelKey = cleanLevel.toUpperCase();

  const deptLabel = cleanRole
    ? ROLE_DISPLAY_MAP[roleKey] || toDepartmentTitleCase(cleanRole)
    : "Staff";
  const levelLabel = cleanLevel
    ? LEVEL_DISPLAY_MAP[levelKey] || toDepartmentTitleCase(cleanLevel)
    : "";

  if (!levelLabel) return deptLabel;
  if (deptLabel.toLowerCase() === levelLabel.toLowerCase()) return deptLabel;
  if (deptLabel.toLowerCase().endsWith(levelLabel.toLowerCase())) return deptLabel;
  return `${deptLabel} ${levelLabel}`;
}

export function normalizeDepartmentTitle(rawTitle?: string | null): string {
  const clean = String(rawTitle || "").trim();
  if (!clean) return "Staff";
  // Handle patterns like "Engineering · Manager" or "ENGINEERING_MANAGER"
  return toDepartmentTitleCase(clean.replace(/[·•|]/g, " "));
}
