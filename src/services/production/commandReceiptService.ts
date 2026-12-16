import crypto from "crypto";
import type Database from "better-sqlite3";

export interface IdempotentReceiptOutcome<T> {
  replayed: boolean;
  statusCode: number;
  body: T;
}

export class IdempotencyConflictError extends Error {
  statusCode = 409;
  code = "IDEMPOTENCY_PAYLOAD_CONFLICT";
  constructor(message: string) {
    super(message);
    this.name = "IdempotencyConflictError";
  }
}

export function hashCommandPayload(payload: unknown): string {
  const canonical = JSON.stringify(payload ?? {}, (_, val) => {
    if (val && typeof val === "object" && !Array.isArray(val)) {
      return Object.keys(val)
        .sort()
        .reduce((acc: Record<string, unknown>, k) => {
          acc[k] = (val as Record<string, unknown>)[k];
          return acc;
        }, {});
    }
    return val;
  });
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

/**
 * Checks idempotency receipt inside an active SQLite transaction.
 * - If not found: returns null (caller proceeds to execute & call storeCommandReceipt).
 * - If found with same payload_hash: returns cached response (`replayed: true`).
 * - If found with different payload_hash: throws IdempotencyConflictError (HTTP 409).
 */
export function lookupCommandReceipt<T>(
  db: Database.Database,
  commandKey: string | undefined | null,
  commandType: string,
  payload: unknown,
): IdempotentReceiptOutcome<T> | null {
  const key = String(commandKey || "").trim();
  if (!key) return null;

  const row = db
    .prepare(
      `SELECT command_key, command_type, payload_hash, status_code, response_json
       FROM domain_command_receipts
       WHERE command_key = ?`,
    )
    .get(key) as
    | {
        command_key: string;
        command_type: string;
        payload_hash: string;
        status_code: number;
        response_json: string;
      }
    | undefined;

  if (!row) return null;

  const incomingHash = hashCommandPayload({ commandType, payload });
  if (row.payload_hash !== incomingHash || row.command_type !== commandType) {
    throw new IdempotencyConflictError(
      `Idempotency key '${key}' was already used with a different command or payload.`,
    );
  }

  return {
    replayed: true,
    statusCode: row.status_code || 200,
    body: JSON.parse(row.response_json) as T,
  };
}

export function findCommandReceipt<T = any>(
  db: Database.Database,
  commandKey: string | undefined | null,
  payload: unknown,
  commandType?: string,
): T | null {
  const key = String(commandKey || "").trim();
  if (!key) return null;

  const row = db
    .prepare(
      `SELECT command_key, command_type, payload_hash, status_code, response_json
       FROM domain_command_receipts
       WHERE command_key = ?`,
    )
    .get(key) as
    | {
        command_key: string;
        command_type: string;
        payload_hash: string;
        status_code: number;
        response_json: string;
      }
    | undefined;

  if (!row) return null;

  const effectiveType = commandType || row.command_type;
  const incomingHash = hashCommandPayload({ commandType: effectiveType, payload });
  const bareHash = hashCommandPayload(payload);

  if (row.payload_hash !== incomingHash && row.payload_hash !== bareHash) {
    throw new IdempotencyConflictError(
      `Idempotency key '${key}' was already used with a different command or payload.`,
    );
  }

  return JSON.parse(row.response_json) as T;
}

export function storeCommandReceipt(
  db: Database.Database,
  commandKey: string | undefined | null,
  commandType: string,
  arg4: any,
  arg5: any,
  arg6: any,
  arg7?: any,
): void {
  const key = String(commandKey || "").trim();
  if (!key) return;

  let actor = "SYSTEM";
  let payload: unknown = {};
  let body: unknown = {};
  let statusCode = 200;

  if (typeof arg4 === "string") {
    // Signature: (db, commandKey, commandType, actor, payload, body, statusCode)
    actor = arg4;
    payload = arg5;
    body = arg6;
    statusCode = typeof arg7 === "number" ? arg7 : 200;
  } else {
    // Signature: (db, commandKey, commandType, payload, statusCode, body, actor)
    payload = arg4;
    statusCode = typeof arg5 === "number" ? arg5 : 200;
    body = arg6;
    actor = typeof arg7 === "string" ? arg7 : "SYSTEM";
  }

  const payloadHash = hashCommandPayload({ commandType, payload });
  db.prepare(
    `INSERT OR IGNORE INTO domain_command_receipts (
       command_key, command_type, payload_hash, status_code, response_json, actor
     ) VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(key, commandType, payloadHash, statusCode, JSON.stringify(body), actor);
}
