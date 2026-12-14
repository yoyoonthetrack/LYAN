// Aperçu du balisage statique, sans aucun script métier ni requête réseau.
const fs=require('node:fs'), assert=require('node:assert/strict'), cp=require('node:child_process')
const read=f=>fs.readFileSync(f,'utf8')
const src=read('admin.html')
const original=cp.execFileSync('git',['show','7d82c704:admin.html'],{encoding:'utf8'})
const plain=src.replace('    <link rel="stylesheet" href="admin-studio.css?v=1">\n','').replace(' data-studio="jade"','')
const business=plain.split('\n').filter(line=>!line.includes('id="mailOpen"') && !line.includes('src="/marketing/')).join('\n')
// Seul le raccourci Pro change de place. Son adresse et son libellé restent identiques.
const pro='            <a href="business-admin.html" class="business-link" title="Dossiers Pro · Entreprise · Partenariats" aria-label="Dossiers Pro · Entreprise · Partenariats"><i class="ph-bold ph-briefcase"></i> <span>Dossiers Pro · Entreprise · Partenariats</span></a>'
assert.equal(business.split(pro).length,2)
assert(business.includes(pro+'\n        </nav>'))
const restored=business.replace(pro+'\n','').replace('<body class="admin-body">','<body class="admin-body">\n<a href="business-admin.html" class="business-link">Dossiers Pro · Entreprise · Partenariats</a>')
assert.equal(restored,original,'La structure ou les scripts du back-office ont changé')
const theme=read('admin-studio.css')
assert(!/(?:^|[;{\s])(?:display|visibility|pointer-events|z-index|position|opacity|overflow|content)\s*:|!important|@import|url\(/im.test(theme.replaceAll('font-family: var(--studio-face) !important;', '')))
const names=[...src.matchAll(/<a [^>]*data-section="(sec-[\w-]+)"[^>]*>\s*<div class="admin-nav-item-left"><i [^>]+><\/i>\s*<span>([^<]+)<\/span>/g)].map(m=>[m[1],m[2]])
const ids=[...src.matchAll(/<section id="(sec-[\w-]+)" class="admin-section/g)].map(m=>m[1])
assert.equal(ids.length,35)
assert.deepEqual(names.map(n=>n[0]).sort(),ids.sort())
const image=(path,type)=>'data:'+type+';base64,'+fs.readFileSync(path).toString('base64')
const icons=read('vendor/phosphor/phosphor.css').replace(/url\("\.\/(Phosphor[\w-]*\.woff2)"\)/g,(_,f)=>'url('+image('vendor/phosphor/'+f,'font/woff2')+')')
const css=['bokantaj-map.css','admin-style.css','lyann-palette-v31b.css','editorial-highlights.css','admin-design-v2.css','finance-desk.css','business.css'].map(read).join('\n')
 .replace(/@import[^;]+;/g,'').replace(/url\([^)]*\)/g,'none')
const body=src.slice(src.indexOf('<aside class="admin-sidebar">'),src.indexOf('</main>')+7)
 .replace(/<!--[\s\S]*?-->/g,'').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'')
 .replace(/\s(?:on\w+|src|href|action|formaction|srcset|poster|target)\s*=\s*(?:"[^"]*"|'[^']*'|[^ >]+)/gi,'')
 .replace(/<input[^>]*type="(?:file|password)"[^>]*>/gi,'')
 .replace(/Chargement[^<\n]*?(?:…|\.\.\.)/g,'Aperçu hors ligne')
assert(!/<(?:script|iframe|object|embed|link|base)\b|\son\w+\s*=|\b(?:src|href|action)\s*=/i.test(body))
const doc='<!doctype html><html lang="fr"><head><meta charset="utf-8"><style>'+icons+
 '@font-face{font-family:Outfit;font-weight:300 900;src:url('+image('vendor/fonts/outfit-latin.woff2','font/woff2')+')}'+css+
 '</style><style>'+theme+'</style></head><body class="admin-body"><div id="adminShellView" data-studio="jade" style="display:flex;width:100%;min-height:100vh">'+body+'</div></body></html>'
function client(){
 const frame=document.querySelector('iframe'),choose=document.querySelector('select')
 const style=document.querySelector('#style')
 for(const [id,label] of names)choose.add(new Option(label,id))
 function display(){
    const d=frame.contentDocument
    const current=choose.value
    const link=d.querySelector('[data-section="'+current+'"]')
    d.querySelectorAll('.admin-section').forEach(s=>s.classList.toggle('active',s.id===current))
    d.querySelectorAll('nav [data-section]').forEach(a=>a.classList.toggle('active',a===link))
    link.closest('details').open=true
    d.querySelector('#adminHeaderTitle').textContent=choose.selectedOptions[0].textContent
    d.querySelector('#adminHeaderCrumb').textContent=link.closest('details').querySelector('summary').textContent
    d.querySelector('.admin-sidebar').classList.remove('mobile-open')
    d.documentElement.scrollTop=0
    d.querySelector('.admin-content').scrollTop=0
 }
 frame.onload=()=>{
    const d=frame.contentDocument
    const values={adminEnvPillLabel:'Démo locale',adminHeaderUsernameText:'Démo',kpiTotalUsers:'1 284',kpiOpenRequests:'92',kpiGmv:'8 250 €',kpiRevenue:'859 €',kpiActiveBots:'4',kpiBokantajApproved:'38',kpiOpenDisputes:'2',attentionRecent:'Exemple sur les cinq territoires',pilotageActionList:'3 demandes à vérifier · 2 litiges ouverts'}
    for(const [id,text] of Object.entries(values))if(d.getElementById(id))d.getElementById(id).textContent=text
    d.querySelector('#adminHeaderAvatar').src=logo
    d.querySelectorAll('nav [data-section]').forEach(a=>{
       a.setAttribute('role','button');a.tabIndex=0
       a.onclick=()=>{choose.value=a.dataset.section;display()}
       a.onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();a.click()}}
    })
    d.querySelectorAll('input,button,select,textarea').forEach(el=>{el.disabled=true;el.title='Aperçu visuel uniquement'})
    const toggle=d.querySelector('#toggleAdminSidebarMobileBtn')
    toggle.disabled=false
    toggle.onclick=()=>d.querySelector('.admin-sidebar').classList.toggle('mobile-open')
    const table=d.querySelector('#usersAdminTableBody')
    if(table){
       table.replaceChildren()
       for(const [i,region] of ['Guadeloupe','Martinique','Guyane','La Réunion','Saint-Martin'].entries()){
          const tr=d.createElement('tr')
          for(const text of ['Profil fictif '+(i+1),region,i%2?'À vérifier':'Vérifié',i+1+' missions',i%2?'Plus':'Gratuit','Lecture seule']){
             const td=d.createElement('td');td.textContent=text;tr.append(td)
          }
          table.append(tr)
       }
    }
    choose.onchange=display
    style.onclick=()=>{
       const shell=d.querySelector('#adminShellView')
       if(shell.hasAttribute('data-studio'))shell.removeAttribute('data-studio')
       else shell.dataset.studio='jade'
       style.textContent=shell.hasAttribute('data-studio')?'Voir l’original':'Revenir à Jade'
    }
    document.querySelector('#size').onchange=e=>frame.style.width=e.target.value
    display()
 }
 frame.srcdoc=doc
}
const encode=x=>JSON.stringify(x).replaceAll('<','\\u003c')
const js='const names='+encode(names)+',logo='+encode(image('logo-app-256.png','image/png'))+',doc='+encode(doc)+';('+client.toString()+')()'
new Function(js)
const out=`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src 'self' about:; img-src data:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; form-action 'none'">
<title>LYANN Studio · 35 rubriques</title>
<style>body{margin:0;background:#e3ebe6;display:flex;flex-direction:column;height:100dvh;font:14px 'Avenir Next',sans-serif}
header{background:#153e33;color:white;display:flex;flex-wrap:wrap;gap:10px;padding:12px 18px;align-items:center}
b{font-size:17px}small{margin-right:auto}select,button{font:inherit;max-width:100%;background:#fff;color:#163e34;border:0;border-radius:10px;padding:9px;cursor:pointer}
button{background:#fee2a5}iframe{flex:1;border:0;max-width:100%;margin:auto;width:100%;min-height:0}</style>
<header><b>LYANN Studio</b><small>Démo statique · données fictives · actions métier désactivées</small>
<select aria-label="Rubrique"></select><select id="size" aria-label="Largeur"><option value="100%">Bureau</option><option value="820px">Tablette</option><option value="390px">Mobile</option></select>
<button id="style">Voir l’original</button></header>
<iframe sandbox="allow-same-origin" title="Comparaison du back-office"></iframe><script>${js}</script></html>`
fs.writeFileSync('/tmp/LYANN-Studio-35.html',out)
console.log('35 rubriques, identité du HTML métier, styles et isolation vérifiés')
