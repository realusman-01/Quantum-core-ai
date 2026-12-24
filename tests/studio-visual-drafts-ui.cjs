const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{const b=await chromium.launch({executablePath:process.env.STUDIO_CHROMIUM_PATH});try{
 for(const width of [320,1280]){
  const p=await b.newPage({viewport:{width,height:740}});
  const initial={'index.html':'<h1>One</h1><p style="margin:0;font-size:16px !important;color:red !important">Two</p>','other.txt':'keep'};
  p.setDefaultTimeout(10000);
  await p.addInitScript(initial=>{if(top===window)localStorage.setItem('qc_studio_projects_v1',JSON.stringify([{id:'test',name:'QA',files:initial}]));},initial);
  await p.route('**/*',r=>{const u=new URL(r.request().url());return u.origin==='https://qa.invalid'&&(u.pathname==='/studio.html'||u.pathname.startsWith('/vendor/'))?r.fulfill({path:path.join(__dirname,'..',u.pathname)}):r.abort();});
  await p.goto('https://qa.invalid/studio.html');await p.locator('#visualOpen').click();
  const text=p.locator('#visualText'),size=p.locator('#visualSize'),blocks=p.locator('#visualCanvas button');
  await text.fill('Draft text');await size.fill('25');await blocks.first().click();
  assert.equal(await text.inputValue(),'Draft text');assert.equal(await size.inputValue(),'25');
  p.once('dialog',d=>d.dismiss());await blocks.nth(1).click();
  assert.equal(await text.inputValue(),'Draft text');assert.equal(await size.inputValue(),'25');
  p.once('dialog',d=>d.accept());await blocks.nth(1).click();
  assert.equal(await text.inputValue(),'Two');
  await size.fill('30');await p.locator('#visualTint').check();await p.locator('#visualApply').click();
  await p.locator('#visualDialog').waitFor({state:'hidden'});
  const files=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('qc_studio_projects_v1'))[0].files);
  const saved=await files();assert.equal(saved['other.txt'],'keep');assert.match(saved['index.html'],/margin:0;font-size:16px !important;color:red !important;font-size:30px !important;color:#6541cc !important/);
  await p.locator(width<=900?'[data-tab=preview]':'#previewTab').click();
  const result=await p.frameLocator('#frame').locator('p').evaluate(e=>({font:getComputedStyle(e).fontSize,color:getComputedStyle(e).color,margin:getComputedStyle(e).margin}));
  assert.deepEqual(result,{font:'30px',color:'rgb(101, 65, 204)',margin:'0px'});
  await p.locator('#undoChanges').click();assert.deepEqual(await files(),initial);
  await p.close();console.log(width,'same block preserves draft, cross-block confirm, actual priority styles, untouched files and undo PASS');
 }
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1});
