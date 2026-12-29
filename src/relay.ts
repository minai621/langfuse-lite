// Optional shared credential for a trusted HTTP relay. Never use SDK keys for this.
import { readFileSync } from "node:fs";
import { timingSafeEqual } from "node:crypto";

export function relayGuard(path = process.env.LANGFUSE_LITE_RELAY_KEY_FILE) {
  if (path === undefined) return () => true;
  const expected = Buffer.from(readFileSync(path, "utf8").trim());
  if (expected.length < 32) throw new Error("Invalid relay key");
  return (method: string, url: string, key: string | null) => {
    if (method === "GET" && url === "/api/public/health") return true;
    if (!key) return false;
    const actual = Buffer.from(key);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  };
}
