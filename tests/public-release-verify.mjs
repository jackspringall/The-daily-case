import assert from "node:assert/strict";
import {inspectPublicArtifact, publicOrigin, verifyPublicRelease} from "../scripts/verify-public-release.mjs";

const good = Buffer.from('<!doctype html><script>const SUPABASE_URL = "https://axyxaplbftvryuemkdkm.supabase.co";\nconst SUPABASE_KEY = "sb_publishable_fixture";\n// daily_case_play daily_case_save_versioned daily_case_leaderboard\n</script>');
const headers = {"content-type":"text/html; charset=utf-8", "cache-control":"no-store", "referrer-policy":"no-referrer",
  "x-frame-options":"DENY","x-content-type-options":"nosniff"};
const result = await verifyPublicRelease({expected:good,request:async(url, opts)=>{
  assert.equal(url, publicOrigin + "/");
  assert.equal(opts.redirect, "manual");
  return new Response(good,{headers});
}});
assert.match(result,/^[0-9a-f]{64}$/);
for (const marker of ["stripe-test-checkout", "billing-preview.js", "DAILY_CASE_TEST_ORIGIN", "sb_secret_fixture", '<meta name="robots" content="noindex">'])
  assert.throws(()=>inspectPublicArtifact(Buffer.concat([good,Buffer.from(marker)])),/test-only|credential/);
for (const bad of ["https://datqmldmjsrkybzowcpt.supabase.co", "http://localhost", "https://axyxaplbftvryuemkdkm.supabase.co.evil.test"])
  await assert.rejects(verifyPublicRelease({expected:Buffer.from(good.toString().replace("https://axyxaplbftvryuemkdkm.supabase.co",bad)),request:()=>assert.fail("Network called before artifact passed")}), /exact production/);
assert.throws(()=>inspectPublicArtifact(Buffer.from(good.toString().replace("daily_case_play","unranked_demo"))),/ranked release wiring/);
await assert.rejects(verifyPublicRelease({expected:good,request:()=>new Response(null,{status:302})}), /direct HTTP 200/);
await assert.rejects(verifyPublicRelease({expected:good,request:()=>new Response(good,{headers:{...headers,"x-robots-tag":"noindex"}})}), /no-index/);
for (const field of Object.keys(headers)) {
  const next = {...headers};
  delete next[field];
  await assert.rejects(verifyPublicRelease({expected:good,request:()=>new Response(good,{headers:next})}), new RegExp(field));
}
await assert.rejects(verifyPublicRelease({expected:good,request:()=>new Response("different HTML",{headers})}), /differs/);
console.log("PASS production release guard rejects staging, test billing, key markers, redirects, missing protections and byte drift");
