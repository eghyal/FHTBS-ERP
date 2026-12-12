import { Router } from "express";
import { requireAuth, getActor, type AuthenticatedRequest } from "../middleware/auth.ts";
import {
  ensureUserQrSigKeypair,
  getPublicQrSigKeyDirectory,
  signDocumentQrSig,
  verifyQrSigInput,
} from "../utils/qrSignature.ts";

export const qrsigRouter = Router();

// Well-known public key discovery endpoint (QRSig Ed25519 standard)
qrsigRouter.get(["/.well-known/qrsig.json", "/api/qrsig/keys"], (req, res) => {
  try {
    const keys = getPublicQrSigKeyDirectory();
    const protocol = req.headers["x-forwarded-proto"] || req.protocol || "https";
    const host = req.headers["x-forwarded-host"] || req.get("host") || "localhost";
    res.setHeader("Cache-Control", "public, max-age=60");
    res.json({
      version: 1,
      issuer: `${protocol}://${host}`,
      algorithm: "EdDSA",
      curve: "Ed25519",
      updatedAt: new Date().toISOString(),
      keys,
    });
  } catch (err: any) {
    console.error("[QRSig] Key directory error:", err);
    res.status(500).json({ error: "Failed to build QRSig key directory." });
  }
});

// Current authenticated user's Ed25519 signing identity
qrsigRouter.get("/api/qrsig/me", requireAuth, (req, res) => {
  try {
    const actor = getActor(req);
    const identity = ensureUserQrSigKeypair(actor);
    if (!identity) {
      return res.status(404).json({ error: "User signing identity not found." });
    }
    res.json({
      success: true,
      kid: identity.qrsig_kid,
      publicKey: identity.qrsig_public_key,
      username: identity.username,
      name: identity.name,
      role: identity.role,
      level: identity.level,
      title: identity.title,
      avatar_url: identity.avatar_url,
    });
  } catch (err: any) {
    console.error("[QRSig] /api/qrsig/me error:", err);
    res.status(500).json({ error: "Failed to resolve signing identity." });
  }
});

// Generate a signed per-user QRSIG1 token for a document & signer
qrsigRouter.post("/api/qrsig/stamp", requireAuth, (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const {
      docType = "DOCUMENT",
      docId = "",
      docRef = "",
      slot,
      issuedAt,
      signerIdentifier,
    } = req.body || {};

    const cleanDocId = String(docId || docRef || "").trim();
    if (!cleanDocId) {
      return res.status(400).json({ error: "docId or docRef is required." });
    }

    const targetSigner = String(signerIdentifier || authReq.username || "").trim();
    const stamped = signDocumentQrSig({
      signerIdentifier: targetSigner,
      docType: String(docType),
      docId: cleanDocId,
      docRef: String(docRef || cleanDocId),
      slot: slot ? String(slot) : undefined,
      issuedAt: issuedAt ? String(issuedAt) : undefined,
    });

    if (!stamped) {
      return res.status(404).json({
        success: false,
        error: `No active ERP user found for signer '${targetSigner}'.`,
      });
    }

    res.json({
      success: true,
      token: stamped.token,
      shortCode: stamped.shortCode,
      shortUrl: stamped.shortUrl,
      payload: stamped.payload,
      signer: stamped.signer,
    });
  } catch (err: any) {
    console.error("[QRSig] Stamp generation error:", err);
    res.status(500).json({ error: "Failed to generate QRSig document stamp." });
  }
});

// Batch generate signed QRSIG1 tokens for multi-signature document views
qrsigRouter.post("/api/qrsig/stamp-batch", requireAuth, (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const items = Array.isArray(req.body?.items) ? req.body.items.slice(0, 24) : [];
    const results: Record<string, any> = {};

    for (const item of items) {
      const key = String(item?.key || item?.slot || item?.docId || "").trim();
      const docId = String(item?.docId || item?.docRef || "").trim();
      if (!key || !docId) continue;

      const targetSigner = String(item?.signerIdentifier || authReq.username || "").trim();
      if (!targetSigner) continue;

      const stamped = signDocumentQrSig({
        signerIdentifier: targetSigner,
        docType: String(item?.docType || "DOCUMENT"),
        docId,
        docRef: String(item?.docRef || docId),
        slot: item?.slot ? String(item.slot) : undefined,
        issuedAt: item?.issuedAt ? String(item.issuedAt) : undefined,
      });

      if (stamped) {
        results[key] = {
          token: stamped.token,
          shortCode: stamped.shortCode,
          shortUrl: stamped.shortUrl,
          payload: stamped.payload,
          signer: stamped.signer,
        };
      }
    }

    res.json({ success: true, stamps: results });
  } catch (err: any) {
    console.error("[QRSig] Batch stamp error:", err);
    res.status(500).json({ error: "Failed to generate QRSig batch stamps." });
  }
});

// Public short verification code route
qrsigRouter.get("/v/:shortCode", (req, res) => {
  try {
    const rawCode = String(req.params.shortCode || "").trim();
    const result = verifyQrSigInput(rawCode);
    if (req.accepts("html") && !req.xhr) {
      const queryParam = encodeURIComponent(result.token || rawCode);
      return res.redirect(302, `/data-center?tab=verify&token=${queryParam}`);
    }
    return res.json({ success: true, ...result });
  } catch (err: any) {
    console.error("[QRSig] /v/:shortCode error:", err);
    res.status(500).json({ success: false, error: "Failed to resolve short code." });
  }
});

// Verify a scanned QR payload / QRSIG1 token / WOT QR / legacy URL
qrsigRouter.post("/api/qrsig/verify", (req, res) => {
  try {
    const rawInput = String(req.body?.token ?? req.body?.input ?? req.body?.qr ?? "").trim();
    const result = verifyQrSigInput(rawInput);
    res.json({ success: true, ...result });
  } catch (err: any) {
    console.error("[QRSig] Verification error:", err);
    res.status(500).json({ success: false, error: "Failed to verify QRSig token." });
  }
});

qrsigRouter.get("/api/qrsig/verify", (req, res) => {
  try {
    const rawInput = String(req.query?.token ?? req.query?.input ?? req.query?.q ?? "").trim();
    const result = verifyQrSigInput(rawInput);
    res.json({ success: true, ...result });
  } catch (err: any) {
    console.error("[QRSig] Verification error:", err);
    res.status(500).json({ success: false, error: "Failed to verify QRSig token." });
  }
});
