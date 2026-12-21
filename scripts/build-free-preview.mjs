// Produce only public browser assets; this does not deploy anything.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const [output,backend,key]=process.argv.slice(2);
if(!output||!backend||!key)throw new Error("Usage: node scripts/build-free-preview.mjs OUTPUT SUPABASE_URL PUBLISHABLE_KEY");
const api=new URL(backend);
if(api.protocol!=="https:"||api.origin!==backend||!api.hostname.endsWith(".supabase.co")||
   !/^sb_publishable_[A-Za-z0-9_-]+$/.test(key))throw new Error("Pass the intended Supabase HTTPS origin and a public publishable key");
if(api.hostname.toLowerCase().replace(/\.$/,"")==="axyxaplbftvryuemkdkm.supabase.co")
  throw new Error("The free preview requires a separate Supabase project, not production");
let page=fs.readFileSync(path.join(root,"index.html"),"utf8");
function replace(pattern,replacement){
  if([...page.matchAll(pattern)].length!==1)throw new Error("Unexpected source layout");
  page=page.replace(pattern,()=>replacement);
}
replace(/<section class="panel" id="billingTestPanel" hidden>[\s\S]*?<\/section>/g,"");
replace(/<script src="\.\/billing-preview\.js" defer><\/script>/g,"");
replace(/const DAILY_CASE_TEST_ORIGIN = null;\n/g,"");
replace(/const SUPABASE_URL = "[^"]+";/g,"const SUPABASE_URL = "+JSON.stringify(backend)+";");
replace(/const SUPABASE_KEY = "[^"]+";/g,"const SUPABASE_KEY = "+JSON.stringify(key)+";");
if(/stripe-test-|billing-preview\.js|billingTestPanel/.test(page))throw new Error("Sandbox assets leaked into free preview");
const folder=path.resolve(output);
if(fs.existsSync(folder))throw new Error("Output directory already exists");
fs.mkdirSync(folder,{recursive:true});
fs.writeFileSync(path.join(folder,"index.html"),page);
fs.writeFileSync(path.join(folder,"_headers"),`/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  X-Frame-Options: DENY
  Cache-Control: no-store
`);
