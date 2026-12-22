export const STAGING_PROJECT_ID='nxlsdfhyutohodstmnem'

export function assertStagingEnvironment(environment){
 const expectedUrl=`https://${STAGING_PROJECT_ID}.supabase.co`
 const configuredUrl=String(environment?.VITE_SUPABASE_URL||'').trim()
 const anonKey=String(environment?.VITE_SUPABASE_ANON_KEY||'').trim()
 if(!configuredUrl||!anonKey){
  throw new Error(`Staging build requires VITE_SUPABASE_URL=${expectedUrl} and a staging VITE_SUPABASE_ANON_KEY.`)
 }
 let parsedUrl
 try{parsedUrl=new URL(configuredUrl)}
 catch{throw new Error(`Staging build requires the exact staging Supabase URL: ${expectedUrl}.`)}
 if(
  parsedUrl.protocol!=='https:'
  ||parsedUrl.hostname!==`${STAGING_PROJECT_ID}.supabase.co`
  ||parsedUrl.port
  ||parsedUrl.pathname!=='/'
  ||parsedUrl.search
  ||parsedUrl.hash
 ){
  throw new Error(`Staging build blocked: the Supabase URL must target ${expectedUrl}.`)
 }
}
