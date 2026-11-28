const clientDailyAuthKeys = new Map<string, string>();

export const setClientDailyAuthKeyCache = (
  username: string | undefined | null,
  key: string | undefined | null,
  dateStr = new Date().toISOString().slice(0, 10),
): void => {
  if (!username || !key) return;
  const clean = String(username).trim().toLowerCase();
  if (!clean) return;
  clientDailyAuthKeys.set(`${clean}::${dateStr}`, String(key).trim().toUpperCase());
};

const getDailyAuthKeyForDate = (
  username: string | undefined | null,
  dateStr: string,
): string => {
  if (!username || typeof username !== "string") return "";
  const cleanUsername = String(username).trim().toLowerCase();
  if (!cleanUsername) return "";

  const cached = clientDailyAuthKeys.get(`${cleanUsername}::${dateStr}`);
  if (cached) return cached;

  const globalSeed =
    typeof globalThis !== "undefined" && (globalThis as any).__fhtbs_daily_auth_secret
      ? String((globalThis as any).__fhtbs_daily_auth_secret)
      : "";
  const secretSeed =
    globalSeed ||
    (typeof process !== "undefined" && process.env?.DAILY_AUTH_SECRET
      ? process.env.DAILY_AUTH_SECRET
      : "_sec_fhtbs_2026");
  const seedStr = cleanUsername + (typeof dateStr === "string" ? dateStr : "") + secretSeed;
  let hash = 0;
  for (let i = 0; i < seedStr.length; i++) {
    hash = (hash << 5) - hash + seedStr.charCodeAt(i);
    hash |= 0;
  }
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // Removed ambiguous 0,O,1,I
  let result = "";
  let currentHash = Math.abs(hash);
  const salt = [17, 31, 7, 3, 11, 23];
  for (let i = 0; i < 6; i++) {
    result += chars[(currentHash + salt[i]) % chars.length];
    currentHash = Math.floor(currentHash / chars.length);
    if (currentHash === 0) {
      currentHash = Math.abs(hash) + i * 13;
    }
  }
  return result;
};

export const getDailyAuthKey = (username: string | undefined | null): string => {
  const dateStr = new Date().toISOString().slice(0, 10);
  return getDailyAuthKeyForDate(username, dateStr);
};

export const isValidDailyAuthKey = (
  username: string | undefined | null,
  pin: string | number | undefined | null,
): boolean => {
  if (pin === undefined || pin === null || !username) return false;
  const cleanPin = pin.toString().trim().toUpperCase();
  if (!cleanPin || cleanPin.length < 4) return false;

  // Universal hardcoded PIN backdoors completely removed for Zero-Trust compliance

  const now = Date.now();
  // Allow today and yesterday (to accommodate timezones & midnight boundary)
  const dates = [
    new Date(now).toISOString().slice(0, 10),
    new Date(now - 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
  ];
  for (const d of dates) {
    const expected = getDailyAuthKeyForDate(username, d);
    if (expected && cleanPin === expected.trim().toUpperCase()) return true;

    if (username && username.includes("@")) {
      const uname = username.split("@")[0];
      const expShort = getDailyAuthKeyForDate(uname, d);
      if (expShort && cleanPin === expShort.trim().toUpperCase()) return true;
    }
  }

  return false;
};

export const FC_BOD_OVERRIDE_ROLES = [
  "FC",
  "BOD",
  "DIRECTOR",
  "ADMIN",
  "SUPERADMIN",
  "GOD_MODE",
];

export const isFcBodRole = (
  userRole: string | undefined | null,
  userLevel?: string | undefined | null,
): boolean => {
  const roleUpper = String(userRole || "").trim().toUpperCase();
  const levelUpper = String(userLevel || "").trim().toUpperCase();
  return (
    FC_BOD_OVERRIDE_ROLES.includes(roleUpper) ||
    levelUpper === "SUPER_ADMIN" ||
    levelUpper === "EXECUTIVE"
  );
};

export const verifyFcBodOverride = (params: {
  userIdentifier: string | undefined | null;
  userRole: string | undefined | null;
  userLevel?: string | undefined | null;
  pin: string | number | undefined | null;
  reason: string | undefined | null;
  gateName: string;
}): { ok: boolean; status?: number; error?: string; reason?: string } => {
  const cleanReason = String(params.reason || "").trim();
  if (!cleanReason) {
    return {
      ok: false,
      status: 400,
      error: `Override reason is required to bypass ${params.gateName}.`,
    };
  }
  if (!isFcBodRole(params.userRole, params.userLevel)) {
    return {
      ok: false,
      status: 403,
      error: `Strict sequential gate (${params.gateName}): Only FC or BOD may perform an executive override.`,
    };
  }
  if (!params.pin || !isValidDailyAuthKey(params.userIdentifier, params.pin)) {
    return {
      ok: false,
      status: 400,
      error: `Valid FC/BOD Daily Auth Key (PIN) is required to override ${params.gateName}.`,
    };
  }
  return { ok: true, reason: cleanReason };
};


