# Textes juridiques LYANN — extraction pour révision

Extraction intégrale des textes publiés dans l’application, le 30 novembre 2026.
Aucune reformulation des articles. Les titres Markdown suivent les titres affichés.

Sources publiées :

- `legal.html` — pack affiché, dernière mise à jour indiquée dans la page : 21 septembre 2026. Meta : pack juridique version 1.0 — Septembre 2026.
- `confidentialite.html` — politique de confidentialité, même date de mise à jour.

Le tiroir « Confidentialité » de `legal.html` est recopié tel qu’il figure dans cette page. La politique complète est ensuite celle de `confidentialite.html`.

Le fichier `docs/legal/CGU_FRAIS_5_5_PROJET.md` est recopié en annexe. Son propre en-tête le désigne comme brouillon non publié. Il ne fait pas partie des textes affichés.

Cette extraction ne modifie aucun texte, aucun code et aucune base.

## Mécanismes existants

### Acceptation et versionnage

La version enregistrée est le texte fixe `1.0`.

- Côté application, `onboarding.js` porte `LYANN_CGU_VERSION = '1.0'`.
- Côté base, `112_cgu_acceptance.sql` fixe `v_version constant text := '1.0'` dans `lyann_accept_current_cgu()`.
- L’acceptation est écrite dans `profiles.cgu_version` et `profiles.cgu_accepted_at`. Un membre ne peut pas modifier ces colonnes : seul l’appel de cette fonction, avec le réglage `lyann.cgu_record`, est autorisé à les écrire. Si la version est déjà `1.0`, la date déjà enregistrée est conservée.
- À l’usage, une fenêtre bloque l’application tant que la version du profil n’est pas `1.0` avec une date d’acceptation. Le texte lu est le contenu de `#cgu` dans `legal.html`. Les boutons affichés sont « J'accepte » et « Revenir en arrière ». Le refus déconnecte. L’enregistrement passe par l’appel `lyann_accept_current_cgu`.
- La page publiée porte la mention « Conditions LYANN — Version 1.0 — Septembre 2026 » dans l’article sur l’évolution des documents. Aucune autre version de CGU n’est enregistrée.

### Distinction particulier / professionnel

Le texte publié est l’article 8 des CGU, recopié plus bas, et la section 5 de la politique de confidentialité.

Le produit distingue en outre des champs de profil : `account_type` (`real`, `seed`, `system`), `is_pro`, `professional_status`, et un parcours « Mon activité professionnelle » (`professional.html`) qui demande un SIRET à 14 chiffres. Ces champs ne constituent pas un second document de conditions.

### Informations fiscales DAC7

Aucun article, formulaire ou champ nommé DAC7 n’est présent dans les pages juridiques ni dans les parcours de compte examinés. Les seules mentions fiscales et sociales publiées sont celles des CGU (article 8) et de la politique de confidentialité, recopiées plus bas.

### Facturation des commissions

Le texte publié est l’article « Frais LYANN » : 3 % pour le Demandeur, avec un minimum de 1,49 € par paiement par étape, et 3 % pour le Lyanneur. Il indique qu’aucun autre frais n’est ajouté au paiement et que les formules d’abonnement payantes ne sont pas ouvertes.

Il n’existe pas de facture LYANN de ces commissions. Les factures du parcours professionnel (`lyann_business_invoices`) sont des factures, acomptes ou avoirs émis par le professionnel vers le client, pour le solde d’une mission. Le document généré porte la mention « STAGING — DOCUMENT DE TEST — SANS VALEUR COMPTABLE » et le libellé « Ce document n’exécute aucun paiement et ne prouve aucun encaissement. » L’émission exige un plan Pro actif et un dossier professionnel approuvé. Dans le bureau d’administration, à défaut de ces factures, un paiement encaissé est libellé « Paiement encaissé (pas de PDF facture) ».

### Droit de rétractation

Le texte publié est l’article « Prix, paiement, renouvellement, rétractation » des CGV abonnements, recopié plus bas. L’article 8 rappelle que le professionnel reste responsable du droit de rétractation lorsqu’il s’applique à sa propre prestation.

### Suppression de compte

Le texte publié est la section 23 de `confidentialite.html`.

Le parcours affiché est Compte, Réglages, « Supprimer mon compte ». Il appelle `POST /v1/auth/delete-account`. Le profil est renommé « Compte supprimé » ; e-mail, téléphone, ville, avatar et biographie sont effacés. Les jetons de notification sont désactivés. Les fichiers des espaces avatars et médias personnels sont retirés. Les sessions sont révoquées. La liste conservée par ce parcours est : payments, quotes, milestones, missions, invoices, chat-attachments, report-evidence. Le compte d’authentification est supprimé lorsque le fournisseur l’accepte ; sinon le compte est banni.

### Médiation de la consommation

Le texte publié est la section « Réclamations, médiation et contact » de `legal.html` : réclamation préalable à contact@lyann.app, puis Centre de la Médiation de la Consommation de Conciliateurs de Justice (CM2C), 49 rue de Ponthieu, 75008 Paris, www.cm2c.net.

L’application comporte aussi un parcours de litige entre utilisateurs sur un paiement. Ce parcours produit n’est pas le texte du médiateur de la consommation.

### Profils et annonces de démonstration

Les profils de démonstration sont les profils dont `account_type` vaut `seed`. Le commentaire de `114_public_profiles_include_house.sql` les nomme « profils maison » et les distingue des membres réels et des comptes de recette. Le commentaire de `115_house_profiles_public_services_and_requests.sql` les qualifie de « contenu de démonstration public ».

Ils figurent dans l’annuaire public. Leurs services et leurs annonces ouvertes sont lisibles dans les mêmes conditions que ceux des membres. La vue publique `public_profiles` ne reprend pas `account_type`. Le bureau d’administration les affiche sous les libellés « Maison » et « MAISON ». Un profil `seed` ou `system` n’est pas payable (`PROVIDER_NOT_PAYABLE`).

Les comptes de recette, identifiés par `lyann_is_recipe_account`, restent exclus de cet annuaire et de ces annonces. Un bandeau « Démonstration — données fictives » existe sur le bureau financier ; il ne marque pas les profils maison dans l’annuaire public.

---

# I. Page legal.html

Espace juridique

# Conditions & informations légales

Dernière mise à jour : 21 septembre 2026

Bienvenue dans l’espace juridique de LYANN. Vous trouverez ici les conditions qui encadrent l’utilisation de la plateforme, les abonnements, la protection de vos données personnelles ainsi que les informations légales relatives à LYANN.

En créant un compte ou en utilisant LYANN, vous reconnaissez avoir pris connaissance des conditions applicables aux services que vous utilisez.

## Conditions générales d’utilisation

*Les règles pour utiliser LYANN.*

Les Conditions Générales d’Utilisation (« CGU ») définissent les règles applicables à l’utilisation de LYANN par les Demandeurs et les Lyanneurs.

Elles précisent notamment les règles relatives à la création d’un compte, à la publication d’une demande, aux propositions des Lyanneurs, à la messagerie, aux prestations, aux profils, aux avis, aux badges, aux vérifications et à la modération.

        Consulter les CGU

