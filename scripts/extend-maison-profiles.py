#!/usr/bin/env python3
"""Extend house profiles to 25 per territory. Prints SQL. Does not connect anywhere."""
import json, os, pathlib, re, unicodedata

ROOT = pathlib.Path(__file__).resolve().parents[1]
AVATAR_DIR = ROOT / 'assets' / 'maison-avatars'
PUBLIC_PREFIX = 'https://lyann.app/assets/maison-avatars/'

def slugify(value):
    text = unicodedata.normalize('NFD', str(value or ''))
    text = ''.join(c for c in text if unicodedata.category(c) != 'Mn')
    text = text.lower()
    text = re.sub(r'[^a-z0-9]+', '.', text).strip('.')
    return text

def location(city, territory):
    labels = {
        'guadeloupe': ('971', 'Guadeloupe'),
        'martinique': ('972', 'Martinique'),
        'guyane': ('973', 'Guyane'),
        'reunion': ('974', 'La Réunion'),
    }
    code, name = labels[territory]
    return f'{city} ({code} - {name})'

# Existing Guadeloupe profiles moved to Martinique. Names stay, so the account stays the same.
MOVES = [
    ("Éric", "Montrose", "Fort-de-France", "Peinture et petits travaux sur Fort-de-France. Je passe en fin de journée, souvent avec un peu de retard si le chantier d'avant déborde."),
    ("Jimmy", "Lestan", "Le Lamentin", "J'ai un utilitaire au Lamentin. Déménagements, frigos, canapés. Prévenez-moi la veille, je ne suis pas toujours libre le matin."),
    ("Laëtitia", "Colmar", "Schœlcher", "Maman de deux enfants à Schœlcher. Je garde ponctuellement, j'aide aux devoirs et je peux faire une course en rentrant."),
    ("Maëva", "Delor", "Le Robert", "J'aide pour les téléphones, les démarches en ligne et les petites photos. Le Robert, et parfois Ducos si ça tombe bien."),
    ("Christian", "Lorquin", "Ducos", "Plomberie simple et bricolage à Ducos. Je ne fais pas les gros chantiers, plutôt le robinet, le siphon, la porte qui ferme mal."),
    ("Joël", "Sainval", "Sainte-Marie", "Maçon à la retraite, encore partant pour un muret, une clôture ou un coup de main. Sainte-Marie et alentours."),
    ("Frédéric", "Mornay", "La Trinité", "Peinture et nettoyage de terrasse à La Trinité. Je travaille proprement, mais je n'aime pas qu'on me presse."),
    ("Thierry", "Néron", "Le François", "Électricité légère au François : un luminaire, une prise, un disjoncteur qui saute. Pas les tableaux complets."),
    ("Audrey", "Palème", "Rivière-Pilote", "Soutien en français et en anglais, collège surtout. À Rivière-Pilote, en fin d'après-midi."),
    ("Cindy", "Félon", "Le Marin", "Coiffure et maquillage pour les sorties, à domicile autour du Marin. Les dimanches, c'est selon."),
    ("Johanna", "Lurelien", "Fort-de-France", "Photos simples et pages Instagram pour les petites activités. Je suis sur Fort-de-France, pas toujours très rapide à répondre."),
    ("Ronald", "Béranger", "Le Lamentin", "Livraisons et coups de main pour porter. Basé au Lamentin. Mieux le samedi."),
    ("Dimitri", "Létang", "Le Diamant", "Carrelage et peinture au Diamant. Je fais les pièces une par une, pas les maisons entières."),
    ("Murielle", "Télamon", "Case-Pilote", "Retouches, ourlets, repassage. J'habite Case-Pilote. On dépose le panier, je rends ça dans la semaine."),
    ("Élodie", "Carmine", "Gros-Morne", "Je promène les chiens et je rends service pour les courses. Gros-Morne. J'ai mon propre chien, donc pas les chats peureux."),
    ("Émilie", "Nolas", "Les Trois-Îlets", "Photos de famille et petits événements. Pas un studio, juste un appareil correct et de la patience."),
    ("Loïc", "Cidalise", "Saint-Pierre", "Dépannage d'ordinateurs et de box à Saint-Pierre. Je vous montre comment refaire si ça recoupe."),
    ("Fabrice", "Céran", "Le Carbet", "Menuiserie et réparations bois au Carbet. Volets, étagères, une porte qui racle."),
    ("Magalie", "Déravin", "Fort-de-France", "Je cuisine pour les familles et les petits anniversaires. Fort-de-France. Colombo, gratin, gâteaux simples."),
    ("Alain", "Cazéran", "Le Lamentin", "Jardin et entretien dehors, au Lamentin. La haie, la pelouse, le bassin quand il n'est pas trop vert."),
    ("Teddy", "Vilna", "Ducos", "Climatisation et petit électrique à Ducos. Entretien, pas la pose d'un système entier."),
    ("Sandrine", "Valmy", "Le Robert", "Papiers, CAF, impôts en ligne, et un plat si besoin. Au Robert. Je prends le temps d'expliquer."),
    ("Nadia", "Méloir", "Sainte-Luce", "Ménage avant une réception ou en fin de bail. Sainte-Luce. Je viens avec mes produits."),
    ("Cédric", "Valton", "Le François", "Montage de meubles et transport d'objets au François. Mieux à deux pour les gros canapés."),
    ("Jérôme", "Timal", "Rivière-Salée", "Petite mécanique et batterie à plat. Rivière-Salée. Je ne touche pas aux voitures trop récentes."),
]

