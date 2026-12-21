/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { lazy, Suspense, useEffect } from "react";
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  useLocation,
} from "react-router-dom";
import { MotionConfig, AnimatePresence, motion } from "motion/react";
import Layout from "@/shared/layouts/Layout";
import { ErrorBoundary } from "@/shared/components/ErrorBoundary";
import { Loader } from "@/shared/components/Loader";
import { AuthProvider, useAuth, Role } from "@/shared/contexts/AuthContext";
import { ToastProvider } from "@/shared/contexts/ToastContext";
import { ShareProvider } from "@/shared/contexts/ShareContext";
import { NotificationProvider } from "@/shared/contexts/NotificationContext";
import { LanguageProvider } from "@/shared/contexts/LanguageContext";
import { LenisRootProvider } from "@/shared/contexts/SmoothScrollContext";
import { AttendanceReminder } from "@/shared/components/AttendanceReminder";
import { useOfflineSyncStore } from "@/stores/offlineSyncStore";

// Helper to handle dynamic chunk load retries when Vite updates bundles
function lazyRetry<T extends React.ComponentType<any>>(
  factory: () => Promise<{ default: T }>
) {
  return lazy(async () => {
    let lastError: any = null;
    const retryDelays = [1400, 3200, 6500];

    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
      try {
        return await factory();
      } catch (error: any) {
        lastError = error;
        const msg = String(error?.message || error || "").toLowerCase();
        const isChunkError =
          msg.includes("dynamically imported module") ||
          msg.includes("importing a module script failed") ||
          msg.includes("failed to load module script") ||
          msg.includes("outdated optimize dep") ||
          msg.includes("loading chunk") ||
          msg.includes("rate exceeded") ||
          error?.name === "ChunkLoadError";

        if (isChunkError) {
          if (attempt < retryDelays.length) {
            const jitter = Math.round(Math.random() * 600);
            await new Promise((resolve) => setTimeout(resolve, retryDelays[attempt] + jitter));
            continue;
          }

          // Hard reload at most once per 60s so repeated 429 proxy responses never trigger a reload storm
          try {
            const reloadKey = "chunk_lazy_retry_" + window.location.pathname;
            const lastRetry = sessionStorage.getItem(reloadKey);
            const now = Date.now();
            if (!lastRetry || now - Number(lastRetry) > 60000) {
              sessionStorage.setItem(reloadKey, String(now));
              window.location.reload();
              return new Promise<{ default: T }>(() => {});
            }
          } catch {
            // Avoid blind infinite reload if sessionStorage is unavailable
          }
        }
        throw error;
      }
    }
    throw lastError;
  });
}

