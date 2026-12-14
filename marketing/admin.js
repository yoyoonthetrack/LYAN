(() => {
    const { templates, photos, focus, pages, render, validate } = window.LyannMail;
    const {places, defaults, rules} = window.MailTargeting;
    const dialog = document.createElement('dialog');
    document.body.append(dialog);
    const host = document.createElement('div');
    dialog.append(host);
    const ui = host.attachShadow({ mode: 'open' });
    dialog.style.cssText = 'width:min(1360px,96vw);height:94vh;border:0;border-radius:22px;padding:0;background:#f4f6f4';
    ui.innerHTML = `<style>
 :host{color:#203f33;font:15px/1.5 system-ui}main{padding:22px}
 header,footer{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
 strong{margin-right:auto;font-size:21px}section{display:grid;grid-template-columns:210px 1fr 1.25fr;gap:18px;margin:18px 0}
 input,textarea,select,button{font:inherit;color:inherit;padding:9px;border-radius:12px;border:1px solid #ddd;background:white;box-sizing:border-box}
 button{cursor:pointer;font-weight:600}button:hover,button[aria-current=true]{background:#f9e6b8}
 button.primary{background:#4a7c59;color:white}label,nav button,input,textarea,select{display:block;width:100%;margin-bottom:9px}
 nav button{text-align:left;overflow-wrap:anywhere}iframe{display:block;width:100%;height:630px;border:0;margin:10px auto}
 form,article,nav{min-width:0}output{color:#81420c}#log{overflow-wrap:anywhere}
 @media(max-width:850px){section{grid-template-columns:1fr}}

 :host{font:14px/1.5 'Avenir Next',Avenir,'Segoe UI','Helvetica Neue',sans-serif;color:#1e4036}
 main{padding:clamp(14px,2vw,28px);background:#f4f6f4}
 header{padding-bottom:18px;border-bottom:1px solid #dce5df}
 strong{font-weight:600;letter-spacing:-.6px}
 header strong{font-size:25px}
 #mode{background:#fff1cc;color:#795913;padding:5px 12px;border-radius:20px;font-size:12px}
 #stats,#log,small{color:#61746e}
 section{grid-template-columns:minmax(180px,.85fr) minmax(300px,1.4fr) minmax(350px,1.85fr);align-items:start;gap:16px}
 form,article{background:white;border:1px solid #e1e8e3;border-radius:19px;padding:18px;box-shadow:0 4px 15px #173e3105}
 article{position:sticky;top:10px}
 button,input,select,textarea{font-family:inherit;font-size:14px;border:1px solid #dce5df;border-radius:10px;padding:10px 12px;line-height:1.45}
 label{font-size:13px;font-weight:600;margin-bottom:15px}
 input,textarea,select{margin-top:6px;font-weight:400;background:#fafbf9;color:#29463d}
 textarea{resize:vertical;line-height:1.6}
 :focus-visible{outline:2px solid #6ba18b;outline-offset:2px}
 button{font-weight:600}
 button:hover{background:#edf3ef}
 button.primary,#new{background:#184d3f;color:white;border-color:#184d3f}
 nav button{padding:14px;border-radius:13px}
 nav button[aria-current=true]{background:#e1efe7;color:#154b38;border-color:#9ec3af}
 nav span{display:block;font-size:11px;text-transform:uppercase;letter-spacing:1px;margin-bottom:7px;color:#547766}
 footer{margin-top:16px;gap:6px}
 iframe{border-radius:14px;margin:14px auto 0;height:68vh}
 #log div{padding:12px 0;border-bottom:1px solid #dde5df}
 @media(max-width:960px){section{grid-template-columns:1fr 1fr}nav{grid-column:1/-1}#list{display:grid;gap:6px;grid-template-columns:1fr 1fr}}
 @media(max-width:700px){section{display:block}form,article{margin:12px 0;padding:14px}article{position:static}header strong{width:100%}input,textarea,select{font-size:16px}}
 [hidden]{display:none!important}
 summary{cursor:pointer;color:#21624e;font-weight:600;padding:10px 0}
 #report{margin-bottom:18px;background:white;padding:8px 18px;border-radius:14px}
 #outcomes p{border-top:1px solid #dbe3de;padding:12px 0;overflow-wrap:anywhere}
 #pushCard,#inboxCard{padding:15px;margin:10px 0;border-radius:16px;background:#edf2ef;overflow-wrap:anywhere}
 #inboxCard{background:#fff6e2}
 #pushCard h3,#inboxCard h3{margin:5px 0}
 #metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-top:16px}
 #metrics div{background:white;border:1px solid #e1e8e3;border-radius:16px;padding:14px 18px;color:#60766b}
 #metrics b{display:block;font-size:26px;letter-spacing:-1px;color:#194e40}
 #metrics div:first-child{background:#194e40;color:#d4e9de}#metrics div:first-child b{color:white}
 #steps{display:flex;gap:4px;margin-bottom:20px;background:#f1f5f2;border-radius:12px;padding:4px}
 #steps button{flex:1;padding:9px 3px;border:0;background:transparent;color:#53675e;font-size:13px}
 #steps [aria-selected=true]{background:white;color:#174b3d;box-shadow:0 1px 6px #143d3114}
 #homes{display:flex;flex-wrap:wrap;gap:6px;margin:9px 0}
 #homes label{width:auto;margin:0;cursor:pointer}
 #homes span{display:block;padding:7px 11px;border:1px solid #dce6df;border-radius:30px}
 #homes input{position:absolute;opacity:0;width:1px}
 #homes input:checked+span{background:#194e40;color:white}
 #homes input:focus-visible+span{outline:2px solid #74bda6}
 #estimate{background:#edf6f1;border-radius:14px;padding:15px;margin:15px 0}
 #estimate b{display:block;font-size:20px}
 #summary{display:block;margin:10px 0;color:#255743;overflow-wrap:anywhere}
 #library{display:grid;grid-template-columns:1fr 1fr;gap:8px}
 #library button{text-align:left;overflow-wrap:anywhere;font-size:13px}
 #library img{display:block;width:100%;aspect-ratio:2;object-fit:cover;border-radius:7px;margin-bottom:8px}
 h3{margin:15px 0 8px;font-size:16px}
 #list{max-height:60vh;overflow:auto}
 #list small{display:block;margin-top:7px;font-size:11px}
 #new,#quick,#copy{margin-bottom:8px}
 footer{padding-top:12px;border-top:1px solid #e4eae6}
 #consent input{display:inline;width:auto}
 @media(max-width:700px){#metrics{grid-template-columns:1fr 1fr}#metrics div{padding:10px}#list{max-height:220px}}
 </style><main><header><strong>Studio marketing</strong><b id="mode"></b><button id="refresh">Actualiser</button><button id="close">Fermer</button></header>
 <div id="metrics"></div><p id="stats"></p><output aria-live="polite"></output>
 <section><nav><button id="new">＋ Nouvelle campagne</button><button id="quick">Mission locale</button><button id="copy">Dupliquer</button><h3>Mes campagnes</h3><div id="list"></div></nav>
 <form><div id="steps"><button type="button" data-panel="message">Message</button><button type="button" data-panel="target">Audience</button><button type="button" data-panel="timing">Envoi</button></div>
 <div id="message"><details><summary>Bibliothèque de modèles</summary><p>Appliquer le contenu en conservant le ciblage.</p><div id="library"></div></details><h3>Contenu de l’e-mail</h3><label>Objet<input name="subject" maxlength="120" required></label><label>Titre<input name="title" maxlength="130" required></label>
 <label>Message · {{prenom}}<textarea rows="6" name="body" maxlength="3000" required></textarea></label>
 <label>Photo<select name="photo"></select></label><label>Importer une photo<input id="upload" type="file" accept="image/jpeg,image/png,image/webp"></label>
 <label>Position verticale<input name="position" type="range" min="0" max="100"></label>
 <label id="horizontal" hidden>Position horizontale<input id="x" type="range" min="0" max="100"></label>
 <small id="photoInfo" role="status"></small>
 <label>Bouton<input name="cta" maxlength="50" required></label>
 <label>Destination<select name="page"></select></label></div>
 <div id="target" hidden><h3>Territoire du profil</h3>
 <div id="homes"></div><small>Sans sélection, tous les territoires sont inclus.</small>
 <h3>Activité sur LYANN</h3><label>Parcours<select id="role"><option value="any">Tous les parcours</option><option value="helper">Lyanneur · missions réalisées</option><option value="client">Demandeur · missions confiées</option><option value="none">Aucune mission terminée</option></select></label>
 <div id="missions"><label>Minimum de missions terminées<input type="number" id="minimum" value="1" min="1" max="999"></label>
 <label>Territoire de l’annonce liée<select id="area"><option value="">Tous les territoires</option></select></label>
 <small>Seules les missions terminées comptent. Si tu choisis un territoire, les missions sans annonce localisée sont exclues.</small></div>
 <label>Type de profil<select id="pro"><option value="">Tous</option><option value="yes">Professionnels uniquement</option></select></label>
 <label>Offre de services<select id="service"><option value="">Indifférent</option><option value="yes">Au moins un service actif</option></select></label>
 <div id="payoutSlot"></div>
 <h3>Mes audiences</h3>
 <select id="segments" aria-label="Mes audiences"></select>
 <input id="segmentName" aria-label="Nom de l’audience" maxlength="70" placeholder="Ex. Pros de Guadeloupe">
 <button type="button" id="saveSegment">Enregistrer cette audience</button>
 <h3>Reprendre les critères d’une campagne</h3><select id="reuse" aria-label="Audiences sauvegardées"></select>
 </div>
 <div id="timing" hidden><h3>Déclenchement</h3>
 <label>Quand envoyer ?<select id="kind"><option value="signup">Après confirmation du compte</option><option value="once">Campagne ponctuelle · simulation</option><option value="completion">Nouvelle mission terminée · simulation</option></select></label>
 <label id="dateRow">Date et heure · ${Intl.DateTimeFormat().resolvedOptions().timeZone}<input type="datetime-local" id="at"></label>
 <label id="delay">Jours après confirmation<input name="days" type="number" min="0" max="365" required></label>
 <label>Abonnés concernés<select name="audience"><option value="all">Tous les abonnés</option><option value="payout">Service proposé · versement incomplet</option></select></label>
 <small id="notice"></small></div>
 <div id="estimate"><b id="total"></b><span id="summary"></span><small>Abonnés consentants actuels, avant contrôle du versement. Le ciblage est revérifié au traitement.</small></div>
 <label id="consent" hidden><input type="checkbox" id="existing"> Inclure les abonnés déjà inscrits dans cette simulation.</label>
 <footer><button class="primary">Enregistrer</button><button type="button" id="toggle"></button><button type="button" id="test">Test admin</button></footer></form>
 <article><button id="desktop">Ordinateur</button> <button id="mobile">Mobile</button><details id="other"><summary>Aperçus push et notification interne</summary>
 <p>Maquettes dérivées du message. Diffusion désactivée.</p>
 <div id="pushCard"><small>LYANN · maintenant</small><h3></h3><div></div></div>
 <div id="inboxCard"><small>Dans l’application</small><h3></h3><div></div><b></b></div>
 </details><iframe sandbox title="Aperçu"></iframe></article></section>
 <details id="report"><summary>Résultats par campagne · 7 jours</summary>
 <p>Missions créées dans les sept jours suivant la mise en envoi, terminées depuis, avec au moins un destinataire livré. Une même mission peut apparaître sous plusieurs campagnes. Cette observation ne prouve pas que le message a déclenché la mission.</p>
 <div id="outcomes"></div></details>
 <strong>Historique récent</strong><div id="log"></div></main>`;
    const $ = q => ui.querySelector(q), form = $('form'), fields = form.elements;
    const options = (key, values, labels) => values.forEach((v, i) => fields[key].add(new Option(labels[i], v)));
    options('photo', photos, ['Cuisine', 'Jardin', 'Électricité', 'Entretien', 'Coiffure', 'Plomberie', 'Île · Connexions', 'Paiement sécurisé', 'Ma photo']);
    options('page', pages, ['Découvrir', 'Mode d’emploi', 'Annonces']);
    $('#payoutSlot').append(fields.audience.parentElement);
    const homeInputs = Object.entries(places).map(([code,label]) => {
        $('#area').add(new Option(label,code));
        const item = document.createElement('label');
        item.innerHTML = '<input type="checkbox"><span></span>';
        item.lastChild.textContent = label;
        item.firstChild.value = code;
        $('#homes').append(item);
        return item.firstChild;
    });
    function panel(id) {
        for (const b of ui.querySelectorAll('[data-panel]')) {
            const on = b.dataset.panel === id;
            b.setAttribute('aria-selected',String(on));
            $('#'+b.dataset.panel).hidden = !on;
        }
    }
    for (const b of ui.querySelectorAll('[data-panel]')) b.onclick = () => panel(b.dataset.panel);
    form.addEventListener('invalid',e=>{
        const parent = e.target.closest('#target,#message,#timing');
        if (parent) panel(parent.id);
    },true);
    function setAudience(r) {
        for (const input of homeInputs) input.checked = r.homes.includes(input.value);
        $('#homes').nextElementSibling.textContent = current.rules?.local ? 'Mission locale · un seul territoire obligatoire.' : 'Sans sélection, tous les territoires sont inclus.';
        $('#role').value = r.role;
        $('#minimum').value = r.minimum || 1;
        $('#area').value = r.area;
        for (const id of ['pro','service']) $('#'+id).value = r[id] ? 'yes' : '';
    }
    function selection(timed = false) {
        const role = $('#role').value, has = ['helper','client'].includes(role);
        const kind = timed ? $('#kind').value : 'signup';
        return rules({local:!!current.rules?.local,homes:homeInputs.filter(i=>i.checked).map(i=>i.value), role,
            minimum:has ? Number($('#minimum').value) : 0, area:has ? $('#area').value : '',
            pro:!!$('#pro').value, service:!!$('#service').value, kind,
            at:kind==='once' ? new Date($('#at').value).toISOString() : null});
    }
    function describe(r) {
        return [r.homes.map(k=>places[k]).join(' + ') || 'Tous territoires',
            r.role==='none' ? 'Aucune mission terminée' : r.minimum ? (r.role==='helper'?'Prestataire':'Demandeur')+' · '+r.minimum+' min.' : '',
            r.area && 'Annonce en '+places[r.area], r.pro && 'Pro', r.service && 'Service actif'].filter(Boolean).join(' · ');
    }
    let ticket = 0, timer;
    function estimate() {
        const version = ++ticket, once = $('#kind').value==='once';
        clearTimeout(timer);
        $('#existing').checked = false;
        const completion = $('#kind').value==='completion';
        $('#role').disabled=completion;
        if(completion) $('#role').value='helper';
        $('#consent').hidden = !once && !completion;
        $('#dateRow').hidden = !once;
        $('#at').required = once;
        $('#delay').hidden = once || completion;
        fields.days.disabled = once || completion;
        $('#notice').textContent = completion ? 'Une seule simulation par prestataire, au premier contrôle après clôture d’une mission créée après activation. Les conditions de l’audience restent applicables.' : once ? 'Simulation uniquement. Choisis une date future. Les membres déjà inscrits nécessitent ton accord.' : 'Chaque sauvegarde active repart des futures confirmations.';
        $('#missions').hidden = !['helper','client'].includes($('#role').value);
        $('#minimum').disabled = $('#missions').hidden;
        $('#total').textContent = 'Calcul en cours…';
        let r;
        try { r = selection(); } catch { $('#summary').textContent='';
            $('#total').textContent=current.rules?.local?'Choisis un seul territoire et vérifie le minimum':'Vérifie les critères'; return; }
        $('#summary').textContent = describe(r)+(fields.audience.value==='payout'?' · Versement incomplet':'');
        timer = setTimeout(async()=>{
            try {
                const data = await api({rules:r,audience:fields.audience.value},'/estimate');
                if (version===ticket) $('#total').textContent = data.count+' profil(s)'+(data.demo?' · fictifs':'')+(fields.audience.value==='payout'?' · avant vérification du compte de versement':'');
            } catch { if (version===ticket) $('#total').textContent='Estimation indisponible'; }
        },220);
    }
    $('#reuse').onchange = () => {
        const row = rows[$('#reuse').value];
        if (!row) return;
        const saved = row.rules || defaults;
        setAudience(current.rules?.local && saved.homes.length!==1 ? {...saved,homes:[]} : saved);
        fields.audience.value = row.audience;
        estimate();
    };
    let segments=[];
    function drawSegments(){
        $('#segments').replaceChildren(new Option('Choisir une audience…',''));
        segments.forEach((r,i)=>$('#segments').add(new Option(r.name,String(i))));
    }
    $('#segments').onchange=()=>{
        const segment=segments[$('#segments').value];
        if (!segment) return;
        const saved=segment.rules;
        setAudience(current.rules?.local && saved.homes.length!==1 ? {...saved,homes:[]} : saved);
        fields.audience.value=segment.audience;
        estimate();
    };
    $('#saveSegment').onclick=()=>run(async()=>{
        const name=$('#segmentName').value.trim();
        if(!name || segments.some(r=>r.name===name)) {
            notify('Donne un nom unique à cette audience.'); return;
        }
        const segment=await api({name,rules:selection(),audience:fields.audience.value},'/segments');
        segments.push(segment);
        drawSegments();
        $('#segmentName').value='';
        notify('Audience enregistrée. Ses critères seront réévalués à chaque utilisation.');
    });
    let current, rows = [], online = false, busy = false;
    const notify = t => $('output').textContent = t;
    let source = null, custom = '', generation = 0;
    function crop() {
        if (!source) return custom;
        const canvas = document.createElement('canvas');
        canvas.width = 1152;
        canvas.height = 480;
        const scale = Math.max(canvas.width / source.width, canvas.height / source.height);
        const w = source.width * scale, h = source.height * scale;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(source, (canvas.width-w)*$('#x').value/100,
            (canvas.height-h)*fields.position.value/100, w, h);
        for (const quality of [.86,.72,.56,.4]) {
            const jpeg = canvas.toDataURL('image/jpeg',quality);
            if (jpeg.length <= 360000) return jpeg;
        }
        throw Error('Image trop lourde');
    }
    function controls() {
        const own = fields.photo.value === 'custom';
        $('#horizontal').hidden = !own || !source || source.width/source.height <= 2.4;
        fields.position.parentElement.hidden = ['island','payment'].includes(fields.photo.value) || (own && (!source || source.width/source.height >= 2.4));
        $('#photoInfo').textContent = own && !source ? 'Importe un fichier pour ajuster le cadrage.' : '';
    }
    $('#upload').onchange = async e => {
        const file = e.target.files[0];
        if (!file) return;
        e.target.value = '';
        const ticket = ++generation;
        try {
            if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 12582912) throw Error();
            const bitmap = await createImageBitmap(file);
            if (ticket !== generation) { bitmap.close(); return; }
            source?.close();
            source = bitmap;
            fields.photo.value = 'custom';
            fields.position.value = $('#x').value = 50;
            controls();
            preview();
        } catch { $('#photoInfo').textContent = 'Choisis un JPEG, PNG ou WebP valide de 12 Mo maximum.'; }
    };
    fields.photo.onchange = () => {
        generation++;
        fields.position.value = focus[fields.photo.value] ?? 50;
        controls();
        preview();
    };
    function draft() {
        const { days = '0', audience, ...content } = Object.fromEntries(new FormData(form));
        content.position = Number(content.position);
        if (content.photo === 'custom') {
            content.image = crop();
            content.position = 50;
        }
        return validate({ days: Number(days), audience, content });
    }
    function preview() {
        try {
            const c=draft().content;
            const sample=value=>value.replaceAll('{{prenom}}','Alex');
            for (const id of ['pushCard','inboxCard']) {
                $('#'+id+' h3').textContent=sample(c.title);
                const body=sample(c.body);
                $('#'+id+' div').textContent=id==='pushCard' && body.length>120 ? body.slice(0,117)+'…' : body;
            }
            $('#inboxCard b').textContent=sample(c.cta);
            $('iframe').srcdoc = render(c, 'Alex', '#', '').html;
        }
        catch {
            $('#other').open=false;
            $('iframe').srcdoc = 'Complète les champs pour afficher le message.';
        }
    }
    function edit(row) {
        generation++;
        source?.close();
        source = null;
        custom = row.content.image || '';
        fields.position.value = row.content.position ?? focus[row.content.photo] ?? 50;
        current = row;
        const r = row.rules || defaults;
        setAudience(r);
        $('#reuse').value = '';
        $('#segments').value = '';
        $('#segmentName').value = '';
        $('#kind').value = r.kind;
        const d = new Date(r.at || Date.now()+3600000);
        $('#at').value = new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
        panel('message');
        for (const [k, v] of Object.entries({ ...row.content, days: row.days, audience: row.audience }))
            if (fields[k]) fields[k].value = v;
        controls();
        estimate();
        $('#toggle').hidden = !row.id;
        $('#toggle').textContent = row.active ? 'Désactiver' : 'Activer';
        [...$('#list').children].forEach((b, i) => b.setAttribute('aria-current', String(row === rows[i])));
        preview();
    }
    async function api(body, path = '') {
        const r = await window.fetchWithAdminAuth('/v1/admin/marketing' + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, live: online }) } : {});
        if (!r.ok)
            throw Object.assign(Error(), {status:r.status});
        return r.json();
    }
    async function load(id) {
        const { campaigns, history, live, segments: savedSegments } = await api();
        segments = savedSegments || [];
        drawSegments();
        online = live;
        $('#mode').textContent = live ? 'Envoi réel' : 'Simulation';
        rows = [...campaigns, ...templates.filter(t => !campaigns.some(c => (!c.rules || c.rules.kind === 'signup') && c.days === t.days && c.audience === t.audience))];
        $('#reuse').replaceChildren(new Option('Choisir une campagne…',''));
        rows.forEach((r,i)=>$('#reuse').add(new Option(r.content.subject,String(i))));
        $('#library').replaceChildren(...[...templates,...campaigns].map(row=>{
            const b=document.createElement('button'), img=document.createElement('img');
            b.type='button';
            img.alt='';
            img.src=row.content.photo==='custom'?row.content.image:
                (window.studioPictures?.[row.content.photo] || window.LyannMail.asset(row.content.photo));
            img.style.objectPosition='50% '+(row.content.position ?? focus[row.content.photo] ?? 50)+'%';
            b.append(img,row.content.subject);
            b.onclick=()=>{
                if (!confirm('Remplacer le message et son visuel par ce modèle ?')) return;
                generation++;
                source?.close(); source=null;
                custom=row.content.image||'';
                for (const [key,value] of Object.entries(row.content)) if (fields[key]) fields[key].value=value;
                fields.position.value=row.content.position ?? focus[row.content.photo] ?? 50;
                controls(); preview(); $('details').open=false;
            };
            return b;
        }));
        $('#list').replaceChildren(...rows.map(row => {
            const b = document.createElement('button');
            b.textContent = (row.rules?.kind==='completion'?'Fin de mission':row.rules?.kind==='once'?new Date(row.rules.at).toLocaleString('fr-FR',{dateStyle:'short',timeStyle:'short'}):'J' + row.days) + ' · ' + (row.active ? (row.simulation ? 'Simulation' : 'Réelle') : row.id ? 'Inactive' : 'Modèle') + ' — ' + row.content.subject;
            const meta = document.createElement('span');
            meta.textContent = b.textContent.split(' — ')[0];
            b.replaceChildren(meta, row.content.subject);
            const info=document.createElement('small');
            info.textContent=describe(row.rules || defaults);
            b.append(info);
            b.onclick = () => edit(row);
            return b;
        }));
        const counts = {};
        $('#log').replaceChildren(...history.map(h => {
            counts[h.state] = (counts[h.state] || 0) + 1;
            const line = document.createElement('div');
            line.textContent = new Date(h.created).toLocaleString('fr-FR') + ' · ' + h.state + ' · ' + campaigns.find(c => c.id === h.campaign)?.content.subject;
            return line;
        }));
        $('#metrics').replaceChildren(...[
            ['Campagnes actives',campaigns.filter(c=>c.active).length],['Simulations',counts.simulated||0],
            ['Livrés',counts.delivered||0],['Erreurs et rejets',['error','failed','bounced','suppressed','complained'].reduce((n,k)=>n+(counts[k]||0),0)]
        ].map(([label,value])=>{
            const el=document.createElement('div'), b=document.createElement('b');
            b.textContent=value; el.append(b,label);return el;
        }));
        $('#stats').textContent = history.length ? 'Sur les ' + history.length + ' derniers traitements · ' + Object.entries(counts).map(([k, v]) => k + ' ' + v).join(' · ') : 'Aucun traitement enregistré';
        edit(rows.find(r => id && r.id === id) || rows[0]);
    }
    async function run(fn) {
        if (busy)
            return;
        busy = true;
        notify('');
        try {
            await fn();
        }
        catch (error) {
            if (error.status === 409) {
                notify('Campagne ou mode modifié, ou date dépassée. Actualise et vérifie la programmation avant de réessayer.');
                return;
            }
            notify('Opération impossible. Vérifie les champs, les droits et la connexion puis actualise.');
        }
        finally {
            busy = false;
        }
    }
    function save(toggle) {
        run(async () => {
            const active = toggle ? !current.active : !!current.active;
            if (toggle && current.active) {
                await api({id:current.id,since:current.since,pause:true});
                await load(current.id);
                notify('Campagne désactivée.');
                return;
            }
            if(current.rules?.local && homeInputs.filter(i=>i.checked).length!==1){
                panel('target'); notify('Mission locale · sélectionne un territoire unique.'); return;
            }
            const filters=selection(true);
            const once=filters.kind==='once';
            const existing=filters.kind!=='signup';
            if (active && existing && (online || !$('#existing').checked || (once && Date.parse(filters.at)<=Date.now()))) {
                panel('timing');
                notify('Choisis une date future en simulation et confirme les abonnés existants.');
                return;
            }
            if (active && !confirm((filters.kind==='completion'?'Simulation · nouvelle mission terminée':once?'Simulation ponctuelle · '+new Date(filters.at).toLocaleString('fr-FR'):'Futures inscriptions · '+(online?'envoi réel':'simulation'))+'\n'+$('#summary').textContent+'\nConfirmer ?'))
                return;
            const result = await api({ ...draft(), rules:filters, confirmExisting:existing && $('#existing').checked, id: current.id, since: current.since, active });
            await load(result.id);
            notify('Campagne enregistrée.');
        });
    }
    form.oninput = e => {
        if (e.target.closest('#homes') && current.rules?.local && e.target.checked)
            for (const input of homeInputs) if (input !== e.target) input.checked=false;
        if (e.target.closest('#target,#timing')) estimate();
        else if (e.target.id !== 'upload' && e.target.id !== 'existing') preview();
    };
    form.onsubmit = e => { e.preventDefault(); save(false); };
    $('#toggle').onclick = () => { if (current.active || form.reportValidity()) save(true); };
    $('#new').onclick = () => edit({ ...templates[0], content: { ...templates[0].content, title: '', subject: '', body: '' } });
    $('#copy').onclick = () => run(async () => {
        const row = draft();
        edit({...row, rules:selection(true), id:null, active:false,
            content:{...row.content, subject:('Copie · '+row.content.subject).slice(0,120)}});
    });
    $('#quick').onclick = () => {
        edit({...templates[0],rules:{...defaults,local:true,kind:'once',role:'helper',minimum:1},
            content:{...templates[0].content,subject:'Une mission près de chez toi',title:'Une nouvelle occasion, {{prenom}}',body:'Une annonce vient de paraître sur LYANN. Consulte les détails et échange avec le demandeur si la mission te convient.',cta:'Voir les annonces',page:'results?mode=annonces'}});
        panel('target');
        notify('Sélectionne le territoire des destinataires. Le filtre sur les missions passées est indépendant.');
    };
    $('#test').onclick = () => run(async () => {
        if (online && !confirm('Envoyer un test à ton adresse administrateur ?'))
            return;
        notify((await api(draft(), '/test')).simulation ? 'Test simulé, aucun envoi.' : 'Test transmis à Resend.');
    });
    $('#desktop').onclick = () => $('iframe').style.maxWidth = '580px';
    $('#mobile').onclick = () => $('iframe').style.maxWidth = '360px';
    $('#report').ontoggle=async()=>{
        if (!$('#report').open) return;
        const out=$('#outcomes');
        out.textContent='Calcul en cours…';
        try {
            const stats=await api(null,'/outcomes');
            if (!stats.length) {out.textContent='Aucun e-mail réel livré à analyser. Les simulations sont exclues.';return;}
            out.replaceChildren(...stats.map(s=>{
                const line=document.createElement('p');
                const name=rows.find(c=>c.id===s.campaign)?.content.subject || 'Campagne';
                line.textContent=name+' · '+s.recipients+' destinataires · '+s.participants+' participants · '+s.missions+' missions terminées';
                return line;
            }));
        } catch {out.textContent='Résultats indisponibles.';}
    };
    $('#close').onclick = () => dialog.close();
    $('#refresh').onclick = () => run(() => load(current?.id));
    document.getElementById('mailOpen').onclick = () => { dialog.showModal(); run(() => load()); };
})();
