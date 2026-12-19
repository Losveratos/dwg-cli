// Eingebaute Wortlisten für dwg sandbox: erfundene Firmen (Silben + Rechtsform), Personen (häufige Vor- und
// Nachnamen), Produkte (Kunstwort + Variante), dazu echte Länder, Regionen und Städte, Monats- und Wochentagsnamen,
// Standardwerte für Kategorien und eine GuV-Vorlage. Deutsch und Englisch. E-Mails nur @example.com.
//
//   createNamer(rng, lang)      company(), person(), product(), email(text), phone(), brand()  (eindeutig je Namer)
//   GEO, geoTuples(lang)        Länder mit Regionen und Städten
//   monthNames, weekdayNames    je Sprache
//   categoryDefaults(topic, lang)   Werte und Gewichte für bekannte Kategorien (Kanal, Segment …)
//   pnlTemplate(lang)           GuV: Block, Gruppe, Konto mit Klasse, Anteil am Umsatz, fix/variabel
//   pnlFormulas(lang)           Rechenzeilen der GuV (Staffelform) und Margen
//   statementTemplate(kind, lang)   Bilanz, Kapitalflussrechnung, Rendite (DuPont), Liquiditätsarten
//   slug(text)                  Kleinbuchstaben, Umlaute ausgeschrieben, nur a-z 0-9 . -

export const LANGS = ["de", "en"];
const L = lang => (lang === "en" ? "en" : "de");

// Kunstsilben: ergeben keine bekannten Firmennamen
const STEM_A = ["Alv", "Bor", "Cel", "Dorv", "Ebr", "Fal", "Gund", "Hal", "Ivr", "Jask", "Korv", "Lind", "Morv", "Nev", "Ostr", "Pral",
    "Quel", "Rosk", "Silv", "Tav", "Ulm", "Verd", "Walm", "Zant", "Brem", "Kest", "Lorn", "Marl", "Tesk", "Varn"];
const STEM_B = ["ando", "aris", "entis", "ido", "imo", "ova", "ura", "exa", "ion", "eta", "umo", "asto", "elo", "ira", "anta", "eko"];
const SECTOR = {
    de: ["Handel", "Logistik", "Technik", "Systeme", "Versand", "Bau", "Service", "Lebensmittel", "Getränke", "Metall", "Elektro", "Industrie"],
    en: ["Trading", "Logistics", "Systems", "Foods", "Supply", "Works", "Industries", "Services", "Retail", "Engineering", "Partners", "Labs"],
};
const LEGAL = {
    de: { values: ["GmbH", "AG", "KG", "GmbH & Co. KG", "e.K.", "OHG"], weights: [0.55, 0.12, 0.1, 0.15, 0.05, 0.03] },
    en: { values: ["Ltd", "Inc.", "LLC", "plc", "Corp."], weights: [0.35, 0.25, 0.25, 0.08, 0.07] },
};
const FIRST = {
    de: ["Anna", "Lukas", "Marie", "Jonas", "Sophie", "Felix", "Laura", "Paul", "Lea", "Max", "Julia", "Leon", "Hannah", "Tim",
        "Lena", "Jan", "Clara", "Moritz", "Emma", "Niklas", "Greta", "Ben", "Ida", "Erik"],
    en: ["Olivia", "James", "Emma", "Liam", "Ava", "Noah", "Mia", "Ethan", "Grace", "Lucas", "Chloe", "Henry", "Ella", "Jack",
        "Ruby", "Samuel", "Alice", "Oscar", "Lily", "Leo", "Isla", "Adam", "Freya", "Owen"],
};
const LAST = {
    de: ["Becker", "Hoffmann", "Schulz", "Koch", "Richter", "Wolf", "Neumann", "Schwarz", "Zimmermann", "Braun", "Krüger",
        "Hartmann", "Lange", "Werner", "Krause", "Lehmann", "Köhler", "Maier", "Herrmann", "Walter", "Peters", "Frank", "Berger", "Vogel"],
    en: ["Walker", "Bennett", "Hughes", "Foster", "Parker", "Reed", "Carter", "Morgan", "Brooks", "Hayes", "Turner", "Cooper",
        "Ward", "Price", "Shaw", "Ellis", "Grant", "Lloyd", "Palmer", "Hunt", "Fisher", "Mason", "Webb", "Dixon"],
};
const PRODUCT_STEM = ["Nova", "Terra", "Vela", "Orbis", "Lumo", "Areta", "Solva", "Kiro", "Pava", "Duna", "Mira", "Tesso", "Zeno",
    "Brio", "Corra", "Fenna", "Iska", "Rovo", "Sela", "Toma"];
