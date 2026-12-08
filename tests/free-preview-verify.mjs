import assert from "node:assert/strict";
import {verifyFreePreview} from "../scripts/verify-free-preview.mjs";

const origin = "https://stg-free-auth.the-daily-case.pages.dev";
const backend = "https://fixture.supabase.co";
const source = 'const SUPABASE_URL = "' + backend + '";\nconst SUPABASE_KEY = "sb_publishable_fixture";';
const expected = Buffer.from(source);
const headers = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
};
const fixture = {origin, backend, expected};
const request = (body = expected, config = {headers}) => async (url, options) => {
  assert.equal(url, origin + "/");
  assert.equal(options.redirect, "manual");
  return new Response(body, config);
};
assert.match(await verifyFreePreview({...fixture, request: request()}), /^[0-9a-f]{64}$/);
const unexpected = async () => assert.fail("Unexpected network request");
for (const bad of ["https://the-daily-case.pages.dev", origin + "/", origin + "@example.com", "http://stg-free-auth.the-daily-case.pages.dev"]) {
  await assert.rejects(verifyFreePreview({...fixture, origin: bad, request: unexpected}), /staging Cloudflare/);
}
await assert.rejects(verifyFreePreview({...fixture, backend: "https://axyxaplbftvryuemkdkm.supabase.co", request: unexpected}), /non-production/);
await assert.rejects(verifyFreePreview({...fixture, backend: "https://different.supabase.co", request: unexpected}), /expected staging/);
await assert.rejects(verifyFreePreview({...fixture, expected: Buffer.from(source.replace("sb_publishable_", "sb_secret_")), request: unexpected}), /public key/);
for (const bad of ["billingTestPanel", "stripe-test-webhook", "axyxaplbftvryuemkdkm", "sb_secret_fixture"]) {
  await assert.rejects(verifyFreePreview({...fixture, expected: Buffer.from(source + bad), request: unexpected}), /private key marker/);
}
for (const header of Object.keys(headers)) {
  await assert.rejects(verifyFreePreview({...fixture, request: request(expected, {headers: {...headers, [header]: "untested"}})}), new RegExp(header));
}
await assert.rejects(verifyFreePreview({...fixture, request: request(expected, {status: 302, headers: {location: origin + "/elsewhere"}})}), /direct HTTP 200/);
await assert.rejects(verifyFreePreview({...fixture, request: request(Buffer.from(source + "!"))}), /does not match/);
console.log("PASS exact revision, environment isolation, redirects, public assets and preview headers.");