# New profiles. photo is filled later from the avatar folder.
NEW = [
    # Guyane
    ("Jean-Luc", "Appolinaire", "guyane", "Cayenne", True, 15, "Plombier à Cayenne, plutôt les fuites et les chauffe-eau. Je réponds quand je sors du chantier.", ["Plomberie", "Recherche de fuite"], [("Fuite sous l'évier", "L'eau coule dès qu'on ouvre le robinet de la cuisine. Rien d'urgent la nuit, mais il faut voir ça cette semaine.", "Plomberie")]),
    ("Roseline", "Patient", "guyane", "Matoury", False, 12, "Je fais des ménages le matin à Matoury, entre deux gardes des petits-enfants.", ["Ménage", "Repassage"], [("Ménage avant une réception", "Maison à rafraîchir vendredi, salon et cuisine surtout. Rien de lourd.", "Ménage")]),
    ("Wendy", "Ho", "guyane", "Kourou", False, 20, "Étudiante à Kourou. J'aide en maths jusqu'à la 3e, et un peu en anglais.", ["Soutien scolaire", "Maths"], []),
    ("Serge", "Brémond", "guyane", "Saint-Laurent-du-Maroni", True, 25, "Mécanicien à Saint-Laurent. Vidange, batterie, un bruit bizarre. Pas les diagnostics électroniques.", ["Mécanique légère", "Batterie auto"], [("Quelqu'un pour tailler la cour", "La cour a pris le dessus après les pluies. Juste la partie devant la maison.", "Jardinage")]),
    ("Prisca", "Calixte", "guyane", "Remire-Montjoly", True, 18, "Coiffure à domicile sur Remire et Cayenne. Tresses, brushing, les enfants le mercredi.", ["Coiffure"], [("Montage d'une étagère", "Carton encore au sol depuis un mois. Les planches sont là, il manque les bras.", "Bricolage")]),
    ("Bruno", "Agapé", "guyane", "Macouria", False, 20, "Je débroussaille le week-end à Macouria. J'ai une débroussailleuse, pas un tracteur.", ["Débroussaillage", "Jardinage"], []),
    ("Aline", "Da Silva", "guyane", "Cayenne", False, 10, "Pâtissière à mes heures, à Cayenne. Gâteaux d'anniversaire simples, pas les pièces montées.", ["Pâtisserie", "Cuisine"], [("Shooting pour un gâteau", "Juste deux photos correctes du gâteau, pour la famille. Rien de pro.", "Photographie")]),
    ("David", "Pheng", "guyane", "Kourou", True, 15, "Je répare les ordis et le Wi-Fi à Kourou. Parfois le problème c'est juste le mot de passe.", ["Dépannage informatique", "Wi-Fi"], []),
    ("Nadine", "Rimane", "guyane", "Mana", False, 30, "À Mana, j'accompagne les voisins âgés : courses, papiers, un trajet jusqu'au bourg.", ["Aide aux seniors", "Courses"], [("Transport pour un rendez-vous", "Aller à Saint-Laurent un matin, attendre, revenir. Je conduis, mais la voiture est au garage.", "Transport")]),
    ("Christophe", "Benth", "guyane", "Cayenne", True, 20, "Électricien à Cayenne. Prises, éclairage, un tableau qui chauffe un peu trop.", ["Électricité"], []),
    ("Jessica", "Barbosa", "guyane", "Matoury", False, 12, "Je garde des enfants le soir à Matoury, de temps en temps. Pas les nourrissons.", ["Garde d'enfants"], [("Babysitting samedi soir", "Deux enfants, 6 et 9 ans, de 18h à 22h. Ils dînent tôt.", "Garde d'enfants")]),
    ("Stéphane", "Ling", "guyane", "Roura", False, 25, "Bricoleur à Roura. Meubles, tringles, une étagère de travers.", ["Montage de meubles", "Bricolage"], []),
    ("Valérie", "Madeleine", "guyane", "Iracoubo", False, 15, "Couture et retouches à Iracoubo. J'ai une machine, pas un atelier.", ["Couture", "Retouches"], [("Ourlet de deux pantalons", "Deux pantalons d'école trop longs. Rien d'autre.", "Couture")]),
    ("Mickaël", "Sino", "guyane", "Saint-Laurent-du-Maroni", False, 40, "Je fais des trajets Saint-Laurent / Kourou quand je descends. Place pour quelques cartons.", ["Transport", "Livraison"], []),
    ("Carine", "Horth", "guyane", "Cayenne", True, 10, "Aide pour les dossiers et les courriers, à Cayenne. Je ne fais pas le droit, juste la paperasse.", ["Aide administrative"], [("Création d'un petit flyer", "Une feuille pour une vente de gâteaux samedi. Simple, lisible.", "Graphisme")]),
    ("José", "Galmot", "guyane", "Kourou", True, 20, "Peintre à Kourou. Chambres, plafonds, un peu d'enduit si ce n'est pas trop abîmé.", ["Peinture"], []),
    ("Sandra", "Polycarpe", "guyane", "Macouria", False, 15, "Je prépare des plats pour les familles à Macouria. Bouillon, riz, un gâteau si on me le dit avant.", ["Cuisine"], [("Aide pour un anniversaire", "Quinze personnes samedi. Il me manque quelqu'un pour le service et la vaisselle.", "Événement")]),
    ("Thierry", "Darnal", "guyane", "Matoury", True, 25, "Entretien de clim à Matoury. Nettoyage, un split qui goutte. Pas les installations neuves.", ["Climatisation"], []),
    ("Muriel", "Jean-Baptiste", "guyane", "Cayenne", False, 15, "Photos de quartier et portraits simples à Cayenne. Lumière du jour, pas de studio.", ["Photographie"], []),
    ("Loïc", "Prévot", "guyane", "Saint-Élie", False, 30, "Débroussaillage autour de Saint-Élie. Je peux évacuer une partie, pas un terrain entier.", ["Débroussaillage"], [("Quelqu'un avec une remorque", "Branches déjà coupées à emmener. Une remorque suffit.", "Transport")]),
    ("Sonia", "Abel", "guyane", "Remire-Montjoly", False, 20, "Je m'occupe des pages Facebook des petites boutiques. Textes courts, une photo potable.", ["Réseaux sociaux"], []),
    ("Patrick", "Célestin", "guyane", "Mana", True, 20, "Menuisier à Mana. Volets, cadres, une table à recoller.", ["Menuiserie"], []),
    ("Clara", "Vang", "guyane", "Cayenne", False, 10, "Je donne des cours de français le soir à Cayenne, surtout aux adultes qui reprennent.", ["Soutien scolaire", "Français"], []),
    ("Éric", "Bouanga", "guyane", "Cayenne", False, 15, "Coups de main pour déménager un appartement, pas une maison. Cayenne, de préférence le samedi.", ["Déménagement", "Manutention"], [("Déménager un F2", "Troisième étage sans ascenseur. Canapé, lit, cartons. Samedi.", "Déménagement")]),
    ("Marie-Hélène", "Bristout", "guyane", "Roura", False, 20, "Courses et accompagnement à Roura. Je passe déjà au bourg presque tous les jours.", ["Courses", "Accompagnement"], []),
    # La Réunion
    ("Jean-Yves", "Hoarau", "reunion", "Saint-Denis", True, 15, "Électricien à Saint-Denis. Dépannage en journée, les soirs c'est plus dur.", ["Électricité", "Dépannage"], []),
    ("Marie-Claire", "Payet", "reunion", "Saint-Paul", False, 12, "Je cuisine pour les voisins à Saint-Paul. Rougail, carry, un gâteau de temps en temps.", ["Cuisine"], [("Gâteau d'anniversaire", "Pour dimanche, 12 parts, goût vanille ou chocolat. Pas de pièce montée.", "Pâtisserie")]),
    ("Dorian", "Grondin", "reunion", "Le Tampon", False, 20, "Je tonds et je taille les haies au Tampon, après les cours. Matériel correct, pas tout neuf.", ["Jardinage", "Taille de haies"], [("Tondre une pelouse", "Terrain moyen, un peu en pente. Les déchets peuvent rester sur place.", "Jardinage")]),
    ("Léa", "Fontaine", "reunion", "Saint-Pierre", False, 25, "Photos pour les petites marques et les familles, côté Saint-Pierre. Je cadre comme je peux, au naturel.", ["Photographie", "Réseaux sociaux"], []),
    ("Yannick", "Nativel", "reunion", "Saint-André", True, 20, "Bricolage et montage de meubles à Saint-André. Les notices IKEA, je les ai assez vues.", ["Montage de meubles", "Bricolage"], [("Monter un dressing", "Les cartons sont dans la chambre. Il y en a trois. Un après-midi devrait suffire.", "Bricolage")]),
    ("Stéphanie", "Turpin", "reunion", "Saint-Louis", False, 15, "Ménage à Saint-Louis, maisons et appartements. Je préfère le matin.", ["Ménage"], []),
    ("Thierry", "Dijoux", "reunion", "Le Port", True, 20, "Petite mécanique au Port. Freins, batterie, un voyant qui s'allume et qui n'est pas grave.", ["Mécanique légère"], [("Dépannage batterie", "La voiture n'a pas démarré ce matin. Elle est devant la maison.", "Mécanique")]),
    ("Nadia", "Boyer", "reunion", "Saint-Joseph", False, 10, "Retouches et ourlets à Saint-Joseph. Vous passez, je rends ça en quelques jours.", ["Couture", "Retouches"], []),
    ("Loïc", "Rivière", "reunion", "Saint-Benoît", False, 30, "Transport d'objets depuis Saint-Benoît. Un frigo, des cartons, pas un déménagement complet.", ["Transport"], [("Transporter un canapé", "Du salon jusqu'à une maison à Saint-André. Il passe par la porte, on a mesuré.", "Transport")]),
    ("Clara", "Mussard", "reunion", "Cilaos", False, 15, "À Cilaos, je fais des gâteaux et j'aide pour les repas de famille. Four un peu juste, donc pas les grosses commandes.", ["Pâtisserie"], []),
    ("José", "Hoareau", "reunion", "La Possession", True, 20, "Peintre à La Possession. Une chambre, un mur, les plinthes si elles sont déjà décollées.", ["Peinture"], [("Repeindre une chambre", "Une chambre d'enfant, murs clairs. Les meubles peuvent rester au milieu.", "Peinture")]),
    ("Sandrine", "Damour", "reunion", "L'Étang-Salé", False, 15, "Garde ponctuelle à L'Étang-Salé. Enfants déjà propres, pas les bébés.", ["Garde d'enfants"], []),
    ("Pascal", "Moutou", "reunion", "Petite-Île", False, 12, "Jardin et petit bricolage à Petite-Île. Je suis plus à l'aise dehors qu'avec l'électricité.", ["Jardinage", "Bricolage"], [("Tailler une haie", "Haie de trois mètres de long, un peu haute. Les déchets à mettre en tas.", "Jardinage")]),
    ("Aurore", "Govindin", "reunion", "Bras-Panon", False, 20, "Soutien scolaire à Bras-Panon, primaire et 6e. Patiente, pas magicienne.", ["Soutien scolaire"], []),
    ("Kévin", "Zitte", "reunion", "Les Avirons", False, 25, "Ordinateurs lents, imprimantes, mots de passe oubliés. Aux Avirons et parfois Saint-Leu.", ["Dépannage informatique"], [("Aide pour une box", "Le Wi-Fi ne passe pas dans les chambres. La box est dans le salon.", "Informatique")]),
    ("Mélanie", "Bègue", "reunion", "Entre-Deux", False, 10, "Bouquets simples et déco de table à l'Entre-Deux. Fleurs du jardin, rien d'importé.", ["Fleurs", "Décoration"], []),
    ("Fabrice", "Samy", "reunion", "Saint-Leu", True, 25, "Entretien de climatiseurs à Saint-Leu. Nettoyage et contrôle, pas le gros œuvre.", ["Climatisation"], []),
    ("Chantal", "Lallemand", "reunion", "Plaine-des-Palmistes", False, 15, "Aide pour les papiers à la Plaine. Je viens avec mon ordinateur, la connexion est parfois capricieuse.", ["Aide administrative"], [("Dossier de retraite", "Il manque des justificatifs, je ne sais plus lesquels. Besoin de quelqu'un de patient.", "Aide administrative")]),
    ("David", "Érimas", "reunion", "Saint-Philippe", True, 20, "Petits travaux de maçonnerie à Saint-Philippe. Un seuil, un muret, reboucher une fissure.", ["Maçonnerie", "Petits travaux"], []),
    ("Sonia", "Cadet", "reunion", "Sainte-Marie", True, 15, "Coiffure à domicile à Sainte-Marie. Coupe, brushing, les mamies le jeudi.", ["Coiffure"], [("Coiffure à domicile", "Pour une cérémonie samedi matin, deux personnes. Chez nous à Sainte-Marie.", "Coiffure")]),
    ("Bruno", "Farrouk", "reunion", "Saint-Denis", False, 20, "Sono légère et animation de petits anniversaires à Saint-Denis. Pas les mariages de 200 personnes.", ["Musique", "Animation"], []),
    ("Jessica", "Aaboul", "reunion", "Saint-Pierre", False, 15, "Je gère des comptes Instagram pour des snacks et des coachs. Saint-Pierre. Textes courts, pas de pub agressive.", ["Community management"], [("Texte pour une page", "Présenter une activité de couture en quelques lignes et une image.", "Communication")]),
    ("Michel", "Técher", "reunion", "Saint-Paul", True, 20, "Plombier à Saint-Paul. Robinets, chasses d'eau, un joint qui lâche.", ["Plomberie"], [("Robinet qui goutte", "Lavabo de la salle de bain. Ça goutte depuis deux semaines.", "Plomberie")]),
    ("Valérie", "Sitalapresad", "reunion", "Saint-André", False, 12, "Couture et petits gâteaux à Saint-André. L'un ou l'autre, rarement les deux le même jour.", ["Couture", "Pâtisserie"], []),
    ("Ingrid", "Dijoux", "reunion", "Saint-Louis", False, 15, "Je rends service pour les courses et le ménage léger à Saint-Louis. En semaine, après 16h.", ["Courses", "Ménage"], []),
]

