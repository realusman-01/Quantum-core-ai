const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path'),{randomUUID,createHash}=require('node:crypto');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.STUDIO_CHROMIUM_PATH,args:['--no-sandbox']});
 const account=randomUUID(),id=randomUUID(),revision=randomUUID(),store='qc_studio_projects_v1',base='a🙂b',peers=[],packets=[],errors=[],requests=[];
 let held=true;
 async function dispatch({topic,payload},source){
  for(const p of peers)if(source!==p)await p.evaluate(({topic,payload})=>{if(topic===window.topic)window.receive?.({payload});},{topic,payload});
 }
 try{
 for(const width of [320,1280]){
  const owner=width===320,actor=owner?account:randomUUID();
  const p=await browser.newPage({viewport:{width,height:740}});peers.push(p);p.setDefaultTimeout(9000);
  p.on('pageerror',e=>errors.push(String(e)));p.on('dialog',d=>d.accept());
  await p.exposeFunction('relay',async packet=>{packets.push([packet,p]);if(!held)await dispatch(packet,p);return 'ok';});
  await p.addInitScript(({actor,id,revision,base,store})=>{
   if(self!==top)return;
   window.authChanges=[];
   const session={access_token:'fixture',user:{id:actor,is_anonymous:false}};
   window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session}}),onAuthStateChange:f=>authChanges.push(f)},
    channel:topic=>({on(type,action,f){window.topic=topic;window.receive=f;return this;},subscribe(f){f('SUBSCRIBED');},send:({payload})=>relay({topic,payload})}),
    removeChannel:async()=>{window.receive=null;}})};
   localStorage.setItem(store,JSON.stringify([{id:'one',name:'One',files:{'index.html':base,'.env':'NEVER_SHARE'},collaboration:{account:actor,id,revision}}]));
  },{actor,id,revision,base,store});
  await p.route('**/*',async r=>{
   const u=new URL(r.request().url());if(u.origin!=='https://qa.invalid')return r.abort();
   if(u.pathname==='/studio.html'||u.pathname.startsWith('/vendor/'))return r.fulfill({path:path.join(__dirname,'..',u.pathname)});
   if(u.pathname!=='/api/github')return r.abort();
   const b=r.request().postDataJSON();requests.push(b);
   const meta={scope:'direct',accountId:actor,projectId:id,role:owner?'owner':'editor',teamId:null,revision,activeCount:2};
   const row={id,revision,role:meta.role,name:'One',owner:account,state:'active',updatedAt:new Date().toISOString()};
   if(b.action==='live_watch')return r.fulfill({json:meta});
   if(b.action==='collab_list')return r.fulfill({json:{projects:[row],accountId:actor}});
   if(b.action==='collab_read')return r.fulfill({json:{project:row,files:{'index.html':'<em>remote</em>'}}});
   if(b.action!=='team_draft_ticket')return r.abort();
   return r.fulfill({json:{...meta,topic:createHash('sha256').update(b.room).digest('hex'),key:'ae'.repeat(32),epoch:1,ttl:20000}});
  });
  await p.goto('https://qa.invalid/studio.html');await p.waitForFunction(()=>!document.querySelector('.app').inert);
  await p.locator('#liveCollabOpen').evaluate(b=>b.click());await p.locator('#draftOpen').click();
  if(!owner)await p.fill('#draftCode',await peers[0].inputValue('#draftCode'));
  await p.click('#draftJoin');await p.waitForFunction(()=>!document.querySelector('#draftText').readOnly);
  const box=await p.locator('#draftDialog').boundingBox();assert(box.x>=0&&box.x+box.width<=width);
 }
 const [a,b]=peers;
 await Promise.all([a.fill('#draftText','hello '+base),b.fill('#draftText',base+' world')]);
 for(let i=0;i<60&&packets.length<4;i++)await a.waitForTimeout(50);
 assert.equal(packets.length,4);
 for(const [x,p] of packets.slice().reverse())await dispatch(x,p);
 held=false;
 const expect=async value=>Promise.all(peers.map(p=>p.waitForFunction(v=>document.getElementById('draftText').value===v,value)));
 await expect('hello '+base+' world');
 await a.fill('#draftText','hello ab world');await expect('hello ab world');
 await dispatch({topic:packets[0][0].topic,payload:{epoch:1,data:'forged'}},a);
 const local=p=>p.evaluate(k=>JSON.parse(localStorage.getItem(k))[0].files,store);
 assert.equal((await local(a))['index.html'],base);
 await a.click('#draftStop');await a.click('#draftApply');await a.locator('#draftDialog').waitFor({state:'hidden'});
 assert.deepEqual(await local(a),{'index.html':'hello ab world','.env':'NEVER_SHARE'});
 await b.evaluate(()=>window.authChanges.forEach(f=>f('SIGNED_OUT',null)));
 await b.locator('#draftDialog').waitFor({state:'hidden'});assert.equal((await local(b))['index.html'],base);
 assert.doesNotMatch(JSON.stringify([packets.map(([p])=>p),requests]),/hello |world|NEVER_SHARE|index\.html/);
 await a.locator('#collabOpen').evaluate(x=>x.click());await a.getByRole('button',{name:'Compare with local files'}).click();
 await a.locator('#sharedCompare').waitFor({state:'visible'});
 assert.equal(await a.textContent('#compareLocal'),'hello ab world');assert.equal(await a.textContent('#compareRemote'),'<em>remote</em>');
 assert.equal(await a.locator('#compareRemote em').count(),0);assert.equal(await a.locator('#comparePath option').count(),1);
 await a.click('#compareClose');
 assert.deepEqual(errors,[]);
 console.log('Two browser contexts, simulated Realtime relay, concurrent edits, Unicode, reordering, encrypted payloads, sign-out, explicit apply and compare PASS');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
