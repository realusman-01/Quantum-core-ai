// Read-only Figma REST integration. No API requests are made to a user-supplied
// URL; locators are parsed locally into a file key. Only selected document
// structure is returned, never source text, names, annotations, or assets.
const AUTHORIZE='https://www.figma.com/oauth';
const API='https://api.figma.com/v1';
const SCOPES='file_metadata:read file_content:read';
const CALLBACK_ORIGIN='https://quantum-core-ai.vercel.app';
const KEY=/^[A-Za-z0-9]{4,128}$/;
const PKCE=/^[A-Za-z0-9._~-]{43,128}$/;
const SECRET=/^[\x21-\x7e]{16,512}$/;
const MAX_FILE_BYTES=1536*1024;
const err=(message,status=400)=>Object.assign(new Error(message),{status});
function config(){
 const id=process.env.FIGMA_STUDIO_CLIENT_ID, secret=process.env.FIGMA_STUDIO_CLIENT_SECRET;
 return typeof id==='string'&&/^[A-Za-z0-9._-]{3,160}$/.test(id)&&typeof secret==='string'&&SECRET.test(secret)?{id,secret}:null;
}
function callback(uri){
 try{const u=new URL(uri);if(u.origin!==CALLBACK_ORIGIN||u.username||u.password||u.hash)throw Error();return u.href;}
 catch{throw err('Figma callback is not configured correctly.',503);}
}
function fileKey(locator){
 if(typeof locator!=='string'||locator.length>1024)throw err('Enter a Figma file key or a Figma file link.');
 const value=locator.trim();if(KEY.test(value))return value;
 try{
  const u=new URL(value);
  if(u.protocol!=='https:'||!['figma.com','www.figma.com'].includes(u.hostname)||u.port||u.username||u.password)throw Error();
  const m=/^\/(?:design|file|proto|board|slides)\/([A-Za-z0-9]{4,128})(?:\/[^/]+)?\/?$/.exec(u.pathname);
  if(!m)throw Error();return m[1];
 }catch{throw err('Enter a Figma file key or a canonical figma.com file link.');}
}
function bearer(token){
 if(typeof token!=='string'||!/^[\x21-\x7e]{1,2048}$/.test(token))throw err('Reconnect your Figma account.',401);
 return 'Bearer '+token;
}
function safeStatus(status){return [401,403,404,429].includes(status)?status:502;}
async function boundedJson(response,max){
 const declared=response.headers.get('content-length');if(declared&&Number(declared)>max)throw err('Figma response is too large. Select a smaller design.',413);
 if(!response.body)throw err('Figma returned an invalid response.',502);
 const reader=response.body.getReader(),chunks=[];let size=0;
 try{
  for(;;){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){reader.cancel().catch(()=>{});throw err('Figma response is too large. Select a smaller design.',413);}chunks.push(Buffer.from(value));}
  try{return JSON.parse(Buffer.concat(chunks,size).toString('utf8'));}catch{throw err('Figma returned invalid data.',502);}
 }finally{reader.releaseLock();}
}
async function request(path,{method='GET',authorization,body,maxBytes=64*1024}={}){
 let response;
 try{
  response=await fetch(API+path,{method,redirect:'error',headers:{Authorization:authorization,Accept:'application/json',...(body?{'Content-Type':'application/x-www-form-urlencoded'}:{})},...(body?{body}:{}),signal:AbortSignal.timeout(12000)});
 }catch{throw err('Figma could not be reached. Try again.',502);}
 if(!response.ok)throw err('Figma access is unavailable. Check permissions or reconnect; rate limits may apply.',safeStatus(response.status));
 try{return await boundedJson(response,maxBytes);}catch(e){if(e?.status)throw e;throw err('Figma response could not be read.',502);}
}
const types=new Set(['FRAME','GROUP','RECTANGLE','TEXT','VECTOR','ELLIPSE','INSTANCE','COMPONENT','COMPONENT_SET','SECTION','LINE','POLYGON','STAR','BOOLEAN_OPERATION','SLICE','STICKY','SHAPE_WITH_TEXT','CONNECTOR','WIDGET','EMBED','TABLE','TABLE_CELL','CANVAS']);
const editorLabels={figma:'Figma Design',figjam:'FigJam',slides:'Figma Slides',buzz:'Figma Buzz'};
const editorLabel=v=>typeof v==='string'&&Object.hasOwn(editorLabels,v)?editorLabels[v]:'Figma file';
const typeName=v=>types.has(v)?v:'OTHER';
const number=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=100000?Math.round(v*100)/100:null;
function size(node){const b=node?.absoluteBoundingBox;const w=number(b?.width),h=number(b?.height);return w!==null&&h!==null?`${w} × ${h}px`:'';}
function solidColor(node){
 const fill=Array.isArray(node?.fills)&&node.fills.slice(0,8).find(f=>f?.type==='SOLID'&&f.visible!==false&&['r','g','b'].every(k=>typeof f.color?.[k]==='number'&&Number.isFinite(f.color[k])&&f.color[k]>=0&&f.color[k]<=1));
 return fill?'#'+['r','g','b'].map(k=>Math.round(fill.color[k]*255).toString(16).padStart(2,'0')).join('').toUpperCase():'';
}
function nodeSummary(node){
 const bits=[typeName(node?.type)];const dimensions=size(node);if(dimensions)bits.push(dimensions);
 if(node?.visible===false)bits.push('hidden');
 if(['VERTICAL','HORIZONTAL','GRID'].includes(node?.layoutMode)){
  bits.push(`${node.layoutMode.toLowerCase()} auto-layout`);const gap=number(node.itemSpacing);if(gap!==null)bits.push(`gap ${gap}px`);
  const pad=['paddingTop','paddingRight','paddingBottom','paddingLeft'].map(k=>number(node[k]));if(pad.every(v=>v!==null))bits.push(`padding ${pad.join('/')}px (T/R/B/L)`);
 }
 const radius=number(node?.cornerRadius);if(radius!==null&&radius)bits.push(`radius ${radius}px`);
 const color=solidColor(node);if(color)bits.push(`solid fill ${color}`);
 const fontSize=number(node?.style?.fontSize);if(node?.type==='TEXT'&&fontSize!==null)bits.push(`font size ${fontSize}px`);
 const fontWeight=number(node?.style?.fontWeight);if(node?.type==='TEXT'&&fontWeight!==null&&fontWeight<=1000)bits.push(`font weight ${fontWeight}`);
 return bits.join(' · ');
}
export const adapter={
 id:'figma', label:'Figma', description:'Inspect a selected Figma file’s design structure, layout and colors (read-only).',
 setupUrl:'https://www.figma.com/developers/apps', authKind:'oauth',
 locatorLabel:'Figma file link or key', locatorPlaceholder:'https://www.figma.com/design/…',
 configured:()=>!!config(),
 authorize({redirectUri,state,challenge}){
  const cfg=config();if(!cfg)throw err('Figma is awaiting app owner setup.',503);
  if(typeof state!=='string'||!PKCE.test(state)||typeof challenge!=='string'||!PKCE.test(challenge))throw err('Invalid Figma authorization request.',400);
  return AUTHORIZE+'?'+new URLSearchParams({client_id:cfg.id,redirect_uri:callback(redirectUri),scope:SCOPES,state,response_type:'code',code_challenge:challenge,code_challenge_method:'S256'});
 },
 async exchange({code,redirectUri,verifier}){
  const cfg=config();if(!cfg)throw err('Figma is awaiting app owner setup.',503);
  if(typeof code!=='string'||!code||code.length>1024||/[\x00-\x20\x7f]/.test(code)||typeof verifier!=='string'||!PKCE.test(verifier))throw err('Invalid Figma authorization.',400);
  const data=await request('/oauth/token',{method:'POST',authorization:'Basic '+Buffer.from(cfg.id+':'+cfg.secret,'utf8').toString('base64'),body:new URLSearchParams({grant_type:'authorization_code',redirect_uri:callback(redirectUri),code,code_verifier:verifier})});
  const token=data?.access_token,expires=Number(data?.expires_in);
  if(typeof token!=='string'||!/^[\x21-\x7e]{1,2048}$/.test(token)||typeof data.token_type!=='string'||data.token_type.toLowerCase()!=='bearer'||!Number.isSafeInteger(expires)||expires<=0||expires>365*86400)throw err('Figma returned invalid authorization data.',502);
  if(data.scope!=null){const scope=typeof data.scope==='string'?data.scope.split(/[\s,]+/).filter(Boolean):[];if(scope.length!==2||!SCOPES.split(' ').every(s=>scope.includes(s)))throw err('Figma returned unexpected scopes. Reconnect.',403);}
  // Do not retain refresh token, Figma user ID, or any other response fields.
  return {accessToken:token,expiresIn:expires};
 },
 async list({accessToken,locator}){
  const id=fileKey(locator);
  const data=await request('/files/'+id+'/meta',{authorization:bearer(accessToken)});
  if(!data?.file||typeof data.file!=='object'||Array.isArray(data.file))throw err('Figma returned invalid file metadata.',502);
  // The explicit file locator is the only file we expose; names/creator/folder
  // or links from Figma metadata may contain sensitive text and are omitted.
  const editor=editorLabel(data.file.editorType);
  return [{id,label:'Selected '+editor+(editor==='Figma file'?'':' file'),detail:'Read-only selected file'}];
 },
 async inspect({accessToken,id,locator}){
  const selected=fileKey(locator);if(typeof id!=='string'||id!==selected||!KEY.test(id))throw err('Select the same authorized Figma file again.',403);
  // This endpoint is Tier 1; avoid full-file trees and request only explicit,
  // bounded structural metadata. Do not request plugin data or vector paths.
  const data=await request('/files/'+selected+'?depth=3',{authorization:bearer(accessToken),maxBytes:MAX_FILE_BYTES});
  const doc=data?.document;
  if(doc?.type!=='DOCUMENT'||!Array.isArray(doc.children))throw err('Figma returned invalid document structure.',502);
  const pages=doc.children.filter(n=>n?.type==='CANVAS');
  const lines=[`Editor: ${editorLabel(data.editorType)}`,`Pages in returned document: ${pages.length}`, 'Structure only (up to 4 pages, 8 top-level layers and their first 2 children; layer names, text, images, comments and annotations omitted).'];
  let shown=0;
  for(const [pi,page] of pages.slice(0,4).entries()){
   const children=Array.isArray(page.children)?page.children:[];lines.push(`Page ${pi+1}: ${children.length} top-level layer(s)`);
   for(const [ni,node] of children.slice(0,8).entries()){
    if(shown>=8)break;
    shown++;lines.push(`  Layer ${ni+1}: ${nodeSummary(node)}`);
    const nested=Array.isArray(node?.children)?node.children:[];
    for(const [ci,child] of nested.slice(0,2).entries())lines.push(`    Child ${ci+1}: ${nodeSummary(child)}`);
   }
  }
  if(pages.length>4||pages.slice(0,4).reduce((n,p)=>n+(Array.isArray(p.children)?p.children.length:0),0)>shown)lines.push('Additional layers or pages omitted. Open Figma for the full design.');
  return {title:'Figma design structure',lines:lines.slice(0,32)};
 }
};
