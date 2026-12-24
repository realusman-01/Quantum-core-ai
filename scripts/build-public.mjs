// The static output is an explicit allowlist. Server functions are built
// separately from api/ by Vercel; never publish source, tests, or libraries.
import {cpSync,mkdirSync,rmSync,statSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('../',import.meta.url)));
const publicFiles=[
  'index.html','studio.html','admin.html','error-handler.js',
  'integration-privacy.html','integration-terms.html','integration-support.html',
  'vendor/studio-parser.js','vendor/studio-parser.LICENSE.txt',
  'vendor/acorn.js','vendor/acorn.LICENSE.txt',
  'vendor/jszip.min.js','vendor/jszip.LICENSE.markdown',
  'vendor/studio-intent.js','vendor/studio-runtime.js'
];
const output='public-build';
const notices='preview-runtime/NOTICES.txt';
for(const file of [...publicFiles,notices])if(!statSync(file).isFile())throw new Error('Missing public asset: '+file);
rmSync(output,{recursive:true,force:true});
mkdirSync(output+'/vendor',{recursive:true});
for(const file of publicFiles)cpSync(file,output+'/'+file);
cpSync(notices,output+'/vendor/studio-runtime.NOTICES.txt');
console.log('Published '+(publicFiles.length+1)+' allowlisted browser assets');
