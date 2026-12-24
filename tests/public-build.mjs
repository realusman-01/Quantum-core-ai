import assert from 'node:assert/strict';
import {readdirSync,readFileSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const output=join(root,'public-build');
const approved=new Map([
  'index.html','studio.html','admin.html','error-handler.js',
  'integration-privacy.html','integration-terms.html','integration-support.html',
  'vendor/studio-parser.js','vendor/studio-parser.LICENSE.txt',
  'vendor/acorn.js','vendor/acorn.LICENSE.txt',
  'vendor/jszip.min.js','vendor/jszip.LICENSE.markdown',
  'vendor/studio-intent.js','vendor/studio-runtime.js'
].map(file=>[file,file]));
approved.set('vendor/studio-runtime.NOTICES.txt','preview-runtime/NOTICES.txt');
function files(dir,prefix=''){
  const found=[];
  for(const entry of readdirSync(dir,{withFileTypes:true})){
    const path=join(dir,entry.name);
    const name=prefix+entry.name;
    const info=lstatSync(path);
    assert.ok(!info.isSymbolicLink(),'Unexpected symlink: '+name);
    if(info.isDirectory()) found.push(...files(path,name+'/'));
    else {
      assert.ok(info.isFile(),'Unexpected non-file: '+name);
      found.push(name);
    }
  }
  return found;
}
assert.deepEqual(files(output).sort(),[...approved.keys()].sort(),'Unexpected or missing public files');
for(const [asset,source] of approved){
  assert.deepEqual(readFileSync(join(output,asset)),readFileSync(join(root,source)),
    'Asset content mismatch: '+asset);
}
console.log('Public output allowlist and exact bytes passed ('+approved.size+' files)');
