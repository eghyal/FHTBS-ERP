import { resetFactoryData, resetHrData, getDbResetEpoch } from "../db/database.ts";
import {
  clearAllCloudData,
  clearHrCloudData,
  purgeNonCoreUserProfilesAll,
} from "../db/cloudSync.ts";
import { Router } from "express";
import db from "../db/database.ts";
import { requireRole, getActor } from "../middleware/auth.ts";
import { cacheService } from "../services/cacheService.ts";
import { logAudit } from "../utils/audit.ts";
import bcrypt from "bcrypt";
import crypto from "crypto";

export const router = Router();

    router.post("/api/admin/reset-factory", requireRole(["FC"]), async (req, res) => {
      try {
        resetFactoryData();
        cacheService.clear();
        await clearAllCloudData();
        res.json({
          success: true,
          dbResetEpoch: getDbResetEpoch(),
          message:
            "System reset to factory defaults successfully. Please logout and login again.",
        });
      } catch (error) {
        console.error("Factory Reset Error:", error);
        res.status(500).json({ error: "Failed to perform factory reset" });
      }
    });

    router.post("/api/admin/purge-non-core-users", requireRole(["FC"]), async (req, res) => {
      try {
        const result = await purgeNonCoreUserProfilesAll();
        cacheService.clear();
        logAudit(
          getActor(req),
          "PURGE_NON_CORE_USER_PROFILES",
          "SYSTEM",
          "USERS",
          `Purged non-core/manpower/tester user profiles locally and from Cloud SSOT (remaining: ${result.remainingLocalUsers.map((u) => u.username).join(", ")})`,
        );
        res.json({
          success: true,
          ...result,
        });
      } catch (error: any) {
        console.error("Purge Non-Core Users Error:", error);
        res.status(500).json({ error: error?.message || "Failed to purge user profiles" });
      }
    });

    router.post("/api/admin/reset-hris", requireRole(["FC", "HR"]), async (req, res) => {
      try {
        resetHrData();
        cacheService.clear();
        await clearHrCloudData();
        try {
          db.prepare(
            `
            INSERT INTO audit_trail (id, user_email, action, resource_type, resource_id, details)
            VALUES (?, ?, ?, ?, ?, ?)
          `,
          ).run(
            `AUDIT-${Date.now()}`,
            getActor(req),
            "DATABASE_RESET_HRIS",
            "SYSTEM",
            "ALL",
            "HRIS and Human Resource data was reset to factory defaults",
          );
        } catch (audErr) {
          console.error("Failed to log audit for resetHrData:", audErr);
        }
        res.json({
          success: true,
          dbResetEpoch: getDbResetEpoch(),
          message:
            "HRIS and Human Resource pages have been reset to factory defaults successfully.",
        });
      } catch (error) {
        console.error("HRIS Reset Error:", error);
        res
          .status(500)
          .json({
            error: "Failed to perform HRIS and Human Resource data reset",
          });
      }
    });

