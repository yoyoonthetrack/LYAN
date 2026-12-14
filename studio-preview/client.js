const $=s=>document.querySelector(s)
const regions=['Guadeloupe','Martinique','Guyane','La Réunion','Saint-Martin']
const labels=['Inscriptions','Annonces','Missions terminées','Volume des missions']
const missions=['Entretien du jardin','Installation de luminaires','Cours de piano','Montage de mobilier','Livraison de courses','Photographie','Création graphique','Peinture intérieure','Cours de natation','Assistance informatique']
const fmt=(v,m)=>v.toLocaleString('fr-FR')+(m===3?' €':'')
let metric=2
const territory=$('#region')
regions.forEach((r,i)=>territory.add(new Option(r,i)))
const total=list=>list.reduce((a,b)=>a+b,0)
function series(m,t,n,previous=false){
    const data=Array.from({length:n},(_,i)=>{
        const d=180-n+i-(previous?n:0)
        return regions.reduce((sum,_,r)=>{
            if(t!==-1&&r!==t)return sum
            const w=[1,.73,.34,.56,.18][r]
            const k=w*(.67+d/350+.15*Math.sin(d*.45+r)+.19*Math.cos(d*1.33+r))
            const volume=Math.round(k*6)
            return sum+[Math.round(15*k),Math.round(10*k),volume,volume*(62+(d*13+r*5)%48)][m]
        },0)
    })
    const step=n===90?6:n===30?2:1
    return data.filter((_,i)=>i%step===0).map((_,i)=>total(data.slice(i*step,(i+1)*step)))
}
function date(offset){
    return new Date(2026,11,14-offset).toLocaleDateString('fr-FR',{day:'numeric',month:'short'})
}
function draw(){
    const n=Number($('#period').value),t=Number(territory.value)
    $('#caption').textContent=(regions[t]||'Les cinq territoires')+'  ·  '+date(n-1)+' – '+date(0)+' 2026'
    $('#cards').replaceChildren(...labels.map((label,m)=>{
        const v=total(series(m,t,n)),p=total(series(m,t,n,true))
        const diff=p?((v/p-1)*100).toLocaleString('fr-FR',{maximumFractionDigits:1,signDisplay:'always'})+' %':'—'
        const el=document.createElement('button')
        el.className='kpi-card'+(m===metric?' current':'')
        el.setAttribute('aria-pressed',m===metric)
        el.innerHTML='<span class="row">'+label+'<i class="ph-bold '+['ph-users','ph-megaphone','ph-check-circle','ph-wallet'][m]+'"></i></span><span class="value"><b>'+fmt(v,m)+'</b><small>'+diff+'</small></span>'
        el.onclick=()=>{metric=m;draw();$('#cards').children[m].focus({preventScroll:true})}
        if(m===metric)$('#trend').textContent=diff
        return el
    }))
    const a=series(metric,t,n),b=series(metric,t,n,true),max=Math.max(...a,...b,1)
    const pts=arr=>arr.map((v,i)=>[i*600/(arr.length-1),190-v*172/max])
    const line=arr=>'M'+pts(arr).map(x=>x.join(' ')).join(' L')
    $('#chartTitle').textContent=labels[metric]
    $('#plot').innerHTML='<defs><linearGradient id="fill" x2="0" y2="1"><stop stop-color="var(--brand)" stop-opacity=".22"/><stop offset="1" stop-color="var(--brand)" stop-opacity="0"/></linearGradient></defs>'+
    [20,62,104,146,188].map(y=>'<path d="M0 '+y+'H600" stroke="var(--line)" stroke-dasharray="4 5"/>').join('')+
    '<path d="'+line(a)+' L600 200 H0 Z" fill="url(#fill)"/><path d="'+line(b)+'" stroke="var(--accent)" stroke-width="2.5" fill="none" stroke-dasharray="6 5"/><path d="'+line(a)+'" stroke="var(--brand)" stroke-linejoin="round" stroke-width="3.5" fill="none"/>'+
    pts(a).map(([x,y],i)=>'<circle cx="'+x+'" cy="'+y+'" r="4" fill="var(--brand)" stroke="var(--panel)"><title>'+date(n-1-i*n/a.length)+' · '+fmt(a[i],metric)+'</title></circle>').join('')
    $('#dates').innerHTML=[0,1,2,3].map(i=>'<span>'+date(Math.round((n-1)*(1-i/3)))+'</span>').join('')
    $('#rankTitle').textContent=labels[metric]+' · '+n+' jours'
    const sums=regions.map((_,i)=>total(series(metric,i,n)))
    $('#regionList').replaceChildren(...regions.map((name,i)=>{
        const btn=document.createElement('button')
        btn.setAttribute('aria-pressed',t===i)
        btn.innerHTML='<span class="row">'+name+'<b>'+fmt(sums[i],metric)+'</b></span><span class="track"><span style="width:'+sums[i]*100/Math.max(...sums)+'%"></span></span>'
        btn.onclick=()=>{territory.value=String(t===i?-1:i);draw();$('#regionList').children[i].focus({preventScroll:true})}
        return btn
    }))
    list()
}
function show(title,description){
    $('dialog h2').textContent=title
    $('dialog p').textContent=description
    $('dialog').showModal()
}
function list(){
    const t=Number(territory.value),q=$('#search').value.trim().toLowerCase()
    const rows=[]
    missions.forEach((name,i)=>{
        const r=i%5,status=['Terminée','En cours','À valider'][i%3],price=65+i*12
        if((t!==-1&&t!==r)||!(name+' '+regions[r]+' '+status).toLowerCase().includes(q))return
        const tr=document.createElement('tr')
        tr.innerHTML='<td>'+name+'</td><td>'+regions[r]+'</td><td><span class="tag">'+status+'</span></td><td>'+price+' €</td><td><button>Consulter →</button></td>'
        tr.querySelector('button').onclick=()=>show(name,regions[r]+' · '+status+' · '+price+' € · Dossier fictif en lecture seule.')
        rows.push(tr)
    })
    $('tbody').replaceChildren(...rows)
    if(!rows.length)$('tbody').innerHTML='<tr><td colspan="5">Aucune mission pour ces filtres.</td></tr>'
}
function theme(name){
    document.body.dataset.studio=name
    for(const b of document.querySelectorAll('[data-theme]')) b.setAttribute('aria-pressed',b.dataset.theme===name)
}
for(const b of document.querySelectorAll('[data-theme]'))b.onclick=()=>theme(b.dataset.theme)
for(const b of document.querySelectorAll('nav button'))b.onclick=()=>{
    if(b.classList.contains('active'))window.scrollTo(0,0)
    else show(b.textContent,'Aperçu du tableau de bord uniquement. Cette rubrique reste dans le back-office existant. Aucune action réelle dans cette maquette.')
}
$('#menu').onclick=()=>$('#menu').setAttribute('aria-expanded',$('nav').classList.toggle('open'))
$('#period').onchange=territory.onchange=draw
$('#search').oninput=list
theme(['lagon','sable'].includes(location.hash.slice(1))?location.hash.slice(1):'jade')
draw()
