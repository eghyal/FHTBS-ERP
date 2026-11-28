/**
 * Native OSINT User-Scanner Engine
 * Modeled on kaifcodec/user-scanner architecture:
 * - Decoupled modular platform validators (Username, Email, Corporate Domain)
 * - Bounded asynchronous concurrency worker pool with per-probe timeout isolation
 * - Wildcard & permutation handle generator
 * - Cross-scan & pivot engine (discovers secondary handles from Gravatar/Website/GitHub)
 * - Live DNS MX / SPF / DMARC infrastructure verification
 * - Strict SSRF IP blocklist for arbitrary corporate domain probes
 */

import crypto from "crypto";
import dns from "dns/promises";
import net from "net";

export type OsintCategory =
  | "DEVELOPER"
  | "SOCIAL"
  | "CREATOR"
  | "BUSINESS"
  | "EMAIL_INFRA"
  | "CORPORATE_WEB";

export type OsintVerdict = "FOUND" | "NOT_FOUND" | "RATE_LIMITED" | "ERROR";

export interface OsintExtractedMetadata {
  displayName?: string;
  bio?: string;
  avatarUrl?: string;
  company?: string;
  location?: string;
  followers?: number;
  publicRepos?: number;
  verifiedLinks?: string[];
  mailProvider?: string;
  mxRecords?: string[];
  hasSpf?: boolean;
  hasDmarc?: boolean;
  websiteTitle?: string;
  websiteDescription?: string;
}

export interface OsintModuleResult {
  moduleId: string;
  platform: string;
  category: OsintCategory;
  vector: "USERNAME" | "EMAIL" | "DOMAIN" | "PIVOT";
  target: string;
  verdict: OsintVerdict;
  httpStatus?: number;
  profileUrl?: string;
  latencyMs: number;
  summary: string;
  metadata?: OsintExtractedMetadata;
}

export interface EmailInfraReport {
  email: string;
  domain: string;
  isCorporate: boolean;
  isFreeMail: boolean;
  isDisposable: boolean;
  hasValidMx: boolean;
  mailProvider: string;
  mxRecords: string[];
  hasSpf: boolean;
  hasDmarc: boolean;
  trustScore: number; // 0-100
}

export interface UserScannerReport {
  scanId: string;
  scannedAt: string;
  durationMs: number;
  targets: {
    usernames: string[];
    email?: string;
    domain?: string;
    pivotedHandles: string[];
  };
  emailInfra?: EmailInfraReport;
  results: OsintModuleResult[];
  summary: {
    totalChecked: number;
    foundCount: number;
    notFoundCount: number;
    errorOrLimitedCount: number;
    categoriesMatched: string[];
    discoveredAvatarUrl?: string;
    discoveredCompany?: string;
    discoveredLocation?: string;
    discoveredBio?: string;
  };
}

export interface OsintModuleDescriptor {
  id: string;
  platform: string;
  category: OsintCategory;
  vector: "USERNAME" | "EMAIL" | "DOMAIN";
  description: string;
}

const DEFAULT_TIMEOUT_MS = 3500;
const DEFAULT_CONCURRENCY = Math.max(
  4,
  Math.min(18, Number(process.env.SCOUT_OSINT_CONCURRENCY) || 12),
);

const ROLE_EMAIL_PREFIXES = new Set([
  "info",
  "admin",
  "sales",
  "contact",
  "hello",
  "support",
  "office",
  "purchasing",
  "procurement",
  "finance",
  "billing",
  "hr",
  "hrd",
  "marketing",
  "cs",
]);

const BROWSER_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7",
  "Accept-Language": "en-US,en;q=0.9",
};

export const PUBLIC_FREE_EMAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.co.id",
  "yahoo.co.uk",
  "ymail.com",
  "rocketmail.com",
  "hotmail.com",
  "hotmail.co.id",
  "outlook.com",
  "outlook.co.id",
  "live.com",
  "msn.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "mail.com",
  "email.com",
  "aol.com",
  "zoho.com",
  "protonmail.com",
  "proton.me",
  "gmx.com",
  "gmx.net",
  "tutanota.com",
  "tutamail.com",
  "yandex.com",
  "yandex.ru",
]);

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  "mailinator.com",
  "guerrillamail.com",
  "10minutemail.com",
  "tempmail.com",
  "temp-mail.org",
  "yopmail.com",
  "throwaway.email",
  "sharklasers.com",
  "trashmail.com",
  "dispostable.com",
  "getnada.com",
  "fakeinbox.com",
]);

export function isCorporateBusinessEmail(emailStr?: string | null): {
  isCorporate: boolean;
  domain: string;
  isFreeMail: boolean;
  isDisposable: boolean;
} {
  if (!emailStr || !emailStr.includes("@")) {
    return { isCorporate: false, domain: "", isFreeMail: false, isDisposable: false };
  }
  const email = emailStr.toLowerCase().trim();
  const domain = email.split("@")[1]?.trim() || "";
  if (!domain || !domain.includes(".")) {
    return { isCorporate: false, domain, isFreeMail: false, isDisposable: false };
  }
  const isFreeMail = PUBLIC_FREE_EMAIL_DOMAINS.has(domain);
  const isDisposable = DISPOSABLE_EMAIL_DOMAINS.has(domain);
  return {
    isCorporate: !isFreeMail && !isDisposable && domain.length >= 4,
    domain,
    isFreeMail,
    isDisposable,
  };
}

/**
 * SSRF Guard: Ensures an IP address is strictly routable public internet space.
 */
function isPrivateOrReservedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split(".").map(Number);
    const [a, b] = parts;
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast/reserved
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (
      lower === "::1" ||
      lower === "::" ||
      lower.startsWith("fc") ||
      lower.startsWith("fd") ||
      lower.startsWith("fe80") ||
      lower.startsWith("::ffff:127.") ||
      lower.startsWith("::ffff:10.") ||
      lower.startsWith("::ffff:169.254.") ||
      lower.startsWith("::ffff:192.168.")
    ) {
      return true;
    }
    return false;
  }
  return true;
}

async function isSafePublicDomain(domain: string): Promise<boolean> {
  const clean = domain.trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(clean)) {
    return false;
  }
  if (clean.endsWith(".local") || clean.endsWith(".internal") || clean === "localhost") {
    return false;
  }
  try {
    const records = await dns.lookup(clean, { all: true });
    if (!records || records.length === 0) return false;
    return records.every((r) => !isPrivateOrReservedIp(r.address));
  } catch {
    return false;
  }
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
      redirect: "follow",
      headers: {
        ...BROWSER_HEADERS,
        ...(options.headers || {}),
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function readLimitedText(res: Response, maxBytes = 65536): Promise<string> {
  try {
    const reader = res.body?.getReader();
    if (!reader) {
      const text = await res.text();
      return text.slice(0, maxBytes);
    }
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        total += value.byteLength;
      }
    }
    try {
      await reader.cancel();
    } catch {}
    return Buffer.concat(chunks).toString("utf8").slice(0, maxBytes);
  } catch {
    return "";
  }
}

/**
 * Generates clean username candidates & wildcard permutations (kaifcodec/user-scanner pattern)
 */