// Lazy load pages
const Overview = lazyRetry(() => import("@/features/dashboard/pages/DashboardPage"));
const Quotations = lazyRetry(() => import("@/features/sales/pages/QuotationsPage"));
const DataCenter = lazyRetry(() => import("@/features/admin/pages/DataCenterPage"));
const ShopFloorExecution = lazyRetry(() => import("@/features/production/pages/ShopFloorExecutionPage"));
const ManPower = lazyRetry(() => import("@/features/production/pages/ManPowerPage"));
const MachineFleet = lazyRetry(() => import("@/features/production/pages/MachineFleetPage"));
const Procurement = lazyRetry(() => import("@/features/procurement/pages/ProcurementPage"));
const ProcurementPlan = lazyRetry(() => import("@/features/procurement/pages/ProcurementPlanPage"));
const PpicPlanningHub = lazyRetry(() => import("@/features/ppic/pages/PpicPlanningHubPage"));
const PpicProjectDetail = lazyRetry(() => import("@/features/ppic/pages/PpicProjectDetailPage"));
const Engineering = lazyRetry(() => import("@/features/production/pages/EngineeringPage"));
const BopEngineeringPage = lazyRetry(() => import("@/features/production/pages/BopPage"));
const ProjectDetails = lazyRetry(() => import("@/features/production/pages/ProjectDetailsPage"));
const ShopFloorProjectDetail = lazyRetry(() => import("@/features/production/pages/ShopFloorProjectDetailPage"));
const ShopFloorTerminal = lazyRetry(() => import("@/features/production/pages/terminal/FloorTerminalPage"));
const IncomingMaterial = lazyRetry(() => import("@/features/qc/pages/IncomingMaterialQcPage"));
const ProcessQualityControl = lazyRetry(() => import("@/features/qc/pages/ProcessQualityControlPage"));
const Customers = lazyRetry(() => import("@/features/sales/pages/CustomersPage"));
const Deliveries = lazyRetry(() => import("@/features/sales/pages/DeliveriesPage"));
const Pricing = lazyRetry(() => import("@/features/procurement/pages/PricingPage"));
const Warehouse = lazyRetry(() => import("@/features/inventory/pages/WarehousePage"));
const WarehouseExplorer = lazyRetry(() => import("@/features/inventory/pages/WarehouseExplorerPage"));
const Vendors = lazyRetry(() => import("@/features/procurement/pages/VendorsPage"));
const Logs = lazyRetry(() => import("@/features/admin/pages/LogsPage"));
const Login = lazyRetry(() => import("@/features/auth/pages/LoginPage"));
const Team = lazyRetry(() => import("@/features/workspace/pages/TeamPage"));
const ManageAccounts = lazyRetry(() => import("@/features/admin/pages/AccountsPage"));
const CloudMigrationHub = lazyRetry(() => import("@/features/admin/pages/MigrationHubPage"));
const Workflow = lazyRetry(() => import("@/features/admin/pages/WorkflowPage"));
const Invoices = lazyRetry(() => import("@/features/sales/pages/InvoicesPage"));
const Payables = lazyRetry(() => import("@/features/finance/pages/PayablesPage"));
const Payroll = lazyRetry(() => import("@/features/finance/pages/PayrollPage"));
const Finance = lazyRetry(() => import("@/features/finance/pages/FinancePage"));
const GeneralLedger = lazyRetry(() => import("@/features/finance/pages/GeneralLedgerPage"));
const ReceivablesAging = lazyRetry(() => import("@/features/finance/pages/ReceivablesPage"));
const CashflowForecasting = lazyRetry(() => import("@/features/finance/pages/CashflowPage"));
const BookClosing = lazyRetry(() => import("@/features/finance/pages/BookClosingPage"));
const ImportData = lazyRetry(() => import("@/features/admin/pages/ImportDataPage"));
const HumanResource = lazyRetry(() => import("@/features/hris/pages/HrPortalPage"));
const EmployeeSelfService = lazyRetry(
  () => import("@/features/hris/pages/SelfServicePage"),
);
const PublicHome = lazyRetry(() => import("@/features/public/pages/LandingPage"));
const Careers = lazyRetry(() => import("@/features/public/pages/CareersPage"));
const Shop = lazyRetry(() => import("@/features/public/pages/StorefrontPage"));
const ShopOAuthCallback = lazyRetry(() => import("@/features/public/pages/ShopOAuthCallbackPage"));
const ShopManagement = lazyRetry(() => import("@/features/sales/pages/ShopAdminPage"));
const PotentialCustomers = lazyRetry(() => import("@/features/sales/pages/LeadsPage"));
const HrLogin = lazyRetry(() => import("@/features/auth/pages/HrLoginPage"));
const NotFound = lazyRetry(() => import("@/features/public/pages/NotFoundPage"));
const GeneralRequest = lazyRetry(() => import("@/features/production/pages/GeneralRequestPage"));
const Operational = lazyRetry(() => import("@/features/hris/pages/HrOperationalPage"));
const DocumentWorkspace = lazyRetry(() => import("@/features/workspace/pages/DocumentWorkspacePage").then(m => ({ default: m.DocumentWorkspace })));
const StampIt = lazyRetry(() => import("@/features/workspace/pages/StampItPage"));
const PublicCmsAdmin = lazyRetry(() => import("@/features/admin/pages/PublicCmsAdminPage"));

import HrLayout from "@/shared/layouts/HrLayout";
import { Action, hasGodMode, hasPermission } from "./utils/permissions";

