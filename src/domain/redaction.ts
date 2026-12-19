/**
 * Pure Functional Boundary Redaction (`SECRET_DENYLIST` + `CARRIER_RX`).
 *
 * Strictly zero I/O imports. Sanitizes ACP / handoff envelopes and nested
 * payloads before they cross process, MCP, or agent-to-agent boundaries.
 */

export const REDACTION_PLACEHOLDER = "[REDACTED]";

/**
 * Key-name patterns for fields whose values must never cross ACP/handoff
 * boundaries unredacted.
 */
export const SECRET_DENYLIST: readonly RegExp[] = Object.freeze([
  /^SAIR_API_KEY$/i,
  /^OPENAI_API_KEY$/i,
  /^ANTHROPIC_API_KEY$/i,
  /API[_-]?KEY$/i,
  /SECRET$/i,
  /TOKEN$/i,
  /PASS(?:WORD|WD)$/i,
  /^AUTHORIZATION$/i,
  /^PROXY[-_]?AUTHORIZATION$/i,
  /^COOKIE$/i,
  /^SET[-_]?COOKIE$/i,
  /^PRIVATE[-_]?KEY$/i,
  /^CREDENTIAL(?:S)?$/i,
]);

/**
 * Carrier regex matching embedded credential/token values inside free-form
 * text (Bearer headers, provider keys, GitHub/Slack tokens, JWTs, PEM blocks,
 * and `key=value` / `key: value` credential assignments).
 */
export const CARRIER_RX = new RegExp(
  [
    "-----BEGIN [A-Z ]*PRIVATE KEY-----[\\s\\S]*?-----END [A-Z ]*PRIVATE KEY-----",
    "\\bBearer\\s+[A-Za-z0-9._~+/=-]{12,}",
    "\\bBasic\\s+[A-Za-z0-9+/=]{12,}",
    "\\bAKIA[0-9A-Z]{16}\\b",
    "\\bgh[pousr]_[A-Za-z0-9_]{20,}\\b",
    "\\bxox[abprs]-[A-Za-z0-9-]{10,}\\b",
    "\\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{16,}\\b",
    "\\beyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\b",
    "\\b(?:api[_-]?key|secret|password|passwd|token|authorization)\\b\\s*[:=]\\s*['\"]?[A-Za-z0-9+/_.-]{12,}['\"]?",
  ].join("|"),
  "gi",
);

/**
 * Returns true when an envelope/header/env key matches `SECRET_DENYLIST`.
 */
export function isDeniedSecretKey(key: string): boolean {
  return SECRET_DENYLIST.some((pattern) => {
    pattern.lastIndex = 0;
    return pattern.test(key);
  });
}

/**
 * Scrubs any `CARRIER_RX` credential carriers from a string.
 */
export function redactCarrierText(
  text: string,
  replacement: string = REDACTION_PLACEHOLDER,
): string {
  CARRIER_RX.lastIndex = 0;
  return text.replace(CARRIER_RX, replacement);
}

function redactRecursive(
  value: unknown,
  seen: WeakSet<object>,
  replacement: string,
): unknown {
  if (typeof value === "string") {
    return redactCarrierText(value, replacement);
  }
  if (
    value === null ||
    typeof value === "number" ||
    typeof value === "boolean" ||
    typeof value === "undefined" ||
    typeof value === "bigint" ||
    typeof value === "symbol"
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      return "[CIRCULAR]";
    }
    seen.add(value);
    return value.map((item) => redactRecursive(item, seen, replacement));
  }
  if (typeof value === "object") {
    if (seen.has(value)) {
      return "[CIRCULAR]";
    }
    seen.add(value);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === "__proto__" || k === "constructor" || k === "prototype") {
        continue;
      }
      if (isDeniedSecretKey(k)) {
        out[k] = replacement;
      } else {
        out[k] = redactRecursive(v, seen, replacement);
      }
    }
    return out;
  }
  return value;
}

/**
 * Deeply redacts any value (string, array, or object) using `SECRET_DENYLIST`
 * for property keys and `CARRIER_RX` for string values without mutating input.
 */
export function redactBoundaryValue<T>(
  value: T,
  replacement: string = REDACTION_PLACEHOLDER,
): T {
  return redactRecursive(value, new WeakSet<object>(), replacement) as T;
}

export interface AcpHandoffEnvelope {
  readonly protocol?: string;
  readonly handoffId?: string;
  readonly headers?: Readonly<Record<string, unknown>>;
  readonly env?: Readonly<Record<string, unknown>>;
  readonly payload?: unknown;
  readonly [key: string]: unknown;
}

/**
 * Boundary redaction helper for ACP / handoff envelopes.
 * Returns a deeply sanitized clone safe to cross agent/MCP/IPC boundaries.
 */
export function redactAcpHandoffEnvelope<T extends AcpHandoffEnvelope>(
  envelope: T,
  replacement: string = REDACTION_PLACEHOLDER,
): T {
  return redactBoundaryValue(envelope, replacement);
}