export function generateUsernamePermutations(input: {
  username?: string;
  fullName?: string;
  email?: string | null;
  company?: string | null;
  wildcardPattern?: string;
  maxCount?: number;
}): string[] {
  const maxCount = Math.max(1, Math.min(8, input.maxCount || 5));
  const candidates = new Set<string>();

  const sanitize = (raw: string) =>
    raw
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, "")
      .replace(/^[._-]+|[._-]+$/g, "")
      .slice(0, 32);

  if (input.username?.trim()) {
    const clean = sanitize(input.username.trim());
    if (clean.length >= 2) candidates.add(clean);
  }

  if (input.wildcardPattern && input.wildcardPattern.includes("*")) {
    const suffixes = ["", "official", "id", "hq", "dev", "pro", "corp"];
    for (const s of suffixes) {
      const expanded = sanitize(input.wildcardPattern.replace(/\*/g, s));
      if (expanded.length >= 3) candidates.add(expanded);
    }
  }

  if (input.email && input.email.includes("@")) {
    const rawLocal = input.email.split("@")[0].split("+")[0];
    const localPart = sanitize(rawLocal);
    if (localPart.length >= 3 && !ROLE_EMAIL_PREFIXES.has(localPart)) {
      candidates.add(localPart);
      const compact = localPart.replace(/[._-]/g, "");
      if (compact.length >= 3) candidates.add(compact);
      const underscore = localPart.replace(/[.-]/g, "_");
      if (underscore.length >= 3) candidates.add(underscore);
    }
  }

  if (input.fullName?.trim()) {
    const tokens = input.fullName
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 2 && !["pt", "cv", "tbk", "ud", "fa", "bapak", "ibu", "mr", "ms", "dr", "ir", "st", "se"].includes(t));

    if (tokens.length >= 2) {
      const first = tokens[0];
      const last = tokens[tokens.length - 1];
      candidates.add(sanitize(`${first}${last}`));
      candidates.add(sanitize(`${first}.${last}`));
      candidates.add(sanitize(`${first}_${last}`));
      candidates.add(sanitize(`${first}-${last}`));
      candidates.add(sanitize(`${first[0]}${last}`));
    } else if (tokens.length === 1 && tokens[0].length >= 3) {
      candidates.add(sanitize(tokens[0]));
      candidates.add(sanitize(`${tokens[0]}id`));
    }
  }

  if (input.company?.trim()) {
    const compTokens = input.company
      .toLowerCase()
      .replace(/\b(pt|cv|tbk|ud|inc|ltd|corp|llc|persero|cv\.|pt\.)\b/g, " ")
      .replace(/[^a-z0-9\s]/g, " ")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const compSlug = sanitize(compTokens.join(""));
    if (compSlug.length >= 3) {
      candidates.add(compSlug);
      if (candidates.size < maxCount) {
        candidates.add(sanitize(`${compSlug}official`));
      }
    }
  }

  return Array.from(candidates).filter((c) => c.length >= 2).slice(0, maxCount);
}

interface UsernameValidator {
  id: string;
  platform: string;
  category: OsintCategory;
  description: string;
  check: (username: string) => Promise<Omit<OsintModuleResult, "moduleId" | "platform" | "category" | "vector" | "target" | "latencyMs">>;
}

