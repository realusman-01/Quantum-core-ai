// Exercise only the checked-in starter in a temporary loopback project.
import {readFileSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {runInNewContext} from 'node:vm';
import assert from 'node:assert/strict';
const templates=readFileSync(new URL('../src/studio/professional.js',import.meta.url),'utf8').split('const professionalTemplates=')[1].split('\n];')[0];
const {files}=runInNewContext(templates+'\n]',{}, {timeout:1000}).find(t=>t.id==='fullstack');
const listener=createServer();
listener.listen(0,'127.0.0.1');
await once(listener,'listening');
const port=listener.address().port;
await new Promise(resolve=>listener.close(resolve));
const dir=mkdtempSync(join(tmpdir(),'qc-counter-'));
let server;
try{
 for(const path of ['index.html','dev.cjs','server.js'])writeFileSync(join(dir,path),files[path]);
 server=spawn(process.execPath,['dev.cjs'],{cwd:dir,env:{PORT:String(port)},stdio:['ignore','pipe','inherit']});
 const [data]=await once(server.stdout,'data',{signal:AbortSignal.timeout(6000)});
 const url='http://127.0.0.1:'+port;
 assert.equal(data.toString().trim(),url);
 const request=(path,init={})=>fetch(url+path,{...init,redirect:'error',signal:AbortSignal.timeout(3000)});
 assert.equal(await (await request('/')).text(),files['index.html']);
 const send=action=>request('/api/counter',{method:'POST',headers:{Origin:url,'Content-Type':'application/json'},body:JSON.stringify({action})});
 assert.equal((await request('/api/counter',{method:'POST',headers:{Origin:'https://other.invalid'}})).status,403);
 assert.equal((await request('/server.js')).status,404);
 assert.equal((await send('unknown')).status,400);
 assert.equal((await send('x'.repeat(4000))).status,413);
 await Promise.all(Array.from({length:20},async()=>assert.equal((await send('add')).status,200)));
 assert.deepEqual(await (await request('/api/counter')).json(),{count:20});
 assert.deepEqual(await (await send('reset')).json(),{count:0});
 console.log('Node starter served frontend, 20 concurrent HTTP updates, reset, bounded inputs and origin checks passed');
}finally{
 if(server&&server.exitCode===null&&server.signalCode===null){const done=once(server,'exit');server.kill();await done;}
 rmSync(dir,{recursive:true,force:true});
}