function ProtectedRoute({
  children,
  requiredAction,
  allowedRoles,
  fcOnly,
  allowCrossDepartmentPreview,
}: {
  children: React.ReactNode;
  requiredAction?: Action;
  allowedRoles?: string[];
  fcOnly?: boolean;
  allowCrossDepartmentPreview?: boolean;
}) {
  const { user, isAuthChecking } = useAuth();
  const location = useLocation();

  if (isAuthChecking) {
    return <Loader fullScreen text="Verifying Session..." />;
  }

  if (!user) return <Navigate to="/login" replace />;

  if (String(user.role || "").trim().toUpperCase() === "OPERATOR") {
    return <Navigate to="/login" replace />;
  }

  if (hasGodMode(user)) return <>{children}</>;

  if (fcOnly) {
    if (user.role !== "FC" && !hasGodMode(user)) {
      return <Navigate to="/erp" replace />;
    }
  }

  // Cross-department preview bypass:
  // If the user arrived via a message/preview link (e.g. ?highlight=..., ?tab=ntp&ntp_id=..., ?open_ntp=..., ?preview=..., ?id=...)
  // and allowCrossDepartmentPreview is enabled for this route, allow read-only access.
  if (allowCrossDepartmentPreview) {
    const searchParams = new URLSearchParams(location.search);
    const isDocPreviewLink =
      searchParams.has("highlight") ||
      searchParams.has("ntp_id") ||
      searchParams.has("open_ntp") ||
      searchParams.has("preview") ||
      searchParams.has("doc_id") ||
      searchParams.has("id");

    if (isDocPreviewLink) {
      return <>{children}</>;
    }
  }

  if (allowedRoles && allowedRoles.length > 0) {
    const roleUpper = String(user.role || "").trim().toUpperCase();
    if (!allowedRoles.includes(roleUpper)) {
      return <Navigate to="/erp" replace />;
    }
  }

  if (requiredAction) {
    if (!hasPermission(user, requiredAction)) {
      if (user.role === "PRODUCTION") {
        return <Navigate to="/production" replace />;
      }
      return <Navigate to="/erp" replace />;
    }
  }

  return <>{children}</>;
}

function PageWrapper({
  children,
  fullHeight = false,
}: {
  children: React.ReactNode;
  fullHeight?: boolean;
}) {
  return (
    <motion.div
      layout={false}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: "easeOut" }}
      className={
        fullHeight ? "w-full flex-1 min-h-0 flex flex-col h-full" : "w-full"
      }
    >
      {children}
    </motion.div>
  );
}

