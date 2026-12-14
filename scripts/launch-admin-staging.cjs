// Standalone local preview. Never imports a production env file.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http')
const {parseEnv}=require('node:util')
const {execFileSync}=require('node:child_process')
const ref='tdktfbtqceldlaeqjtow'
const dir=path.resolve(__dirname,'..')
process.chdir(dir)
const file=process.argv[2]||path.join(dir,'.env.staging-v2')
if(path.basename(file)!=='.env.staging-v2'||['.env','.env.local'].some(n=>fs.existsSync(path.join(dir,n))))throw Error('Dossier de recette non isolé')
const port=process.argv[3]||'8797'
if(!['8797','8798'].includes(port))throw Error('Port de recette incorrect')
const config=parseEnv(fs.readFileSync(file,'utf8'))
const url='https://'+ref+'.supabase.co'
if(config.SUPABASE_URL?.replace(/\/$/,'')!==url)throw Error('Projet de recette incorrect')
for(const [name,role] of [['SUPABASE_ANON_KEY','anon'],['SUPABASE_SERVICE_ROLE_KEY','service_role']]){
 let token
 try{token=JSON.parse(Buffer.from(config[name].split('.')[1],'base64url'))}catch{throw Error('Clé de recette illisible')}
 if(token.ref!==ref||token.role!==role||!(token.exp>Date.now()/1000))throw Error('Clé de recette incompatible')
}
const commit=execFileSync('git',['rev-parse','HEAD'],{cwd:dir,encoding:'utf8'}).trim()
for(const k of Object.keys(process.env))if(!['PATH','HOME','TMPDIR','LANG','TZ','NODE_USE_ENV_PROXY','HTTPS_PROXY','HTTP_PROXY','NO_PROXY','https_proxy','http_proxy','no_proxy'].includes(k))delete process.env[k]
Object.assign(process.env,{
 LYANN_RELEASE_SHA:commit,LYANN_RUNTIME:'staging',LYANN_SUPABASE_LOCK:ref,LYANN_E2E_WRITE_PROJECT_REF:ref,
 SUPABASE_URL:url,LYANN_SUPABASE_URL:url,SUPABASE_ANON_KEY:config.SUPABASE_ANON_KEY,
 LYANN_SUPABASE_ANON_KEY:config.SUPABASE_ANON_KEY,SUPABASE_SERVICE_ROLE_KEY:config.SUPABASE_SERVICE_ROLE_KEY,
 LYANN_ALLOW_LOOPBACK_ORIGINS:'1',MAIL_MODE:'dry-run',PUSH_AUTOMATIC_ENABLED:'false',PORT:port
})
const app=require('../api/server')
const host='127.0.0.1:'+port
const server=http.createServer((req,res)=>{
 const deny=()=>{res.writeHead(403);res.end('Preview restreinte')}
 if(req.headers.host!==host || (req.headers.origin && req.headers.origin!=='http://'+host))return deny()
 let pathname
 try{pathname=decodeURIComponent(new URL(req.url,'http://'+host).pathname)}catch{return deny()}
 if(pathname.includes('..')||pathname.includes('\\')||pathname.includes('%'))return deny()
 if(pathname.startsWith('/v1/')){
    if(!/^\/v1\/(runtime\/identity$|admin\/|me\/support\/|marketing\/preference$)/.test(pathname))return deny()
    const memberPost=req.method==='POST' && ['/v1/me/support/touch','/v1/marketing/preference'].includes(pathname)
    if(!memberPost&&!['GET','HEAD','OPTIONS'].includes(req.method)&&!/^\/v1\/admin\/(marketing(?:\/|$)|support\/|session\/start$|operations\/helpdesk(?:\/|$))/.test(pathname))return deny()
 }else if(!/^\/(?:[\w-]+(?:\.(?:html|js|css|svg|png|webp|jpg))?|(?:assets|vendor|sounds)\/[\w./-]+|marketing\/(?:email|admin|targeting|preference)\.js)?$/.test(pathname))return deny()
 res.setHeader('Content-Security-Policy',"connect-src 'self' "+url+" wss://"+ref+".supabase.co; frame-ancestors 'none'; base-uri 'self'")
 res.setHeader('Referrer-Policy','no-referrer')
 app(req,res)
})
async function start(){
 const headers={apikey:config.SUPABASE_ANON_KEY}
 const health=await fetch(url+'/auth/v1/health',{headers,signal:AbortSignal.timeout(20000)})
 if(!health.ok)throw Error('Staging Auth indisponible')
 const roles=await fetch(url+'/rest/v1/admin_members?select=role_id,admin_roles!role_id(code)&status=eq.ACTIVE&limit=1',{
   headers:{apikey:config.SUPABASE_SERVICE_ROLE_KEY,Authorization:'Bearer '+config.SUPABASE_SERVICE_ROLE_KEY},signal:AbortSignal.timeout(20000)
 })
 if(!roles.ok||!(await roles.json())[0]?.admin_roles?.code)throw Error('Contrôle des rôles impossible')
 server.listen(Number(port),'127.0.0.1',()=>console.log('http://'+host+'/admin.html',commit))
}
start().catch(e=>{console.error('Staging inaccessible',e.cause?.code||e.message);process.exitCode=1})
