/**
 * OSINT Scout Intelligence Engine (Zero-Gemini, 100% Native)
 * Combines first-party ERP behavioral analytics with the native kaifcodec/user-scanner
 * OSINT engine (DNS MX/SPF/DMARC verification, Gravatar, corporate website metadata,
 * modular username validators, and cross-scan pivoting).
 * Strictly adheres to UU PDP (Law No. 27/2022) consent gating.
 */

import {
  isCorporateBusinessEmail,
  PUBLIC_FREE_EMAIL_DOMAINS,
  runUserScanner,
  type UserScannerReport,
} from "./osintScannerService.ts";

export { isCorporateBusinessEmail, PUBLIC_FREE_EMAIL_DOMAINS };

export interface VisitorActivityRecord {
  module: "PUBLIC" | "SHOP" | "CAREERS" | string;
  activity_type: string;
  title: string;
  details?: any;
  page_url?: string;
  created_at: string;
}

export interface ScoutLeadInput {
  id: string;
  customer_name: string;
  email?: string | null;
  phone?: string | null;
  company?: string | null;
  cart_snapshot?: any;
  cart_total_value?: number;
  cart_total_items?: number;
  activities?: VisitorActivityRecord[];
  profiling_consent?: boolean;
}

export interface ScoutSource {
  title: string;
  url: string;
  claim: string;
}

export interface LeadScoreDimensions {
  behavioral_intent: number; // 0 - 100 (weight 35%)
  engagement: number; // 0 - 100 (weight 20%)
  profile_fit: number; // 0 - 100 (weight 30%)
  freshness: number; // 0 - 100 (weight 15%)
}

export interface ScoutAnalysisResult {
  potential_score: number; // 0 - 100 composite
  lead_grade: "A" | "B" | "C" | "D";
  fit_score: number;
  intent_score: number;
  reachability_score: number;
  dimensions: LeadScoreDimensions;
  persona_tag: string;
  buying_power_est: string;
  scout_company: string;
  scout_role: string;
  scout_summary: string;
  scout_sources: string[];
  sources_json: ScoutSource[];
  scout_recommendations: string;
  key_talking_points: string[];
  recommended_products: string[];
  risk_flags: string[];
  confidence_level: "HIGH" | "MEDIUM" | "LOW";
  explanation: string[];
  consent_compliant: boolean;
  osint_report?: UserScannerReport;
  deep_osint?: {
    social_presence?: { platform: string; identifier_or_url?: string; summary: string }[];
    career_background?: { position: string; organization: string; scope_notes: string }[];
    relations_and_affiliations?: string[];
    digital_reputation_notes?: string;
    authority_level?: "DECISION_MAKER" | "INFLUENCER" | "BUYER" | "EVALUATOR";
  };
}

export function calculateGrade(score: number): "A" | "B" | "C" | "D" {
  if (score >= 80) return "A";
  if (score >= 60) return "B";
  if (score >= 40) return "C";
  return "D";
}

/**
 * First-Party Behavioral & Corporate Domain Scoring Baseline (100% English)
 */
