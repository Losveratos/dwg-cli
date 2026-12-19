// Deterministischer Zufall für dwg sandbox. Jeder Strom hängt nur von Seed und Pfad ab (Tabelle, Spalte, Zeile …):
// createRng(1882, "Kunde", "Kanal") liefert immer dieselbe Folge, egal welche Spalten oder Tabellen sonst erzeugt
// werden. Eine zusätzliche Spalte verschiebt also keine anderen Werte.
//
//   createRng(seed, ...pfad)   Strom: next, float, int, chance, normal, lognormal, lognormalMean, pick, weighted,
//                              weightedIndex, shuffle, pareto, zipf, fork(...pfad)
//   zipfWeights(n, s)          Gewichte 1/r^s, Summe 1
//   sampler(weights)           schnelle gewichtete Wahl (Index) über kumulierte Gewichte
//   hashText(text)             kurzer, stabiler Hash (hex) für Kennzeichnungen
//   uniformsAt, uniformAt, normalAt(mu, sd, seed, ...pfad)   Zufall an einer Stelle, ohne Strom (Kombination, Monat …)
//
// Generator: sfc32, Startwerte aus cyrb128 über "seed␀pfad…". Kein Math.random.

/** cyrb128: vier 32-Bit-Werte aus einem Text */
function cyrb128(str) {
    let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
    for (let i = 0; i < str.length; i++) {
        const k = str.charCodeAt(i);
        h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
        h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
        h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
        h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
    }
    h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
    h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
    h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
    h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
    h1 ^= h2 ^ h3 ^ h4; h2 ^= h1; h3 ^= h1; h4 ^= h1;
    return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}

/** sfc32: schnell, 128 Bit Zustand, gleichverteilt in [0, 1) */
function sfc32(a, b, c, d) {
    return () => {
        a |= 0; b |= 0; c |= 0; d |= 0;
        const t = (((a + b) | 0) + d) | 0;
        d = (d + 1) | 0;
        a = b ^ (b >>> 9);
        b = (c + (c << 3)) | 0;
        c = (c << 21) | (c >>> 11);
        c = (c + t) | 0;
        return (t >>> 0) / 4294967296;
    };
}

/** stabiler Hash eines Textes als 32 Hex-Zeichen */
export function hashText(text) {
    return cyrb128(String(text)).map(h => h.toString(16).padStart(8, "0")).join("");
}

/** Seed und Pfad als ein Schlüssel; Seed darf Zahl oder Text sein */
const keyOf = (seed, path) => [String(seed), ...path.map(p => String(p))].join("\u0000");

/**
 * Zufallsstrom für Seed und Pfad.
 * @param {number|string} seed
 * @param {...(string|number)} path  z. B. Tabelle, Spalte
 */
export function createRng(seed, ...path) {
    const next = sfc32(...cyrb128(keyOf(seed, path)));
    for (let i = 0; i < 12; i++) { next(); }          // Startwerte durchmischen
    const r = {
        seed, path,
        next,
        /** gleichverteilt in [a, b) */
        float: (a = 0, b = 1) => a + (b - a) * next(),
        /** ganze Zahl in [a, b] (beide eingeschlossen) */
        int: (a, b) => a + Math.floor(next() * (b - a + 1)),
        chance: p => next() < p,
        /** Normalverteilung (Box-Muller, ohne Zwischenspeicher) */
        normal(mu = 0, sd = 1) {
            let u = 0;
            while (u === 0) { u = next(); }
            const v = next();
            return mu + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
        },
        /** exp(N(mu, sigma)) */
        lognormal: (mu = 0, sigma = 1) => Math.exp(r.normal(mu, sigma)),
        /** Lognormal mit Erwartungswert `mean` und Streuung `spread` (Sigma des Logarithmus) */
        lognormalMean: (mean, spread) => mean * Math.exp(r.normal(-spread * spread / 2, spread)),
        pick: arr => arr[Math.floor(next() * arr.length)],
        /** Index nach Gewichten (Gewichte müssen nicht 1 ergeben) */
        weightedIndex(weights) {
            let total = 0;
            for (const w of weights) { total += Math.max(0, w); }
            if (!(total > 0)) { return Math.floor(next() * weights.length); }
            let x = next() * total;
            for (let i = 0; i < weights.length; i++) {
                x -= Math.max(0, weights[i]);
                if (x < 0) { return i; }
            }
            return weights.length - 1;
        },
        weighted: (values, weights) => values[r.weightedIndex(weights ?? values.map(() => 1))],
        /** neue, gemischte Kopie (Fisher-Yates) */
        shuffle(arr) {
            const a = [...arr];
            for (let i = a.length - 1; i > 0; i--) {
                const j = Math.floor(next() * (i + 1));
                [a[i], a[j]] = [a[j], a[i]];
            }
            return a;
        },
        /** Pareto(xm, alpha): schwerer rechter Rand, alpha 1,16 ergibt etwa 80/20 */
        pareto: (xm = 1, alpha = 1.16) => xm / Math.pow(1 - next(), 1 / alpha),
        /** Rang 1..n nach Zipf(s) */
        zipf: (n, s = 1) => 1 + r.weightedIndex(zipfWeights(n, s)),
        /** eigener Strom unterhalb dieses Pfads */
        fork: (...more) => createRng(seed, ...path, ...more),
    };
    return r;
}

/** Zipf-Gewichte für Rang 1..n, Summe 1 */
export function zipfWeights(n, s = 1) {
    const w = Array.from({ length: n }, (_, i) => 1 / Math.pow(i + 1, s));
    const total = w.reduce((a, b) => a + b, 0);
    return w.map(x => x / total);
}

/** gewichtete Wahl in O(log n): sampler(w)(rng) → Index */
export function sampler(weights) {
    const cum = [];
    let total = 0;
    for (const w of weights) { total += Math.max(0, w); cum.push(total); }
    return rng => {
        if (!(total > 0)) { return Math.floor(rng.next() * weights.length); }
        const x = rng.next() * total;
        let lo = 0, hi = cum.length - 1;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] > x) { hi = mid; } else { lo = mid + 1; } }
        return lo;
    };
}

/**
 * Zufall ohne Strom: vier gleichverteilte Werte in [0, 1) aus Seed und Pfad. Für Werte, die an einer Stelle
 * (Kombination, Monat, Konto) hängen und nicht an der Reihenfolge der Erzeugung.
 */
export function uniformsAt(seed, ...path) {
    return cyrb128(keyOf(seed, path)).map(h => h / 4294967296);
}

/** ein gleichverteilter Wert in [0, 1) an einer Stelle */
export const uniformAt = (seed, ...path) => uniformsAt(seed, ...path)[0];

/** Normalverteilung an einer Stelle (Box-Muller aus zwei Werten derselben Stelle) */
export function normalAt(mu, sd, seed, ...path) {
    const [a, b] = uniformsAt(seed, ...path);
    const u = a > 0 ? a : 1e-12;
    return mu + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * b);
}
