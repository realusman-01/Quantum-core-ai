// Preserve the standalone HTML and API entry points for direct deployment.
import {readFileSync,writeFileSync,readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('../',import.meta.url)));
const seen=new Set();
for(const file of ['studio.html','api/chat.js']){
 const source=readFileSync(file,'utf8');
 const output=source.replace(/^\/\/ @studio-source ([a-z]+)\n[\s\S]*?^\/\/ @studio-end \1$/gm,(_,name)=>{
  if(seen.has(name))throw Error('Repeated source '+name);
  seen.add(name);
  const code=readFileSync('src/studio/'+name+'.js','utf8').trimEnd();
  if(file==='studio.html'&&/<\/script/i.test(code))throw Error('Unsafe inline terminator in '+name);
  return '// @studio-source '+name+'\n'+code+'\n// @studio-end '+name;
 });
 if(output!==source){
  if(process.argv.includes('--check'))throw Error('Run npm run studio:sync to update '+file);
  writeFileSync(file,output);
 }
}
for(const file of readdirSync('src/studio'))if(file.endsWith('.js')&&!seen.has(file.slice(0,-3)))throw Error('Missing marker '+file);
console.log(seen.size+' Studio source sections synchronized');