## Conditions générales de vente

*Abonnements, facturation et services payants.*

Les Conditions Générales de Vente (« CGV ») encadrent les services payants proposés par LYANN, notamment les éventuels abonnements Lyanneur Plus, Lyanneur Pro et Lyanneur Ultime.

Elles précisent notamment les conditions de souscription, les prix, le paiement, le renouvellement, la résiliation et, lorsque celui-ci est applicable, le droit de rétractation.

Les fonctionnalités et tarifs applicables sont ceux présentés à l’utilisateur avant la validation de sa commande.

        Consulter les CGV

## Paiements & prestations

*Comprendre le rôle de LYANN lors d’une prestation.*

LYANN est une plateforme de mise en relation.

Sauf indication expresse contraire, LYANN n’est pas le prestataire qui réalise la mission : la prestation est convenue entre le Demandeur et le Lyanneur.

Cette section explique notamment le fonctionnement des propositions, devis, paiements, paiements par étape, annulations, incidents et éventuels mécanismes de protection proposés par LYANN.

        Consulter les conditions de paiement et de prestation

## Confidentialité & données personnelles

*Vos données, vos droits.*

Cette politique explique quelles données peuvent être collectées par LYANN, pourquoi elles sont utilisées, pendant combien de temps elles peuvent être conservées et avec quels prestataires elles peuvent être partagées lorsque cela est nécessaire au fonctionnement du service.

Elle explique également comment exercer vos droits relatifs à vos données personnelles.

Pour toute demande concernant vos données : contact@lyann.app (mailto:contact@lyann.app)

        Consulter la politique de confidentialité

## Cookies & traceurs

LYANN peut utiliser des cookies, SDK et technologies similaires nécessaires au fonctionnement, à la sécurité et, selon vos choix, à la mesure d’audience ou à d’autres fonctionnalités.

Lorsque votre consentement est requis, vous pouvez accepter, refuser ou personnaliser les traceurs concernés. Vous pouvez modifier vos choix ultérieurement depuis les paramètres prévus à cet effet.

          Consulter la politique relative aux cookies

## Avis, badges & vérifications

LYANN utilise différents mécanismes destinés à renforcer la confiance entre les membres de la communauté.

Selon les fonctionnalités disponibles, un profil peut notamment présenter des informations relatives à la vérification de son identité, de son statut professionnel, de son SIRET ou de certains justificatifs d’assurance.

Un abonnement payant ne permet jamais, à lui seul, d'obtenir un badge présenté comme une vérification.

Un badge « Identité vérifiée », « Professionnel vérifié », « Assurance vérifiée » ou équivalent signifie que les éléments correspondant à cette vérification ont effectivement fait l’objet du contrôle prévu par LYANN.

Une vérification ne constitue toutefois pas une garantie absolue de compétence, de solvabilité ou de bonne exécution future d’une prestation.

Les avis publiés doivent correspondre à une expérience réelle et respecter les règles de la plateforme.

        Consulter les règles relatives aux avis et vérifications

## Charte LYANN

LYANN repose sur une idée simple : mettre les personnes en relation dans un cadre fondé sur la proximité, la confiance et le respect.

Chaque membre de la communauté s’engage notamment à être honnête sur son besoin ou ses compétences, respecter les autres utilisateurs, annoncer clairement les conditions d’une prestation, respecter ses engagements et ne proposer que des prestations qu’il est légalement autorisé à réaliser.

Les comportements frauduleux, menaçants, discriminatoires ou dangereux n’ont pas leur place sur LYANN.

        Consulter la Charte LYANN

## Mentions légales

### Éditeur de LYANN

LYANN est édité et exploité par :

**YOYOOTT**
Société par actions simplifiée unipersonnelle (SASU)
Capital social : 1 000 €

34 avenue des Champs-Élysées
75008 Paris — France

SIREN : 914 471 040
SIRET : 914 471 040 00016
TVA intracommunautaire : FR59 914471040
Immatriculation : RCS Paris

Président : Yoann Danier
Directeur de la publication : David Tigiffon

Contact : contact@lyann.app (mailto:contact@lyann.app)

### Hébergement

LYANN utilise les services d'hébergement et d'infrastructure de Vercel Inc. Les informations complètes relatives à l’hébergeur figurent dans les mentions légales détaillées.

        Consulter les mentions légales complètes

## Besoin d’aide ?

Pour toute question concernant LYANN, votre compte, une prestation ou les présentes conditions : contact@lyann.app (mailto:contact@lyann.app)

Pour signaler un contenu, un comportement ou une situation susceptible d’enfreindre les règles de LYANN : contact@lyann.app (mailto:contact@lyann.app)

Pour exercer vos droits relatifs à vos données personnelles : contact@lyann.app (mailto:contact@lyann.app)

LYANN — Sé Lyann a lòt© 2026 YOYOOTT — Tous droits réservés.

       Retour aux conditions

## Document 1 — Mentions légales

### Éditeur

Le site et l’application LYANN sont édités par :

**YOYOOTT**, société par actions simplifiée unipersonnelle (SASU) au capital social de **1 000 euros**, dont le siège social est situé :

34 avenue des Champs-Élysées
75008 Paris
France

- SIREN : **914 471 040**

- SIRET du siège : **914 471 040 00016**

- TVA intracommunautaire : **FR59 914471040**

- Immatriculation : **RCS Paris**

- Adresse électronique : contact@lyann.app (mailto:contact@lyann.app)

- Président : **Yoann Danier**

- Directeur de la publication : **David Tigiffon**

Ci-après « LYANN », « YOYOOTT », « nous » ou « la Plateforme ».

### Hébergement

Le service est hébergé par :

**Vercel Inc.**

** Coordonnées complètes de l’hébergeur à confirmer avant publication.

Site de l’hébergeur : Vercel.

### Propriété intellectuelle

La marque LYANN, son identité visuelle, son logo, ses interfaces, textes, éléments graphiques, logiciels, bases de données et contenus créés par YOYOOTT sont protégés par les droits de propriété intellectuelle applicables.

Toute reproduction, représentation, adaptation, extraction ou exploitation non autorisée est interdite.

Les utilisateurs restent titulaires des droits sur les contenus qu’ils publient, sous réserve de la licence nécessaire au fonctionnement de LYANN prévue dans les CGU.

## Document 2 — Conditions Générales d’Utilisation

### Article 1 — Objet

LYANN est une plateforme numérique de proximité permettant la mise en relation entre :

- des personnes recherchant une aide, un service ou une prestation, dénommées « Demandeurs » ;

- des personnes susceptibles de répondre à ces besoins, dénommées « Lyanneurs ».

Un même utilisateur peut, selon les circonstances, être Demandeur et Lyanneur.

LYANN permet notamment de publier des demandes, consulter des opportunités, proposer des prestations, échanger via une messagerie, convenir de rendez-vous, transmettre des devis ou propositions, organiser certaines prestations par étapes ou paiements par étape, effectuer ou recevoir certains paiements et publier des évaluations.

