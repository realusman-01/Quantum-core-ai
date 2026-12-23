import { isSameOrigin, parseBody, noStore, hasAdminSession, adminDatabase } from '../lib/admin-auth.js';
export const config = {runtime:'nodejs',maxDuration:30};

const safeIdentifier=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(value);
const eq=(column,value)=>column+'=eq.'+encodeURIComponent(value);
const integer=(value,min,max)=>Number.isInteger(value)&&value>=min&&value<=max;
async function upsert(table,data){
  const rows=await adminDatabase(table+'?on_conflict=user_id',{method:'POST',prefer:'resolution=merge-duplicates,return=representation',body:data});
  if(!Array.isArray(rows)||rows.length!==1)throw new Error('Database did not confirm the update.');
}
async function changed(path,method,body){
  const rows=await adminDatabase(path,{method,body,prefer:'return=representation'});
  if(!Array.isArray(rows)||rows.length!==1)throw new Error('Record not found or update not confirmed.');
}

export default async function handler(req,res){
  noStore(res);
  if(req.method!=='POST')return res.status(405).json({error:'Method not allowed.'});
  if(!isSameOrigin(req))return res.status(403).json({error:'Request origin is not allowed.'});
  if(!hasAdminSession(req))return res.status(401).json({error:'Sign in to the admin dashboard again.'});
  let body;
  try{body=parseBody(req)}catch{return res.status(400).json({error:'Invalid request body.'})}
  const {action,userId,memoryId,newContent,reason,durationHours,limit}=body;
  try {
    if(action==='get_data'){
      const [events,memories,bans,limits]=await Promise.all([
        adminDatabase('conversation_events?select=id,user_id,role,content,created_at&order=created_at.desc&limit=50'),
        adminDatabase('memories?select=id,user_id,memory_type,content,updated_at&order=updated_at.desc&limit=50'),
        adminDatabase('blocked_users?select=user_id,ban_type,expires_at&limit=500'),
        adminDatabase('user_limits?select=user_id,daily_limit,current_usage,last_reset_date&limit=500')
      ]);
      if(![events,memories,bans,limits].every(Array.isArray))throw new Error('Invalid dashboard data.');
      return res.status(200).json({success:true,events,memories,bans,limits});
    }
    if(action==='delete_memory'||action==='update_memory'){
      if(!safeIdentifier(memoryId))return res.status(400).json({error:'Invalid memory identifier.'});
      if(action==='update_memory'){
        if(typeof newContent!=='string'||!newContent.trim()||newContent.length>1000)return res.status(400).json({error:'Memory text must contain 1–1000 characters.'});
        await changed('memories?'+eq('id',memoryId),'PATCH',{content:newContent.trim(),updated_at:new Date().toISOString()});
        return res.status(200).json({success:true,msg:'Memory updated.'});
      }
      await changed('memories?'+eq('id',memoryId),'DELETE');
      return res.status(200).json({success:true,msg:'Memory deleted.'});
    }
    if(!safeIdentifier(userId))return res.status(400).json({error:'Invalid user identifier.'});
    if(action==='ban_permanent'||action==='ban_temporary'){
      if(action==='ban_temporary'&&!integer(durationHours,1,8760))return res.status(400).json({error:'Ban duration must be between 1 and 8760 hours.'});
      const permanent=action==='ban_permanent';
      await upsert('blocked_users',{user_id:userId,ban_type:permanent?'permanent':'temporary',reason:typeof reason==='string'&&reason.trim()?reason.trim().slice(0,500):(permanent?'Violated Rules':'Cool down'),expires_at:permanent?null:new Date(Date.now()+durationHours*3600000).toISOString()});
      return res.status(200).json({success:true,msg:permanent?'User permanently banned.':'User temporarily banned.'});
    }
    if(action==='unban'){
      await changed('blocked_users?'+eq('user_id',userId),'DELETE');
      return res.status(200).json({success:true,msg:'User unbanned.'});
    }
    if(action==='set_limit'){
      if(!integer(limit,0,100000))return res.status(400).json({error:'Daily limit must be an integer between 0 and 100000.'});
      await upsert('user_limits',{user_id:userId,daily_limit:limit});
      return res.status(200).json({success:true,msg:'Daily limit updated.'});
    }
    if(action==='reset_limit'){
      await changed('user_limits?'+eq('user_id',userId),'PATCH',{current_usage:0,last_reset_date:new Date().toISOString().slice(0,10)});
      return res.status(200).json({success:true,msg:'Message count reset.'});
    }
    return res.status(400).json({error:'Unsupported admin action.'});
  }catch(error){console.warn('[Quantum Admin] Action failed:',action);return res.status(502).json({success:false,error:'The database did not confirm the action. Please retry.'});}
}