const USERNAME_VALIDATORS: UsernameValidator[] = [
  {
    id: "github",
    platform: "GitHub",
    category: "DEVELOPER",
    description: "Public developer account, company, bio & repository footprint via GitHub REST API",
    check: async (u) => {
      const res = await fetchWithTimeout(`https://api.github.com/users/${encodeURIComponent(u)}`, {
        headers: { Accept: "application/vnd.github+json" },
      });
      if (res.status === 200) {
        const data: any = await res.json().catch(() => ({}));
        const links: string[] = [];
        if (data.blog) links.push(String(data.blog));
        if (data.twitter_username) links.push(`https://x.com/${data.twitter_username}`);
        return {
          verdict: "FOUND",
          httpStatus: 200,
          profileUrl: data.html_url || `https://github.com/${u}`,
          summary: `${data.name || u}${data.company ? ` (${data.company})` : ""} · ${data.public_repos ?? 0} repos, ${data.followers ?? 0} followers`,
          metadata: {
            displayName: data.name || data.login,
            bio: data.bio || undefined,
            avatarUrl: data.avatar_url || undefined,
            company: data.company || undefined,
            location: data.location || undefined,
            followers: Number(data.followers) || 0,
            publicRepos: Number(data.public_repos) || 0,
            verifiedLinks: links,
          },
        };
      }
      if (res.status === 404) return { verdict: "NOT_FOUND", httpStatus: 404, summary: "Handle not registered" };
      if (res.status === 403 || res.status === 429) return { verdict: "RATE_LIMITED", httpStatus: res.status, summary: "API rate limit reached" };
      return { verdict: "ERROR", httpStatus: res.status, summary: `HTTP ${res.status}` };
    },
  },
  {
    id: "gitlab",
    platform: "GitLab",
    category: "DEVELOPER",
    description: "Public GitLab user lookup via REST API v4",
    check: async (u) => {
      const res = await fetchWithTimeout(`https://gitlab.com/api/v4/users?username=${encodeURIComponent(u)}`);
      if (res.status === 200) {
        const arr: any = await res.json().catch(() => []);
        if (Array.isArray(arr) && arr.length > 0) {
          const usr = arr[0];
          return {
            verdict: "FOUND",
            httpStatus: 200,
            profileUrl: usr.web_url || `https://gitlab.com/${u}`,
            summary: `GitLab profile verified (${usr.name || u})`,
            metadata: {
              displayName: usr.name || usr.username,
              avatarUrl: usr.avatar_url || undefined,
            },
          };
        }
        return { verdict: "NOT_FOUND", httpStatus: 200, summary: "Handle not registered" };
      }
      if (res.status === 429) return { verdict: "RATE_LIMITED", httpStatus: 429, summary: "Rate limited" };
      return { verdict: "ERROR", httpStatus: res.status, summary: `HTTP ${res.status}` };
    },
  },
  {
    id: "devto",
    platform: "Dev.to",
    category: "DEVELOPER",
    description: "Public technical author & community profile",
    check: async (u) => {
      const res = await fetchWithTimeout(`https://dev.to/api/users/by_username?url=${encodeURIComponent(u)}`);
      if (res.status === 200) {
        const data: any = await res.json().catch(() => ({}));
        if (data && data.id) {
          return {
            verdict: "FOUND",
            httpStatus: 200,
            profileUrl: `https://dev.to/${data.username || u}`,
            summary: `${data.name || u}${data.summary ? ` — ${String(data.summary).slice(0, 80)}` : ""}`,
            metadata: {
              displayName: data.name || data.username,
              bio: data.summary || undefined,
              avatarUrl: data.profile_image || undefined,
              location: data.location || undefined,
              verifiedLinks: data.website_url ? [data.website_url] : undefined,
            },
          };
        }
      }
      if (res.status === 404) return { verdict: "NOT_FOUND", httpStatus: 404, summary: "Handle not registered" };
      if (res.status === 429) return { verdict: "RATE_LIMITED", httpStatus: 429, summary: "Rate limited" };
      return { verdict: "ERROR", httpStatus: res.status, summary: `HTTP ${res.status}` };
    },
  },
  {
    id: "reddit",
    platform: "Reddit",
    category: "SOCIAL",
    description: "Public Reddit account metadata via JSON endpoint",
    check: async (u) => {
      const res = await fetchWithTimeout(`https://www.reddit.com/user/${encodeURIComponent(u)}/about.json`, {
        headers: { "User-Agent": "PavingJoss-OSINT-Scanner/1.0" },
      });
      if (res.status === 200) {
        const payload: any = await res.json().catch(() => ({}));
        const d = payload?.data;
        if (d && !d.is_suspended) {
          return {
            verdict: "FOUND",
            httpStatus: 200,
            profileUrl: `https://www.reddit.com/user/${u}`,
            summary: `Active Reddit profile · ${(d.total_karma ?? 0).toLocaleString("en-US")} karma`,
            metadata: {
              displayName: d.subreddit?.title || d.name,
              bio: d.subreddit?.public_description || undefined,
              avatarUrl: d.icon_img ? String(d.icon_img).split("?")[0] : undefined,
            },
          };
        }
      }
      if (res.status === 404) return { verdict: "NOT_FOUND", httpStatus: 404, summary: "Handle not registered" };
      if (res.status === 429 || res.status === 403) return { verdict: "RATE_LIMITED", httpStatus: res.status, summary: "Rate limited" };
      return { verdict: "ERROR", httpStatus: res.status, summary: `HTTP ${res.status}` };
    },
  },
  {
    id: "hackernews",
    platform: "Hacker News",
    category: "DEVELOPER",
    description: "Y Combinator Hacker News public Firebase API profile",
    check: async (u) => {
      const res = await fetchWithTimeout(`https://hacker-news.firebaseio.com/v0/user/${encodeURIComponent(u)}.json`);
      if (res.status === 200) {
        const data: any = await res.json().catch(() => null);
        if (data && data.id) {
          return {
            verdict: "FOUND",
            httpStatus: 200,
            profileUrl: `https://news.ycombinator.com/user?id=${encodeURIComponent(data.id)}`,
            summary: `Hacker News user · ${data.karma ?? 0} karma`,
            metadata: {
              displayName: data.id,
              bio: data.about ? String(data.about).replace(/<[^>]+>/g, " ").slice(0, 140) : undefined,
            },
          };
        }
        return { verdict: "NOT_FOUND", httpStatus: 200, summary: "Handle not registered" };
      }
      return { verdict: "ERROR", httpStatus: res.status, summary: `HTTP ${res.status}` };
    },
  },
  {
    id: "bluesky",
    platform: "Bluesky",
    category: "SOCIAL",
    description: "ATProto Bluesky public handle resolution",
    check: async (u) => {
      const handle = u.includes(".") ? u : `${u}.bsky.social`;
      const res = await fetchWithTimeout(
        `https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(handle)}`,
      );
      if (res.status === 200) {
        const data: any = await res.json().catch(() => ({}));
        if (data?.did) {
          return {
            verdict: "FOUND",
            httpStatus: 200,
            profileUrl: `https://bsky.app/profile/${data.handle}`,
            summary: `${data.displayName || data.handle} · ${data.followersCount ?? 0} followers`,
            metadata: {
              displayName: data.displayName || data.handle,
              bio: data.description || undefined,
              avatarUrl: data.avatar || undefined,
              followers: Number(data.followersCount) || 0,
            },
          };
        }
      }
      if (res.status === 400 || res.status === 404) return { verdict: "NOT_FOUND", httpStatus: res.status, summary: "Handle not registered" };
      if (res.status === 429) return { verdict: "RATE_LIMITED", httpStatus: 429, summary: "Rate limited" };
      return { verdict: "ERROR", httpStatus: res.status, summary: `HTTP ${res.status}` };
    },
  },
  {
    id: "npm",
    platform: "npm Registry",
    category: "DEVELOPER",
    description: "Public JavaScript package maintainer presence",
    check: async (u) => {
      const res = await fetchWithTimeout(`https://www.npmjs.com/~${encodeURIComponent(u)}`);
      if (res.status === 200) {
        return {
          verdict: "FOUND",
          httpStatus: 200,
          profileUrl: `https://www.npmjs.com/~${u}`,
          summary: "Active npm package maintainer profile",
        };
      }
      if (res.status === 404) return { verdict: "NOT_FOUND", httpStatus: 404, summary: "Handle not registered" };
      if (res.status === 429) return { verdict: "RATE_LIMITED", httpStatus: 429, summary: "Rate limited" };
      return { verdict: "ERROR", httpStatus: res.status, summary: `HTTP ${res.status}` };
    },
  },
  {
    id: "pypi",
    platform: "PyPI",
    category: "DEVELOPER",
    description: "Python Package Index maintainer profile",
    check: async (u) => {
      const res = await fetchWithTimeout(`https://pypi.org/user/${encodeURIComponent(u)}/`);
      if (res.status === 200) {
        return {
          verdict: "FOUND",
          httpStatus: 200,
          profileUrl: `https://pypi.org/user/${u}/`,
          summary: "Verified PyPI contributor profile",
        };
      }
      if (res.status === 404) return { verdict: "NOT_FOUND", httpStatus: 404, summary: "Handle not registered" };
      if (res.status === 429) return { verdict: "RATE_LIMITED", httpStatus: 429, summary: "Rate limited" };
      return { verdict: "ERROR", httpStatus: res.status, summary: `HTTP ${res.status}` };
    },
  },
  {
    id: "keybase",
    platform: "Keybase",
    category: "DEVELOPER",
    description: "Cryptographically verified identity & social proofs",
    check: async (u) => {
      const res = await fetchWithTimeout(
        `https://keybase.io/_/api/1.0/user/lookup.json?usernames=${encodeURIComponent(u)}`,
      );
      if (res.status === 200) {
        const data: any = await res.json().catch(() => ({}));
        const userObj = data?.them?.[0];
        if (userObj && userObj.id) {
          const proofs = (userObj.proofs_summary?.all || [])
            .map((p: any) => p.service_url || p.human_url)
            .filter(Boolean)
            .slice(0, 5);
          return {
            verdict: "FOUND",
            httpStatus: 200,
            profileUrl: `https://keybase.io/${u}`,
            summary: `${userObj.profile?.full_name || u} · ${proofs.length} cryptographic proof(s)`,
            metadata: {
              displayName: userObj.profile?.full_name || u,
              bio: userObj.profile?.bio || undefined,
              location: userObj.profile?.location || undefined,
              verifiedLinks: proofs,
            },
          };
        }
        return { verdict: "NOT_FOUND", httpStatus: 200, summary: "Handle not registered" };
      }
      return { verdict: "ERROR", httpStatus: res.status, summary: `HTTP ${res.status}` };
    },
  },
  {
    id: "medium",
    platform: "Medium",
    category: "CREATOR",
    description: "Public publication & editorial author presence",
    check: async (u) => {
      const res = await fetchWithTimeout(`https://medium.com/@${encodeURIComponent(u)}`);
      if (res.status === 200) {
        const html = await readLimitedText(res, 24000);
        if (html.includes("PAGE NOT FOUND") || html.includes("404")) {
          return { verdict: "NOT_FOUND", httpStatus: 404, summary: "Handle not registered" };
        }
        const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
        return {
          verdict: "FOUND",
          httpStatus: 200,
          profileUrl: `https://medium.com/@${u}`,
          summary: titleMatch?.[1]?.replace(/\s*–\s*Medium.*/i, "").trim() || "Medium author profile",
        };
      }
      if (res.status === 404) return { verdict: "NOT_FOUND", httpStatus: 404, summary: "Handle not registered" };
      if (res.status === 403 || res.status === 429) return { verdict: "RATE_LIMITED", httpStatus: res.status, summary: "WAF / rate limited" };
      return { verdict: "ERROR", httpStatus: res.status, summary: `HTTP ${res.status}` };
    },
  },
  {
    id: "linktree",
    platform: "Linktree",
    category: "CREATOR",
    description: "Public link-in-bio hub & external social directory",
    check: async (u) => {
      const res = await fetchWithTimeout(`https://linktr.ee/${encodeURIComponent(u)}`);
      if (res.status === 200) {
        const html = await readLimitedText(res, 32000);
        if (html.includes("The page you’re looking for doesn’t exist") || html.includes("Page not found")) {
          return { verdict: "NOT_FOUND", httpStatus: 404, summary: "Handle not registered" };
        }
        const socialRegex =
          /https?:\/\/(?:www\.)?(?:linkedin\.com\/(?:in|company)\/[a-z0-9._-]+|github\.com\/[a-z0-9._-]+|x\.com\/[a-z0-9._-]+|twitter\.com\/[a-z0-9._-]+|instagram\.com\/[a-z0-9._-]+|t\.me\/[a-z0-9_]+|medium\.com\/@[a-z0-9._-]+)/gi;
        const verifiedLinks = Array.from(new Set((html.match(socialRegex) || []).slice(0, 8)));
        const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
        const cleanTitle = titleMatch?.[1]?.replace(/\s*\|\s*Linktree.*/i, "").trim();
        return {
          verdict: "FOUND",
          httpStatus: 200,
          profileUrl: `https://linktr.ee/${u}`,
          summary: `${cleanTitle || u} · Linktree hub${verifiedLinks.length > 0 ? ` (${verifiedLinks.length} linked socials)` : ""}`,
          metadata: {
            displayName: cleanTitle || u,
            verifiedLinks,
          },
        };
      }
      if (res.status === 404) return { verdict: "NOT_FOUND", httpStatus: 404, summary: "Handle not registered" };
      if (res.status === 403 || res.status === 429) return { verdict: "RATE_LIMITED", httpStatus: res.status, summary: "Rate limited" };
      return { verdict: "ERROR", httpStatus: res.status, summary: `HTTP ${res.status}` };
    },
  },
  {
    id: "telegram",
    platform: "Telegram",
    category: "BUSINESS",
    description: "Public Telegram handle / business channel verification",
    check: async (u) => {
      if (u.length < 5 || !/^[a-z0-9_]+$/i.test(u)) {
        return { verdict: "NOT_FOUND", summary: "Handle format incompatible with Telegram" };
      }
      const res = await fetchWithTimeout(`https://t.me/${encodeURIComponent(u)}`);
      if (res.status === 200) {
        const html = await readLimitedText(res, 20000);
        const hasTitle = html.includes("tgme_page_title");
        const hasExtra = html.includes("tgme_page_extra");
        if (hasTitle && hasExtra) {
          const nameMatch = html.match(/<div class="tgme_page_title"[^>]*>([\s\S]*?)<\/div>/i);
          const cleanName = nameMatch?.[1]?.replace(/<[^>]+>/g, "").trim() || u;
          return {
            verdict: "FOUND",
            httpStatus: 200,
            profileUrl: `https://t.me/${u}`,
            summary: `Telegram public handle (${cleanName})`,
            metadata: { displayName: cleanName },
          };
        }
        return { verdict: "NOT_FOUND", httpStatus: 200, summary: "Handle unclaimed on Telegram" };
      }
      return { verdict: "ERROR", httpStatus: res.status, summary: `HTTP ${res.status}` };
    },
  },
  {
    id: "behance",
    platform: "Behance",
    category: "CREATOR",
    description: "Architecture, engineering & industrial design portfolio check",
    check: async (u) => {
      const res = await fetchWithTimeout(`https://www.behance.net/${encodeURIComponent(u)}`);
      if (res.status === 200) {
        return {
          verdict: "FOUND",
          httpStatus: 200,
          profileUrl: `https://www.behance.net/${u}`,
          summary: "Behance public portfolio found",
        };
      }
      if (res.status === 404) return { verdict: "NOT_FOUND", httpStatus: 404, summary: "Handle not registered" };
      if (res.status === 403 || res.status === 429) return { verdict: "RATE_LIMITED", httpStatus: res.status, summary: "Rate limited" };
      return { verdict: "ERROR", httpStatus: res.status, summary: `HTTP ${res.status}` };
    },
  },
  {
    id: "dockerhub",
    platform: "Docker Hub",
    category: "DEVELOPER",
    description: "Public Docker organization / engineer namespace",
    check: async (u) => {
      const res = await fetchWithTimeout(`https://hub.docker.com/v2/users/${encodeURIComponent(u)}/`);
      if (res.status === 200) {
        const data: any = await res.json().catch(() => ({}));
        return {
          verdict: "FOUND",
          httpStatus: 200,
          profileUrl: `https://hub.docker.com/u/${u}`,
          summary: `${data.full_name || u}${data.company ? ` (${data.company})` : ""} on Docker Hub`,
          metadata: {
            displayName: data.full_name || u,
            company: data.company || undefined,
            location: data.location || undefined,
          },
        };
      }
      if (res.status === 404) return { verdict: "NOT_FOUND", httpStatus: 404, summary: "Namespace not found" };
      return { verdict: "ERROR", httpStatus: res.status, summary: `HTTP ${res.status}` };
    },
  },
  {
    id: "aboutme",
    platform: "About.me",
    category: "BUSINESS",
    description: "Public professional bio card & personal domain hub",
    check: async (u) => {
      const res = await fetchWithTimeout(`https://about.me/${encodeURIComponent(u)}`);
      if (res.status === 200) {
        const html = await readLimitedText(res, 28000);
        const socialRegex =
          /https?:\/\/(?:www\.)?(?:linkedin\.com\/in\/[a-z0-9._-]+|github\.com\/[a-z0-9._-]+|x\.com\/[a-z0-9._-]+|twitter\.com\/[a-z0-9._-]+|instagram\.com\/[a-z0-9._-]+)/gi;
        const verifiedLinks = Array.from(new Set((html.match(socialRegex) || []).slice(0, 6)));
        return {
          verdict: "FOUND",
          httpStatus: 200,
          profileUrl: `https://about.me/${u}`,
          summary: `Public About.me bio page verified${verifiedLinks.length > 0 ? ` (${verifiedLinks.length} links)` : ""}`,
          metadata: verifiedLinks.length > 0 ? { verifiedLinks } : undefined,
        };
      }
      if (res.status === 404) return { verdict: "NOT_FOUND", httpStatus: 404, summary: "Handle not registered" };
      return { verdict: "ERROR", httpStatus: res.status, summary: `HTTP ${res.status}` };
    },
  },
  {
    id: "gravatar_user",
    platform: "Gravatar (Username)",
    category: "SOCIAL",
    description: "Public Gravatar username directory with linked social accounts",
    check: async (u) => {
      const res = await fetchWithTimeout(`https://gravatar.com/${encodeURIComponent(u)}.json`);
      if (res.status === 200) {
        const data: any = await res.json().catch(() => ({}));
        const entry = data?.entry?.[0];
        if (entry) {
          const verifiedLinks: string[] = [];
          if (Array.isArray(entry.accounts)) {
            for (const acc of entry.accounts) if (acc?.url) verifiedLinks.push(String(acc.url));
          }
          if (Array.isArray(entry.urls)) {
            for (const urlObj of entry.urls) if (urlObj?.value) verifiedLinks.push(String(urlObj.value));
          }
          return {
            verdict: "FOUND",
            httpStatus: 200,
            profileUrl: entry.profileUrl || `https://gravatar.com/${u}`,
            summary: `${entry.displayName || u} · Gravatar username match (${verifiedLinks.length} links)`,
            metadata: {
              displayName: entry.displayName || u,
              bio: entry.aboutMe || undefined,
              avatarUrl: entry.thumbnailUrl || undefined,
              location: entry.currentLocation || undefined,
              verifiedLinks,
            },
          };
        }
      }
      if (res.status === 404) return { verdict: "NOT_FOUND", httpStatus: 404, summary: "Handle not registered" };
      return { verdict: "ERROR", httpStatus: res.status, summary: `HTTP ${res.status}` };
    },
  },
  {
    id: "huggingface",
    platform: "Hugging Face",
    category: "DEVELOPER",
    description: "Public AI/technical organization & contributor profile",
    check: async (u) => {
      const res = await fetchWithTimeout(`https://huggingface.co/api/users/${encodeURIComponent(u)}/overview`);
      if (res.status === 200) {
        const data: any = await res.json().catch(() => ({}));
        if (data?.user || data?.fullname) {
          return {
            verdict: "FOUND",
            httpStatus: 200,
            profileUrl: `https://huggingface.co/${u}`,
            summary: `${data.fullname || data.user || u} on Hugging Face`,
            metadata: {
              displayName: data.fullname || data.user || u,
              avatarUrl: data.avatarUrl || undefined,
            },
          };
        }
      }
      if (res.status === 404) return { verdict: "NOT_FOUND", httpStatus: 404, summary: "Handle not registered" };
      if (res.status === 429) return { verdict: "RATE_LIMITED", httpStatus: 429, summary: "Rate limited" };
      return { verdict: "ERROR", httpStatus: res.status, summary: `HTTP ${res.status}` };
    },
  },
  {
    id: "bitbucket",
    platform: "Bitbucket",
    category: "DEVELOPER",
    description: "Atlassian Bitbucket engineering workspace lookup",
    check: async (u) => {
      const res = await fetchWithTimeout(`https://api.bitbucket.org/2.0/users/${encodeURIComponent(u)}`);
      if (res.status === 200) {
        const data: any = await res.json().catch(() => ({}));
        if (data?.uuid || data?.display_name) {
          return {
            verdict: "FOUND",
            httpStatus: 200,
            profileUrl: data.links?.html?.href || `https://bitbucket.org/${u}/`,
            summary: `${data.display_name || u} (Bitbucket workspace)`,
            metadata: {
              displayName: data.display_name || u,
              avatarUrl: data.links?.avatar?.href || undefined,
            },
          };
        }
      }
      if (res.status === 404) return { verdict: "NOT_FOUND", httpStatus: 404, summary: "Handle not registered" };
      if (res.status === 429) return { verdict: "RATE_LIMITED", httpStatus: 429, summary: "Rate limited" };
      return { verdict: "ERROR", httpStatus: res.status, summary: `HTTP ${res.status}` };
    },
  },
  {
    id: "codepen",
    platform: "CodePen",
    category: "CREATOR",
    description: "Public design & web engineering showcase profile",
    check: async (u) => {
      const res = await fetchWithTimeout(`https://codepen.io/${encodeURIComponent(u)}`);
      if (res.status === 200) {
        const html = await readLimitedText(res, 18000);
        if (html.includes("404 Page Not Found") || html.includes("We couldn't find that page")) {
          return { verdict: "NOT_FOUND", httpStatus: 404, summary: "Handle not registered" };
        }
        return {
          verdict: "FOUND",
          httpStatus: 200,
          profileUrl: `https://codepen.io/${u}`,
          summary: "CodePen public showcase verified",
        };
      }
      if (res.status === 404) return { verdict: "NOT_FOUND", httpStatus: 404, summary: "Handle not registered" };
      if (res.status === 403 || res.status === 429) return { verdict: "RATE_LIMITED", httpStatus: res.status, summary: "Rate limited" };
      return { verdict: "ERROR", httpStatus: res.status, summary: `HTTP ${res.status}` };
    },
  },
  {
    id: "substack",
    platform: "Substack",
    category: "CREATOR",
    description: "Public editorial newsletter & thought-leadership handle",
    check: async (u) => {
      const res = await fetchWithTimeout(`https://substack.com/@${encodeURIComponent(u)}`);
      if (res.status === 200) {
        const html = await readLimitedText(res, 20000);
        if (html.includes("Page not found") || html.includes("This profile doesn't exist")) {
          return { verdict: "NOT_FOUND", httpStatus: 404, summary: "Handle not registered" };
        }
        const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
        const cleanTitle = titleMatch?.[1]?.replace(/\s*\|\s*Substack.*/i, "").trim();
        return {
          verdict: "FOUND",
          httpStatus: 200,
          profileUrl: `https://substack.com/@${u}`,
          summary: `${cleanTitle || u} (Substack creator)`,
          metadata: cleanTitle ? { displayName: cleanTitle } : undefined,
        };
      }
      if (res.status === 404) return { verdict: "NOT_FOUND", httpStatus: 404, summary: "Handle not registered" };
      if (res.status === 403 || res.status === 429) return { verdict: "RATE_LIMITED", httpStatus: res.status, summary: "Rate limited" };
      return { verdict: "ERROR", httpStatus: res.status, summary: `HTTP ${res.status}` };
    },
  },
  {
    id: "kaggle",
    platform: "Kaggle",
    category: "BUSINESS",
    description: "Public data science & analytics professional handle",
    check: async (u) => {
      const res = await fetchWithTimeout(`https://www.kaggle.com/${encodeURIComponent(u)}`);
      if (res.status === 200) {
        const html = await readLimitedText(res, 18000);
        if (html.includes("We couldn't find that page") || html.includes("404")) {
          return { verdict: "NOT_FOUND", httpStatus: 404, summary: "Handle not registered" };
        }
        return {
          verdict: "FOUND",
          httpStatus: 200,
          profileUrl: `https://www.kaggle.com/${u}`,
          summary: "Kaggle public profile verified",
        };
      }
      if (res.status === 404) return { verdict: "NOT_FOUND", httpStatus: 404, summary: "Handle not registered" };
      if (res.status === 403 || res.status === 429) return { verdict: "RATE_LIMITED", httpStatus: res.status, summary: "Rate limited" };
      return { verdict: "ERROR", httpStatus: res.status, summary: `HTTP ${res.status}` };
    },
  },
];

