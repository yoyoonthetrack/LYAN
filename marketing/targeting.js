(function (root) {
    const places = { '971':'Guadeloupe', '972':'Martinique', '973':'Guyane', '974':'La Réunion', '978':'Saint-Martin' };
    const defaults = { local:false, homes:[], area:'', role:'any', minimum:0, pro:false, service:false, kind:'signup', at:null };
    function rules(input = defaults) {
        const {local = false, homes, area, role, minimum, pro, service, kind, at} = input;
        const valid = code => typeof code === 'string' && Object.hasOwn(places, code);
        if (typeof local !== 'boolean' || !Array.isArray(homes) || (local && homes.length !== 1) || homes.length > 5 || !homes.every(valid) ||
            (area !== '' && !valid(area)) || !['any','helper','client','none'].includes(role) ||
            !Number.isInteger(minimum) || minimum < 0 || minimum > 999 ||
            (['any','none'].includes(role) ? minimum !== 0 || area !== '' : minimum < 1) ||
            typeof pro !== 'boolean' || typeof service !== 'boolean' ||
            (!['signup','once','completion'].includes(kind) || (kind === 'completion' && role !== 'helper')) ||
            (kind === 'once' ? typeof at !== 'string' || !Number.isFinite(Date.parse(at)) : at !== null))
            throw Error('Ciblage invalide');
        return {local, homes:[...new Set(homes)],area,role,minimum,pro,service,kind,at:at && new Date(at).toISOString()};
    }
    function matches(profile, input) {
        const r = rules(input);
        if (!profile.consent || (r.homes.length && !r.homes.includes(profile.home)) ||
            (r.pro && !profile.pro) || (r.service && !profile.service)) return false;
        const completed = profile.missions.filter(m => m.status === 'COMPLETED');
        if (r.role === 'none') return !completed.length;
        return r.role === 'any' || completed.filter(m => m.role === r.role && (!r.area || m.area === r.area)).length >= r.minimum;
    }
    const api = {places, defaults, rules, matches};
    if (typeof module === 'object') module.exports = api;
    else root.MailTargeting = api;
})(globalThis);