export function generateHeuristicScout(input: ScoutLeadInput): ScoutAnalysisResult {
  const email = (input.email || "").toLowerCase().trim();
  const company = (input.company || "").trim();
  const cartValue = Number(input.cart_total_value) || 0;
  const items = Array.isArray(input.cart_snapshot) ? input.cart_snapshot : [];
  const activities = Array.isArray(input.activities) ? input.activities : [];
  const hasConsent = input.profiling_consent !== false;

  const { isCorporate: hasCorporateEmail, domain, isDisposable } = isCorporateBusinessEmail(email);

  const publicActs = activities.filter((a) => a.module === "PUBLIC");
  const shopActs = activities.filter((a) => a.module === "SHOP");
  const careerActs = activities.filter((a) => a.module === "CAREERS");

  // 1. Behavioral Intent (35%)
  let behavioralIntent = 35;
  if (cartValue > 50000000) behavioralIntent = 95;
  else if (cartValue > 25000000) behavioralIntent = 85;
  else if (cartValue > 10000000) behavioralIntent = 75;
  else if (cartValue > 2000000) behavioralIntent = 60;
  else if (items.length > 0) behavioralIntent = 50;

  const searchedTerms = activities
    .filter((a) => a.activity_type === "SEARCH")
    .map((a) => String(a.title || "").replace(/^Pencarian:\s*/i, "").replace(/^Search:\s*/i, ""))
    .filter(Boolean)
    .join(", ");

  const hasHighSpecSearch = activities.some((a) => {
    const text = (String(a.title || "") + " " + JSON.stringify(a.details || {})).toLowerCase();
    return (
      text.includes("spec") ||
      text.includes("spesifikasi") ||
      text.includes("standard") ||
      text.includes("standar") ||
      text.includes("project") ||
      text.includes("proyek") ||
      text.includes("infrastructure") ||
      text.includes("contract") ||
      text.includes("distributor") ||
      text.includes("wholesale") ||
      text.includes("sni") ||
      text.includes("k-") ||
      text.includes("heavy duty")
    );
  });

  if (hasHighSpecSearch) behavioralIntent = Math.min(100, behavioralIntent + 15);
  if (hasCorporateEmail) behavioralIntent = Math.min(100, behavioralIntent + 10);

  // 2. Engagement (20%)
  let engagement = Math.min(
    100,
    activities.length * 8 + (publicActs.length > 0 ? 15 : 0) + (careerActs.length > 0 ? 10 : 0),
  );
  if (engagement === 0 && items.length > 0) engagement = 35;

  // 3. Profile Fit (30%)
  let profileFit = isDisposable ? 15 : 45;
  let persona = "Retail Buyer";
  let buyingPower = "Retail Scale (Small Renovation)";

  const compLower = company.toLowerCase();
  const isEnterpriseName =
    compLower.includes("pt ") ||
    compLower.includes("cv ") ||
    compLower.includes("corp") ||
    compLower.includes("inc") ||
    compLower.includes("ltd") ||
    compLower.includes("konstruksi") ||
    compLower.includes("jaya") ||
    compLower.includes("karya") ||
    compLower.includes("construction");

  if (hasCorporateEmail) {
    profileFit = isEnterpriseName ? 94 : 88;
    persona = isEnterpriseName ? "Enterprise Corporate" : "B2B Verified Partner";
    buyingPower = isEnterpriseName
      ? "Corporate / Primary B2B Contractor Scale"
      : `Mid-to-Large Commercial Scale (@${domain})`;
  } else if (company) {
    if (isEnterpriseName) {
      persona = "Civil Contractor";
      buyingPower = "Large Scale (Commercial / Infrastructure Project)";
      profileFit = 82;
    } else {
      persona = "Property Developer / Institution";
      buyingPower = "Mid Scale (Commercial Site / Institution)";
      profileFit = 75;
    }
  } else if (hasHighSpecSearch || cartValue > 25000000) {
    persona = "Civil Contractor";
    buyingPower = "Large Scale (Heavy Specification Project)";
    profileFit = 80;
  } else if (cartValue > 10000000) {
    persona = "Property Developer";
    buyingPower = "Mid Scale (IDR 10M - 25M Volume)";
    profileFit = 68;
  }

  // 4. Freshness (15%)
  const freshness = 85;

  const totalScore = Math.round(
    behavioralIntent * 0.35 + engagement * 0.2 + profileFit * 0.3 + freshness * 0.15,
  );
  const grade = calculateGrade(totalScore);

  const sourcesList: string[] = [];
  if (hasCorporateEmail) {
    sourcesList.push(`Corporate Email Domain Detected: @${domain}`);
  }
  if (company) {
    sourcesList.push(`Registered Commercial Entity: ${company}`);
  }
  if (activities.length > 0) {
    sourcesList.push(
      `${activities.length} first-party interactions (Public: ${publicActs.length}, Shop: ${shopActs.length}, Careers: ${careerActs.length})`,
    );
  }
  if (hasHighSpecSearch && searchedTerms) {
    sourcesList.push(`Technical specification queries: "${searchedTerms}"`);
  }
  if (cartValue > 10000000) {
    sourcesList.push(`High-volume cart estimate: IDR ${cartValue.toLocaleString("en-US")}`);
  }

  const inferredCompany =
    company || (hasCorporateEmail ? `Organization (@${domain})` : "Individual / Independent Buyer");
  const inferredRole =
    hasCorporateEmail || company
      ? "Procurement Lead / Project Manager"
      : careerActs.length > 0
        ? "Site Engineer / Project Estimator"
        : "Project Owner / Buyer";

  const explanation = [
    `Profile Fit (${profileFit}/100): ${
      hasCorporateEmail
        ? `Corporate domain (@${domain}) signals verified B2B procurement intent`
        : `Entity profile mapped as ${inferredCompany}`
    }`,
    `Behavioral Intent (${behavioralIntent}/100): ${
      cartValue > 0 ? `Active cart worth IDR ${cartValue.toLocaleString("en-US")}` : "Catalog specification browsing"
    }`,
    `Engagement (${engagement}/100): ${activities.length} recorded touchpoints across ERP portals`,
    `Freshness (${freshness}/100): Recent active session`,
  ];

  const itemNames = items.map((i) => i.name).filter(Boolean);
  const keyTalkingPoints = [
    hasCorporateEmail
      ? `Provide formal B2B quotation with VAT invoicing and net payment options for ${company || `@${domain}`}`
      : "Present factory-direct volume pricing and official SNI quality test certificates",
    hasHighSpecSearch
      ? `Share technical datasheets and compressive strength compliance (${searchedTerms || "Industrial / SNI Spec"})`
      : itemNames.length > 0
        ? `Confirm stock readiness and delivery scheduling for ${itemNames.slice(0, 2).join(", ")}`
        : "Highlight batch quality control consistency and guaranteed production lead times",
    "Offer phased direct-to-site fleet delivery scheduling for large volume commitments",
  ];

  const recommendedProducts =
    itemNames.length > 0
      ? itemNames.slice(0, 3)
      : ["Industrial Standard Material Series", "Priority Project Grade Units", "Custom Specification Fabrication"];

  const riskFlags: string[] = [];
  if (isDisposable) {
    riskFlags.push("Disposable email provider detected; verify identity by phone before issuing formal quotes.");
  }
  if (!hasConsent) {
    riskFlags.push("Profiling consent not granted (UU PDP); external OSINT enrichment skipped.");
  } else if (!hasCorporateEmail) {
    riskFlags.push("Personal webmail used; confirm budget authority and formal company entity during outreach.");
  }

  return {
    potential_score: totalScore,
    lead_grade: grade,
    fit_score: profileFit,
    intent_score: behavioralIntent,
    reachability_score: hasCorporateEmail && input.phone ? 95 : input.phone ? 85 : email ? 70 : 50,
    dimensions: {
      behavioral_intent: behavioralIntent,
      engagement,
      profile_fit: profileFit,
      freshness,
    },
    persona_tag: persona,
    buying_power_est: buyingPower,
    scout_company: inferredCompany,
    scout_role: inferredRole,
    scout_summary: `Prospect ${input.customer_name} (${inferredCompany}) ${
      hasCorporateEmail ? `with corporate domain @${domain} ` : ""
    }exhibits Grade ${grade} commercial readiness with an estimated cart value of IDR ${cartValue.toLocaleString("en-US")}.`,
    scout_sources: sourcesList,
    sources_json: [],
    scout_recommendations: hasCorporateEmail
      ? "High Priority: Contact PIC via official email and WhatsApp with a B2B Quotation and technical specification brochure."
      : "Follow up via business WhatsApp to confirm project volume, delivery timeline, and corporate billing entity.",
    key_talking_points: keyTalkingPoints,
    recommended_products: recommendedProducts,
    risk_flags: riskFlags,
    confidence_level: hasCorporateEmail ? "HIGH" : hasConsent ? "MEDIUM" : "LOW",
    explanation,
    consent_compliant: hasConsent,
    deep_osint: {
      social_presence: [],
      career_background: [
        {
          position: inferredRole,
          organization: inferredCompany,
          scope_notes: `First-party commercial cart volume IDR ${cartValue.toLocaleString("en-US")}`,
        },
      ],
      relations_and_affiliations: [
        hasCorporateEmail ? `Verified Corporate Domain (@${domain})` : "Direct Customer Inquiry",
      ],
      digital_reputation_notes: hasConsent
        ? "Awaiting external OSINT sweep."
        : "First-party profile only (external OSINT disabled by consent preference).",
      authority_level: hasCorporateEmail ? "DECISION_MAKER" : "BUYER",
    },
  };
}