export function listOsintModules(): OsintModuleDescriptor[] {
  return [
    ...USERNAME_VALIDATORS.map((v) => ({
      id: v.id,
      platform: v.platform,
      category: v.category,
      vector: "USERNAME" as const,
      description: v.description,
    })),
    {
      id: "dns_mx_spf_dmarc",
      platform: "DNS Mail Infrastructure (MX/SPF/DMARC)",
      category: "EMAIL_INFRA",
      vector: "EMAIL",
      description: "Live DNS MX, SPF & DMARC corporate mail trust fingerprinting",
    },
    {
      id: "gravatar_email",
      platform: "Gravatar Profile Hash",
      category: "SOCIAL",
      vector: "EMAIL",
      description: "SHA-256/MD5 Gravatar public profile, bio, avatar & linked account discovery",
    },
    {
      id: "github_email_lookup",
      platform: "GitHub Public Email Index",
      category: "DEVELOPER",
      vector: "EMAIL",
      description: "Checks if an email is indexed publicly in GitHub user search",
    },
    {
      id: "corporate_web_meta",
      platform: "Corporate Website Metadata",
      category: "CORPORATE_WEB",
      vector: "DOMAIN",
      description: "SSRF-guarded public homepage OpenGraph, JSON-LD Organization & social link extractor",
    },
  ];
}