Sauf mention contraire, **LYANN agit comme intermédiaire technique et commercial et n’exécute pas elle-même les prestations conclues entre utilisateurs.**

### Article 2 — Acceptation

L’utilisation de LYANN implique l’acceptation des présentes CGU.

Lors de la création d’un compte ou de certaines opérations importantes, l’utilisateur peut être invité à confirmer expressément son acceptation.

Les CGU applicables sont celles en vigueur à la date de l’utilisation concernée.

### Article 3 — Conditions d’accès

L’utilisateur doit disposer de la capacité juridique nécessaire pour utiliser LYANN et conclure les opérations envisagées.

L’utilisation de fonctionnalités impliquant paiement, contractualisation ou réalisation de prestations peut être limitée aux personnes majeures.

LYANN peut demander toute information raisonnablement nécessaire à la vérification d’un compte.

### Article 4 — Compte utilisateur

L’utilisateur s’engage à fournir des informations sincères, exactes et actualisées. Il est responsable de son compte, de ses identifiants, des informations publiées, des actions effectuées depuis son compte et de la mise à jour de ses informations.

Il est interdit de créer un compte sous une fausse identité ou d’usurper l’identité d’un tiers.

Toute compromission présumée du compte doit être signalée à contact@lyann.app (mailto:contact@lyann.app).

### Article 5 — Publication d’une demande

Le Demandeur peut publier une annonce décrivant son besoin. Il doit fournir une description aussi exacte que raisonnablement possible et signaler toute information susceptible d’influencer la nature, le prix, la sécurité ou les conditions de réalisation de la prestation.

Il est interdit de publier une demande illégale, frauduleuse, dangereuse, discriminatoire, portant atteinte aux droits d’un tiers, destinée à contourner les règles de LYANN, ou impliquant une activité réglementée lorsque les conditions légales ne sont pas satisfaites.

LYANN peut retirer ou suspendre une annonce en cas de doute sérieux.

### Article 6 — Réponses et propositions

Les Lyanneurs peuvent répondre aux demandes accessibles depuis leur compte. Selon leur formule, ils peuvent notamment transmettre une proposition simple, un prix, une estimation, un devis détaillé, des frais de déplacement, de la main-d’œuvre, des matériaux, des étapes ou paiements par étape.

Les fonctionnalités disponibles peuvent varier selon l’abonnement. Les limites de réponses éventuellement applicables sont indiquées directement dans l’application et peuvent évoluer.

### Article 7 — Formation du contrat entre utilisateurs

Lorsqu’un Demandeur accepte une proposition, un accord peut être conclu directement entre le Demandeur et le Lyanneur.

Le Lyanneur est responsable de la description, du prix, des délais et de l’exécution de sa prestation. Le Demandeur est responsable des informations fournies concernant son besoin et du respect de ses engagements.

Sauf disposition contraire expressément indiquée, **YOYOOTT n’est pas le prestataire de la mission commandée.**

### Article 8 — Particuliers et professionnels

LYANN peut mettre en relation des utilisateurs ayant des statuts différents. Un Lyanneur doit déclarer sincèrement s’il intervient notamment en qualité de particulier ou de professionnel.

Un professionnel est responsable du respect de l’ensemble des obligations applicables à son activité, notamment immatriculation, qualification professionnelle, fiscalité, cotisations sociales, assurance, facturation, garanties légales, information des consommateurs et droit de rétractation lorsqu’il s’applique.

LYANN peut demander des justificatifs.

### Article 9 — Activités réglementées

Certaines activités nécessitent des qualifications, autorisations, assurances ou garanties particulières. Il appartient au Lyanneur de vérifier qu’il est légalement autorisé à réaliser la prestation proposée.

LYANN peut empêcher ou limiter l’accès à certaines catégories lorsque les justificatifs nécessaires n’ont pas été fournis.

### Article 10 — Vérification d’identité

LYANN peut mettre en œuvre un processus de vérification d’identité directement ou par l’intermédiaire d’un prestataire spécialisé.

La vérification d’identité signifie uniquement que certains éléments permettant d’établir l’identité ont été contrôlés. Elle ne constitue ni une garantie de compétence ni une garantie de bonne exécution future.

### Article 11 — Classement des Lyanneurs

Le classement et la visibilité des profils peuvent notamment prendre en compte la correspondance entre les compétences et la demande, la localisation et la zone d’intervention, la disponibilité, les catégories déclarées, la complétude du profil, les vérifications effectuées, les évaluations, l’historique d’utilisation, la qualité de service observée, la réactivité et la formule d’abonnement souscrite.

Certaines offres payantes peuvent améliorer la visibilité d’un profil. Un abonnement payant **ne garantit jamais l’obtention d’une mission, un volume de demandes ou un chiffre d’affaires.**

### Comportements interdits

Sont notamment interdits : fraude, faux profil, usurpation d’identité, faux justificatif, faux avis, harcèlement, menace, discrimination, activité illicite, manipulation du classement, création artificielle de transactions, détournement frauduleux du système de paiement, utilisation des coordonnées d’un utilisateur à des fins étrangères à la mission, collecte massive de données, scraping non autorisé, tentative d’accès aux comptes d’autres utilisateurs, atteinte à la sécurité de LYANN.

### Modération et suspension

LYANN peut prendre des mesures proportionnées lorsqu’un compte présente un risque pour les utilisateurs ou la plateforme : avertissement, limitation de fonctionnalité, retrait de contenu, suspension temporaire, demande de justificatifs, retrait d’un badge, suspension d’une annonce, fermeture de compte dans les cas justifiés.

### Propriété des contenus utilisateurs

L’utilisateur conserve les droits qu’il détient sur les photographies, textes et autres contenus qu’il publie.

Il accorde à YOYOOTT, pour la durée nécessaire au fonctionnement du service, une licence non exclusive permettant d’héberger, stocker, reproduire techniquement, afficher et adapter ces contenus aux formats nécessaires à LYANN. Cette licence est limitée aux besoins de fonctionnement, sécurisation, présentation et promotion du service dans les conditions autorisées.

L’utilisateur garantit disposer des droits nécessaires sur les contenus publiés.

### Responsabilité

LYANN fournit principalement un service d’intermédiation. LYANN ne peut garantir qu’une demande recevra une réponse, qu’un Lyanneur acceptera une mission, qu’une proposition sera acceptée, la disponibilité permanente d’un utilisateur, la qualité d’une prestation indépendante, ni un résultat économique pour un Lyanneur.

Aucune disposition des présentes ne vise à exclure une responsabilité qui ne pourrait légalement être exclue. Chaque utilisateur demeure responsable de ses propres actes, engagements et obligations légales.

### Évolution, disponibilité, droit applicable

LYANN est susceptible d’évoluer. Des fonctionnalités peuvent être ajoutées, modifiées ou supprimées. Les modifications substantielles des conditions contractuelles sont communiquées selon les modalités appropriées avant leur prise d’effet lorsque la réglementation l’exige.

