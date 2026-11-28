const NON_MFG_IDS = new Set(["CONSUMABLE", "TRANSPORTATION", "OTHERS", "GENERAL"]);

const NON_MFG_CATEGORIES = new Set([
  "NON_PROJECT",
  "CONSUMABLE",
  "TRANSPORTATION",
  "OTHERS",
  "OTHER_PROCUREMENT",
  "GENERAL",
  "GENERAL_PROCUREMENT",
  "GENERAL_PURCHASE",
  "SOFTWARE_LICENSE",
  "OFFICE_SUPPLIES",
  "MARKETING_EVENT",
  "CONSULTING_SERVICE",
  "INFRASTRUCTURE",
]);

/**
 * Determines whether a project record represents an internal/non-manufacturing
 * overhead category that does not go through PPIC / Shop Floor routing.
 */
export function isNonMfgProject(project: any): boolean {
  if (!project) return false;
  const idStr = String(project.id || project.code || "").trim().toUpperCase();
  const nameStr = String(project.name || "").trim().toUpperCase();
  if (
    NON_MFG_IDS.has(idStr) ||
    NON_MFG_IDS.has(nameStr) ||
    nameStr.includes("CONSUMABLE") ||
    nameStr.includes("TRANSPORTATION") ||
    nameStr.includes("OTHER PROCUREMENT") ||
    nameStr.includes("GENERAL PROCUREMENT") ||
    String(project.status || "").toUpperCase() === "INTERNAL_OVERHEAD"
  ) {
    return true;
  }

  return (
    NON_MFG_CATEGORIES.has(String(project.project_category || "").toUpperCase()) ||
    NON_MFG_CATEGORIES.has(String(project.type || "").toUpperCase())
  );
}
