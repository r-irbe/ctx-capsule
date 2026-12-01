/**
 * Automated Privacy-Wall Regression Guard (`test/privacy_audit.test.ts`).
 *
 * Scans all git-tracked files (text lines + printable ASCII runs in binary assets)
 * to ensure zero leaks of private project codenames, internal identifiers,
 * workstation hostnames, or developer home paths in this public repository.
 *
 * All patterns are token-assembled so this guard never triggers false positives
 * on its own source file.
 */

import * as assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { crc32, deflateRawSync, gunzipSync, gzipSync, inflateRawSync } from "node:zlib";

interface PrivacyRule {
  readonly name: string;
  readonly pattern: RegExp;
}

interface PrivacyViolation {
  readonly file: string;
  readonly location: string;
  readonly rule: string;
  readonly match: string;
  readonly snippet: string;
}

const SKIP_DIRS = new Set([
  ".git",
  ".lake",
  "node_modules",
  "__pycache__",
  ".pytest_cache",
  ".ruff_cache",
  ".mypy_cache",
  ".pi",
  "dist",
  "vendor",
]);

const ARCHIVE_SUFFIXES = new Set([".zip", ".kz"]);
const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;
const MAX_ARCHIVE_DEPTH = 3;

const BINARY_SUFFIXES = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".wasm",
  ".so",
  ".dylib",
  ".dll",
  ".node",
  ".zip",
  ".kz",
  ".tar",
  ".gz",
]);

function buildForbiddenRules(): readonly PrivacyRule[] {
  return Object.freeze([
    {
      name: "private-project-lower",
      pattern: new RegExp(["(?<![A-Za-z0-9])", "ea", "sci", "(?![A-Za-z0-9])"].join(""), "i"),
    },
    {
      name: "private-repo-hyphen",
      pattern: new RegExp(["ta", "cit", "-", "mu", "i"].join(""), "i"),
    },
    {
      name: "private-ui-name",
      pattern: new RegExp(["(?<![A-Za-z0-9])", "Ta", "cit", "Flow", "(?![A-Za-z0-9])"].join(""), "i"),
    },
    {
      name: "private-project-title",
      pattern: new RegExp(
        [
          "(?<!somatic )(?<!extracting )(?<!Transparent and )\\b",
          "Ta",
          "cit",
          "\\b(?! [Kk]nowledge)",
        ].join(""),
      ),
    },
    {
      name: "private-fleet-pkg",
      pattern: new RegExp(["(?<![A-Za-z0-9])", "Pi", "Fleet", "(?![A-Za-z0-9])"].join(""), "i"),
    },
    {
      name: "private-pde-corpus",
      pattern: new RegExp(["(?<![A-Za-z0-9])", "NavierStokes", "AndEuler", "(?![A-Za-z0-9])"].join(""), "i"),
    },
    {
      name: "internal-adr-id",
      pattern: new RegExp(["(?<![A-Za-z0-9])", "ADR-", "00\\d{2}(?![A-Za-z0-9])"].join(""), "i"),
    },
    {
      name: "internal-fsia-id",
      pattern: new RegExp(["(?<![A-Za-z0-9])", "FSIA", "-"].join("")),
    },
    {
      name: "internal-master-plan",
      pattern: new RegExp(["MASTER", "-PLAN", "\\.md"].join(""), "i"),
    },
    {
      name: "private-lab-id",
      pattern: new RegExp(["(?<![A-Za-z0-9])", "fi", "lab", "(?![A-Za-z0-9])"].join(""), "i"),
    },
    {
      name: "private-dossier-id",
      pattern: new RegExp(["DOSSIER-", "FI", "LAB"].join(""), "i"),
    },
    {
      name: "workstation-home-path",
      pattern: new RegExp(["(?<![A-Za-z0-9.])/", "ho", "me", "/", "ra", "du(?:/|$|(?![A-Za-z0-9._-]))"].join(""), "i"),
    },
    {
      name: "developer-home-path",
      pattern: new RegExp(["(?<![A-Za-z0-9.])/(?:ho", "me|Use", "rs)/[A-Za-z0-9._-]+"].join(""), "i"),
    },
    {
      name: "internal-hostname-1",
      pattern: new RegExp(["(?<![A-Za-z0-9])", "irbe", "station", "(?![A-Za-z0-9])"].join(""), "i"),
    },
    {
      name: "internal-hostname-2",
      pattern: new RegExp(["(?<![A-Za-z0-9])", "lava", "pool", "(?![A-Za-z0-9])"].join(""), "i"),
    },
    {
      name: "internal-bridge-ref",
      pattern: new RegExp(["(?<![A-Za-z0-9])pi", "n?-harness-bridge(?![A-Za-z0-9])"].join(""), "i"),
    },
  ]);
}

