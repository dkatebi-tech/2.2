import {defineConfig,loadEnv} from 'vite'
import {assertStagingEnvironment} from './src/stagingConfig.js'

export default defineConfig(({mode})=>{
 if(mode==='staging')assertStagingEnvironment(loadEnv(mode,process.cwd(),'VITE_'))
 return {}
})