const PRODUCT_VARIANT = {
    de: ["Basis", "Plus", "Pro", "Max", "Kompakt", "Eco", "Classic", "Premium"],
    en: ["Basic", "Plus", "Pro", "Max", "Compact", "Eco", "Classic", "Premium"],
};

// Echte Geografie (erlaubt): Land, Region, Städte; Gewicht je Sprache (Heimatmarkt zuerst)
export const GEO = [
    { de: "Deutschland", en: "Germany", w: { de: 0.55, en: 0.08 }, regions: [
        { de: "Nord", en: "North", cities: ["Hamburg", "Bremen", "Hannover", "Kiel"] },
        { de: "Ost", en: "East", cities: ["Berlin", "Leipzig", "Dresden", "Rostock"] },
        { de: "Süd", en: "South", cities: [["München", "Munich"], "Stuttgart", ["Nürnberg", "Nuremberg"], "Augsburg"] },
        { de: "West", en: "West", cities: [["Köln", "Cologne"], "Düsseldorf", "Dortmund", "Frankfurt am Main"] },
    ] },
    { de: "Österreich", en: "Austria", w: { de: 0.12, en: 0.03 }, regions: [
        { de: "Ostösterreich", en: "Eastern Austria", cities: [["Wien", "Vienna"], "Graz"] },
        { de: "Westösterreich", en: "Western Austria", cities: ["Innsbruck", "Salzburg", "Linz"] },
    ] },
    { de: "Schweiz", en: "Switzerland", w: { de: 0.1, en: 0.03 }, regions: [
        { de: "Deutschschweiz", en: "German-speaking Switzerland", cities: [["Zürich", "Zurich"], "Basel", "Bern"] },
        { de: "Romandie", en: "Romandy", cities: [["Genf", "Geneva"], "Lausanne"] },
    ] },
    { de: "Frankreich", en: "France", w: { de: 0.06, en: 0.06 }, regions: [
        { de: "Île-de-France", en: "Île-de-France", cities: ["Paris"] },
        { de: "Auvergne-Rhône-Alpes", en: "Auvergne-Rhône-Alpes", cities: ["Lyon", "Grenoble"] },
        { de: "Provence", en: "Provence", cities: ["Marseille", ["Nizza", "Nice"]] },
    ] },
    { de: "Niederlande", en: "Netherlands", w: { de: 0.06, en: 0.05 }, regions: [
        { de: "Randstad", en: "Randstad", cities: ["Amsterdam", "Rotterdam", "Utrecht"] },
        { de: "Nordbrabant", en: "North Brabant", cities: ["Eindhoven", "Tilburg"] },
    ] },
    { de: "Polen", en: "Poland", w: { de: 0.05, en: 0.03 }, regions: [
        { de: "Masowien", en: "Masovia", cities: [["Warschau", "Warsaw"], "Radom"] },
        { de: "Kleinpolen", en: "Lesser Poland", cities: [["Krakau", "Kraków"], "Tarnów"] },
    ] },
    { de: "Vereinigtes Königreich", en: "United Kingdom", w: { de: 0.04, en: 0.4 }, regions: [
        { de: "England", en: "England", cities: ["London", "Manchester", "Birmingham", "Leeds"] },
        { de: "Schottland", en: "Scotland", cities: ["Edinburgh", "Glasgow"] },
    ] },
    { de: "USA", en: "United States", w: { de: 0.02, en: 0.32 }, regions: [
        { de: "Nordosten", en: "Northeast", cities: ["New York", "Boston", "Philadelphia"] },
        { de: "Westen", en: "West", cities: ["San Francisco", "Seattle", "Denver"] },
        { de: "Süden", en: "South", cities: ["Austin", "Atlanta", "Miami"] },
    ] },
];

