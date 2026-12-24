import * as acorn from 'acorn';
globalThis.acorn=acorn;
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const html=read('studio.html');
const {buildContext,stageOperations}=Function('own',html.slice(html.indexOf('function safeProjectPath'),html.indexOf('async function readAgentStream'))+';return {buildContext,stageOperations}')(Object.hasOwn);
for(const [path,name] of [['studio.html','stageOperations'],['api/chat.js','studioPayload'],['index.html','html']]){
  const c=buildContext({[path]:read(path)},path,'Update '+name+' in '+path,[]);
  assert(c.partial.has(path)&&c.text.length<=80000);
  if(name!=='html')assert(c.partial.get(path).some(w=>w.content.includes('function '+name+'(')));
}
const target='function paintBanner(){return "old"}';
const source='// repeated\n'.repeat(7500)+target+'\n// marker\n'+'// repeated\n'.repeat(3500)+'// uniqueHidden\n'+'// repeated\n'.repeat(4000);
const files={'index.html':'x'.repeat(65000),'app.js':source,'.env':'PRIVATE_TOKEN'};
const c=buildContext(files,'app.js','Update paintBanner',[]);
assert(!c.text.includes('PRIVATE_TOKEN'));
assert(c.partial.get('app.js').some(w=>w.content.includes(target))&&!c.text.includes('uniqueHidden'));
const replace={type:'replace',path:'app.js',find:target,content:'function paintBanner(){return "$&"}'};
const stage=(...operations)=>stageOperations({operations},files,c.sent,c.partial);
assert.equal(stage(replace).next['app.js'],source.replace(target,()=>replace.content));
for(const op of [{type:'delete'},{type:'write'},{find:'repeated'},{find:'uniqueHidden'},{find:'absent'},{content:'function {'},{path:'.env'}]){
  assert.throws(()=>stage({type:'write',path:'added.txt',content:'new'},{...replace,...op}));
  assert.equal(files['app.js'],source);
  assert(!Object.hasOwn(files,'added.txt'));
}
assert.throws(()=>stage(replace,replace));
const dep=buildContext({'src/app.js':'import "./styles.css"','large.txt':'z'.repeat(79000),'src/styles.css':'body{}'},'src/app.js','Change color',[]);
assert.equal(JSON.parse(dep.text).files[1].path,'src/styles.css');
const small=buildContext({'index.html':'x'.repeat(50000),'app.js':'a'.repeat(35000)},'app.js','Update current file',[]);
assert.equal(JSON.parse(small.text).files[0].content.length,35000);
console.log('Context selection, exact replacements and rollback PASS');

// A targeted replacement must validate the reconstructed complete module rather
// than trusting the provider's fragment or just the classic-script heuristic.
for(const path of ['app.mjs','app.js']){
 const find='export function paintBanner(){return "red"}';
 const moduleSource='// filler\n'.repeat(10000)+find;
 const files={[path]:moduleSource,'note.txt':'Original'};
 const ctx=buildContext(files,path,'Update paintBanner in '+path,[]);
 const apply=content=>stageOperations({operations:[{type:'replace',path,find,content},{type:'write',path:'note.txt',content:'Updated'}]},files,ctx.sent,ctx.partial);
 assert.throws(()=>apply('export function paintBanner(){return ('),/Invalid generated code/);
 assert.equal(files[path],moduleSource);assert.equal(files['note.txt'],'Original');
 assert.equal(apply('export function paintBanner(){return "blue"}').next[path],moduleSource.replace(find,'export function paintBanner(){return "blue"}'));
 delete globalThis.acorn;assert.throws(()=>apply('export function paintBanner(){return "blue"}'),/syntax checker could not load/);globalThis.acorn=acorn;
}
console.log('Excerpt module validation and missing-parser fail-closed PASS');