YOYOOTT s’efforce d’assurer la disponibilité de LYANN mais ne garantit pas une disponibilité permanente et ininterrompue. Des interruptions peuvent intervenir notamment pour maintenance, mises à jour, incidents, sécurité, défaillance d’un prestataire ou événement indépendant de la volonté de YOYOOTT.

Les présentes conditions sont soumises au droit français. Pour les consommateurs, cette clause ne prive pas l’utilisateur des dispositions impératives protectrices auxquelles il peut prétendre. Les règles légales relatives à la compétence juridictionnelle demeurent applicables.

**Conditions LYANN — Version 1.0 — Septembre 2026.** YOYOOTT se réserve la possibilité de faire évoluer ces documents afin notamment de tenir compte des évolutions de LYANN, de son modèle économique, de ses prestataires et de la réglementation applicable.

## Document 3 — Conditions Générales de Vente des abonnements LYANN

### Formules

LYANN peut proposer plusieurs formules. Les fonctionnalités, limites et tarifs définitifs affichés dans l’application au moment de la souscription prévalent en cas d’évolution ultérieure de l’offre.

#### Lyanneur

Formule gratuite permettant l’accès aux fonctionnalités essentielles de la plateforme. Elle peut comporter des limitations concernant notamment le nombre de réponses, le nombre de catégories, les photographies du portfolio, les zones d’intervention et les fonctionnalités professionnelles.

#### Lyanneur Plus

**Tarif envisagé : 7,90 € / mois.** Peut notamment comprendre un nombre supérieur de réponses, un portfolio étendu, plusieurs catégories d’activité, des statistiques de base, une visibilité améliorée, des alertes personnalisées, des fonctionnalités supplémentaires de profil, et le badge de formule Lyanneur Plus, qui ne constitue pas une vérification d’identité.

Le paiement de l’abonnement ne suffit jamais, à lui seul, à obtenir un badge de vérification.

#### Lyanneur Pro

**Tarif envisagé : 19,90 € / mois.** Peut notamment comprendre les fonctionnalités de Plus ainsi que des propositions professionnelles détaillées, devis, ventilation déplacement / main-d’œuvre / matériaux, paiement par étape accessible dans toutes les formules, dossier professionnel et badge Vérifié après examen des justificatifs, suivi d’activité, statistiques avancées, outils de gestion, historique financier, exports destinés à faciliter la comptabilité, export CSV lorsque disponible, et visibilité renforcée.

#### Lyanneur Ultime

**Tarif envisagé : sur demande, offre bientôt disponible.** Peut notamment comprendre les fonctionnalités de Pro ainsi que la gestion de plusieurs collaborateurs, les multi-zones géographiques, un tableau de bord entreprise, des statistiques avancées, des fonctionnalités d’export, un support prioritaire, et l’accès éventuel à certaines demandes réservées aux professionnels vérifiés.

Les termes « vérifié », « professionnel vérifié », « assurance vérifiée » ou équivalents décrivent exclusivement les contrôles effectivement réalisés par LYANN. Ils ne constituent pas une garantie générale de solvabilité, compétence, qualité ou bonne exécution.

### Prix, paiement, renouvellement, rétractation

Les prix applicables sont ceux affichés dans LYANN au moment de la commande. Les prix sont présentés avec l’indication de la fiscalité applicable.

Les formules payantes ne sont pas ouvertes. Aucun abonnement n’est facturé. Lorsqu’un paiement de mission est proposé dans la conversation, il est encaissé par Stripe pour le compte de YOYOOTT, selon les conditions de paiement des prestations.

Lorsqu’un abonnement est souscrit sous forme récurrente, sa périodicité et les conditions de renouvellement sont affichées avant la commande. L’utilisateur peut demander la résiliation selon les modalités disponibles dans son compte ou imposées par la plateforme de distribution concernée. La résiliation empêche le renouvellement futur mais n’entraîne pas nécessairement le remboursement de la période déjà commencée, sous réserve des droits impératifs du consommateur.

Lorsque le droit de rétractation légal est applicable à un consommateur, celui-ci bénéficie du délai prévu par la législation en vigueur. Lorsque l’utilisateur demande l’exécution immédiate d’un service avant la fin du délai légal, les conséquences de cette demande lui sont présentées conformément aux dispositions applicables.

## Document 4 — Conditions de mise en relation, prestations et paiements

### Paiements des prestations

Lorsqu’un devis a été accepté, le Demandeur paie le paiement par étape par carte dans la conversation. Le paiement est encaissé immédiatement par Stripe sur le compte de YOYOOTT, éditeur de LYANN. Ce n’est pas une simple empreinte : la carte est débitée au moment du paiement.

**LYANN n’est pas un établissement bancaire.** Stripe traite le paiement. YOYOOTT encaisse le montant, puis verse au Lyanneur la part qui lui revient après validation de la prestation.

### Libération des fonds et paiements par étape

Le versement au Lyanneur n’a lieu qu’après la validation du Demandeur. Le Lyanneur indique que le travail est terminé. Le Demandeur confirme. YOYOOTT verse alors au Lyanneur le prix du paiement par étape, diminué de la commission LYANN. Tant que cette confirmation n’a pas eu lieu, l’argent reste sur le compte de YOYOOTT.

Une prestation peut être découpée en plusieurs paiements par étape. Chaque paiement par étape précise son objet et son montant. Il est payé, réalisé et validé séparément.

Si le Demandeur signale un problème avant cette validation, le versement est suspendu. YOYOOTT examine la situation. Cette suspension ne remplace pas le recours au médiateur de la consommation décrit plus bas.

### Frais LYANN

Pour chaque paiement par étape payé, le Demandeur paie des frais de protection de 3 % du prix du paiement par étape, avec un minimum de 1,49 €. Le Lyanneur verse une commission de 3 % du même prix. Les deux montants sont calculés en centimes et arrondis au centime le plus proche, au demi-centime supérieur. Le minimum s’applique à chaque paiement, donc à chaque paiement par étape, et non une seule fois pour tout le devis.

Exemple pour 100,00 € : les 3 % font 3,00 €, au-dessus du minimum. Le Demandeur paie 103,00 € et le Lyanneur reçoit 97,00 €.

Exemple pour 10,00 € : les 3 % feraient 0,30 €, le minimum de 1,49 € s’applique. Le Demandeur paie 11,49 € et le Lyanneur reçoit 9,70 €.

**Aucun autre frais n’est ajouté au moment du paiement.** Les formules d’abonnement payantes ne sont pas ouvertes et ne sont pas facturées.

### Annulation, incident et litige

Les conditions d’annulation applicables à une prestation sont affichées lorsque cela est pertinent. En cas de difficulté, les utilisateurs sont invités à privilégier la messagerie LYANN afin de conserver une trace des échanges.

Un utilisateur peut signaler notamment une prestation non réalisée, une prestation substantiellement différente de celle convenue, un comportement dangereux, une tentative de fraude, une absence au rendez-vous ou un problème de paiement.

LYANN peut examiner les informations disponibles et prendre des mesures concernant l’utilisation de sa plateforme. Cette intervention ne signifie pas que LYANN devient partie au contrat conclu entre les utilisateurs.

