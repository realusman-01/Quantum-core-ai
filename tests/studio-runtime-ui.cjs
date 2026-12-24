const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path'),crypto=require('node:crypto');
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.STUDIO_CHROMIUM_PATH});
 try{
 for(const width of [360,1280]){
  const p=await browser.newPage({viewport:{width,height:800}});
  p.setDefaultTimeout(12000);
  p.on('pageerror',e=>console.error(e.message));
  p.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,160))});
  const files={
   'index.html':'<div id="root"></div><script type="module" src="/src/main.tsx"></script>',
   'src/main.tsx':'import {createRoot} from "react-dom/client";const before=<span>test</span>; import App from /* components */ "@/App";import "./base.css";createRoot(document.getElementById("root")!).render(<App/>);',
   'src/App.tsx':'import {useState} from "react"; import clsx from "clsx";import dayjs from "dayjs";import data from "../data.json";export default function App(){const [n,set]=useState<number>(data.n);return <button className={clsx("test")} onClick={()=>set(n+1)}>{dayjs("2025-01-02").format("YYYY")}:{n}</button>}',
   'data.json':'{"n":3}','src/base.css':'.test{color:rgb(20, 30, 40)}','.env':'NEVER_SHARE','unused.js':'NEVER_SHARE'
  };
  const examples=[files,{'App.jsx':'export default function App(){return <p>Standalone</p>}'},{'App.jsx':'import nope from "not-installed";export default function App(){return <p>{nope}</p>}'},{'App.tsx':'export default function Broken( {'},{'index.html':'<h1>Classic</h1>'},{'App.jsx':'fetch("https://qa.invalid/qa-network-probe",{mode:"no-cors"}).catch(()=>{});const script=document.createElement("script");script.src="https://qa.invalid/qa-network-probe?script";document.head.append(script);export default function App(){return <><p>Network probe</p><img src="https://qa.invalid/qa-network-probe?image" /></>}'},{'App.jsx':'export default function App(){throw new Error(\"QA_RENDER_FAILURE\")}'},{'index.html':'<meta http-equiv="refresh" content="0;url=https://qa.invalid/qa-network-probe?refresh"><div id="root"></div><script type="module" src="main.jsx"></script>','main.jsx':'import {createRoot} from "react-dom/client";createRoot(document.getElementById("root")).render(<p>Refresh removed</p>)'}];
  const linked={'App.jsx':'export default function App(){return <p>Linked original</p>}'};
  examples.push(linked);
  const rows=examples.map((files,i)=>({id:'p'+i,name:'Example '+i,files}));
  const content=linked['App.jsx'],sha=crypto.createHash('sha1').update('blob '+Buffer.byteLength(content)+'\0').update(content).digest('hex');
  rows[8].github={autoCommit:true,snapshot:{repo:'example/qa',branch:'main',writable:true,manifest:[{path:'App.jsx',sha}]}};
  await p.addInitScript(rows=>{if(top===window)localStorage.setItem('qc_studio_projects_v1',JSON.stringify(rows))},rows);
  let loads=0,networkProbes=0,delayRuntime=false,releaseRuntime,githubCalls=0;
  await p.route('**/*',async r=>{
   const u=new URL(r.request().url());
   if(u.origin!=='https://qa.invalid')return r.abort();
   if(u.pathname==='/vendor/studio-runtime.js'){loads++;if(delayRuntime)await new Promise(resolve=>{releaseRuntime=resolve});}
   if(u.pathname==='/qa-network-probe'){networkProbes++;return r.fulfill({status:204});}
   if(u.pathname==='/api/github'){githubCalls++;return r.fulfill({status:500});}
   if(u.pathname==='/api/chat'){
     const patch={summary:'Updated component',operations:[{type:'write',path:'App.jsx',content:'import nope from "not-installed";export default function App(){return <p>{nope}</p>}'}]};
     return r.fulfill({contentType:'text/event-stream',body:[{type:'chunk',text:JSON.stringify(patch)},{type:'done'}].map(e=>'data: '+JSON.stringify(e)+'\n\n').join('')});
   }

   if(['/studio.html','/vendor/studio-runtime.js','/vendor/studio-intent.js','/vendor/acorn.js','/vendor/studio-parser.js'].includes(u.pathname))return r.fulfill({path:path.join(__dirname,'..',u.pathname)}).catch(()=>{});
   return r.abort();
  });
  await p.goto('https://qa.invalid/studio.html');
  await p.waitForFunction(()=>!document.querySelector('.app').inert);
  const frame=p.frameLocator('#frame');
  async function run(i){
   await p.locator('#projectSelect').evaluate((e,i)=>{e.value='p'+i;e.dispatchEvent(new Event('change'))},i);
   await p.locator('#run').evaluate(e=>e.click());
  }
  await run(0);
  const button=frame.locator('button');
  await button.click();assert.equal(await button.textContent(),'2025:4');
  assert.equal(await button.evaluate(e=>getComputedStyle(e).color),'rgb(20, 30, 40)');
  assert(!/NEVER_SHARE/.test(await p.locator('#frame').getAttribute('srcdoc')));
  assert(await button.evaluate(()=>{try{void parent.document;return false}catch{return true}}));
  await run(1);await frame.getByText('Standalone').waitFor();
  await run(2);await frame.getByText(/not-installed is unavailable/).waitFor();
  await run(3);await frame.getByText(/Preview error/).waitFor();
  const count=loads;await run(4);await frame.getByText('Classic').waitFor();assert.equal(loads,count);
  await run(5);await frame.getByText('Network probe').waitFor();await p.waitForTimeout(150);assert.equal(networkProbes,0,'React preview initiated external network request');
  await run(6);await frame.locator('#qc-runtime-error').waitFor();assert.match(await frame.locator('#qc-runtime-error').textContent(),/QA_RENDER_FAILURE/);
  await run(7);await frame.getByText('Refresh removed').waitFor();assert.equal(networkProbes,0);
  assert.equal(await p.locator('#frame').getAttribute('sandbox'),'allow-scripts allow-forms');
  // Delay the framework runtime, then switch to a classic project while it
  // is loading. The late response must not replace the current preview.
  delayRuntime=true;await run(0);
  for(let i=0;i<60&&!releaseRuntime;i++)await p.waitForTimeout(20);
  assert(releaseRuntime,'Delayed framework request observed');
  await run(4);await frame.getByText('Classic').waitFor();
  delayRuntime=false;releaseRuntime();await p.waitForTimeout(150);
  assert.equal(await frame.getByText('Classic').count(),1);
  console.log(width,'Network channels blocked, runtime errors visible and stale preview isolated PASS');
  await run(8);
  if(width<=900)await p.locator('[data-tab=ai]').click();
  await p.locator('#prompt').fill('Update App.jsx to use the new component');
  await p.locator('#ask').click();
  const activity=p.locator('.agent-activity').last();
  await activity.locator('[data-stage=github_review_required]').waitFor({state:'attached'});
  assert.match(await activity.textContent(),/Auto-commit paused for React\/TSX/);
  assert.equal(githubCalls,0);
  console.log(width,'Framework auto-commit blocked until runtime review PASS');


  console.log(width,'React, TSX, npm, CSS, JSON, sandbox, diagnostics and classic preview PASS');
  await p.close();
 }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
