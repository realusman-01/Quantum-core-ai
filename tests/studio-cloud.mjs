import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../studio.html',import.meta.url),'utf8');
const get=(a,b)=>html.slice(html.indexOf(a),html.indexOf(b,html.indexOf(a)));
const source=get('function sanitizeBuildMemory','function nextMemory')+get('function safeProjectPath','function normalizeAgentPath')+get('function sensitivePath','function sourceWindows');
const cloud=readFileSync(new URL('../src/studio/cloud.js',import.meta.url),'utf8').split('$("cloudOpen").onclick')[0];
const {cloudProjectSnapshot,cloudValidatePayload,cloudLinkFor}=Function(source+'\n'+cloud+'\nreturn {cloudProjectSnapshot,cloudValidatePayload,cloudLinkFor};')();
const memory=[{role:'user',parts:[{text:'Add a menu'}]},{role:'model',parts:[{text:'Menu added'}]}];
const files={'index.html':'<h1>Safe</h1>','.env':'EXCLUDED','.npmrc':'EXCLUDED','src/auth.js':'const password = "test-secret-quantity";','src/page.js':'const x = 1;', 'src/opaque.js':'const token = "ghp_'+'x'.repeat(35)+'";'};
const target={name:'Project',files,buildMemory:memory,github:{token:'SHOULD_NOT_SEND'},pendingBuild:{task:'SHOULD_NOT_SEND'},versions:[{files:{a:'SHOULD_NOT_SEND'}}]};
const snapshot=cloudProjectSnapshot(target,false);
assert.deepEqual(Object.keys(snapshot.payload.files),['index.html','src/page.js']);
assert.equal(snapshot.excluded.length,4);
assert.equal(snapshot.payload.buildMemory.length,0);
assert(!JSON.stringify(snapshot.payload).includes('SHOULD_NOT_SEND'));
assert.deepEqual(cloudProjectSnapshot(target,true).payload.buildMemory,memory);
assert.deepEqual(cloudValidatePayload({name:snapshot.name,payload:snapshot.payload}).buildMemory,[]);
for(const bad of [{files:{'.env':'secret'},buildMemory:[]},{files:{'../bad':'x'},buildMemory:[]},{files:{a:'x'},buildMemory:[{role:'user',parts:[{text:'x'}]}]},{files:{a:'x'},buildMemory:[],github:{}},{files:{a:5},buildMemory:[]}]){
  assert.throws(()=>cloudValidatePayload({name:'Unsafe',payload:bad}));
}
assert.throws(()=>cloudProjectSnapshot({name:'Too big',files:{a:'💥'.repeat(180000)}},false),/700 KB/);
assert.throws(()=>cloudProjectSnapshot({name:'Empty',files:{'.env':'only'}},false),/eligible/);
assert.equal(cloudLinkFor({cloudBackup:{owner:'A',slot:1,revision:'11111111-1111-4111-8111-111111111111'}},'B'),null);
assert.equal(cloudLinkFor({cloudBackup:{owner:'A',slot:7,revision:'11111111-1111-4111-8111-111111111111'}},'A'),null);
console.log('Cloud snapshot privacy, optional sanitized memory, strict recovery validation and byte cap PASS');

// Standalone provider credentials and authorization values must be filtered too,
// even when they appear without an assignment or in optional build notes.
const syntheticSecrets=['rl_'+'x'.repeat(44),'tvly-'+'x'.repeat(48),'Bearer '+'x'.repeat(40)];
const extraFiles={'index.html':'<h1>Safe</h1>','docs.txt':'Use a Bearer token to sign in.'};
for(const [i,secret] of syntheticSecrets.entries())extraFiles['private-'+i+'.txt']=secret;
const notes=[{role:'user',parts:[{text:'A safe request'}]},{role:'model',parts:[{text:'Safe result'}]},{role:'user',parts:[{text:syntheticSecrets[0]}]},{role:'model',parts:[{text:'Do not upload this pair'}]}];
const protectedSnapshot=cloudProjectSnapshot({name:'Synthetic privacy regression',files:extraFiles,buildMemory:notes},true);
assert.deepEqual(Object.keys(protectedSnapshot.payload.files),['index.html','docs.txt']);
assert.equal(protectedSnapshot.excluded.length,3);
assert.deepEqual(protectedSnapshot.payload.buildMemory,notes.slice(0,2));
for(const secret of syntheticSecrets){
 assert(!JSON.stringify(protectedSnapshot.payload).includes(secret));
 assert.throws(()=>cloudValidatePayload({name:'Synthetic',payload:{files:{'index.html':'safe','private.txt':secret},buildMemory:[]}}),/protected/);
}
console.log('Standalone provider credentials and bearer tokens excluded from files and optional notes PASS');

// Automatic sync uses the same snapshot builder. Unsupported binary and
// newly supported provider-token patterns never enter the shared payload.
const binaryAndKeys=cloudProjectSnapshot({name:'Cloud-safe synthetic',files:{'index.html':'<p>Safe</p>','image.png':'synthetic binary placeholder','bad.txt':'hello\u0000world','design-note.txt':'figd_'+'x'.repeat(28),'monitoring-note.txt':'sntryu_'+'x'.repeat(28),'vector.svg':'<svg></svg>'}},false);
assert.deepEqual(Object.keys(binaryAndKeys.payload.files),['index.html','vector.svg']);
assert.equal(binaryAndKeys.excluded.length,4);
console.log('Cloud automatic snapshot filters: binary and provider credential patterns PASS');