/**
 * Live Email DNS/MX/SPF/DMARC Infrastructure Inspection
 */
export async function inspectEmailInfrastructure(emailRaw: string): Promise<{
  infra: EmailInfraReport;
  moduleResult: OsintModuleResult;
}> {
  const started = Date.now();
  const email = emailRaw.trim().toLowerCase();
  const { isCorporate, domain, isFreeMail, isDisposable } = isCorporateBusinessEmail(email);

  let mxRecords: string[] = [];
  let hasSpf = false;
  let hasDmarc = false;

  if (domain) {
    try {
      const mx = await Promise.race([
        dns.resolveMx(domain),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error("MX timeout")), 3000)),
      ]);
      mxRecords = mx
        .sort((a, b) => a.priority - b.priority)
        .map((r) => r.exchange.toLowerCase())
        .slice(0, 6);
    } catch {
      mxRecords = [];
    }

    try {
      const txt = await Promise.race([
        dns.resolveTxt(domain),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error("TXT timeout")), 2500)),
      ]);
      const flat = txt.map((parts) => parts.join("").toLowerCase());
      hasSpf = flat.some((t) => t.startsWith("v=spf1"));
    } catch {}

    try {
      const dmarcTxt = await Promise.race([
        dns.resolveTxt(`_dmarc.${domain}`),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error("DMARC timeout")), 2500)),
      ]);
      const flat = dmarcTxt.map((parts) => parts.join("").toLowerCase());
      hasDmarc = flat.some((t) => t.startsWith("v=dmarc1"));
    } catch {}
  }

  const mxJoined = mxRecords.join(" ");
  let mailProvider = "Unverified / No MX";
  if (mxRecords.length > 0) {
    if (mxJoined.includes("google.com") || mxJoined.includes("googlemail.com")) {
      mailProvider = isFreeMail ? "Gmail (Consumer)" : "Google Workspace (Corporate)";
    } else if (mxJoined.includes("outlook.com") || mxJoined.includes("protection.outlook")) {
      mailProvider = isFreeMail ? "Outlook.com (Consumer)" : "Microsoft 365 (Corporate)";
    } else if (mxJoined.includes("zoho")) {
      mailProvider = isFreeMail ? "Zoho Mail (Free)" : "Zoho Workplace (Corporate)";
    } else if (mxJoined.includes("yahoodns")) {
      mailProvider = "Yahoo Mail (Consumer)";
    } else if (mxJoined.includes("protonmail")) {
      mailProvider = "Proton Mail";
    } else if (mxJoined.includes("mimecast") || mxJoined.includes("pphosted") || mxJoined.includes("barracuda")) {
      mailProvider = "Enterprise Secure Mail Gateway";
    } else {
      mailProvider = isCorporate ? `Dedicated Corporate SMTP (${mxRecords[0]})` : `Hosted Mail (${mxRecords[0]})`;
    }
  }

  const hasValidMx = mxRecords.length > 0;
  let trustScore = 25;
  if (isDisposable) trustScore = 5;
  else if (hasValidMx) {
    trustScore = isCorporate ? 78 : 52;
    if (hasSpf) trustScore += 10;
    if (hasDmarc) trustScore += 12;
  }
  trustScore = Math.min(100, trustScore);

  const infra: EmailInfraReport = {
    email,
    domain,
    isCorporate,
    isFreeMail,
    isDisposable,
    hasValidMx,
    mailProvider,
    mxRecords,
    hasSpf,
    hasDmarc,
    trustScore,
  };

  const moduleResult: OsintModuleResult = {
    moduleId: "dns_mx_spf_dmarc",
    platform: "DNS Mail Infrastructure",
    category: "EMAIL_INFRA",
    vector: "EMAIL",
    target: email,
    verdict: hasValidMx ? "FOUND" : "NOT_FOUND",
    latencyMs: Date.now() - started,
    summary: hasValidMx
      ? `${mailProvider} · MX verified${hasSpf ? " · SPF" : ""}${hasDmarc ? " · DMARC" : ""}`
      : `No active MX records resolved for @${domain || "invalid"}`,
    metadata: {
      mailProvider,
      mxRecords,
      hasSpf,
      hasDmarc,
    },
  };

  return { infra, moduleResult };
}

