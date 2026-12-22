import test from 'node:test'
import assert from 'node:assert/strict'
import {assertStagingEnvironment,STAGING_PROJECT_ID} from './stagingConfig.js'

test('requires a staging URL and anon key',()=>{
 assert.throws(()=>assertStagingEnvironment({}),/VITE_SUPABASE_URL=.*VITE_SUPABASE_ANON_KEY/)
})

test('accepts only the designated HTTPS staging project',()=>{
 assert.doesNotThrow(()=>assertStagingEnvironment({
  VITE_SUPABASE_URL:`https://${STAGING_PROJECT_ID}.supabase.co`,
  VITE_SUPABASE_ANON_KEY:'test-staging-anon-key'
 }))
 assert.throws(()=>assertStagingEnvironment({
  VITE_SUPABASE_URL:'https://yqqozkaaqryuaujnrwvs.supabase.co',
  VITE_SUPABASE_ANON_KEY:'test-key'
 }),/Staging build blocked/)
 assert.throws(()=>assertStagingEnvironment({
  VITE_SUPABASE_URL:`http://${STAGING_PROJECT_ID}.supabase.co`,
  VITE_SUPABASE_ANON_KEY:'test-key'
 }),/Staging build blocked/)
})
