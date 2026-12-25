const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.STUDIO_CHROMIUM_PATH,args:['--no-sandbox']});
 const store='qc_studio_projects_v1';
 try{
  for(const width of [320,1280]){
   const p=await browser.newPage({viewport:{width,height:700}});p.setDefaultTimeout(8000);
   const requests=[],errors=[];p.on('pageerror',e=>errors.push(e.message));
   await p.route('**/*',r=>{
    const u=new URL(r.request().url());
    if(u.origin==='https://qa.invalid'&&(u.pathname==='/studio.html'||u.pathname.startsWith('/vendor/')))return r.fulfill({path:path.join(__dirname,'..',u.pathname)});
    if(u.pathname.startsWith('/api/')||u.hostname==='blocked.invalid')requests.push(u.href);return r.abort();
   });
   const load=async()=>{await p.goto('https://qa.invalid/studio.html');await p.waitForFunction(()=>!document.querySelector('.app').inert);};
   await load();
   const action=id=>p.locator('#'+id).evaluate(el=>el.click());
   await action('templatesOpen');await p.getByRole('button',{name:/Full-stack counter/}).click();
   await p.fill('#dialogInput','Local counter');await p.click('#dialogSubmit');
   await p.locator('#projectName').getByText('Local counter').waitFor({state:'attached'});
   const stored=()=>p.evaluate(k=>JSON.parse(localStorage.getItem(k))[0].files,store);
   const files=await stored();assert.deepEqual(Object.keys(files).sort(),['dev.cjs','index.html','server.js']);
   await action('terminalOpen');await p.click('#localApiOpen');await p.click('#localApiStart');
   const ready=()=>p.locator('#localApiStatus').getByText(/Local API ready/).waitFor();
   try{await ready();}catch(e){console.error(await p.textContent('#localApiStatus'),errors);throw e;}
   assert.equal(await p.getAttribute('#localApiFrame iframe','sandbox'),'allow-scripts');
   const app=p.frameLocator('#localApiFrame iframe');
   for(const count of ['1','2','0']){
    await app.locator(count==='0'?'#clear':'#add').click();
    await app.locator('#total').getByText(count,{exact:true}).waitFor();
   }
   const result=await app.locator('body').evaluate(async()=>{
    const value=await (await fetch('/api/counter')).json();
    const bad=await Promise.all(['https://blocked.invalid/api/counter','//blocked.invalid','/outside','/api/../path'].map(path=>fetch(path).then(()=>false,()=>true)));
    const tooBig=await fetch('/api/counter',{method:'POST',body:'1'.repeat(4001)}).then(()=>false,()=>true);
    return {value,bad,tooBig};
   });
   assert.deepEqual(result,{value:{count:0},bad:[true,true,true,true],tooBig:true});
   await app.locator('#add').click();await app.locator('#total').getByText('1').waitFor();
   await p.click('#localApiStop');assert.equal(await p.locator('#localApiFrame iframe').count(),0);
   await p.click('#localApiStart');await ready();
   await app.locator('#add').click();await app.locator('#total').getByText('1').waitFor();
   await p.click('#localApiClose');await p.locator('#localApiFrame iframe').waitFor({state:'detached'});
   assert.deepEqual(await stored(),files);
   const replace=async code=>{
    await p.evaluate(({store,code})=>{const projects=JSON.parse(localStorage.getItem(store));projects[0].files['server.js']=code;localStorage.setItem(store,JSON.stringify(projects));},{store,code});
    await p.reload();await p.waitForFunction(()=>!document.querySelector('.app').inert);
    await action('terminalOpen');await p.click('#localApiOpen');await p.click('#localApiStart');
   };
   await replace('const password="should-be-blocked";');assert.match(await p.textContent('#localApiStatus'),/non-sensitive/);
   await replace('function handle(){return new Promise(()=>{})}');await ready();await app.locator('#add').click();
   await p.locator('#localApiStatus').getByText(/handler stopped/).waitFor();
   assert.deepEqual(requests,[]);assert.deepEqual(errors,[]);
   await p.close();console.log(width,'full-stack isolated worker, real client requests, state, bounds, stop, restart, no cloud calls PASS');
  }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
