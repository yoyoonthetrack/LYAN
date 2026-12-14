const $=s=>document.querySelector(s)
const tabs=['Accueil','Communauté','Opérations','Support','Plus']
const icons=['house','users','briefcase','chat-circle-text','squares-four']
const places=['Guadeloupe','Martinique','Guyane','La Réunion','Saint-Martin']
const tasks=['Entretien du jardin','Cours de piano','Installation de luminaires','Création graphique','Peinture intérieure']
const topics=['Devis à vérifier','Pièce jointe manquante','Question sur le versement','Modification de date','Accès au dossier']
const messages=['Je souhaite vérifier la dernière version du devis.','Je ne retrouve plus le document joint à ma demande.','Où consulter le détail de mon versement ?','Comment proposer une nouvelle date au prestataire ?','Comment retrouver cette mission dans mon profil ?']
const states=['En cours','À valider','Terminée','En litige']
const rows=Array.from({length:35},(_,id)=>({
 id,place:id%5,day:Math.floor(id/5),title:tasks[(id+Math.floor(id/5))%5],
 state:states[(id+Math.floor(id/5))%4],amount:45+(id*17)%155,
 topic:topics[id%5],ticket:id<10,unread:id<5,role:id%2?'Demandeur':'Lyanneur'
}))
let tab=0,area=-1,filter=0
const drafts=new Map()
const chosen=()=>rows.filter(r=>area===-1||r.place===area)
const euro=n=>n.toLocaleString('fr-FR')+' €'
const icon=name=>'<i aria-hidden="true" class="ph-'+name+'"></i>'
const action=(kind,id)=>' data-act="'+kind+'" data-id="'+id+'"'
const cell=(symbol,label,note,kind,id,warn=false)=>'<button class="cell '+(warn?'warn':'')+'"'+action(kind,id)+'>'+icon(symbol)+'<span>'+label+'<small>'+note+'</small></span>'+icon('caret-right')+'</button>'
const mission=r=>cell('briefcase',r.title,places[r.place]+' · '+r.state+' · '+euro(r.amount),'file',r.id,r.state==='En litige')
const ticket=r=>cell('chat-circle-text',r.topic,places[r.place]+' · '+(drafts.has(r.id)?'Brouillon':r.unread?'Nouveau':'En cours'),'thread',r.id,r.unread)
const profile=r=>cell('users','Profil '+(101+r.id),r.role+' · '+places[r.place],'profile',r.id)
const pills=(options,kind,active)=>'<div class="pills">'+options.map((o,i)=>'<button '+action(kind,i)+' aria-pressed="'+(active===i)+'">'+o+'</button>').join('')+'</div>'
const empty='<div class="box">Aucun résultat pour cette sélection.</div>'
function summary(data){
 const daily=Array.from({length:7},(_,i)=>data.filter(r=>r.day===6-i&&r.state==='Terminée').reduce((n,r)=>n+r.amount,0))
 const total=daily.reduce((a,b)=>a+b,0)
 const bars=daily.map((v,i)=>'<rect x="'+(i*44+4)+'" y="'+(70-65*v/Math.max(1,...daily))+'" width="29" height="'+(2+65*v/Math.max(1,...daily))+'" rx="4" fill="'+(i===6?'var(--accent)':'#bce7d9')+'"><title>'+euro(v)+'</title></rect>').join('')
 const alerts=data.filter(r=>r.unread||r.state==='En litige')
 return '<section class="hero">Volume des missions terminées<b>'+euro(total)+'</b><small>7 derniers jours · avant commissions</small><svg viewBox="0 0 300 74" role="img" aria-label="Volumes journaliers en euros '+daily.join(', ')+'">'+bars+'</svg><div class="row"><small>Il y a 6 jours</small><small>Aujourd’hui</small></div></section>'+
 '<div class="split">'+['Lyanneurs','Missions','Non lus'].map((label,i)=>'<button class="stat"'+action(i===0?'helpers':'tab',i+1)+'><small>'+label+'</small><b>'+[data.filter(r=>r.role==='Lyanneur').length,data.length,data.filter(r=>r.unread).length][i]+'</b></button>').join('')+'</div>'+
 '<h2>À traiter</h2>'+alerts.slice(0,3).map(r=>r.unread?ticket(r):mission(r)).join('')+
 '<button class="primary" data-act="alerts">Voir les alertes ('+alerts.length+')</button>'
}
function list(onlyResults=false){
 const groups=[[],['Tous','Lyanneurs','Demandeurs'],['Toutes',...states],['Toutes','Non lues','Brouillons']]
 const text=onlyResults ? $('input').value.toLowerCase().trim() : ''
 const results=chosen().filter(r=>{
   if(tab===3&&!r.ticket)return false
   if(filter&&!(tab===1?r.role===(filter===1?'Lyanneur':'Demandeur'):tab===2?r.state===states[filter-1]:filter===1?r.unread:drafts.has(r.id)))return false
   const label=tab===1?'Profil '+(r.id+101):tab===2?r.title:r.topic
   return (label+' '+places[r.place]).toLowerCase().includes(text)
 })
 return (onlyResults?'':'<input type="search" aria-label="Rechercher" placeholder="Rechercher…">'+pills(groups[tab],'filter',filter)+'<div id="results">')+(results.map([null,profile,mission,ticket][tab]).join('')||empty)+(onlyResults?'':'</div>')
}
function more(){
 return '<h2>Outils</h2>'+cell('envelope','Marketing & e-mails','Séquences et audiences · aperçu','marketing',0)+cell('chart-line-up','Activité des territoires','Répartition des missions terminées','ranking',0)+cell('bell','Alertes','Messages et litiges','alerts',0)+
 '<h2>Apparence</h2>'+pills(['Jade','Lagon','Sable'],'theme',['jade','lagon','sable'].indexOf(document.body.dataset.studio))+
 '<div class="box"><b>Mode démonstration</b><p>Données fictives uniquement. Aucun accès aux comptes, aux paiements ou aux notifications réelles. Les brouillons disparaissent au rechargement.</p></div>'
}
function badges(){
 const n=chosen().filter(r=>r.unread||r.state==='En litige').length
 $('sup').textContent=n||''
}
function render(){
 const main=$('main')
 main.innerHTML='<h1>'+(tab===0?'Vue d’ensemble':tabs[tab])+'</h1><p>Simulation locale · données fictives</p><select aria-label="Territoire">'+['Tous les territoires',...places].map((p,i)=>'<option value="'+(i-1)+'" '+(area===i-1?'selected':'')+'>'+p+'</option>').join('')+'</select><div id="content"></div>'
 $('#content').innerHTML=tab===0?summary(chosen()):tab===4?more():list()
 $('nav').innerHTML=tabs.map((label,i)=>'<button '+action('tab',i)+' aria-current="'+(tab===i?'page':'false')+'">'+icon(icons[i])+label+'</button>').join('')
 $('select').onchange=e=>{area=Number(e.target.value);filter=0;render()}
 if($('input'))$('input').oninput=()=>$('#results').innerHTML=list(true)
 main.scrollTop=0
 badges()
}
function sheet(title,body){
 $('article').innerHTML='<h2>'+title+'</h2>'+body
 if(!$('dialog').open)$('dialog').showModal()
 $('dialog').scrollTop=0
}
function openAction(kind,id){
 const r=rows[id]
 if(['tab','theme','filter','place','helpers'].includes(kind)){
    $('dialog').close()
    if(kind==='tab'){tab=id;filter=0}
    if(kind==='helpers'){tab=1;filter=1}
    if(kind==='theme')document.body.dataset.studio=['jade','lagon','sable'][id]
    if(kind==='place'){area=id;tab=2;filter=3}
    if(kind==='filter'){filter=id;const q=$('input').value;render();$('input').value=q;$('#results').innerHTML=list(true);return}
    render();return
 }
 if(kind==='alerts'){
    const data=chosen()
    sheet('Alertes','<p>Messages non lus et litiges · '+(places[area]||'Tous les territoires')+'</p>'+((data.filter(x=>x.unread).map(ticket).join('')+data.filter(x=>x.state==='En litige').map(mission).join(''))||empty))
 }
 if(kind==='ranking')sheet('Territoires',places.map((p,i)=>cell('map-pin',p,euro(rows.filter(x=>x.place===i&&x.state==='Terminée').reduce((s,x)=>s+x.amount,0)),'place',i)).join(''))
 if(kind==='marketing')sheet('Campagnes','<p>Modèles du Studio · aucune diffusion active</p>'+['Bienvenue','Configurer les versements','Paiement sécurisé','Relance versement'].map((t,i)=>'<div class="box"><span class="tag">J'+[0,3,5,10][i]+'</span> '+t+'</div>').join(''))
 if(kind==='profile')sheet('Profil '+(101+id),'<p>'+r.role+' · '+places[r.place]+'</p>'+mission(r)+(r.ticket?ticket(r):''))
 if(kind==='file')sheet('Mission M-'+(501+id),'<div class="box"><h3>'+r.title+'</h3><p>'+places[r.place]+' · '+r.state+'</p><div class="row">Devis D-'+(301+id)+'<strong>'+euro(r.amount)+'</strong></div></div>'+profile(r)+(r.ticket?ticket(r):'')+'<p>Dossier fictif, en lecture seule.</p>')
 if(kind==='thread'){
    r.unread=false
    render()
    sheet(r.topic,'<p>Profil '+(101+id)+' · '+places[r.place]+'</p><div class="box">'+messages[r.place]+'</div>'+mission(r)+'<label>Réponse locale<textarea maxlength="1200" rows="4" placeholder="Rédiger un brouillon…"></textarea></label><button class="primary" '+action('draft',id)+'>Garder le brouillon</button><p role="status">Aucun message ne sera envoyé.</p>')
    $('textarea').value=drafts.get(id)||''
 }
 if(kind==='draft'){
    const text=$('textarea').value.trim()
    if(text) drafts.set(id,text);else drafts.delete(id)
    $('article [role=status]').textContent=text?'Brouillon conservé jusqu’au rechargement.':'Brouillon retiré.'
    render()
 }
}
document.addEventListener('click',e=>{
 const btn=e.target.closest('button[data-act]')
 if(btn)openAction(btn.dataset.act,Number(btn.dataset.id))
})
render()
