const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8'),base='https://qa.invalid/';
(async()=>{const browser=await chromium.launch({headless:true,...(process.env.STUDIO_CHROMIUM_PATH?{executablePath:process.env.STUDIO_CHROMIUM_PATH,args:['--no-sandbox']}: {})});
try{for(const width of [320,390,430]){
 const p=await browser.newPage({viewport:{width,height:844},isMobile:true,hasTouch:true});let errors=[],reply='السلام علیکم، سب خیریت؟',cloudCalls=0; p.on('pageerror',e=>errors.push(e.message));
 await p.addInitScript(()=>{
  window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{access_token:'synthetic',user:{id:'qa',email:'qa@example.invalid'}}}}),onAuthStateChange:()=>{}}})};
  const synth=new EventTarget();let voices=[];window.voiceEvents=[];window.voiceMockSet=list=>{voices=list;synth.dispatchEvent(new Event('voiceschanged'));};
  synth.getVoices=()=>voices;synth.cancel=()=>{};synth.resume=()=>{};synth.speak=u=>{window.voiceEvents.push({text:u.text,lang:u.lang,voice:u.voice?.name||null});window.lastMockUtterance=u;};
  Object.defineProperty(window,'speechSynthesis',{value:synth,configurable:true});window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
 });
 await p.route('**/*',async r=>{const u=r.request().url();if(u===base)return r.fulfill({contentType:'text/html',body:html});
 if(u===base+'api/chat')return r.fulfill({contentType:'text/event-stream',body:'data: '+JSON.stringify({type:'chunk',text:reply})+'\n\ndata: {"type":"done"}\n\n'});
 if(u===base+'api/title')return r.fulfill({contentType:'application/json',body:'{}'});if(u===base+'api/tts')cloudCalls++;return r.abort()});
 await p.goto(base,{waitUntil:'domcontentloaded'});await p.waitForFunction(()=>!!quantumAuthSession);
 await p.locator('#user-input').fill('Speech test');await p.locator('#action-btn').click();await p.locator('#chat-box').getByText(reply,{exact:true}).waitFor();
 const read=p.locator('#chat-box').getByRole('button',{name:'Read aloud'}).last();
 // Auto Urdu, cold list: no unrelated English utterance before voices arrive.
 await read.click();await p.locator('#qc-speech-float').getByText(/Preparing Urdu voice/).waitFor();assert.equal(await p.evaluate(()=>voiceEvents.length),0);
 await p.evaluate(()=>voiceMockSet([{lang:'en-US',name:'English Male',gender:'male'},{lang:'ur',name:'Urdu Male',gender:'male'}]));
 await p.waitForFunction(()=>voiceEvents.length===1);assert.deepEqual(await p.evaluate(()=>voiceEvents[0]),{text:reply,lang:'ur',voice:'Urdu Male'});
 assert.match(await p.locator('#qc-speech-label').textContent(),/Auto: Urdu \(guess\)/);const box=await p.locator('#qc-speech-float').boundingBox();assert(box&&box.x>=0&&box.x+box.width<=width+1);
 await p.locator('#qc-speech-close').click();
 // Explicit Hindi must override script and accept valid bare tag.
 await p.evaluate(()=>{setTtsLanguage('hi');voiceMockSet([{lang:'ar-SA',name:'Arabic Male'},{lang:'hi',name:'Hindi Male',gender:'male'}]);});
 await read.click();await p.waitForFunction(()=>voiceEvents.length===2);assert.equal(await p.evaluate(()=>voiceEvents[1].lang),'hi');assert.equal(await p.evaluate(()=>voiceEvents[1].voice),'Hindi Male');
 await p.locator('#qc-speech-close').click();
 // Exact configured regional voice beats bare language and unrelated voice.
 await p.evaluate(()=>{setTtsLanguage('ur');voiceMockSet([{lang:'ur',name:'Bare Urdu',gender:'male'},{lang:'ur-PK',name:'Regional Urdu',gender:'male'},{lang:'en-US',name:'English Male',gender:'male'}]);});
 await read.click();await p.waitForFunction(()=>voiceEvents.length===3);assert.equal(await p.evaluate(()=>voiceEvents[2].voice),'Regional Urdu');await p.locator('#qc-speech-close').click();
 // Stop while list is cold; later event must never start cancelled speech.
 await p.evaluate(()=>{setTtsLanguage('hi');voiceMockSet([])});await read.click();await p.locator('#qc-speech-float').getByText(/Preparing Hindi voice/).waitFor();await p.locator('#qc-speech-close').click();await p.evaluate(()=>voiceMockSet([{lang:'hi-IN',name:'Hindi Regional'}]));await p.waitForTimeout(1000);assert.equal(await p.evaluate(()=>voiceEvents.length),3);
 // Missing requested voice uses locale but never assigns unrelated installed English voice.
 await p.evaluate(()=>{setTtsLanguage('ur');voiceMockSet([{lang:'en-US',name:'English Male'}])});await read.click();await p.waitForFunction(()=>voiceEvents.length===4,{timeout:3000});assert.deepEqual(await p.evaluate(()=>voiceEvents[3]),{text:reply,lang:'ur-PK',voice:null});await p.locator('#qc-speech-close').click();
 // Token-based Roman Urdu matching; explicit language can still override.
 assert.deepEqual(await p.evaluate(()=>['Mujhe batao.','السلام علیکم، سب خیریت؟','السلام عليكم كيف الحال','The English chair has a marked frame.','हिंदी में बताइए','日本語です','한국어 문장','中文测试'].map(detectLanguage)),['ur','ur','ar','en','hi','ja','ko','zh']);
 await p.evaluate(()=>{setTtsLanguage('en');voiceMockSet([{lang:'en',name:'English bare'},{lang:'en-GB',name:'English UK'}])});await read.click();await p.waitForFunction(()=>voiceEvents.length===5);assert.equal(await p.evaluate(()=>voiceEvents[4].voice),'English bare');await p.locator('#qc-speech-close').click();
 // Pausing during cold startup does not skip text, and resuming starts exactly once.
 await p.evaluate(()=>{setTtsLanguage('hi');voiceMockSet([])});await read.click();await p.locator('#qc-speech-float').getByText(/Preparing Hindi voice/).waitFor();
 await p.locator('#qc-speech-toggle').click();await p.evaluate(()=>voiceMockSet([{lang:'hi-IN',name:'Hindi Regional'}]));await p.waitForTimeout(100);
 assert.equal(await p.evaluate(()=>voiceEvents.length),5);await p.locator('#qc-speech-toggle').click();await p.waitForFunction(()=>voiceEvents.length===6);assert.equal(await p.evaluate(()=>voiceEvents[5].text),reply);await p.locator('#qc-speech-close').click();
 assert.equal(cloudCalls,0);assert.deepEqual(errors,[]);await p.close();
 }console.log('Device voice PASS: 320/390/430px mocked speech and UI, Urdu/Hindi/English bare/region matching, cold-list wait, stop cancels delayed playback, missing voice locale, auto ambiguity, no provider/audio call.');
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});
