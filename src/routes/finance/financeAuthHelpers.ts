import { normalizeDepartmentToRole } from "../../constants/rbac.ts";

const EXEC_ROLES_SET = new Set(["FC", "BOD", "DIRECTOR", "ADMIN", "SUPERADMIN", "SUPER_ADMIN", "GOD_MODE"]);

export function isExecutiveActor(req: any): boolean {
  const role = (req.userRole || req.user?.role || "").toString().trim().toUpperCase();
  const level = (req.userLevel || req.user?.level || "").toString().trim().toUpperCase();
  return EXEC_ROLES_SET.has(role) || level === "SUPER_ADMIN";
}

export function requireFinanceManager(req: any, res: any): boolean {
  const role = (req.userRole || req.user?.role || "").toString().trim().toUpperCase();
  const level = (req.userLevel || req.user?.level || "").toString().trim().toUpperCase();
  if (isExecutiveActor(req)) return true;
  if (role === "FINANCE" && level === "MANAGER") return true;
  res.status(403).json({
    error: "Access denied: This operation requires Finance Manager or Full Control authorization.",
  });
  return false;
}

export function requireOperationalAuthAccess(req: any, res: any): boolean {
  const role = (req.userRole || req.user?.role || "").toString().trim().toUpperCase();
  const level = (req.userLevel || req.user?.level || "").toString().trim().toUpperCase();
  if (isExecutiveActor(req)) return true;
  if (role === "HR" && (level === "SUPERVISOR" || level === "MANAGER")) {
    return true;
  }
  res.status(403).json({
    error: "Access denied: Departmental authorization requires HR Supervisor or HR Manager privileges.",
  });
  return false;
}