/** alle Kombinationen Land, Region, Stadt in einer Sprache, mit Gewicht (Land verteilt auf seine Städte) */
export function geoTuples(lang) {
    const l = L(lang), out = [];
    for (const c of GEO) {
        const n = c.regions.reduce((a, r) => a + r.cities.length, 0);
        for (const r of c.regions) {
            for (const city of r.cities) {
                out.push({ country: c[l], region: r[l], city: Array.isArray(city) ? city[l === "de" ? 0 : 1] : city, w: c.w[l] / n });
            }
        }
    }
    return out;
}

export const monthNames = {
    de: ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"],
    en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
};
export const monthLongNames = {
    de: ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"],
    en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
};
/** Montag zuerst */
export const weekdayNames = {
    de: ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"],
    en: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
};

// Standardwerte für Kategorien nach Thema
const CATEGORIES = {
    channel: { de: ["Handel", "Großhandel", "Online", "Gastronomie", "Export"], en: ["Retail", "Wholesale", "Online", "Food service", "Export"], w: [0.35, 0.22, 0.18, 0.15, 0.1] },
    segment: { de: ["Großkunden", "Mittelstand", "Kleinkunden"], en: ["Enterprise", "Mid-market", "Small business"], w: [0.25, 0.4, 0.35] },
    productCategory: { de: ["Geräte", "Zubehör", "Ersatzteile", "Verbrauchsmaterial", "Service"], en: ["Devices", "Accessories", "Spare parts", "Consumables", "Services"], w: [0.3, 0.25, 0.15, 0.2, 0.1] },
    department: { de: ["Vertrieb", "Einkauf", "Produktion", "Verwaltung", "IT"], en: ["Sales", "Purchasing", "Production", "Administration", "IT"], w: [0.3, 0.15, 0.3, 0.15, 0.1] },
    status: { de: ["Aktiv", "Inaktiv"], en: ["Active", "Inactive"], w: [0.88, 0.12] },
    type: { de: ["Standard", "Premium", "Basis"], en: ["Standard", "Premium", "Basic"], w: [0.55, 0.2, 0.25] },
    size: { de: ["A", "B", "C"], en: ["A", "B", "C"], w: [0.2, 0.3, 0.5] },
    priority: { de: ["Hoch", "Mittel", "Niedrig"], en: ["High", "Medium", "Low"], w: [0.2, 0.5, 0.3] },
    currency: { de: ["EUR"], en: ["EUR"], w: [1] },
    unit: { de: ["Stück"], en: ["pcs"], w: [1] },
    scenario: { de: ["Ist", "Plan", "Forecast"], en: ["Actual", "Plan", "Forecast"], w: [1, 1, 1] },
};

/** Werte und Gewichte für ein Kategorie-Thema, null wenn unbekannt */
export function categoryDefaults(topic, lang) {
    const c = CATEGORIES[topic];
    return c ? { values: [...c[L(lang)]], weights: [...c.w] } : null;
}

/**
 * GuV-Vorlage: Blöcke (Ebene 1) mit Gruppen (Ebene 2) und Konten (Ebene 3).
 * cls: revenue, deduction (Erlösminderung), cost. ratio: Anteil am Bruttoumsatz. fixed: ohne Saison. tag: Rolle des Blocks
 * in der Finanzsimulation (material, depreciation).
 * Das erste Konto (Bruttoumsatz) trägt Menge, Preis und Umsatz der Faktentabelle.
 */