const FORBIDDEN_RULES = buildForbiddenRules();
const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });
const ASCII_RUN_RE = /[\x20-\x7e]{5,}/g;

function walkFallback(rootDir: string, relDir = ""): string[] {
  const results: string[] = [];
  const fullDir = relDir ? path.join(rootDir, relDir) : rootDir;
  for (const entry of fs.readdirSync(fullDir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) {
      continue;
    }
    const relPath = relDir ? path.posix.join(relDir, entry.name) : entry.name;
    if (entry.isDirectory()) {
      results.push(...walkFallback(rootDir, relPath));
    } else if (entry.isFile()) {
      results.push(relPath);
    }
  }
  return results.sort();
}

function listTrackedFiles(repoRoot: string): readonly string[] {
  try {
    const raw = execFileSync("git", ["ls-files", "-z"], {
      cwd: repoRoot,
      encoding: "buffer",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return raw
      .toString("utf8")
      .split("\0")
      .filter((p) => p.length > 0)
      .sort();
  } catch {
    return walkFallback(repoRoot);
  }
}

function scanBinaryAsciiRuns(
  relFile: string,
  raw: Buffer,
  rules: readonly PrivacyRule[],
  locationPrefix = "",
): PrivacyViolation[] {
  const violations: PrivacyViolation[] = [];
  const ascii = raw.toString("latin1");
  let runMatch: RegExpExecArray | null;
  ASCII_RUN_RE.lastIndex = 0;
  while ((runMatch = ASCII_RUN_RE.exec(ascii)) !== null) {
    const s = runMatch[0];
    const loc = locationPrefix
      ? `${locationPrefix}@0x${runMatch.index.toString(16)}`
      : `@0x${runMatch.index.toString(16)}`;
    for (const rule of rules) {
      const m = rule.pattern.exec(s);
      if (m) {
        violations.push({
          file: relFile,
          location: loc,
          rule: rule.name,
          match: m[0],
          snippet: s.slice(0, 140),
        });
      }
    }
  }
  return violations;
}

function scanZipArchiveBuffer(
  relFile: string,
  raw: Buffer,
  rules: readonly PrivacyRule[],
  locationPrefix: string,
  archiveDepth: number,
): PrivacyViolation[] {
  // Locate PKZIP End of Central Directory (0x06054b50) from the tail
  const minEocdPos = Math.max(0, raw.length - 22 - 65535);
  let eocdPos = -1;
  for (let pos = raw.length - 22; pos >= minEocdPos; pos--) {
    if (raw.readUInt32LE(pos) === 0x06054b50) {
      const commentLen = raw.readUInt16LE(pos + 20);
      if (pos + 22 + commentLen === raw.length) {
        eocdPos = pos;
        break;
      }
    }
  }
  if (eocdPos < 0) {
    return scanBinaryAsciiRuns(relFile, raw, rules, locationPrefix);
  }

  const totalEntries = raw.readUInt16LE(eocdPos + 10);
  const cdSize = raw.readUInt32LE(eocdPos + 12);
  const cdOffset = raw.readUInt32LE(eocdPos + 16);
  if (
    totalEntries === 0xffff ||
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff ||
    cdOffset + cdSize > eocdPos
  ) {
    return scanBinaryAsciiRuns(relFile, raw, rules, locationPrefix);
  }

  const violations: PrivacyViolation[] = [];
  const cdEnd = cdOffset + cdSize;
  let cdPos = cdOffset;

  for (let entryIdx = 0; entryIdx < totalEntries; entryIdx++) {
    if (cdPos + 46 > cdEnd || raw.readUInt32LE(cdPos) !== 0x02014b50) {
      return scanBinaryAsciiRuns(relFile, raw, rules, locationPrefix);
    }
    const method = raw.readUInt16LE(cdPos + 10);
    const compressedSize = raw.readUInt32LE(cdPos + 20);
    const nameLen = raw.readUInt16LE(cdPos + 28);
    const extraLen = raw.readUInt16LE(cdPos + 30);
    const commentLen = raw.readUInt16LE(cdPos + 32);
    const lfhOffset = raw.readUInt32LE(cdPos + 42);

    const nextCdPos = cdPos + 46 + nameLen + extraLen + commentLen;
    if (nextCdPos > cdEnd) {
      return scanBinaryAsciiRuns(relFile, raw, rules, locationPrefix);
    }
    const entryName = raw.subarray(cdPos + 46, cdPos + 46 + nameLen).toString("utf8");
    cdPos = nextCdPos;

    if (entryName.endsWith("/")) {
      continue;
    }

    const entryPrefix = locationPrefix ? `${locationPrefix}/${entryName}` : entryName;
    for (const rule of rules) {
      const nameMatch = rule.pattern.exec(entryName);
      if (nameMatch) {
        violations.push({
          file: relFile,
          location: `${entryPrefix}:name`,
          rule: rule.name,
          match: nameMatch[0],
          snippet: entryName.slice(0, 140),
        });
      }
    }

    if (lfhOffset + 30 > raw.length || raw.readUInt32LE(lfhOffset) !== 0x04034b50) {
      return scanBinaryAsciiRuns(relFile, raw, rules, locationPrefix);
    }
    const lfhNameLen = raw.readUInt16LE(lfhOffset + 26);
    const lfhExtraLen = raw.readUInt16LE(lfhOffset + 28);
    const dataStart = lfhOffset + 30 + lfhNameLen + lfhExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataStart > dataEnd || dataEnd > raw.length) {
      return scanBinaryAsciiRuns(relFile, raw, rules, locationPrefix);
    }

    const compressed = raw.subarray(dataStart, dataEnd);
    let entryBuf: Buffer;
    if (method === 0) {
      entryBuf = compressed;
    } else if (method === 8) {
      try {
        entryBuf = inflateRawSync(compressed, { maxOutputLength: MAX_ARCHIVE_BYTES });
      } catch {
        violations.push(...scanBinaryAsciiRuns(relFile, compressed, rules, entryPrefix));
        continue;
      }
    } else {
      violations.push(...scanBinaryAsciiRuns(relFile, compressed, rules, entryPrefix));
      continue;
    }

    violations.push(
      ...scanBufferInternal(relFile, entryName, entryBuf, rules, entryPrefix, archiveDepth + 1),
    );
  }

  return violations;
}

function scanBufferInternal(
  reportFile: string,
  extSourceName: string,
  raw: Buffer,
  rules: readonly PrivacyRule[],
  locationPrefix: string,
  archiveDepth: number,
): PrivacyViolation[] {
  const ext = path.extname(extSourceName).toLowerCase();

  if (archiveDepth < MAX_ARCHIVE_DEPTH) {
    const isZipMagic =
      raw.length >= 4 &&
      raw[0] === 0x50 &&
      raw[1] === 0x4b &&
      raw[2] === 0x03 &&
      raw[3] === 0x04;
    if (ARCHIVE_SUFFIXES.has(ext) || isZipMagic) {
      return scanZipArchiveBuffer(reportFile, raw, rules, locationPrefix, archiveDepth);
    }

    const isGzipMagic = raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b;
    if (ext === ".gz" || isGzipMagic) {
      try {
        const inflated = gunzipSync(raw, { maxOutputLength: MAX_ARCHIVE_BYTES });
        const innerName = extSourceName.replace(/\.gz$/i, "") || "payload";
        const innerPrefix = locationPrefix || "<gz>";
        return scanBufferInternal(
          reportFile,
          innerName,
          inflated,
          rules,
          innerPrefix,
          archiveDepth + 1,
        );
      } catch {
        return scanBinaryAsciiRuns(reportFile, raw, rules, locationPrefix);
      }
    }
  }

  const violations: PrivacyViolation[] = [];
  const hasNul = raw.includes(0);

  let decodedText: string | null = null;
  if (!BINARY_SUFFIXES.has(ext) && !hasNul) {
    try {
      decodedText = UTF8_DECODER.decode(raw);
    } catch {
      decodedText = null;
    }
  }

  if (decodedText !== null) {
    const lines = decodedText.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const loc = locationPrefix ? `${locationPrefix}:L${i + 1}` : `L${i + 1}`;
      for (const rule of rules) {
        const m = rule.pattern.exec(line);
        if (m) {
          violations.push({
            file: reportFile,
            location: loc,
            rule: rule.name,
            match: m[0],
            snippet: line.trim().slice(0, 140),
          });
        }
      }
    }
    return violations;
  }

  return scanBinaryAsciiRuns(reportFile, raw, rules, locationPrefix);
}

