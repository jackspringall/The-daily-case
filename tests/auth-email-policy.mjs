import assert from "node:assert/strict";
import {verifyAuthEmailPolicy} from "../scripts/verify-auth-email-policy.mjs";

const expectedBackend = "https://fixture.supabase.co";
const page = 'const SUPABASE_URL = "' + expectedBackend + '";\nconst SUPABASE_KEY = "sb_publishable_fixture";';
const good = {external: {email: true, anonymous_users: false}, disable_signup: false, mailer_autoconfirm: false};
const respond = (value=good, status=200) => async (url, options) => {
  assert.equal(url, expectedBackend + "/auth/v1/settings");
  assert.equal(options.redirect, "manual");
  assert.equal(options.headers.apikey, "sb_publishable_fixture");
  return new Response(JSON.stringify(value), {status});
};
await verifyAuthEmailPolicy({page, expectedBackend, request: respond()});
const never = async () => assert.fail("Invalid artifact made a request");
await assert.rejects(verifyAuthEmailPolicy({page, expectedBackend: "https://different.supabase.co", request: never}), /match/);
await assert.rejects(verifyAuthEmailPolicy({page: page.replace("sb_publishable_", "sb_secret_"), expectedBackend, request: never}), /public key/);
await assert.rejects(verifyAuthEmailPolicy({page, expectedBackend: "http://fixture.supabase.co", request: never}), /HTTPS origin/);
await assert.rejects(verifyAuthEmailPolicy({page, expectedBackend, request: respond(good, 302)}), /direct HTTP 200/);
const failures = [
  [{...good, external:{...good.external, email:false}}, /Email sign-in/],
  [{...good, disable_signup:true}, /sign-ups/],
  [{...good, mailer_autoconfirm:true}, /confirmation/],
  [{...good, mailer_autoconfirm:undefined}, /confirmation/],
  [{...good, external:{...good.external, anonymous_users:true}}, /Anonymous/],
  [{...good, external:{email:true}}, /Anonymous/],
];
for (const [policy, error] of failures) {
  await assert.rejects(verifyAuthEmailPolicy({page, expectedBackend, request: respond(policy)}), error);
}
console.log("PASS public Auth settings checks and fail-closed cases.");
