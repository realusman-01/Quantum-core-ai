// Optional UI regression: npm install --no-save playwright marked@18.4.4; npx playwright install chromium; node tests/studio-ui-regression.cjs
const path=require("node:path");
const {chromium}=require('playwright'),fs=require('fs'),assert=require('node:assert/strict');
const target=path.join(__dirname,'../studio.html');
(async()=>{
 const b=await chromium.launch({headless:true,...(process.env.STUDIO_CHROMIUM_PATH?{executablePath:process.env.STUDIO_CHROMIUM_PATH}:{}),args:process.env.STUDIO_CHROMIUM_PATH?['--no-sandbox']:[]});
 for(const width of [320,360,390,430]){
  const p=await b.newPage({viewport:{width,height:780},isMobile:true,hasTouch:true});
  p.setDefaultTimeout(5000);const errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/*',r=>r.request().url()==='https://qa.invalid/studio.html'?r.fulfill({contentType:'text/html',body:fs.readFileSync(target,'utf8')}):r.abort());
  await p.addInitScript(()=>{if(top!==window)return;localStorage.setItem('qc_studio_projects_v1',JSON.stringify([{id:'one',name:'One',files:{'index.html':'<h1>One</h1>','style.css':'body{}'}},{id:'two',name:'Two',files:{'index.html':'<h1>Two</h1>'}}]));localStorage.setItem('qc_studio_active_v1','one')});
  await p.goto('https://qa.invalid/studio.html');
  const boxes=await p.evaluate(()=>Array.from(document.querySelectorAll('.top .brand,.top .actions .btn,.project-select')).map(e=>{const r=e.getBoundingClientRect();return {id:e.id||e.className,x:r.x,y:r.y,w:r.width,h:r.height,r:r.right}}));
  for(const x of boxes)assert(x.x>=0&&x.r<=width+1,JSON.stringify({width,x})); 
  assert(boxes[0].r<=boxes.find(x=>x.id==='back').x+1,JSON.stringify({width,boxes}));
  assert(boxes.find(x=>x.id==='projectSelect').h>=44);
  for(const id of ['back','newProject','import','undoChanges','export'])assert(await p.locator('#'+id).getAttribute('aria-label'));
  await p.locator('#newProject').click();
  const dialog=p.getByRole('dialog');assert(await dialog.isVisible());assert.equal(await p.evaluate(()=>document.activeElement.id),'dialogInput');
  const rect=await dialog.boundingBox();assert(rect.x>=0&&rect.x+rect.width<=width);
  await p.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});await p.waitForTimeout(30);assert.equal(await p.evaluate(()=>document.activeElement.id),'newProject');
  await p.locator('#closeFiles').click();await p.locator('#run').click();assert.equal(await p.frameLocator('#frame').locator('h1').textContent(),'One');
  await p.locator('[data-tab=code]').click();assert(await p.locator('#code').isVisible()); 
  const toolbar=await p.locator('.toolbar').evaluate(e=>({scroll:e.scrollWidth,client:e.clientWidth}));assert(toolbar.scroll<=toolbar.client+1,JSON.stringify(toolbar));
  if(width!==390){assert.deepEqual(errors,[]);await p.close();continue}
  const current=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('qc_studio_projects_v1')));
  const get=async id=>(await current()).find(x=>x.id===id);
  async function files(){await p.locator('[data-tab=files]').click()}
  async function type(v){await p.locator('#dialogInput').fill(v);await p.keyboard.press('Enter')}
  await files();await p.locator('#newFile').click();await type('../escape.js');assert(await p.locator('#dialogError').isVisible());
  await type('index.html');assert.match(await p.locator('#dialogError').textContent(),/already exists/);
  await type('src/app.js');await dialog.waitFor({state:'hidden'});assert('src/app.js'in (await get('one')).files);
  await p.locator('#code').fill('console.log("new")');
  await files();await p.locator('#renameFile').click();await type('style.css');assert(await p.locator('#dialogError').isVisible());await type('src/renamed.js');await dialog.waitFor({state:'hidden'});
  assert.equal((await get('one')).files['src/renamed.js'],'console.log("new")');assert(!('src/app.js'in (await get('one')).files));
  await files();await p.locator('#deleteFile').click();assert.equal(await p.evaluate(()=>document.activeElement.id),'dialogCancel');await p.keyboard.press('Enter');await dialog.waitFor({state:'hidden'});assert('src/renamed.js'in(await get('one')).files);
  await p.locator('#deleteFile').click();await p.locator('#dialogSubmit').click();await dialog.waitFor({state:'hidden'});assert(!('src/renamed.js'in(await get('one')).files));
  await files();await p.locator('#rename').click();await type('  ');assert(await p.locator('#dialogError').isVisible());await type('Two');assert.match(await p.locator('#dialogError').textContent(),/already exists/);await type('Project Alpha');await dialog.waitFor({state:'hidden'});assert.equal((await get('one')).name,'Project Alpha');
  await p.locator('#newProject').click();await type('Project Alpha');assert(await p.locator('#dialogError').isVisible());await type('Third');await dialog.waitFor({state:'hidden'});assert((await current()).some(x=>x.name==='Third'));
  await files();await p.locator('#delete').click();assert.equal(await p.evaluate(()=>document.activeElement.id),'dialogCancel');assert.match(await p.locator('#dialogDescription').textContent(),/Third/);await p.keyboard.press('Escape');assert((await current()).some(x=>x.name==='Third'));
  await p.locator('#delete').click();await p.locator('#dialogSubmit').click();await dialog.waitFor({state:'hidden'});assert(!(await current()).some(x=>x.name==='Third'));assert.equal((await current()).length,2);
  await p.locator('#projectSelect').selectOption('two');await files();await p.locator('#deleteFile').click();assert.match(await p.locator('#toast').textContent(),/Keep at least one/);assert(!await dialog.isVisible());
  await p.locator('#delete').click();await p.locator('#dialogSubmit').click();await dialog.waitFor({state:'hidden'});await files();await p.locator('#delete').click();assert.match(await p.locator('#toast').textContent(),/Keep at least one/);assert.equal((await current()).length,1);
  assert.deepEqual(errors,[]);await p.close();
 }
 console.log('PASS: 320/360/390/430px header + editor fit, labeled icon controls, modal sizing, Escape + focus return, keyboard create/rename + validation, safe Cancel/Enter and explicit project/file deletion, last-file/project guards; no page errors');
 await b.close();
})().catch(e=>{console.error(e);process.exit(1)});