## Document 5 — Politique de confidentialité

### Responsable du traitement

**YOYOOTT**
34 avenue des Champs-Élysées
75008 Paris
France

Contact données personnelles : contact@lyann.app (mailto:contact@lyann.app)

### Données susceptibles d’être collectées

Selon l’utilisation de LYANN :

#### Compte

Nom, prénom, pseudonyme, photo, email, téléphone et identifiants techniques.

#### Profil Lyanneur

Présentation, compétences, catégories, portfolio, zones d’intervention et disponibilités.

#### Vérification

Informations nécessaires à la vérification d’identité ou du statut professionnel.

#### Informations professionnelles

SIREN/SIRET, dénomination, justificatifs, assurances et documents professionnels.

#### Demandes

Description, photographies, localisation et informations relatives au besoin.

#### Transactions

Montants, statut des paiements, remboursements et références de transaction. LYANN n’a pas vocation à conserver les données complètes de carte bancaire lorsque celles-ci sont traitées directement par le prestataire de paiement.

#### Communications

Messages échangés via LYANN et communications adressées au support.

#### Données techniques

Adresse IP, appareil, système, version de l’application, journaux techniques, données de sécurité et événements d’utilisation.

#### Localisation

Lorsque la fonctionnalité est activée, LYANN peut utiliser des informations de localisation afin notamment d’afficher des demandes ou Lyanneurs pertinents à proximité.

### Finalités et bases juridiques

Les données peuvent notamment être traitées afin de créer et gérer les comptes, permettre la mise en relation, fournir la messagerie, localiser les opportunités pertinentes, gérer les propositions et rendez-vous, permettre les paiements, gérer les abonnements, vérifier les identités et certaines informations professionnelles, prévenir la fraude, assurer la sécurité, traiter les réclamations, gérer les avis, améliorer LYANN, produire des statistiques, respecter les obligations légales, adresser des communications relatives au service, et envoyer des communications commerciales lorsque leur envoi est juridiquement autorisé.

Selon le traitement concerné, LYANN peut s’appuyer sur l’exécution d’un contrat ou de mesures précontractuelles, le respect d’une obligation légale, l’intérêt légitime de YOYOOTT notamment pour la sécurité et la prévention de la fraude, et le consentement lorsque celui-ci est requis.

### Destinataires, transferts, durées

Les données sont accessibles uniquement aux personnes et prestataires qui en ont besoin pour leurs fonctions. Ils peuvent notamment comprendre les équipes autorisées de YOYOOTT, hébergeurs, prestataires d’authentification, de stockage, de paiement, de vérification d’identité, de notification et messagerie, de support, et les autorités légalement habilitées.

LYANN utilise actuellement ou envisage notamment des infrastructures et services tiers nécessaires au fonctionnement de la plateforme. La liste pertinente sera actualisée à mesure que l’architecture de production sera finalisée.

Certains prestataires techniques peuvent traiter des données depuis des pays situés hors de l’Espace économique européen. Lorsque cela est nécessaire, YOYOOTT met en œuvre les mécanismes prévus par la réglementation applicable afin d’encadrer ces transferts.

Les données sont conservées pendant une durée proportionnée à leur finalité, notamment pendant la durée du compte puis pendant la période nécessaire au traitement des obligations résiduelles, selon les durées légales pour les documents comptables, selon les obligations comptables, fiscales et de lutte contre la fraude pour les transactions, pendant le temps nécessaire puis les délais de prescription pour le support et les litiges, selon la durée strictement nécessaire pour les justificatifs de vérification, et pendant une durée adaptée aux impératifs de sécurité pour les journaux techniques.

Les durées techniques détaillées seront précisées avant le lancement commercial définitif.

### Droits RGPD

Sous réserve des conditions légales applicables, une personne peut exercer notamment ses droits d’accès, de rectification, d’effacement, de limitation, d’opposition, de portabilité, et de retrait du consentement lorsqu’un traitement repose sur celui-ci.

Les demandes peuvent être adressées à contact@lyann.app (mailto:contact@lyann.app). Une preuve d’identité peut être demandée lorsque cela est nécessaire pour éviter la communication de données à une personne non autorisée.

Les personnes disposent également du droit d’introduire une réclamation auprès de la **Commission nationale de l’informatique et des libertés (CNIL)**.

### Sécurité, géolocalisation, communications, suppression

YOYOOTT met en œuvre des mesures techniques et organisationnelles adaptées aux risques afin de protéger les données contre notamment l’accès non autorisé, la perte, l’altération, la divulgation et la destruction. Aucun système informatique ne pouvant garantir une sécurité absolue, les utilisateurs sont également invités à protéger leurs identifiants.

LYANN peut proposer des fonctions reposant sur la localisation. Lorsque l’autorisation du terminal est nécessaire, l’utilisateur peut la refuser ou la retirer depuis les réglages de son appareil. Certaines fonctionnalités de proximité peuvent alors être limitées. LYANN doit éviter d’afficher publiquement l’adresse personnelle précise d’un utilisateur lorsque celle-ci n’est pas nécessaire à la mise en relation.

LYANN peut adresser les communications nécessaires au fonctionnement du service, notamment sécurité, proposition reçue, message, rendez-vous, évolution d’une mission, paiement, document important, modification substantielle du service. Les communications commerciales sont gérées séparément lorsque la réglementation exige la possibilité de s’y opposer ou un consentement préalable.

L’utilisateur peut demander la fermeture de son compte selon les modalités proposées dans LYANN ou en contactant contact@lyann.app (mailto:contact@lyann.app). Certaines informations peuvent toutefois devoir être conservées après la fermeture lorsque cela est nécessaire au respect d’une obligation légale, à la prévention de la fraude ou à la défense de droits en justice.

## Document 6 — Politique relative aux cookies et traceurs

LYANN peut utiliser des cookies, SDK ou technologies similaires.

### Traceurs nécessaires

Ils permettent notamment l’authentification, la sécurité, la conservation d’une session, le fonctionnement technique et les préférences indispensables. Ils peuvent être utilisés lorsqu’ils sont strictement nécessaires au service dans les conditions prévues par la réglementation.

### Mesure d’audience et autres traceurs

Lorsque le consentement est légalement requis, les traceurs concernés ne sont activés qu’après recueil du choix de l’utilisateur. L’interface doit permettre notamment :

- **Tout accepter**

- **Tout refuser**

- **Personnaliser**

Le refus doit être aussi accessible que l’acceptation. L’utilisateur doit pouvoir modifier ultérieurement son choix depuis LYANN.

** Liste exacte des traceurs à compléter lorsque les outils d’analytics, marketing et mesure d’audience définitifs auront été choisis.

## Document 7 — Politique relative aux avis, badges et vérifications

### Avis et évaluations

Après une prestation, LYANN peut permettre aux utilisateurs de publier une note et/ou un commentaire. Une évaluation doit refléter une expérience réelle.

Sont interdits : faux avis, avis achetés, avis issus d’une mission fictive, chantage à l’évaluation, contenu injurieux ou discriminatoire, divulgation injustifiée de données personnelles.