GP_NEEDS = [
    ("Yolande", "Céligny", "Ourlet d'une robe", "Une robe de cérémonie un peu longue. Rien d'autre à retoucher.", "Couture"),
    ("Chantal", "Dorville", "Aide pour un dossier CAF", "Le site bloque, je ne comprends pas le message. Une heure devrait suffire.", "Aide administrative"),
    ("Kévin", "Marival", "Installer une tringle", "Tringle de rideau, le mur est en béton. Les chevilles sont à prévoir.", "Bricolage"),
    ("Mélissa", "Terval", "Photos pour une page", "Cinq photos simples d'un atelier, en lumière du jour.", "Photographie"),
    ("Jean-Marc", "Bélizaire", "Évacuer des gravats", "Un petit tas après un muret. Une remorque ou quelques voyages.", "Transport"),
    ("Ruddy", "Cazimir", "Réparer un robinet extérieur", "Le robinet du jardin ne ferme plus. L'eau est coupée en attendant.", "Plomberie"),
    ("Carole", "Vélorin", "Ménage de fin de bail", "Appartement vide, deux pièces. Vendredi si possible.", "Ménage"),
    ("Sonia", "Valtier", "Garde d'une après-midi", "Une mamie, de 14h à 18h. Elle marche, il faut juste être là.", "Aide aux seniors"),
    ("Nathalie", "Rosan", "Coiffure pour un mariage", "Un brushing le samedi matin, à la maison. Pas de chignon compliqué.", "Coiffure"),
    ("Ludovic", "Brival", "Coup de main pour charger", "Un utilitaire à remplir samedi. Meubles déjà démontés.", "Déménagement"),
    ("Patrick", "Sorel", "Tondre avant la pluie", "Petite cour. La tondeuse est sur place, elle démarre.", "Jardinage"),
    ("Willy", "Cadet", "Taille d'une haie basse", "Haie le long du portail, pas très haute. Les branches peuvent rester en tas.", "Jardinage"),
]

