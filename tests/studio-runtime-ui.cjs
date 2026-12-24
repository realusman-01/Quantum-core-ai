const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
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
   'src/main.tsx':'import {createRoot} from "react-dom/client";import App from "@/App";import "./base.css";createRoot(document.getElementById("root")!).render(<App/>);',
   'src/App.tsx':'import {useState} from "react"; import clsx from "clsx";import dayjs from "dayjs";import data from "../data.json";export default function App(){const [n,set]=useState<number>(data.n);return <button className={clsx("test")} onClick={()=>set(n+1)}>{dayjs("2025-01-02").format("YYYY")}:{n}</button>}',
   'data.json':'{"n":3}','src/base.css':'.test{color:rgb(20, 30, 40)}','.env':'NEVER_SHARE','unused.js':'NEVER_SHARE'
  };
  const examples=[files,{'App.jsx':'export default function App(){return <p>Standalone</p>}'},{'App.jsx':'import nope from "not-installed";export default function App(){return <p>{nope}</p>}'},{'App.tsx':'export default function Broken( {'},{'index.html':'<h1>Classic</h1>'}];
  await p.addInitScript(examples=>{if(top===window)localStorage.setItem('qc_studio_projects_v1',JSON.stringify(examples.map((files,i)=>({id:'p'+i,name:'Example '+i,files}))))},examples);
  let loads=0;
  await p.route('**/*',r=>{
   const u=new URL(r.request().url());
   if(u.origin!=='https://qa.invalid')return r.abort();
   if(u.pathname==='/vendor/studio-runtime.js')loads++;
   if(['/studio.html','/vendor/studio-runtime.js','/vendor/studio-intent.js','/vendor/acorn.js'].includes(u.pathname))return r.fulfill({path:path.join(__dirname,'..',u.pathname)});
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
  console.log(width,'React, TSX, npm, CSS, JSON, sandbox, diagnostics and classic preview PASS');
  await p.close();
 }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
