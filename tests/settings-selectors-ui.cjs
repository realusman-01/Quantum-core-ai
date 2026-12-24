// Isolated mobile settings regression. Uses the actual page and no external providers.
const path=require("node:path");
const fs=require("node:fs");
const assert=require("node:assert/strict");
const {chromium}=require("playwright");
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.STUDIO_CHROMIUM_PATH?{executablePath:process.env.STUDIO_CHROMIUM_PATH,args:["--no-sandbox"]}:{})});
 for(const [width,height] of [[320,480],[390,844],[740,375]]){
  const page=await browser.newPage({viewport:{width,height},isMobile:true,hasTouch:true});
  const errors=[];page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/*",async route=>{
   if(route.request().url()==="https://qa.invalid/")return route.fulfill({status:200,contentType:"text/html",body:fs.readFileSync(path.join(__dirname,"../index.html"),"utf8")});
   return route.abort();
  });
  await page.goto("https://qa.invalid/",{waitUntil:"domcontentloaded"});
  await page.waitForFunction(()=>document.querySelector("#ui-lang-menu .custom-dropdown-item"));
  const trigger=page.getByRole("button",{name:"Open settings"});
  await trigger.click();
  assert.equal(await page.locator("#settings select").count(),0);
  for(const theme of ["dark","light"]){
   await page.locator("#"+theme+"-theme").scrollIntoViewIfNeeded();
   await page.locator("#"+theme+"-theme").click();
   const language=page.locator("#tts-language-select"),engine=page.locator("#tts-engine-select");
   await language.click();
   assert.equal(await language.getAttribute("aria-expanded"),"true");
   const urdu=page.locator('#tts-language-menu [data-setting-value="ur"]');
   await urdu.click();
   assert.equal(await language.innerText(),"Urdu");
   assert.equal(await language.getAttribute("aria-expanded"),"false");
   assert.equal(await urdu.getAttribute("aria-pressed"),"true");
   assert.equal(await page.evaluate(()=>safeGet("qc_tts_language")),"ur");
   assert.equal(await language.evaluate(el=>document.activeElement===el),true);
   // Open from keyboard and navigate with arrows/end and Escape.
   await language.focus();await page.keyboard.press("ArrowDown");
   assert.equal(await language.getAttribute("aria-expanded"),"true");
   assert.equal(await page.evaluate(()=>document.activeElement.dataset.settingValue),"ur");
   await page.keyboard.press("End");assert.equal(await page.evaluate(()=>document.activeElement.dataset.settingValue),"ja");
   await page.keyboard.press("Enter");
   assert.equal(await language.innerText(),"Japanese");
   assert.equal(await page.evaluate(()=>safeGet("qc_tts_language")),"ja");
   await engine.click();
   const cloud=page.locator('#tts-engine-menu [data-setting-value="cloud"]');
   await cloud.click();
   assert.equal(await engine.innerText(),"Cloud voice (if available)");
   assert.equal(await page.evaluate(()=>safeGet("qc_tts_engine")),"cloud");
   assert.equal(await cloud.getAttribute("aria-pressed"),"true");
   await engine.focus();await page.keyboard.press("ArrowDown");
   await page.keyboard.press("Home");
   assert.equal(await page.evaluate(()=>document.activeElement.dataset.settingValue),"device");
   await page.keyboard.press("Escape");
   assert.equal(await engine.getAttribute("aria-expanded"),"false");
   assert.equal(await engine.evaluate(e=>document.activeElement===e),true);
   assert.equal(await engine.innerText(),"Cloud voice (if available)");
   await engine.click();await language.focus();
   assert.equal(await engine.getAttribute("aria-expanded"),"false");
   await engine.click();
   assert.equal(await cloud.getAttribute("aria-pressed"),"true");
   await language.click();
   assert.equal(await engine.getAttribute("aria-expanded"),"false");
   assert.equal(await language.getAttribute("aria-expanded"),"true");
   // Native viewport clipping prevented and each menu option can scroll into view.
   const end=page.locator('#tts-language-menu [data-setting-value="ja"]');
   await end.scrollIntoViewIfNeeded();
   const dimensions=await end.boundingBox(),drop=await page.locator("#tts-language-menu").boundingBox();
   assert(dimensions&&dimensions.height>=44&&dimensions.x>=-1&&dimensions.x+dimensions.width<=width+1&&dimensions.y>=-1&&dimensions.y+dimensions.height<=height+1,JSON.stringify({width,height,theme,dimensions,drop}));
   await end.click();assert.equal(await language.getAttribute("aria-expanded"),"false");
   const engineBox=await engine.boundingBox();assert(engineBox&&engineBox.height>=43.5&&engineBox.x>=-1&&engineBox.x+engineBox.width<=width+1,JSON.stringify({width,height,theme,engineBox}));
   const purple=page.getByRole("button",{name:"Purple accent"});await purple.click();
   assert.equal(await purple.getAttribute("aria-pressed"),"true");
   const scroll=page.getByRole("checkbox",{name:"Auto-scroll"});await scroll.focus();await page.keyboard.press("Space");
   assert.equal(await scroll.isChecked(),false=== (theme==="dark"));
   await page.locator("#voice-female").click();assert.equal(await page.evaluate(()=>safeGet("qc_voice_gender")),"female");
   // Existing language and prompt menus still work with shared disclosure.
   const ui=page.locator("#ui-lang-dropdown .custom-dropdown-btn");await ui.click();
   const currentUi=page.locator('#ui-lang-menu [data-setting-value="en"]');
   assert.equal(await currentUi.getAttribute("aria-pressed"),"true");
   await currentUi.click();
   assert.equal(await ui.getAttribute("aria-expanded"),"false");
   const ai=page.locator("#ai-lang-dropdown .custom-dropdown-btn");await ai.click();
   const aiEn=page.locator('#ai-lang-menu [data-setting-value="en"]');
   if(await aiEn.count()){await aiEn.click();assert.equal(await aiEn.getAttribute("aria-pressed"),"true");}
   else await page.keyboard.press("Escape");
   const prompt=page.locator("#prompt-dropdown .custom-dropdown-btn");await prompt.click();
   const python=page.locator('#prompt-dropdown-menu [data-setting-value="Python Expert"]');
   await python.click();assert.equal(await python.getAttribute("aria-pressed"),"true");
   assert.equal(await page.locator("#prompt-dropdown-label").textContent(),"Python Expert");
   console.log("PASS",width,height,theme,"speech options, touch targets, keyboard, existing menus, persisted values");
  }
  await page.reload({waitUntil:"domcontentloaded"});await page.waitForFunction(()=>document.querySelector("#ui-lang-menu .custom-dropdown-item"));
  await trigger.click();
  assert.equal(await page.locator("#tts-language-label").textContent(),"Japanese");
  assert.equal(await page.locator("#tts-engine-label").textContent(),"Cloud voice (if available)");
  assert.equal(await page.locator("#prompt-dropdown-label").textContent(),"Python Expert");
  assert.equal(await page.getByRole("button",{name:"Purple accent"}).getAttribute("aria-pressed"),"true");
  assert.equal(await page.locator("#voice-female").getAttribute("aria-pressed"),"true");
  assert.deepEqual(errors,[]);await page.close();
 }
 await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});