export function scanBufferForPrivacyViolations(
  relFile: string,
  raw: Buffer,
  rules: readonly PrivacyRule[] = FORBIDDEN_RULES,
): PrivacyViolation[] {
  return scanBufferInternal(relFile, relFile, raw, rules, "", 0);
}

function buildTestZipBuffer(
  entries: ReadonlyArray<{ readonly name: string; readonly data: Buffer; readonly deflate?: boolean }>,
): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const useDeflate = entry.deflate !== false;
    const method = useDeflate ? 8 : 0;
    const compressed = useDeflate ? deflateRawSync(entry.data) : entry.data;
    const crc = crc32(entry.data) >>> 0;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(0, 10);
    lfh.writeUInt16LE(0, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(compressed.length, 18);
    lfh.writeUInt32LE(entry.data.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    localParts.push(lfh, nameBuf, compressed);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0, 8);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(compressed.length, 20);
    cdh.writeUInt32LE(entry.data.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset, 42);

    centralParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + compressed.length;
  }

  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

describe("Public Privacy-Wall Regression Guard", () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

  it("detects synthetic developer paths and internal identifiers (non-vacuity check)", () => {
    const synthetic = Buffer.from(
      [
        `model_dir = "${["/", "ho", "me", "/", "alice", "/models"].join("")}"`,
        `pool = "${["lava", "pool"].join("")}"`,
        `ref = "${["pi", "-harness-bridge"].join("")}"`,
      ].join("\n"),
      "utf8",
    );
    const hits = scanBufferForPrivacyViolations("synthetic.txt", synthetic);
    assert.equal(hits.some((h) => h.rule === "developer-home-path"), true);
    assert.equal(hits.some((h) => h.rule === "internal-hostname-2"), true);
    assert.equal(hits.some((h) => h.rule === "internal-bridge-ref"), true);
  });

  it("catches case/underscore/no-trailing-slash variants and deflated .zip/.kz/.gz archives without false positives", () => {
    const evasionPayloads: ReadonlyArray<{ readonly token: string; readonly expectedRule: string }> = [
      { token: ["Lava", "Pool"].join(""), expectedRule: "internal-hostname-2" },
      { token: ["IRBE", "STATION"].join(""), expectedRule: "internal-hostname-1" },
      { token: ["FI", "LAB"].join(""), expectedRule: "private-lab-id" },
      { token: ["Ea", "Sci"].join(""), expectedRule: "private-project-lower" },
      { token: ["lava", "pool_nvme"].join(""), expectedRule: "internal-hostname-2" },
      { token: ["my_", "fi", "lab"].join(""), expectedRule: "private-lab-id" },
      { token: ["/", "ho", "me/", "alice"].join(""), expectedRule: "developer-home-path" },
      { token: ["/", "Use", "rs/bob"].join(""), expectedRule: "developer-home-path" },
      { token: ["/", "USE", "RS/bob/src"].join(""), expectedRule: "developer-home-path" },
    ];
    for (const { token, expectedRule } of evasionPayloads) {
      const hits = scanBufferForPrivacyViolations("evasion.txt", Buffer.from(token, "utf8"));
      assert.equal(
        hits.some((h) => h.rule === expectedRule),
        true,
        `Expected rule ${expectedRule} to catch ${JSON.stringify(token)}`,
      );
    }

    // Deflated .zip and .kz archives with both text and binary entries
    const textLeak = Buffer.from(
      `host = ${["Lava", "Pool"].join("")}\npath = ${["/", "ho", "me/", "ra", "du/x"].join("")}\n`,
      "utf8",
    );
    const binLeak = Buffer.concat([
      Buffer.from([0x00, 0x01, 0x02]),
      Buffer.from(["my_", "fi", "lab"].join(""), "utf8"),
      Buffer.from([0x00, 0xff]),
    ]);
    const zipBuf = buildTestZipBuffer([
      { name: "dir/", data: Buffer.alloc(0), deflate: false },
      { name: "nested/secret.txt", data: textLeak, deflate: true },
      { name: "bin.dat", data: binLeak, deflate: true },
    ]);
    for (const archiveName of ["bundle.zip", "capsule.kz"]) {
      const zipHits = scanBufferForPrivacyViolations(archiveName, zipBuf);
      assert.equal(
        zipHits.some((h) => h.rule === "internal-hostname-2" && h.location.includes("nested/secret.txt:L1")),
        true,
        `Expected text leak detection inside ${archiveName}`,
      );
      assert.equal(
        zipHits.some((h) => h.rule === "workstation-home-path" && h.location.includes("nested/secret.txt:L2")),
        true,
        `Expected path leak detection inside ${archiveName}`,
      );
      assert.equal(
        zipHits.some((h) => h.rule === "private-lab-id" && h.location.includes("bin.dat@0x")),
        true,
        `Expected binary leak detection inside ${archiveName}`,
      );
    }

    // Gzip archive + malformed zip fallback
    const gzBuf = gzipSync(Buffer.from(["IRBE", "STATION"].join(""), "utf8"));
    const gzHits = scanBufferForPrivacyViolations("log.txt.gz", gzBuf);
    assert.equal(gzHits.some((h) => h.rule === "internal-hostname-1"), true);

    const malformedZip = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00]),
      Buffer.from(["lava", "pool"].join(""), "utf8"),
    ]);
    const fallbackHits = scanBufferForPrivacyViolations("broken.zip", malformedZip);
    assert.equal(fallbackHits.some((h) => h.rule === "internal-hostname-2"), true);

    // Zero false positives on legitimate English/code identifiers & URLs
    const cleanSamples = [
      "typeAscii",
      ["Ta", "cit knowledge and ", "ta", "cit understanding and somatic ", "Ta", "cit"].join(""),
      "feasible",
      "https://example.com/users/alice",
    ];
    for (const sample of cleanSamples) {
      assert.deepEqual(
        scanBufferForPrivacyViolations("clean.txt", Buffer.from(sample, "utf8")),
        [],
        `Unexpected false positive on ${JSON.stringify(sample)}`,
      );
    }
  });

  it("scans all git-tracked files (text + binary ASCII runs) with zero privacy violations", () => {
    const trackedFiles = listTrackedFiles(repoRoot);
    assert.equal(trackedFiles.length > 10, true, "Expected tracked repository files");

    const allViolations: PrivacyViolation[] = [];
    let scannedCount = 0;

    for (const relPath of trackedFiles) {
      const fullPath = path.join(repoRoot, relPath);
      let stat: fs.Stats;
      try {
        stat = fs.lstatSync(fullPath);
      } catch {
        continue;
      }
      if (!stat.isFile()) {
        continue;
      }
      scannedCount++;
      const buf = fs.readFileSync(fullPath);
      allViolations.push(...scanBufferForPrivacyViolations(relPath, buf));
    }

    assert.equal(scannedCount > 10, true, "Expected regular tracked files to be scanned");
    assert.deepEqual(
      allViolations,
      [],
      allViolations
        .map((v) => `[${v.rule}] ${v.file}:${v.location} matched ${JSON.stringify(v.match)} -> ${v.snippet}`)
        .join("\n"),
    );
  });
});
