// Screenshots of the mockup's five sections: node design/dashboard-v3/shot.mjs
import http from 'node:http';import fs from 'node:fs';import path from 'node:path';import{createRequire}from'node:module';
const root='E:/minya-delivery',T={'.html':'text/html','.woff2':'font/woff2'};
const s=http.createServer((q,r)=>{const f=path.join(root,decodeURIComponent(new URL(q.url,'http://x').pathname));fs.readFile(f,(e,b)=>{if(e){r.writeHead(404);return r.end()}r.writeHead(200,{'content-type':T[path.extname(f)]||'application/octet-stream'});r.end(b)})}).listen(4196,'127.0.0.1');
const{chromium}=createRequire(root+'/dashboard/package.json')('playwright-core');const b=await chromium.launch({channel:'chrome'});
for(const n of ['live','orders','couriers','shops','numbers']){const p=await b.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1});p.on('pageerror',e=>console.log('ERR',e.message));await p.goto('http://127.0.0.1:4196/design/dashboard-v3/index.html#'+n);await p.waitForTimeout(700);await p.screenshot({path:path.join(root,'design/dashboard-v3',n+'.png')});await p.close()}
await b.close();s.close();
