// Generate a disposable Stripe sandbox preview. Never edit or replace index.html.
import fs from "node:fs";
import path from "node:path";
const [input,out,origin,backend,key]=process.argv.slice(2);
if(!input||!out||!origin||!backend||!key) throw new Error("Usage: node ... index.html ./sandbox-preview ORIGIN BACKEND_URL PUBLISHABLE_KEY");
const app=new URL(origin), api=new URL(backend);
const blockedPreviewHosts=new Set(["the-daily-case.pages.dev", "stg-free-auth.the-daily-case.pages.dev"]);
if(app.protocol!=="https:"||origin!==app.origin||blockedPreviewHosts.has(app.hostname.replace(/\.$/,""))||
   api.protocol!=="https:"||backend!==api.origin||!api.hostname.endsWith(".supabase.co")||
   api.hostname.replace(/\.$/,"")==="axyxaplbftvryuemkdkm.supabase.co"||!/^sb_publishable_[a-zA-Z0-9_-]+$/.test(key))
  throw new Error("Provide a dedicated preview and separate Supabase project with a publishable key.");
const html=fs.readFileSync(input,"utf8");
const replacements=[
  ['const DAILY_CASE_TEST_ORIGIN = null;', 'const DAILY_CASE_TEST_ORIGIN = '+JSON.stringify(origin)+';'],
  [/const SUPABASE_URL = "[^"]+";/g,'const SUPABASE_URL = '+JSON.stringify(backend)+';'],
  [/const SUPABASE_KEY = "[^"]+";/g,'const SUPABASE_KEY = '+JSON.stringify(key)+';']
];
let next=html;
for(const [pattern,replacement] of replacements){
  const n=typeof pattern==="string"?next.split(pattern).length-1:[...next.matchAll(pattern)].length;
  if(n!==1)throw new Error("Expected one preview marker");
  next=next.replace(pattern,()=>replacement);
}
const dir=path.resolve(out);
if(fs.existsSync(dir))throw new Error("Preview output directory must be new.");
fs.mkdirSync(dir,{recursive:true});
fs.writeFileSync(path.join(dir,"index.html"),next);
fs.copyFileSync(path.join(path.dirname(input),"billing-preview.js"),path.join(dir,"billing-preview.js"));
fs.writeFileSync(path.join(dir,"_headers"),`/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  X-Frame-Options: DENY
  Cache-Control: no-store
`);
