const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const assert=require("node:assert/strict");
const {spawnSync}=require("node:child_process");
const root=path.join(__dirname,"..");
const dir=fs.mkdtempSync(path.join(os.tmpdir(),"dc-free-"));
try{
 const target=path.join(dir,"preview");
 const run=(url,key)=>spawnSync(process.execPath,[path.join(root,"scripts/build-free-preview.mjs"),target,url,key],{encoding:"utf8"});
 assert.notEqual(run("http://fixture.supabase.co","sb_publishable_fixture").status,0);
 assert.notEqual(run("https://fixture.supabase.co","sb_secret_rejected").status,0);
 for (const origin of ["https://axyxaplbftvryuemkdkm.supabase.co","https://AXYXAPLBFTVRYUEMKDKM.supabase.co","https://axyxaplbftvryuemkdkm.supabase.co."]) {
   assert.notEqual(run(origin,"sb_publishable_fixture").status,0);
 }
 assert.equal(fs.existsSync(target),false);
 const source=fs.readFileSync(path.join(root,"index.html"),"utf8");
 assert.match(source,/const SUPABASE_KEY = "unconfigured";/);
 assert.doesNotMatch(source,/axyxaplbftvryuemkdkm/);
 const out=run("https://fixture.supabase.co","sb_publishable_fixture");
 assert.equal(out.status,0,out.stderr);
 assert.deepEqual(fs.readdirSync(target).sort(),["_headers","index.html"]);
 const index=fs.readFileSync(path.join(target,"index.html"),"utf8");
 assert.match(index,/https:\/\/fixture\.supabase\.co/);
 assert.match(index,/daily_case_save_versioned/);
 assert.match(index,/Forgot password\?/);
 assert.doesNotMatch(index,/billing-preview\.js|billingTestPanel|sb_secret_|axyxaplbftvryuemkdkm/);
 assert.notEqual(run("https://fixture.supabase.co","sb_publishable_fixture").status,0);
 console.log("PASS free preview exports only allowed files, no payment UI or default backend; requires explicit public config.");
}finally{fs.rmSync(dir,{recursive:true,force:true});}