PHOTO_FILLS = ["Joël Sainval", "Cindy Félon", "Magalie Déravin", "Sylvie Carmasol", "Alain Cazéran", "Cédric Valton"]

def quote(value):
    return '$m$' + str(value).replace('$m$', '') + '$m$'

def avatar_files():
    files = sorted(p.name for p in AVATAR_DIR.glob('*.jpg'))
    if len(files) < 56:
        raise SystemExit(f'Pas assez de photos ({len(files)})')
    buckets = {}
    for name in files:
        kind = name.split('-')[0]
        buckets.setdefault(kind, []).append(name)
    order = ['candid', 'animal', 'landscape', 'object', 'simple', 'banal']
    mixed = []
    while any(buckets.get(k) for k in order):
        for kind in order:
            pile = buckets.get(kind) or []
            if pile:
                mixed.append(pile.pop(0))
    # soft snapshots fill the rest without clustering one territory
    soft = [n for n in files if 'soft' in n]
    for name in soft:
        if name not in mixed:
            mixed.append(name)
    for name in files:
        if name not in mixed:
            mixed.append(name)
    return mixed[:56]

def sql_new(person, photo):
    first, last, territory, city, is_pro, radius, bio, skills, needs = person
    email = f'maison.{slugify(first)}.{slugify(last)}@lyann.app'
    prof = skills[0] if is_pro and skills else ''
    url = PUBLIC_PREFIX + photo
    lines = []
    lines.append(f"""
do $body$
declare
  uid uuid;
  convs uuid[];
  v_email text := {quote(email)};
begin
  perform set_config('request.jwt.claim.role', 'service_role', true);
  select u.id into uid from auth.users u where lower(u.email) = lower(v_email);
  if uid is null then
    uid := gen_random_uuid();
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change,
      is_sso_user, is_anonymous
    ) values (
      '00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', {quote(email)},
      extensions.crypt(encode(extensions.gen_random_bytes(18), 'hex'), extensions.gen_salt('bf')),
      now(),
      '{{"provider":"email","providers":["email"]}}'::jsonb,
      jsonb_build_object('first_name', {quote(first)}, 'last_name', {quote(last)}, 'account_origin', 'maison'),
      now(), now(), '', '', '', '', false, false
    );
    insert into auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (
      gen_random_uuid(), uid::text, uid,
      jsonb_build_object('sub', uid::text, 'email', {quote(email)}, 'email_verified', true, 'phone_verified', false),
      'email', now(), now(), now()
    );
  end if;
  update public.profiles set
    account_type = 'seed',
    first_name = {quote(first)},
    last_name = {quote(last)},
    email = {quote(email)},
    territory = {quote(territory)},
    city = {quote(city)},
    bio = {quote(bio)},
    avatar_url = {quote(url)},
    is_pro = {str(is_pro).lower()},
    professional_status = nullif({quote(prof)}, ''),
    intervention_radius_km = {int(radius)},
    updated_at = now()
  where id = uid;
""")
    for title in skills:
        slug = slugify(title)[:40] + '-' + slugify(first)[:6] + slugify(last)[:6]
        lines.append(f"""
  insert into public.services (owner_id, title, slug, description, category, is_active, active, territory)
  select uid, {quote(title)}, {quote(slug)}, {quote(title)}, {quote(title)}, true, true, {quote(territory)}
  where not exists (select 1 from public.services s where s.owner_id = uid and lower(s.title) = lower({quote(title)}));
""")
    for title, description, category in needs:
        lines.append(f"""
  insert into public.requests (requester_id, title, description, category, city, territory, location, visibility, status, price_mode, budget, budget_max, safety_status, classification_status)
  select uid, {quote(title)}, {quote(description)}, {quote(category)}, {quote(city)}, {quote(territory)}, {quote(location(city, territory))},
         'PUBLIC', 'OPEN', 'QUOTE', null, null, 'SAFE', 'UNCLASSIFIED'
  where not exists (select 1 from public.requests r where r.requester_id = uid and r.title = {quote(title)});
""")
    lines.append("""
  select coalesce(array_agg(cp.conversation_id), '{}') into convs
  from public.conversation_participants cp
  where cp.user_id = uid;
  delete from public.messages m
  where m.conversation_id = any(convs)
    and m.created_at > now() - interval '30 minutes';
  delete from public.conversation_participants cp
  where cp.conversation_id = any(convs)
    and not exists (select 1 from public.messages m where m.conversation_id = cp.conversation_id);
  delete from public.conversations c
  where c.id = any(convs)
    and not exists (select 1 from public.messages m where m.conversation_id = c.id);
end
$body$;
""")
    return ''.join(lines)

