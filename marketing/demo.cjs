// Génère une page hors ligne en réutilisant les composants du back-office.
const fs = require('node:fs');
const path = require('node:path');
const {photos,asset}=require('./email');
const read = name => fs.readFileSync(path.join(__dirname,name),'utf8');
const data = name => 'data:image/'+(name.endsWith('jpg')?'jpeg':name.split('.').pop())+';base64,'+
    fs.readFileSync(path.join(__dirname,'..',name)).toString('base64');
const pictures=Object.fromEntries(photos.filter(p=>p!=='custom').map(p=>[p,data(asset(p))]));
function demo(){
    const {matches,places}=MailTargeting;
    const codes=Object.keys(places);
    const profiles=Array.from({length:240},(_,i)=>({
        home:codes[i%5],pro:i%3===0,consent:i%7!==0,service:i%4!==0,
        missions:Array.from({length:i%8},(_,n)=>({
            status:n===6?'CANCELLED':'COMPLETED',role:i%3===1?'client':'helper',
            area:n===0?codes[i%5]:codes[(i+n)%5]
        }))
    }));
    const original=LyannMail.render;
    LyannMail.render=(c,n)=>{
        const msg=original(c,n,'#','');
        msg.html=msg.html.replace('/logo-app-256.png',logo)
            .replace(LyannMail.asset(c.photo),studioPictures[c.photo]).replace(/href="[^"]*"/g,'href="#"');
        return msg;
    };
    const campaigns=LyannMail.templates.map((t,i)=>({...t,id:String(i+1),active:false,simulation:true}));
    const history=[], segments=[];
    function cards(){
        const main=document.querySelector('main');
        main.replaceChildren(...campaigns.map(row=>{
            const div=document.createElement('div');
            const title=document.createElement('h2'), frame=document.createElement('iframe');
            title.textContent=(row.rules?.kind==='completion'?'Fin de mission':row.rules?.kind==='once'?'Ponctuelle':'J'+row.days)+' · '+row.content.subject;
            frame.setAttribute('sandbox','');
            frame.title=row.content.subject;
            frame.srcdoc=LyannMail.render(row.content,'Alex').html;
            div.append(title,frame);
            return div;
        }));
    }
    window.fetchWithAdminAuth=async(endpoint,opts)=>{
        const row=opts?.body && JSON.parse(opts.body);
        let result={campaigns,history,segments,live:false};
        if(endpoint.endsWith('/outcomes')) result=[];
        else if(endpoint.endsWith('/segments')){
            result={...row,id:String(segments.length+1)};
            segments.push(result);
        }else if(endpoint.endsWith('/estimate')){
            result={demo:true,count:profiles.filter(p=>matches(p,row.rules)&&(row.audience!=='payout'||p.service)).length};
        }else if(endpoint.endsWith('/test')){
            result={simulation:true};
        }else if(row){
            const saved=campaigns.find(c=>c.id===row.id);
            if(row.pause) saved.active=false;
            else if(saved)Object.assign(saved,row);
            else campaigns.push({...row,id:String(campaigns.length+1),simulation:true,active:false});
            result={id:saved?.id||campaigns.at(-1).id};
            cards();
        }
        return {ok:true,json:async()=>structuredClone(result)};
    };
    cards();
    for(const b of document.querySelectorAll('[data-size]')) b.onclick=()=>{
        document.querySelector('main').style.setProperty('--width',b.dataset.size);
    };
    if(location.hash==='#studio') document.getElementById('mailOpen').click();
}
const page=`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; frame-src 'self' about:">
<title>LYANN · Studio marketing</title><style>
body{font:16px 'Avenir Next',Avenir,sans-serif;color:#204b3d;background:#f3f5f1;margin:3% auto;max-width:1200px;padding:0 16px}
button{cursor:pointer;font:inherit;border:none;border-radius:40px;padding:12px 18px;background:white;color:inherit;margin:4px}
#mailOpen{background:#194e40;color:white}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,460px),1fr));gap:20px}
iframe{width:100%;max-width:var(--width,580px);height:880px;border:none;display:block;margin:auto}
h2{font-size:18px;overflow-wrap:anywhere}header{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap}
small{letter-spacing:2px}h1,h2{font-weight:600;letter-spacing:-.6px}</style>
<header><div><small>LYANN / STUDIO MARKETING</small><h1>Les campagnes</h1></div>
<button id="mailOpen">Ouvrir le back-office →</button></header>
<p>Démo hors ligne · 240 profils fictifs. Les modifications disparaissent au rechargement. Aucun envoi.</p>
<button data-size="580px">Ordinateur</button><button data-size="360px">Mobile</button><main></main>
<script>${read('email.js')}</script><script>${read('targeting.js')}</script>
<script>window.studioPictures=${JSON.stringify(pictures)};const logo="${data('logo-app-256.png')}";</script>
<script>${read('admin.js')}</script><script>(${demo.toString()})();</script></html>`;
for(const s of page.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Function(s[1]);
fs.writeFileSync('/tmp/LYANN-Marketing.html',page);
