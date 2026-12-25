const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const A='a1700000-0000-4000-8000-000000000001',B='b1700000-0000-4000-8000-000000000002',C='c1700000-0000-4000-8000-000000000003',D='d1700000-0000-4000-8000-000000000004',P='a1700000-0000-4000-8000-000000000010',R='a1700000-0000-4000-8000-000000000011',Q='d1700000-0000-4000-8000-000000000012',U='d1700000-0000-4000-8000-000000000020';
const key='qc_studio_projects_v1',stamp='2026-12-25T00:00:00Z';
const share={id:P,owner:A,name:'Reviewed Shared',revision:R,updatedAt:stamp,files:{'index.html':'<h1>Shared original</h1>'},direct:new Map()};
const other={id:Q,owner:D,name:'Other private project',revision:randomUUID(),updatedAt:stamp,files:{'index.html':'OTHER_PRIVATE'},direct:new Map()};
const state={projects:new Map([[P,share],[Q,other]]),teams:new Map([[U,{id:U,owner:D,name:'Private D team',updatedAt:stamp,members:new Map(),linked:new Set([Q])}]]),requests:[],presence:new Map()};
const member=(t,actor)=>t?.owner===actor?{role:'owner',state:'active'}:t?.members.get(actor);
const direct=(p,actor)=>p?.owner===actor?{role:'owner',state:'active'}:p?.direct.get(actor);
const teamRow=(t,actor)=>({id:t.id,owner:t.owner,name:t.name,updatedAt:t.updatedAt,...member(t,actor)});
const teamProject=(p,t,actor)=>({id:p.id,team:t.id,owner:p.owner,name:p.name,revision:p.revision,updatedAt:p.updatedAt,role:member(t,actor).role});
const directRow=(p,actor)=>({id:p.id,owner:p.owner,name:p.name,revision:p.revision,updatedAt:p.updatedAt,...direct(p,actor)});
const fail=(error,status=400)=>({status,data:{error}}),ok=data=>({status:200,data});
function rpc(actor,b){
 state.requests.push({actor,b});
 if(b.action==='collab_list')return ok({accountId:actor,projects:[...state.projects.values()].filter(p=>direct(p,actor)).map(p=>directRow(p,actor))});
 if(b.action==='live_watch'){
  const p=state.projects.get(b.projectId),t=b.scope==='team'?state.teams.get(b.teamId):null,access=b.scope==='team'?member(t,actor):direct(p,actor);
  if(!p||!access||access.state!=='active'||b.scope==='team'&&!t.linked.has(p.id))return fail('Team or shared access unavailable',404);
  const k=b.scope+':'+(b.teamId||'')+':'+p.id,list=state.presence.get(k)||new Set();list.add(actor);state.presence.set(k,list);
  const active=[...list].filter(id=>(b.scope==='team'?member(t,id):direct(p,id))?.state==='active').length;
  return ok({accountId:actor,projectId:p.id,teamId:b.teamId,scope:b.scope,revision:p.revision,role:access.role,activeCount:active});
 }
 if(b.action==='team_list')return ok({accountId:actor,teams:[...state.teams.values()].filter(t=>member(t,actor)).map(t=>teamRow(t,actor))});
 if(b.action==='team_create'){const t={id:b.teamId,owner:actor,name:b.name,updatedAt:stamp,members:new Map(),linked:new Set()};state.teams.set(t.id,t);return ok({team:teamRow(t,actor)});}
 const t=state.teams.get(b.teamId),access=member(t,actor);
 if(!t||!access)return fail('Team unavailable',404);
 if(b.action==='team_accept'){if(access.state!=='pending')return fail('Invitation unavailable',404);access.state='active';return ok({ok:true});}
 if(b.action==='team_decline'||b.action==='team_leave'){t.members.delete(actor);return ok({ok:true});}
 if(access.state!=='active')return fail('Pending access',404);
 if(b.action==='team_projects')return ok({projects:[...t.linked].map(id=>teamProject(state.projects.get(id),t,actor))});
 if(b.action==='team_read'||b.action==='team_publish'){
  const p=state.projects.get(b.projectId);if(!p||!t.linked.has(p.id))return fail('Project unavailable',404);
  if(b.action==='team_publish'&&access.role==='viewer')return fail('Viewer cannot publish',403);
  if(p.revision!==b.revision)return fail('Shared revision changed. Keep your local draft and open the latest version as a separate copy.',409);
  if(b.action==='team_read')return ok({project:teamProject(p,t,actor),files:p.files});
  p.files=JSON.parse(JSON.stringify(b.files));p.revision=randomUUID();p.updatedAt=new Date().toISOString();return ok({project:teamProject(p,t,actor)});
 }
 if(access.role!=='owner')return fail('Owner required',403);
 if(b.action==='team_members')return ok({members:[...t.members].map(([id,m])=>({id,...m}))});
 if(b.action==='team_invite'){t.members.set(b.memberId,{role:b.role,state:'pending'});return ok({ok:true});}
 if(b.action==='team_link'){const p=state.projects.get(b.projectId);if(!p||p.owner!==actor)return fail('Share unavailable',404);if(p.revision!==b.revision)return fail('Shared revision changed',409);t.linked.add(p.id);return ok({ok:true});}
 if(b.action==='team_unlink'){t.linked.delete(b.projectId);return ok({ok:true});}
 if(b.action==='team_revoke'){t.members.delete(b.memberId);return ok({ok:true});}
 if(b.action==='team_revoke_all'){t.members.clear();return ok({ok:true});}
 if(b.action==='team_rename'){t.name=b.name;return ok({ok:true});}
 return fail('Unknown action');
}
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.STUDIO_CHROMIUM_PATH,args:['--no-sandbox']});
 try{
  async function pageFor(account,width,fixture){
   const page=await browser.newPage({viewport:{width,height:740},isMobile:width<900,hasTouch:width<900});page.setDefaultTimeout(12000);
   await page.addInitScript(({account,fixture,key})=>{
    if(top!==window)return;if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify([fixture]));
    const user=id=>({id,is_anonymous:false,email:id.slice(0,8)+'@example.invalid'}),s=window.qaTeam={account,callbacks:[]};
    s.change=id=>{s.account=id;for(const f of s.callbacks)f(id?'SIGNED_IN':'SIGNED_OUT',id?{user:user(id)}:null)};
    const real=setInterval.bind(window);
    window.setInterval=(fn,delay,...args)=>{if(delay===10000){s.tick=fn;return real(()=>{},3600000);}return real(fn,delay,...args);};
    window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:s.account?{user:user(s.account),access_token:'synthetic-'+s.account}:null}}),getUser:async()=>({data:{user:s.account?user(s.account):null}}),onAuthStateChange:fn=>{s.callbacks.push(fn);return {data:{subscription:{unsubscribe(){}}}};}}})};
   },{account,fixture,key});
   await page.route('**/*',async route=>{
    const u=new URL(route.request().url());
    if(u.origin==='https://qa.invalid'&&u.pathname==='/studio.html')return route.fulfill({path:path.join(__dirname,'../studio.html'),contentType:'text/html'});
    if(u.origin==='https://qa.invalid'&&u.pathname.startsWith('/vendor/'))return route.fulfill({path:path.join(__dirname,'..',u.pathname)});
    if(u.origin==='https://qa.invalid'&&u.pathname==='/api/github'){
     const actor=(route.request().headers().authorization||'').replace('Bearer synthetic-','');assert([A,B,C,D].includes(actor));
     const b=route.request().postDataJSON(),r=rpc(actor,b);return route.fulfill({status:r.status,contentType:'application/json',body:JSON.stringify(r.data)});
    }
    return route.abort();
   });
   page.on('dialog',d=>d.accept());const errors=[];page.on('pageerror',e=>errors.push(e.message));page.qaErrors=errors;
   await page.goto('https://qa.invalid/studio.html');await page.waitForFunction(()=>!document.querySelector('.app').inert);
   return page;
  }
  const a=await pageFor(A,320,{id:'a-original',name:'Original A',files:{'index.html':'A LOCAL PRIVATE'},updated:1,collaboration:{account:A,id:P,revision:R}});
  const b=await pageFor(B,1280,{id:'b-original',name:'Original B',files:{'index.html':'B LOCAL PRIVATE'},updated:1});
  const c=await pageFor(C,390,{id:'c-original',name:'Original C',files:{'index.html':'C LOCAL PRIVATE'},updated:1});
  const d=await pageFor(D,430,{id:'d-original',name:'Original D',files:{'index.html':'D LOCAL PRIVATE'},updated:1,collaboration:{account:D,id:Q,revision:other.revision}});
  const saved=p=>p.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
  async function sideClick(p,id){if(!await p.locator(id).isVisible())await p.locator('[data-tab="files"]').click();await p.locator(id).click();}
  async function status(p,re){await p.waitForFunction(src=>new RegExp(src).test(document.querySelector('#teamStatus').textContent),re.source);}
  async function open(p){await sideClick(p,'#teamOpen');await status(p,/Team workspaces ready/);}
  async function choose(p,id){await p.locator('#projectSelect').selectOption(id);await p.waitForFunction(v=>document.querySelector('#projectSelect').value===v,id);}
  async function edit(p,value){if(!await p.locator('#code').isVisible()){if(await p.locator('[data-tab="code"]').isVisible())await p.locator('[data-tab="code"]').click();else await p.locator('#codeTab').click();}await p.locator('#code').fill(value);}
  async function liveStatus(p,re){await p.waitForFunction(src=>!document.querySelector('#liveCollabBar').hidden&&new RegExp(src).test(document.querySelector('#liveCollabStatus').textContent),re.source);}
  async function tick(p){await p.evaluate(()=>window.qaTeam.tick());}
  await open(a);const box=await a.locator('#teamDialog').boundingBox();assert(box.x>=0&&box.x+box.width<=320&&box.height<=740);
  await a.locator('#teamName').fill('A Team');await a.locator('#teamCreate').click();await status(a,/Team workspace created/);
  const t=[...state.teams.values()].find(t=>t.owner===A);assert(t);assert.equal(t.linked.size,0);
  const create=state.requests.find(r=>r.b.action==='team_create');assert(!('files' in create.b));
  await a.locator('#teamLinkSelect').selectOption(P);await a.locator('#teamLinkProject').click();await status(a,/Shared project linked/);assert(t.linked.has(P));
  const linkReq=state.requests.find(r=>r.b.action==='team_link');assert(!('files' in linkReq.b));assert.equal(linkReq.b.revision,R);
  await a.locator('#teamMemberId').fill(B);await a.locator('#teamRole').selectOption('editor');await a.locator('#teamInvite').click();await status(a,/Team invitation sent/);
  await a.locator('#teamMemberId').fill(C);await a.locator('#teamRole').selectOption('viewer');await a.locator('#teamInvite').click();await status(a,/Team invitation sent/);
  await open(d);assert(!await d.locator('#teamList').textContent().then(s=>s.includes('A Team')));await d.locator('#teamClose').click();
  // Direct-share live monitoring is a separate scope and expires locally.
  await sideClick(d,'#liveCollabOpen');await liveStatus(d,/Live revision status \(direct\)/);
  const directWatch=state.requests.at(-1);assert.equal(directWatch.b.scope,'direct');assert.equal(directWatch.b.teamId,null);assert.equal(directWatch.b.projectId,Q);
  const beforeExpiry=state.requests.length;await d.evaluate(()=>{window.qaNow=Date.now;Date.now=()=>window.qaNow()+360000;window.qaTeam.tick();Date.now=window.qaNow;});
  await liveStatus(d,/Live monitoring paused/);assert.equal(state.requests.length,beforeExpiry);
  await d.locator('#liveCollabStop').click();await sideClick(d,'#liveCollabOpen');await liveStatus(d,/Live revision status \(direct\)/);
  const beforeLogout=state.requests.length;await d.evaluate(()=>{qaTeam.change(null);qaTeam.tick();});assert(await d.locator('#liveCollabBar').isHidden());assert.equal(state.requests.length,beforeLogout);assert.equal((await saved(d))[0].files['index.html'],'D LOCAL PRIVATE');

  await open(b);assert.match(await b.locator('#teamList').textContent(),/Invitation · editor/);assert.equal(await b.getByRole('button',{name:'Open team revision as local copy'}).count(),0);
  await b.getByRole('button',{name:'Accept team invitation'}).click();await status(b,/Team invitation accepted/);
  await b.getByRole('button',{name:'Open team revision as local copy'}).click();await status(b,/Local team copy saved/);
  const bc=(await saved(b)).find(p=>p.teamCollaboration);assert.equal(bc.teamCollaboration.team,t.id);assert.equal(bc.files['index.html'],share.files['index.html']);
  await b.locator('#teamClose').click();await choose(b,bc.id);
  await a.getByRole('button',{name:'Open team revision as local copy'}).click();await status(a,/Local team copy saved/);
  const ac=(await saved(a)).find(p=>p.teamCollaboration);await a.locator('#teamClose').click();await choose(a,ac.id);
  // Both monitor the same project while actively editing locally.
  await sideClick(a,'#liveCollabOpen');await liveStatus(a,/1 active in last 25s/);
  await sideClick(b,'#liveCollabOpen');await liveStatus(b,/2 active in last 25s/);await tick(a);await liveStatus(a,/2 active in last 25s/);
  await edit(a,'<h1>Owner unsaved draft</h1>');
  await edit(b,'<h1>Editor shared update</h1>');
  const beforePublish=state.requests.length;await tick(a);await liveStatus(a,/Linked revision is current/);
  assert.equal(await a.locator('#code').inputValue(),'<h1>Owner unsaved draft</h1>');
  assert(state.requests.slice(beforePublish).every(r=>r.b.action==='live_watch'));
  assert(!JSON.stringify(state.requests).includes('A LOCAL PRIVATE')&&!JSON.stringify(state.requests).includes('B LOCAL PRIVATE'));
  await open(b);await b.locator('#teamPrepare').click();await b.locator('#teamReview').waitFor({state:'visible'});
  assert.equal(state.requests.filter(r=>r.b.action==='team_publish').length,0);await b.locator('#teamPublish').click();await status(b,/Team revision published/);assert.notEqual(share.revision,R);
  assert.equal(share.files['index.html'],'<h1>Editor shared update</h1>');await b.locator('#teamClose').click();
  await tick(a);await liveStatus(a,/New revision available/);assert.equal(await a.locator('#code').inputValue(),'<h1>Owner unsaved draft</h1>');
  assert(!(await saved(a)).find(p=>p.id===ac.id).files['index.html'].includes('Editor shared update'));
  await a.locator('#liveCollabReview').click();await status(a,/Team workspaces ready/);
  await a.getByRole('button',{name:'Compare with local files'}).click();
  await a.locator('#sharedCompare').waitFor({state:'visible'});
  assert.equal(await a.textContent('#compareLocal'),'<h1>Owner unsaved draft</h1>');
  assert.equal(await a.textContent('#compareRemote'),'<h1>Editor shared update</h1>');
  await a.click('#compareClose');
  assert(await a.locator('#teamPrepare').isDisabled());assert.match(await a.locator('#teamLocalState').textContent(),/New shared revision/);
  await a.getByRole('button',{name:'Open team revision as local copy'}).click();await status(a,/Local team copy saved/);
  const savedA=await saved(a);assert.equal(savedA.find(p=>p.id===ac.id).files['index.html'],'<h1>Owner unsaved draft</h1>');assert(savedA.some(p=>p.id!==ac.id&&p.files['index.html']==='<h1>Editor shared update</h1>'));
  assert.equal(savedA.find(p=>p.id==='a-original').files['index.html'],'A LOCAL PRIVATE');
  await open(c);await c.getByRole('button',{name:'Accept team invitation'}).click();await status(c,/Team invitation accepted/);
  await c.getByRole('button',{name:'Open team revision as local copy'}).click();await status(c,/Local team copy saved/);
  const cc=(await saved(c)).find(p=>p.teamCollaboration);await c.locator('#teamClose').click();await choose(c,cc.id);await open(c);
  assert(await c.locator('#teamPrepare').isDisabled());assert.match(await c.locator('#teamLocalState').textContent(),/Viewer access/);assert(!(await c.locator('#teamOwnerPanel').isVisible()));await c.locator('#teamClose').click();
  // Team copy cannot be accidentally re-shared through the direct share UI.
  await sideClick(c,'#collabOpen');await c.waitForFunction(()=>document.querySelector('#collabStatus').textContent.includes('Private account sharing ready'));assert(await c.locator('#collabPrepare').isDisabled());assert.match(await c.locator('#collabLocalState').textContent(),/team-linked local copy/);await c.locator('#collabClose').click();
  await a.locator('#teamOwnerPanel').getByRole('button',{name:'Revoke '+B.slice(0,8)}).click();await status(a,/Team access revoked/);
  await tick(b);await liveStatus(b,/Live access ended or was revoked/);assert.equal((await saved(b)).find(p=>p.id===bc.id).files['index.html'],'<h1>Editor shared update</h1>');
  await sideClick(c,'#liveCollabOpen');await liveStatus(c,/Live revision status/);await a.getByRole('button',{name:'Unlink Reviewed Shared'}).click();await status(a,/Project unlinked/);await tick(c);await liveStatus(c,/Live access ended or was revoked/);
  assert.equal(share.files['index.html'],'<h1>Editor shared update</h1>');assert.equal(state.projects.get(Q).files['index.html'],'OTHER_PRIVATE');
  await a.evaluate(D=>qaTeam.change(D),D);await status(a,/Account or workspace changed/);assert(!await a.locator('#teamList').textContent().then(v=>v.includes('A Team')));await a.locator('#teamClose').click();
  await b.reload();await b.waitForFunction(()=>!document.querySelector('.app').inert);assert.equal((await saved(b)).find(p=>p.id===bc.id).files['index.html'],'<h1>Editor shared update</h1>');
  for(const p of [a,b,c,d])assert.deepEqual(p.qaErrors,[]);
  console.log('Team/live UI 320/390/430/1280: team invitation, explicit link, owner/editor/viewer isolation, active presence, new revision notification without draft overwrite, local recovery copy, revoke/unlink, account switch, reload PASS');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1});