def sql_move(row):
    first, last, city, bio = row
    return f"""
update public.profiles set
  territory = 'martinique',
  city = {quote(city)},
  bio = {quote(bio)},
  updated_at = now()
where account_type = 'seed' and first_name = {quote(first)} and last_name = {quote(last)};
update public.services s set territory = 'martinique'
from public.profiles p
where s.owner_id = p.id and p.account_type = 'seed'
  and p.first_name = {quote(first)} and p.last_name = {quote(last)};
"""

def sql_need(first, last, title, description, category, territory, city):
    return f"""
insert into public.requests (requester_id, title, description, category, city, territory, location, visibility, status, price_mode, budget, budget_max, safety_status, classification_status)
select p.id, {quote(title)}, {quote(description)}, {quote(category)}, p.city, p.territory, {quote(location(city, territory))},
       'PUBLIC', 'OPEN', 'QUOTE', null, null, 'SAFE', 'UNCLASSIFIED'
from public.profiles p
where p.account_type = 'seed' and p.first_name = {quote(first)} and p.last_name = {quote(last)}
  and not exists (select 1 from public.requests r where r.requester_id = p.id and r.title = {quote(title)});
"""

def sql_photo(first, last, photo):
    url = PUBLIC_PREFIX + photo
    return f"""
update public.profiles set avatar_url = {quote(url)}, updated_at = now()
where account_type = 'seed' and first_name = {quote(first)} and last_name = {quote(last)}
  and (avatar_url is null or avatar_url = '');
"""

