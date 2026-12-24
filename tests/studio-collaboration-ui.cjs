const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const A='a1600000-0000-4000-8000-000000000001',B='b1600000-0000-4000-8000-000000000002',C='c1600000-0000-4000-8000-000000000003',D='d1600000-0000-4000-8000-000000000004';
const key='qc_studio_projects_v1',base={id:'local-owner',name:'Shared Demo',files:{'index.html':'<h1>Original local</h1>','script.js':'console.log("safe")','.env':'NEVER_SEND','.git/config':'PRIVATE_GIT','private.txt':'sba_'+'x'.repeat(30)},buildMemory:[{role:'user',parts:[{text:'PRIVATE_TASK'}]},{role:'model',parts:[{text:'PRIVATE_REPLY'}]}],pendingBuild:{task:'PRIVATE_PENDING'},updated:1};
const state={projects:new Map(),requests:[]};
const row=(p,actor)=>({id:p.id,owner:p.owner,revision:p.revision,name:p.name,updatedAt:p.updatedAt,role:p.owner===actor?'owner':p.members.get(actor).role,state:p.owner===actor?'active':p.members.get(actor).state});
function rpc(actor,b){
 state.requests.push({actor,b});
 const fail=(error,status=400)=>({status,data:{error}}),ok=data=>({status:200,data});
 if(b.action==='collab_list')return ok({accountId:actor,projects:[...state.projects.values()].filter(p=>p.owner===actor||p.members.has(actor)).map(p=>row(p,actor))});
 if(b.action==='collab_create'){
  if(state.projects.has(b.projectId))return fail('Already exists',409);
  const p={id:b.projectId,owner:actor,name:b.name,files:JSON.parse(JSON.stringify(b.files)),revision:randomUUID(),updatedAt:new Date().toISOString(),members:new Map()};
  state.projects.set(p.id,p);return ok({project:row(p,actor)});
 }
 const p=state.projects.get(b.projectId),access=p?.owner===actor?{role:'owner',state:'active'}:p?.members.get(actor);
 if(!p||!access)return fail('Shared project or invitation is unavailable. Refresh your list.',404);
 if(b.action==='collab_accept'){
  if(access.state!=='pending')return fail('Invitation unavailable',404);
  access.state='active';return ok({ok:true});
 }
 if(b.action==='collab_decline'||b.action==='collab_leave'){p.members.delete(actor);return ok({ok:true});}
 if(access.state!=='active')return fail('No access',404);
 if(b.action==='collab_read'||b.action==='collab_publish'){
  if(b.action==='collab_publish'&&access.role==='viewer')return fail('You do not have permission',403);
  if(p.revision!==b.revision)return fail('Shared revision changed. Save your local draft and open the latest version as a separate copy.',409);
  if(b.action==='collab_read')return ok({project:row(p,actor),files:p.files});
  p.files=JSON.parse(JSON.stringify(b.files));p.name=b.name;p.revision=randomUUID();p.updatedAt=new Date().toISOString();return ok({project:row(p,actor)});
 }
 if(access.role!=='owner')return fail('Owner required',403);
 if(b.action==='collab_members')return ok({members:[...p.members].map(([id,m])=>({id,...m}))});
 if(b.action==='collab_invite'){p.members.set(b.memberId,{role:b.role,state:'pending'});return ok({ok:true});}
 if(b.action==='collab_revoke'){p.members.delete(b.memberId);return ok({ok:true});}
 if(b.action==='collab_revoke_all'){p.members.clear();return ok({ok:true});}
 return fail('Unknown action');
}
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.STUDIO_CHROMIUM_PATH,args:['--no-sandbox']});
 try{
  async function pageFor(account,width,fixture){
   const page=await browser.newPage({viewport:{width,height:720},isMobile:width<900,hasTouch:width<900});
   page.setDefaultTimeout(12000);
   await page.addInitScript(({key,account,fixture})=>{
    if(top!==window)return;
    if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify([fixture]));
    const user=id=>({id,is_anonymous:false,email:id.slice(0,8)+'@example.invalid'});
    const state=window.qaCollab={account,callbacks:[]};
    state.change=id=>{state.account=id;for(const f of state.callbacks)f(id?'SIGNED_IN':'SIGNED_OUT',id?{user:user(id)}:null)};
    const normal=setInterval.bind(window);
    window.setInterval=(fn,delay,...args)=>{if(delay===30000){window.qaCollabPoll=fn;return normal(()=>{},3600000);}return normal(fn,delay,...args)};
    window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:state.account?{user:user(state.account),access_token:'synthetic-'+state.account}:null}}),getUser:async()=>({data:{user:state.account?user(state.account):null}}),onAuthStateChange:fn=>{state.callbacks.push(fn);return {data:{subscription:{unsubscribe(){}}}};}}})};
   },{key,account,fixture});
   await page.route('**/*',async route=>{
    const u=new URL(route.request().url());
    if(u.origin==='https://qa.invalid'&&u.pathname==='/studio.html')return route.fulfill({path:path.join(__dirname,'../studio.html'),contentType:'text/html'});
    if(u.origin==='https://qa.invalid'&&u.pathname.startsWith('/vendor/'))return route.fulfill({path:path.join(__dirname,'..',u.pathname)});
    if(u.origin==='https://qa.invalid'&&u.pathname==='/api/github'){
     const token=route.request().headers().authorization||'',actor=token.replace('Bearer synthetic-','');
     const body=route.request().postDataJSON();assert([A,B,C,D].includes(actor));assert(body.action.startsWith('collab_'));
     const result=rpc(actor,body);return route.fulfill({status:result.status,contentType:'application/json',body:JSON.stringify(result.data)});
    }
    return route.abort();
   });
   page.on('dialog',d=>d.accept());
   const errors=[];page.on('pageerror',e=>errors.push(e.message));page.qaErrors=errors;
   await page.goto('https://qa.invalid/studio.html');await page.waitForFunction(()=>!document.querySelector('.app').inert);
   return page;
  }
  const pageA=await pageFor(A,320,base),pageB=await pageFor(B,1280,{id:'b-local',name:'B private',files:{'index.html':'Private B'},updated:1});
  const pageC=await pageFor(C,390,{id:'c-local',name:'C private',files:{'index.html':'Private C'},updated:1});
  const pageD=await pageFor(D,430,{id:'d-local',name:'D private',files:{'index.html':'Private D'},updated:1});
  const saved=page=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)),key);
  async function open(page){if(!await page.locator('#collabOpen').isVisible())await page.locator('[data-tab="files"]').click();await page.locator('#collabOpen').click();await status(page,/Private account sharing ready/);}
  async function status(page,re){await page.waitForFunction(src=>new RegExp(src).test(document.querySelector('#collabStatus').textContent),re.source);}
  async function refresh(page){await page.locator('#collabRefresh').click();await status(page,/Private account sharing ready/);}
  async function choose(page,id){await page.locator('#projectSelect').selectOption(id);await page.waitForFunction(id=>document.querySelector('#projectSelect').value===id,id);}
  await open(pageA);let bounds=await pageA.locator('#collabDialog').boundingBox();assert(bounds.x>=0&&bounds.x+bounds.width<=320&&bounds.height<=720);
  assert.match(await pageA.locator('#collabAccount').textContent(),new RegExp(A));
  await pageA.locator('#collabPrepare').click();await pageA.locator('#collabReview').waitFor({state:'visible'});
  assert.equal(state.requests.filter(x=>x.b.action==='collab_create').length,0);
  for(const f of ['.env','.git/config','private.txt'])assert((await pageA.locator('#collabExcluded').textContent()).includes(f));
  assert.match(await pageA.locator('#collabPreviewFiles').textContent(),/index.html/);
  await pageA.locator('#collabPublish').click();await status(pageA,/Private shared project created/);
  const p=[...state.projects.values()][0];assert.deepEqual(Object.keys(p.files),['index.html','script.js']);
  assert(!JSON.stringify(state.requests).includes('NEVER_SEND'));assert(!JSON.stringify(state.requests).includes('PRIVATE_'));
  assert.deepEqual((await saved(pageA))[0].files,base.files);
  const originRevision=p.revision;
  await pageA.getByRole('button',{name:'Manage members',exact:true}).click();
  await pageA.locator('#collabMemberId').fill(B);await pageA.locator('#collabMemberRole').selectOption('editor');await pageA.locator('#collabInvite').click();await status(pageA,/Invitation added/);
  await pageA.locator('#collabMemberId').fill(C);await pageA.locator('#collabMemberRole').selectOption('viewer');await pageA.locator('#collabInvite').click();await status(pageA,/Invitation added/);
  assert.equal(p.members.get(B).state,'pending');assert.equal(p.members.get(C).role,'viewer');
  await open(pageD);assert.match(await pageD.locator('#collabList').textContent(),/No shared projects/);
  assert(!await pageD.locator('#collabList').textContent().then(text=>text.includes('Shared Demo')));
  await pageD.locator('#collabClose').click();
  await open(pageB);let wide=await pageB.locator('#collabDialog').boundingBox();assert(wide.width<=620&&wide.x>=0&&wide.x+wide.width<=1280);
  assert.match(await pageB.locator('#collabList').textContent(),/Invitation · editor/);
  assert.equal(await pageB.getByRole('button',{name:'Open latest as local copy'}).count(),0);
  await pageB.getByRole('button',{name:'Accept invitation'}).click();await status(pageB,/Invitation accepted/);
  await pageB.getByRole('button',{name:'Open latest as local copy'}).click();await status(pageB,/Local copy saved/);
  let localB=(await saved(pageB)).find(x=>x.collaboration);assert.equal(localB.collaboration.revision,originRevision);assert.deepEqual(localB.files,p.files);
  assert((await saved(pageB)).some(x=>x.id==='b-local'&&x.files['index.html']==='Private B'));
  await pageB.locator('#collabClose').click();await choose(pageB,localB.id);
  if(!await pageB.locator('#code').isVisible())await pageB.locator('#codeTab').click();
  await pageB.locator('#code').fill('<h1>Editor revision</h1>');
  // Owner prepares against an old cloud revision while editor's draft remains local.
  await pageA.locator('#collabPrepare').click();await pageA.locator('#collabReview').waitFor({state:'visible'});
  await open(pageB);await pageB.locator('#collabPrepare').click();await pageB.locator('#collabReview').waitFor({state:'visible'});
  await pageB.locator('#collabPublish').click();await status(pageB,/Shared revision published/);
  assert.notEqual(p.revision,originRevision);assert.equal(p.name,'Shared Demo');assert.equal(p.files['index.html'],'<h1>Editor revision</h1>');
  await pageA.locator('#collabPublish').click();await status(pageA,/Shared revision changed/);
  assert.deepEqual((await saved(pageA))[0].files,base.files);
  await refresh(pageA);assert(await pageA.locator('#collabPrepare').isDisabled());assert.match(await pageA.locator('#collabLocalState').textContent(),/newer shared revision/);
  await pageA.getByRole('button',{name:'Open latest as local copy'}).click();await status(pageA,/Local copy saved/);
  const latestA=(await saved(pageA)).find(x=>x.id!==base.id);assert.equal(latestA.files['index.html'],'<h1>Editor revision</h1>');assert.deepEqual((await saved(pageA))[0].files,base.files);
  await pageA.getByRole('button',{name:'Manage members',exact:true}).click();
  await open(pageC);await pageC.getByRole('button',{name:'Accept invitation'}).click();await status(pageC,/Invitation accepted/);
  await pageC.getByRole('button',{name:'Open latest as local copy'}).click();await status(pageC,/Local copy saved/);
  const copyC=(await saved(pageC)).find(x=>x.collaboration);await pageC.locator('#collabClose').click();await choose(pageC,copyC.id);
  await open(pageC);assert(await pageC.locator('#collabPrepare').isDisabled());assert.match(await pageC.locator('#collabLocalState').textContent(),/Viewer access/);assert.equal(await pageC.getByRole('button',{name:'Manage members',exact:true}).count(),0);
  // Revocation reflected by metadata poll, without any download or local overwrite.
  await pageA.getByRole('button',{name:'Revoke '+B.slice(0,8)}).click();await status(pageA,/Access revoked/);
  const before=state.requests.length;await pageB.evaluate(()=>window.qaCollabPoll());await status(pageB,/Shared project list updated/);
  assert(state.requests.slice(before).every(x=>x.b.action==='collab_list'));assert(await pageB.locator('#collabPrepare').isDisabled());assert.match(await pageB.locator('#collabLocalState').textContent(),/Shared access is unavailable/);
  assert((await saved(pageB)).some(x=>x.files['index.html']==='<h1>Editor revision</h1>'));
  await pageA.locator('#collabRevokeAll').click();await status(pageA,/All collaborator access revoked/);assert.equal(p.members.size,0);
  await pageC.locator('#collabRefresh').click();await status(pageC,/Private account sharing ready/);assert(await pageC.locator('#collabPrepare').isDisabled());
  // Account switch clears shared metadata immediately; remote snapshots remain intact.
  await pageA.evaluate(D=>window.qaCollab.change(D),D);await status(pageA,/Account or workspace changed/);assert(!await pageA.locator('#collabList').textContent().then(text=>text.includes('Shared Demo')));assert(await pageA.locator('#collabPrepare').isDisabled());
  await pageA.locator('#collabClose').click();
  await pageB.locator('#collabClose').click();await pageB.reload();await pageB.waitForFunction(()=>!document.querySelector('.app').inert);
  localB=(await saved(pageB)).find(x=>x.id===localB.id);assert.equal(localB.collaboration.revision,p.revision);assert.equal(localB.files['index.html'],'<h1>Editor revision</h1>');
  for(const page of [pageA,pageB,pageC,pageD])assert.deepEqual(page.qaErrors,[]);
  console.log('Collaboration UI 320/390/430/1280: explicit review, secret exclusions, two account roles, invitation acceptance, local copy, revision conflict, polling metadata, revoke and account switch, reload, no silent overwrites PASS');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1});
