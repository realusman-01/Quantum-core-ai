const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
const original='<!doctype html><html lang="en"><head><title>QA</title></head><body>\n<main>\n  <h1>Alpha</h1>\n  <p>Beta</p>\n  <button type="button" data-safe="keep">Gamma</button>\n  <div><p>Inner</p></div>\n  <p>Delta</p>\n  <ul><li>One</li><li>Two</li></ul>\n  <form><label for="x">Form label</label><span>Form text</span></form>\n</main>\n<script>window.visualIsolation=true;const x="<p>Fake</p>";</script><!--<p>Fake</p>-->\n</body></html>';
const baseFiles={'index.html':original,'other.js':'console.log("unchanged")','style.css':'body{color:inherit}'};
async function fixture(browser,width,files=baseFiles){
 const p=await browser.newPage({viewport:{width,height:820},...(width<600?{hasTouch:true,isMobile:true}: {})});p.setDefaultTimeout(12000);
 const requests=[];
 await p.addInitScript(files=>{if(top===window&&!localStorage.getItem('qc_studio_projects_v1'))localStorage.setItem('qc_studio_projects_v1',JSON.stringify([{id:'qa',name:'Local Site',files}]));},files);
 await p.route('**/*',r=>{const u=new URL(r.request().url());if(r.request().method()!=='GET')requests.push(u.pathname);return u.origin==='https://qa.invalid'&&(u.pathname==='/studio.html'||u.pathname.startsWith('/vendor/'))?r.fulfill({path:path.join(__dirname,'..',u.pathname)}):r.abort();});
 await p.goto('https://qa.invalid/studio.html');
 const click=async sel=>{const l=p.locator(sel);if(width<600)await l.tap();else await l.click();};
 const stored=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('qc_studio_projects_v1'))[0].files);
 const open=async()=>{if(width<=900&&!(await p.locator('#visualOpen').isVisible()))await click('[data-tab=files]');await click('#visualOpen');await p.locator('#visualDialog').waitFor({state:'visible'});};
 const block=text=>p.locator('#visualCanvas button',{hasText:text});
 const palette=key=>p.locator('#visualPalette button[data-component="'+key+'"]');
 const choose=async key=>{if(width<600)await palette(key).tap();else await palette(key).click();};
 const apply=async()=>{await click('#visualApply');await p.locator('#visualDialog').waitFor({state:'hidden'});};
 return {p,requests,click,stored,open,block,palette,choose,apply};
}
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.STUDIO_CHROMIUM_PATH});
 try{for(const width of [320,1280]){
  const f=await fixture(browser,width),{p,requests,click,stored,open,block,palette,choose,apply}=f;
  await open();
  assert.equal(await p.locator('#visualCanvas button').count(),9);
  assert(await p.locator('#visualDialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  assert.equal(await p.evaluate(()=>window.visualIsolation),undefined);
  // Foreign drag data cannot add markup. Only a palette drag from this session is recognized.
  await block('Beta').evaluate(b=>{const dt=new DataTransfer();dt.setData('text/html','<img src=x onerror=alert(1)>');b.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}));});
  assert(await p.isDisabled('#visualApply'));
  if(width>=900){
   // Real browser DnD onto the lower half inserts a static component after Beta.
   const target=block('Beta');const box=await target.boundingBox();assert(box);
   await palette('heading').dragTo(target,{targetPosition:{x:Math.floor(box.width/2),y:Math.floor(box.height*0.75)}});
  }else{
   await block('Beta').tap();await choose('heading');await click('#visualInsertAfter');
  }
  assert.equal(await p.locator('#visualCanvas').getAttribute('data-staged'),'true');
  assert.match(await p.locator('#visualStatus').textContent(),/staged only/i);
  assert((await p.locator('#visualAfter').textContent()).includes('<h2>Section heading</h2>'));
  assert.deepEqual(await stored(),baseFiles);
  assert(await p.locator('#visualCanvas button').first().isDisabled());
  await click('#visualDiscard');
  assert.deepEqual(await stored(),baseFiles);assert.equal(await p.locator('#visualCanvas').getAttribute('data-staged'),'false');
  // Explicit non-drag route supports both keyboard and mobile touch.
  if(width>=900){await block('Beta').focus();await block('Beta').press('Enter');await palette('heading').focus();await palette('heading').press('Enter');await p.locator('#visualInsertAfter').focus();await p.locator('#visualInsertAfter').press('Enter');}
  else{await block('Beta').tap();await choose('heading');await click('#visualInsertAfter');}
  const inserted=original.replace('<p>Beta</p>','<p>Beta</p>\n  <h2>Section heading</h2>');
  await apply();assert.deepEqual(await stored(),{...baseFiles,'index.html':inserted});
  await open();if(width<600)await block('Section heading').tap();else await block('Section heading').click();
  // One-step reorder with a button is reviewable and reversible.
  await click('#visualMoveUp');assert.equal(await p.locator('#visualCanvas').getAttribute('data-staged'),'true');
  assert.match(await p.locator('#visualAfter').textContent(),/<h2>Section heading<\/h2>\n  <p>Beta<\/p>/);
  assert.deepEqual(await stored(),{...baseFiles,'index.html':inserted});
  const moved=inserted.replace('<p>Beta</p>\n  <h2>Section heading</h2>','<h2>Section heading</h2>\n  <p>Beta</p>');
  await apply();assert.deepEqual(await stored(),{...baseFiles,'index.html':moved});
  await click('#undoChanges');assert.deepEqual(await stored(),{...baseFiles,'index.html':inserted});
  await open();
  // Separate parent and unsafe form contexts cannot receive structural operations.
  if(width<600)await block('Inner').tap();else await block('Inner').click();
  assert(await p.isDisabled('#visualMoveUp'));assert(await p.isDisabled('#visualMoveDown'));
  if(width<600)await block('Form label').tap();else await block('Form label').click();
  assert(await p.isDisabled('#visualInsertBefore'));assert(await p.isDisabled('#visualInsertAfter'));assert(await p.isDisabled('#visualMoveDown'));
  if(width<600)await block('One').tap();else await block('One').click();
  assert(await p.isDisabled('#visualInsertAfter'));await choose('listitem');assert(!(await p.isDisabled('#visualInsertAfter')));assert(await p.isDisabled('#visualAddEnd'));
  await click('#visualInsertAfter');assert.match(await p.locator('#visualAfter').textContent(),/<li>New list item<\/li>/);await click('#visualDiscard');
  assert.deepEqual(await stored(),{...baseFiles,'index.html':inserted});
  // Selecting a different kind cannot bypass same-parent move or list constraints.
  if(width>=900){
   const target=block('Delta');const box=await target.boundingBox();await block('Alpha').dragTo(target,{targetPosition:{x:Math.floor(box.width/2),y:Math.floor(box.height*0.75)}});
   assert(await p.isDisabled('#visualApply'));assert.equal(await p.locator('#visualCanvas').getAttribute('data-staged'),'false');
   const gamma=block('Gamma'),g=await gamma.boundingBox();await block('Alpha').dragTo(gamma,{targetPosition:{x:Math.floor(g.width/2),y:Math.floor(g.height*0.75)}});
  }else{await block('Alpha').tap();await click('#visualMoveDown');}
  assert.equal(await p.locator('#visualCanvas').getAttribute('data-staged'),'true');
  await apply();
  const final=width>=900?inserted.replace('<h1>Alpha</h1>\n  <p>Beta</p>\n  <h2>Section heading</h2>\n  <button type="button" data-safe="keep">Gamma</button>','<p>Beta</p>\n  <h2>Section heading</h2>\n  <button type="button" data-safe="keep">Gamma</button>\n  <h1>Alpha</h1>'):inserted.replace('<h1>Alpha</h1>\n  <p>Beta</p>','<p>Beta</p>\n  <h1>Alpha</h1>');
  assert.deepEqual(await stored(),{...baseFiles,'index.html':final});
  await p.reload();assert.deepEqual(await stored(),{...baseFiles,'index.html':final});
  await click(width<600?'[data-tab=preview]':'#previewTab');
  const displayed=await p.frameLocator('#frame').locator('main').locator(':scope > h1,:scope > h2,:scope > p,:scope > button').allTextContents();
  assert.deepEqual(displayed,width>=900?['Beta','Section heading','Gamma','Alpha','Delta']:['Beta','Alpha','Section heading','Gamma','Delta']);
  assert.equal(await p.evaluate(()=>window.visualIsolation),undefined);
  assert.equal(await p.locator('#frame').getAttribute('sandbox'),'allow-scripts allow-forms');assert.deepEqual(requests,[]);
  await p.close();console.log(width,'visual palette drag/touch, staged review, reorder, scope restrictions, undo, persistence and actual sandboxed preview PASS');
 }
 // A valid empty HTML document can be built without a preexisting text block.
 const emptyFiles={'index.html':'<!doctype html><html><head><title>Empty</title></head><body></body></html>','style.css':'/* keep */'};
 const {p,click,stored,open,choose,apply}=await fixture(browser,390,emptyFiles);await open();
 assert.equal(await p.locator('#visualCanvas button').count(),0);assert(await p.isDisabled('#visualInsertBefore'));assert(!(await p.isDisabled('#visualAddEnd')));
 await choose('paragraph');await click('#visualAddEnd');assert.deepEqual(await stored(),emptyFiles);
 await apply();assert.deepEqual(await stored(),{...emptyFiles,'index.html':'<!doctype html><html><head><title>Empty</title></head><body>\n<p>Add your text here.</p>\n</body></html>'});
 await p.close();console.log('Empty document safe append PASS');
 // Same-parent comments/non-whitespace are not silently moved; stale reviewed
 // patches cannot overwrite a newer editor revision.
 const gapFiles={'index.html':'<main><h1>First</h1><!-- preserve --><p>Second</p>text<p>Third</p></main>','other.txt':'keep'};
 const gap=await fixture(browser,1280,gapFiles);await gap.open();
 assert(await gap.p.isDisabled('#visualMoveDown'));await gap.block('Second').click();assert(await gap.p.isDisabled('#visualMoveUp'));assert(await gap.p.isDisabled('#visualMoveDown'));
 await gap.choose('button');await gap.click('#visualInsertAfter');assert.equal(await gap.p.locator('#visualCanvas').getAttribute('data-staged'),'true');
 const newer=gapFiles['index.html'].replace('First','Newer edit');
 await gap.p.evaluate(value=>{const code=document.getElementById('code');code.value=value;code.dispatchEvent(new Event('input',{bubbles:true}));},newer);await gap.click('#visualApply');
 await gap.p.locator('#visualStatus').filter({hasText:'Project changed'}).waitFor();assert.deepEqual(await gap.stored(),{...gapFiles,'index.html':newer});
 await gap.click('#visualClose');await gap.p.close();console.log('Whitespace-only sibling moves and stale source rejection PASS');
 const unsafe=await fixture(browser,1280,{'index.html':'<script>const raw="</body>";window.visualIsolation=true;'});
 await unsafe.click('#visualOpen');await unsafe.p.waitForFunction(()=>document.getElementById('toast').textContent.includes('No safe supported blocks'));
 assert(!(await unsafe.p.locator('#visualDialog').isVisible()));assert.equal(await unsafe.p.evaluate(()=>window.visualIsolation),undefined);await unsafe.p.close();console.log('Unsafe document-end probe fails closed PASS');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
