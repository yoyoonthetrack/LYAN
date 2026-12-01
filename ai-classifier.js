/**
 * LYANN DOM - UNIVERSAL NEED CLASSIFIER & TAXONOMY ENGINE
 * Single table public.lyann_taxonomy integration + Fuzzy Synonym Matcher
 * Non-blocking, Free Text First paradigm.
 */

const STOPWORDS_SET = new Set(['le','la','les','l','un','une','des','du','de','d','au','aux','en','pour','avec','dans','sur','par','ce','cet','cette','ces','mon','ton','son','ma','ta','sa','mes','tes','ses','nos','vos','leurs','je','tu','il','elle','nous','vous','ils','elles','qui','que','quoi','dont','ou','et','ne','pas','car','sur','aux']);

// Feuilles de lyann_taxonomy sans node_code : nœud v2 repris de lyann_taxonomy_legacy_map (table réservée aux administrateurs).
const LEAF_NODE_CODES = {
    'Auto & Mobilité|Mécanique Automobile|Diagnostic & Démarrage': 'mecanique_auto_diagnostic_panne',
    'Événementiel|DJ & Son|Animation musicale': 'dj_sonorisation_dj_soiree',
    'Jardin & Extérieur|Entretien Jardin|Débroussaillage': 'debroussaillage_terrain',
    'Aide du Quotidien|Accompagnement|Courses & Présence': 'aide_quotidienne_accompagnement_quotidien',
    'Mer & Nautisme|Bateau|Entretien & Sortie': 'bateau_mecanique_marine',
    'Transport & Livraison|Courses|Livraison courses': 'courses_commissions_courses_alimentaires',
    'Transport & Livraison|Livraison & Manutention|Transport de meuble': 'transport_objets_meubles_electromenager'
};

