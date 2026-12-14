(() => {
    const { templates, photos, pages, render, validate } = window.LyannMail;
    const dialog = document.createElement('dialog');
    document.body.append(dialog);
    const ui = dialog.attachShadow({ mode: 'open' });
    dialog.style.cssText = 'width:min(1160px,96vw);height:90vh;border:0;border-radius:22px;padding:0;background:#faf8f2';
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
 </style><main><header><strong>Marketing & E-mails</strong><b id="mode"></b><button id="refresh">Actualiser</button><button id="close">Fermer</button></header>
 <p id="stats"></p><output aria-live="polite"></output>
 <section><nav><button id="new">＋ Créer</button><div id="list"></div></nav>
 <form><label>Objet<input name="subject" maxlength="120" required></label><label>Titre<input name="title" maxlength="130" required></label>
 <label>Message · {{prenom}}<textarea rows="6" name="body" maxlength="3000" required></textarea></label>
 <label>Photo<select name="photo"></select></label><label>Bouton<input name="cta" maxlength="50" required></label>
 <label>Destination<select name="page"></select></label><label>Jours après confirmation<input name="days" type="number" min="0" max="365" required></label>
 <label>Abonnés concernés<select name="audience"><option value="all">Tous les abonnés</option><option value="payout">Service proposé · versement incomplet</option></select></label>
 <small>Chaque sauvegarde cible seulement les futures confirmations.</small>
 <footer><button class="primary">Enregistrer</button><button type="button" id="toggle"></button><button type="button" id="test">Test admin</button></footer></form>
 <article><button id="desktop">Ordinateur</button> <button id="mobile">Mobile</button><iframe sandbox title="Aperçu"></iframe></article></section>
 <strong>Historique récent</strong><div id="log"></div></main>`;
    const $ = q => ui.querySelector(q), form = $('form'), fields = form.elements;
    const options = (key, values, labels) => values.forEach((v, i) => fields[key].add(new Option(labels[i], v)));
    options('photo', photos, ['Cuisine', 'Jardin', 'Électricité', 'Entretien', 'Coiffure', 'Plomberie']);
    options('page', pages, ['Découvrir', 'Mode d’emploi']);
    let current, rows = [], online = false, busy = false;
    const notify = t => $('output').textContent = t;
    function draft() {
        const { days, audience, ...content } = Object.fromEntries(new FormData(form));
        return validate({ days: Number(days), audience, content });
    }
    function preview() {
        try {
            $('iframe').srcdoc = render(draft().content, 'Alex', '#', location.origin).html;
        }
        catch {
            $('iframe').srcdoc = 'Complète les champs pour afficher le message.';
        }
    }
    function edit(row) {
        current = row;
        for (const [k, v] of Object.entries({ ...row.content, days: row.days, audience: row.audience }))
            fields[k].value = v;
        $('#toggle').hidden = !row.id;
        $('#toggle').textContent = row.active ? 'Désactiver' : 'Activer';
        [...$('#list').children].forEach((b, i) => b.setAttribute('aria-current', String(row === rows[i])));
        preview();
    }
    async function api(body, path = '') {
        const r = await window.fetchWithAdminAuth('/v1/admin/marketing' + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, live: online }) } : {});
        if (!r.ok)
            throw Error();
        return r.json();
    }
    async function load(id) {
        const { campaigns, history, live } = await api();
        online = live;
        $('#mode').textContent = live ? 'Envoi réel' : 'Simulation';
        rows = [...campaigns, ...templates.filter(t => !campaigns.some(c => c.days === t.days && c.audience === t.audience))];
        $('#list').replaceChildren(...rows.map(row => {
            const b = document.createElement('button');
            b.textContent = 'J' + row.days + ' · ' + (row.active ? (row.simulation ? 'Simulation' : 'Réelle') : row.id ? 'Inactive' : 'Modèle') + ' — ' + row.content.subject;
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
        catch {
            notify('Opération impossible. Vérifie les champs, les droits et la connexion puis actualise.');
        }
        finally {
            busy = false;
        }
    }
    function save(toggle) {
        run(async () => {
            const active = toggle ? !current.active : !!current.active;
            if (active && !confirm('Appliquer cette campagne aux futures inscriptions en mode ' + (online ? 'réel' : 'simulation') + ' ?'))
                return;
            const result = await api({ ...draft(), id: current.id, since: current.since, active });
            await load(result.id);
            notify('Campagne enregistrée.');
        });
    }
    form.oninput = preview;
    form.onsubmit = e => { e.preventDefault(); save(false); };
    $('#toggle').onclick = () => save(true);
    $('#new').onclick = () => edit({ ...templates[0], content: { ...templates[0].content, title: '', subject: '', body: '' } });
    $('#test').onclick = () => run(async () => {
        if (online && !confirm('Envoyer un test à ton adresse administrateur ?'))
            return;
        notify((await api(draft(), '/test')).simulation ? 'Test simulé, aucun envoi.' : 'Test transmis à Resend.');
    });
    $('#desktop').onclick = () => $('iframe').style.maxWidth = '580px';
    $('#mobile').onclick = () => $('iframe').style.maxWidth = '360px';
    $('#close').onclick = () => dialog.close();
    $('#refresh').onclick = () => run(() => load(current?.id));
    document.getElementById('mailOpen').onclick = () => { dialog.showModal(); run(() => load()); };
})();
