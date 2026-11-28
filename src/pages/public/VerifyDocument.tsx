import React, { useState, useEffect, useCallback, useRef } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import {
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  Search,
  Upload,
  FileCheck2,
  Copy,
  Check,
  ArrowLeft,
  Fingerprint,
  Hash,
  FileText,
  Clock,
  RefreshCw,
} from "lucide-react";
import { SignatureSealBadge } from "@/components/erp/workspace/studio/SignatureSealBadge";

type VerificationVerdict =
  | "VERIFIED"
  | "SUPERSEDED"
  | "TAMPERED"
  | "REVOKED"
  | "NOT_FOUND";

interface VerificationPayload {
  verdict: VerificationVerdict;
  headline: string;
  explanation: string;
  sealCode: string;
  hmacValid: boolean;
  contentHashMatch: boolean;
  registryStatus: string;
  hiddenSealFound?: boolean;
  fileContentMatchesSeal?: boolean;
  document?: {
    documentCode: string;
    title: string;
    department: string;
    signedVersion: number;
    currentVersion?: number;
    currentStatus?: string;
    contentSha256: string;
    liveContentSha256?: string;
  };
  signer?: {
    name: string;
    role: string;
    department: string;
    fingerprint: string;
    issuedAt: string;
    visualProfile?: {
      shortFingerprint: string;
      monogram: string;
      palette?: { label: string; primaryInk: string };
    };
  };
  revokedReason?: string | null;
  verifiedAt: string;
}

