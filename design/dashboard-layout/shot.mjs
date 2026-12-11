import { createRequire } from 'node:module';
const { chromium } = createRequire('E:/minya-delivery/dashboard/package.json')('playwright-core');
const b=await chromium.launch({channel:'chrome'});const p=await b.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1.5});
for(const v of ['a0','a','b']){await p.goto('file:///E:/minya-delivery/design/dashboard-layout/index.html?v='+v);await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(500);await p.screenshot({path:'layout-'+v+'.png'})}
await b.close();
