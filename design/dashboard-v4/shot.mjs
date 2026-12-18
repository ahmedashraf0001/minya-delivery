// Screenshots of the day-count mockup: node design/dashboard-v4/shot.mjs [outDir]
import http from 'node:http';import fs from 'node:fs';import path from 'node:path';import{createRequire}from'node:module';
const root='E:/minya-delivery',out=process.argv[2]||path.join(root,'design/dashboard-v4'),T={'.html':'text/html','.woff2':'font/woff2'};
fs.mkdirSync(out,{recursive:true});
const s=http.createServer((q,r)=>{const f=path.join(root,decodeURIComponent(new URL(q.url,'http://x').pathname));fs.readFile(f,(e,b)=>{if(e){r.writeHead(404);return r.end()}r.writeHead(200,{'content-type':T[path.extname(f)]||'application/octet-stream'});r.end(b)})}).listen(4197,'127.0.0.1');
const{chromium}=createRequire(root+'/dashboard/package.json')('playwright-core');const b=await chromium.launch({channel:'chrome'});
for(const[n,h,full]of[['main','',true],['sheet','sheet',false],['closed','closed',true]]){const p=await b.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1});p.on('pageerror',e=>console.log('ERR',e.message));await p.goto('http://127.0.0.1:4197/design/dashboard-v4/index.html#'+h);await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(800);await p.screenshot({path:path.join(out,n+'.png'),fullPage:full});await p.close()}
await b.close();s.close();
