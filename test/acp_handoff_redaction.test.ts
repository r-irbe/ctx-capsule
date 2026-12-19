import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CARRIER_RX,
  REDACTION_PLACEHOLDER,
  SECRET_DENYLIST,
  isDeniedSecretKey,
  redactAcpHandoffEnvelope,
  redactBoundaryValue,
  redactCarrierText,
} from "../src/domain/index.ts";

describe("ACP/handoff boundary redaction (SECRET_DENYLIST + CARRIER_RX)", () => {
  it("exposes frozen SECRET_DENYLIST and CARRIER_RX", () => {
    assert.ok(Array.isArray(SECRET_DENYLIST));
    assert.ok(Object.isFrozen(SECRET_DENYLIST));
    assert.ok(SECRET_DENYLIST.length >= 10);
    assert.ok(CARRIER_RX instanceof RegExp);
  });

  it("identifies denied secret keys without false positives on safe metadata keys", () => {
    for (const key of [
      "SAIR_API_KEY",
      "OPENAI_API_KEY",
      "ANTHROPIC_API_KEY",
      "Authorization",
      "cookie",
      "session_token",
      "db_password",
      "custom_secret",
      "private_key",
    ]) {
      assert.equal(isDeniedSecretKey(key), true, `expected ${key} to be denied`);
    }

    for (const safeKey of ["handoffId", "protocol", "model", "maxTokens", "capsuleId", "summary"]) {
      assert.equal(isDeniedSecretKey(safeKey), false, `expected ${safeKey} to be allowed`);
    }
  });

  it("scrubs embedded credential carriers from free-form text", () => {
    const fakeBearer = ["Bear", "er ", "tok_", "a".repeat(24)].join("");
    const fakeGh = ["gh", "p_", "x".repeat(24)].join("");
    const fakeAws = ["AK", "IA", "0123456789ABCDEF"].join("");
    const fakeJwt = ["eyJ", "hbGciOiJIUzI1NiJ9", ".", "eyJzdWIiOiIxMjM0NTY3ODkwIn0", ".", "sig_1234567890ab"].join("");
    const fakePem = [
      "-----BEGIN ",
      "RSA PRIVATE KEY-----",
      "\nMIIBOgIBAAJBALe\n",
      "-----END ",
      "RSA PRIVATE KEY-----",
    ].join("");
    const fakeAssign = ["api_", "key=", "val_", "z".repeat(16)].join("");

    const input = [
      `auth=${fakeBearer}`,
      `gh=${fakeGh}`,
      `aws=${fakeAws}`,
      `jwt=${fakeJwt}`,
      `pem=${fakePem}`,
      `inline ${fakeAssign}`,
      "safe=keep-this-context",
    ].join("\n");

    const scrubbed = redactCarrierText(input);
    for (const secret of [fakeBearer, fakeGh, fakeAws, fakeJwt, fakePem, fakeAssign]) {
      assert.equal(scrubbed.includes(secret), false, "carrier must not survive redaction");
    }
    assert.ok(scrubbed.includes(REDACTION_PLACEHOLDER));
    assert.ok(scrubbed.includes("safe=keep-this-context"));
  });

  it("redacts ACP/handoff envelopes deeply without mutating the source object", () => {
    const fakeOpenAi = ["sk-", "proj-", "a".repeat(24)].join("");
    const fakeGh = ["gh", "o_", "b".repeat(24)].join("");
    const fakeBearer = ["Bear", "er ", "hdr_", "c".repeat(20)].join("");

    const envelope = {
      protocol: "acp/1.0",
      handoffId: "hoff-001",
      headers: {
        Authorization: fakeBearer,
        "x-capsule-trace": "trace-42",
      },
      env: {
        OPENAI_API_KEY: fakeOpenAi,
        PATH: "/usr/local/bin",
      },
      payload: {
        summary: `Using token ${fakeGh} for upstream sync`,
        messages: [
          { role: "user", content: "Pack context for module A" },
          { role: "assistant", content: `Found key ${fakeOpenAi}` },
        ],
        credentials: { nested: "should-not-leak" },
      },
    };

    const redacted = redactAcpHandoffEnvelope(envelope);

    assert.equal(redacted.protocol, "acp/1.0");
    assert.equal(redacted.handoffId, "hoff-001");
    assert.equal(redacted.headers?.Authorization, REDACTION_PLACEHOLDER);
    assert.equal(redacted.headers?.["x-capsule-trace"], "trace-42");
    assert.equal(redacted.env?.OPENAI_API_KEY, REDACTION_PLACEHOLDER);
    assert.equal(redacted.env?.PATH, "/usr/local/bin");

    const payload = redacted.payload as {
      summary: string;
      messages: Array<{ role: string; content: string }>;
      credentials: unknown;
    };
    assert.equal(payload.credentials, REDACTION_PLACEHOLDER);
    assert.equal(payload.summary.includes(fakeGh), false);
    assert.equal(payload.messages[0].content, "Pack context for module A");
    assert.equal(payload.messages[1].content.includes(fakeOpenAi), false);

    // Source object remains unmutated
    assert.equal(envelope.headers.Authorization, fakeBearer);
    assert.equal(envelope.env.OPENAI_API_KEY, fakeOpenAi);
  });

  it("handles circular references safely in redactBoundaryValue", () => {
    const obj: Record<string, unknown> = { name: "root" };
    obj.self = obj;
    const redacted = redactBoundaryValue(obj);
    assert.equal(redacted.name, "root");
    assert.equal(redacted.self, "[CIRCULAR]");
  });
});