/**
 * Gravatar Email OSINT Module (extracts public profile JSON + linked accounts for pivoting)
 */
async function probeGravatarEmail(emailRaw: string): Promise<OsintModuleResult> {
  const started = Date.now();
  const email = emailRaw.trim().toLowerCase();
  const md5 = crypto.createHash("md5").update(email).digest("hex");
  const sha256 = crypto.createHash("sha256").update(email).digest("hex");
  try {
    const res = await fetchWithTimeout(`https://gravatar.com/${sha256}.json`);
    if (res.status === 200) {
      const data: any = await res.json().catch(() => ({}));
      const entry = data?.entry?.[0];
      if (entry) {
        const verifiedLinks: string[] = [];
        if (Array.isArray(entry.accounts)) {
          for (const acc of entry.accounts) {
            if (acc?.url) verifiedLinks.push(String(acc.url));
          }
        }
        if (Array.isArray(entry.urls)) {
          for (const u of entry.urls) {
            if (u?.value) verifiedLinks.push(String(u.value));
          }
        }
        return {
          moduleId: "gravatar_email",
          platform: "Gravatar",
          category: "SOCIAL",
          vector: "EMAIL",
          target: email,
          verdict: "FOUND",
          httpStatus: 200,
          profileUrl: entry.profileUrl || `https://gravatar.com/${md5}`,
          latencyMs: Date.now() - started,
          summary: `${entry.displayName || entry.preferredUsername || "Verified Gravatar"} · ${verifiedLinks.length} linked account(s)`,
          metadata: {
            displayName: entry.displayName || entry.preferredUsername,
            bio: entry.aboutMe || undefined,
            avatarUrl: entry.thumbnailUrl || `https://www.gravatar.com/avatar/${md5}?d=404`,
            location: entry.currentLocation || undefined,
            verifiedLinks,
          },
        };
      }
    }
    if (res.status === 404) {
      return {
        moduleId: "gravatar_email",
        platform: "Gravatar",
        category: "SOCIAL",
        vector: "EMAIL",
        target: email,
        verdict: "NOT_FOUND",
        httpStatus: 404,
        latencyMs: Date.now() - started,
        summary: "No public Gravatar profile registered",
      };
    }
    return {
      moduleId: "gravatar_email",
      platform: "Gravatar",
      category: "SOCIAL",
      vector: "EMAIL",
      target: email,
      verdict: "ERROR",
      httpStatus: res.status,
      latencyMs: Date.now() - started,
      summary: `HTTP ${res.status}`,
    };
  } catch (err: any) {
    return {
      moduleId: "gravatar_email",
      platform: "Gravatar",
      category: "SOCIAL",
      vector: "EMAIL",
      target: email,
      verdict: "ERROR",
      latencyMs: Date.now() - started,
      summary: err?.name === "AbortError" ? "Probe timed out" : "Connection error",
    };
  }
}

/**
 * GitHub Email OSINT Module
 */
