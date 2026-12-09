// Read-only release guard: compare the staging website with the approved artifact.
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";

const liveBackend = "axyxaplbftvryuemkdkm";
const requiredHeaders = {
  "content-type": /^text\/html(?:;|$)/i,
  "cache-control": /^no-store$/i,
  "referrer-policy": /^no-referrer$/i,
  "x-content-type-options": /^nosniff$/i,
  "x-frame-options": /^deny$/i,
};
const digest = value => createHash("sha256").update(value).digest("hex");

export async function verifyFreePreview({origin, backend, expected, request = fetch}) {
  if (!/^https:\/\/[a-z0-9-]+\.the-daily-case\.pages\.dev$/.test(origin))
    throw new Error("Use the exact staging Cloudflare Pages branch origin");
  const backendMatch = /^https:\/\/([a-z0-9]+)\.supabase\.co$/.exec(backend);
  if (!backendMatch || backendMatch[1] === liveBackend)
    throw new Error("Use the intended non-production Supabase origin");
  const source = expected.toString("utf8");
  const config = [...source.matchAll(/const SUPABASE_URL = "([^"]+)";/g)];
  const publishedKeys = [...source.matchAll(/const SUPABASE_KEY = "([^"]+)";/g)];
  if (config.length !== 1 || config[0][1] !== backend || publishedKeys.length !== 1 ||
      !/^sb_publishable_[\w-]+$/.test(publishedKeys[0][1]))
    throw new Error("Artifact does not use the expected staging URL and public key type");
  if (new RegExp(liveBackend + "|billingTestPanel|billing-preview\\.js|stripe-test-|sb_secret_", "i").test(source))
    throw new Error("Artifact contains a production reference, billing preview, or private key marker");

  const response = await request(origin + "/", {redirect: "manual", signal: AbortSignal.timeout(15000)});
  if (response.status !== 200 || response.redirected)
    throw new Error("Preview did not return a direct HTTP 200");
  for (const [header, pattern] of Object.entries(requiredHeaders)) {
    if (!pattern.test(response.headers.get(header) || ""))
      throw new Error("Preview missing expected " + header + " policy");
  }
  const local = digest(expected);
  const served = digest(Buffer.from(await response.arrayBuffer()));
  if (local !== served)
    throw new Error("Hosted HTML does not match the approved artifact");
  return served;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const [origin, backend, artifact] = process.argv.slice(2);
    if (!origin || !backend || !artifact)
      throw new Error("Usage: node scripts/verify-free-preview.mjs PREVIEW_ORIGIN STAGING_SUPABASE_ORIGIN APPROVED_INDEX_HTML");
    const sha = await verifyFreePreview({origin, backend, expected: await readFile(artifact)});
    console.log("PASS exact free preview artifact and required headers, SHA-256 " + sha);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
