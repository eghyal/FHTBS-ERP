type ServerPinVerifier = (
  username: string | undefined | null,
  pin: string | number | undefined | null,
) => boolean;

type ServerHasPinResolver = (username: string | undefined | null) => boolean;

let serverPinVerifier: ServerPinVerifier | null = null;
let serverHasPinResolver: ServerHasPinResolver | null = null;

export const registerServerDailyPinHooks = (hooks: {
  verify: ServerPinVerifier;
  hasPin: ServerHasPinResolver;
}): void => {
  serverPinVerifier = hooks.verify;
  serverHasPinResolver = hooks.hasPin;
};

export const isValidSixDigitPin = (
  pin: string | number | undefined | null,
): boolean => {
  if (pin === undefined || pin === null) return false;
  return /^\d{6}$/.test(String(pin).trim());
};

/**
 * Legacy helper preserved only as a no-op so any leftover non-critical callers
 * never fabricate or expose algorithmic Daily Auth Keys.
 * Daily Auth PINs are strictly user-defined 6-digit numeric secrets.
 */
export const setClientDailyAuthKeyCache = (
  _username: string | undefined | null,
  _key: string | undefined | null,
  _dateStr?: string,
): void => {
  // No-op: Daily Auth PINs are never cached in plaintext on the client.
};

export const getDailyAuthKey = (
  _username: string | undefined | null,
): string => {
  return "";
};

export const hasUserDailyPin = (
  username: string | undefined | null,
): boolean => {
  if (!username) return false;
  if (serverHasPinResolver) {
    return serverHasPinResolver(username);
  }
  return false;
};

export const isValidDailyAuthKey = (
  username: string | undefined | null,
  pin: string | number | undefined | null,
): boolean => {
  if (!username || !isValidSixDigitPin(pin)) return false;
  if (serverPinVerifier) {
    return serverPinVerifier(username, String(pin).trim());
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
}): {
  ok: boolean;
  status?: number;
  code?: string;
  error?: string;
  reason?: string;
} => {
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
  if (!hasUserDailyPin(params.userIdentifier)) {
    return {
      ok: false,
      status: 400,
      code: "DAILY_PIN_NOT_SET",
      error: "Daily Auth PIN is not set. Please configure your 6-digit PIN in profile settings.",
    };
  }
  if (!params.pin || !isValidDailyAuthKey(params.userIdentifier, params.pin)) {
    return {
      ok: false,
      status: 400,
      error: `Valid 6-digit Daily Auth PIN is required to override ${params.gateName}.`,
    };
  }
  return { ok: true, reason: cleanReason };
};
