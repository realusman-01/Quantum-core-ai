import { isSameOrigin, parseBody, noStore, verifyPassword, issueAdminSession, clearAdminSession, hasAdminSession, allowAdminLogin } from '../lib/admin-auth.js';

export const config = {runtime:'nodejs',maxDuration:30};

export default async function handler(req,res) {
  noStore(res);
  if(req.method!=='POST')return res.status(405).json({error:'Method not allowed.'});
  if(!isSameOrigin(req))return res.status(403).json({error:'Request origin is not allowed.'});
  let body;
  try{body=parseBody(req)}catch{return res.status(400).json({error:'Invalid request body.'});}
  if(body.action==='logout'){clearAdminSession(res);return res.status(200).json({success:true});}
  if(body.action==='status')return res.status(hasAdminSession(req)?200:401).json({success:hasAdminSession(req)});
  if(body.action&&body.action!=='login')return res.status(400).json({error:'Invalid admin action.'});
  if(typeof body.password!=='string'||!body.password||body.password.length>1024)return res.status(400).json({error:'Enter a valid admin password.'});
  try {
    if(!await allowAdminLogin(req))return res.status(429).json({error:'Too many login attempts. Please wait 15 minutes and try again.'});
    if(!verifyPassword(body.password))return res.status(401).json({success:false,error:'Invalid admin credentials.'});
    issueAdminSession(res);return res.status(200).json({success:true});
  } catch(error){console.warn('[Quantum Admin] Authentication unavailable.');return res.status(503).json({error:'Admin authentication is temporarily unavailable.'});}
}
