/* LYANN — contenus saisonniers de « À la une près de chez vous ».
 *
 * Source de repli, sans nouveau système de publication : Découvrir lit d'abord la table `editorial_highlights`
 * (cartes publiées par l'équipe, même règle de fenêtre de dates). Seulement si elle ne renvoie rien, ces cartes du dépôt
 * prennent le relais, et uniquement dans leur fenêtre de dates : passé `ends_at`, `LYANN_HIGHLIGHTS.isLive` les écarte,
 * la section se masque et aucune promotion périmée ne reste affichée.
 *
 * Pour changer de saison : remplacer ce tableau (même forme qu'une ligne de la table), ou le vider.
 * Les destinations utilisent uniquement le référentiel officiel (docs/taxonomy/data/families.js : famille + groupes).
 * Photos : assets/discover/photos/. */
(function (root, factory) {
    const api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.LYANN_SEASONAL = api;
})(typeof window !== 'undefined' ? window : null, function () {
    'use strict';

    const SEASONAL_HIGHLIGHTS = Object.freeze([
        Object.freeze({
            id: 'seasonal-chante-nwel',
            label: 'Chanté Nwel',
            title: 'Faites vivre vos Chanté Nwel',
            teaser: 'Musique, animation et traiteurs près de vous.',
            image_url: 'assets/discover/photos/une-chante-nwel.jpg',
            image_alt: 'Musiciens et chanteuse sur une véranda créole au coucher du soleil',
            territory: 'all',
            theme: 'seasonal',
            href: 'results.html?mode=lyanneurs&family=evenement&groups=spectacle,organisation',
            starts_at: '2026-11-15T00:00:00-04:00',
            ends_at: '2026-12-27T00:00:00-04:00',
            priority: 1,
            published_at: '2026-11-15T00:00:00-04:00'
        }),
        Object.freeze({
            id: 'seasonal-noel-peyi',
            label: 'Noël péyi',
            title: 'Préparez votre Noël péyi',
            teaser: 'Cuisine, traiteurs et pâtisseries créoles.',
            image_url: 'assets/discover/photos/une-noel-peyi.jpg',
            image_alt: 'Cheffe préparant une table de plats créoles colorés',
            territory: 'all',
            theme: 'seasonal',
            href: 'results.html?mode=lyanneurs&family=evenement&groups=cuisine',
            starts_at: '2026-11-15T00:00:00-04:00',
            ends_at: '2026-12-27T00:00:00-04:00',
            priority: 2,
            published_at: '2026-11-15T00:00:00-04:00'
        })
    ]);

    return Object.freeze({ SEASONAL_HIGHLIGHTS });
});
