import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { relayGuard } from "../src/relay";

test("only the health probe bypasses relay authentication", () => {
  const dir = mkdtempSync(join(tmpdir(), "lite-relay-"));
  const file = join(dir, "key");
  try {
    writeFileSync(file, "");
    expect(() => relayGuard(file)).toThrow();
    const key = "x".repeat(48);
    writeFileSync(file, key);
    const allowed = relayGuard(file);
    expect(allowed("GET", "/api/public/health", null)).toBe(true);
    expect(allowed("POST", "/api/public/health", null)).toBe(false);
    expect(allowed("GET", "/", null)).toBe(false);
    expect(allowed("POST", "/api/public/otel/v1/traces", "y".repeat(48))).toBe(false);
    expect(allowed("GET", "/", key)).toBe(true);
  } finally { rmSync(dir, { recursive: true }); }
});