const {studioLinkWarnings,studioBuildPlan}=Function('own',html.slice(html.indexOf('function safeProjectPath'),html.indexOf('async function readAgentStream'))+';return {studioLinkWarnings,studioBuildPlan}')(Object.hasOwn);
const graph={'src/view.js':'import "../theme.js"; import "./legacy.js";','theme.js':'export const color=1;'};
const updated={'src/view.js':graph['src/view.js']+'export {foo} from "./missing.js";import "react";import "./helper";','src/helper.ts':'export {};'};
assert.deepEqual(studioLinkWarnings(graph,updated,[{path:'theme.js',type:'delete'},{path:'src/view.js',type:'update'}],new Set(Object.keys(graph))),['src/view.js → theme.js','src/view.js → src/missing.js']);
assert.deepEqual(studioLinkWarnings(graph,graph,[{path:'src/view.js',type:'update'}],new Set()),[]);
const planned=studioBuildPlan('Refactor src/view.js',buildContext({...graph,'.env':'PRIVATE'},'src/view.js','Refactor src/view.js',[]),true);
assert(!planned.targets.includes('.env'));
assert.match(planned.steps.join(' '),/visual reference.*callers/);
console.log('Planning, relative imports, deletions and legacy issues PASS');

// Deleting a target must check omitted callers locally, not send their code.
const omittedGraph={'app.js':'import "./theme.js";','theme.js':'export const theme=1;','.env':'import "./theme.js"'};
const omittedAfter={'app.js':omittedGraph['app.js'],'.env':omittedGraph['.env']};
assert.deepEqual(studioLinkWarnings(omittedGraph,omittedAfter,[{path:'theme.js',type:'delete'}],new Set(['theme.js'])),['app.js → theme.js']);
const dynamicGraph={'app.js':'const loader=()=>import("./lazy.js");const config=require("./config.cjs");import "/src/root.js";import "react";const name="x";import(name);'};
const dynamicWarnings=studioLinkWarnings({},dynamicGraph,[{path:'app.js',type:'create'}],new Set());
assert.deepEqual(new Set(dynamicWarnings),new Set(['app.js → lazy.js','app.js → config.cjs','app.js → src/root.js']));
assert.deepEqual(studioLinkWarnings(dynamicGraph,dynamicGraph,[{path:'app.js',type:'update'}],new Set()),[]);
console.log('Omitted caller deletion, literal dynamic import, CommonJS require and root imports PASS');

const aliasGraph={'src/app.js':'import App from "@/missing"; import clsx from "clsx";'};
assert.deepEqual(studioLinkWarnings({},aliasGraph,[{path:'src/app.js',type:'create'}],new Set()),['src/app.js → src/missing']);
console.log('Framework alias reference warning PASS');

// Count full payload serializations instead of imposing a machine-specific time limit.
{
 let payloads=0;
 const measured=Function('own','JSON',html.slice(html.indexOf('function sensitivePath'),html.indexOf('function resolveExcerpt'))+';return buildContext')(Object.hasOwn,{
  parse:JSON.parse,stringify(value){if(value?.manifest&&value?.files)payloads++;return JSON.stringify(value)}
 });
 const many=Object.fromEntries(Array.from({length:300},(_,i)=>['src/file'+i+'.js','const demo="'+i+'";\n'.repeat(70)]));
 const result=measured(many,'src/file75.js','Update demo',[]);
 assert(result.text.length<=80000&&result.sent.size>100);
 assert.equal(JSON.parse(result.text).manifest.length,300);
 assert(payloads<=2);
 for(const item of JSON.parse(result.text).files)assert.equal(item.content,many[item.path]);
 console.log('300-file context budget and serialization count PASS');
}