export function pnlTemplate(lang) {
    const de = L(lang) === "de";
    const t = (deName, enName) => (de ? deName : enName);
    return [
        { name: t("Umsatzerlöse", "Revenue"), cls: "revenue", groups: [
            { name: t("Bruttoumsatz", "Gross sales"), accounts: [{ name: t("Bruttoumsatz", "Gross sales"), ratio: 1, revenueLeaf: true }] },
            { name: t("Erlösminderungen", "Sales deductions"), cls: "deduction", accounts: [
                { name: t("Rabatte und Boni", "Discounts and rebates"), ratio: 0.06 },
                { name: t("Skonti", "Cash discounts"), ratio: 0.015 },
            ] },
            { name: t("Sonstige Erlöse", "Other revenue"), accounts: [{ name: t("Sonstige Erlöse", "Other revenue"), ratio: 0.015 }] },
        ] },
        { name: t("Materialaufwand", "Cost of materials"), cls: "cost", tag: "material", groups: [
            { name: t("Rohstoffe", "Raw materials"), accounts: [
                { name: t("Rohstoffe", "Raw materials"), ratio: 0.3 },
                { name: t("Hilfsstoffe", "Supplies"), ratio: 0.04 },
            ] },
            { name: t("Verpackung", "Packaging"), accounts: [{ name: t("Verpackung", "Packaging"), ratio: 0.05 }] },
            { name: t("Fremdleistungen", "Subcontracting"), accounts: [{ name: t("Fremdleistungen", "Subcontracting"), ratio: 0.04 }] },
        ] },
        { name: t("Personalaufwand", "Personnel expenses"), cls: "cost", groups: [
            { name: t("Löhne und Gehälter", "Wages and salaries"), accounts: [{ name: t("Löhne und Gehälter", "Wages and salaries"), ratio: 0.17, fixed: true }] },
            { name: t("Sozialabgaben", "Social security"), accounts: [{ name: t("Sozialabgaben", "Social security"), ratio: 0.035, fixed: true }] },
        ] },
        { name: t("Sonstige betriebliche Aufwendungen", "Other operating expenses"), cls: "cost", groups: [
            { name: t("Raumkosten", "Premises"), accounts: [
                { name: t("Miete", "Rent"), ratio: 0.025, fixed: true },
                { name: t("Energie", "Energy"), ratio: 0.012 },
            ] },
            { name: t("Vertrieb", "Selling"), accounts: [
                { name: t("Marketing", "Marketing"), ratio: 0.03 },
                { name: t("Logistik", "Logistics"), ratio: 0.035 },
            ] },
            { name: t("Verwaltung", "Administration"), accounts: [
                { name: t("IT und Software", "IT and software"), ratio: 0.012, fixed: true },
                { name: t("Beratung", "Consulting"), ratio: 0.008 },
            ] },
        ] },
        { name: t("Abschreibungen", "Depreciation"), cls: "cost", tag: "depreciation", groups: [
            { name: t("Abschreibungen", "Depreciation"), accounts: [{ name: t("Abschreibungen Sachanlagen", "Depreciation of fixed assets"), ratio: 0.03, fixed: true }] },
        ] },
    ];
}

/**
 * Rechenzeilen der GuV in Staffelform: je Eintrag nach dem Block an Position `after` (Index in pnlTemplate) eine
 * Formel (laufende Summe: vorige Formel plus die Blöcke seither) und eine Marge (Formel / Umsatzblock).
 */
export function pnlFormulas(lang) {
    const de = L(lang) === "de";
    const t = (deName, enName) => (de ? deName : enName);
    return [
        { after: 1, code: "ROH", name: t("Rohertrag", "Gross profit"), kpi: t("Rohertragsmarge", "Gross margin") },
        { after: 3, code: "EBITDA", name: "EBITDA", kpi: t("EBITDA-Marge", "EBITDA margin") },
        { after: 4, code: "EBIT", name: "EBIT", kpi: t("EBIT-Marge", "EBIT margin") },
        // nur, wenn Pflichtwerte Blöcke hinter die Abschreibungen setzen
        { after: null, code: "ERG", name: t("Ergebnis", "Result"), kpi: t("Ergebnismarge", "Result margin") },
    ];
}

/**
 * Vorlagen für Bestands- und Rechenwerke (Kontenrahmen nach HGB-Gliederung, generisch). Je Zeile:
 * code (Schlüssel), name, l1 (Block; fehlt = eigene Wurzel), type (RowType mit Token), formula, sign, vi (VarianceInvert),
 * item (Größe aus der Finanzsimulation), flow (Token für ChartKitchen stockflow).
 *   balance   Bilanz: Aktiva und Passiva als Monatsendstände, Eigenkapitalquote
 *   cashflow  Kapitalflussrechnung (indirekt): Anfangsbestand, drei Bereiche, Endbestand als Formel
 *   roi       Rendite nach DuPont: EBIT, Umsatz, Kapital je Jahr, Umsatzrendite × Kapitalumschlag
 *   liquidity Liquiditätsarten für Bestand und Fluss: Flüsse mit Richtung, Kasse als Bestand
 */