LYANN peut mettre en place des mécanismes permettant de privilégier les avis liés à une prestation effectivement réalisée via la plateforme. LYANN indique lorsque les avis font l’objet d’un contrôle. La date de publication et, le cas échéant, de modification peut être affichée. Un utilisateur concerné peut signaler un doute motivé concernant l’authenticité d’un avis.

### Badges LYANN

LYANN peut notamment utiliser :

#### Identité vérifiée

Identité contrôlée selon le processus applicable.

#### Professionnel vérifié

Certaines informations relatives à l’activité professionnelle ont été contrôlées.

#### SIRET vérifié

Correspondance de certaines informations d’établissement contrôlée.

#### Assurance vérifiée

Justificatif d’assurance contrôlé à une date déterminée.

#### Décennale vérifiée

Justificatif de garantie décennale contrôlé lorsque cette assurance est pertinente pour l’activité déclarée.

#### Top Lyanneur

Distinction susceptible de dépendre de critères objectifs définis par LYANN, tels que l’historique de missions, les évaluations et la qualité de service. Les critères précis des badges seront accessibles depuis LYANN.

## Document 8 — Charte de la communauté LYANN

LYANN repose sur la proximité, l’entraide, la confiance et le respect. Chaque membre s’engage à :

**Être honnête.** Décrire sincèrement son besoin, son expérience et ses compétences.

**Être respectueux.** Aucun comportement discriminatoire, agressif, intimidant ou humiliant n’est accepté.

**Être fiable.** Respecter autant que possible les horaires, rendez-vous et engagements pris.

**Être transparent.** Annoncer clairement le prix et les conditions de la prestation.

**Travailler en sécurité.** Ne pas réaliser une activité nécessitant une qualification, autorisation ou assurance que l’on ne possède pas.

**Respecter les lieux et les personnes.**

**Utiliser loyalement les avis.**

**Signaler les comportements dangereux ou frauduleux.**

## Réclamations, médiation et contact

Pour toute réclamation concernant directement les services fournis par LYANN : contact@lyann.app (mailto:contact@lyann.app)

YOYOOTT — 34 avenue des Champs-Élysées, 75008 Paris, France.

Lorsqu’un consommateur a préalablement adressé une réclamation écrite à YOYOOTT qui n’a pas permis de résoudre le litige, il peut, lorsque les conditions légales sont réunies, recourir gratuitement au médiateur de la consommation.