class LyanAIClassifier {
    constructor() {
        this.cachedTaxonomy = null;
        this.baselineTaxonomy = [
            { id: null, universe: "Maison & Travaux", category: "Bricolage", subcategory: "Montage meuble", synonyms: ["armoire", "lit", "étagère", "étagere", "vis", "montage", "meuble", "monter", "démonter", "demonter", "armoires", "lits", "ikea"], tags: ["#BRICOLAGE", "#MEUBLE", "#MONTAGE"], safety_level: "NORMAL" },
            { id: null, universe: "Maison & Travaux", category: "Plomberie", subcategory: "Fuite & Dépannage", synonyms: ["robinet", "tuyau", "évier", "evier", "fuite d eau", "fuite", "chasse d eau", "plombier", "sanitaire", "wc", "cumulus", "chauffe-eau", "fuites"], tags: ["#PLOMBERIE", "#FUITE", "#DEPANNAGE"], safety_level: "NORMAL" },
            { id: null, universe: "Maison & Travaux", category: "Électricité", subcategory: "Panne & Dépannage", synonyms: ["prise", "interrupteur", "disjoncteur", "lumière", "lumiere", "électricien", "electricien", "ampoule", "tableau électrique", "prise électrique", "electrique"], tags: ["#ELECTRICITE", "#PANNE"], safety_level: "PRO_REQUIRED" },
            { id: null, universe: "Jardin & Extérieur", category: "Entretien Jardin", subcategory: "Débroussaillage", synonyms: ["jardin", "jardins", "herbe", "pelouse", "tonte", "tondre", "débroussailleuse", "debroussailleuse", "débroussailler", "debroussailler", "jardinier", "haie", "arbre", "elagage", "élagage", "tailler", "manguier", "taille haie"], tags: ["#JARDIN", "#DEBROUSSAILLAGE", "#TONTE"], safety_level: "NORMAL" },
            { id: null, universe: "Auto & Mobilité", category: "Mécanique Automobile", subcategory: "Diagnostic & Démarrage", synonyms: ["voiture", "auto", "bagnole", "batterie", "démarrage", "demarrage", "démarre", "demarre", "panne", "moteur", "mécano", "mecano", "mécanicien", "freins", "freinage", "vidange", "roue", "pneu", "voitures"], tags: ["#AUTO", "#MECANIQUE", "#DIAGNOSTIC", "#BATTERIE"], safety_level: "NORMAL" },
            { id: null, universe: "Auto & Mobilité", category: "Mécanique & Entretien Deux-Roues", subcategory: "Réparation & Entretien Deux-Roues", synonyms: ["scooter", "scooters", "moto", "motos", "deux-roues", "deux roues", "mobylette", "cyclomoteur", "réparation scooter", "reparation scooter", "mécanique moto", "mecanique moto", "entretien scooter", "entretien moto"], tags: ["#SCOOTER", "#MOTO", "#DEUX_ROUES", "#MECANIQUE"], safety_level: "NORMAL" },
            { id: null, universe: "Transport & Livraison", category: "Covoiturage", subcategory: "Trajet local", synonyms: ["covoit", "covoiturage", "emmener", "déposer", "deposer", "trajet", "transport personne", "conduire", "amener"], tags: ["#TRANSPORT", "#COVOITURAGE", "#TRAJET"], safety_level: "NORMAL" },
            { id: null, universe: "Transport & Livraison", category: "Livraison & Manutention", subcategory: "Transport de meuble", synonyms: ["utilitaire", "camionette", "camion", "récupérer", "recuperer", "canapé", "canape", "transport meuble", "transporter", "encombrant", "déménagement", "demenagement"], tags: ["#LIVRAISON", "#MANUTENTION", "#TRANSPORT"], safety_level: "NORMAL" },
            { id: null, universe: "Informatique & Numérique", category: "Dépannage Informatique", subcategory: "Réseau & Wi-Fi", synonyms: ["ordinateur", "pc", "mac", "wifi", "wi-fi", "internet", "connexion", "connecter", "informaticien", "imprimante", "bureau", "windows"], tags: ["#INFORMATIQUE", "#WIFI", "#DEPANNAGE"], safety_level: "NORMAL" },
            { id: null, universe: "Cours & Apprentissage", category: "Soutien Scolaire", subcategory: "Aide aux devoirs", synonyms: ["prof", "maths", "français", "francais", "école", "ecole", "devoirs", "tutorat", "scolaire", "anglais", "soutien scolaire"], tags: ["#COURS", "#SOUTIEN", "#ECOLE"], safety_level: "NORMAL" },
            { id: null, universe: "Musique", category: "Cours de Musique", subcategory: "Instruments & Solfège", synonyms: ["piano", "guitare", "batterie", "prof de batterie", "leçon batterie", "batteur", "sax", "saxophone", "musique", "instrument", "cours de piano", "cours de guitare"], tags: ["#MUSIQUE", "#BATTERIE", "#COURS"], safety_level: "NORMAL" },
            { id: null, universe: "Art & Création", category: "Poterie & Céramique", subcategory: "Initiation & Cours", synonyms: ["poterie", "céramique", "ceramique", "tour de potier", "argile", "modelage", "sculpture", "cours de poterie"], tags: ["#ART", "#POTERIE", "#CERAMIQUE"], safety_level: "NORMAL" },
            { id: null, universe: "Sport & Activités", category: "Sport & Coaching", subcategory: "Tennis", synonyms: ["tennis", "jouer au tennis", "partenaire tennis", "coach tennis", "raquette", "basket", "football", "sport"], tags: ["#SPORT", "#TENNIS"], safety_level: "NORMAL" },
            { id: null, universe: "Animaux", category: "Garde d animaux", subcategory: "Pension & Babysitting chien", synonyms: ["garder chien", "dog sitting", "promenade chien", "animaux", "chien", "chat", "garde", "pension", "garder mon chien"], tags: ["#ANIMAUX", "#GARDE_CHIEN"], safety_level: "NORMAL" },
            { id: null, universe: "Beauté & Bien-être", category: "Coiffure & Esthétique", subcategory: "Tresses & Ongles", synonyms: ["coiffure", "tresses", "tresse", "coiffer", "tresser", "cheveux", "coiffeuse", "esthétique", "ongles", "manucure", "faire mes ongles"], tags: ["#BEAUTE", "#TRESSES", "#COIFFURE"], safety_level: "NORMAL" },
            { id: null, universe: "Événementiel", category: "Photographie", subcategory: "Événement & Portrait", synonyms: ["photographe", "photo", "photos", "shooting", "anniversaire", "mariage", "vidéo", "video"], tags: ["#PHOTO", "#EVENEMENT"], safety_level: "NORMAL" },
            { id: null, universe: "Administratif", category: "Aide Administrative", subcategory: "Déclaration & Papiers", synonyms: ["impôts", "impots", "CAF", "dossier", "déclaration", "declaration", "papier", "papiers", "courrier", "CV", "curriculum"], tags: ["#ADMINISTRATIF", "#PAPIERS", "#CV"], safety_level: "NORMAL" },
            { id: null, universe: "Aide du Quotidien", category: "Accompagnement", subcategory: "Courses & Présence", synonyms: ["aider senior", "courses", "accompagner", "compagnie", "repas", "aide personne"], tags: ["#AIDE", "#ACCOMPAGNEMENT"], safety_level: "NORMAL" },
            { id: null, universe: "Mode & Couture", category: "Couture", subcategory: "Retouche & Création", synonyms: ["couturière", "couturiere", "machine à coudre", "machine a coudre", "coudre", "retouche", "ourlet", "vêtement", "vetement"], tags: ["#COUTURE", "#RETOUCHE"], safety_level: "NORMAL" },
            { id: null, universe: "Cuisine & Alimentation", category: "Cuisine & Pâtisserie", subcategory: "Atelier Cuisine", synonyms: ["apprendre à cuisiner", "pain au levain", "cours de cuisine", "chef", "patisserie", "pâtisserie", "cuisine"], tags: ["#CUISINE", "#COOKING"], safety_level: "NORMAL" },
            { id: null, universe: "Nettoyage & Entretien", category: "Ménage", subcategory: "Nettoyage Domicile", synonyms: ["femme de ménage", "nettoyage", "repassage", "maison propre", "laver vitres"], tags: ["#MENAGE", "#ENTRETIEN"], safety_level: "NORMAL" },
            { id: null, universe: "Maison & Travaux", category: "Peinture", subcategory: "Intérieur & Extérieur", synonyms: ["peinture", "peindre", "peintre", "enduit", "façade", "facade"], tags: ["#PEINTURE"], safety_level: "NORMAL" },
            { id: null, universe: "Maison & Travaux", category: "Climatisation", subcategory: "Pose & Entretien", synonyms: ["clim", "climatisation", "climatiseur", "split", "froid"], tags: ["#CLIM"], safety_level: "PRO_REQUIRED" },
            { id: null, universe: "Maison & Travaux", category: "Serrurerie", subcategory: "Ouverture & Serrure", synonyms: ["serrurier", "serrure", "porte claquée", "porte claquee", "clé", "cle"], tags: ["#SERRURERIE"], safety_level: "CAUTION" },
            { id: null, universe: "Maison & Travaux", category: "Électroménager", subcategory: "Réparation", synonyms: ["frigo", "lave-linge", "lave linge", "four", "électroménager", "electromenager"], tags: ["#ELECTROMENAGER"], safety_level: "NORMAL" },
            { id: null, universe: "Jardin & Extérieur", category: "Élagage", subcategory: "Taille d’arbres", synonyms: ["élagage", "elagage", "arbre", "cocotier", "manguier", "abattage"], tags: ["#ELAGAGE"], safety_level: "CAUTION" },
            { id: null, universe: "Transport & Livraison", category: "Aéroport", subcategory: "Transfert", synonyms: ["aéroport", "aeroport", "navette aéroport", "ptg"], tags: ["#AEROPORT"], safety_level: "NORMAL" },
            { id: null, universe: "Informatique & Numérique", category: "Smartphone", subcategory: "Réglage & Dépannage", synonyms: ["smartphone", "iphone", "android", "whatsapp", "téléphone", "telephone"], tags: ["#SMARTPHONE"], safety_level: "NORMAL" },
            { id: null, universe: "Aide du Quotidien", category: "Garde d’enfants", subcategory: "Babysitting", synonyms: ["babysitting", "baby-sitting", "garde enfant", "nounou", "enfants"], tags: ["#BABYSITTING"], safety_level: "NORMAL" },
            { id: null, universe: "Beauté & Bien-être", category: "Maquillage", subcategory: "Événementiel", synonyms: ["maquillage", "make-up", "makeup", "maquilleuse"], tags: ["#MAQUILLAGE"], safety_level: "NORMAL" },
            { id: null, universe: "Événementiel", category: "DJ & Son", subcategory: "Animation musicale", synonyms: ["dj", "sono", "sonorisation", "mix", "animation"], tags: ["#DJ"], safety_level: "NORMAL" },
            { id: null, universe: "Événementiel", category: "Traiteur", subcategory: "Repas événement", synonyms: ["traiteur", "buffet", "cocktail", "plat créole", "plat creole"], tags: ["#TRAITEUR"], safety_level: "NORMAL" },
            { id: null, universe: "Sport & Activités", category: "Fitness", subcategory: "Coaching sportif", synonyms: ["coach sportif", "fitness", "musculation", "remise en forme"], tags: ["#FITNESS"], safety_level: "NORMAL" },
            { id: null, universe: "Sport & Activités", category: "Danse", subcategory: "Cours de danse", synonyms: ["danse", "zouk", "kompa", "salsa"], tags: ["#DANSE"], safety_level: "NORMAL" },
            { id: null, universe: "Mer & Nautisme", category: "Bateau", subcategory: "Entretien & Sortie", synonyms: ["bateau", "annexe", "hors-bord", "hors bord", "nautisme"], tags: ["#BATEAU"], safety_level: "NORMAL" },
            { id: null, universe: "Cuisine & Alimentation", category: "Traiteur domicile", subcategory: "Plats à emporter", synonyms: ["bokit", "accras", "colombo", "plat du jour", "cuisiner pour moi"], tags: ["#TRAITEUR_DOMICILE"], safety_level: "NORMAL" },
            { id: null, universe: "Administratif", category: "Traduction", subcategory: "FR / EN / ES / Créole", synonyms: ["traduction", "traducteur", "interprète", "interprete"], tags: ["#TRADUCTION"], safety_level: "NORMAL" }
        ];

        // Safety Regex Rules (Prohibited & Caution activities)
        this.safetyRules = [
            { pattern: /électricité haute tension|tableau électrique|compteur électricité|raccordement réseau/i, status: "PRO_REQUIRED" },
            { pattern: /gaz|bouteille gaz|installation gaz|chaudière gaz/i, status: "PRO_REQUIRED" },
            { pattern: /substances illégales|armes|produits dangereux interdits|drogue|stupéfiant/i, status: "PROHIBITED" }
        ];
    }