{
 const pair={'a.js':'a'.repeat(78000),'b.js':'b'.repeat(90000)};
 const c=buildContext(pair,'a.js','Update a.js and b.js',[]);
 assert.deepEqual([...c.sent],Object.keys(pair));
 assert.equal(c.partial.size,2);assert(c.text.length<=80000);
 const refs=Function(read('src/studio/context.js')+';return moduleSpecifiers')();
 assert.deepEqual([...refs('// import "./unused"\nimport Button from /* UI */ "./Button";require("./data")')],['./Button','./data']);
 const {savedVersions,versionRows}=Function('own','sameFiles',read('src/studio/versions.js')+';return {savedVersions,versionRows}')(Object.hasOwn,(a,b)=>JSON.stringify(a)===JSON.stringify(b));
 const legacy={label:'legacy',time:1,files:{removed:'old',same:'data'}};
 const target={files:{added:'new',same:'data'},versions:[legacy]};
 target.versions=savedVersions(target,'now');
 assert.deepEqual(target.versions[1].delta,{removed:'old'});
 assert.deepEqual(versionRows(JSON.parse(JSON.stringify(target)))[1],legacy);
 for(let i=0;i<8;i++){target.files.added=String(i);target.versions=savedVersions(target,'v'+i)}
 assert.deepEqual(versionRows(target).map(r=>r.files.added),['7','6','5','4','3']);
 console.log('Balanced explicit context, tokenizer and backwards-compatible version deltas PASS');
}

{
 const {syntaxIndex,buildContext:build}=Function('own',read('src/studio/context.js')+';return {syntaxIndex,buildContext}')(Object.hasOwn);
 globalThis.StudioParser=Function(read('vendor/studio-parser.js')+';return StudioParser')();
 const code='const Header=()=> <div>Hi</div>; import /* after JSX */ {helper} from "./util"; export function paint(x:number){return helper(x)}';
 const index=syntaxIndex(code,'src/header.tsx');
 assert.deepEqual([...index.ids],['./util']);assert(index.symbols.some(s=>s.name==='paint'));
 const graph={'src/header.tsx':code,'src/util.ts':'export {helper} from "./lib"','src/lib.ts':'export const helper=()=>1','other.js':'z'.repeat(75000)};
 assert.deepEqual(JSON.parse(build(graph,'src/header.tsx','Update paint',[]).text).files.slice(0,3).map(f=>f.path),['src/header.tsx','src/util.ts','src/lib.ts']);
 const unicode=build({'a.txt':'界'.repeat(60000)},'a.txt','Edit a.txt',[]);
 assert(Buffer.byteLength(unicode.text)<=80000&&unicode.partial.size===1);
 const a='const first=1;',b='const last=2;',src=a+'\n// filler\n'.repeat(12000)+b;
 const multi=build({'x.js':src},'x.js','Update first and last',[]);
 const op={type:'replace',path:'x.js',find:a,content:'const first=3;',additional:[{find:b,content:'const last=4;'}]};
 const apply=operation=>stageOperations({operations:[operation]},{'x.js':src},multi.sent,multi.partial);
 assert.equal(apply(op).next['x.js'],src.replace(a,op.content).replace(b,op.additional[0].content));
 assert.throws(()=>apply({...op,additional:[{find:'first=1',content:'x'}]}),/Overlapping/);
 console.log('TSX index, dependency traversal, multibyte budget and atomic multi-edit PASS');
}

const searchPaths=Function('own',read('src/studio/context.js')+';return studioSearchPaths')(Object.hasOwn);
const searchFiles={'.env':'Widget',...Object.fromEntries(Array.from({length:6},(_,i)=>[i+'.js','Widget']))};
const omittedRows=Object.keys(searchFiles).map(path=>({path,omitted:'context limit'}));
assert.deepEqual(searchPaths(searchFiles,omittedRows,'Widget'),['0.js','1.js','2.js','3.js']);
assert.throws(()=>searchPaths(searchFiles,omittedRows,'.*?'));
assert.throws(()=>searchPaths(searchFiles,omittedRows,' '.repeat(4)));
assert.throws(()=>searchPaths({...searchFiles,'0.js':'x'.repeat(1500000)},omittedRows,'Widget'));
const focused=buildContext({'large.txt':'z'.repeat(95000)+'Widget'+'x'.repeat(95000)},'large.txt','update file',[],['large.txt'],'Widget');
assert(focused.partial.get('large.txt').some(w=>w.content.includes('Widget')));