export default function VerifyDocument() {
  const { sealCode: routeSealCode } = useParams<{ sealCode?: string }>();
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [serialInput, setSerialInput] = useState(routeSealCode || "");
  const [result, setResult] = useState<VerificationPayload | null>(null);
  const [sourceMode, setSourceMode] = useState<"SERIAL" | "DOCX_UPLOAD">("SERIAL");
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const verifyBySerial = useCallback(async (rawCode: string) => {
    const code = rawCode.trim().toUpperCase();
    if (!code) return;
    setIsLoading(true);
    setErrorMsg(null);
    setSourceMode("SERIAL");
    setUploadedFileName(null);
    try {
      const res = await fetch(`/api/public/verify-document/${encodeURIComponent(code)}`, {
        headers: { Accept: "application/json" },
      });
      const json = await res.json();
      if (!res.ok || !json?.verification) {
        setErrorMsg(json?.error || "Unable to complete verification check.");
        setResult(null);
      } else {
        setResult(json.verification);
      }
    } catch {
      setErrorMsg("Network error while contacting the ERP verification registry.");
      setResult(null);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (routeSealCode) {
      setSerialInput(routeSealCode);
      verifyBySerial(routeSealCode);
    }
  }, [routeSealCode, verifyBySerial]);

  const handleSerialSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = serialInput.trim().toUpperCase();
    if (!cleaned) return;
    if (cleaned !== routeSealCode) {
      navigate(`/verify/${encodeURIComponent(cleaned)}`);
    } else {
      verifyBySerial(cleaned);
    }
  };

  const handleDocxFile = useCallback(async (file: File) => {
    if (!file.name.toLowerCase().endsWith(".docx")) {
      setErrorMsg("Please upload a valid .docx document exported from the ERP Document Workspace.");
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setErrorMsg("File exceeds maximum verification size of 8 MB.");
      return;
    }
    setIsLoading(true);
    setErrorMsg(null);
    setSourceMode("DOCX_UPLOAD");
    setUploadedFileName(file.name);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("Failed to read file"));
        reader.readAsDataURL(file);
      });
      const res = await fetch("/api/public/verify-document/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: file.name, fileBase64: base64 }),
      });
      const json = await res.json();
      if (!res.ok || !json?.verification) {
        setErrorMsg(json?.error || "Unable to verify uploaded DOCX file.");
        setResult(null);
      } else {
        setResult(json.verification);
        if (json.verification.sealCode) {
          setSerialInput(json.verification.sealCode);
        }
      }
    } catch {
      setErrorMsg("Failed to upload file for forensic seal verification.");
      setResult(null);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const handleCopy = useCallback((key: string, value: string) => {
    navigator.clipboard?.writeText(value);
    setCopiedField(key);
    setTimeout(() => setCopiedField(null), 1800);
  }, []);

  const verdictStyle = (() => {
    if (!result) return null;
    switch (result.verdict) {
      case "VERIFIED":
        return {
          bg: "bg-emerald-50 border-emerald-200 text-emerald-900",
          iconColor: "text-emerald-600",
          label: "Verified Authentic",
          Icon: ShieldCheck,
        };
      case "SUPERSEDED":
        return {
          bg: "bg-amber-50 border-amber-200 text-amber-950",
          iconColor: "text-amber-600",
          label: "Superseded Revision",
          Icon: AlertTriangle,
        };
      case "TAMPERED":
      case "REVOKED":
        return {
          bg: "bg-red-50 border-red-200 text-red-950",
          iconColor: "text-red-600",
          label: result.verdict === "REVOKED" ? "Revoked Seal" : "Integrity Alert",
          Icon: ShieldAlert,
        };
      default:
        return {
          bg: "bg-stone-100 border-stone-300 text-stone-900",
          iconColor: "text-stone-600",
          label: "Not Found",
          Icon: ShieldAlert,
        };
    }
  })();

  return (
    <div className="min-h-screen bg-stone-50 text-stone-900 flex flex-col">
      {/* Clean 3-Zone Top Navigation Bar */}
      <header className="bg-white border-b border-stone-200">
        <div className="max-w-5xl mx-auto px-6 py-4 flex items-center justify-between gap-8">
          <Link
            to="/"
            className="text-base font-bold tracking-tight text-stone-900 whitespace-nowrap shrink-0"
          >
            Paving Joss Verification
          </Link>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-stone-600">
            <Link to="/verify" className="text-stone-900 whitespace-nowrap shrink-0">
              Document Seal Check
            </Link>
            <Link to="/" className="hover:text-stone-900 transition-colors whitespace-nowrap shrink-0">
              Company Portal
            </Link>
            <Link to="/shop" className="hover:text-stone-900 transition-colors whitespace-nowrap shrink-0">
              Catalog
            </Link>
          </nav>

          <Link
            to="/login"
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#B02524] hover:bg-[#941d1c] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>ERP Sign In</span>
          </Link>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-6 py-10 space-y-8">
        {/* Heading & Dual Verification Input */}
        <section className="space-y-2">
          <p className="text-xs font-medium text-stone-500">
            Cryptographic Authenticity Registry · HMAC-SHA256 &amp; Content Hash Validation
          </p>
          <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-stone-900 text-balance">
            Verify Official Document Signature Seal
          </h1>
          <p className="text-sm text-stone-600 max-w-2xl leading-relaxed">
            Scan a document QR seal, enter the 1D Code128 serial number printed beneath the signature,
            or upload an exported .docx file to validate its hidden cryptographic seal against the ERP registry.
          </p>
        </section>

        {/* Serial Search + Forensic DOCX Dropzone */}
        <section className="grid grid-cols-1 lg:grid-cols-5 gap-6 items-stretch">
          <form
            onSubmit={handleSerialSubmit}
            className="lg:col-span-3 bg-white border border-stone-200 rounded-xl p-6 flex flex-col justify-between gap-4"
          >
            <div className="space-y-1">
              <label
                htmlFor="seal-serial-input"
                className="text-sm font-semibold text-stone-900 block"
              >
                Verify by Seal Serial (QR or Code128)
              </label>
              <p className="text-xs text-stone-500">
                Example format: <span className="font-mono">PJ-2611-A4F9-7C2E</span>
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="seal-serial-input"
                  type="text"
                  value={serialInput}
                  onChange={(e) => setSerialInput(e.target.value.toUpperCase())}
                  placeholder="Enter seal serial code..."
                  className="w-full pl-9 pr-3 py-2.5 text-sm font-mono uppercase bg-stone-50 border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#B02524]/30 focus:border-[#B02524]"
                />
              </div>
              <button
                type="submit"
                disabled={isLoading || !serialInput.trim()}
                className="px-5 py-2.5 text-sm font-semibold text-white bg-stone-900 hover:bg-stone-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isLoading && sourceMode === "SERIAL" ? "Checking..." : "Verify Serial"}
              </button>
            </div>
          </form>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const f = e.dataTransfer.files?.[0];
              if (f) handleDocxFile(f);
            }}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") fileInputRef.current?.click();
            }}
            className={`lg:col-span-2 bg-white border border-dashed rounded-xl p-6 flex flex-col items-center justify-center text-center gap-2 cursor-pointer transition-colors ${
              isDragging
                ? "border-[#B02524] bg-red-50/40"
                : "border-stone-300 hover:border-stone-400 hover:bg-stone-50/70"
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".docx"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) handleDocxFile(f);
              }}
            />
            <Upload className="w-5 h-5 text-stone-600" />
            <div className="text-sm font-semibold text-stone-900">
              Forensic .DOCX Seal Inspection
            </div>
            <p className="text-xs text-stone-500 max-w-xs">
              Drop an exported .docx file to verify its hidden cryptographic seal &amp; detect post-export edits.
            </p>
          </div>
        </section>

        {/* Error State */}
        {errorMsg && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-center gap-3 text-sm text-red-900">
            <ShieldAlert className="w-5 h-5 text-red-600 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Loading Skeleton */}
        {isLoading && (
          <div className="bg-white border border-stone-200 rounded-xl p-6 space-y-4 animate-pulse">
            <div className="h-6 w-64 bg-stone-200 rounded" />
            <div className="h-4 w-full max-w-xl bg-stone-100 rounded" />
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
              <div className="h-36 bg-stone-100 rounded-lg" />
              <div className="h-36 bg-stone-100 rounded-lg" />
            </div>
          </div>
        )}

        {/* Verification Result */}
        {!isLoading && result && verdictStyle && (
          <section className="space-y-6">
            {/* High-Contrast Verdict Banner */}
            <div className={`border rounded-xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4 ${verdictStyle.bg}`}>
              <div className="flex items-start gap-4">
                <verdictStyle.Icon className={`w-7 h-7 shrink-0 mt-0.5 ${verdictStyle.iconColor}`} />
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                    <span>{verdictStyle.label}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {sourceMode === "DOCX_UPLOAD"
                        ? `DOCX Forensic Check (${uploadedFileName || "file"})`
                        : "Registry Live Lookup"}
                    </span>
                  </div>
                  <h2 className="text-lg font-bold tracking-tight">{result.headline}</h2>
                  <p className="text-sm opacity-90 max-w-2xl">{result.explanation}</p>
                </div>
              </div>
              {result.sealCode && (
                <button
                  type="button"
                  onClick={() => verifyBySerial(result.sealCode)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-white/80 hover:bg-white text-stone-900 border border-stone-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Re-Verify Now</span>
                </button>
              )}
            </div>

            {/* Detail Grid: Cryptographic Proof + Visual Signer Seal Match */}
            {result.document && result.signer && (
              <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 items-stretch">
                {/* Left: Authoritative Cryptographic Proofs */}
                <div className="lg:col-span-3 bg-white border border-stone-200 rounded-xl p-6 space-y-5">
                  <div className="flex items-center justify-between border-b border-stone-100 pb-3">
                    <h3 className="text-sm font-semibold text-stone-900">
                      Cryptographic Audit Record
                    </h3>
                    <span className="text-xs font-mono text-stone-500 tabular-nums">
                      Checked {new Date(result.verifiedAt).toLocaleString()}
                    </span>
                  </div>

                  <dl className="divide-y divide-stone-100 text-sm">
                    <div className="py-2.5 flex items-center justify-between gap-4">
                      <dt className="text-stone-500 flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5" />
                        <span>Document</span>
                      </dt>
                      <dd className="font-medium text-stone-900 text-right">
                        {result.document.title}{" "}
                        <span className="font-mono text-xs text-stone-500">
                          ({result.document.documentCode})
                        </span>
                      </dd>
                    </div>

                    <div className="py-2.5 flex items-center justify-between gap-4">
                      <dt className="text-stone-500 flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5" />
                        <span>Signed Revision</span>
                      </dt>
                      <dd className="font-mono text-xs text-stone-900 tabular-nums">
                        v{result.document.signedVersion}
                        {result.document.currentVersion !== undefined && (
                          <span className="text-stone-500">
                            {" "}
                            / Live v{result.document.currentVersion} ({result.document.currentStatus})
                          </span>
                        )}
                      </dd>
                    </div>

                    <div className="py-2.5 flex items-center justify-between gap-4">
                      <dt className="text-stone-500 flex items-center gap-1.5">
                        <Fingerprint className="w-3.5 h-3.5" />
                        <span>Per-User Signer Fingerprint</span>
                      </dt>
                      <dd className="font-mono text-xs font-semibold text-stone-900 tabular-nums flex items-center gap-2">
                        <span>{result.signer.fingerprint}</span>
                        <button
                          type="button"
                          onClick={() => handleCopy("fp", result.signer!.fingerprint)}
                          className="text-stone-400 hover:text-stone-700 cursor-pointer"
                          title="Copy fingerprint"
                        >
                          {copiedField === "fp" ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </dd>
                    </div>

                    <div className="py-2.5 flex items-center justify-between gap-4">
                      <dt className="text-stone-500 flex items-center gap-1.5">
                        <Hash className="w-3.5 h-3.5" />
                        <span>Sealed Content SHA-256</span>
                      </dt>
                      <dd className="font-mono text-xs text-stone-800 tabular-nums flex items-center gap-2">
                        <span className="truncate max-w-[200px]">
                          {result.document.contentSha256}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopy("sha", result.document!.contentSha256)}
                          className="text-stone-400 hover:text-stone-700 cursor-pointer"
                          title="Copy full SHA-256 hash"
                        >
                          {copiedField === "sha" ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </dd>
                    </div>

                    <div className="py-2.5 flex items-center justify-between gap-4">
                      <dt className="text-stone-500 flex items-center gap-1.5">
                        <FileCheck2 className="w-3.5 h-3.5" />
                        <span>Integrity Checks</span>
                      </dt>
                      <dd className="text-xs font-mono tabular-nums flex flex-wrap justify-end gap-x-3 gap-y-1">
                        <span className={result.hmacValid ? "text-emerald-700" : "text-red-700"}>
                          HMAC: {result.hmacValid ? "PASS" : "FAIL"}
                        </span>
                        <span className={result.contentHashMatch ? "text-emerald-700" : "text-red-700"}>
                          Hash Match: {result.contentHashMatch ? "PASS" : "MISMATCH"}
                        </span>
                        {result.hiddenSealFound !== undefined && (
                          <span
                            className={
                              result.hiddenSealFound && result.fileContentMatchesSeal
                                ? "text-emerald-700"
                                : "text-red-700"
                            }
                          >
                            Hidden Seal: {result.fileContentMatchesSeal ? "INTACT" : "ALTERED"}
                          </span>
                        )}
                      </dd>
                    </div>
                  </dl>
                </div>

                {/* Right: Reference Visual Seal Comparison Card */}
                <div className="lg:col-span-2 bg-white border border-stone-200 rounded-xl p-6 flex flex-col justify-between gap-4">
                  <div className="space-y-1">
                    <h3 className="text-sm font-semibold text-stone-900">
                      Authoritative Visual Seal Reference
                    </h3>
                    <p className="text-xs text-stone-500 leading-relaxed">
                      Compare this signer&apos;s unique ink color, guilloche pattern, monogram, and Code128 serial
                      directly against the printed or PDF copy in your hand.
                    </p>
                  </div>

                  <SignatureSealBadge
                    seal={{
                      sealCode: result.sealCode,
                      signerFingerprint: result.signer.fingerprint,
                      signerName: result.signer.name,
                      signerRole: result.signer.role,
                      signerDepartment: result.signer.department,
                      contentSha256: result.document.contentSha256,
                      issuedAt: result.signer.issuedAt,
                    }}
                    fallbackRef={result.document.documentCode}
                    department={result.signer.department}
                    roleTier={result.signer.role}
                    signatoryName={result.signer.name}
                    interactive={false}
                  />

                  <div className="text-xs text-stone-600 border-t border-stone-100 pt-3 flex items-center justify-between tabular-nums">
                    <span className="font-semibold text-stone-900">{result.signer.name}</span>
                    <span className="font-mono text-stone-500">
                      {new Date(result.signer.issuedAt).toLocaleDateString()}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </section>
        )}

        {/* Empty Guidance State */}
        {!isLoading && !result && !errorMsg && (
          <section className="bg-white border border-stone-200 rounded-xl p-8 text-center space-y-2">
            <h2 className="text-sm font-semibold text-stone-900">
              Ready to Authenticate Any ERP Document
            </h2>
            <p className="text-xs text-stone-500 max-w-lg mx-auto leading-relaxed">
              Every approved Paving Joss document receives a unique per-user visual security seal bound
              cryptographically to its exact content digest. Copying a barcode onto another document or
              editing exported text triggers an immediate tamper alert.
            </p>
          </section>
        )}
      </main>
    </div>
  );
}
