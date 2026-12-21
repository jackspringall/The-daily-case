// Read-only guard for the expected public HTML. It does not deploy or exercise gameplay.
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";

export const publicOrigin = "https://the-daily-case.pages.dev";
const backend = "https://axyxaplbftvryuemkdkm.supabase.co";
const protections = {
  "content-type": /^text\/html(?:;|$)/i,
  "cache-control": /^no-store$/i,
  "referrer-policy": /^no-referrer$/i,
  "x-content-type-options": /^nosniff$/i,
  "x-frame-options": /^deny$/i,
};
const digest = bytes => createHash("sha256").update(bytes).digest("hex");

export function inspectPublicArtifact(bytes) {
  const html = bytes.toString("utf8");
  const urls = [...html.matchAll(/\bconst SUPABASE_URL\s*=\s*"([^"]+)";/g)];
  const keys = [...html.matchAll(/\bconst SUPABASE_KEY\s*=\s*"([^"]+)";/g)];
  if (urls.length !== 1 || urls[0][1] !== backend || keys.length !== 1 ||
      !/^sb_publishable_[a-z0-9_-]+$/i.test(keys[0][1]))
    throw new Error("Artifact does not use the exact production Supabase origin and a publishable key");
  if (/datqmldmjsrkybzowcpt\.supabase\.co|stg-(?:free-auth|billing-sandbox)\.the-daily-case\.pages\.dev|DAILY_CASE_TEST_ORIGIN|billingTestPanel|billing-preview\.js|stripe-test-|sb_secret_|\bsk_(?:live|test)_|\bwhsec_/i.test(html))
    throw new Error("Artifact contains a test-only marker or a private credential marker");
  if (/<meta\b[^>]*\bnoindex\b/i.test(html))
    throw new Error("Artifact contains a test-only no-index marker");
  for (const marker of ["daily_case_play", "daily_case_save_versioned", "daily_case_leaderboard"])
    if (!html.includes(marker)) throw new Error("Artifact does not contain the ranked release wiring");

}

export async function verifyPublicRelease({expected, request = fetch}) {
  inspectPublicArtifact(expected);
  const response = await request(publicOrigin + "/", {redirect:"manual", signal:AbortSignal.timeout(15000)});
  if (response.status !== 200 || response.redirected)
    throw new Error("Public host did not return a direct HTTP 200");
  const robots = response.headers.get("x-robots-tag") || "";
  if (/\bnoindex\b/i.test(robots))
    throw new Error("Public host still sends a test-only no-index policy");
  for (const [field, rule] of Object.entries(protections))
    if (!rule.test(response.headers.get(field) || ""))
      throw new Error("Public host lacks required " + field + " protection");
  const received = digest(Buffer.from(await response.arrayBuffer()));
  if (received !== digest(expected)) throw new Error("Public HTML differs from the approved artifact");
  return received;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const args = process.argv.slice(2);
    const artifactOnly = args[0] === "--artifact-only";
    if (args.length !== (artifactOnly ? 2 : 1))
      throw new Error("Usage: node scripts/verify-public-release.mjs [--artifact-only] APPROVED_INDEX_HTML");
    const expected = await readFile(args.at(-1));
    if (artifactOnly) {
      inspectPublicArtifact(expected);
      console.log("PASS candidate configuration only. No network check, no deployment.");
    } else {
      console.log("PASS public HTML and headers, SHA-256 " + await verifyPublicRelease({expected}));
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