async function probeGitHubEmail(emailRaw: string): Promise<OsintModuleResult> {
  const started = Date.now();
  const email = emailRaw.trim().toLowerCase();
  try {
    const res = await fetchWithTimeout(
      `https://api.github.com/search/users?q=${encodeURIComponent(`${email} in:email`)}`,
      { headers: { Accept: "application/vnd.github+json" } },
    );
    if (res.status === 200) {
      const data: any = await res.json().catch(() => ({}));
      const match = data?.items?.[0];
      if (match?.login) {
        return {
          moduleId: "github_email_lookup",
          platform: "GitHub (Email Index)",
          category: "DEVELOPER",
          vector: "EMAIL",
          target: email,
          verdict: "FOUND",
          httpStatus: 200,
          profileUrl: match.html_url || `https://github.com/${match.login}`,
          latencyMs: Date.now() - started,
          summary: `Email linked to GitHub handle @${match.login}`,
          metadata: {
            displayName: match.login,
            avatarUrl: match.avatar_url || undefined,
            verifiedLinks: [`https://github.com/${match.login}`],
          },
        };
      }
      return {
        moduleId: "github_email_lookup",
        platform: "GitHub (Email Index)",
        category: "DEVELOPER",
        vector: "EMAIL",
        target: email,
        verdict: "NOT_FOUND",
        httpStatus: 200,
        latencyMs: Date.now() - started,
        summary: "No public GitHub account matched this email",
      };
    }
    if (res.status === 403 || res.status === 429) {
      return {
        moduleId: "github_email_lookup",
        platform: "GitHub (Email Index)",
        category: "DEVELOPER",
        vector: "EMAIL",
        target: email,
        verdict: "RATE_LIMITED",
        httpStatus: res.status,
        latencyMs: Date.now() - started,
        summary: "GitHub search rate limit reached",
      };
    }
    return {
      moduleId: "github_email_lookup",
      platform: "GitHub (Email Index)",
      category: "DEVELOPER",
      vector: "EMAIL",
      target: email,
      verdict: "ERROR",
      httpStatus: res.status,
      latencyMs: Date.now() - started,
      summary: `HTTP ${res.status}`,
    };
  } catch (err: any) {
    return {
      moduleId: "github_email_lookup",
      platform: "GitHub (Email Index)",
      category: "DEVELOPER",
      vector: "EMAIL",
      target: email,
      verdict: "ERROR",
      latencyMs: Date.now() - started,
      summary: err?.name === "AbortError" ? "Probe timed out" : "Connection error",
    };
  }
}

/**
 * SSRF-Hardened Corporate Website Metadata & Social Handle Extractor
 */
async function probeCorporateWebsite(domain: string): Promise<OsintModuleResult> {
  const started = Date.now();
  const safe = await isSafePublicDomain(domain);
  if (!safe) {
    return {
      moduleId: "corporate_web_meta",
      platform: "Corporate Website",
      category: "CORPORATE_WEB",
      vector: "DOMAIN",
      target: domain,
      verdict: "ERROR",
      latencyMs: Date.now() - started,
      summary: "Domain blocked by public DNS/SSRF safety filter",
    };
  }

  try {
    let url = `https://${domain}`;
    let res = await fetchWithTimeout(url, {}, 4500).catch(() => null);
    if (!res || res.status >= 400) {
      const wwwUrl = `https://www.${domain}`;
      const wwwSafe = await isSafePublicDomain(`www.${domain}`);
      if (wwwSafe) {
        const wwwRes = await fetchWithTimeout(wwwUrl, {}, 4500).catch(() => null);
        if (wwwRes && wwwRes.status >= 200 && wwwRes.status < 400) {
          url = wwwUrl;
          res = wwwRes;
        }
      }
    }
    if (res && res.status >= 200 && res.status < 400) {
      const html = await readLimitedText(res, 65536);
      const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const descMatch =
        html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i) ||
        html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i);
      const siteNameMatch = html.match(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)["']/i);

      const websiteTitle = (siteNameMatch?.[1] || titleMatch?.[1] || domain).replace(/\s+/g, " ").trim().slice(0, 120);
      const websiteDescription = descMatch?.[1]?.replace(/\s+/g, " ").trim().slice(0, 220);

      // Extract public social URLs for cross-scan pivoting
      const socialRegex =
        /https?:\/\/(?:www\.)?(?:linkedin\.com\/(?:company|in)\/[a-z0-9._-]+|github\.com\/[a-z0-9._-]+|gitlab\.com\/[a-z0-9._-]+|x\.com\/[a-z0-9._-]+|twitter\.com\/[a-z0-9._-]+|instagram\.com\/[a-z0-9._-]+|facebook\.com\/[a-z0-9._-]+|tiktok\.com\/@[a-z0-9._-]+|youtube\.com\/@[a-z0-9._-]+|linktr\.ee\/[a-z0-9._-]+|t\.me\/[a-z0-9_]+)/gi;
      const foundSocials = Array.from(new Set((html.match(socialRegex) || []).slice(0, 10)));

      return {
        moduleId: "corporate_web_meta",
        platform: "Corporate Website",
        category: "CORPORATE_WEB",
        vector: "DOMAIN",
        target: domain,
        verdict: "FOUND",
        httpStatus: res.status,
        profileUrl: url,
        latencyMs: Date.now() - started,
        summary: `${websiteTitle}${foundSocials.length > 0 ? ` · ${foundSocials.length} social link(s) discovered` : ""}`,
        metadata: {
          company: websiteTitle,
          websiteTitle,
          websiteDescription,
          verifiedLinks: foundSocials,
        },
      };
    }

    if (!res) {
      return {
        moduleId: "corporate_web_meta",
        platform: "Corporate Website",
        category: "CORPORATE_WEB",
        vector: "DOMAIN",
        target: domain,
        verdict: "ERROR",
        latencyMs: Date.now() - started,
        summary: "Website unreachable over HTTPS",
      };
    }

    return {
      moduleId: "corporate_web_meta",
      platform: "Corporate Website",
      category: "CORPORATE_WEB",
      vector: "DOMAIN",
      target: domain,
      verdict: "NOT_FOUND",
      httpStatus: res.status,
      latencyMs: Date.now() - started,
      summary: `Corporate web endpoint returned HTTP ${res.status}`,
    };
  } catch (err: any) {
    return {
      moduleId: "corporate_web_meta",
      platform: "Corporate Website",
      category: "CORPORATE_WEB",
      vector: "DOMAIN",
      target: domain,
      verdict: "ERROR",
      latencyMs: Date.now() - started,
      summary: err?.name === "AbortError" ? "Website probe timed out" : "Website unreachable over HTTPS",
    };
  }
}

/**
 * Bounded Asynchronous Worker Pool (kaifcodec/user-scanner high-throughput pattern)
 */
async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;

  async function loop() {
    while (true) {
      const idx = nextIndex++;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx]);
    }
  }

  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(Array.from({ length: workerCount }, () => loop()));
  return results;
}

/**
 * Extract secondary pivot handles from discovered social links across all found modules
 */
function extractPivotHandles(results: OsintModuleResult[], alreadyScanned: Set<string>): string[] {
  const pivots = new Set<string>();
  const reserved = new Set([
    "share",
    "intent",
    "home",
    "explore",
    "login",
    "signup",
    "company",
    "about",
    "contact",
    "privacy",
    "terms",
    "search",
    "reel",
    "p",
  ]);
  for (const r of results) {
    if (r.verdict !== "FOUND") continue;
    for (const link of r.metadata?.verifiedLinks || []) {
      const patterns = [
        /github\.com\/([a-z0-9_-]{3,32})/i,
        /gitlab\.com\/([a-z0-9._-]{3,32})/i,
        /(?:x\.com|twitter\.com)\/([a-z0-9_]{3,32})/i,
        /instagram\.com\/([a-z0-9._]{3,32})/i,
        /linktr\.ee\/([a-z0-9._-]{3,32})/i,
        /keybase\.io\/([a-z0-9_]{3,32})/i,
        /dev\.to\/([a-z0-9_]{3,32})/i,
        /medium\.com\/@([a-z0-9._-]{3,32})/i,
        /linkedin\.com\/(?:in|company)\/([a-z0-9_-]{3,32})/i,
        /t\.me\/([a-z0-9_]{5,32})/i,
      ];
      for (const re of patterns) {
        const m = link.match(re);
        const handle = m?.[1]?.replace(/\.+$/, "").toLowerCase();
        if (handle && !alreadyScanned.has(handle) && !reserved.has(handle)) {
          pivots.add(handle);
        }
      }
    }
  }
  return Array.from(pivots).slice(0, 3);
}

