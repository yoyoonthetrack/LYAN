(function (root) {
    const photos = ['chef', 'gardener', 'electrician', 'cleaner', 'hairdresser', 'plumber'];
    const pages = ['discover', 'how-it-works'];
    const base = 'https://lyann.app';
    const templates = [
        [0, 'all', 'Bienvenue sur LYANN 🌴', 'Bienvenue chez toi, {{prenom}} !', 'Un coup de main pour ton jardin ? Un talent à partager ? Sur LYANN, tout commence près de chez toi. Découvre les annonces de ton quartier ou présente ton savoir-faire.', 'Découvrir mon quartier', 'chef', 'discover'],
        [3, 'payout', 'Prépare tes premiers versements', 'Ton talent mérite d’être rémunéré', 'Bonjour {{prenom}}, pour recevoir tes gains, ouvre ton profil puis la rubrique Finances. Suis les étapes indiquées pour configurer ton compte de versement.', 'Ouvrir LYANN', 'gardener', 'discover'],
        [5, 'all', 'Comment fonctionne le paiement sur LYANN ?', 'Du devis au versement', 'Bonjour {{prenom}}, avant de payer, vérifie le devis et les étapes convenues dans la messagerie. Une fois la prestation réalisée, valide l’étape pour libérer le paiement. En cas de difficulté, utilise « Signaler un problème » avant de valider.', 'Comprendre le fonctionnement', 'electrician', 'how-it-works'],
        [10, 'payout', 'Ton compte de versement reste à compléter', 'Un dernier coup de main ?', 'Bonjour {{prenom}}, ton compte de versement demande encore ton attention. Dans Profil puis Finances, vérifie les informations à compléter. Si tu bloques, contacte l’assistance depuis LYANN.', 'Reprendre sur LYANN', 'hairdresser', 'discover']
    ].map(([days, audience, subject, title, body, cta, photo, page]) => ({ days, audience, content: { subject, title, body, cta, photo, page } }));
    function validate({ days, audience, content: c }) {
        if (!Number.isInteger(days) || days < 0 || days > 365 || !['all', 'payout'].includes(audience)
            || !photos.includes(c?.photo) || !pages.includes(c.page) || /[\r\n]/.test(c.subject)
            || Object.entries({ subject: 120, title: 130, body: 3000, cta: 50 }).some(([k, n]) => typeof c[k] !== 'string' || !c[k].trim() || c[k].length > n))
            throw Error('Contenu invalide');
        return { days, audience, content: Object.fromEntries(Object.keys(templates[0].content).map(k => [k, c[k]])) };
    }
    function render(c, name, unsubscribe = '#', origin = base) {
        const fill = s => s.replaceAll('{{prenom}}', () => String(name || 'voisin').replace(/[\r\n]/g, ' ').slice(0, 50));
        const safe = s => fill(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\n', '<br>');
        const url = base + '/' + c.page;
        return { subject: fill(c.subject), text: [fill(c.title), fill(c.body), fill(c.cta), url, 'Sé lyann a lòt', 'Se désabonner ' + unsubscribe].join('\n\n'),
            html: `<!doctype html><html lang="fr"><meta name="viewport" content="width=device-width"><body style="background:#faf6ef;margin:0;padding:16px 0">
 <table role="presentation" align="center" width="100%" style="max-width:580px;background:white;border-radius:24px;font:16px/1.6 Arial;color:#234438;overflow-wrap:anywhere"><tr><td align="center" style="padding:14px"><img width="72" alt="LYANN" src="${origin}/logo-app-256.png"></td></tr>
 <tr><td><img alt="" width="100%" style="display:block;max-height:210px;object-fit:cover" src="${origin}/assets/onboarding/photo-${c.photo}.webp"></td></tr>
 <tr><td style="padding:24px"><h1 style="font-size:26px;line-height:1.2">${safe(c.title)}</h1><p>${safe(c.body)}</p>
 <a href="${url}" style="display:inline-block;padding:12px 20px;background:#E5B345;color:#19362b;border-radius:40px;text-decoration:none;font-weight:bold">${safe(c.cta)}</a>
 <p style="color:#4A7C59"><b>Sé lyann a lòt</b><br>L’équipe LYANN</p><a style="font-size:13px;color:#52635a" href="${unsubscribe}">Me désabonner</a></td></tr></table></body></html>` };
    }
    const api = { templates, photos, pages, validate, render };
    if (typeof module === 'object')
        module.exports = api;
    else
        root.LyannMail = api;
})(globalThis);
