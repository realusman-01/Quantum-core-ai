const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.STUDIO_CHROMIUM_PATH});try{
 for(const width of [320,430,1280]){
  const p=await b.newPage({viewport:{width,height:800},isMobile:width<500,hasTouch:width<500});
  let modelCalls=0;
  await p.route('**/*',r=>{const u=r.request().url();if(u==='https://qa.invalid/')return r.fulfill({path:path.join(__dirname,'../index.html'),contentType:'text/html'});if(u.includes('marked@18.4.4'))return r.fulfill({contentType:'application/javascript',body:fs.readFileSync(path.join(path.dirname(require.resolve('marked/package.json')),'lib/marked.umd.js'),'utf8')});if(u.includes('/api/'))modelCalls++;return r.abort();});
  await p.goto('https://qa.invalid/',{waitUntil:'domcontentloaded'});
  const cards=p.locator('.qc-quick-grid button');await cards.first().waitFor({state:'visible'});assert.equal(await cards.count(),6);
  const titles=await cards.allTextContents();assert.deepEqual(titles,['Build a web app','Debug a project','Learn about AI','Visualize a system','Analyze & summarize','Create a visual']);
  await p.evaluate(()=>{window.chosen=[];window.sendQuick=text=>window.chosen.push(text);});
  for(let i=0;i<6;i++)await cards.nth(i).click();
  const prompts=await p.evaluate(()=>window.chosen);
  assert.equal(new Set(prompts).size,6);assert(prompts.every(t=>t.length>=125));
  for(const [i,pattern] of [/local storage/,/root cause/,/tokens, training, inference/,/authentication, database/,/actionable next steps/,/cinematic depth/].entries())assert.match(prompts[i],pattern);
  for(const card of await cards.all()){const box=await card.boundingBox();assert(box&&box.x>=-1&&box.x+box.width<=width+1&&box.height>=44);}
  assert.equal(modelCalls,0);
  await p.close();console.log(width,'six distinct, detailed prompt actions, English titles and responsive bounds PASS');
 }
}finally{await b.close()}})().catch(e=>{console.error(e);process.exitCode=1});
