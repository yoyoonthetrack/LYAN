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

1. Appliquer la fonction (après autorisation), depuis le terminal du propriétaire :

   ```
   cd /Users/mac/Developer/lyann-prod-rebuild
   zsh scripts/install-owner-signup-gate.sh
   ```

   L'adresse est demandée au clavier, sans écho et deux fois, puis transmise à psql par l'entrée standard : elle n'est ni dans un argument, ni dans l'historique du shell, ni dans un fichier du dépôt. Elle n'est écrite que dans `lyann_runtime_config.owner_signup_email`. Le script enchaîne avec `production-verify-owner-signup-gate.sql` (30 contrôles, 0 FAIL attendu, l'adresse n'est jamais affichée), rejouable seul : `scripts/new-production-psql.sh -X -At -F '|' -f scripts/sql/production-verify-owner-signup-gate.sql`.

   Le drapeau `lyann.allow_signup_gate` n'existe que pour l'installation : le crochet ne le lit jamais. Le rôle `postgres` ne peut pas endosser `supabase_auth_admin` sur l'hébergement : le comportement est donc contrôlé en tant que propriétaire de la fonction (SECURITY DEFINER, équivalent), et les droits d'Auth par `has_function_privilege`. La preuve réelle de l'exécution par Auth vient de la fenêtre de connexion Google (journal `owner_signup_gate`).
2. Tableau de bord, **Authentication, Auth Hooks** : ajouter **Before User Created**, type **Postgres**, schéma `public`, fonction `hook_before_user_created_owner_only`. Save.
3. **Seulement alors**, rouvrir **Allow new users to sign up** (le crochet est l'unique barrière). Contrôle : `--phase prepare`.
4. `LYANN_NEW_PROD_PUBLISHABLE_KEY=… node scripts/auth-local-receiver.js --expect-email <adresse OWNER>`, ouvrir l'adresse affichée, se connecter avec Google.

### STOP

Si le récepteur n'affiche pas `PASS` partout, ou si Supabase répond « Les inscriptions ne sont pas ouvertes » à ta connexion Google :

1. Désactiver aussitôt **Allow new users to sign up**. Ne jamais le laisser ouvert sans crochet.
2. Ne rien attribuer, ne rien créer.
3. Me prévenir. Je lis en lecture seule les journaux Auth et Postgres : le crochet journalise chaque refus (`owner_signup_gate: refus provider=… adresse_identique=… adresse_configuree=…`, sans adresse). `provider` autre que `google` signifie que le crochet n'identifie pas Google correctement : STOP définitif jusqu'à correction validée par toi.
4. Contrôler qu'aucun compte parasite n'existe : `scripts/new-production-psql.sh -At -c "SELECT count(*) FROM auth.users"` (attendu : 1 avec le support, 0 sans).

## E. Fenêtre de connexion Google du propriétaire : conditions, déroulé, fermeture

Autorisation distincte requise pour l'ouverture. Durée visée : moins de 10 minutes. Seules voies d'inscription actives : e-mail et Google (anonyme, téléphone, Apple et SAML sont désactivés). Pendant la fenêtre, une inscription par e-mail atteint le crochet, qui la refuse (provider `email`).

### Conditions, avant d'ouvrir

Contrôlées par moi, en lecture seule : `--phase locked` à 4 PASS ; `production-verify-owner-signup-gate.sql` à 0 FAIL ; `auth.users` = 1 (le support) ; 0 identité Google ; 0 membre administrateur ; port 53682 libre.

Contrôlées par toi, à l'œil (aucun outil ne les lit) : crochet Before User Created **ENABLED** (Postgres, `public`, `hook_before_user_created_owner_only`) ; **Site URL** = `http://127.0.0.1:53682` ; liste de redirections = exactement `http://127.0.0.1:53682/callback`, rien d'autre ; client Google dédié `Lyann Web - Production V2` actif. Un seul navigateur, une seule session Google : celle du propriétaire.

### Déroulé

1. Tu me dis « ouvre » ; je note l'heure de début (UTC). Tableau de bord, **Authentication, Sign In / Providers**, active **Allow new users to sign up**. Je lance `--phase prepare` (4 PASS) : si ce n'est pas le cas, fermeture immédiate.
2. Dans un terminal, sans rien passer en argument :

   ```
   cd /Users/mac/Developer/lyann-prod-rebuild
   LYANN_NEW_PROD_PUBLISHABLE_KEY=<clé publiable> node scripts/auth-local-receiver.js --timeout-minutes 10
   ```

   L'adresse est demandée deux fois, sans écho. Le récepteur affiche l'heure limite ; sans option, l'attente est de 5 minutes (maximum 15). Ouvre l'adresse affichée, choisis le compte Google du propriétaire, accepte.
3. Attendu : une page « Connexion vérifiée », puis des lignes PASS partout et `COMPTE|<adresse masquée>|<identifiant>`. Aucun jeton n'est affiché. Le récepteur se ferme seul après un rappel, ou à l'heure limite affichée.
4. **Fermeture immédiate, sans attendre mon message** : désactive **Allow new users to sign up**, dès que le récepteur a fini (succès, échec ou délai).

### Fermeture immédiate et leviers de secours

- Normal : réactiver `disable_signup` dans le tableau de bord, puis `--phase locked` (4 PASS).
- Si le tableau de bord ne répond pas : `scripts/new-production-psql.sh -c "DELETE FROM public.lyann_runtime_config WHERE key = 'owner_signup_email'"` ferme le verrou à l'instant (le crochet refuse alors tout, y compris le propriétaire). Ne pas désactiver le crochet tant que les inscriptions sont ouvertes.
- Retrait complet : `production-owner-signup-gate-rollback.sql`, seulement une fois les inscriptions refermées.

### Après la fenêtre

Je compare sans rien modifier : `auth.users` (attendu 2 : support et propriétaire), une identité Google, 0 membre administrateur, `--phase locked`, et les journaux Postgres depuis l'heure de début (`owner_signup_gate: refus …`, sans adresse). Un refus `provider=google` avec `adresse_identique=f` pendant ta propre connexion signifie que le crochet n'identifie pas ton compte : STOP. Les contrôles du verrou écrivent eux aussi des refus dans ces journaux : ne pas les relancer pendant la fenêtre.

Ensuite seulement, et sous autorisation distincte : contrôle indépendant du candidat (`production-verify-owner-candidate.sql`), puis attribution OWNER. Rien n'est attribué à cette étape.
