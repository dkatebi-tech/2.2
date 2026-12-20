import { createClient } from 'npm:@supabase/supabase-js@2'
const allowedHeaders='authorization, x-client-info, apikey, content-type'
const cors={ 'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':allowedHeaders,'Access-Control-Allow-Methods':'POST, OPTIONS' }
function respond(body:unknown,status=200){return new Response(JSON.stringify(body),{status,headers:{...cors,'Content-Type':'application/json'}})}
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response('ok',{headers:cors})
 if(req.method!=='POST')return respond({error:'Method not allowed'},405)
 const url=Deno.env.get('SUPABASE_URL')||''
 const publishable=Deno.env.get('SUPABASE_ANON_KEY')||''
 const service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||''
 if(!url||!publishable||!service)return respond({error:'Server not configured'},500)
 const authHeader=req.headers.get('Authorization')||''
 if(!authHeader.startsWith('Bearer '))return respond({error:'Unauthorized'},401)
 const caller=createClient(url,publishable,{global:{headers:{Authorization:authHeader}},auth:{persistSession:false}})
 const {data:{user},error:authError}=await caller.auth.getUser()
 if(authError||!user)return respond({error:'Unauthorized'},401)
 const admin=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}})
 const {data:profile,error:profileError}=await admin.from('profiles').select('role,active').eq('id',user.id).single()
 if(profileError||!profile?.active||profile.role!=='admin')return respond({error:'Forbidden'},403)
 let body:Record<string,unknown>
 try{body=await req.json()}catch{return respond({error:'Invalid JSON'},400)}
 const fullName=typeof body.fullName==='string'?body.fullName.trim():''
 const email=typeof body.email==='string'?body.email.trim().toLowerCase():''
 const role=body.role
 const projectId=body.projectId
 if(fullName.length<2||fullName.length>120||!/^\S+@\S+\.\S+$/.test(email)||!['manager','engineer','viewer'].includes(String(role)))return respond({error:'Invalid fields'},400)
 if(projectId!==null&&projectId!==undefined&&projectId!==''&&!/^[0-9a-f-]{36}$/i.test(String(projectId)))return respond({error:'Invalid project'},400)
 if(projectId){const {data:project}=await admin.from('projects').select('id').eq('id',projectId).maybeSingle();if(!project)return respond({error:'Project not found'},400)}
 const {data:invited,error:inviteError}=await admin.auth.admin.inviteUserByEmail(email)
 if(inviteError||!invited.user)return respond({error:'Could not invite user. Email may already exist.'},400)
 const uid=invited.user.id
 const {error:insertError}=await admin.from('profiles').insert({id:uid,full_name:fullName,role,active:true})
 if(insertError){await admin.auth.admin.deleteUser(uid);return respond({error:'Could not create profile'},500)}
 if(projectId){const {error:memberError}=await admin.from('project_members').insert({user_id:uid,project_id:projectId})
 if(memberError){await admin.from('profiles').delete().eq('id',uid);await admin.auth.admin.deleteUser(uid);return respond({error:'Could not assign project'},500)}}
 return respond({ok:true})
})
