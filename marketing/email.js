(function (root) {
    const photos = ['chef', 'gardener', 'electrician', 'cleaner', 'hairdresser', 'plumber', 'island', 'payment', 'custom'];
    const focus = { chef: 4, gardener: 14, electrician: 34, cleaner: 12, hairdresser: 32, plumber: 29 };
    function asset(photo) {
        if (photo === 'island' || photo === 'payment') return '/assets/marketing/' + photo + '.jpg';
        return '/assets/onboarding/photo-' + photo + '.webp';
    }
    function validImage(data) {
        return typeof data === 'string' && data.length <= 360000 && data.length > 50 &&
            /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(data);
    }
    const pages = ['discover', 'how-it-works', 'results?mode=annonces'];
    const base = 'https://lyann.app';
    const templates = [
        [0, 'all', 'Bienvenue sur LYANN 🌴', 'Bienvenue chez toi, {{prenom}} !', 'Un coup de main pour ton jardin ? Un talent à partager ? Sur LYANN, tout commence près de chez toi. Découvre les annonces de ton quartier ou présente ton savoir-faire.', 'Découvrir mon quartier', 'island', 'discover'],
        [3, 'payout', 'Prépare tes premiers versements', 'Ton talent mérite d’être rémunéré', 'Bonjour {{prenom}}, pour recevoir tes gains, ouvre ton profil puis la rubrique Finances. Suis les étapes indiquées pour configurer ton compte de versement.', 'Ouvrir LYANN', 'chef', 'discover'],
        [5, 'all', 'Comment fonctionne le paiement sur LYANN ?', 'Du devis au versement', 'Bonjour {{prenom}}, avant de payer, vérifie le devis et les étapes convenues dans la messagerie. Une fois la prestation réalisée, valide l’étape pour libérer le paiement. En cas de difficulté, utilise « Signaler un problème » avant de valider.', 'Comprendre le fonctionnement', 'payment', 'how-it-works'],
        [10, 'payout', 'Ton compte de versement reste à compléter', 'Un dernier coup de main ?', 'Bonjour {{prenom}}, ton compte de versement demande encore ton attention. Dans Profil puis Finances, vérifie les informations à compléter. Si tu bloques, contacte l’assistance depuis LYANN.', 'Reprendre sur LYANN', 'plumber', 'discover']
    ].map(([days, audience, subject, title, body, cta, photo, page]) => ({ days, audience, content: { subject, title, body, cta, photo, page } }));
    function validate({ days, audience, content: c }) {
        if (!Number.isInteger(days) || days < 0 || days > 365 || !['all', 'payout'].includes(audience)
            || (c?.photo === 'custom' && !validImage(c.image))
            || (c?.position != null && (!Number.isInteger(c.position) || c.position < 0 || c.position > 100))
            || !photos.includes(c?.photo) || !pages.includes(c.page) || /[\r\n]/.test(c.subject)
            || Object.entries({ subject: 120, title: 130, body: 3000, cta: 50 }).some(([k, n]) => typeof c[k] !== 'string' || !c[k].trim() || c[k].length > n))
            throw Error('Contenu invalide');
        const content = Object.fromEntries(Object.keys(templates[0].content).map(k => [k, c[k]]));
        content.position = c.position ?? focus[c.photo] ?? 50;
        if (c.photo === 'custom') content.image = c.image;
        return { days, audience, content };
    }
    function render(c, name, unsubscribe = '#', origin = base) {
        const fill = s => s.replaceAll('{{prenom}}', () => String(name || 'voisin').replace(/[\r\n]/g, ' ').slice(0, 50));
        const safe = s => fill(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\n', '<br>');
        const custom = c.photo === 'custom' && validImage(c.image);
        const src = custom ? (origin === base ? 'cid:lyann-banner' : c.image) : origin + asset(c.photo);
        const position = Number.isInteger(c.position) ? c.position : focus[c.photo] ?? 50;
        const url = base + '/' + c.page;
        return { ...(custom && origin === base ? { attachments: [{ filename: 'lyann.jpg', content: c.image.split(',')[1], content_id: 'lyann-banner' }] } : {}), subject: fill(c.subject), text: [fill(c.title), fill(c.body), fill(c.cta), url, 'Sé lyann a lòt', 'Se désabonner ' + unsubscribe].join('\n\n'),
            html: `<!doctype html><html lang="fr"><meta name="viewport" content="width=device-width"><body style="background:#f2f5f1;margin:0;padding:16px 0">
 <table role="presentation" align="center" width="100%" style="max-width:580px;background:white;border-radius:24px;font-family:'Avenir Next',Avenir,'Segoe UI','Helvetica Neue',sans-serif;font-size:16px;line-height:1.7;color:#42584f;overflow-wrap:anywhere"><tr><td align="center" style="padding:19px"><img width="64" alt="LYANN" src="${origin}/logo-app-256.png"></td></tr>
 <tr><td><img alt="" width="100%" style="display:block;width:100%;aspect-ratio:${['island','payment'].includes(c.photo) ? 3 : 2.4};max-height:242px;object-fit:cover;object-position:50% ${position}%" src="${src}"></td></tr>
 <tr><td style="padding:32px 7%"><h1 style="margin:0 0 16px;font-size:29px;letter-spacing:-.9px;font-weight:600;color:#173f34;line-height:1.18">${safe(c.title)}</h1><p style="margin:0 0 25px">${safe(c.body)}</p>
 <a href="${url}" style="display:inline-block;padding:13px 23px;background:#194e40;color:white;border-radius:13px;text-decoration:none;font-size:15px;font-weight:600">${safe(c.cta)}</a>
 <p style="margin:29px 0 16px;border-top:1px solid #e2ebe5;padding-top:20px;color:#567468;font-size:14px"><b style="font-weight:600;font-size:18px;color:#214e41">Sé lyann a lòt</b><br>L’équipe LYANN</p><a style="font-size:13px;color:#52635a" href="${unsubscribe}">Me désabonner</a></td></tr></table></body></html>` };
    }
    const api = { focus, asset, templates, photos, pages, validate, render };
    if (typeof module === 'object')
        module.exports = api;
    else
        root.LyannMail = api;
})(globalThis);
