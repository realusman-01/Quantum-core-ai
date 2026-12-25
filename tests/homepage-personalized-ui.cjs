const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8'),url='https://qa.invalid/';
const ids=['python','api','code-review','webapp','study','summary'];
const defaults=['Build a web app','Debug a project','Learn about AI','Visualize a system','Analyze & summarize','Create a visual'];
(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.STUDIO_CHROMIUM_PATH});try{
 for(const width of [320,390,1280]){
  const p=await b.newPage({viewport:{width,height:800},isMobile:width<500,hasTouch:width<500});let sent=[],queries=[],errors=[],pending=null;
  p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/*',async r=>{const u=r.request().url();
   if(u===url)return r.fulfill({body:html,contentType:'text/html'});
   if(u.includes('@supabase/supabase-js'))return r.fulfill({contentType:'application/javascript',body:`window.supabase={createClient(){return {auth:{getSession:async()=>({data:{session:{user:{id:"account-a",is_anonymous:false},access_token:"token-a"}}}),onAuthStateChange:fn=>{window.switchAuth=(id)=>fn(id?"SIGNED_IN":"SIGNED_OUT",id?{user:{id,is_anonymous:false},access_token:"token-"+id}:null);}}}}};`});
   if(u.includes('marked@18.4.4'))return r.fulfill({contentType:'application/javascript',body:fs.readFileSync(path.join(path.dirname(require.resolve('marked/package.json')),'lib/marked.umd.js'),'utf8')});
   if(u.endsWith('/api/chat')){sent.push(r.request().postDataJSON());return r.fulfill({contentType:'text/event-stream',body:'data: {"type":"chunk","text":"Synthetic response"}\n\ndata: {"type":"done"}\n\n'});}
   if(u.endsWith('/api/title')){const data=r.request().postDataJSON();if(data.action==='recommendations'){queries.push(data);pending=r;return;}return r.fulfill({contentType:'application/json',body:'{}'});}
   return r.abort();
  });
  await p.goto(url);const cards=p.locator('.qc-quick-grid button');await cards.first().waitFor();assert.deepEqual(await cards.allTextContents(),defaults);assert.equal(queries.length,0);
  // Explicit opt-in, two real send paths, immediate local cards while AI is pending.
  await p.locator('#home-personalization-toggle').click();assert.equal(await p.locator('#home-personalization-toggle').getAttribute('aria-pressed'),'true');
  for(const prompt of ['Help with Python code private-user-message','Debug my JavaScript code']){
   await p.locator('#user-input').fill(prompt);await p.locator('#action-btn').click();await p.getByText('Synthetic response',{exact:true}).last().waitFor();await p.locator('#action-btn[aria-label="Send message"]').waitFor();
  }
  await p.evaluate(()=>startNewChat());await p.waitForFunction(()=>document.querySelectorAll('.qc-quick-grid button').length===6);
  assert.equal(await cards.count(),6);assert.notDeepEqual(await cards.allTextContents(),defaults);await p.waitForTimeout(200);assert.equal(queries.length,1);assert.deepEqual(queries[0],{action:'recommendations',topics:['coding']});
  const stored=await p.evaluate(()=>localStorage.getItem('qc_home_suggestions_v1:account-a'));assert(!stored.includes('private-user-message')&&!stored.includes('JavaScript'));
  await pending.fulfill({contentType:'application/json',body:JSON.stringify({ids})});pending=null;
  await p.waitForFunction(()=>document.querySelector('.qc-quick-grid button')?.dataset.suggestionId==='python');
  assert.deepEqual(await cards.evaluateAll(bs=>bs.map(b=>b.dataset.suggestionId)),ids);
  for(const card of await cards.all()){const box=await card.boundingBox();assert(box&&box.x>=-1&&box.x+box.width<=width+1&&box.height>=44);}
  // New chat preserves cached result without another API call; switch account clears it.
  await p.evaluate(()=>startNewChat());assert.deepEqual(await cards.evaluateAll(bs=>bs.map(b=>b.dataset.suggestionId)),ids);assert.equal(queries.length,1);
  await p.reload();await cards.first().waitFor();assert.deepEqual(await cards.evaluateAll(bs=>bs.map(b=>b.dataset.suggestionId)),ids);assert.equal(queries.length,1);
  await p.evaluate(()=>window.switchAuth('account-b'));assert.deepEqual(await cards.allTextContents(),defaults);assert.equal(await p.locator('#home-personalization-toggle').getAttribute('aria-pressed'),'false');
  await p.evaluate(()=>window.switchAuth('account-a'));assert.deepEqual(await cards.evaluateAll(bs=>bs.map(b=>b.dataset.suggestionId)),ids);
  // Opt-out deletes that profile; no further tracking even when a message is sent.
  await p.locator('#home-personalization-toggle').click();assert.deepEqual(await cards.allTextContents(),defaults);assert.equal(await p.evaluate(()=>localStorage.getItem('qc_home_suggestions_v1:account-a')),null);assert.equal(queries.length,1);
  await p.evaluate(()=>window.switchAuth(null));assert.deepEqual(await cards.allTextContents(),defaults);
  if(width===390){
   await p.evaluate(()=>window.switchAuth("account-c"));await p.locator("#home-personalization-toggle").click();
   await p.evaluate(()=>{recordHomeActivity("video shorts content");recordHomeActivity("content script");startNewChat();});
   await p.waitForTimeout(200);assert.equal(queries.length,2);assert.deepEqual(queries[1],{action:"recommendations",topics:["content"]});assert.notDeepEqual(await cards.allTextContents(),defaults);
   await pending.fulfill({status:503,contentType:"application/json",body:"{}"});pending=null;
   await p.waitForTimeout(80);assert.notDeepEqual(await cards.allTextContents(),defaults);await p.evaluate(()=>startNewChat());assert.equal(queries.length,2);
   await p.evaluate(()=>window.switchAuth("account-d"));assert.deepEqual(await cards.allTextContents(),defaults);
   await p.locator("#home-personalization-toggle").click();await p.evaluate(()=>{recordHomeActivity("coding Python");recordHomeActivity("coding JavaScript");startNewChat();});
   await p.waitForTimeout(200);assert.equal(queries.length,3);
   await p.evaluate(()=>window.switchAuth("account-e"));assert.deepEqual(await cards.allTextContents(),defaults);
   if(pending){await pending.fulfill({contentType:"application/json",body:JSON.stringify({ids})}).catch(()=>{});pending=null;}
   await p.waitForTimeout(100);assert.deepEqual(await cards.allTextContents(),defaults);assert.equal(await p.evaluate(()=>localStorage.getItem("qc_home_suggestions_v1:account-e")),null);
  }
  assert.equal(sent.length,2);assert.equal(errors.length,0,errors.join('\n'));await p.close();console.log(width,'adaptive local fallback, AI selection, minimized payload, account boundary, cache, opt-out PASS');
 }
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1});
