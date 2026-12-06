(function (global) {
    'use strict';

    function normalizeOwnerLabel(label) {
        return (label || '')
            .toString()
            .trim()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toUpperCase()
            .replace(/\s+/g, ' ')
            .trim();
    }

    function normalizeOwnerLabelLoose(label) {
        return normalizeOwnerLabel(label)
            .replace(/[^A-Z0-9]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function createNormalizedKeywordList(values = []) {
        return Object.freeze(values.map(normalizeOwnerLabelLoose).filter(Boolean));
    }

    const GOVERNMENT_KEYWORDS = createNormalizedKeywordList([
        // The state's property agency (APN), the state development bank (HBOR) and the City of Zagreb's
        // housing company (GSKG) hold land in the area monitors under their own names.
        'AGENCIJA ZA PRAVNI PROMET',
        'AUTOBUSNI KOLODVOR',
        'BOLNICA',
        'ČISTOĆA',
        'DIOKI',
        'DOM ZDRAVLJA',
        'DRUŠTVENO VLASNIŠTVO',
        'ELEKTROPRIVREDA',
        'GRAD ZAGREB',
        'GRAD KAŠTELA',
        'GRAD TROGIR',
        'GRADSKA PLINARA',
        'GRADSKO STAMBENO KOMUNALNO GOSPODARSTVO',
        'HEP D.D.',
        'HOLDING',
        'HRVATSKA BANKA ZA OBNOVU',
        'HRVATSKA RADIOTELEVIZIJA',
        'HRVATSKE VODE',
        'HRVATSKI OPERATOR',
        'INA MAZIVA',
        'INA-INDUSTRIJA NAFTE',
        'INA - INDUSTRIJA NAFTE',
        'INA, D.D.',
        'INFRASTRUKTURA',
        'JADRANSKI NAFTOVOD',
        'JAVNA',
        'JAVNO',
        'KLINIKA',
        'MINISTARSTVO',
        'OSNOVNA ŠKOLA',
        'REPUBLIKA HRVATSKA',
        'STUDENTSKI CENTAR',
        'STUDENTSKI DOM',
        'SREDNJA ŠKOLA',
        'ŠUME',
        'SVEUČILIŠTE',
        'TEHNIČKA ŠKOLA',
        'TVORNICA ŽELJEZNIČKIH VOZILA GREDELJ',
        'TŽV GREDELJ',
        'VELESAJAM',
        'VODOOPSKRBA',
        'VODOPRIVREDA ZAGREB',
        'ZAGREBAČKI ELEKTRIČNI',
        'ŽELJEZNICE',
        'ZRINJEVAC KOMUNALNA',
        'ŽUPANIJA'
    ]);

    // Croatian local government names its own land by FORM, not by instance: "GRAD <place>",
    // "OPĆINA <place>", "<x>-<y>ska ŽUPANIJA". The keyword list above enumerates them one city at a
    // time (ZAGREB, KAŠTELA, TROGIR), so every new city reads its own land as privately owned until
    // somebody remembers to add a line — Šibenik launched with GRAD ŠIBENIK, GRAD VODICE, OPĆINA
    // BILICE and OPĆINA TRIBUNJ all classified 'private individual'. Match the form instead.
    //
    // ANCHORED at the start on purpose. A private owner's stored name usually carries their address,
    // and Croatian streets are named after cities: "FERDO VIDOVIĆ, ULICA GRADA CHICAGA 24, ZAGREB" is
    // a person, and an unanchored /GRADA \w+/ reclassifies him as government. The {3,} tail keeps a
    // company literally called "GRAD d.o.o." out, since the loose normaliser reduces that to "GRAD D".
    //
    // Measured against every distinct owner label we hold — Zagreb 448,751 and Šibenik 85,673 — this
    // moves 7 and 17 labels respectively, every one of them a real city or municipality, and nothing
    // else. Re-measure the same way before widening it.
    const PUBLIC_BODY_PATTERNS = Object.freeze([
        /^GRAD [A-Z]{3,}/,
        /^OPCINA [A-Z]{3,}/,
        /\bZUPANIJA\b/
    ]);

    const INSTITUTION_KEYWORDS = createNormalizedKeywordList([
        'KAPTOL',
        'CRKVA',
        'UDRUGA',
        'ASOCIJACIJA',
        'SAVEZ',
        'NADBISKUPIJA',
        'BISKUPIJA',
        'ŽUPA'
    ]);

    const COMPANY_MARKERS = createNormalizedKeywordList([
        'D.D.',
        'D.D',
        'D.O.O.',
        'D.O.O',
        'J.D.O.O.',
        'J.D.O.O'
    ]);

    // Canonical values arrive from ownership adapters and are already decisions, not labels to
    // classify. Keep this vocabulary here so the browser and backend accept the same values.
    const CANONICAL_OWNER_TYPES = Object.freeze([
        'private individual', 'company', 'government', 'institution'
    ]);

    function normalizeCanonicalOwnerType(value) {
        if (typeof value !== 'string') return null;
        const normalized = value.trim().toLowerCase().replace(/\s+/g, ' ');
        if (normalized === 'city') return 'government';
        return CANONICAL_OWNER_TYPES.includes(normalized) ? normalized : null;
    }

    // Labels observed in the NYC parcel feed. These are deliberately authority-specific: words
    // such as "city" or "authority" alone can occur in private company names.
    const US_PUBLIC_BODY_PATTERNS = Object.freeze([
        /^CITY OF NEW YORK$/,
        /^CITY OF NEW YORK (?:DEPARTMENT|HOUSING AUTHORITY|WATER BOARD|TRANSIT AUTHORITY)\b/,
        /^NEW YORK CITY HOUSING AUTHORITY\b/,
        /^NEW YORK CITY TRANSIT AUTHORITY\b/,
        /^NEW YORK CITY DEPARTMENT OF [A-Z ]+$/,
        /^NEW YORK CITY DEPT OF [A-Z ]+$/,
        /^NYC DEPARTMENT OF [A-Z ]+$/,
        /^NYC DEPT OF [A-Z ]+$/,
        /^NYC HOUSING AUTHORITY\b/,
        /^NYC TRANSIT AUTHORITY\b/,
        /^METROPOLITAN TRANSPORTATION AUTHORITY\b/,
        /^UNITED STATES (?:OF AMERICA|GOVERNMENT)$/
    ]);

    const US_COMPANY_SUFFIX = /\b(?:LLC|L L C|INC|CORP|CORPORATION|LTD|LIMITED|LP|L P|LLP|L L P|PLLC|PC|P C)\b$/;

    const CITY_OWNER_MAPPERS = Object.freeze({
        zagreb: Object.freeze({
            exact: createNormalizedKeywordList([
                'GRAD ZAGREB'
            ]),
            contains: createNormalizedKeywordList([
                'GRAD ZAGREB',
                'GRADA ZAGREBA',
                'U VLASNISTVU GRADA ZAGREBA',
                'U NEOTUDIVOM VLASNISTVU GRADA ZAGREBA',
                'VLASNISTVU GRADA ZAGREBA',
                'NEOTUDIVOM VLASNISTVU GRADA ZAGREBA',
                'TRG STJEPANA RADICA 1 ZAGREB',
                'OIB 61817894937'
            ]),
            regexes: Object.freeze([
                /\bGRAD(?:A)? ZAGREB(?:A)?\b/
            ])
        })
    });

    function includesAnyKeyword(normalizedLabel, keywords) {
        if (!normalizedLabel) return false;
        return keywords.some(keyword => normalizedLabel.includes(keyword));
    }

    function getCityOwnershipMapper(city = 'zagreb') {
        const cityKey = normalizeOwnerLabelLoose(city).toLowerCase();
        return CITY_OWNER_MAPPERS[cityKey] || CITY_OWNER_MAPPERS.zagreb;
    }

    function isCityOwnedLabel(ownerLabel, options = {}) {
        const normalizedLabel = normalizeOwnerLabelLoose(ownerLabel);
        if (!normalizedLabel) {
            return false;
        }

        const mapper = getCityOwnershipMapper(options.city || 'zagreb');
        if (mapper.exact.includes(normalizedLabel)) {
            return true;
        }
        if (mapper.contains.some(keyword => normalizedLabel.includes(keyword))) {
            return true;
        }
        return mapper.regexes.some(regex => regex.test(normalizedLabel));
    }

    function classifyOwnershipLabel(ownerLabel, options = {}) {
        const normalizedLabel = normalizeOwnerLabelLoose(ownerLabel);
        if (!normalizedLabel) {
            return 'private individual';
        }
        if (isCityOwnedLabel(normalizedLabel, options)) {
            // The backend distinguishes the owning city from other government when it needs to
            // (preserveCity); the map UI collapses both to 'government'.
            return options.preserveCity === true ? 'city' : 'government';
        }
        // Any city or municipality, not just the handful spelled out in GOVERNMENT_KEYWORDS.
        if (PUBLIC_BODY_PATTERNS.some(pattern => pattern.test(normalizedLabel))) {
            return 'government';
        }
        if (US_PUBLIC_BODY_PATTERNS.some(pattern => pattern.test(normalizedLabel))) {
            return 'government';
        }
        // A recognised U.S. legal suffix is stronger evidence than a loose Croatian keyword such
        // as "HOLDING" that can appear inside an unrelated company name.
        if (US_COMPANY_SUFFIX.test(normalizedLabel)) {
            return 'company';
        }
        if (includesAnyKeyword(normalizedLabel, GOVERNMENT_KEYWORDS)) {
            return 'government';
        }
        if (includesAnyKeyword(normalizedLabel, INSTITUTION_KEYWORDS)) {
            return 'institution';
        }
        if (includesAnyKeyword(normalizedLabel, COMPANY_MARKERS)) {
            return 'company';
        }
        return 'private individual';
    }

    function getOwnershipType(ownerLabel) {
        return classifyOwnershipLabel(ownerLabel);
    }

    global.normalizeOwnerLabel = normalizeOwnerLabel;
    global.normalizeOwnerLabelLoose = normalizeOwnerLabelLoose;
    global.normalizeCanonicalOwnerType = normalizeCanonicalOwnerType;
    global.isCityOwnedLabel = isCityOwnedLabel;
    global.classifyOwnershipLabel = classifyOwnershipLabel;
    global.getOwnershipType = getOwnershipType;
    global.ParcelsOwnership = Object.assign({}, global.ParcelsOwnership, {
        normalizeOwnerLabel,
        normalizeOwnerLabelLoose,
        normalizeCanonicalOwnerType,
        isCityOwnedLabel,
        classifyOwnershipLabel,
        getOwnershipType
    });

    // Also export for node, so ownership classification can be unit-tested without a browser
    // (backend/test/parcel-ownership-type.test.js). The browser path above is unchanged.
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = {
            GOVERNMENT_KEYWORDS,
            INSTITUTION_KEYWORDS,
            COMPANY_MARKERS,
            normalizeOwnerLabel,
            normalizeOwnerLabelLoose,
            normalizeCanonicalOwnerType,
            isCityOwnedLabel,
            classifyOwnershipLabel,
            getOwnershipType
        };
    }
})(typeof window !== 'undefined' ? window : globalThis);











