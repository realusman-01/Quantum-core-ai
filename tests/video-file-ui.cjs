// Optional browser regression using installed Playwright and Chromium.
const {chromium}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8'),base='https://qa.invalid/',pathname='quantum-video-temp/00000000-0000-4000-8000-000000000000.mp4';
const bytes=Buffer.from('00000010667479706d70343200000000','hex');
(async()=>{const b=await chromium.launch({headless:true,...(process.env.STUDIO_CHROMIUM_PATH?{executablePath:process.env.STUDIO_CHROMIUM_PATH,args:['--no-sandbox']}: {})});
try{for(const width of [320,390,430]){
 const p=await b.newPage({viewport:{width,height:844},isMobile:true,hasTouch:true});let uploads=0,chats=0,prepare=0,errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.addInitScript(()=>{window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{access_token:'mock-user',user:{id:'u',email:'test@example.invalid'}}}}),onAuthStateChange:()=>{}}})};});
 await p.route('**/*',async r=>{const u=r.request().url();
 if(u===base)return r.fulfill({contentType:'text/html',body:html});
 if(u===base+'api/video-upload'){prepare++;assert.equal(r.request().headers().authorization,'Bearer mock-user');assert.deepEqual(r.request().postDataJSON(),{mime:'video/mp4',size:bytes.length});return r.fulfill({contentType:'application/json',body:JSON.stringify({pathname,mime:'video/mp4',size:bytes.length,reference:'mock-ref',uploadUrl:'https://vercel.com/api/blob/?pathname='+encodeURIComponent(pathname)+'&vercel-blob-signature=mock'})});}
 if(u.startsWith('https://vercel.com/api/blob/')){
   const headers={'access-control-allow-origin':'*','access-control-allow-methods':'PUT,OPTIONS','access-control-allow-headers':'content-type,x-vercel-blob-access'};
   if(r.request().method()==='OPTIONS')return r.fulfill({status:204,headers});
   uploads++;assert.equal(r.request().method(),'PUT');assert.equal(r.request().headers()['x-vercel-blob-access'],'private');assert.deepEqual(r.request().postDataBuffer(),bytes);return r.fulfill({status:200,headers,body:'{}'});
 }
 if(u===base+'api/chat'){chats++;const data=r.request().postDataJSON();assert.deepEqual(data.videoAttachment,{pathname,mime:'video/mp4',size:bytes.length,reference:'mock-ref'});assert(!JSON.stringify(data).includes('vercel-blob-signature'));return r.fulfill({contentType:'text/event-stream',body:'data: {"type":"status","stage":"video_file_verified","status":"Video input verified"}\n\ndata: {"type":"chunk","text":"Verified video preview summary."}\n\ndata: {"type":"done"}\n\n'});}
 if(u===base+'api/title')return r.fulfill({contentType:'application/json',body:'{}'});
 return r.abort();});
 await p.goto(base,{waitUntil:'domcontentloaded'});await p.waitForFunction(()=>!!quantumAuthSession);
 await p.locator('#video-input').setInputFiles({name:'test.mp4',mimeType:'video/mp4',buffer:bytes});
 await p.locator('#video-preview-chip').waitFor();assert.match(await p.locator('#video-name').textContent(),/test.mp4/);
 const chip=await p.locator('#video-preview-chip').boundingBox();assert(chip&&chip.x>=0&&chip.x+chip.width<=width+1);
 await p.locator('#user-input').fill('Analyze the video');await p.locator('#action-btn').click();
 await p.locator('#chat-box').getByText('Verified video preview summary.').waitFor({timeout:12000});assert.equal(prepare,1);assert.equal(uploads,1);assert.equal(chats,1);assert.deepEqual(errors,[]);
 await p.close();
 }console.log('Video UI PASS signed in upload/send and mobile chip 320/390/430, exact SDK PUT host, no signed URL in chat payload.');
}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1});
