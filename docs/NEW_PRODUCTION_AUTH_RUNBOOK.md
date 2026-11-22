# Nouvelle Production : manipulations Auth, champs exacts

Projet exclusivement autorisé : `bmbmdnytctdxktwjmmqn`. NO-GO public maintenu. Les intitulés des consoles peuvent varier légèrement ; les valeurs, elles, sont exactes.

**Règle d'arrêt.** Aucun repli vers une ouverture des inscriptions sans crochet fonctionnel. Si le crochet ne reconnaît pas Google, STOP : les inscriptions restent fermées, on diagnostique, rien d'autre ne change.

## A. Google Cloud : un client OAuth dédié à la nouvelle Production

Décision : un client neuf, propre à la nouvelle Production. Le client de l'ancienne Production, ses URI et ses deux secrets ne sont ni ouverts en écriture, ni modifiés, ni désactivés, ni supprimés. Aucun secret n'est ajouté à ce client.

Valeur de callback, la seule à déclarer :

```
https://bmbmdnytctdxktwjmmqn.supabase.co/auth/v1/callback
```

1. Ouvrir https://console.cloud.google.com et choisir **le même projet Google Cloud** que le client « Lyann Web » (l'écran de consentement est partagé : rien à revalider). Ne rien ouvrir en édition sur « Lyann Web ».
2. **APIs & Services, Credentials** (ou **Google Auth Platform, Clients**), puis **Create credentials, OAuth client ID** (ou **Create client**).
3. Champs exacts :
   - **Application type** : `Web application`
   - **Name** : `Lyann Web - Production V2`
   - **Authorized JavaScript origins** : laisser vide.
   - **Authorized redirect URIs** : **Add URI**, coller `https://bmbmdnytctdxktwjmmqn.supabase.co/auth/v1/callback`. Une seule entrée.
4. **Create.** La boîte de dialogue affiche le **Client ID** et le **Client secret**. Le secret n'est montré qu'à cet instant : ne pas fermer la fenêtre avant l'étape 5. Ne pas utiliser **Download JSON** (il écrit le secret dans un fichier).
5. Conserver le secret dans le Trousseau, sans le coller dans le chat ni dans un fichier. Copier la valeur du champ **Client secret**, puis dans un terminal :

   ```
   security add-generic-password -U -s lyann-google-oauth-secret-v2 -a lyann -w
   ```

   Le Trousseau demande la valeur : la coller à cet endroit. Le **Client ID** n'est pas secret ; le noter pour l'étape B.3.
6. Pour le coller dans Supabase sans l'afficher : la valeur est encore dans le presse-papiers à ce stade (sinon : `security find-generic-password -s lyann-google-oauth-secret-v2 -a lyann -w | pbcopy`). Après l'enregistrement dans Supabase, vider le presse-papiers avec `pbcopy < /dev/null`.
7. Écran de consentement (**Google Auth Platform, Audience**), partagé avec l'ancien client : si l'état est « Testing », l'adresse OWNER doit figurer parmi les utilisateurs de test, sinon Google refuse la connexion. Si l'état est « In production », rien à faire. Ne modifier aucun autre réglage de l'écran de consentement.

## B. Supabase, nouveau projet : dans cet ordre, une seule session

Tableau de bord du projet `bmbmdnytctdxktwjmmqn` (vérifier la référence dans l'URL du navigateur avant chaque Save).

1. **Authentication, Sign In / Providers**, bloc **User Signups** : désactiver **Allow new users to sign up**. Save. À faire en premier.
2. Même page, fournisseur **Email** : **Confirm email** activé, **Minimum password length** = `8`. Les autres fournisseurs (Apple, phone, etc.) restent désactivés.
3. Fournisseur **Google** : **Enable Sign in with Google** activé.
   - **Client IDs** : le Client ID du nouveau client `Lyann Web - Production V2` (étape A.4), sans espace. Jamais l'identifiant de « Lyann Web ».
   - **Client Secret (for OAuth)** : le secret du nouveau client (étape A.6), depuis le Trousseau `lyann-google-oauth-secret-v2`.
   - **Skip nonce checks** : désactivé. **Allow users without an email** : désactivé.
   - **Callback URL (for OAuth)** affichée en lecture seule : doit être exactement `https://bmbmdnytctdxktwjmmqn.supabase.co/auth/v1/callback`, identique à l'URI déclarée chez Google. Save.
4. **Authentication, URL Configuration** :
   - **Site URL** : `http://127.0.0.1:53682`
   - **Redirect URLs** : une seule entrée, `http://127.0.0.1:53682/callback`. Supprimer toute autre entrée (le défaut `http://localhost:3000` n'a pas à rester). Save.
5. Dire « fait ». Je lance le contrôle réel : `verify-new-production-auth.js --phase locked`. Attendu : 4 PASS (Google actif, inscriptions fermées, confirmation exigée, SAML inactif). Ce contrôle ne lit pas la Site URL, les redirections ni le secret : ces trois-là restent à ta charge, un coup d'œil avant de dire « fait ».

## C. Support : préparé, non exécuté

Autorisation distincte requise avant toute exécution.

1. Clé d'administration, **dédiée et jetable** (recommandé : la clé `service_role` historique ne peut pas être renouvelée sans changer le secret JWT du projet). Tableau de bord `bmbmdnytctdxktwjmmqn`, **Project Settings, API Keys, Secret keys, New secret key** : nom `support-bootstrap`. Copier la valeur (`sb_secret_…`) directement dans le Trousseau, sans la coller ailleurs :

   ```
   security add-generic-password -U -s lyann-supabase-service-role-newprod -a lyann -w
   ```

   Après la création du support, supprimer cette clé dans le tableau de bord (autorisation distincte). Si la page des clés secrètes n'est pas disponible, repli accepté : la clé `service_role` de la même page, enregistrée sous le même nom de Trousseau.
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