Le médiateur désigné est le Centre de la Médiation de la Consommation de Conciliateurs de Justice (CM2C), 49 rue de Ponthieu, 75008 Paris. Site : www.cm2c.net (https://www.cm2c.net/). Le consommateur peut le saisir en ligne sur ce site, ou par courrier à l’adresse ci-dessus.

---

# II. Page confidentialite.html

Retour aux conditions
     Données personnelles

# Politique de confidentialité

Dernière mise à jour : 21 septembre 2026

Chez **LYANN**, la confiance passe aussi par la protection de vos données personnelles.

La présente Politique de confidentialité explique quelles données peuvent être collectées lorsque vous utilisez LYANN, pourquoi elles sont utilisées, avec qui elles peuvent être partagées, combien de temps elles peuvent être conservées et quels sont vos droits.

## 1. Responsable du traitement

LYANN est édité et exploité par :

**YOYOOTT**
Société par actions simplifiée unipersonnelle (SASU)
Capital social : **1 000 €**

34 avenue des Champs-Élysées
75008 Paris
France

SIREN : **914 471 040**
SIRET : **914 471 040 00016**

Contact concernant la protection des données : **contact@lyann.app** (mailto:contact@lyann.app)

YOYOOTT est responsable des traitements de données personnelles réalisés dans le cadre de l’exploitation de LYANN, sauf lorsqu’un prestataire agit en qualité de responsable de traitement indépendant pour certaines opérations.

## 2. À qui s’applique cette politique ?

Cette politique concerne notamment :

- les visiteurs du site LYANN ;

- les personnes créant un compte ;

- les Demandeurs publiant un besoin ;

- les Lyanneurs proposant leurs services ;

- les professionnels utilisant LYANN ;

- les personnes communiquant avec le support ;

- les utilisateurs des applications mobiles LYANN.

## 3. Données que nous pouvons collecter

Les données effectivement collectées dépendent de la manière dont vous utilisez LYANN et des fonctionnalités que vous activez.

### Données de compte

Lors de la création et de l’utilisation d’un compte, nous pouvons notamment traiter :

- nom ;

- prénom ;

- pseudonyme ou nom affiché ;

- adresse électronique ;

- numéro de téléphone ;

- photo de profil ;

- identifiants internes du compte ;

- date de création du compte ;

- préférences du compte.

Certaines informations sont indispensables pour fournir le service. D’autres sont facultatives.

## 4. Profil Lyanneur

Lorsque vous utilisez LYANN comme Lyanneur, nous pouvons notamment traiter :

- présentation ;

- compétences ;

- catégories d’activité ;

- expérience ;

- photographies et réalisations du portfolio ;

- zones d’intervention ;

- disponibilités ;

- évaluations et avis ;

- statistiques liées à votre activité sur LYANN ;

- historique des prestations et propositions réalisées sur la plateforme.

Certaines de ces informations peuvent être rendues visibles aux autres utilisateurs afin de permettre la mise en relation.

## 5. Données professionnelles

Lorsqu’un utilisateur déclare exercer en qualité de professionnel, LYANN peut traiter certaines informations telles que :

- dénomination ou nom commercial ;

- SIREN ;

- SIRET ;

- adresse professionnelle ;

- activité déclarée ;

- statut professionnel ;

- justificatifs professionnels ;

- attestations d’assurance ;

- assurance responsabilité civile professionnelle ;

- assurance décennale lorsqu’elle est applicable à l’activité concernée.

Certaines informations peuvent être vérifiées auprès de sources officielles ou de prestataires spécialisés.

## 6. Vérification d’identité

LYANN peut proposer ou imposer une vérification d’identité pour certaines fonctionnalités.

Selon la solution de vérification utilisée, certaines informations peuvent être demandées, telles que :

- nom ;

- prénom ;

- date de naissance ;

- document d’identité ;

- photographie ou contrôle de correspondance ;

- résultat ou statut de la vérification.

Lorsque la vérification est confiée à un prestataire spécialisé, celui-ci peut traiter directement certaines données.

LYANN cherche à limiter la conservation des documents d’identité au strict nécessaire.

Les modalités précises dépendront du prestataire de vérification retenu.

## 7. Demandes publiées sur LYANN

Lorsque vous publiez un besoin, nous pouvons traiter :

- titre de la demande ;

- description ;

- catégorie ;

- photographies ;

- documents éventuellement ajoutés ;

- budget ou estimation ;

- disponibilité ;

- zone géographique ;

- informations nécessaires à la compréhension de la mission.

Nous vous recommandons de ne jamais publier dans une annonce des informations personnelles qui ne sont pas nécessaires à la réalisation de votre demande.

## 8. Localisation

La proximité est au cœur du fonctionnement de LYANN.

Selon les fonctionnalités utilisées et les autorisations accordées, LYANN peut traiter :

- une commune ;

- un code postal ;

- une zone d’intervention ;

- une position approximative ;

- et, lorsque cela est réellement nécessaire et autorisé par l’utilisateur, une localisation plus précise.

Ces informations peuvent notamment servir à :

- trouver des Lyanneurs à proximité ;

- afficher les demandes pertinentes ;

- calculer ou estimer une distance ;

- déterminer une zone d’intervention ;

- améliorer la pertinence des résultats.

**LYANN n’a pas vocation à afficher publiquement l’adresse personnelle précise d’un utilisateur lorsque cela n’est pas nécessaire.**

Vous pouvez retirer les autorisations de localisation depuis les réglages de votre appareil lorsqu’elles reposent sur ces autorisations.

Certaines fonctionnalités peuvent alors devenir moins précises ou indisponibles.

## 9. Messagerie

Lorsque vous utilisez la messagerie LYANN, nous pouvons traiter :

- messages envoyés et reçus ;

- date et heure des échanges ;

- pièces jointes ;

- informations relatives à la mission concernée ;

- événements nécessaires au fonctionnement et à la sécurité de la messagerie.

Ces données permettent notamment aux utilisateurs de communiquer et peuvent contribuer au traitement d’un signalement, d’une fraude ou d’un litige.

Nous vous déconseillons de communiquer dans la messagerie des données sensibles qui ne sont pas nécessaires à la prestation.

## 10. Propositions, devis et prestations

LYANN peut traiter les informations relatives aux prestations réalisées ou envisagées, notamment :

- propositions ;

- devis ;

- prix ;

- frais de déplacement ;

- main-d’œuvre ;

- matériaux ;

- rendez-vous ;

- étapes ou paiements par étape ;

- validations ;

- annulations ;

- incidents ;

- documents liés à la prestation.

## 11. Paiements

Lorsque les fonctionnalités de paiement seront activées, LYANN pourra traiter certaines informations nécessaires au suivi des transactions, notamment :

- montant ;

- devise ;

- référence de transaction ;

- statut du paiement ;

- date ;

- remboursement éventuel ;

- frais applicables ;

- identité des parties à la transaction.

Les paiements pourront être techniquement réalisés par un prestataire de services de paiement spécialisé.

**LYANN n’a pas vocation à conserver directement les numéros complets de cartes bancaires lorsque ceux-ci sont traités directement par le prestataire de paiement.**

Les informations relatives au prestataire de paiement seront actualisées lors de l’activation définitive de cette fonctionnalité.

## 12. Abonnements

Lorsque vous souscrivez une formule payante, nous pouvons traiter :

- formule choisie ;

- date de souscription ;

- statut de l’abonnement ;

- historique des renouvellements ;

- factures ;

- résiliation ;

- informations nécessaires à la gestion du paiement.

## 13. Avis et réputation

LYANN peut traiter :

- notes ;

- commentaires ;

- réponses aux avis ;

- date de publication ;

- mission associée ;

- signalements ;

- historique nécessaire à la détection de faux avis.

Certaines informations peuvent être rendues publiques sur le profil concerné.

## 14. Données techniques et de sécurité

Lorsque vous utilisez LYANN, certaines données techniques peuvent être automatiquement traitées :

- adresse IP ;

- type d’appareil ;

- système d’exploitation ;

- navigateur ;

- version de l’application ;

- identifiants techniques ;

- date et heure de connexion ;

- journaux techniques ;

- événements de sécurité ;

- erreurs et diagnostics.

Ces informations sont notamment utilisées pour faire fonctionner LYANN, prévenir les fraudes, résoudre les problèmes techniques et protéger les utilisateurs.

## 15. Pourquoi utilisons-nous vos données ?

Nous utilisons les données personnelles notamment afin de :

### Fournir LYANN

Créer et gérer les comptes, publier les demandes, présenter les profils, permettre les mises en relation et fournir les différentes fonctionnalités.

### Faciliter les mises en relation

Afficher des demandes et des Lyanneurs pertinents selon notamment les compétences, catégories et zones géographiques.

### Permettre les échanges

Faire fonctionner la messagerie et les notifications.

### Gérer les prestations

Permettre la création de propositions, devis, rendez-vous et paiements par étape.

### Gérer les paiements

Permettre et suivre les transactions lorsque ces fonctionnalités sont activées.

### Gérer les abonnements

Souscrire, renouveler, facturer ou résilier les offres payantes.

### Renforcer la confiance

Vérifier certaines identités, informations professionnelles, assurances ou autres justificatifs.

### Sécuriser LYANN

Détecter les comportements suspects, abus, fraudes, faux comptes et tentatives d’accès non autorisées.

### Gérer les avis

Publier, modérer et contrôler les évaluations.

### Assurer le support

Répondre aux demandes et traiter les réclamations.

### Améliorer LYANN

Analyser le fonctionnement de la plateforme, corriger les erreurs et améliorer l’expérience utilisateur.

### Respecter nos obligations

Respecter les obligations légales, réglementaires, fiscales, comptables ou judiciaires applicables.

## 16. Bases légales

Selon le traitement concerné, nous utilisons l’une des bases juridiques prévues par la réglementation applicable.

### Exécution du contrat

Lorsque le traitement est nécessaire pour créer votre compte, fournir LYANN, gérer une prestation ou exécuter un service demandé.

### Obligation légale

Lorsque nous devons conserver ou communiquer certaines informations en application d’une obligation légale.

### Intérêt légitime

Notamment pour :

- sécuriser LYANN ;

- prévenir la fraude ;

- améliorer raisonnablement le service ;

- protéger les utilisateurs ;

- défendre les droits de YOYOOTT.

Nous prenons alors en considération les droits et libertés des personnes concernées.

### Consentement

Lorsque votre consentement est nécessaire, notamment pour certaines utilisations de traceurs, communications ou fonctionnalités.

Vous pouvez retirer votre consentement lorsqu’un traitement repose sur celui-ci, sans remettre en cause la licéité du traitement réalisé avant son retrait.

## 17. Avec qui partageons-nous les données ?

Nous ne vendons pas vos données personnelles.

Certaines données peuvent néanmoins être communiquées lorsque cela est nécessaire au fonctionnement de LYANN.

Les destinataires peuvent notamment comprendre :

- personnel autorisé de YOYOOTT ;

- autres utilisateurs lorsque cela est nécessaire à la mise en relation ;

- hébergeurs ;

- services de base de données ;

- services d’authentification ;

- prestataires de paiement ;

- services de vérification d’identité ;

- prestataires d’envoi d’e-mails ou de notifications ;

- services de sécurité ;

- prestataire de modération automatique des textes et images destinés à être publiés, actuellement OpenAI pour l’endpoint de modération ;

- services d’analyse technique ;

- prestataires de support ;

- autorités administratives ou judiciaires lorsqu’une obligation légale l’impose.

Nos prestataires ne doivent traiter les données que dans le cadre applicable à leurs missions et à leurs propres obligations.

La modération avant publication porte sur les textes et images que vous choisissez de rendre publics : publications, commentaires, annonces, description de profil, photo de profil et réalisations publiques. Les conversations privées, les mots de passe, les jetons de connexion et les données de paiement ne sont pas envoyés à ce prestataire. Les vidéos ne lui sont pas transmises ; elles restent privées jusqu’à une vérification distincte. Pour cet endpoint, le prestataire indique ne pas conserver le contenu pour l’entraînement, la surveillance des abus ou l’état de l’application.

## 18. Hébergement et infrastructure

LYANN utilise notamment des services d’infrastructure fournis par **Vercel** pour certaines parties de son fonctionnement.

D’autres prestataires techniques peuvent intervenir, notamment pour la base de données, l’authentification, le stockage, les paiements, les notifications ou les vérifications.

La liste des principaux prestataires sera actualisée en fonction de l’architecture définitive de production.

## 19. Transferts hors de l’Espace économique européen

Certains prestataires utilisés par LYANN peuvent être établis ou traiter certaines données en dehors de l’Espace économique européen.

Lorsque la réglementation l’exige, YOYOOTT veille à ce que ces transferts reposent sur un mécanisme juridique approprié et sur les garanties requises.

## 20. Combien de temps conservons-nous les données ?

Nous ne souhaitons pas conserver vos données plus longtemps que nécessaire.

La durée dépend de la nature des informations, de la finalité du traitement et des obligations légales applicables.

À titre de principe :

- **Données du compte :** pendant la durée d’utilisation du compte, puis pendant la durée nécessaire à la gestion des obligations résiduelles.

- **Données de prestations et transactions :** pendant la durée nécessaire à la gestion de la prestation, puis lorsque cela est nécessaire pendant les durées légales applicables.

- **Documents comptables :** pendant la durée imposée par la réglementation applicable.

- **Messagerie et litiges :** pendant une durée adaptée au fonctionnement du service, à la sécurité et à la gestion des éventuels litiges.

- **Données de vérification :** pendant la durée nécessaire à la vérification et aux obligations applicables.

- **Données techniques et de sécurité :** pendant une durée proportionnée aux besoins de sécurité et de prévention des fraudes.

Les durées précises pourront être actualisées à mesure que l’architecture et les prestataires définitifs de LYANN seront déployés.

## 21. Vos droits

Dans les conditions prévues par la réglementation, vous pouvez disposer notamment :

- d’un **droit d’accès** à vos données ;

- d’un **droit de rectification** ;

- d’un **droit à l’effacement** ;

- d’un **droit à la limitation du traitement** ;

- d’un **droit d’opposition** à certains traitements ;

- d’un **droit à la portabilité** dans les cas prévus par la réglementation ;

- du **droit de retirer votre consentement** lorsqu’un traitement repose sur celui-ci.

Vous pouvez exercer vos droits en écrivant à : **contact@lyann.app** (mailto:contact@lyann.app)

Indiquez suffisamment d’informations pour nous permettre d’identifier votre demande.

Une preuve d’identité pourra être demandée uniquement lorsqu’elle est raisonnablement nécessaire pour vérifier que la demande émane bien de la personne concernée.

## 22. Réclamation auprès de la CNIL

Si vous estimez que vos droits relatifs à vos données personnelles ne sont pas respectés, vous pouvez également introduire une réclamation auprès de la :

**Commission nationale de l’informatique et des libertés (CNIL)**

## 23. Suppression du compte

Vous pouvez supprimer votre compte depuis l’app : compte, puis Réglages, puis « Supprimer mon compte ». Vous pouvez aussi écrire à : **contact@lyann.app** (mailto:contact@lyann.app)

La fermeture du compte entraîne la suppression ou l’anonymisation des données qui ne sont plus nécessaires.

Certaines informations peuvent néanmoins être conservées lorsqu’une obligation légale, la prévention de la fraude, un litige ou la défense de droits le justifie.

## 24. Sécurité

Nous mettons en œuvre des mesures techniques et organisationnelles destinées à protéger les données personnelles contre notamment :

- l’accès non autorisé ;

- la perte ;

- l’altération ;

- la divulgation ;

- la destruction ;

- les usages frauduleux.

Les utilisateurs doivent également protéger leurs identifiants et nous signaler rapidement toute utilisation suspecte de leur compte.

## 25. Cookies et technologies similaires

LYANN peut utiliser des cookies, SDK ou technologies similaires.

Certains sont nécessaires au fonctionnement et à la sécurité de la plateforme.

D’autres peuvent servir notamment à la mesure d’audience ou à l’amélioration du service.

Lorsque votre consentement est requis, ces technologies ne sont utilisées qu’après recueil de votre choix.

Vous devez pouvoir :

- **Tout accepter**

- **Tout refuser**

- **Personnaliser vos choix**

Vous pourrez également modifier ultérieurement vos préférences depuis l’outil de gestion prévu à cet effet.

          Consulter la politique relative aux cookies

## 26. Communications commerciales

LYANN peut vous adresser les communications nécessaires au fonctionnement du service : messages, sécurité, prestations, paiements, modifications importantes ou notifications liées à votre compte.

Les communications commerciales et promotionnelles sont gérées séparément lorsque la réglementation impose un consentement préalable ou un droit d’opposition.

Vous pouvez utiliser les moyens proposés dans LYANN ou dans les communications concernées pour gérer vos préférences.

## 27. Mineurs

LYANN est principalement destiné à des personnes disposant de la capacité nécessaire pour conclure les prestations proposées sur la plateforme.

Certaines fonctionnalités, notamment celles impliquant des paiements ou des engagements contractuels, peuvent être réservées aux personnes majeures.

## 28. Évolution de cette politique

Cette Politique de confidentialité peut évoluer notamment en raison :

- de nouvelles fonctionnalités ;

- de nouveaux prestataires ;

- d’une évolution de l’architecture technique ;

- d’une évolution réglementaire.

En cas de modification substantielle, les utilisateurs pourront être informés par un moyen approprié.

La date de dernière mise à jour est indiquée en haut du document.

## 29. Nous contacter

Pour toute question concernant cette Politique de confidentialité ou l’utilisation de vos données personnelles : **contact@lyann.app** (mailto:contact@lyann.app)

**YOYOOTT**
34 avenue des Champs-Élysées
75008 Paris
France

LYANN — Sé Lyann a lòt© 2026 YOYOOTT — Tous droits réservés.

---

# III. Annexe — brouillon non publié

Le texte ci-dessous est le fichier `docs/legal/CGU_FRAIS_5_5_PROJET.md`, recopié intégralement. Il n’est pas affiché sur LYANN.

# Projet de mise à jour des CGU — frais 5 % + 5 % (NON PUBLIÉ)

Statut : **brouillon préparé, rien n'est publié.** `legal.html` est volontairement inchangé (il affiche toujours 3 % + 3 %, ce qui est
exact tant que la V2 n'est pas activée). Ce dossier est exclu du déploiement (`/docs` dans `.vercelignore`).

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