export function statementTemplate(kind, lang) {
    const de = L(lang) === "de";
    const t = (deName, enName) => (de ? deName : enName);
    if (kind === "balance") {
        const A = t("Aktiva", "Assets"), P = t("Passiva", "Equity and liabilities");
        return [
            { code: "A-SACH", name: t("Sachanlagen", "Property, plant and equipment"), l1: A, type: "Account stock", item: "fixedAssets" },
            { code: "A-VORR", name: t("Vorräte", "Inventories"), l1: A, type: "Account stock", vi: true, item: "inventory" },
            { code: "A-FORD", name: t("Forderungen LuL", "Trade receivables"), l1: A, type: "Account stock", vi: true, item: "receivables" },
            { code: "A-KASSE", name: t("Kasse und Bank", "Cash and cash equivalents"), l1: A, type: "Account stock", item: "cash" },
            { code: "P-EK", name: t("Eigenkapital", "Equity"), l1: P, type: "Account stock", item: "equity" },
            { code: "P-RUECK", name: t("Rückstellungen", "Provisions"), l1: P, type: "Account stock", vi: true, item: "provisions" },
            { code: "P-BANK", name: t("Verbindlichkeiten Kreditinstitute", "Bank loans"), l1: P, type: "Account stock", vi: true, item: "bankDebt" },
            { code: "P-VLL", name: t("Verbindlichkeiten LuL", "Trade payables"), l1: P, type: "Account stock", vi: true, item: "payables" },
            { code: "K-EKQ", name: t("Eigenkapitalquote", "Equity ratio"), type: "KPI", formula: `[${t("Eigenkapital", "Equity")}] / [${P}]` },
        ];
    }
    if (kind === "cashflow") {
        const OP = t("Operativer Cashflow", "Operating cash flow"), INV = t("Investiver Cashflow", "Investing cash flow"),
            FIN = t("Finanzierungs-Cashflow", "Financing cash flow"), ANF = t("Anfangsbestand Zahlungsmittel", "Opening cash");
        return [
            { code: "CF-ANF", name: ANF, type: "Account opening", item: "cashOpening" },
            { code: "CF-JUE", name: t("Jahresüberschuss", "Net income"), l1: OP, type: "Account", item: "netIncome" },
            { code: "CF-AFA", name: t("Abschreibungen", "Depreciation"), l1: OP, type: "Account", item: "depreciation" },
            { code: "CF-WC", name: t("Veränderung Working Capital", "Change in working capital"), l1: OP, type: "Account", item: "wcChange" },
            { code: "CF-INV", name: t("Investitionen Sachanlagen", "Capital expenditure"), l1: INV, type: "Account", item: "capex" },
            { code: "CF-ABG", name: t("Anlagenabgänge", "Asset disposals"), l1: INV, type: "Account", item: "disposals" },
            { code: "CF-AUF", name: t("Aufnahme Darlehen", "Loan proceeds"), l1: FIN, type: "Account", item: "loanIn" },
            { code: "CF-TIL", name: t("Tilgung Darlehen", "Loan repayment"), l1: FIN, type: "Account", item: "repayment" },
            { code: "CF-DIV", name: t("Dividende", "Dividend"), l1: FIN, type: "Account", item: "dividend" },
            { code: "CF-END", name: t("Endbestand Zahlungsmittel", "Closing cash"), type: "Formula stock", formula: `[${ANF}] + [${OP}] + [${INV}] + [${FIN}]` },
        ];
    }
    if (kind === "roi") {
        const E = "EBIT", U = t("Nettoumsatz", "Net sales"), K = t("Investiertes Kapital", "Capital employed"),
            UR = t("Umsatzrendite", "Return on sales"), KU = t("Kapitalumschlag", "Capital turnover");
        return [
            { code: "R-EBIT", name: E, type: "Account", item: "ebit" },
            { code: "R-UMS", name: U, type: "Account", item: "revenue" },
            { code: "R-KAP", name: K, type: "Account stock", vi: true, item: "capital" },
            { code: "R-UR", name: UR, type: "KPI", formula: `[${E}] / [${U}]` },
            { code: "R-KU", name: KU, type: "KPI factor", formula: `[${U}] / [${K}]` },
            { code: "R-ROI", name: "ROI", type: "KPI", formula: `[${UR}] * [${KU}]` },
        ];
    }
    if (kind === "liquidity") {
        return [
            { code: "L-OP", name: t("Operativer Cashflow", "Operating cash flow"), flow: null, item: "cfOperating" },
            { code: "L-INV", name: t("Investitionen", "Investments"), flow: "outflow", item: "cfInvesting" },
            { code: "L-DAR", name: t("Darlehensaufnahme", "New borrowing"), flow: "inflow", item: "loanIn" },
            { code: "L-AUS", name: t("Tilgung und Dividende", "Repayment and dividend"), flow: "outflow", item: "payout" },
            { code: "L-KASSE", name: t("Kasse und Bank", "Cash and cash equivalents"), flow: "stock", item: "cash" },
        ];
    }
    return [];
}

