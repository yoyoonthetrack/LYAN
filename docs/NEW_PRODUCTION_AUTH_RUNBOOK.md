# Nouvelle Production : manipulations Auth, champs exacts

Projet exclusivement autorisé : `bmbmdnytctdxktwjmmqn`. NO-GO public maintenu. Les intitulés des consoles peuvent varier légèrement ; les valeurs, elles, sont exactes.

**Règle d'arrêt.** Aucun repli vers une ouverture des inscriptions sans crochet fonctionnel. Si le crochet ne reconnaît pas Google, STOP : les inscriptions restent fermées, on diagnostique, rien d'autre ne change.

## A. Google Cloud : ajouter le callback au client existant

Valeur à ajouter, et rien d'autre :

```
https://bmbmdnytctdxktwjmmqn.supabase.co/auth/v1/callback
```

1. Ouvrir l'ancien projet Supabase en lecture seule : Authentication, Sign In / Providers, Google. Relever le champ **Client IDs** (se termine par `.apps.googleusercontent.com`). Ne rien modifier, ne pas cliquer sur Save.
2. Ouvrir https://console.cloud.google.com, choisir le projet Google Cloud propriétaire de ce client. Ouvrir **APIs & Services, Credentials** (ou **Google Auth Platform, Clients**) et cliquer sur le client dont l'identifiant est celui relevé. Type attendu : Web application.
3. Section **Authorized redirect URIs** : cliquer **Add URI**, coller la valeur ci-dessus. Ne supprimer ni modifier aucune URI existante (l'actuelle est `https://gzispjfoywklpqatjyop.supabase.co/auth/v1/callback`). Ne pas toucher aux **Authorized JavaScript origins**. Cliquer **Save**. La prise en compte peut demander quelques minutes.
4. **Secret : ne rien créer d'abord.** Le secret de ce client est-il enregistré chez toi (gestionnaire de mots de passe, Trousseau) ? Oui : le réutiliser tel quel à l'étape B, aucun secret créé ni remplacé. Non (Google n'affiche plus un secret existant) : sur la page du client, **Client secrets, Add secret** (jamais Disable ni Delete sur l'ancien), copier la valeur affichée une seule fois, puis, dans un terminal, sans la mettre dans le chat :

   ```
   security add-generic-password -U -s lyann-google-oauth-secret-v2 -a lyann -w
   ```

   Le Trousseau demande la valeur ; la coller à cet endroit.
5. Écran de consentement (**Google Auth Platform, Audience**) : si l'état est « Testing », l'adresse OWNER doit figurer parmi les utilisateurs de test, sinon Google refusera la connexion. Si l'état est « In production », rien à faire.

## B. Supabase, nouveau projet : dans cet ordre, une seule session

Tableau de bord du projet `bmbmdnytctdxktwjmmqn` (vérifier la référence dans l'URL du navigateur avant chaque Save).

1. **Authentication, Sign In / Providers**, bloc **User Signups** : désactiver **Allow new users to sign up**. Save. À faire en premier.
2. Même page, fournisseur **Email** : **Confirm email** activé, **Minimum password length** = `8`. Les autres fournisseurs (Apple, phone, etc.) restent désactivés.
3. Fournisseur **Google** : **Enable Sign in with Google** activé.
   - **Client IDs** : l'identifiant relevé à l'étape A.1, sans espace.
   - **Client Secret (for OAuth)** : le secret de l'étape A.4.
   - **Skip nonce checks** : désactivé. **Allow users without an email** : désactivé.
   - **Callback URL (for OAuth)** affichée en lecture seule : doit être exactement `https://bmbmdnytctdxktwjmmqn.supabase.co/auth/v1/callback`, identique à l'URI ajoutée chez Google. Save.
4. **Authentication, URL Configuration** :
   - **Site URL** : `http://127.0.0.1:53682`
   - **Redirect URLs** : une seule entrée, `http://127.0.0.1:53682/callback`. Supprimer toute autre entrée (le défaut `http://localhost:3000` n'a pas à rester). Save.
5. Dire « fait ». Je lance le contrôle réel : `verify-new-production-auth.js --phase locked`. Attendu : 4 PASS (Google actif, inscriptions fermées, confirmation exigée, SAML inactif). Ce contrôle ne lit pas la Site URL, les redirections ni le secret : ces trois-là restent à ta charge, un coup d'œil avant de dire « fait ».

## C. Support : préparé, non exécuté

Autorisation distincte requise avant toute exécution.

1. Clé `service_role` : tableau de bord, **Project Settings, API Keys**, bouton Reveal sur `service_role` (ou clé `secret`). La copier directement dans le Trousseau, sans la coller ailleurs :

   ```
   security add-generic-password -U -s lyann-supabase-service-role-newprod -a lyann -w
   ```

2. Simulation seule (lecture, aucune écriture) : `node scripts/create-support-account.js`. Création, après autorisation : `node scripts/create-support-account.js --execute`.
3. Puis, après autorisation : `scripts/new-production-psql.sh -c "SET lyann.allow_support_finalize = 'on'" -f scripts/sql/production-finalize-support-account.sql`, puis `scripts/new-production-psql.sh -At -F '|' -f scripts/sql/production-verify-support-account.sql` (attendu : 0 FAIL).

## D. Verrou Before User Created : préparé, non appliqué

Fermé par défaut ; limité à l'adresse OWNER, connexion Google seulement. Autorisation distincte requise. La fonction doit exister avant de pouvoir être choisie dans le tableau de bord.

1. Appliquer la fonction (moi, après autorisation) :

   ```
   scripts/new-production-psql.sh -c "SET lyann.allow_signup_gate = 'on'" -c "SET lyann.owner_email = '<adresse OWNER>'" -f scripts/sql/production-owner-signup-gate.sql
   ```

   L'adresse est fournie à l'exécution ; elle n'est écrite dans aucun fichier du dépôt.
2. Tableau de bord, **Authentication, Auth Hooks** : ajouter **Before User Created**, type **Postgres**, schéma `public`, fonction `hook_before_user_created_owner_only`. Save.
3. **Seulement alors**, rouvrir **Allow new users to sign up** (le crochet est l'unique barrière). Contrôle : `--phase prepare`.
4. `LYANN_NEW_PROD_PUBLISHABLE_KEY=… node scripts/auth-local-receiver.js --expect-email <adresse OWNER>`, ouvrir l'adresse affichée, se connecter avec Google.

### STOP

Si le récepteur n'affiche pas `PASS` partout, ou si Supabase répond « Les inscriptions ne sont pas ouvertes » à ta connexion Google :

1. Désactiver aussitôt **Allow new users to sign up**. Ne jamais le laisser ouvert sans crochet.
2. Ne rien attribuer, ne rien créer.
3. Me prévenir. Je lis en lecture seule les journaux Auth et Postgres : le crochet journalise chaque refus (`owner_signup_gate: refus provider=… adresse_identique=… adresse_configuree=…`, sans adresse). `provider` autre que `google` signifie que le crochet n'identifie pas Google correctement : STOP définitif jusqu'à correction validée par toi.
4. Contrôler qu'aucun compte parasite n'existe : `scripts/new-production-psql.sh -At -c "SELECT count(*) FROM auth.users"` (attendu : 1 avec le support, 0 sans).
