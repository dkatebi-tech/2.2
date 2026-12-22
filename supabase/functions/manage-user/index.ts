import { createClient } from 'npm:@supabase/supabase-js@2'
import { createManageUserHandler } from './handler.js'

Deno.serve(createManageUserHandler({
  createClient,
  getEnv: name => Deno.env.get(name),
}))