export interface RunUserScannerOptions {
  username?: string;
  usernames?: string[];
  email?: string | null;
  fullName?: string;
  company?: string | null;
  wildcardPattern?: string;
  maxPermutations?: number;
  categories?: OsintCategory[];
  enablePivot?: boolean;
  concurrency?: number;
}

/**
 * Primary Entry Point: Executes a full multi-vector kaifcodec/user-scanner sweep
 */
export async function runUserScanner(options: RunUserScannerOptions): Promise<UserScannerReport> {
  const startedAt = Date.now();
  const scanId = `OSINT-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
  const concurrency = options.concurrency || DEFAULT_CONCURRENCY;
  const allowedCategories =
    options.categories && options.categories.length > 0 ? new Set(options.categories) : null;

  const baseUsernames =
    options.usernames && options.usernames.length > 0
      ? options.usernames.slice(0, 6)
      : generateUsernamePermutations({
          username: options.username,
          fullName: options.fullName,
          email: options.email,
          company: options.company,
          wildcardPattern: options.wildcardPattern,
          maxCount: options.maxPermutations ?? (options.wildcardPattern ? 6 : 4),
        });

  const email = options.email?.trim().toLowerCase() || undefined;
  const emailCheck = email ? isCorporateBusinessEmail(email) : null;
  const corporateDomain = emailCheck?.isCorporate ? emailCheck.domain : undefined;

  const allResults: OsintModuleResult[] = [];
  let emailInfra: EmailInfraReport | undefined;

  // Phase 1: Email Infrastructure, Gravatar, GitHub Email & Corporate Website Probes
  const phase1Tasks: Array<() => Promise<OsintModuleResult>> = [];
  if (email) {
    if (!allowedCategories || allowedCategories.has("EMAIL_INFRA")) {
      phase1Tasks.push(async () => {
        const { infra, moduleResult } = await inspectEmailInfrastructure(email);
        emailInfra = infra;
        return moduleResult;
      });
    }
    if (!allowedCategories || allowedCategories.has("SOCIAL")) {
      phase1Tasks.push(() => probeGravatarEmail(email));
    }
    if (!allowedCategories || allowedCategories.has("DEVELOPER")) {
      phase1Tasks.push(() => probeGitHubEmail(email));
    }
  }
  if (corporateDomain && (!allowedCategories || allowedCategories.has("CORPORATE_WEB"))) {
    phase1Tasks.push(() => probeCorporateWebsite(corporateDomain));
  }

  // Phase 2: Username Validator Matrix across selected modules
  const activeValidators = USERNAME_VALIDATORS.filter(
    (v) => !allowedCategories || allowedCategories.has(v.category),
  );

  const primaryUsernameTasks: Array<() => Promise<OsintModuleResult>> = [];
  for (const targetUsername of baseUsernames) {
    for (const validator of activeValidators) {
      primaryUsernameTasks.push(async () => {
        const t0 = Date.now();
        try {
          const outcome = await validator.check(targetUsername);
          return {
            moduleId: validator.id,
            platform: validator.platform,
            category: validator.category,
            vector: "USERNAME",
            target: targetUsername,
            latencyMs: Date.now() - t0,
            ...outcome,
          };
        } catch (err: any) {
          return {
            moduleId: validator.id,
            platform: validator.platform,
            category: validator.category,
            vector: "USERNAME",
            target: targetUsername,
            verdict: "ERROR",
            latencyMs: Date.now() - t0,
            summary: err?.name === "AbortError" ? "Probe timed out" : "Network error",
          };
        }
      });
    }
  }

  const initialResults = await runWithConcurrency(
    [...phase1Tasks, ...primaryUsernameTasks],
    concurrency,
    (task) => task(),
  );
  allResults.push(...initialResults);

  // Phase 3: Cross-Scan Pivot Engine
  const scannedHandles = new Set(baseUsernames.map((u) => u.toLowerCase()));
  const pivotedHandles =
    options.enablePivot !== false ? extractPivotHandles(initialResults, scannedHandles) : [];

  if (pivotedHandles.length > 0) {
    const pivotValidators = activeValidators.filter((v) =>
      ["github", "gitlab", "devto", "bluesky", "keybase", "medium", "linktree", "gravatar_user", "telegram", "huggingface"].includes(v.id),
    );
    const pivotTasks: Array<() => Promise<OsintModuleResult>> = [];
    for (const handle of pivotedHandles) {
      for (const validator of pivotValidators) {
        pivotTasks.push(async () => {
          const t0 = Date.now();
          try {
            const outcome = await validator.check(handle);
            return {
              moduleId: validator.id,
              platform: validator.platform,
              category: validator.category,
              vector: "PIVOT",
              target: handle,
              latencyMs: Date.now() - t0,
              ...outcome,
            };
          } catch {
            return {
              moduleId: validator.id,
              platform: validator.platform,
              category: validator.category,
              vector: "PIVOT",
              target: handle,
              verdict: "ERROR",
              latencyMs: Date.now() - t0,
              summary: "Pivot probe error",
            };
          }
        });
      }
    }
    const pivotResults = await runWithConcurrency(pivotTasks, concurrency, (t) => t());
    allResults.push(...pivotResults);
  }

  const found = allResults.filter((r) => r.verdict === "FOUND");
  const notFound = allResults.filter((r) => r.verdict === "NOT_FOUND");
  const errors = allResults.filter((r) => r.verdict === "ERROR" || r.verdict === "RATE_LIMITED");
  const categoriesMatched = Array.from(new Set(found.map((f) => f.category)));

  const firstAvatar = found.find((f) => f.metadata?.avatarUrl)?.metadata?.avatarUrl;
  const firstCompany = found.find((f) => f.metadata?.company)?.metadata?.company;
  const firstLocation = found.find((f) => f.metadata?.location)?.metadata?.location;
  const firstBio = found.find((f) => f.metadata?.bio)?.metadata?.bio;

  return {
    scanId,
    scannedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    targets: {
      usernames: baseUsernames,
      email,
      domain: corporateDomain,
      pivotedHandles,
    },
    emailInfra,
    results: allResults,
    summary: {
      totalChecked: allResults.length,
      foundCount: found.length,
      notFoundCount: notFound.length,
      errorOrLimitedCount: errors.length,
      categoriesMatched,
      discoveredAvatarUrl: firstAvatar,
      discoveredCompany: firstCompany,
      discoveredLocation: firstLocation,
      discoveredBio: firstBio,
    },
  };
}

/**
 * Formats an OSINT UserScannerReport as RFC-4180 CSV for dossier exports
 */
export function formatOsintReportToCsv(report: UserScannerReport): string {
  const esc = (v: unknown) => {
    const str = String(v ?? "").replace(/"/g, '""');
    return `"${str}"`;
  };
  const header = [
    "Scan ID",
    "Vector",
    "Target",
    "Platform",
    "Category",
    "Verdict",
    "HTTP Status",
    "Latency (ms)",
    "Profile URL",
    "Summary",
  ].join(",");
  const rows = report.results.map((r) =>
    [
      report.scanId,
      r.vector,
      r.target,
      r.platform,
      r.category,
      r.verdict,
      r.httpStatus ?? "",
      r.latencyMs,
      r.profileUrl ?? "",
      r.summary,
    ]
      .map(esc)
      .join(","),
  );
  return [header, ...rows].join("\n");
}