    // Normalize text string (strip accents, lowercase, punctuation)
    normalizeText(str) {
        if (!str) return "";
        return str
            .toLowerCase()
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .replace(/[.,\/#!$%\^&\*;:{}=\-_`~()]/g, " ")
            .replace(/\s+/g, " ")
            .trim();
    }

    async fetchTaxonomyFromDB({ strict = false } = {}) {
        if (this.cachedTaxonomy && (!strict || this.cachedTaxonomy.every(t => t.id))) return this.cachedTaxonomy;

        let taxonomyClient = null;
        try {
            taxonomyClient = (typeof window !== 'undefined' && window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase) || null;
        } catch (err) {
            if (strict) throw err;
            taxonomyClient = null;
        }
        if (taxonomyClient) {
            try {
                const { data, error } = await taxonomyClient
                    .from('lyann_taxonomy')
                    .select('*')
                    .eq('active', true);
                
                if (error && strict) throw error;
                if (!error && data && (strict || data.length > 0)) {
                    this.cachedTaxonomy = data;
                    return data;
                }
            } catch (err) {
                if (strict) throw err;
                console.warn("[TaxonomyEngine] Could not fetch DB taxonomy, using robust baseline.", err);
            }
        }
        if (strict) throw new Error("Taxonomie indisponible");
        this.cachedTaxonomy = this.baselineTaxonomy;
        return this.cachedTaxonomy;
    }

    withNeedPhrases(list) {
        const extras = {
            electromenager: ['machine à laver', 'machine a laver', 'lave-linge', 'lave linge', 'lave-vaisselle', 'lave vaisselle', 'sèche-linge', 'seche linge']
        };
        const items = (list || []).map(item => {
            const extra = extras[this.normalizeText(item.category)];
            if (!extra) return item;
            return { ...item, synonyms: Array.from(new Set([...(item.synonyms || []), ...extra])) };
        });
        if (!items.some(item => this.normalizeText(item.category) === 'electromenager')) {
            const baseline = this.baselineTaxonomy.find(item => this.normalizeText(item.category) === 'electromenager');
            if (baseline) items.push({ ...baseline, synonyms: Array.from(new Set([...(baseline.synonyms || []), ...extras.electromenager])) });
        }
        return items;
    }

    // Recherche v2 (lyann_taxonomy_search : synonymes, fautes, formulations) ; null hors ligne ou si la RPC est absente.
    async searchTaxonomyNodes(text) {
        const client = (typeof window !== 'undefined' && window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase) || this.searchClient || null;
        if (!client || typeof client.rpc !== 'function' || String(text || '').trim().length < 3) return null;
        try {
            const { data, error } = await client.rpc('lyann_taxonomy_search', { p_query: String(text).slice(0, 160), p_limit: 4 });
            return error || !Array.isArray(data) ? null : { hits: data };
        } catch (_) {
            return null;
        }
    }

    // Rattache le métier désigné par la recherche v2 à une feuille de la taxonomie affichée.
    // { item } quand un seul métier est désigné (sous-catégorie « Demande libre » si la spécialité n'est pas certaine),
    // { candidates } quand plusieurs métiers sont plausibles, null sinon.
    matchFromNodeSearch(search, taxonomy) {
        const usable = ((search && search.hits) || []).filter(h => h && h.selectable !== false && Number(h.score) >= 20);
        const top = usable[0];
        if (!top) return null;
        const codesOf = (row) => [row.node_code, LEAF_NODE_CODES[[row.universe, row.category, row.subcategory].join('|')]].filter(Boolean);
        const inTrade = (code, trade) => code === trade || code.startsWith(trade + '_');
        const rowsFor = (trade) => taxonomy.filter(row => codesOf(row).some(code => inTrade(code, trade)));

        const rival = usable.find(h => h.trade_code !== top.trade_code && Number(h.score) >= Number(top.score) - 5);
        if (top.needs_clarification || rival) {
            const candidates = [];
            for (const hit of usable.filter(h => Number(h.score) >= Number(top.score) - 10)) {
                const row = rowsFor(hit.trade_code)[0];
                if (row && !candidates.some(c => c.category === row.category)) candidates.push({ universe: row.universe, category: row.category });
            }
            return candidates.length > 1 ? { candidates: candidates.slice(0, 3) } : null;
        }

        const rows = rowsFor(top.trade_code);
        if (!rows.length) return null;
        const sameTrade = usable.filter(h => h.trade_code === top.trade_code);
        const fold = (s) => this.normalizeText(s).split(/\s+/).filter(w => w.length >= 4);
        const exact = rows.find(row => codesOf(row).some(code => sameTrade.some(h => h.node_code === code && h.kind === 'specialty')))
            || rows.find(row => sameTrade.some(h => h.kind === 'specialty' && fold(h.label_fr).some(w => fold(row.subcategory).includes(w))));
        if (exact) return { item: exact, score: Number(top.score) };
        if (!rows.every(row => row.universe === rows[0].universe && row.category === rows[0].category)) return null;
        return { item: { ...rows[0], id: null, subcategory: 'Demande libre' }, score: Number(top.score) };
    }

    async classifyNeed(description) {
        console.log("[UniversalNeedEngine] Classification de la demande :", description);
        const rawText = (description || "").trim();
        const normText = this.normalizeText(rawText);

        // 1. Safety Rule Evaluation
        let evaluatedSafetyStatus = "SAFE";
        for (const rule of this.safetyRules) {
            if (rule.pattern.test(rawText)) {
                evaluatedSafetyStatus = rule.status;
                break;
            }
        }

        if (evaluatedSafetyStatus === "PROHIBITED") {
            return {
                taxonomy_id: null,
                universe: "Sécurité & Réglementation",
                category: "Interdit",
                subcategory: null,
                title: "Demande non conforme",
                confidence: 1.0,
                classification_status: "NEEDS_REVIEW",
                safety_status: "PROHIBITED",
                internal_tags: ["#PROHIBITED"],
                needs_clarification: false,
                clarification_question: "Cette demande ne respecte pas les conditions d'utilisation de LYANN."
            };
        }

        // 2. Fetch taxonomy dataset
        const taxonomyList = await this.fetchTaxonomyFromDB();

        // 3. Multi-signal matching. A phrase synonym counts only when the whole
        // phrase is in the need: "machine" must not turn "machine à laver" into couture.
        let bestMatch = null;
        let bestScore = 0;

        const words = normText.split(/\s+/).filter(w => w.length >= 3 && !STOPWORDS_SET.has(w));
        const taxonomy = this.withNeedPhrases(taxonomyList);
        const nodeSearch = this.searchTaxonomyNodes(rawText);

        for (const item of taxonomy) {
            let score = 0;
            const normCategory = this.normalizeText(item.category);
            const normSubcategory = this.normalizeText(item.subcategory);
            const normUniverse = this.normalizeText(item.universe);
            const normSynonyms = (item.synonyms || []).map(s => this.normalizeText(s));

            for (const syn of normSynonyms) {
                if (!syn) continue;
                if (syn.includes(' ')) {
                    if (normText.includes(syn)) score += 50;
                    continue;
                }
                if (words.includes(syn)) score += 40;
            }

            for (const w of words) {
                let wordScore = 0;
                if (normSubcategory.split(/\s+/).includes(w)) wordScore = Math.max(wordScore, 22);
                if (normCategory.split(/\s+/).includes(w)) wordScore = Math.max(wordScore, 18);
                if (normUniverse.split(/\s+/).includes(w)) wordScore = Math.max(wordScore, 8);
                score += wordScore;
            }

            if (score > bestScore) {
                bestScore = score;
                bestMatch = item;
            }
        }

        // Generate natural short title from user's free text
        let titleSnippet = rawText.length > 50 ? rawText.substring(0, 47) + "..." : rawText;
        if (titleSnippet) {
            titleSnippet = titleSnippet.charAt(0).toUpperCase() + titleSnippet.slice(1);
        } else {
            titleSnippet = "Demande d'aide";
        }

        // 4. La recherche v2 prime quand elle désigne un seul métier rattaché à la taxonomie affichée.
        const fromNodes = this.matchFromNodeSearch(await nodeSearch, taxonomy);
        if (fromNodes && fromNodes.item) {
            const item = fromNodes.item;
            return {
                taxonomy_id: item.id || null,
                universe: item.universe,
                category: item.category,
                subcategory: item.subcategory || null,
                title: titleSnippet,
                confidence: Math.min(0.95, 0.50 + (fromNodes.score / 200)),
                classification_status: "CLASSIFIED",
                safety_status: evaluatedSafetyStatus !== "SAFE" ? evaluatedSafetyStatus : (item.safety_level === "PRO_REQUIRED" ? "PRO_REQUIRED" : "SAFE"),
                internal_tags: item.tags && item.tags.length ? item.tags : [`#${String(item.category).toUpperCase()}`],
                needs_clarification: false,
                clarification_question: null
            };
        }

        // 5. Threshold check: High match vs UNCLASSIFIED (Step 10 Rule)
        if (bestMatch && bestScore >= 25) {
            const calculatedConfidence = Math.min(0.95, 0.50 + (bestScore / 100));
            return {
                taxonomy_id: bestMatch.id || null,
                universe: bestMatch.universe,
                category: bestMatch.category,
                subcategory: bestMatch.subcategory,
                title: titleSnippet,
                confidence: calculatedConfidence,
                classification_status: "CLASSIFIED",
                safety_status: evaluatedSafetyStatus !== "SAFE" ? evaluatedSafetyStatus : (bestMatch.safety_level === "PRO_REQUIRED" ? "PRO_REQUIRED" : "SAFE"),
                internal_tags: bestMatch.tags || [`#${bestMatch.category.toUpperCase()}`],
                needs_clarification: false,
                clarification_question: null
            };
        }

        // 6. NON-BLOCKING UNCLASSIFIED FALLBACK (Step 10: Never force unknown requests into Plomberie/Bricolage)
        console.log('[STEP17] FALLBACK TO DEMANDE LIBRE', {
            reason: "Score under threshold (" + bestScore + " < 25)",
            stack: new Error().stack
        });

        return {
            candidates: fromNodes && fromNodes.candidates ? fromNodes.candidates : [],
            taxonomy_id: null,
            universe: "Autres Besoins",
            category: "Général",
            subcategory: null,
            title: titleSnippet,
            confidence: 0.30,
            classification_status: "UNCLASSIFIED",
            safety_status: evaluatedSafetyStatus,
            internal_tags: ["#UNCLASSIFIED", "#DESCRIPTION_LIBRE"],
            needs_clarification: false,
            clarification_question: null
        };
    }

    generateProfilePhrases(options = {}) {
        const city = (options.city || 'Guadeloupe').trim();
        const rawSkills = Array.isArray(options.skills) && options.skills.length ? options.skills : ['entraide et petits travaux'];
        const radiusRaw = options.radius || '20 km';

        let radiusText = "jusqu'à 20 km";
        const rLower = String(radiusRaw).toLowerCase();
        if (rLower.includes('toute') || rLower.includes('ile') || rLower.includes('île') || rLower.includes('territoire') || Number(radiusRaw) >= 50) {
            radiusText = "dans toute l'île";
        } else {
            const num = parseInt(rLower.replace(/\D/g, ''), 10);
            if (!isNaN(num) && num > 0) {
                radiusText = `jusqu'à ${num} km`;
            } else if (rLower.includes('km')) {
                radiusText = `jusqu'à ${rLower}`;
            }
        }

        const skill1 = rawSkills[0] || 'petits travaux';
        const skillsListStr = rawSkills.slice(0, 3).join(' · ');

        return [
            `« ${skillsListStr} sur ${city}. Matériel disponible, interventions soignées. Se déplace ${radiusText}. »`,
            `« Habitant engagé à ${city}, disponible pour vous donner un coup de main efficace sur : ${skill1}. »`,
            `« Voisin réactif et outillé sur la zone de ${city}, toujours prêt à rendre service avec le sourire. »`
        ];
    }
}

// Global instance initialization
if (typeof window !== 'undefined') {
    window.LyanAI = new LyanAIClassifier();
}
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { LyanAIClassifier };
}
