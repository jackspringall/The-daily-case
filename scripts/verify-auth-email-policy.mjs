// Checks public auth policy only, without sending mail or collecting credentials.
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";

export async function verifyAuthEmailPolicy({page, expectedBackend, request = fetch}) {
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(expectedBackend))
    throw new Error("Use the exact Supabase HTTPS origin");
  const origins = [...page.matchAll(/const SUPABASE_URL = "([^"]+)";/g)];
  const keys = [...page.matchAll(/const SUPABASE_KEY = "([^"]+)";/g)];
  if (origins.length !== 1 || origins[0][1] !== expectedBackend || keys.length !== 1 ||
      !/^sb_publishable_[\w-]+$/.test(keys[0][1]))
    throw new Error("Reviewed site artifact does not match the backend and public key type");
  const res = await request(expectedBackend + "/auth/v1/settings", {
    headers: {apikey: keys[0][1]},
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
  });
  if (res.status !== 200 || res.redirected) throw new Error("Auth settings did not return a direct HTTP 200");
  const settings = await res.json();
  if (settings?.external?.email !== true) throw new Error("Email sign-in is not enabled");
  if (settings.disable_signup !== false) throw new Error("New sign-ups are not enabled");
  if (settings.mailer_autoconfirm !== false) throw new Error("Email confirmation is not required");
  if (settings.external.anonymous_users !== false) throw new Error("Anonymous accounts are enabled or their policy is unknown");
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const [backend, artifact] = process.argv.slice(2);
    if (!artifact) throw new Error("Usage: node scripts/verify-auth-email-policy.mjs EXPECTED_SUPABASE_ORIGIN APPROVED_INDEX_HTML");
    await verifyAuthEmailPolicy({expectedBackend: backend, page: await readFile(artifact, "utf8")});
    console.log("PASS public Auth email policy. No email was sent; delivery and redirects are not verified.");
  } catch (error) {
    console.error(error instanceof SyntaxError || error instanceof TypeError ? "Auth settings could not be read" : error.message);
    process.exitCode = 1;
  }
}