def main():
    assert len(MOVES) == 25
    assert len(NEW) == 50
    by = {}
    for person in NEW:
        by[person[2]] = by.get(person[2], 0) + 1
    assert by == {'guyane': 25, 'reunion': 25}, by
    photos = avatar_files()
    # 50 new profiles, then the 6 profiles that had no picture.
    assigned = {f'{p[0]} {p[1]}': photos[i] for i, p in enumerate(NEW)}
    for i, name in enumerate(PHOTO_FILLS):
        assigned[name] = photos[50 + i]
    chunks = []
    block = ['select set_config(\'request.jwt.claim.role\', \'service_role\', true);']
    for row in MOVES:
        block.append(sql_move(row))
    chunks.append('\n'.join(block))
    # needs for people who stay in Guadeloupe, cities already on the profile; location uses the known city from the original catalog only as a fallback label
    gp_cities = {
        'Yolande Céligny': 'Le Gosier', 'Chantal Dorville': 'Petit-Bourg', 'Kévin Marival': 'Sainte-Anne',
        'Mélissa Terval': 'Les Abymes', 'Jean-Marc Bélizaire': 'Le Moule', 'Ruddy Cazimir': 'Capesterre-Belle-Eau',
        'Carole Vélorin': 'Les Abymes', 'Sonia Valtier': 'Sainte-Rose', 'Nathalie Rosan': 'Saint-François',
        'Ludovic Brival': 'Sainte-Anne', 'Patrick Sorel': 'Sainte-Rose', 'Willy Cadet': 'Capesterre-Belle-Eau',
    }
    needs_sql = ["select set_config('request.jwt.claim.role', 'service_role', true);"]
    for first, last, title, description, category in GP_NEEDS:
        city = gp_cities[f'{first} {last}']
        needs_sql.append(sql_need(first, last, title, description, category, 'guadeloupe', city))
    for row in MOVES:
        # one need for half of the moved profiles is already not included; add none here
        pass
    # a few Martinique needs, tied to the new city
    mq_needs = [
        ("Jimmy", "Lestan", "Le Lamentin", "Monter un lit", "Lit en kit, notice en danois. La chambre est vide.", "Bricolage"),
        ("Cindy", "Félon", "Le Marin", "Ménage avant une fête", "Salon et terrasse, samedi matin. Je m'occupe de la coiffure, pas du sol.", "Ménage"),
        ("Alain", "Cazéran", "Le Lamentin", "Réparer une tondeuse", "Elle démarre puis cale. Je peux la déposer.", "Mécanique"),
        ("Nadia", "Méloir", "Sainte-Luce", "Aide pour déplacer un frigo", "Du rez-de-chaussée à l'étage. À deux.", "Manutention"),
        ("Jérôme", "Timal", "Rivière-Salée", "Quelqu'un pour une haie", "La haie du voisin côté rue a débordé chez moi. Une heure de taille.", "Jardinage"),
        ("Éric", "Montrose", "Fort-de-France", "Repeindre un couloir", "Couloir étroit, deux murs. La peinture est déjà achetée.", "Peinture"),
        ("Laëtitia", "Colmar", "Schœlcher", "Garde mercredi après-midi", "Un enfant de 8 ans, de 13h à 17h. Devoirs puis un peu de jeu.", "Garde d'enfants"),
        ("Maëva", "Delor", "Le Robert", "Aide pour une box", "Le wifi coupe dans la chambre du fond.", "Informatique"),
        ("Christian", "Lorquin", "Ducos", "Siphon de lavabo", "L'eau ne s'écoule plus. J'ai déjà essayé la ventouse.", "Plomberie"),
        ("Joël", "Sainval", "Sainte-Marie", "Petit muret à reprendre", "Un muret de clôture s'est descellé sur un mètre.", "Maçonnerie"),
        ("Frédéric", "Mornay", "La Trinité", "Nettoyer une terrasse", "Terrasse carrelée après des pluies. Pas de karcher sur place.", "Nettoyage"),
        ("Thierry", "Néron", "Le François", "Poser deux appliques", "Les fils sont déjà sortis. Deux appliques de couloir.", "Électricité"),
    ]
    for first, last, city, title, description, category in mq_needs:
        needs_sql.append(sql_need(first, last, title, description, category, 'martinique', city))
    for name in PHOTO_FILLS:
        first, last = name.split(' ', 1)
        needs_sql.append(sql_photo(first, last, assigned[name]))
    chunks.append('\n'.join(needs_sql))
    batch = []
    for i, person in enumerate(NEW):
        batch.append(sql_new(person, assigned[f'{person[0]} {person[1]}']))
        if len(batch) == 5:
            chunks.append('\n'.join(batch))
            batch = []
    if batch:
        chunks.append('\n'.join(batch))
    out = pathlib.Path('/tmp/maison-extend')
    out.mkdir(exist_ok=True)
    for i, sql in enumerate(chunks):
        (out / f'batch-{i:02d}.sql').write_text(sql)
    summary = {
        'moves': len(MOVES),
        'new': len(NEW),
        'guyane': 25,
        'reunion': 25,
        'guadeloupe_kept': 25,
        'services_new': sum(len(p[7]) for p in NEW),
        'needs_new_profiles': sum(len(p[8]) for p in NEW),
        'needs_existing': len(GP_NEEDS) + len(mq_needs),
        'photos': len(assigned),
        'batches': len(chunks),
    }
    print(json.dumps(summary, ensure_ascii=False))

if __name__ == '__main__':
    main()
