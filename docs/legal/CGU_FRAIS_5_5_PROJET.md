# Projet de mise à jour des CGU — frais 5 % + 5 % (NON PUBLIÉ)

Statut au 30 novembre 2026 : la politique `v2_5_5` est active en base pour les nouveaux devis. Ce brouillon d’article est dépassé par `docs/legal/CGU_V2_PROJET.md`, qui n’est pas publié. `legal.html` affiche toujours 3 % + 3 %.

Statut d’origine : **brouillon préparé, rien n'est publié.** `legal.html` est volontairement inchangé. Ce dossier est exclu du déploiement (`/docs` dans `.vercelignore`).

## 1. Texte prêt à appliquer

Le patch `docs/legal/legal-fees-5-5.patch` remplace uniquement l'article « Frais LYANN » de `legal.html`
(vérifié applicable : `git apply --check docs/legal/legal-fees-5-5.patch`). Il contient un commentaire HTML
`VALIDATION JURIDIQUE REQUISE` à retirer à la publication, et **ne modifie pas** la date « Dernière mise à jour » ni la ligne
« Conditions LYANN — Version 1.0 — Septembre 2026 » : à renseigner au moment de la publication autorisée.

Contenu de l'article :

- frais de protection du Demandeur : 5 % du prix du paiement par étape, minimum 1,49 € par paiement par étape ;
- commission du Lyanneur : 5 % du même prix ; arrondi au centime, demi-centime supérieur (identique à l'existant) ;
- le Demandeur voit le prix, les frais et le total avant de payer ; le Lyanneur voit son net avant d'accepter le devis
  (c'est ce que fait l'application : `#coLyannFeeRule`, aperçu `#dpNetPreview`, notifications) ;
- exemples : 100 € → 5,00 € de frais, 105,00 € payés, 95,00 € reçus ; 10 € → minimum 1,49 €, 11,49 € payés, 9,50 € reçus ;
- les devis établis avant l'entrée en vigueur gardent leurs conditions (3 % + 3 %, minimum 1,49 €), même modifiés ou avenantés.

Application : `git apply docs/legal/legal-fees-5-5.patch` (après validation juridique, jour de l'étape 6 du plan d'activation).

## 2. Cohérence avec les autres documents

| Document | Constat | Action |
| --- | --- | --- |
| `legal.html`, article « Frais LYANN » | seul endroit qui nomme les pourcentages (3 %) | patch ci-dessus |
| `legal.html`, article « Paiement par étape » | « diminué de la commission LYANN » : formulation générique, exacte pour les deux politiques | aucune |
| `confidentialite.html`, `how-it-works.html`, `pricing.html`, `about.html`, `professional.html`, `discover.html`, `results.html`, `feed.html`, `bienvenue.html`, `payment-portal.html` | aucun pourcentage en dur ; la ligne « Frais de protection LYANN » est alimentée par `fee-policy.js` (`#coLyannFeeRule`) | aucune |
| `admin.html` | libellé « politique tarifaire versionnée par devis » | aucune |
| `server.js` racine | message d'erreur historique cité dans un refus (« 3,5 % / 3 % + 4,90 € »), jamais affiché à un utilisateur | aucune |
| Notifications et messages de chat | montants réels de la politique du paiement (testé : `tests/migrations-109-110-local.test.js`, `tests/qa-mission-v1-preservation.test.js`) | aucune |

Les formulations « pas d'autres frais » et « les formules d'abonnement payantes ne sont pas ouvertes » restent exactes ; elles sont
conservées telles quelles.

## 3. Points qui exigent une validation juridique (avant toute publication)

1. **Opposabilité aux utilisateurs existants** : la modification des CGU doit suivre la procédure de préavis/acceptation prévue par les
   conditions actuelles (« YOYOOTT se réserve la possibilité de faire évoluer ces documents »). Vérifier le délai de préavis et le
   mode d'information (message, bannière, ré-acceptation). Le plan prévoit un message d'information avant l'activation.
2. **Maintien des anciens devis en 3 % + 3 %** : confirmer que cette clause de maintien est rédigée de façon à ne pas créer deux
   régimes ambigus (notamment pour un avenant : le projet dit qu'un avenant garde les taux d'origine, comme le fait le code).
3. **Conditions de remboursement** : le plan de remboursement calculé par le code (`api/refund-plan.js`, exécution fermée) inclut les frais de
   protection pour une annulation avant démarrage ; le cas d'un remboursement partiel ou après démarrage est une décision métier (`BUSINESS_POLICY_REQUIRED`, exécution fermée). Les
   CGU actuelles renvoient aux « conditions d'annulation affichées » : à confirmer, et à préciser si les frais de protection sont
   remboursables ou non après démarrage. **Aucune promesse de remboursement n'a été ajoutée au projet.**
4. **Qualification des frais** : « frais de protection » (Demandeur) et « commission » (Lyanneur) ; vérifier la cohérence avec la
   facturation (TVA, mentions), non traitée ici.
5. **Minimum de 1,49 €** : appliqué uniquement aux frais du Demandeur ; le Lyanneur paie 5 % sans minimum (le net peut donc être
   très proche du prix sur de petits montants). Confirmer que c'est voulu et lisible.
6. **Informations précontractuelles** : le total affiché avant paiement et le net avant acceptation sont implémentés ; confirmer
   qu'ils suffisent au regard des exigences d'information sur le prix.
7. **Date d'entrée en vigueur** : la date des CGU doit coïncider avec l'activation (étape 8), pas avant, sous peine de CGU à 5 % pour
   un prélèvement à 3 % ou l'inverse.

## 4. Message d'information aux utilisateurs (brouillon, à ne pas envoyer sans autorisation)

> **Objet : Évolution des frais LYANN à partir du [DATE]**
>
> Bonjour,
>
> À partir du [DATE], les nouveaux devis sont soumis à des frais de protection de 5 % pour le Demandeur (minimum 1,49 € par
> paiement par étape) et à une commission de 5 % pour le Lyanneur, au lieu de 3 % chacun.
>
> • Avant de payer, vous voyez toujours le prix, les frais et le total. Avant d'accepter un devis, le Lyanneur voit le montant net qu'il
> recevra.
> • Vos devis et missions en cours ne changent pas : ils gardent les conditions affichées lors de leur création, même s'ils sont
> modifiés.
> • Aucun autre frais n'est ajouté.
>
> Les conditions complètes sont dans les CGU mises à jour : [LIEN]. Une question ? Écrivez-nous depuis la messagerie LYANN.

Version courte (notification dans l'application) :

> « Nouveaux devis à partir du [DATE] : frais de protection 5 % (min. 1,49 €) et commission 5 %. Vos devis en cours gardent leurs
> conditions. »

## 5. Ce qui n'a pas été fait

- aucun fichier publié (`legal.html` inchangé), aucune date modifiée ;
- aucun message envoyé ;
- aucune décision juridique : les 7 points ci-dessus sont des questions, pas des conclusions.
