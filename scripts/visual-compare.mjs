import { createServer } from "node:http";
import { mkdir, readFile, writeFile, copyFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { inspectHome, inspectBottom, scrollHome } from "./visual-sweep-core.mjs";

const base = process.env.VISUAL_BASE_URL || "http://127.0.0.1:3000";
if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(base).hostname)) throw new Error("仅允许本机视觉验收");
const fixture = JSON.parse(await readFile(".local/visual-fixture.json", "utf8"));
const saved = JSON.parse(await readFile(".local/visual-session-visual-a.json", "utf8"));
if (fixture.version !== 2 || fixture.status !== "ready" || saved.fixtureRunId !== fixture.runId) throw new Error("请先用扫描脚本正常登录专属测试账号");
const output = path.resolve("docs/tangyou-home-redesign/visual-compare");
const shots = path.join(output, "screenshots");
const original = path.resolve("docs/tangyou-screenshots/home-redesign/final-polish");
await mkdir(shots, { recursive: true });
await mkdir(original, { recursive: true });
const compareCases = [], originalCases = [];
for (const width of [360,390,430,800]) for (const scale of [100,140]) for (const mode of ["light","dark"]) compareCases.push({width,height:844,scale,mode});
for (const width of [1024,1280,1366,1440,1536,1920,2560]) for (const scale of [100,130]) for (const mode of width===1440?["light","dark"]:["light"]) compareCases.push({width,height:768,scale,mode});
for (const width of [360,390,430,800]) for (const scale of [100,130,140]) for (const mode of ["light","dark"]) originalCases.push({width,height:844,scale,mode});
for (const width of [1024,1280,1440]) for (const scale of [100,130]) for (const mode of ["light","dark"]) originalCases.push({width,height:768,scale,mode});
const key = c => `${c.width<896?"mobile":"desktop"}-${c.width}-${c.height}-${c.scale}-${c.mode}`;
const all = [...new Map([...compareCases,...originalCases].map(c=>[key(c),c])).values()].sort((a,b)=>a.scale-b.scale||a.mode.localeCompare(b.mode)||a.width-b.width);
const demoHtml = await readFile("docs/tangyou-home-redesign/demo.html");
// This temporary server exposes exactly the design demo; never a directory or credentials.
const server = createServer((req,res)=>{
  const p=new URL(req.url,"http://localhost").pathname;
  if(p==="/demo.html"){res.writeHead(200,{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"});res.end(demoHtml);}
  else if(p==="/favicon.ico"){res.writeHead(204);res.end();}
  else{res.writeHead(404);res.end("Not found");}
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const port=server.address().port;
const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:"chrome"})});
const measurements=[],errors=[];
let active="setup",readyAt=0;
async function homeGoto(page){const pause=readyAt-Date.now();if(pause>0)await new Promise(resolve=>setTimeout(resolve,pause));const response=await page.goto(base+"/app/home",{waitUntil:"domcontentloaded"});readyAt=Date.now()+35000;if(!response?.ok())throw Error("首页状态"+response?.status());await page.waitForFunction(()=>document.querySelector("#tangyou-home")?.getAttribute("aria-busy")==="false",null,{timeout:20000});}
try{
  const context=await browser.newContext({storageState:saved.state,locale:"zh-CN",timezoneId:"Asia/Shanghai",serviceWorkers:"block",reducedMotion:"reduce"});
  const page=await context.newPage();
  page.on("pageerror",e=>errors.push({case:active,type:"pageerror",message:e.message}));
  page.on("console",m=>{if(m.type()==="error")errors.push({case:active,type:"console",message:m.text()});});
  page.on("response",r=>{if(r.status()>=400){errors.push({case:active,type:"http",status:r.status(),url:r.url()});if(r.status()===429)readyAt=Math.max(readyAt,Date.now()+(Number(r.headers()["retry-after"])||60)*1000+1000);}});
  await page.clock.setFixedTime(new Date(fixture.fixedTime));
  await homeGoto(page);
  if(new URL(page.url()).pathname.startsWith("/login"))throw Error("测试会话已失效，请重新正常登录");
  const response=await context.request.get(base+"/api/events?from=2026-11-22T00%3A00%3A00%2B08%3A00&to=2026-12-01T00%3A00%3A00%2B08%3A00",{headers:{"Cache-Control":"no-store"}});
  if(!response.ok())throw Error("真实测试数据读取失败："+response.status());
  const payload=await response.json();
  if(!Array.isArray(payload.events)||payload.events.length!==13||payload.events.some(e=>!fixture.eventIds.includes(e.id)))throw Error("接口数据不属于本次独立fixture，拒绝截图");
  const demoEvents=await page.evaluate(events=>{
    const dates=window.BWC_TANGYOU_DATES,out=[];
    for(let i=0;i<7;i++){
      const day=dates.addDays(dates.parseDateKey("2026-11-23"),i),date=dates.dateKey(day);
      for(const e of dates.eventsForDay(events,day)){
        const start=new Date(e.startsAt),time=e.allDay||dates.dateKey(start)!==date?"00:00":new Intl.DateTimeFormat("en-GB",{hour:"2-digit",minute:"2-digit",hour12:false}).format(start);
        out.push({date,time,title:e.summary,note:[e.allDay?"全天":dates.dateKey(start)!==date?"持续中":"",e.location||""].filter(Boolean).join(" · ")});
      }
    }
    return out;
  },payload.events);
  const dayCounts=Object.fromEntries(Array.from({length:7},(_,i)=>{const d="2026-11-"+(23+i);return[d,demoEvents.filter(e=>e.date===d).length];}));
  if(dayCounts["2026-11-25"]!==1||dayCounts["2026-11-27"]!==6||dayCounts["2026-11-23"]!==0)throw Error("全天、六事项或空日fixture校验失败");
  await writeFile(path.join(output,"fixture-data.json"),JSON.stringify({fixedTime:fixture.fixedTime,dayCounts,events:demoEvents},null,2));
  let group="";
  for(const c of all){
    active=key(c);await page.setViewportSize({width:c.width,height:c.height});
    const nextGroup=c.scale+"-"+c.mode;
    if(group!==nextGroup){await context.addCookies([{name:"bwc_theme",value:"emerald",url:base},{name:"bwc_mode",value:c.mode,url:base}]);await page.evaluate(scale=>localStorage.setItem("bwc.readingScale",String(scale)),c.scale);await homeGoto(page);group=nextGroup;}
    await page.evaluate(scrollHome,"top");
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const check=await page.evaluate(inspectHome);
    const top=path.join(shots,"real-"+key(c)+"-top.png"),bottom=path.join(shots,"real-"+key(c)+"-bottom.png");
    await page.screenshot({path:top});
    await page.evaluate(scrollHome,"bottom");
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
    const bottomCheck=await page.evaluate(inspectBottom);
    await page.screenshot({path:bottom});
    measurements.push({...c,kind:"real",...check,bottomFailures:bottomCheck.failures,bottomMeasured:bottomCheck.measured});
    if(originalCases.some(o=>key(o)===key(c))){await copyFile(top,path.join(original,key(c)+"-top.png"));await copyFile(bottom,path.join(original,key(c)+"-bottom.png"));}
  }
  const demoContext=await browser.newContext({locale:"zh-CN",timezoneId:"Asia/Shanghai",reducedMotion:"reduce"});
  await demoContext.addInitScript(events=>{window.__TY_VISUAL_FIXTURE=events;},demoEvents);
  const demo=await demoContext.newPage();await demo.clock.setFixedTime(new Date(fixture.fixedTime));
  demo.on("pageerror",e=>errors.push({case:active,type:"demo-pageerror",message:e.message}));
  for(const c of compareCases){
    active="demo-"+key(c);await demo.setViewportSize({width:c.width,height:c.height});
    await demo.goto(`http://127.0.0.1:${port}/demo.html?view=${c.width<896?"m":"d"}&w=${c.width}&theme=${c.mode}&scale=${c.scale}&standalone=1&fixture=1`,{waitUntil:"load"});
    await demo.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const style=await demo.evaluate(()=>({scale:getComputedStyle(document.documentElement).getPropertyValue("--scale").trim(),preview:document.documentElement.dataset.previewOnly,date:new Date().toISOString()}));
    if(Number(style.scale)!==c.scale/100||style.preview!=="true")throw Error("演示字号/视口参数未生效");
    await demo.screenshot({path:path.join(shots,"demo-"+key(c)+"-top.png")});
    measurements.push({...c,kind:"demo",style});
  }
  const difference=c=>{
    const actual=measurements.find(m=>m.kind==="real"&&m.width===c.width&&m.height===c.height&&m.scale===c.scale&&m.mode===c.mode)?.measured;
    if(!actual)throw Error("对照说明缺少实际布局测量");
    let note="差异：正式页面不提供完成打勾、漏记、健康类型和完成进度，这些属于第二阶段；事项色条来自日历自身颜色，下一项按真实起止时间判断。";
    if(c.width<896){
      note+="顶栏常驻，主区独立纵向滚动，底部为56像素加号预留72像素独立安全区；设计演示使用覆盖式悬浮布局，这里调整为区域分离以避免任何文字被遮挡。日期始终七等分。";
      if(c.width===800)note+=actual.agendaTop<actual.weekBottom?"此尺寸主区采用左右分栏；设计演示仍采用原结构。":"此字号下主区恢复单栏以保留触控尺寸；设计演示仍采用原结构。";
    }else note+=actual.boardScroll?"当前尺寸采用看板内部左右滚动以保留列宽，页面没有横向滚动；选中日详情完整。":"当前尺寸完整显示七列，页面没有横向滚动；选中日详情完整。";
    return note;
  };
  const sections=compareCases.map(c=>`<section><h2>${c.width} × ${c.height} · ${c.scale}% · ${c.mode==="dark"?"深色":"浅色"}</h2><div class="pair"><figure><figcaption>设计演示 · 同一测试事项</figcaption><a href="screenshots/demo-${key(c)}-top.png"><img loading="lazy" src="screenshots/demo-${key(c)}-top.png" alt="${c.width}像素设计演示截图"></a></figure><figure><figcaption>实际页面 · 真实接口数据</figcaption><a href="screenshots/real-${key(c)}-top.png"><img loading="lazy" src="screenshots/real-${key(c)}-top.png" alt="${c.width}像素实际页面截图"></a></figure></div><p>${difference(c)}</p></section>`).join("\n");
  const html=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>糖友首页视觉对照</title><style>body{margin:0;padding:24px;font:16px/1.6 system-ui;background:#f2f5f1;color:#243b2e}main{max-width:1800px;margin:auto}h1{margin-top:0}.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}section{background:white;border:1px solid #dce4db;border-radius:12px;padding:16px;margin:24px 0}figure{margin:0;min-width:0}figcaption{font-weight:bold;padding:8px}img{display:block;width:100%;height:auto;border:1px solid #dce4db}p{max-width:90em}a{color:#24583d}@media(max-width:700px){body{padding:8px}.pair{grid-template-columns:1fr}}</style><main><h1>糖友日历首页 · 32组视觉对照</h1><p>固定时钟：2026年11月28日10:20（上海）。两侧事项标题和覆盖日期来自同一组独立测试账号数据。设计演示的完成状态、类型、进度及下一项筛选采用演示原有规则；它们不是第一阶段实现的验收要求。图片均以真实视口截取，点击可查看原始像素。</p><p>实际接口每一天的事项数：23日0、24日1、25日1、26日2、27日6、28日5、29日0。同一跨天事项在周总数中只算一次。</p>${sections}</main></html>`;
  await writeFile(path.join(output,"index.html"),html,"utf8");
}finally{
  await browser.close();await new Promise(resolve=>server.close(resolve));
  const report={generatedAt:new Date().toISOString(),fixedTime:fixture.fixedTime,fixtureRunId:fixture.runId,comparePairs:compareCases.length,originalCases:originalCases.length,originalScreenshots:originalCases.length*2,measurements,errors};
  await writeFile(path.join(output,"capture-report.json"),JSON.stringify(report,null,2));
  console.log(JSON.stringify({comparePairs:compareCases.length,originalCases:originalCases.length,measuredReal:measurements.filter(m=>m.kind==="real").length,measuredDemo:measurements.filter(m=>m.kind==="demo").length,geometryFailures:measurements.filter(m=>m.failures?.length||m.bottomFailures?.length).length,errors:errors.length},null,2));
  if(errors.length||measurements.some(m=>m.failures?.length||m.bottomFailures?.length)||measurements.filter(m=>m.kind==="demo").length!==compareCases.length||measurements.filter(m=>m.kind==="real").length!==all.length)process.exitCode=1;
}