/** Klasse eines GuV-Namens: revenue, deduction, cost oder null */
export function pnlClass(name) {
    const s = String(name ?? "").toLowerCase();
    if (/minderung|rabatt|skont|boni|bonus|discount|rebate|deduction|returns|retoure/.test(s)) { return "deduction"; }
    if (/umsatz|erlös|erloes|revenue|sales|income|ertr|turnover|einnahme/.test(s)) { return "revenue"; }
    if (/aufwand|kosten|cost|expense|material|personal|abschreib|miete|energie|zins|steuer|wareneinsatz|depreciation|wage|salar|rent|cogs|opex|marketing|logistik|logistic/.test(s)) { return "cost"; }
    return null;
}

/** Kleinbuchstaben, Umlaute ausgeschrieben, Akzente weg, nur a-z 0-9 . - */
export function slug(text, sep = "-") {
    return String(text ?? "").toLowerCase()
        .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
        .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, sep).replace(new RegExp(`^\\${sep}+|\\${sep}+$`, "g"), "");
}

/**
 * Namensgeber mit eigenem Zufallsstrom; Namen sind je Namer eindeutig.
 * @param rng   Strom aus createRng
 * @param lang  de | en
 */
export function createNamer(rng, lang = "de") {
    const l = L(lang);
    const used = new Set();
    const unique = (make, fallback) => {
        for (let i = 0; i < 60; i++) { const v = make(); if (!used.has(v)) { used.add(v); return v; } }
        let n = 2, v = `${fallback()} ${n}`;
        while (used.has(v)) { v = `${fallback()} ${++n}`; }
        used.add(v);
        return v;
    };
    const stem = () => rng.pick(STEM_A) + rng.pick(STEM_B);
    const legal = () => rng.weighted(LEGAL[l].values, LEGAL[l].weights);
    const namer = {
        lang: l,
        company: () => unique(() => (rng.chance(0.55) ? `${stem()} ${rng.pick(SECTOR[l])} ${legal()}` : `${stem()} ${legal()}`), stem),
        person() {
            let first, last;
            const full = unique(() => { first = rng.pick(FIRST[l]); last = rng.pick(LAST[l]); return `${first} ${last}`; },
                () => `${rng.pick(FIRST[l])} ${rng.pick(LAST[l])}`);
            const [f, ...rest] = full.split(" ");
            return { first: f, last: rest.join(" "), full };
        },
        product: () => unique(() => `${rng.pick(PRODUCT_STEM)} ${rng.pick(PRODUCT_VARIANT[l])}${rng.chance(0.4) ? ` ${rng.int(1, 9) * 100}` : ""}`,
            () => rng.pick(PRODUCT_STEM)),
        brand: () => unique(() => rng.pick(PRODUCT_STEM) + rng.pick(["x", "on", "is", "a", "um"]), () => rng.pick(PRODUCT_STEM)),
        /** E-Mail nur @example.com, aus einem Namen oder einer Firma */
        email(text) {
            const base = slug(String(text ?? "kontakt").replace(/(^|\s)(GmbH & Co\. KG|GmbH|AG|KG|e\.K\.|OHG|Ltd|Inc\.|LLC|plc|Corp\.)(?=\s|$)/g, " "), ".") || "kontakt";
            let v = `${base}@example.com`, n = 2;
            while (used.has(v)) { v = `${base}${n++}@example.com`; }
            used.add(v);
            return v;
        },
        /** fiktive Rufnummer aus dem reservierten Bereich 555-01xx */
        phone: () => `${l === "de" ? "+49" : "+1"} 555 01${String(rng.int(0, 99)).padStart(2, "0")}`,
    };
    return namer;
}