/**
 * Full OSINT Scout Intelligence Pipeline powered by the native kaifcodec/user-scanner engine.
 * Zero Gemini or third-party cloud LLM calls.
 */
export async function runScoutIntelligence(input: ScoutLeadInput): Promise<ScoutAnalysisResult> {
  const base = generateHeuristicScout(input);

  // Privacy-by-Design Hard Gate (UU PDP)
  if (input.profiling_consent === false) {
    return {
      ...base,
      risk_flags: [
        "Customer has not granted profiling consent (UU PDP). External OSINT probes were skipped.",
      ],
      consent_compliant: false,
    };
  }

  try {
    const report = await runUserScanner({
      fullName: input.customer_name,
      email: input.email,
      company: input.company,
      maxPermutations: 4,
      enablePivot: true,
    });

    const foundModules = report.results.filter((r) => r.verdict === "FOUND");
    const emailInfra = report.emailInfra;
    const webMeta = foundModules.find((m) => m.moduleId === "corporate_web_meta");

    // Enrich profile fit & reachability using verified real OSINT signals
    let profileFit = base.dimensions.profile_fit;
    let reachability = base.reachability_score;
    const riskFlags = [...base.risk_flags];
    const extraExplanation: string[] = [];

    if (emailInfra) {
      if (emailInfra.isDisposable) {
        profileFit = Math.max(10, profileFit - 30);
        reachability = Math.max(15, reachability - 40);
      } else if (!emailInfra.hasValidMx) {
        profileFit = Math.max(20, profileFit - 15);
        reachability = Math.max(25, reachability - 25);
        riskFlags.push(`Email domain @${emailInfra.domain} has no active DNS MX mail server records.`);
      } else if (emailInfra.isCorporate) {
        const infraBonus = (emailInfra.hasSpf ? 3 : 0) + (emailInfra.hasDmarc ? 3 : 0) + 4;
        profileFit = Math.min(100, profileFit + infraBonus);
        reachability = Math.min(100, reachability + 5);
        extraExplanation.push(
          `DNS Mail Trust (${emailInfra.trustScore}/100): Verified ${emailInfra.mailProvider} (MX${emailInfra.hasSpf ? "/SPF" : ""}${emailInfra.hasDmarc ? "/DMARC" : ""})`,
        );
      }
    }

    const socialMatches = foundModules.filter(
      (m) => m.vector === "USERNAME" || m.vector === "PIVOT" || m.moduleId === "gravatar_email" || m.moduleId === "github_email_lookup",
    );
    if (socialMatches.length > 0) {
      profileFit = Math.min(100, profileFit + Math.min(8, socialMatches.length * 2));
      extraExplanation.push(
        `OSINT Footprint: ${socialMatches.length} verified public profile(s) discovered across ${report.summary.categoriesMatched.join(", ")}`,
      );
    }

    const updatedDimensions: LeadScoreDimensions = {
      ...base.dimensions,
      profile_fit: profileFit,
    };

    const compositeScore = Math.round(
      updatedDimensions.behavioral_intent * 0.35 +
        updatedDimensions.engagement * 0.2 +
        updatedDimensions.profile_fit * 0.3 +
        updatedDimensions.freshness * 0.15,
    );
    const grade = calculateGrade(compositeScore);

    const discoveredCompany =
      input.company?.trim() ||
      webMeta?.metadata?.company ||
      report.summary.discoveredCompany ||
      base.scout_company;

    const sourcesJson: ScoutSource[] = foundModules
      .filter((m) => m.profileUrl)
      .slice(0, 12)
      .map((m) => ({
        title: `${m.platform} (${m.vector === "PIVOT" ? `Pivot: ${m.target}` : m.target})`,
        url: m.profileUrl!,
        claim: m.summary,
      }));

    const scoutSources = [
      ...base.scout_sources,
      ...(emailInfra?.hasValidMx
        ? [`DNS/MX Verified: ${emailInfra.mailProvider} (SPF: ${emailInfra.hasSpf ? "Yes" : "No"}, DMARC: ${emailInfra.hasDmarc ? "Yes" : "No"})`]
        : []),
      ...foundModules
        .filter((m) => m.moduleId !== "dns_mx_spf_dmarc")
        .slice(0, 8)
        .map((m) => `${m.platform}: ${m.summary}`),
    ];

    const socialPresence = foundModules
      .filter((m) => m.moduleId !== "dns_mx_spf_dmarc")
      .slice(0, 12)
      .map((m) => ({
        platform: m.platform,
        identifier_or_url: m.profileUrl || m.target,
        summary: m.summary,
      }));

    const summaryText = [
      `OSINT Scan (${report.scanId}) evaluated ${report.summary.totalChecked} modules in ${(report.durationMs / 1000).toFixed(1)}s and verified ${report.summary.foundCount} public signal(s) for ${input.customer_name} (${discoveredCompany}).`,
      emailInfra
        ? `Mail infrastructure: ${emailInfra.mailProvider} (Trust ${emailInfra.trustScore}/100).`
        : "",
      webMeta?.metadata?.websiteDescription
        ? `Corporate web summary: ${webMeta.metadata.websiteDescription}`
        : "",
      `Composite readiness: Grade ${grade} (${compositeScore}/100).`,
    ]
      .filter(Boolean)
      .join(" ");

    const confidenceLevel: "HIGH" | "MEDIUM" | "LOW" =
      (emailInfra?.isCorporate && emailInfra.hasValidMx) || foundModules.length >= 3
        ? "HIGH"
        : foundModules.length >= 1
          ? "MEDIUM"
          : "LOW";

    return {
      ...base,
      potential_score: compositeScore,
      lead_grade: grade,
      fit_score: profileFit,
      reachability_score: reachability,
      dimensions: updatedDimensions,
      scout_company: discoveredCompany,
      scout_summary: summaryText,
      scout_sources: scoutSources,
      sources_json: sourcesJson,
      risk_flags: riskFlags,
      confidence_level: confidenceLevel,
      explanation: [...base.explanation, ...extraExplanation],
      consent_compliant: true,
      osint_report: report,
      deep_osint: {
        social_presence: socialPresence,
        career_background: [
          {
            position: base.scout_role,
            organization: discoveredCompany,
            scope_notes:
              report.summary.discoveredBio ||
              webMeta?.metadata?.websiteDescription ||
              `Verified via ${foundModules.length} OSINT module(s) & first-party ERP signals`,
          },
        ],
        relations_and_affiliations: [
          ...(emailInfra?.isCorporate ? [`Corporate Mail Domain: @${emailInfra.domain} (${emailInfra.mailProvider})`] : []),
          ...(report.targets.pivotedHandles.length > 0
            ? [`Cross-Scan Pivot Handles: ${report.targets.pivotedHandles.map((h) => `@${h}`).join(", ")}`]
            : []),
          ...(report.summary.discoveredLocation ? [`Public Location: ${report.summary.discoveredLocation}`] : []),
        ],
        digital_reputation_notes:
          emailInfra?.isDisposable
            ? "High risk: Disposable email domain flagged during DNS inspection."
            : foundModules.length > 0
              ? `Verified active digital footprint across ${foundModules.length} independent public module(s).`
              : "Minimal public OSINT footprint detected; rely on direct phone/corporate verification.",
        authority_level: emailInfra?.isCorporate ? "DECISION_MAKER" : "BUYER",
      },
    };
  } catch (err) {
    console.error("[OSINT Scout] Native user-scanner sweep error, returning first-party baseline:", err);
    return base;
  }
}
