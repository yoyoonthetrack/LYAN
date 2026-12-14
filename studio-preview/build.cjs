const fs=require('node:fs'),assert=require('node:assert/strict')
const read=f=>fs.readFileSync(f,'utf8'),data=f=>fs.readFileSync(f).toString('base64')
const source=read('admin.html').split('<nav class="admin-nav"')[1].split('</nav>')[0]
const groups=source.split('<details').slice(1)
const nav=groups.map((group,i)=>{
 const title=group.match(/<summary[^>]*>([^<]+)/)[1]
 const items=[...group.matchAll(/admin-nav-item-left"><i class="([^"]+)"><\/i>\s*<span>([^<]+)<\/span>/g)]
 return '<details '+(i<3?'open':'')+'><summary>'+title+'</summary>'+items.map(([,icon,text],j)=>'<button class="admin-nav-item '+(!i&&!j?'active':'')+'"><i aria-hidden="true" class="'+icon+'"></i>'+text+'</button>').join('')+'</details>'
}).join('')
assert.equal(groups.length,7)
assert.equal(nav.split('<button').length-1,35)
const icons=read('vendor/phosphor/phosphor.css').split('\n').filter(s=>s.startsWith('.ph-bold.ph-')&&s.includes(':before')&&(nav+read('studio-preview/client.js')).includes(s.split('.')[2].split(':')[0])).join('\n')
const fonts='@font-face{font-family:Icons;src:url(data:font/woff2;base64,'+data('vendor/phosphor/Phosphor-Bold.woff2')+')}@font-face{font-family:Outfit;font-weight:300 900;src:url(data:font/woff2;base64,'+data('vendor/fonts/outfit-latin.woff2')+')}'
const html=read('studio-preview/page.html').replace('/*ASSETS*/',()=>fonts+icons).replace('/*THEME*/',()=>read('admin-studio.css')).replace('LOGO','data:image/png;base64,'+data('logo-app-256.png')).replace('NAVIGATION',()=>nav).replace('/*CLIENT*/',()=>read('studio-preview/client.js'))
new Function(html.split('<script>')[1].split('</script>')[0])
assert(!/https?:\/\/|fetch\(|XMLHttpRequest|<script src/.test(html))
fs.writeFileSync('/tmp/LYANN-Admin-Studio.html',html)
console.log(groups.length,nav.split('<button').length-1,html.length)
