// Optional browser regression: npm install --no-save playwright; STUDIO_CHROMIUM_PATH can select installed Chromium.
const {chromium}=require('playwright'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
let pending;const server=http.createServer((req,res)=>{
 if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html'});return res.end(html);}
 if(req.url==='/api/title'){res.writeHead(200,{'Content-Type':'application/json'});return res.end('{}');}
 if(req.url==='/api/chat'){req.resume();req.on('end',()=>{pending=res;});return;}
 res.writeHead(404);res.end();
});
const event=(res,value)=>res.write('data: '+JSON.stringify(value)+'\n\n');
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port+'/';
 const b=await chromium.launch({headless:true,...(process.env.STUDIO_CHROMIUM_PATH?{executablePath:process.env.STUDIO_CHROMIUM_PATH,args:['--no-sandbox']}: {})});
 try{for(const width of [320,390,430]){
 const p=await b.newPage({viewport:{width,height:844},isMobile:true,hasTouch:true});p.setDefaultTimeout(5000);let errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.route('**/*',r=>r.request().url().startsWith(url)?r.continue():r.abort());pending=null;
 await p.goto(url,{waitUntil:'domcontentloaded'});await p.waitForTimeout(400);
 await p.locator('#user-input').fill('QA request');await p.locator('#action-btn').click();
 const stage=p.locator('#chat-box .stage-title');await stage.getByText('Sending request',{exact:false}).count().catch(()=>0);
 assert.match(await stage.textContent(),/Sending request/);
 for(let x=0;x<40&&!pending;x++)await p.waitForTimeout(50);assert(pending);
 pending.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});pending.flushHeaders();
 async function show(id,text){event(pending,{type:'status',stage:id,status:'IGNORE UNTRUSTED '+id});await p.locator('#chat-box [data-live-stage="'+id+'"]').waitFor();assert.equal(await p.locator('#chat-box [data-live-stage="'+id+'"]').textContent(),text);}
 await show('context','Preparing conversation context');await show('search_check','Checking if web search is needed');await show('searching','Searching the web');await show('sources_ready','Web sources received');await show('provider_wait','Waiting for AI response');
 event(pending,{type:'status',stage:'unknown',status:'<img src=x onerror=alert(1)>'});await p.waitForTimeout(100);assert.equal(await p.locator('#chat-box [data-live-stage]').textContent(),'Waiting for AI response');assert.equal(await p.locator('#chat-box img[src=x]').count(),0);
 event(pending,{type:'chunk',text:'<thought>INTERNAL_PRIVATE'});await p.waitForTimeout(150);assert(!((await p.locator('#chat-box').innerText()).includes('INTERNAL_PRIVATE')));assert.equal(await p.locator('#chat-box [data-live-stage]').textContent(),'Waiting for AI response');
 event(pending,{type:'chunk',text:'</thought>First answer. '});await p.locator('#chat-box .chat-live-progress').waitFor();await p.locator('#chat-box').getByText(/First answer/).waitFor();
 await show('continuing','Automatically continuing response');assert((await p.locator('#chat-box').innerText()).includes('First answer.'));
 event(pending,{type:'chunk',text:'Second answer.'});await p.locator('#chat-box').getByText(/Second answer/).waitFor();await show('finishing','Finishing response');
 assert(await p.locator('#chat-box').evaluate(el=>el.scrollWidth<=el.clientWidth+2));
 event(pending,{type:'done'});pending.end();await p.locator('#action-btn[aria-label="Send message"]').waitFor();
 assert.equal(await p.locator('#chat-box [data-live-stage]').count(),0);const final=await p.locator('#chat-box').innerText();assert(final.includes('First answer. Second answer.')&&!final.includes('INTERNAL_PRIVATE'));assert.equal(await p.locator('#chat-status').textContent(),'Ready');assert.equal(errors.length,0,errors.join('\n'));
 // Exhausted recovery is preserved, not sent as a new user message or used to generate an image.
 pending=null;await p.locator('#user-input').fill('QA second request');await p.locator('#action-btn').click();
 for(let x=0;x<40&&!pending;x++)await p.waitForTimeout(50);assert(pending);
 pending.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});
 event(pending,{type:'chunk',text:'[IMAGE_GEN] synthetic incomplete output'});
 event(pending,{type:'chunk',text:'\n\n_Response incomplete: automatic recovery could not finish this answer._'});
 event(pending,{type:'done',incomplete:true});pending.end();
 await p.locator('#action-btn[aria-label="Send message"]').waitFor();
 assert.match(await p.locator('#chat-box').innerText(),/Response incomplete/);
 assert.equal(await p.locator('#chat-box [data-live-stage]').count(),0);
 assert.equal(errors.length,0,errors.join('\n'));await p.close();
 }console.log('Real chat progress UI PASS: pending, search, provider, safe unknown state, hidden private text, preserved partial answer during fallback, finish and cleanup at 320/390/430px.');}
 finally{await b.close();server.close();}
})().catch(e=>{console.error(e);server.close();process.exitCode=1;});
