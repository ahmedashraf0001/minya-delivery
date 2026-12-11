import http from 'node:http';import fs from 'node:fs';import path from 'node:path';import{createRequire}from'node:module';
const root='E:/minya-delivery',T={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.geojson':'application/json','.webp':'image/webp','.png':'image/png','.woff2':'font/woff2'};
const s=http.createServer((q,r)=>{const f=path.join(root,decodeURIComponent(new URL(q.url,'http://x').pathname));fs.readFile(f,(e,b)=>{if(e){r.writeHead(404);return r.end()}r.writeHead(200,{'content-type':T[path.extname(f)]||'application/octet-stream'});r.end(b)})}).listen(4195,'127.0.0.1');
const k=setTimeout(()=>process.exit(2),560000);
const{chromium}=createRequire(root+'/dashboard/package.json')('playwright-core');const b=await chromium.launch({channel:'chrome',args:['--use-angle=d3d11','--enable-webgl','--ignore-gpu-blocklist']});
const [,,v,out,...ev]=process.argv; // node film.mjs desk out.mp4 1.2:tap:name 1.5:focus:name ... end:20   (or still:t)
import{spawn}from'node:child_process';
const ph=v==='phone',p=await b.newPage({viewport:ph?{width:390,height:844}:{width:1440,height:900},deviceScaleFactor:ph?2:1.25});
p.on('pageerror',e=>console.log('ERR',e.message));p.on('console',m=>m.type()==='error'&&!/404/.test(m.text())&&console.log(m.text()));
await p.goto(`http://127.0.0.1:4195/design/live-map/index.html?rec=1&v=${v}`);await p.waitForFunction(()=>document.title==='ready',null,{timeout:30000}).catch(()=>console.log('not idle'));
const E=ev.map(e=>e.split(':')),end=+E.find(e=>e[0]==='end')[1],still=E.filter(e=>e[0]==='still').map(e=>+e[1]),fps=30;
const ff=still.length?null:spawn('ffmpeg',['-y','-loglevel','error','-f','image2pipe','-framerate',fps,'-c:v','mjpeg','-i','-','-vf','scale=trunc(iw/2)*2:trunc(ih/2)*2','-c:v','libx264','-crf','20','-preset','fast','-pix_fmt','yuv420p','-movflags','+faststart',out],{stdio:['pipe','inherit','inherit']});
for(let i=0;i<end*fps;i++){const t=i/fps;for(const[a,k,n]of E)if(k&&Math.abs(+a-t)<.5/fps)await p.evaluate(([k,n])=>k==='tap'?tapAt(n):focusOn(n),[k,n]);await p.evaluate(d=>step(d),1/fps);
 if(ff){const s=await p.screenshot({type:'jpeg',quality:92});if(!ff.stdin.write(s))await new Promise(r=>ff.stdin.once('drain',r))}else if(still.some(x=>Math.abs(x-t)<.5/fps)){await p.waitForTimeout(700);await p.evaluate(()=>step(0));await p.screenshot({path:`${out}-${t.toFixed(1)}.png`})}}
if(ff){ff.stdin.end();await new Promise(r=>ff.on('close',r))}await b.close();s.close();clearTimeout(k);