function AnimatedRoutes() {
  const location = useLocation();
  const { user, isAuthChecking } = useAuth();

  const isPublicOrAuthRoute = [
    "/",
    "/careers",
    "/shop",
    "/shop/auth-callback",
    "/login",
    "/hr-login",
  ].includes(location.pathname);
  const isHrRoute =
    location.pathname === "/hr" ||
    location.pathname.startsWith("/hr/") ||
    location.pathname === "/hris" ||
    location.pathname.startsWith("/hris/");
  const shellKey = isPublicOrAuthRoute
    ? location.pathname
    : isHrRoute
      ? "hr-shell"
      : "erp-shell";

  return (
    <LenisRootProvider
      active={isPublicOrAuthRoute}
      routeKey={location.pathname}
    >
      <AnimatePresence mode="wait">
        <Routes location={location} key={shellKey}>
        {/* Unauthenticated / Public Routes */}
        <Route
          path="/"
          element={
            <Suspense fallback={<Loader fullScreen text="Loading..." />}>
              <PageWrapper>
                <PublicHome />
              </PageWrapper>
            </Suspense>
          }
        />
        <Route
          path="/careers"
          element={
            <Suspense fallback={<Loader fullScreen text="Loading..." />}>
              <PageWrapper>
                <Careers />
              </PageWrapper>
            </Suspense>
          }
        />
        <Route
          path="/shop"
          element={
            <Suspense fallback={<Loader fullScreen text="Loading Shop..." />}>
              <PageWrapper>
                <Shop />
              </PageWrapper>
            </Suspense>
          }
        />
        <Route
          path="/shop/auth-callback"
          element={
            <Suspense fallback={<Loader fullScreen text="Verifying Sign-In..." />}>
              <ShopOAuthCallback />
            </Suspense>
          }
        />
        <Route
          path="/login"
          element={
            isAuthChecking ? (
              <Loader fullScreen text="Verifying Session..." />
            ) : user ? (
              <Navigate to="/erp" replace />
            ) : (
              <Suspense
                fallback={<Loader fullScreen text="Loading Session..." />}
              >
                <PageWrapper>
                  <Login />
                </PageWrapper>
              </Suspense>
            )
          }
        />
        <Route
          path="/hr-login"
          element={
            isAuthChecking ? (
              <Loader fullScreen text="Verifying HR Session..." />
            ) : user ? (
              <Navigate to="/hr" replace />
            ) : (
              <Suspense
                fallback={<Loader fullScreen text="Loading HR Session..." />}
              >
                <PageWrapper>
                  <HrLogin />
                </PageWrapper>
              </Suspense>
            )
          }
        />

        {/* Standalone Protected HR Portal */}
        <Route
          path="/hr"
          element={
            isAuthChecking ? (
              <Loader fullScreen text="Verifying HR Session..." />
            ) : !user ? (
              <Navigate to="/hr-login" replace />
            ) : user.role !== "HR" && !hasGodMode(user) ? (
              <Navigate to="/erp" replace />
            ) : (
              <HrLayout>
                <ErrorBoundary>
                  <Suspense fallback={<Loader text="Loading HR Portal..." />}>
                    <PageWrapper>
                      <HumanResource />
                    </PageWrapper>
                  </Suspense>
                </ErrorBoundary>
              </HrLayout>
            )
          }
        />
        <Route
          path="/hr/*"
          element={
            isAuthChecking ? (
              <Loader fullScreen text="Verifying HR Session..." />
            ) : !user ? (
              <Navigate to="/hr-login" replace />
            ) : user.role !== "HR" && !hasGodMode(user) ? (
              <Navigate to="/erp" replace />
            ) : (
              <HrLayout>
                <ErrorBoundary>
                  <Suspense fallback={<Loader text="Loading HR Portal..." />}>
                    <PageWrapper>
                      <HumanResource />
                    </PageWrapper>
                  </Suspense>
                </ErrorBoundary>
              </HrLayout>
            )
          }
        />
        <Route path="/hris" element={<Navigate to="/hr" replace />} />
        <Route path="/hris/*" element={<Navigate to="/hr" replace />} />

        {/* Protected ERP Paths */}
        <Route
          path="/*"
          element={
            isAuthChecking ? (
              <Loader fullScreen text="Verifying Session..." />
            ) : !user ? (
              <Navigate to="/login" replace />
            ) : (
              <Layout>
                <ErrorBoundary>
                  <Suspense fallback={<Loader text="Loading Module..." />}>
                    <AnimatePresence mode="sync" initial={false}>
                      <Routes location={location} key={location.pathname}>
                      <Route
                        path="/erp"
                        element={
                          <PageWrapper>
                            <Overview />
                          </PageWrapper>
                        }
                      />
                      <Route
                        path="/ess"
                        element={
                          <PageWrapper>
                            <EmployeeSelfService />
                          </PageWrapper>
                        }
                      />
                      <Route
                        path="/quotations"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_QUOTATIONS}
                            allowedRoles={["SALES"]}
                            allowCrossDepartmentPreview
                          >
                            <PageWrapper>
                              <Quotations />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/shop-management"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_QUOTATIONS}
                            allowedRoles={["SALES"]}
                          >
                            <PageWrapper>
                              <ShopManagement />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/potential-customers"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_QUOTATIONS}
                            allowedRoles={["SALES"]}
                          >
                            <PageWrapper>
                              <PotentialCustomers />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/data-center"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_MASTER_DATA}
                          >
                            <PageWrapper>
                              <DataCenter />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/import"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_MASTER_DATA}
                          >
                            <PageWrapper>
                              <ImportData />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/ppic"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.PLAN_PRODUCTION_MRP}
                            allowedRoles={["PPIC"]}
                          >
                            <PageWrapper>
                              <PpicPlanningHub />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/ppic/setup-master"
                        element={<Navigate to="/ppic" replace />}
                      />
                      <Route
                        path="/ppic/projects/:id"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.PLAN_PRODUCTION_MRP}
                            allowedRoles={["PPIC"]}
                          >
                            <PageWrapper>
                              <PpicProjectDetail />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/ppic/setup-master/:id"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.PLAN_PRODUCTION_MRP}
                            allowedRoles={["PPIC"]}
                          >
                            <PageWrapper>
                              <PpicProjectDetail />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/ppic/material-allocations"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.PLAN_PRODUCTION_MRP}
                            allowedRoles={["PPIC"]}
                          >
                            <Navigate to="/ppic?tab=allocations" replace />
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/production"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_PRODUCTION}
                            allowedRoles={["PRODUCTION"]}
                          >
                            <PageWrapper>
                              <ShopFloorExecution />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/production/manpower"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_PRODUCTION}
                            allowedRoles={["PRODUCTION"]}
                          >
                            <PageWrapper>
                              <ManPower />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/production/machines"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_PRODUCTION}
                            allowedRoles={["PRODUCTION", "ENGINEERING"]}
                          >
                            <PageWrapper>
                              <MachineFleet />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/production/project/:id"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_PRODUCTION}
                            allowedRoles={["PRODUCTION"]}
                          >
                            <PageWrapper>
                              <ShopFloorProjectDetail />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/production/projects/:id"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_PRODUCTION}
                            allowedRoles={["PRODUCTION"]}
                          >
                            <PageWrapper>
                              <ShopFloorProjectDetail />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/qc/incoming-material"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.INSPECT_QC}
                            allowedRoles={["QA_QC"]}
                          >
                            <PageWrapper>
                              <IncomingMaterial />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/qc/process-inspection"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.INSPECT_QC}
                            allowedRoles={["QA_QC"]}
                          >
                            <PageWrapper>
                              <ProcessQualityControl />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/shopfloor"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_PRODUCTION}
                            allowedRoles={["PRODUCTION"]}
                          >
                            <PageWrapper>
                              <ShopFloorTerminal />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/project/:id"
                        element={
                          <PageWrapper>
                            <ProjectDetails />
                          </PageWrapper>
                        }
                      />
                      <Route
                        path="/procurement"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_PROCUREMENT}
                            allowedRoles={["PURCHASING"]}
                            allowCrossDepartmentPreview
                          >
                            <PageWrapper>
                              <Procurement />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/procurement-plan"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.PLAN_PRODUCTION_MRP}
                            allowedRoles={["PPIC"]}
                          >
                            <PageWrapper>
                              <ProcurementPlan />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/engineering"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_BOM}
                            allowedRoles={["ENGINEERING"]}
                            allowCrossDepartmentPreview
                          >
                            <PageWrapper>
                              <Engineering />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/engineering/bop"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_BOM}
                            allowedRoles={["ENGINEERING"]}
                          >
                            <PageWrapper>
                              <BopEngineeringPage />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/engineering/bop/:id"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_BOM}
                            allowedRoles={["ENGINEERING"]}
                          >
                            <PageWrapper>
                              <BopEngineeringPage />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/projects/:id"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_BOM}
                            allowedRoles={["ENGINEERING", "PPIC"]}
                          >
                            <PageWrapper>
                              <BopEngineeringPage />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />

                      <Route
                        path="/requests"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_DESIGN_REQUESTS}
                            allowedRoles={["PPIC"]}
                          >
                            <Navigate to="/procurement-plan?tab=pr-registry" replace />
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/general-requests"
                        element={
                          <PageWrapper>
                            <GeneralRequest />
                          </PageWrapper>
                        }
                      />
                      <Route
                        path="/operational"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_OPERATIONAL_OPEX}
                            allowedRoles={["HR", "FINANCE", "FC", "ADMIN", "SUPERADMIN", "SUPER_ADMIN", "BOD", "DIRECTOR", "GOD_MODE"]}
                          >
                            <PageWrapper>
                              <Operational />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/document-workspace"
                        element={
                          <PageWrapper>
                            <DocumentWorkspace />
                          </PageWrapper>
                        }
                      />
                      <Route
                        path="/stamp-it"
                        element={
                          <PageWrapper fullHeight>
                            <StampIt />
                          </PageWrapper>
                        }
                      />
                      <Route
                        path="/pricing"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_PRICING}
                            allowedRoles={["PURCHASING"]}
                          >
                            <PageWrapper>
                              <Pricing />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/warehouse"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_WAREHOUSE}
                          >
                            <PageWrapper>
                              <Warehouse />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/warehouse/explorer"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_WAREHOUSE}
                            allowedRoles={["WAREHOUSE", "QA_QC", "FC", "ADMIN"]}
                          >
                            <PageWrapper>
                              <WarehouseExplorer />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/customers"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_CUSTOMERS}
                            allowedRoles={["SALES"]}
                          >
                            <PageWrapper>
                              <Customers />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/deliveries"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_DELIVERIES}
                            allowedRoles={["SALES"]}
                          >
                            <PageWrapper>
                              <Deliveries />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/invoices"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_INVOICES}
                            allowedRoles={["FINANCE"]}
                            allowCrossDepartmentPreview
                          >
                            <PageWrapper>
                              <Invoices />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/payables"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_FINANCE}
                            allowedRoles={["FINANCE"]}
                          >
                            <PageWrapper>
                              <Payables />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/payroll"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_FINANCE}
                            allowedRoles={["FINANCE"]}
                          >
                            <PageWrapper>
                              <Payroll />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/finance"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_FINANCE}
                            allowedRoles={["FINANCE"]}
                          >
                            <PageWrapper>
                              <Finance />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/general-ledger"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_FINANCE}
                            allowedRoles={["FINANCE"]}
                          >
                            <PageWrapper>
                              <GeneralLedger />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/book-closing"
                        element={
                          <ProtectedRoute
                            allowedRoles={["FINANCE", "HR", "WAREHOUSE", "FC", "BOD", "DIRECTOR"]}
                          >
                            <PageWrapper>
                              <BookClosing />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/ar-aging"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_FINANCE}
                            allowedRoles={["FINANCE"]}
                          >
                            <PageWrapper>
                              <ReceivablesAging />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/cashflow-forecast"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_FINANCE}
                            allowedRoles={["FINANCE"]}
                          >
                            <PageWrapper>
                              <CashflowForecasting />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/vendors"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_VENDORS}
                            allowedRoles={["PURCHASING"]}
                          >
                            <PageWrapper>
                              <Vendors />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/team"
                        element={
                          <PageWrapper>
                            <Team />
                          </PageWrapper>
                        }
                      />
                      <Route
                        path="/team/meet/:roomCode"
                        element={
                          <PageWrapper>
                            <Team />
                          </PageWrapper>
                        }
                      />
                      <Route
                        path="/forum"
                        element={
                          <PageWrapper>
                            <Team />
                          </PageWrapper>
                        }
                      />
                      <Route
                        path="/logs"
                        element={
                          <ProtectedRoute fcOnly>
                            <PageWrapper>
                              <Logs />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/workflow"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.VIEW_WORKFLOW_QUEUE}
                          >
                            <PageWrapper>
                              <Workflow />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/manage-accounts"
                        element={
                          <ProtectedRoute
                            requiredAction={Action.MANAGE_ACCOUNTS}
                          >
                            <PageWrapper>
                              <ManageAccounts />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/cloud-migration"
                        element={
                          <ProtectedRoute fcOnly>
                            <PageWrapper>
                              <CloudMigrationHub />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/migration"
                        element={
                          <ProtectedRoute fcOnly>
                            <PageWrapper>
                              <CloudMigrationHub />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="/cms-public"
                        element={
                          <ProtectedRoute
                            allowedRoles={["FC", "ADMIN", "SALES", "HR", "GOD_MODE"]}
                          >
                            <PageWrapper>
                              <PublicCmsAdmin />
                            </PageWrapper>
                          </ProtectedRoute>
                        }
                      />
                      <Route
                        path="*"
                        element={
                          <PageWrapper>
                            <NotFound />
                          </PageWrapper>
                        }
                      />
                      </Routes>
                    </AnimatePresence>
                  </Suspense>
                </ErrorBoundary>
              </Layout>
            )
          }
        />
      </Routes>
    </AnimatePresence>
    </LenisRootProvider>
  );
}

function IdleRoutePrefetcher() {
  const location = useLocation();
  const { user } = useAuth();

  useEffect(() => {
    if (!user || typeof window === "undefined") return;
    const prefetched = new Set<string>();
    const path = location.pathname;

    const scheduleIdle = (fn: () => void): (() => void) => {
      const w = window as any;
      if (typeof w.requestIdleCallback === "function") {
        const id = w.requestIdleCallback(fn, { timeout: 2500 });
        return () => w.cancelIdleCallback?.(id);
      }
      const id = window.setTimeout(fn, 1200);
      return () => window.clearTimeout(id);
    };

    const runPrefetch = (key: string, loader: () => Promise<any>) => {
      if (prefetched.has(key)) return;
      prefetched.add(key);
      loader().catch(() => {});
    };

    return scheduleIdle(() => {
      if (path === "/erp" || path === "/overview") {
        runPrefetch("warehouse", () => import("@/features/inventory/pages/WarehousePage"));
        runPrefetch("procurement-plan", () => import("@/features/procurement/pages/ProcurementPlanPage"));
        runPrefetch("finance", () => import("@/features/finance/pages/FinancePage"));
        runPrefetch("stamp", () => import("@/features/workspace/pages/StampItPage"));
      } else if (path.startsWith("/procurement")) {
        runPrefetch("procurement-plan", () => import("@/features/procurement/pages/ProcurementPlanPage"));
        runPrefetch("vendors", () => import("@/features/procurement/pages/VendorsPage"));
      } else if (path.startsWith("/production")) {
        runPrefetch("bop", () => import("@/features/production/pages/BopPage"));
        runPrefetch("ppic", () => import("@/features/ppic/pages/PpicPlanningHubPage"));
      } else if (path.startsWith("/workspace")) {
        runPrefetch("stamp", () => import("@/features/workspace/pages/StampItPage"));
      }
    });
  }, [location.pathname, user]);

  return null;
}

function PageTitleManager() {
  const location = useLocation();

  useEffect(() => {
    const { pathname } = location;

    // Public routes: /, /login, /hr-login, /careers, /careers/*, /shop, /shop/*
    if (
      pathname === "/" ||
      pathname === "/login" ||
      pathname === "/hr-login" ||
      pathname === "/careers" ||
      pathname.startsWith("/careers/") ||
      pathname === "/shop" ||
      pathname.startsWith("/shop/")
    ) {
      document.title = "Paving Joss";
      return;
    }

    // HRIS routes: /hr, /hr/*, /ess, /ess/*
    if (
      pathname === "/hr" ||
      pathname.startsWith("/hr/") ||
      pathname === "/ess" ||
      pathname.startsWith("/ess/")
    ) {
      document.title = "HRIS - Paving Joss";
      return;
    }

    // ERP routes: all other internal operations (/erp, /quotations, /production, /warehouse, etc.)
    document.title = "ERP - Paving Joss";
  }, [location.pathname]);

  return null;
}

function OfflineSyncManager() {
  const { loadQueue, setOfflineStatus } = useOfflineSyncStore();
  
  useEffect(() => {
    loadQueue();
    const handleOnline = () => setOfflineStatus(false);
    const handleOffline = () => setOfflineStatus(true);
    
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [loadQueue, setOfflineStatus]);
  
  return null;
}

import { MobileMonitoringProvider } from "@/shared/contexts/MonitoringContext";
import { ThemeProvider } from "@/shared/contexts/ThemeContext";
import {
  MeetingSessionProvider,
  FloatingMeetingHost,
} from "@/shared/contexts/MeetingSessionContext";
import { MusicPlayerProvider } from "@/shared/contexts/MusicPlayerContext";
import { GlobalMusicMiniBar } from "@/features/workspace/components/music/GlobalMusicMiniBar";
import { UserProfileHost } from "@/features/auth/components/UserProfileHost";

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <LanguageProvider>
          <NotificationProvider>
            <ToastProvider>
              <MotionConfig
                reducedMotion="user"
                transition={{ duration: 0.2, ease: "easeOut" }}
              >
                <BrowserRouter>
                  <ThemeProvider>
                    <MobileMonitoringProvider>
                      <MeetingSessionProvider>
                        <MusicPlayerProvider>
                          <ShareProvider>
                            <PageTitleManager />
                            <IdleRoutePrefetcher />
                            <OfflineSyncManager />
                            <AnimatedRoutes />
                            <AttendanceReminder />
                            <FloatingMeetingHost />
                            <GlobalMusicMiniBar />
                            <UserProfileHost />
                          </ShareProvider>
                        </MusicPlayerProvider>
                      </MeetingSessionProvider>
                    </MobileMonitoringProvider>
                  </ThemeProvider>
                </BrowserRouter>
              </MotionConfig>
            </ToastProvider>
          </NotificationProvider>
        </LanguageProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
