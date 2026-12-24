// Shared deterministic, conservative Studio intent gate. Unknown input never
// authorizes file changes. It is not a language model or a security classifier.
(function(root){
  "use strict";
  function protectionPath(value){
    return String(value||"").normalize("NFKC").replace(/[\u200B-\u200D\uFEFF]/g,"").trim().replace(/\\/g,"/").replace(/^\.\//,"").toLowerCase();
  }
  function isProtectedPath(path,protectedPaths){
    return Array.isArray(protectedPaths)&&protectedPaths.includes(protectionPath(path));
  }
  function classify(task){
    const raw=String(task||"").normalize("NFKC").trim();
    const q=raw.toLowerCase().replace(/[’']/g,"'").replace(/\s+/g," ");
    const bare=q.replace(/[.!?؟।,،\s]+$/u,"").trim();
    const romanGreeting=/^(?:kya\s+haal(?:\s+hai|\s+ha|\s+hain)?(?:\s+(?:bhai|yaar|tum))?|kaise\s+ho(?:\s+(?:tum|bhai|yaar))?|kes[ey]\s+ho(?:\s+tum)?|aap\s+kaise\s+hain|salam|assalam[ -]?u?[ -]?alaikum|shukriya|thanks bhai)$/u;
    const englishGreeting=/^(?:hi|hello|hey|good morning|good afternoon|good evening|how are you|how's it going|how is it going|thank you|thanks)(?:\s+(?:there|friend|studio|quantum))?$/u;
    const hindiGreeting=/^(?:नमस्ते|नमस्कार|हैलो|हेलो|क्या हाल है|कैसे हो(?: तुम)?|आप कैसे हैं|शुक्रिया|धन्यवाद)$/u;
    const urduGreeting=/^(?:سلام|السلام علیکم|کیا حال ہے|کیسے ہو(?: تم)?|آپ کیسے ہیں|شکریہ)$/u;
    if(romanGreeting.test(bare))return {kind:"greeting",reply:/shukriya|thanks/.test(bare)?"Koi baat nahi! Project ke baare mein jo poochna ho, batao.":"Main theek hoon, shukriya! Aap kaise hain? Project mein kuch banana ya samajhna ho to batao.",includeCode:false};
    if(hindiGreeting.test(bare))return {kind:"greeting",reply:"नमस्ते! मैं ठीक हूँ। अगर प्रोजेक्ट में कुछ बनाना या समझना हो तो बताइए।",includeCode:false};
    if(urduGreeting.test(bare))return {kind:"greeting",reply:"السلام علیکم! میں ٹھیک ہوں۔ پروجیکٹ کے بارے میں کچھ پوچھنا ہو تو بتائیں۔",includeCode:false};
    if(englishGreeting.test(bare))return {kind:"greeting",reply:/thank/.test(bare)?"You're welcome! Let me know if you need help with your project.":"Hi! I'm doing well, thanks. How can I help with your project?",includeCode:false};
    const words=bare.match(/[\p{L}\p{N}]+/gu)||[];
    if(words.length===0)return {kind:"clarify",reply:"I couldn't understand your request. Please describe what you'd like to build, change, or ask.",includeCode:false};
    const actionable=bare.replace(/^(?:kya\s+haal\s+hai?|kaise\s+ho(?:\s+tum)?)(?:[,!.\s]+)(?=\S)/u,"");
    const codeTopic=/(?:\b(?:code|coding|project|file|files|function|component|html|css|javascript|typescript|python|json|api|database|frontend|backend|login|auth|bug|error|website|web|app|application|script|repo|github|preview|button|design|ui|ux|layout|theme|route|import|console|editor|counter|dashboard|feature|component|sql|syntax|html5|css3|page|handler|function|test|project|module|style|responsive|navigation|form|authentication|navbar|codebase|repository|heading|paragraph|text|label|icon|font|color|colour|padding|spacing|border|animation)\b|कोड|प्रोजेक्ट|फाइल|फ़ाइल|वेबसाइट|ऐप|बटन|लॉगिन|बग|कोडिंग|کوڈ|پروجیکٹ|فائل|ویب سائٹ|ایپ|بٹن|لاگ ان|خرابی)/iu.test(q);
    const projectReference=/(?:\b(?:this|my|our|current|existing|selected|above)\s+(?:code|project|file|app|website|component|function|script|error|page|repo|button|layout|design|heading)\b|\b(?:ye|yeh|yah|is|iss|mera|meri|mere|hamara)\s+(?:code|project|file|app|website|function|script|error|button)\b|\b(?:explain|describe|review)\s+(?:the\s+)?(?:code|project|file)\b|\b[\w-]+\.(?:html?|css|js|jsx|ts|tsx|py|json|md|vue|svelte)\b|(?:ये|यह|इस|मेरे)\s*(?:कोड|प्रोजेक्ट|फाइल|फ़ाइल)|(?:یہ|اس|میرا|میرے)\s*(?:کوڈ|پروجیکٹ|فائل))/iu.test(q);
    const explain=/^(?:(?:please\s+)?(?:how(?:\x27s|\s+(?:do|does|did|can|could|should|to|would|is|are))|what(?:\x27s|\s+(?:is|are|does|do|did|would|should|can|happens))|why\b|when\b|where\b|who\b|which\b|explain\b|describe\b|tell me\b|show me how\b|give me (?:an? )?(?:explanation|example|tutorial|guide)\b|(?:can|could|would) you (?:explain|describe|tell|show me how)\b)|(?:ye|yeh|yah|is)\b.*(?:kaise|kyun|kya|kis tarah|samjhao|batao|kaam karta)|(?:kaise|kyun|kya|kis tarah)\b.*(?:karta|kart[ei]|banate|banega|karen|karte|hai|hota)|(?:samjhao|samjha do|batao)\b|(?:कैसे|क्यों|क्या|समझाओ|बताओ)|(?:کیسے|کیوں|کیا|سمجھاؤ|بتاؤ))/iu.test(actionable);
    // Advice or questions about implementation never silently turn into edits.
    // A read-only question followed by explicit "and implement/fix" can be
    // requested as a second Build turn. When uncertain, refuse mutation.
    // A clearly scoped, terminal prohibition such as "do not modify app.js"
    // protects that path without treating an otherwise explicit Build as Ask.
    // Unrecognized or global prohibitions remain read-only.
    const protectedPaths=[];
    const scopedNoEdit=/\b(?:do not|don't|dont|never)\s+(?:change|edit|modify|write|touch|update|delete)\s+(?:the\s+file\s+)?["'`]?((?:\.\/)?(?:[a-z0-9_-]+\/)*[a-z0-9_-]+(?:\.[a-z0-9_-]+)+)["'`]?(?=\s*(?:[.;!?]|$))/giu;
    const scopedRoman=/["'`]?((?:\.\/)?(?:[a-z0-9_-]+\/)*[a-z0-9_-]+(?:\.[a-z0-9_-]+)+)["'`]?\s+(?:ko\s+)?(?:change|edit|modify|update|delete|touch)\s+(?:mat|nahi)\s+kar(?:o|na|na hai| do| dena)?(?=\s*(?:[.;!?]|$))/giu;
    const recordProtection=(_,path)=>{protectedPaths.push(protectionPath(path));return " ";};
    const unscoped=q.replace(scopedNoEdit,recordProtection).replace(scopedRoman,recordProtection);
    const explicitNoEdit=/(?:\b(?:do not|don't|dont|never|without)\s+(?:change|edit|modify|write|touch|update|implement|delete|change\s+any)\b|\b(?:explain|answer|read.only)\s+only\b|\b(?:no|without)\s+(?:file|project|workspace)\s+(?:changes|edits|modifications)\b|\b(?:do not|don't|dont|never)\s+(?:make|apply|perform)\s+(?:any\s+)?(?:changes|edits|modifications)\b|\b(?:only|just)\s+(?:explain|answer|describe)\b|\b(?:do not|don't|dont|never|without)\s+(?:changing|editing|modifying|writing|touching|updating|deleting)\b|(?:change|edit|modify|update|delete|touch)\s+(?:mat|nahi)\s+kar|फाइल(?:ों)?\s+(?:मत|नहीं)\s+(?:बदलो|बदलना)|(?:فائلیں|کوڈ)\s+(?:مت|نہ)\s+بدلو)/iu.test(unscoped);
    if(explain||explicitNoEdit)return {kind:"ask",includeCode:projectReference};
    // Permit clear editing imperatives, polite English requests and mixed
    // Roman Urdu/Hindi commands. Match an explicit action plus an object,
    // not the mere occurrence of a coding word anywhere in random text.
    const editPrefix=/^(?:(?:(?:hi|hello|hey|salam|kya haal hai?|kaise ho(?: tum)?)[,!.\s]+)?(?:(?:please|kindly|bhai|yaar)\s+)*(?:(?:can|could|would|will)\s+you\s+|i\s+(?:want|need)\s+you\s+to\s+|help me\s+)?(?:implement|build|create|add|fix|update|change|modify|refactor|redesign|remove|delete|replace|improve|repair|integrate|convert|make|write|generate|rename|move|restore|resume)\s*[:\-]?\s+(?=\S))/iu;
    const romanEdit=/(?:\b(?:add|fix|update|change|implement|build|create|remove|delete|redesign|integrate|refactor|repair|replace|improve)\s+(?:karo|kro|kardo|karna\s+hai?|(?:kar|ker|kr)\s*(?:do|de|dena|dain|d[oae]n|lo|dijiye|na))\b|\b(?:banao|banado|bana|jod|jor|theek|sahi|badal|hat[a-z]*|likh|laga)\s+(?:do|de|dena|dain|lo|dijiye)\b|\b(?:website|app|page|project|code|system|dashboard)\s+(?:banao|banado)\b|(?:बना(?:ऊ|ओ)?|जोड़|जोड़|हटा|बदल|लिख|ठीक|सही|फिक्स|अपडेट|ऐड|इम्प्लीमेंट)\s*(?:कर\s*)?(?:दो|दें|दीजिए|करो|करें)|(?:بناؤ|بنا دو|شامل کرو|شامل کر دو|درست کرو|درست کر دو|تبدیل کرو|تبدیل کر دو|ہٹا دو|لکھ دو))/iu.test(q);
    const invalidOnly=words.length<2 || !/[\p{L}]/u.test(q);
    if(!invalidOnly&&(editPrefix.test(actionable)||romanEdit)){
      if(/^(?:implement|build)\s*:\s*\S/i.test(actionable)||/^resume\b.*\bbuild\b/i.test(actionable)||codeTopic)return {kind:"implement",includeCode:true,...(protectedPaths.length?{protectedPaths:[...new Set(protectedPaths)]}:{})};
      if(/\b(?:it|that|this)\s*$/i.test(actionable))return {kind:"clarify",reply:"Please describe what you want to change in the project. No files were changed.",includeCode:false};
      return {kind:"ask",includeCode:false};
    }
    if(/\?|؟/.test(raw)&&codeTopic)return {kind:"ask",includeCode:projectReference};
    if(/[\p{Script=Devanagari}\p{Script=Arabic}]/u.test(raw)&&/[?؟]/u.test(raw))return {kind:"ask",includeCode:projectReference};
    if(/^(?:is|are|do|does|can|could|would|will|should|did|has|have)\s+(?:i|you|we|it|this|there|the|a)\b/iu.test(q)&&/[?؟]/u.test(raw))return {kind:"ask",includeCode:projectReference};
    return {kind:"clarify",reply:"I couldn't understand a clear task. Please describe what you want to change, or use Ask for a question. No files were changed.",includeCode:false};
  }
  root.QuantumStudioIntent=Object.freeze({classify,isProtectedPath});
})(globalThis);
