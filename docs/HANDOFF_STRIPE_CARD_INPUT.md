# Reprise — saisie carte Stripe Test sur iPhone

État au commit `f1a2a0a` (build iOS 25, stamp `ios-b25-f1a2a0a`, artefact conservé dans `~/Developer/lyann-artifacts/ios-b25-f1a2a0a/App.app`).

## Symptôme rapporté
Le formulaire de paiement s’affiche dans la conversation, mais le numéro de carte ne peut pas être saisi sur iPhone.

## Ce qui est établi
- Simulateur iOS, vraie WKWebView Capacitor (`capacitor://localhost`), vraie surface `#chatCheckoutOverlay` de `discover.html` et vrais CSS/JS : la carte Stripe se monte, `elementFromPoint` au centre du champ renvoie l’`IFRAME` (rien ne le recouvre), le tap donne le focus et `4242 4242 4242 4242` est accepté (détection Visa, passage à MM/AA).
- Aucun `inert`, aucun `user-select:none` ancêtre de l’iframe, aucun `blur` global déclenché par un focus d’iframe (`script.js` ne traite que INPUT/TEXTAREA/SELECT).
- `surface-manager.js` ne bloque que `touchmove`, pas `touchstart`/`click`.
- Non reproduit : clavier logiciel réel recouvrant le champ (le simulateur sans Simulator.app garde un clavier matériel), parcours complet avec un vrai PaymentIntent (la session bêta du simulateur s’arrête à la confirmation de majorité, qui ne doit pas être cochée automatiquement).

## Ce qui a été ajouté au build 25
- `lyann-stripe.js` : au focus de la carte, recentrage du champ au-dessus du clavier (`scrollIntoView` à 320 ms), car le recentrage global ne s’applique jamais à l’iframe Stripe.
- Traces console sans donnée sensible : `[LYANN] card-event ready {top,height,viewport,hit}`, `focus`, `blur`, `typed`.

## Prochaine étape exacte
1. iPhone de Tory déverrouillé, lancer : `xcrun devicectl device process launch --device 00008140-001429220C86801C --terminate-existing --console app.lyann.mobile | tee /tmp/lyann-b25-console.log`
2. Compte bêta autorisé : ouvrir la conversation, « Payer », toucher le champ carte, taper `4242 4242 4242 4242`. Ne pas confirmer le paiement si l’objectif est seulement la saisie.
3. Lire `rg "\[LYANN\] (card-event|offer-timing)" /tmp/lyann-b25-console.log` :
   - pas de `ready` : la carte ne se monte pas (voir erreurs `prepareCheckout`) ;
   - `ready` avec `hit` différent de `IFRAME` : un élément recouvre le champ, corriger ce calque ;
   - `ready` puis pas de `focus` au tap : le toucher n’atteint pas l’iframe (WKWebView), tester sans `-webkit-overflow-scrolling` sur le conteneur de `#chatCheckoutOverlay` ;
   - `focus` puis `blur` immédiat : un gestionnaire retire le focus ;
   - `focus` sans `typed` : clavier ou frappe bloqués dans l’iframe.

## Garde-fous
Stripe Live désactivé, aucun changement du moteur financier, commission v2_5_5 inchangée, paiements Test réservés aux comptes bêta.
