/**
 * Millésime Card v7.1.12
 * Cave à vin pour Home Assistant
 * - Recherche texte avec suggestions temps réel
 * - Lecture d'étiquette par photo (Gemini Vision)
 * - Messages d'erreur pro : quota, clé invalide, indisponibilité
 * - Journal de dégustation, recherche dans la cave, déplacement de casier
 */

const MILLESIME_CARD_VERSION = "8.0.3";

// ── Budget quotidien Gemini (free tier) ─────────────────────────────────────
// Estimation codée en dur : ~250 requêtes/jour (Gemini 2.5 Flash, quotas
// resserrés fin 2025) × ~2 000 tokens par appel Millésime ≈ 500 000 tokens/j.
// Google modifie ces quotas SANS préavis : la valeur s'ajuste ici uniquement.
const GEMINI_FREE_TIER_DAILY_BUDGET = 500000;

const DOMAIN = "millesime";
// Clé des préférences rangées dans le compte Home Assistant (v7.6.1).
const MM_USER_PREFS_KEY = "millesime";

// v8.0.1 — couleurs reprises du rendu 3D : la robe du vin plutôt que des teintes
// vives. `color` : traits, repères et textes ; `dot` : pastilles, plus profondes et
// choisies pour rester distinctes deux à deux, y compris pour un daltonien.
const WINE_TYPES = {
  red:       { color: "#B23A48", dot: "#7E1B2C", glow: "rgba(178,58,72,0.5)",    label: "Rouge",        emoji: "🔴" },
  white:     { color: "#D9C36C", dot: "#DDC96E", glow: "rgba(217,195,108,0.45)", label: "Blanc",        emoji: "🟡" },
  rose:      { color: "#E3A08F", dot: "#E9B4A5", glow: "rgba(227,160,143,0.45)", label: "Rosé",         emoji: "🌸" },
  sparkling: { color: "#5F8C74", dot: "#56816B", glow: "rgba(95,140,116,0.5)",   label: "Effervescent", emoji: "✨" },
  dessert:   { color: "#CC8630", dot: "#C47A22", glow: "rgba(204,134,48,0.45)",  label: "Liquoreux",    emoji: "🍯" },
};
// Texte à la couleur d'un vin : rapproché de la couleur de texte du thème, pour
// qu'un blanc reste lisible sur fond clair et un rouge sur fond sombre
const inkOf = (t) => `color-mix(in srgb, ${t.color} 68%, var(--mm-text, var(--cream, #EDE0CC)))`;
// Étiquettes des bouteilles 3D : teintes propres, indépendantes de l'interface
const LABEL_INK = { red: "#C0392B", white: "#D4AC0D", rose: "#E8607A", sparkling: "#2E5C3B", dessert: "#C47820" };

const EVENT_TYPES = [
  { v: "",              l: "— Non défini —",   emoji: "" },
  { v: "no_touch",      l: "Ne pas toucher",   emoji: "🚫" },
  { v: "keep",          l: "À garder",         emoji: "📦" },
  { v: "special",       l: "Grande occasion",  emoji: "🎉" },
  { v: "small_occasion",l: "Petite Occasion",   emoji: "🥂" },
  { v: "table",         l: "Vin de table",     emoji: "🍽️" },
];
const EVENT_LABEL = Object.fromEntries(EVENT_TYPES.map(e => [e.v, e]));

// ── Provenance : d'où vient la bouteille ──────────────────────────────
// Liste fermée, pour que filtres et statistiques soient possibles ; le détail
// (enseigne, caviste, foire…) est saisi en texte libre à côté.
// Le cas « Cadeau » ne crée PAS de nouvelle clé : il écrit dans gifted_by, qui
// existe depuis la 7.0 — une seule vérité pour le nom du donateur.
const PROVENANCE_TYPES = [
  { v: "",         l: "— Non définie —",            emoji: "",   ask: "",                           eg: "" },
  { v: "store",    l: "Grande surface",             emoji: "🏬", ask: "Quelle enseigne ?",           eg: "Leclerc Mérignac" },
  { v: "caviste",  l: "Caviste",                    emoji: "🍇", ask: "Quel caviste ?",              eg: "Caves du Marché" },
  { v: "domaine",  l: "Propriété / domaine",        emoji: "🏰", ask: "Acheté sur place, à qui ?",   eg: "Château Saint Ahon" },
  { v: "foire",    l: "Foire aux vins",             emoji: "🎪", ask: "Quelle foire, quelle année ?",eg: "Foire Leclerc 2025" },
  { v: "online",   l: "En ligne / box",             emoji: "🌐", ask: "Quel site ?",                 eg: "Vinatis" },
  { v: "gift",     l: "Cadeau",                     emoji: "🎁", ask: "Qui vous a offert cette bouteille ?", eg: "" },
  { v: "heritage", l: "Héritage / cave familiale",  emoji: "📜", ask: "De qui ?",                    eg: "Cave de mon grand-père" },
  { v: "other",    l: "Autre",                      emoji: "❓", ask: "Préciser",                     eg: "" },
];
const PROVENANCE_LABEL = Object.fromEntries(PROVENANCE_TYPES.map(p => [p.v, p]));

// ── Carte des vins (v7.5.0) ─────────────────────────────────────────────────
// Les contours arrivent en TopoJSON (latitude/longitude), pas en chemins SVG
// déjà projetés : les punaises des châteaux, elles, viennent de la bibliothèque
// Gemini à l'exécution. Contours et punaises passent donc par la MÊME
// projection, ce qui rend tout décalage entre les deux structurellement
// impossible — et permet de zoomer sur un pays sans second jeu de données.
const MAP_GEO_URL = "/millesime/millesime-geo.json";

// Projection Natural Earth 1 (Tom Patterson, 2007) : le compromis retenu par
// les atlas modernes. Contrairement à Mercator, le Groenland n'y fait pas la
// taille de l'Afrique — ce qui compte quand on compare des surfaces de pays.
function mmNE1(lonDeg, latDeg) {
  const l = (lonDeg * Math.PI) / 180, p = (latDeg * Math.PI) / 180;
  const p2 = p * p, p4 = p2 * p2;
  return [
    l * (0.8707 - 0.131979 * p2 + p4 * (-0.013791 + p4 * (0.003971 * p2 - 0.001529 * p4))),
    p * (1.007226 + p2 * (0.015085 + p4 * (-0.044475 + 0.028874 * p2 - 0.005916 * p4))),
  ];
}

// Décode un TopoJSON en anneaux de coordonnées géographiques.
// Les arcs sont encodés en delta et partagés entre pays voisins : la frontière
// franco-espagnole n'est stockée qu'une fois. C'est ce qui permet de tenir
// 240 pays au 1:50 000 000 dans un fichier raisonnable.
function mmTopoDecode(topo, objectName) {
  const obj = topo?.objects?.[objectName];
  if (!obj || !Array.isArray(topo.arcs)) return [];
  const t = topo.transform;
  const arcs = topo.arcs.map((arc) => {
    let x = 0, y = 0;
    return arc.map((d) => {
      x += d[0]; y += d[1];
      return t ? [x * t.scale[0] + t.translate[0], y * t.scale[1] + t.translate[1]]
               : [d[0], d[1]];
    });
  });
  const stitch = (idxs) => {
    const pts = [];
    for (const i of idxs) {
      const a = i < 0 ? arcs[~i].slice().reverse() : arcs[i];
      if (!a) continue;
      for (let k = pts.length ? 1 : 0; k < a.length; k++) pts.push(a[k]);
    }
    return pts;
  };
  const out = [];
  for (const g of (obj.geometries || [])) {
    let rings = [];
    if (g.type === "Polygon") rings = (g.arcs || []).map(stitch);
    else if (g.type === "MultiPolygon") for (const poly of (g.arcs || [])) rings.push(...poly.map(stitch));
    if (!rings.length) continue;
    const p = g.properties || {};
    out.push({ id: String(g.id ?? ""), en: p.n || "", fr: p.f || "", a2: p.a || "", rings });
  }
  return out;
}

// Drapeau emoji à partir du code ISO alpha-2 : les deux lettres deviennent les
// « indicateurs régionaux » Unicode, que le système rend en drapeau.
function mmFlag(a2) {
  if (!a2 || a2.length !== 2) return "";
  return String.fromCodePoint(
    0x1F1E6 + a2.charCodeAt(0) - 65,
    0x1F1E6 + a2.charCodeAt(1) - 65,
  );
}

// Rectangle englobant, en coordonnées projetées.
function mmBounds(features) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const f of features) {
    for (const ring of f.rings) {
      for (const pt of ring) {
        const [x, y] = mmNE1(pt[0], pt[1]);
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return { x0, y0, x1, y1 };
}

// Bornes du territoire PRINCIPAL d'un pays. Natural Earth range la Guadeloupe,
// la Guyane, La Réunion et Mayotte dans « France » : cadrer sur l'ensemble des
// anneaux donne une carte du quart du globe au lieu d'une carte de France.
// On part de l'anneau de plus grande surface, puis on rapatrie ceux qui
// gravitent autour — la Corse reste avec la France, la Sicile avec l'Italie,
// la Tasmanie avec l'Australie, mais la Polynésie est laissée de côté.
function mmMainBounds(feature) {
  const rings = [];
  for (const ring of feature.rings) {
    if (ring.length < 4) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, a = 0;
    let px = null, py = null;
    for (const pt of ring) {
      const [x, y] = mmNE1(pt[0], pt[1]);
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (px !== null) a += px * y - x * py;
      px = x; py = y;
    }
    rings.push({ x0, y0, x1, y1, a: Math.abs(a) / 2 });
  }
  if (!rings.length) return mmBounds([feature]);
  rings.sort((p, q) => q.a - p.a);
  let b = { x0: rings[0].x0, y0: rings[0].y0, x1: rings[0].x1, y1: rings[0].y1 };
  // Deux passes : la seconde rattrape un satellite accroché à un satellite.
  for (let pass = 0; pass < 2; pass++) {
    const mx = (b.x1 - b.x0) * 0.4, my = (b.y1 - b.y0) * 0.4;
    for (const r of rings) {
      if (r.x1 < b.x0 - mx || r.x0 > b.x1 + mx || r.y1 < b.y0 - my || r.y0 > b.y1 + my) continue;
      b = { x0: Math.min(b.x0, r.x0), y0: Math.min(b.y0, r.y0),
            x1: Math.max(b.x1, r.x1), y1: Math.max(b.y1, r.y1) };
    }
  }
  return b;
}

// Cadre la projection sur un rectangle donné, façon fitExtent.
// Renvoie un objet qui sait placer une coordonnée géographique en pixels.
function mmFit(bounds, w, h, pad) {
  const bw = Math.max(bounds.x1 - bounds.x0, 1e-9);
  const bh = Math.max(bounds.y1 - bounds.y0, 1e-9);
  const k = Math.min((w - 2 * pad) / bw, (h - 2 * pad) / bh);
  const tx = w / 2 - k * (bounds.x0 + bounds.x1) / 2;
  // L'axe y de l'écran descend, celui de la projection monte : on l'inverse ici,
  // une seule fois, plutôt que dans chaque appelant.
  const ty = h / 2 + k * (bounds.y0 + bounds.y1) / 2;
  return {
    k, tx, ty, w, h,
    pt(lon, lat) {
      const r = mmNE1(lon, lat);
      return [this.tx + this.k * r[0], this.ty - this.k * r[1]];
    },
  };
}

// Chemin SVG d'un jeu d'anneaux. Les points trop rapprochés à l'écran sont
// sautés : au niveau mondial, un pays peut porter 4 000 points dont 95 % se
// superposent au pixel près, et c'est ce qui fait ramer la vue, pas le nombre
// de pays.
function mmPath(rings, proj, minStep) {
  const step = minStep == null ? 0.45 : minStep;
  const out = [];
  for (const ring of rings) {
    if (ring.length < 4) continue;
    let d = "", px = 0, py = 0, n = 0;
    for (let i = 0; i < ring.length; i++) {
      const [x, y] = proj.pt(ring[i][0], ring[i][1]);
      if (n === 0) { d = "M" + x.toFixed(1) + " " + y.toFixed(1); px = x; py = y; n = 1; continue; }
      if (i < ring.length - 1 && Math.abs(x - px) < step && Math.abs(y - py) < step) continue;
      d += "L" + x.toFixed(1) + " " + y.toFixed(1);
      px = x; py = y; n++;
    }
    if (n >= 3) out.push(d + "Z");
  }
  return out.join("");
}

// Graticule : un méridien tous les 20°, un parallèle tous les 20°. Dessiné à la
// volée, il ne pèse rien dans le fichier livré.
function mmGraticule(proj) {
  const seg = [];
  for (let lon = -180; lon <= 180; lon += 20) {
    const pts = [];
    for (let lat = -85; lat <= 85; lat += 5) pts.push(proj.pt(lon, lat));
    seg.push("M" + pts.map((p) => p[0].toFixed(1) + " " + p[1].toFixed(1)).join("L"));
  }
  for (let lat = -80; lat <= 80; lat += 20) {
    const pts = [];
    for (let lon = -180; lon <= 180; lon += 5) pts.push(proj.pt(lon, lat));
    seg.push("M" + pts.map((p) => p[0].toFixed(1) + " " + p[1].toFixed(1)).join("L"));
  }
  return seg.join("");
}

// Contour du globe dans la projection : le cadre extérieur de la carte.
function mmSpherePath(proj) {
  const pts = [];
  for (let lat = -90; lat <= 90; lat += 2) pts.push(proj.pt(-180, lat));
  for (let lat = 90; lat >= -90; lat -= 2) pts.push(proj.pt(180, lat));
  return "M" + pts.map((p) => p[0].toFixed(1) + " " + p[1].toFixed(1)).join("L") + "Z";
}

// Placement des étiquettes d'appellation. Dans le Médoc, les appellations sont
// à quelques kilomètres les unes des autres : posées toutes à droite de leur
// punaise, les étiquettes se chevauchent et passent sur les punaises voisines.
// On essaie quatre positions par étiquette, dans l'ordre, et on garde la
// première qui ne heurte ni une étiquette déjà posée ni une punaise.
function mmPlaceLabels(pins, W, H) {
  const CH = 5.7, LH = 13;              // largeur d'un caractère, hauteur de ligne
  const placed = [];
  const hits = (box) => {
    for (const b of placed) {
      if (box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0) return true;
    }
    for (const p of pins) {
      if (p === box.pin) continue;
      if (box.x0 < p.x + p.r && box.x1 > p.x - p.r &&
          box.y0 < p.y + p.r && box.y1 > p.y - p.r) return true;
    }
    return false;
  };
  const out = [];
  for (const pin of pins) {
    const w = pin.label.length * CH;
    const cands = [
      { anchor: "start",  x: pin.x + pin.r + 5, y: pin.y + 4, x0: pin.x + pin.r + 5, x1: pin.x + pin.r + 5 + w },
      { anchor: "end",    x: pin.x - pin.r - 5, y: pin.y + 4, x0: pin.x - pin.r - 5 - w, x1: pin.x - pin.r - 5 },
      { anchor: "middle", x: pin.x, y: pin.y + pin.r + LH, x0: pin.x - w / 2, x1: pin.x + w / 2 },
      { anchor: "middle", x: pin.x, y: pin.y - pin.r - 6, x0: pin.x - w / 2, x1: pin.x + w / 2 },
    ];
    let chosen = null;
    for (const c of cands) {
      const box = { pin, x0: c.x0, x1: c.x1, y0: c.y - LH * 0.78, y1: c.y + LH * 0.3 };
      if (box.x0 < 2 || box.x1 > W - 2 || box.y0 < 2 || box.y1 > H - 2) continue;
      if (hits(box)) continue;
      chosen = c; placed.push(box); break;
    }
    // Aucune position libre : on la pose à droite quand même, mais la plus
    // petite appellation cède le pas — mieux vaut une étiquette un peu serrée
    // qu'une appellation anonyme.
    out.push({ pin, lab: chosen || cands[0] });
  }
  return out;
}

// ── Casier en X (v7.6.0) ────────────────────────────────────────────────────
// Un cube barré d'une croix : quatre compartiments triangulaires où les
// bouteilles sont empilées en pyramide et vues par le bout. Il n'y a donc ni
// colonne ni étagère — la capacité de chaque triangle est saisie, parce
// qu'elle dépend du meuble et que les triangles du haut et du bas n'en
// tiennent pas autant que ceux des côtés.
const X_TRIANGLES = [
  { key: "haut",   label: "triangle haut" },
  { key: "droite", label: "triangle droite" },
  { key: "bas",    label: "triangle bas" },
  { key: "gauche", label: "triangle gauche" },
];

// ── Casier en X : géométrie relevée sur photo ─────────────────────────────
//
// Un cube barré d'une croix, c'est QUATRE FOIS LE MÊME TRIANGLE, tourné d'un
// quart de tour. Dans chacun, les bouteilles forment une PYRAMIDE dont la base
// est contre la paroi extérieure : n contre la paroi, puis n-1, puis n-2, et
// ainsi jusqu'à une seule dans la pointe, au centre du X. Le cube tient donc
// 4·n(n+1)/2 bouteilles — 4, 12, 24, 40, 60, 84 : les tailles du commerce.
//
// Le réseau n'est pas hexagonal, il est à 45°, aligné sur les bras du X : une
// bouteille se cale dans le V formé par les deux du dessous et les touche,
// mais elle ne touche PAS ses voisines du même rang. Mesuré sur un casier
// plein : diamètre 13,2 % du côté, entraxe 18,6 % dans un rang, 9,3 % entre
// deux rangs, décalage d'un rang sur l'autre 9,3 % — soit exactement 2R√2 le
// long d'un rang et R√2 d'un rang au suivant.
//
// Et la pile tombe. Chaque pyramide glisse vers le bas jusqu'à se coincer : en
// bas elle repose sur le plancher, en haut elle décroche de la paroi et vient
// se bloquer entre les deux obliques, sur les côtés elle se plaque contre la
// paroi et descend jusqu'à toucher l'oblique inférieure. Pyramide et
// compartiment étant deux triangles semblables, le blocage est franc : les
// trois côtés portent en même temps.
//
// Repère : carré 0–100, y vers le bas, centre du X en (50,50).

const MM_X_MIN = 1, MM_X_MAX = 6;
const mmXPer   = (n) => (n * (n + 1)) / 2;          // par compartiment
const mmXTotal = (n) => 4 * mmXPer(n);              // par cube
const mmXSize  = (n) => Math.max(MM_X_MIN, Math.min(MM_X_MAX, parseInt(n, 10) || 3));

// Le jeu d'un vrai casier : la pyramide n'est pas tangente aux obliques, il
// reste de l'air. 0,90 relevé sur deux casiers — ⌀ 23 % du côté pour un cube
// de 12, ⌀ 13,2 % pour un cube de 40.
const MM_X_FIT = 0.90;
const mmXRadius = (n) => (MM_X_FIT * 50) / (1 + mmXSize(n) * Math.SQRT2);

// Une bouteille ne tient que si quelque chose la porte. Équilibre : le poids,
// dirigé vers le bas, doit pouvoir être repris par les appuis — autrement dit
// (0,-1) doit appartenir au cône des normales de contact.
function mmXTenue(normales) {
  if (!normales.length) return false;
  const a = normales.map(([x, y]) => Math.atan2(y, x)).sort((u, v) => u - v);
  // Plus grand secteur libre entre deux normales consécutives.
  let vide = 2 * Math.PI - (a[a.length - 1] - a[0]), i0 = a.length - 1;
  for (let i = 1; i < a.length; i++) {
    const d = a[i] - a[i - 1];
    if (d > vide) { vide = d; i0 = i - 1; }
  }
  if (vide <= Math.PI + 1e-9) return true;        // les appuis encerclent : rien ne bouge
  const deb = a[(i0 + 1) % a.length], fin = a[i0];
  const tour = (v) => { let w = v - deb; while (w < -1e-9) w += 2 * Math.PI; return w; };
  return tour(-Math.PI / 2) <= tour(fin) + 1e-9;  // -π/2 : la poussée qui annule le poids
}

// Les quatre montants du losange (v7.6.2) : ils relient les milieux des côtés.
// Droites x+y=50, x−y=50, x+y=150, y−x=50 — à l'intérieur du cube, chacune se
// confond avec son montant, on peut donc les traiter comme des droites.
const MM_LOSANGE_LIGNES = [
  { n: [Math.SQRT1_2, Math.SQRT1_2], c: 50 * Math.SQRT1_2 },     // x + y = 50
  { n: [Math.SQRT1_2, -Math.SQRT1_2], c: 50 * Math.SQRT1_2 },    // x − y = 50
  { n: [Math.SQRT1_2, Math.SQRT1_2], c: 150 * Math.SQRT1_2 },    // x + y = 150
  { n: [-Math.SQRT1_2, Math.SQRT1_2], c: 50 * Math.SQRT1_2 },    // y − x = 50
];

// Appuis d'une bouteille : les parois du cube, les deux obliques du X, les
// montants du losange s'il y en a, et les bouteilles déjà posées.
function mmXAppuis(c, posees, R, losange = false) {
  const t = 0.08 * R, out = [];
  if (Math.abs(100 - c.y - R) < t) out.push([0, -1]);              // plancher
  if (Math.abs(c.y - R) < t)       out.push([0, 1]);               // plafond
  if (Math.abs(c.x - R) < t)       out.push([1, 0]);               // paroi gauche
  if (Math.abs(100 - c.x - R) < t) out.push([-1, 0]);              // paroi droite
  const k = Math.SQRT1_2;
  const d1 = (c.y - c.x) * k;                                      // oblique y = x
  if (Math.abs(Math.abs(d1) - R) < t) out.push(d1 > 0 ? [-k, k] : [k, -k]);
  const d2 = (c.x + c.y - 100) * k;                                // oblique y = 100 - x
  if (Math.abs(Math.abs(d2) - R) < t) out.push(d2 > 0 ? [k, k] : [-k, -k]);
  if (losange) {
    for (const L of MM_LOSANGE_LIGNES) {
      const d = c.x * L.n[0] + c.y * L.n[1] - L.c;   // distance signée au montant
      if (Math.abs(Math.abs(d) - R) < t) out.push(d > 0 ? [L.n[0], L.n[1]] : [-L.n[0], -L.n[1]]);
    }
  }
  for (const o of posees) {
    const dx = c.x - o.x, dy = c.y - o.y, d = Math.hypot(dx, dy);
    if (Math.abs(d - 2 * R) < t) out.push([dx / d, dy / d]);
  }
  return out;
}

// Ordre de remplissage d'un compartiment. On range comme on rangerait le vrai
// casier : à chaque fois la place la plus basse où la bouteille tient déjà,
// posée sur les parois ou sur celles qui sont là. Jamais une bouteille en
// l'air avec un trou dessous — surtout dans les compartiments latéraux, où
// deux places d'un même rang sont écartées de 2R√2 et ne se touchent pas.
function mmXChute(pts, R, losange = false) {
  const reste = pts.slice(), posees = [];
  while (reste.length) {
    let best = -1;
    for (let i = 0; i < reste.length; i++) {
      const c = reste[i];
      if (!mmXTenue(mmXAppuis(c, posees, R, losange))) continue;
      const b = best < 0 ? null : reste[best];
      if (!b || c.y > b.y + 1e-6 || (Math.abs(c.y - b.y) < 1e-6 && c.x < b.x)) best = i;
    }
    if (best < 0) break;                          // garde-fou : jamais de blocage
    posees.push(reste.splice(best, 1)[0]);
  }
  return posees.concat(reste);
}

// Les T(n) emplacements d'un compartiment, dans l'ordre où on les remplit.
// 0 = haut, 1 = droite, 2 = bas, 3 = gauche.
const _mmXCache = new Map();
function mmXPack(triangle, n) {
  const cle = triangle + ":" + mmXSize(n);
  if (_mmXCache.has(cle)) return _mmXCache.get(cle);
  const out = mmXChute(mmXPlaces(triangle, n), mmXRadius(n));
  _mmXCache.set(cle, out);
  return out;
}

// Les mêmes places, en géométrie pure : rang par rang depuis la paroi.
function mmXPlaces(triangle, n) {
  const sz = mmXSize(n);
  return mmXPlacesH(triangle, sz, mmXRadius(sz), 50, 0, 0);
}

// Pyramide de `sz` rangs dans un triangle rectangle isocèle dont l'hypoténuse
// (longueur 2H) est contre une paroi du cube. Le cube en X en est le cas H=50 ;
// le losange en a huit petits, H=25, décalés de (ox, oy). Le rayon est fourni :
// dans un cube, toutes les bouteilles ont la même taille, et c'est le plus
// petit compartiment qui la fixe.
function mmXPlacesH(triangle, sz, R, H, ox, oy) {
  const p = R * Math.SQRT2;                 // pas du réseau, le long des obliques
  // Où la pile s'arrête de tomber : enfoncement du premier rang depuis sa
  // paroi, et glissement le long de celle-ci.
  const d0 = triangle === 0 ? H - sz * p : R;
  const jeu = H - R - sz * p;
  const slide = triangle === 1 ? jeu : triangle === 3 ? -jeu : 0;
  const out = [];
  for (let i = 0; i < sz; i++) {
    const d = d0 + i * p, m = sz - i;       // m bouteilles dans ce rang
    for (let j = 0; j < m; j++) {
      const u = (j - (m - 1) / 2) * 2 * p + slide;
      if (triangle === 0)      out.push({ x: ox + H + u,     y: oy + d,         r: R });
      else if (triangle === 1) out.push({ x: ox + 2 * H - d, y: oy + H + u,     r: R });
      else if (triangle === 2) out.push({ x: ox + H - u,     y: oy + 2 * H - d, r: R });
      else                     out.push({ x: ox + d,         y: oy + H - u,     r: R });
    }
  }
  return out;
}

// ── Cube en X à losange (v7.6.2) ─────────────────────────────────────────────
//
// Demandé par gerardsamara : le cube en X auquel on ajoute quatre montants qui
// relient les milieux des côtés. Ils dessinent un losange au centre ; la croix
// le coupe en QUATRE PETITS CARRÉS posés en pointe, et il reste HUIT PETITS
// TRIANGLES contre les parois — douze compartiments.
//
// Rien de nouveau dans la physique : les montants du losange sont parallèles
// aux bras du X, donc tout tombe sur le même réseau à 45° que le cube en X.
//   - Un petit carré a un coin en bas : ses bouteilles s'y calent en k × k,
//     comme dans un V. Le carré du bas repose sur le milieu du plancher, celui
//     du haut sur le croisement du X, ceux des côtés sur un sommet du losange.
//   - Un petit triangle est un triangle du cube en X à demi-échelle (H = 25) :
//     même pyramide, mêmes règles de chute.
// La taille se choisit comme pour le cube en X : k bouteilles par côté d'un
// petit carré. Avec le même jeu de 0,90, un petit triangle tient alors k−1
// rangs. Le cube tient 4k² + 8·(k−1)k/2 bouteilles : 4, 24, 60, 112.
const MM_LOSANGE_MIN = 1, MM_LOSANGE_MAX = 4;
const mmLosangeSize  = (k) => Math.max(MM_LOSANGE_MIN, Math.min(MM_LOSANGE_MAX, parseInt(k, 10) || 2));
const mmLosangeTri   = (k) => mmLosangeSize(k) - 1;                       // rangs d'un petit triangle
const mmLosangeTotal = (k) => { const s = mmLosangeSize(k), t = s - 1; return 4 * s * s + 8 * (t * (t + 1)) / 2; };
// Côté d'un petit carré : la moitié du côté du losange, soit 25·√2.
const mmLosangeRadius = (k) => (MM_X_FIT * 25 * Math.SQRT2) / (2 * mmLosangeSize(k));

// Compartiments, dans l'ordre où ils sont numérotés : les quatre carrés (haut,
// droite, bas, gauche, comme le cube en X), puis les huit triangles dans le sens
// des aiguilles d'une montre en partant du coin haut gauche.
const LOSANGE_CELLS = [
  { key: "c-haut",   label: "losange haut",         carre: [50, 50] },
  { key: "c-droite", label: "losange droit",        carre: [75, 75] },
  { key: "c-bas",    label: "losange bas",          carre: [50, 100] },
  { key: "c-gauche", label: "losange gauche",       carre: [25, 75] },
  { key: "t-hg",     label: "triangle haut gauche", tri: 0, o: [0, 0] },
  { key: "t-hd",     label: "triangle haut droit",  tri: 0, o: [50, 0] },
  { key: "t-dh",     label: "triangle droit haut",  tri: 1, o: [50, 0] },
  { key: "t-db",     label: "triangle droit bas",   tri: 1, o: [50, 50] },
  { key: "t-bd",     label: "triangle bas droit",   tri: 2, o: [50, 50] },
  { key: "t-bg",     label: "triangle bas gauche",  tri: 2, o: [0, 50] },
  { key: "t-gb",     label: "triangle gauche bas",  tri: 3, o: [0, 50] },
  { key: "t-gh",     label: "triangle gauche haut", tri: 3, o: [0, 0] },
];

// Places d'un petit carré dont le coin bas est (bx, by) : grille k × k alignée
// sur les montants, la première bouteille au fond du V.
function mmLosangeCarre(bx, by, k, R) {
  const e1 = [-Math.SQRT1_2, -Math.SQRT1_2], e2 = [Math.SQRT1_2, -Math.SQRT1_2];
  const out = [];
  for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) {
    out.push({
      x: bx + 2 * R * (i * e1[0] + j * e2[0]),
      y: by - R * Math.SQRT2 + 2 * R * (i * e1[1] + j * e2[1]),
      r: R,
    });
  }
  return out;
}

// Toutes les places du cube à losange, compartiment par compartiment, chacun
// dans son ordre de remplissage (gravité). Renvoie aussi la taille de chaque
// compartiment, pour la numérotation.
const _mmLosangeCache = new Map();
function mmLosangePack(k) {
  const s = mmLosangeSize(k);
  if (_mmLosangeCache.has(s)) return _mmLosangeCache.get(s);
  const R = mmLosangeRadius(s), nt = mmLosangeTri(s);
  const cells = LOSANGE_CELLS.map((cell) => {
    const pts = cell.carre
      ? mmLosangeCarre(cell.carre[0], cell.carre[1], s, R)
      : (nt > 0 ? mmXPlacesH(cell.tri, nt, R, 25, cell.o[0], cell.o[1]) : []);
    return { ...cell, pts: mmXChute(pts, R, true) };
  });
  const out = { size: s, R, cells, pts: cells.flatMap((c, ci) => c.pts.map((p) => ({ ...p, cell: ci }))) };
  _mmLosangeCache.set(s, out);
  return out;
}

// Un cube (en X, ou en X à losange) : ses places dans l'ordre des numéros
// d'emplacement, et ses compartiments. Seul point d'entrée des vues 2D et 3D.
// Résultat partagé et en lecture seule : la carte l'interroge pour chaque
// emplacement (libellés, 2D, 3D), on ne le calcule donc qu'une fois par taille.
const _mmCubeCache = new Map();
function mmCube(layout, size) {
  const cle = layout === "x_diamond" ? "d:" + mmLosangeSize(size) : "x:" + mmXSize(size);
  if (!_mmCubeCache.has(cle)) _mmCubeCache.set(cle, mmCubeCalc(layout, size));
  return _mmCubeCache.get(cle);
}
function mmCubeCalc(layout, size) {
  if (layout === "x_diamond") {
    const L = mmLosangePack(size);
    let first = 0;
    const cells = L.cells.map((c) => { const o = { label: c.label, first, n: c.pts.length }; first += c.pts.length; return o; });
    return { variant: "diamond", R: L.R, pts: L.pts, cells };
  }
  const n = mmXSize(size), per = mmXPer(n);
  const pts = [];
  [0, 1, 2, 3].forEach((t) => mmXPack(t, n).forEach((p) => pts.push({ ...p, cell: t })));
  return { variant: "x", R: mmXRadius(n), pts,
           cells: X_TRIANGLES.map((c, t) => ({ label: c.label, first: t * per, n: per })) };
}
const mmIsCube = (layout) => layout === "x_rack" || layout === "x_diamond";

// Fusionne des géométries Three.js (position, normale, uv) en une seule (v7.6.2).
// Pour des pièces qui bougent ensemble et partagent une matière : un seul appel
// de dessin au lieu d'un par pièce. Les sources sont libérées.
function mmMergeGeos(THREE, geos) {
  const names = ["position", "normal", "uv"];
  let vCount = 0, iCount = 0;
  for (const g of geos) {
    vCount += g.attributes.position.count;
    iCount += g.index ? g.index.count : g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  for (const n of names) {
    const size = geos[0].attributes[n].itemSize;
    const arr = new Float32Array(vCount * size);
    let off = 0;
    for (const g of geos) { arr.set(g.attributes[n].array, off); off += g.attributes[n].count * size; }
    out.setAttribute(n, new THREE.BufferAttribute(arr, size));
  }
  const idx = new Uint32Array(iCount);
  let io = 0, vo = 0;
  for (const g of geos) {
    const c = g.attributes.position.count;
    if (g.index) for (let i = 0; i < g.index.count; i++) idx[io++] = g.index.array[i] + vo;
    else for (let i = 0; i < c; i++) idx[io++] = i + vo;
    vo += c;
  }
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  geos.forEach((g) => g.dispose());
  return out;
}

// Nuancier du treemap et de la carte : du bordeaux profond au grenat clair.
const MAP_RAMP = ["#7B1D2E", "#852234", "#8F273A", "#992D40", "#A23346", "#AC394C"];

// v7.6.3 — formes courantes d'un pays qui ne sont ni son nom français, ni son
// nom anglais, ni son code ISO à deux lettres (déjà reconnus d'office). Clés
// déjà normalisées : minuscules, sans accents, ponctuation → espace.
const MM_COUNTRY_ALIAS = {
  "usa": "US", "u s a": "US", "u s": "US", "united states": "US", "america": "US",
  "amerique": "US", "etats unis d amerique": "US", "etats unis": "US",
  "uk": "GB", "u k": "GB", "angleterre": "GB", "england": "GB", "ecosse": "GB",
  "scotland": "GB", "pays de galles": "GB", "wales": "GB", "grande bretagne": "GB",
  "great britain": "GB", "royaume uni": "GB",
  "tchequie": "CZ", "republique tcheque": "CZ", "czech republic": "CZ",
  "hollande": "NL", "holland": "NL", "coree": "KR", "coree du sud": "KR", "rsa": "ZA",
  "fra": "FR", "ita": "IT", "esp": "ES", "prt": "PT", "deu": "DE", "che": "CH",
  "aut": "AT", "arg": "AR", "chl": "CL", "aus": "AU", "nzl": "NZ", "zaf": "ZA",
  "gbr": "GB", "grc": "GR", "hun": "HU", "mex": "MX", "can": "CA", "lbn": "LB",
};

// Couleurs des couches de la bouteille « Répartition de la cave » : distinctes
// d'une couche à l'autre (le dégradé de rouges de la carte se confondait).
const MM_SHARE_COLS = ["#96293B", "#C8833A", "#D9B45A", "#6E8B5B", "#5A7FA0",
                       "#8A6BA8", "#B0605A", "#4F8F8A"];
const MM_SHARE_OTHER = "#7A6A5E";

// ── Bibliothèque d'accords mets/vin (locale, hors-ligne) ─────────────────────
// 2 familles (Aliments, Recettes) → catégories → plats. Pour chaque plat :
//   kw    = mots-clés cherchés dans le champ food_pairing (généré par l'IA à l'ajout)
//   types = types de vin idéaux (red/white/rose/sparkling/dessert)
//   notes = mots-clés cherchés dans les notes de dégustation (caractéristiques)
const FOOD_LIBRARY_BASE = {
  "Aliments": {
    "Poissons": {
      "Poisson blanc":         { kw:["poisson blanc","cabillaud","bar","sole","dorade","colin","merlu","poisson"], types:["white"], notes:["vif","frais","minéral"] },
      "Poisson gras / saumon": { kw:["saumon","thon","maquereau","sardine","poisson gras"], types:["white","rose"], notes:["gras","rond","fruité"] },
      "Poisson fumé":          { kw:["fumé","saumon fumé","truite fumée"], types:["white","sparkling"], notes:["vif","minéral"] },
      "Poisson en sauce":      { kw:["poisson","sauce","beurre blanc"], types:["white"], notes:["rond","gras","beurré"] },
    },
    "Fruits de mer": {
      "Huîtres":               { kw:["huître","huitre","coquillage"], types:["white","sparkling"], notes:["minéral","vif","iodé"] },
      "Crustacés (homard, crabe)": { kw:["homard","crabe","langouste","crustacé","crustace","écrevisse"], types:["white","sparkling"], notes:["rond","gras","minéral"] },
      "Crevettes / gambas":    { kw:["crevette","gambas","scampi"], types:["white","rose"], notes:["vif","frais"] },
      "Coquilles Saint-Jacques":{ kw:["saint-jacques","noix de saint-jacques","coquille"], types:["white","sparkling"], notes:["rond","beurré","minéral"] },
      "Moules":                { kw:["moule","moules"], types:["white"], notes:["vif","minéral"] },
    },
    "Fromages": {
      "Pâte dure (comté, gruyère)": { kw:["comté","gruyère","pâte dure","pâte pressée","cantal","beaufort"], types:["white","red"], notes:["rond","fruité"] },
      "Pâte molle (camembert, brie)": { kw:["camembert","brie","pâte molle","coulommiers","croûte fleurie"], types:["red","white"], notes:["souple","fruité"] },
      "Fromage bleu":          { kw:["bleu","roquefort","gorgonzola","fourme","persillé"], types:["dessert","red"], notes:["liquoreux","puissant"] },
      "Chèvre":                { kw:["chèvre","chevre","crottin"], types:["white","rose"], notes:["vif","frais","minéral"] },
      "Fromage à croûte lavée (munster)": { kw:["munster","époisses","maroilles","croûte lavée"], types:["white","dessert"], notes:["aromatique","puissant"] },
    },
    "Desserts": {
      "Dessert au chocolat":   { kw:["chocolat","fondant","mousse au chocolat","brownie"], types:["dessert","red"], notes:["liquoreux","puissant","fruité"] },
      "Tarte aux fruits":      { kw:["tarte","fruits","pomme","poire","abricot","tatin"], types:["dessert","sparkling"], notes:["liquoreux","fruité","sucré"] },
      "Pâtisserie crémeuse":   { kw:["crème","crème brûlée","flan","pâtisserie","mille-feuille"], types:["dessert"], notes:["liquoreux","sucré"] },
      "Fruits rouges":         { kw:["fruits rouges","fraise","framboise"], types:["dessert","sparkling","rose"], notes:["fruité","sucré"] },
      "Foie gras (dessert sucré)": { kw:["foie gras"], types:["dessert"], notes:["liquoreux","sucré","gras"] },
    },
    "Apéritif & entrées": {
      "Apéritif / amuse-bouches": { kw:["apéritif","aperitif","amuse-bouche","apéro","tapas"], types:["sparkling","white","rose"], notes:["vif","léger","frais"] },
      "Salade / crudités":     { kw:["salade","crudité","légumes crus","vinaigrette"], types:["white","rose"], notes:["vif","frais"] },
      "Foie gras (entrée)":    { kw:["foie gras","terrine de foie"], types:["dessert","white"], notes:["liquoreux","rond"] },
      "Soupe / velouté":       { kw:["soupe","velouté","potage"], types:["white"], notes:["rond","souple"] },
      "Quiche / tarte salée":  { kw:["quiche","tarte salée","tarte aux légumes"], types:["white","rose"], notes:["vif","rond"] },
    },
    "Végétarien & légumes": {
      "Légumes grillés":       { kw:["légumes grillés","aubergine","courgette","ratatouille","poivron"], types:["rose","red","white"], notes:["fruité","souple"] },
      "Champignons":           { kw:["champignon","cèpe","girolle","morille"], types:["red","white"], notes:["terreux","rond"] },
      "Truffe":                { kw:["truffe"], types:["red","white"], notes:["puissant","aromatique"] },
      "Plats à base d'œuf":    { kw:["œuf","oeuf","omelette","quiche"], types:["white","red"], notes:["souple","vif"] },
      "Risotto / pâtes":       { kw:["risotto","pâtes","pasta","gnocchi"], types:["white","red"], notes:["rond","fruité"] },
    },
  },
  "Recettes": {
    "Plats mijotés français": {
      "Bœuf bourguignon":      { kw:["boeuf","bœuf","bourguignon","mijoté","sauce","vin rouge"], types:["red"], notes:["corsé","charpenté"] },
      "Coq au vin":            { kw:["coq","volaille","vin rouge","sauce","mijoté"], types:["red"], notes:["corsé","fruité"] },
      "Daube provençale":      { kw:["daube","boeuf","bœuf","mijoté","provençal"], types:["red"], notes:["épicé","corsé"] },
      "Pot-au-feu":            { kw:["pot-au-feu","boeuf","bœuf","bouilli","légumes"], types:["red","white"], notes:["souple","fruité"] },
      "Blanquette de veau":    { kw:["blanquette","veau","crème","sauce blanche"], types:["white"], notes:["rond","gras","beurré"] },
      "Cassoulet":             { kw:["cassoulet","haricot","confit","saucisse"], types:["red"], notes:["corsé","rustique","puissant"] },
      "Pot-au-feu / bœuf braisé": { kw:["braisé","boeuf","bœuf","mijoté"], types:["red"], notes:["corsé"] },
    },
    "Rôtis & grillades": {
      "Magret de canard":      { kw:["magret","canard"], types:["red"], notes:["fruité","épicé","corsé"] },
      "Confit de canard":      { kw:["confit","canard"], types:["red"], notes:["corsé","fruité"] },
      "Steak frites":          { kw:["steak","frites","boeuf","bœuf","grillade"], types:["red"], notes:["tannique","fruité"] },
      "Côte de bœuf":          { kw:["côte de bœuf","boeuf","bœuf","grillade"], types:["red"], notes:["tannique","puissant"] },
      "Gigot d'agneau":        { kw:["gigot","agneau"], types:["red"], notes:["tannique","épicé"] },
      "Poulet rôti":           { kw:["poulet","rôti","volaille"], types:["white","red"], notes:["souple","fruité"] },
      "Barbecue / grillades":  { kw:["barbecue","bbq","grillade","grillé"], types:["red","rose"], notes:["fruité","épicé"] },
    },
    "Plats régionaux & montagne": {
      "Raclette":              { kw:["raclette","fromage fondu","charcuterie"], types:["white","red"], notes:["vif","fruité"] },
      "Fondue savoyarde":      { kw:["fondue","fromage fondu"], types:["white"], notes:["vif","minéral"] },
      "Tartiflette":           { kw:["tartiflette","reblochon","pomme de terre"], types:["white","red"], notes:["vif","fruité"] },
      "Choucroute":            { kw:["choucroute","chou","saucisse","porc"], types:["white"], notes:["vif","aromatique"] },
      "Aligot":                { kw:["aligot","fromage","pomme de terre"], types:["red","white"], notes:["fruité","souple"] },
    },
    "Pâtes, pizza & gratins": {
      "Lasagnes / bolognaise": { kw:["lasagne","bolognaise","tomate","viande","pâtes"], types:["red"], notes:["fruité","souple"] },
      "Pizza":                 { kw:["pizza","tomate","mozzarella"], types:["red","rose"], notes:["fruité","souple"] },
      "Pâtes à la carbonara":  { kw:["carbonara","pâtes","crème","lard"], types:["white","red"], notes:["rond","vif"] },
      "Gratin dauphinois":     { kw:["gratin","pomme de terre","crème"], types:["white","red"], notes:["rond","souple"] },
      "Risotto":               { kw:["risotto","riz","parmesan"], types:["white"], notes:["rond","gras"] },
    },
    "Mer & iodé": {
      "Plateau de fruits de mer": { kw:["fruits de mer","huître","huitre","crustacé","coquillage"], types:["white","sparkling"], notes:["minéral","vif","iodé"] },
      "Bouillabaisse":         { kw:["bouillabaisse","poisson","soupe de poisson"], types:["white","rose"], notes:["vif","aromatique"] },
      "Moules-frites":         { kw:["moule","frites"], types:["white"], notes:["vif","minéral"] },
      "Paella":                { kw:["paella","riz","fruits de mer","safran"], types:["rose","white"], notes:["fruité","vif"] },
      "Sushi / sashimi":       { kw:["sushi","sashimi","poisson cru","riz"], types:["white","sparkling"], notes:["vif","minéral","frais"] },
    },
    "Desserts": {
      "Fondant au chocolat":   { kw:["chocolat","fondant"], types:["dessert","red"], notes:["liquoreux","puissant"] },
      "Tarte Tatin":           { kw:["tatin","pomme","tarte"], types:["dessert"], notes:["liquoreux","sucré"] },
      "Crème brûlée":          { kw:["crème brûlée","crème","vanille"], types:["dessert"], notes:["liquoreux","sucré"] },
      "Salade de fruits":      { kw:["fruits","salade de fruits"], types:["dessert","sparkling"], notes:["fruité","frais"] },
    },
  },
};

// ── Table d'ingrédients / préparations / cuisines → profil de vin ─────────────
// Sert à la RECHERCHE LIBRE : on découpe le texte saisi, on reconnaît ces mots,
// et on agrège un profil de vin idéal. Couvre des milliers de plats sans les lister.
// Chaque entrée : [ [synonymes], { types:[...], notes:[...] } ]
const PAIR_KEYWORDS = [
  // Viandes
  [["boeuf","bœuf","steak","entrecôte","bavette","rumsteck","faux-filet","tournedos","chateaubriand","onglet","hampe","araignée","paleron","picanha","rosbif"], { types:["red"], notes:["tannique","corsé","charpenté"] }],
  [["agneau","gigot","mouton","souris d'agneau","carré d'agneau","côtelette"], { types:["red"], notes:["tannique","épicé","corsé"] }],
  [["veau","escalope","osso buco","blanquette"], { types:["white","red"], notes:["rond","souple"] }],
  [["porc","échine","filet mignon","rôti de porc","travers","jambon","pluma","secreto","presa","jambonneau"], { types:["red","white","rose"], notes:["fruité","souple"] }],
  [["canard","magret","confit","cuisse de canard"], { types:["red"], notes:["fruité","épicé","corsé"] }],
  [["poulet","volaille","poule","chapon","pintade","coquelet"], { types:["white","red"], notes:["souple","fruité"] }],
  [["dinde","oie"], { types:["white","red"], notes:["rond","souple"] }],
  [["lapin"], { types:["white","red"], notes:["souple","fruité"] }],
  [["gibier","chevreuil","sanglier","biche","venaison","faisan","perdrix"], { types:["red"], notes:["puissant","épicé","corsé"] }],
  [["saucisse","merguez","chipolata","andouillette","boudin","saucisson"], { types:["red","white"], notes:["fruité","vif"] }],
  [["charcuterie","jambon","pâté","terrine","rillettes","chorizo","salami"], { types:["red","white","rose"], notes:["fruité","vif"] }],
  [["tartare","carpaccio","viande crue"], { types:["red","white"], notes:["fruité","léger"] }],
  [["bœuf bourguignon","boeuf bourguignon","daube","ragoût","pot-au-feu","braisé","mijoté","navarin","goulash"], { types:["red"], notes:["corsé","charpenté"] }],
  [["cassoulet","choucroute","potée","confit"], { types:["red","white"], notes:["corsé","rustique"] }],
  // Poissons & mer
  [["poisson","cabillaud","bar","loup","dorade","sole","colin","merlu","lieu","églefin","limande"], { types:["white"], notes:["vif","frais","minéral"] }],
  [["saumon","truite","thon","maquereau","sardine","hareng","anguille"], { types:["white","rose"], notes:["gras","rond","fruité"] }],
  [["fumé","saumon fumé","truite fumée","haddock"], { types:["white","sparkling"], notes:["vif","minéral"] }],
  [["huître","huitre","coquillage","bulot","bigorneau"], { types:["white","sparkling"], notes:["minéral","vif","iodé"] }],
  [["homard","langouste","crabe","tourteau","écrevisse","langoustine"], { types:["white","sparkling"], notes:["rond","gras","minéral"] }],
  [["crevette","gambas","scampi"], { types:["white","rose"], notes:["vif","frais"] }],
  [["saint-jacques","coquille saint-jacques","noix de saint-jacques","pétoncle"], { types:["white","sparkling"], notes:["rond","beurré","minéral"] }],
  [["moule","palourde","praire"], { types:["white"], notes:["vif","minéral"] }],
  [["calamar","calmar","poulpe","seiche","encornet"], { types:["white","rose"], notes:["vif","frais"] }],
  [["sushi","sashimi","maki","poisson cru","ceviche","tartare de poisson","poke"], { types:["white","sparkling"], notes:["vif","minéral","frais"] }],
  [["bouillabaisse","soupe de poisson","paella","fruits de mer","plateau de fruits de mer"], { types:["white","rose"], notes:["vif","aromatique"] }],
  // Fromages
  [["comté","gruyère","emmental","beaufort","cantal","pâte dure","tomme","abondance"], { types:["white","red"], notes:["rond","fruité"] }],
  [["camembert","brie","coulommiers","pâte molle","brillat-savarin"], { types:["red","white"], notes:["souple","fruité"] }],
  [["bleu","roquefort","gorgonzola","fourme","stilton","persillé"], { types:["dessert","red"], notes:["liquoreux","puissant"] }],
  [["chèvre","chevre","crottin","sainte-maure","bûche de chèvre"], { types:["white","rose"], notes:["vif","frais","minéral"] }],
  [["munster","époisses","maroilles","langres","croûte lavée","reblochon"], { types:["white","dessert"], notes:["aromatique","puissant"] }],
  [["raclette","fondue","tartiflette","fromage fondu","mont d'or"], { types:["white","red"], notes:["vif","minéral"] }],
  // Desserts & sucré
  [["chocolat","fondant","mousse au chocolat","brownie","truffe en chocolat","forêt-noire"], { types:["dessert","red"], notes:["liquoreux","puissant"] }],
  [["tarte","tatin","tarte aux pommes","tarte aux fruits","clafoutis","crumble"], { types:["dessert","sparkling"], notes:["liquoreux","fruité","sucré"] }],
  [["crème","crème brûlée","flan","panna cotta","île flottante","mille-feuille","éclair"], { types:["dessert"], notes:["liquoreux","sucré"] }],
  [["fruits rouges","fraise","framboise","cerise","myrtille"], { types:["dessert","sparkling","rose"], notes:["fruité","sucré"] }],
  [["citron","agrume","tarte au citron","lemon"], { types:["dessert","sparkling"], notes:["vif","sucré"] }],
  [["foie gras"], { types:["dessert","white"], notes:["liquoreux","rond","gras"] }],
  [["macaron","pâtisserie","gâteau","cake","biscuit"], { types:["dessert","sparkling"], notes:["sucré","fruité"] }],
  // Bases / préparations
  [["sauce","mijoté","crème","beurre blanc","velouté"], { types:["red","white"], notes:["rond","charpenté"] }],
  [["grillade","grillé","barbecue","bbq","plancha","brochette"], { types:["red","rose"], notes:["fruité","épicé"] }],
  [["rôti","roti","au four"], { types:["red","white"], notes:["souple","fruité"] }],
  [["friture","frit","tempura","beignet"], { types:["white","sparkling"], notes:["vif","frais"] }],
  [["champignon","cèpe","girolle","morille","truffe","pleurote"], { types:["red","white"], notes:["terreux","rond","puissant"] }],
  [["truffe"], { types:["red","white"], notes:["puissant","aromatique"] }],
  [["œuf","oeuf","omelette","quiche","brouillade"], { types:["white","red"], notes:["souple","vif"] }],
  [["risotto","pâtes","pasta","spaghetti","tagliatelle","gnocchi","lasagne","raviolis"], { types:["white","red"], notes:["rond","fruité"] }],
  [["pizza","focaccia"], { types:["red","rose"], notes:["fruité","souple"] }],
  [["tomate","ratatouille","sauce tomate","bolognaise"], { types:["red","rose"], notes:["fruité","souple"] }],
  [["gratin","pomme de terre","dauphinois","purée","aligot"], { types:["white","red"], notes:["rond","souple"] }],
  [["salade","crudité","vinaigrette"], { types:["white","rose"], notes:["vif","frais"] }],
  [["soupe","potage","velouté","bouillon"], { types:["white"], notes:["rond","souple"] }],
  [["légumes","aubergine","courgette","poivron","asperge","artichaut"], { types:["white","rose","red"], notes:["fruité","frais"] }],
  [["végétarien","vegan","tofu","légumineuse","lentille","pois chiche","houmous"], { types:["white","rose","red"], notes:["fruité","frais"] }],
  // Épices & cuisines du monde
  [["épicé","piment","pimenté","relevé","harissa"], { types:["rose","white"], notes:["fruité","demi-sec","frais"] }],
  [["curry","massala","masala","tikka","tandoori","indien"], { types:["white","rose"], notes:["aromatique","demi-sec","fruité"] }],
  [["thaï","thai","coco","lait de coco","citronnelle","gingembre","wok"], { types:["white","rose"], notes:["aromatique","demi-sec"] }],
  [["chinois","cantonais","aigre-doux","nem","nouilles sautées","canard laqué"], { types:["white","red"], notes:["fruité","demi-sec"] }],
  [["japonais","ramen","yakitori","teriyaki","miso"], { types:["white","sparkling"], notes:["vif","minéral"] }],
  [["sushi","maki","sashimi"], { types:["white","sparkling"], notes:["vif","minéral","frais"] }],
  [["mexicain","taco","fajita","chili","guacamole","burrito"], { types:["red","rose"], notes:["fruité","épicé"] }],
  [["libanais","mezze","taboulé","falafel","kebab"], { types:["rose","white"], notes:["vif","frais","fruité"] }],
  [["marocain","tajine","couscous","semoule","pastilla"], { types:["red","rose"], notes:["épicé","fruité"] }],
  [["italien","parmesan","mozzarella","burrata","antipasti","osso"], { types:["red","white"], notes:["fruité","souple"] }],
  [["espagnol","tapas","paella","gambas","jambon serrano"], { types:["red","rose"], notes:["fruité","épicé"] }],
  [["américain","burger","hot-dog","ribs","pulled pork","frites"], { types:["red"], notes:["fruité","corsé"] }],
  [["vietnamien","pho","bo bun","rouleau de printemps","bobun"], { types:["white","rose"], notes:["vif","frais"] }],
  [["apéritif","apéro","aperitif","amuse-bouche","tapas","chips","cacahuète","olive"], { types:["sparkling","white","rose"], notes:["vif","léger","frais"] }],
];

// ── Bibliothèque d'accords GÉNÉRÉE (~850 plats, tri alphabétique) ─────────────
// Construite par combinaison au chargement (protéines × préparations réelles,
// fromages nommés, desserts, cuisines du monde…). Les profils de vin sont
// dérivés par règles, puis la bibliothèque manuelle (FOOD_LIBRARY_BASE) est
// fusionnée — sans doublons de nom.
const FOOD_LIBRARY = (() => {
  const L = {}, seen = new Set();
  const add = (fam, cat, name, kw, types, notes) => {
    const key = name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    ((L[fam] ??= {})[cat] ??= {})[name] = { kw, types, notes };
  };
  // Accord du participe : base (-é/-i/-t) + e (fém.) + s (pluriel)
  const acc = (base, g, pl) => base + (g === "f" ? "e" : "") + (pl ? "s" : "");
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

  // — VIANDES : pièces de boucherie nommées, profil de vin par pièce —
  // Fini les combinaisons génériques « animal × cuisson » : chaque pièce réelle
  // a sa propre entrée ; la préparation n'apparaît que lorsqu'elle est canonique
  // (joue braisée, souris confite, travers caramélisés…).
  const CUT = (cat, arr) => arr.forEach(([n, kw, ty, no]) => add("Aliments", cat, n, kw, ty, no));
  CUT("Bœuf", [
    ["Côte de bœuf",              ["côte de bœuf","boeuf","grillade"],       ["red"], ["tannique","puissant"]],
    ["Entrecôte",                 ["entrecôte","boeuf","grillade"],          ["red"], ["tannique","corsé"]],
    ["Faux-filet",                ["faux-filet","boeuf","grillade"],         ["red"], ["tannique","corsé"]],
    ["Filet de bœuf",             ["filet","boeuf"],                          ["red"], ["élégant","souple"]],
    ["Tournedos",                 ["tournedos","filet","boeuf"],             ["red"], ["élégant","corsé"]],
    ["Chateaubriand",             ["chateaubriand","filet","boeuf"],         ["red"], ["élégant","puissant"]],
    ["Rumsteck",                  ["rumsteck","boeuf","grillade"],           ["red"], ["fruité","corsé"]],
    ["Bavette à l'échalote",      ["bavette","échalote","boeuf"],            ["red"], ["fruité","tannique"]],
    ["Onglet à l'échalote",       ["onglet","échalote","boeuf"],             ["red"], ["fruité","corsé"]],
    ["Hampe grillée",             ["hampe","boeuf","grillade"],              ["red"], ["fruité","corsé"]],
    ["Araignée de bœuf",          ["araignée","boeuf","grillade"],           ["red"], ["fruité","souple"]],
    ["Poire de bœuf",             ["poire","boeuf","grillade"],              ["red"], ["fruité","souple"]],
    ["Merlan de bœuf",            ["merlan","boeuf","grillade"],             ["red"], ["fruité","souple"]],
    ["Paleron braisé",            ["paleron","braisé","boeuf"],              ["red"], ["charpenté","corsé"]],
    ["Joue de bœuf braisée",      ["joue","braisé","boeuf"],                 ["red"], ["charpenté","puissant"]],
    ["Queue de bœuf en ragoût",   ["queue de bœuf","ragoût","boeuf"],        ["red"], ["charpenté","corsé"]],
    ["Jarret de bœuf mijoté",     ["jarret","mijoté","boeuf"],               ["red"], ["charpenté","corsé"]],
    ["Plat de côtes",             ["plat de côtes","boeuf","mijoté"],        ["red"], ["corsé","rustique"]],
    ["Macreuse braisée",          ["macreuse","braisé","boeuf"],             ["red"], ["charpenté","souple"]],
    ["Tartare de bœuf",           ["tartare","cru","boeuf"],                 ["red","white"], ["fruité","léger"]],
    ["Rosbif",                    ["rosbif","rôti","boeuf"],                 ["red"], ["fruité","corsé"]],
    ["Picanha grillée",           ["picanha","boeuf","grillade"],            ["red"], ["fruité","corsé"]],
    ["T-bone",                    ["t-bone","boeuf","grillade"],             ["red"], ["tannique","puissant"]],
    ["Côte de bœuf maturée",      ["maturé","côte de bœuf","boeuf"],         ["red"], ["puissant","complexe"]],
  ]);
  CUT("Veau", [
    ["Escalope de veau",          ["escalope","veau"],                        ["white","red"], ["rond","souple"]],
    ["Côte de veau",              ["côte de veau","veau"],                    ["white","red"], ["rond","souple"]],
    ["Filet mignon de veau",      ["filet mignon","veau"],                    ["white","red"], ["élégant","souple"]],
    ["Grenadin de veau",          ["grenadin","veau"],                        ["white","red"], ["rond","élégant"]],
    ["Tendron de veau",           ["tendron","veau","mijoté"],                ["white","red"], ["rond","souple"]],
    ["Quasi de veau rôti",        ["quasi","rôti","veau"],                    ["red","white"], ["souple","fruité"]],
    ["Noix de veau",              ["noix de veau","veau"],                    ["white","red"], ["rond","élégant"]],
    ["Épaule de veau confite",    ["épaule","confit","veau"],                 ["red","white"], ["souple","rond"]],
    ["Jarret de veau",            ["jarret","veau","mijoté"],                 ["white","red"], ["rond","souple"]],
  ]);
  CUT("Agneau", [
    ["Gigot d'agneau",            ["gigot","agneau"],                         ["red"], ["tannique","épicé"]],
    ["Carré d'agneau",            ["carré","agneau"],                         ["red"], ["élégant","épicé"]],
    ["Côtelettes d'agneau grillées", ["côtelette","agneau","grillade"],       ["red"], ["fruité","épicé"]],
    ["Souris d'agneau confite",   ["souris","confit","agneau"],               ["red"], ["charpenté","épicé"]],
    ["Épaule d'agneau confite",   ["épaule","confit","agneau"],               ["red"], ["charpenté","épicé"]],
    ["Selle d'agneau",            ["selle","agneau"],                         ["red"], ["élégant","corsé"]],
    ["Filet d'agneau",            ["filet","agneau"],                         ["red"], ["élégant","fruité"]],
    ["Collier d'agneau mijoté",   ["collier","mijoté","agneau"],              ["red"], ["charpenté","épicé"]],
  ]);
  CUT("Porc", [
    ["Araignée de porc",          ["araignée","porc","grillade"],             ["red","rose"], ["fruité","souple"]],
    ["Échine de porc",            ["échine","porc"],                          ["red","white"], ["fruité","souple"]],
    ["Filet mignon de porc",      ["filet mignon","porc"],                    ["white","red"], ["rond","fruité"]],
    ["Côte de porc",              ["côte de porc","porc","grillade"],         ["red","rose"], ["fruité","souple"]],
    ["Travers de porc caramélisés", ["travers","caramélisé","porc"],          ["red"], ["fruité","épicé"]],
    ["Pluma ibérique",            ["pluma","ibérique","porc"],                ["red"], ["fruité","élégant"]],
    ["Secreto ibérique",          ["secreto","ibérique","porc"],              ["red"], ["fruité","corsé"]],
    ["Presa ibérique",            ["presa","ibérique","porc"],                ["red"], ["fruité","corsé"]],
    ["Palette de porc à la diable", ["palette","diable","porc"],              ["red","white"], ["fruité","vif"]],
    ["Rôti de porc au four",      ["rôti","four","porc"],                     ["red","white"], ["fruité","souple"]],
    ["Poitrine de porc laquée",   ["poitrine","laqué","porc"],                ["red"], ["fruité","épicé"]],
    ["Jarret de porc (jambonneau)", ["jarret","jambonneau","porc"],           ["white","red"], ["vif","fruité"]],
    ["Carré de porc",             ["carré","porc"],                           ["red","white"], ["fruité","souple"]],
    ["Joue de porc confite",      ["joue","confit","porc"],                   ["red"], ["charpenté","souple"]],
    ["Cochon de lait rôti",       ["cochon de lait","rôti","porc"],           ["red","white"], ["fruité","élégant"]],
  ]);
  CUT("Volailles", [
    ["Suprême de volaille",       ["suprême","volaille","poulet"],            ["white"], ["rond","élégant"]],
    ["Cuisses de poulet rôties",  ["cuisse","rôti","poulet"],                 ["white","red"], ["souple","fruité"]],
    ["Ailes de poulet grillées",  ["aile","grillé","poulet"],                 ["red","rose"], ["fruité","souple"]],
    ["Coquelet rôti",             ["coquelet","rôti","volaille"],             ["white","red"], ["souple","fruité"]],
    ["Chapon rôti",               ["chapon","rôti","volaille"],               ["white","red"], ["rond","élégant"]],
    ["Dinde rôtie farcie",        ["dinde","farci","rôti"],                   ["white","red"], ["rond","souple"]],
    ["Aiguillettes de canard",    ["aiguillette","canard"],                   ["red"], ["fruité","souple"]],
    ["Cuisse de canard confite",  ["confit","cuisse","canard"],               ["red"], ["corsé","fruité"]],
    ["Foie gras poêlé",           ["foie gras","poêlé"],                      ["dessert","white"], ["liquoreux","rond"]],
    ["Pintade aux choux",         ["pintade","chou","volaille"],              ["red","white"], ["fruité","souple"]],
    ["Râble de lapin",            ["râble","lapin"],                          ["white","red"], ["souple","fruité"]],
  ]);
  CUT("Abats", [
    ["Ris de veau",               ["ris de veau","abats"],                    ["white","red"], ["rond","élégant"]],
    ["Rognons de veau",           ["rognon","veau","abats"],                  ["red"], ["corsé","épicé"]],
    ["Foie de veau",              ["foie de veau","abats"],                   ["red"], ["fruité","souple"]],
    ["Langue de bœuf sauce piquante", ["langue","sauce piquante","abats"],    ["red","white"], ["vif","souple"]],
    ["Gésiers confits",           ["gésier","confit","abats"],                ["red","rose"], ["fruité","corsé"]],
  ]);

  // — POISSONS : nom (genre, pluriel) × préparations —
  const FISHES = [
    ["saumon","m",0],["thon","m",0],["cabillaud","m",0],["bar","m",0],["dorade","f",0],
    ["sole","f",0],["truite","f",0],["merlu","m",0],["lieu jaune","m",0],["sardines","f",1],
    ["maquereau","m",0],["lotte","f",0],["églefin","m",0],["saint-pierre","m",0],
    ["turbot","m",0],["rouget","m",0],["colin","m",0],["raie","f",0],
  ];
  const FISH_PREPS = [
    ["grillé",1,["grillé"],["vif","frais"],null],
    ["au four",0,["four"],["frais","minéral"],null],
    ["en papillote",0,["papillote"],["frais","léger"],null],
    ["poché",1,["poché"],["léger","minéral"],null],
    ["à la plancha",0,["plancha"],["vif"],null],
    ["en tartare",0,["tartare","cru"],["vif","minéral"],["white","sparkling"]],
    ["fumé",1,["fumé"],["minéral"],["white","sparkling"]],
    ["meunière",0,["meunière","beurre"],["rond","beurré"],null],
    ["en sauce",0,["sauce","beurre blanc"],["rond","gras"],null],
    ["en croûte de sel",0,["croûte de sel","four"],["minéral"],null],
  ];
  for (const [n, g, pl] of FISHES)
    for (const [p, a, pkw, pno, pty] of FISH_PREPS)
      add("Aliments", "Poissons", cap(`${n} ${a ? acc(p, g, pl) : p}`),
        ["poisson", n.split(" ")[0], ...pkw], pty || ["white"], pno);

  // — FRUITS DE MER —
  [["Huîtres nature",["huître"],["sparkling","white"],["iodé","minéral"]],
   ["Huîtres gratinées",["huître","gratiné"],["white"],["rond","iodé"]],
   ["Moules marinières",["moule"],["white"],["vif","minéral"]],
   ["Moules à la crème",["moule","crème"],["white"],["rond"]],
   ["Crevettes grillées",["crevette","grillé"],["white","rose"],["vif","frais"]],
   ["Gambas à l'ail",["gambas","ail"],["white","rose"],["vif","aromatique"]],
   ["Homard grillé",["homard"],["white","sparkling"],["rond","gras"]],
   ["Homard thermidor",["homard","crème"],["white"],["rond","beurré"]],
   ["Langouste",["langouste"],["white","sparkling"],["rond","minéral"]],
   ["Langoustines",["langoustine"],["white","sparkling"],["minéral","frais"]],
   ["Crabe / tourteau",["crabe","tourteau"],["white"],["vif","iodé"]],
   ["Saint-Jacques poêlées",["saint-jacques"],["white","sparkling"],["rond","beurré"]],
   ["Saint-Jacques gratinées",["saint-jacques","gratiné"],["white"],["rond","beurré"]],
   ["Plateau de fruits de mer",["fruits de mer","huître","crustacé"],["white","sparkling"],["iodé","minéral","vif"]],
   ["Bulots mayonnaise",["bulot"],["white"],["vif","iodé"]],
   ["Calamars frits",["calamar","frit"],["white","sparkling"],["vif","frais"]],
   ["Calamars à la romaine",["calamar","frit"],["white","rose"],["vif"]],
   ["Poulpe grillé",["poulpe","grillé"],["white","rose"],["vif","frais"]],
   ["Seiche à la plancha",["seiche","plancha"],["white","rose"],["vif"]],
   ["Palourdes farcies",["palourde","farci"],["white"],["iodé","aromatique"]],
   ["Oursins",["oursin"],["white","sparkling"],["iodé","minéral"]],
   ["Tarama et blinis",["tarama"],["white","sparkling"],["vif","frais"]],
  ].forEach(([n, kw, ty, no]) => add("Aliments", "Fruits de mer", n, kw, ty, no));

  // — FROMAGES (60 nommés, profil par famille) —
  const FROM = {
    "pâte dure":      [["white","red"],["rond","fruité"]],
    "bleu":           [["dessert","red"],["liquoreux","puissant"]],
    "pâte molle":     [["red","white"],["souple","fruité"]],
    "croûte lavée":   [["white","dessert"],["aromatique","puissant"]],
    "chèvre":         [["white","rose"],["vif","frais","minéral"]],
    "italien":        [["red","white"],["fruité","souple"]],
    "brebis":         [["red","white"],["rond","fruité"]],
  };
  const CHEESES = [
    ["Comté","pâte dure"],["Beaufort","pâte dure"],["Gruyère","pâte dure"],["Emmental","pâte dure"],
    ["Abondance","pâte dure"],["Cantal","pâte dure"],["Salers","pâte dure"],["Laguiole","pâte dure"],
    ["Tomme de Savoie","pâte dure"],["Mimolette","pâte dure"],["Morbier","pâte dure"],["Saint-Nectaire","pâte dure"],
    ["Roquefort","bleu"],["Bleu d'Auvergne","bleu"],["Fourme d'Ambert","bleu"],["Gorgonzola","bleu"],
    ["Stilton","bleu"],["Bleu de Gex","bleu"],
    ["Camembert","pâte molle"],["Brie de Meaux","pâte molle"],["Brie de Melun","pâte molle"],
    ["Coulommiers","pâte molle"],["Chaource","pâte molle"],["Neufchâtel","pâte molle"],["Brillat-Savarin","pâte molle"],
    ["Munster","croûte lavée"],["Époisses","croûte lavée"],["Maroilles","croûte lavée"],["Langres","croûte lavée"],
    ["Livarot","croûte lavée"],["Pont-l'Évêque","croûte lavée"],["Reblochon","croûte lavée"],["Vacherin Mont-d'Or","croûte lavée"],
    ["Chèvre frais","chèvre"],["Crottin de Chavignol","chèvre"],["Sainte-Maure","chèvre"],["Valençay","chèvre"],
    ["Picodon","chèvre"],["Pélardon","chèvre"],["Rocamadour","chèvre"],["Chabichou","chèvre"],
    ["Mozzarella","italien"],["Burrata","italien"],["Parmesan","italien"],["Pecorino","italien"],
    ["Manchego","brebis"],["Ossau-Iraty","brebis"],["Pérail","brebis"],["Feta","chèvre"],["Halloumi","brebis"],
  ];
  for (const [n, famC] of CHEESES) {
    const [ty, no] = FROM[famC];
    add("Aliments", "Fromages", n, [n.toLowerCase(), "fromage"], ty, no);
  }

  // — LÉGUMES × préparations —
  const VEGS = [
    ["aubergines","f",1],["courgettes","f",1],["poivrons","m",1],["tomates","f",1],["champignons","m",1],
    ["asperges","f",1],["artichauts","m",1],["poireaux","m",1],["chou-fleur","m",0],["brocolis","m",1],
    ["épinards","m",1],["potiron","m",0],["carottes","f",1],["haricots verts","m",1],["petits pois","m",1],
    ["fenouil","m",0],["betteraves","f",1],["endives","f",1],["navets","m",1],["panais","m",1],
  ];
  const VEG_PREPS = [
    ["grillé",1,["grillé"],["fruité","frais"]],
    ["rôti",1,["rôti"],["fruité"]],
    ["en gratin",0,["gratin","crème"],["rond"]],
    ["en velouté",0,["velouté","soupe"],["rond","souple"]],
    ["farci",1,["farci"],["fruité","souple"]],
    ["poêlé",1,[],["frais"]],
    ["à la vapeur",0,["vapeur"],["léger","frais"]],
    ["en purée",0,["purée"],["rond","souple"]],
  ];
  for (const [n, g, pl] of VEGS)
    for (const [p, a, pkw, pno] of VEG_PREPS)
      add("Aliments", "Légumes", cap(`${n} ${a ? acc(p, g, pl) : p}`),
        ["légume", n.split(" ")[0], ...pkw], ["white","rose","red"], pno);

  // — ŒUFS, TARTES, CHARCUTERIE, SALADES, SOUPES —
  [["Omelette nature",["œuf","omelette"]],["Omelette aux champignons",["œuf","omelette","champignon"]],
   ["Œufs brouillés",["œuf"]],["Œufs cocotte",["œuf","crème"]],["Œufs mimosa",["œuf"]],
   ["Quiche lorraine",["quiche","lard"]],["Quiche aux légumes",["quiche","légume"]],
   ["Tarte à l'oignon",["tarte","oignon"]],["Pissaladière",["oignon","anchois"]],
   ["Soufflé au fromage",["soufflé","fromage"]],["Croque-monsieur",["croque","jambon","fromage"]],
   ["Croque-madame",["croque","œuf"]],
  ].forEach(([n, kw]) => add("Aliments", "Œufs & tartes salées", n, kw, ["white","red"], ["souple","vif"]));

  [["Saucisson sec"],["Jambon de Bayonne"],["Jambon blanc"],["Chorizo"],["Coppa"],["Bresaola"],
   ["Pâté en croûte"],["Terrine de campagne"],["Rillettes"],["Boudin noir"],["Boudin blanc"],
   ["Andouillette"],["Foie gras mi-cuit"],["Jambon serrano"],
  ].forEach(([n]) => add("Aliments", "Charcuterie", n, [n.toLowerCase(), "charcuterie"],
    n.includes("Foie gras") ? ["dessert","white"] : ["red","white","rose"],
    n.includes("Foie gras") ? ["liquoreux","rond"] : ["fruité","vif"]));

  [["Salade César",["salade","poulet","parmesan"]],["Salade de chèvre chaud",["salade","chèvre"]],
   ["Salade périgourdine",["salade","gésier","foie gras"]],["Salade caprese",["tomate","mozzarella"]],
   ["Salade de quinoa",["salade","quinoa"]],["Salade de lentilles",["salade","lentille"]],
   ["Coleslaw",["chou","salade"]],["Salade landaise",["salade","canard"]],
  ].forEach(([n, kw]) => add("Aliments", "Salades", n, kw, ["white","rose"], ["vif","frais"]));

  [["Velouté de potiron",["velouté","potiron"]],["Soupe à l'oignon",["soupe","oignon","gratiné"]],
   ["Soupe de poisson",["soupe","poisson"]],["Velouté de champignons",["velouté","champignon"]],
   ["Soupe miso",["miso","soupe"]],["Gaspacho",["gaspacho","tomate","froid"]],
   ["Velouté d'asperges",["velouté","asperge"]],["Bisque de homard",["bisque","homard"]],
  ].forEach(([n, kw]) => add("Aliments", "Soupes & veloutés", n, kw, ["white"], ["rond","souple"]));

  // — GIBIER —
  [["Chevreuil rôti",["chevreuil","gibier"]],["Civet de sanglier",["sanglier","civet","gibier"]],
   ["Biche en sauce",["biche","gibier","sauce"]],["Faisan rôti",["faisan","gibier"]],
   ["Perdrix aux choux",["perdrix","chou","gibier"]],["Lièvre à la royale",["lièvre","gibier","sauce"]],
   ["Marcassin braisé",["marcassin","gibier","braisé"]],["Pigeon rôti",["pigeon"]],
   ["Caille rôtie",["caille"]],["Terrine de gibier",["gibier","terrine"]],
  ].forEach(([n, kw]) => add("Aliments", "Gibier", n, kw, ["red"], ["puissant","corsé","épicé"]));

  // — FRUITS —
  [["Fraises au sucre",["fraise"]],["Framboises fraîches",["framboise"]],["Salade de fruits frais",["fruits","salade de fruits"]],
   ["Melon",["melon"]],["Melon jambon cru",["melon","jambon"]],["Figues rôties",["figue","rôti"]],
   ["Pêches rôties",["pêche","rôti"]],["Abricots rôtis",["abricot","rôti"]],["Ananas rôti",["ananas","rôti"]],
   ["Pommes au four",["pomme","four"]],["Poires pochées au vin",["poire","poché","vin"]],
   ["Raisin frais",["raisin"]],["Mangue fraîche",["mangue"]],["Agrumes en salade",["agrume","orange","salade"]],
   ["Compote de pommes",["compote","pomme"]],
  ].forEach(([n, kw]) => add("Aliments", "Fruits", n, kw, ["dessert","sparkling","rose"], ["fruité","sucré","frais"]));

  // — APÉRITIF —
  [["Gougères",["gougère","fromage"]],["Verrines apéritives",["verrine"]],["Feuilletés apéritifs",["feuilleté"]],
   ["Olives marinées",["olive"]],["Tapenade",["tapenade","olive"]],["Planche mixte",["planche","charcuterie","fromage"]],
   ["Chips et dips",["chips"]],["Mini-quiches",["quiche"]],["Cake salé",["cake","salé"]],
   ["Bâtonnets de légumes",["légume","crudité"]],
  ].forEach(([n, kw]) => add("Aliments", "Apéritif", n, kw, ["sparkling","white","rose"], ["vif","léger","frais"]));

  // — RECETTES : listes réelles par catégorie —
  const R = (cat, arr, defT, defN) => arr.forEach((e) => {
    const [n, kw, ty, no] = Array.isArray(e) ? e : [e, null, null, null];
    add("Recettes", cat, n, kw || n.toLowerCase().split(/[\s,']+/).filter(w => w.length > 2), ty || defT, no || defN);
  });
  R("Grands classiques français", [
    "Bœuf bourguignon","Coq au vin","Blanquette de veau","Pot-au-feu","Hachis parmentier",
    "Gratin dauphinois","Cassoulet","Choucroute garnie","Tartiflette","Fondue savoyarde",
    "Fondue bourguignonne","Aligot","Truffade","Potée auvergnate","Petit salé aux lentilles",
    "Navarin d'agneau","Daube provençale","Ratatouille","Bouillabaisse","Quenelles de brochet",
    "Baeckeoffe","Flammekueche","Garbure","Poule au pot","Poulet chasseur",
    "Poulet vallée d'Auge","Lapin à la moutarde","Sole meunière","Brandade de morue","Grand aïoli",
    "Moules-frites","Coquilles Saint-Jacques à la bretonne","Œufs en meurette","Salade lyonnaise","Salade niçoise",
    "Steak frites","Entrecôte bordelaise","Magret sauce au poivre","Confit de canard pommes sarladaises","Tête de veau",
    "Paupiettes de veau","Bœuf stroganoff","Tomates farcies","Endives au jambon","Gratin de courgettes",
    "Pieds paquets","Tripes à la mode de Caen","Rognons à la moutarde","Foie de veau persillé","Pain de viande",
  ], ["red"], ["charpenté","fruité"]);
  R("Cuisine italienne", [
    ["Spaghetti carbonara",["carbonara","pâtes","lard"],["white","red"],["rond"]],
    ["Pâtes bolognaise",["bolognaise","pâtes","tomate"],["red"],["fruité"]],
    ["Penne arrabiata",["arrabiata","pâtes","piment"],["red","rose"],["fruité","épicé"]],
    ["Pâtes au pesto",["pesto","pâtes","basilic"],["white"],["vif","aromatique"]],
    ["Cacio e pepe",["pâtes","pecorino","poivre"],["white"],["vif"]],
    ["Pâtes all'amatriciana",["pâtes","tomate","lard"],["red"],["fruité"]],
    ["Spaghetti alle vongole",["pâtes","palourde"],["white"],["minéral","vif"]],
    "Lasagnes","Cannelloni","Raviolis ricotta-épinards",
    ["Gnocchis au gorgonzola",["gnocchi","gorgonzola"],["white","red"],["rond"]],
    "Risotto aux champignons","Risotto milanais","Risotto aux asperges",
    ["Risotto aux fruits de mer",["risotto","fruits de mer"],["white"],["minéral","rond"]],
    "Osso buco","Saltimbocca","Escalope milanaise",
    ["Vitello tonnato",["veau","thon"],["white"],["rond","vif"]],
    "Polenta crémeuse","Pizza margherita","Pizza quattro formaggi","Pizza napolitaine",
    "Pizza calzone","Pizza prosciutto","Pizza végétarienne","Focaccia","Bruschetta",
    "Antipasti","Carpaccio de bœuf",["Burrata tomates",["burrata","tomate"],["white","rose"],["frais"]],
    "Minestrone","Arancini","Panzanella","Involtini","Piccata de veau","Tagliata de bœuf",
  ], ["red","white"], ["fruité","souple"]);
  R("Cuisine asiatique", [
    ["Sushis saumon",["sushi","saumon"],["white","sparkling"],["vif","minéral"]],
    ["Sushis thon",["sushi","thon"],["white","sparkling"],["vif","minéral"]],
    ["Sashimi",["sashimi","cru"],["white","sparkling"],["minéral"]],
    ["Maki variés",["maki","sushi"],["white","sparkling"],["vif"]],
    ["Chirashi",["chirashi","riz","cru"],["white"],["vif","frais"]],
    ["Ramen",["ramen","bouillon","nouilles"],["white"],["souple"]],
    ["Yakitori",["yakitori","brochette"],["red","white"],["fruité"]],
    ["Tempura",["tempura","frit"],["white","sparkling"],["vif","frais"]],
    ["Saumon teriyaki",["teriyaki","saumon"],["white","rose"],["fruité","demi-sec"]],
    ["Gyozas",["gyoza","raviolis"],["white"],["vif"]],
    ["Poke bowl",["poke","cru","riz"],["white","rose"],["frais","vif"]],
    ["Pad thaï",["pad thaï","nouilles","cacahuète"],["white","rose"],["aromatique","demi-sec"]],
    ["Curry vert thaï",["curry","coco","thaï"],["white","rose"],["aromatique","demi-sec"]],
    ["Curry rouge thaï",["curry","coco","thaï"],["white","rose"],["aromatique","demi-sec"]],
    ["Soupe tom yum",["tom yum","citronnelle","épicé"],["white"],["vif","aromatique"]],
    ["Riz sauté à l'ananas",["riz","ananas"],["white","rose"],["fruité"]],
    ["Pho",["pho","bouillon","bœuf"],["white","red"],["souple"]],
    ["Bo bun",["bo bun","bœuf","nouilles"],["white","rose"],["frais","fruité"]],
    ["Nems",["nem","frit"],["white","rose"],["vif","frais"]],
    ["Rouleaux de printemps",["rouleau de printemps","frais"],["white","rose"],["frais","léger"]],
    ["Banh mi",["banh mi","sandwich"],["rose","white"],["frais"]],
    ["Porc au caramel",["porc","caramel"],["red","white"],["fruité","demi-sec"]],
    ["Canard laqué",["canard","laqué"],["red"],["fruité","épicé"]],
    ["Porc aigre-doux",["porc","aigre-doux"],["white","rose"],["fruité","demi-sec"]],
    ["Poulet général Tao",["poulet","frit","épicé"],["white","rose"],["demi-sec","fruité"]],
    ["Nouilles sautées",["nouilles","wok"],["white","red"],["fruité"]],
    ["Riz cantonais",["riz","cantonais"],["white"],["souple"]],
    ["Dim sum",["dim sum","vapeur"],["white","sparkling"],["vif"]],
    ["Mapo tofu",["tofu","épicé"],["white","rose"],["demi-sec"]],
    ["Bœuf aux oignons",["bœuf","oignon","wok"],["red"],["fruité"]],
    ["Crevettes sel et poivre",["crevette","frit"],["white","sparkling"],["vif"]],
    ["Poulet tikka masala",["tikka","curry","poulet"],["white","rose"],["aromatique","demi-sec"]],
    ["Butter chicken",["curry","poulet","crème"],["white","rose"],["rond","demi-sec"]],
    ["Curry d'agneau",["curry","agneau"],["red","rose"],["épicé","fruité"]],
    ["Dahl de lentilles",["dahl","lentille","épices"],["white","rose"],["aromatique"]],
    ["Biryani",["biryani","riz","épices"],["white","rose"],["aromatique","demi-sec"]],
    ["Poulet tandoori",["tandoori","poulet"],["rose","white"],["fruité","épicé"]],
    ["Samoussas",["samoussa","frit","épices"],["white","rose"],["vif","aromatique"]],
    ["Korma",["korma","curry","crème"],["white"],["rond","demi-sec"]],
    ["Bibimbap",["bibimbap","riz","coréen"],["white","rose"],["frais","fruité"]],
    ["Bulgogi",["bulgogi","bœuf","coréen"],["red"],["fruité"]],
    ["Poulet frit coréen",["poulet","frit","coréen"],["white","sparkling"],["vif","frais"]],
  ], ["white","rose"], ["aromatique","frais"]);
  R("Méditerranée & Orient", [
    ["Couscous royal",["couscous","semoule","merguez"],["red","rose"],["épicé","fruité"]],
    ["Couscous poulet",["couscous","poulet"],["rose","red"],["fruité"]],
    ["Couscous végétarien",["couscous","légume"],["rose","white"],["fruité","frais"]],
    ["Tajine d'agneau aux pruneaux",["tajine","agneau","pruneau"],["red"],["épicé","fruité"]],
    ["Tajine de poulet au citron confit",["tajine","poulet","citron"],["white","rose"],["aromatique","vif"]],
    ["Tajine de kefta",["tajine","kefta","bœuf"],["red","rose"],["épicé"]],
    ["Pastilla",["pastilla","volaille","amande"],["white","rose"],["aromatique","demi-sec"]],
    ["Méchoui",["méchoui","agneau"],["red"],["épicé","corsé"]],
    ["Chorba / harira",["chorba","harira","soupe"],["rose","red"],["épicé"]],
    ["Bricks à l'œuf",["brick","œuf","frit"],["white","rose"],["vif"]],
    ["Mezze libanais",["mezze","houmous","taboulé"],["rose","white"],["frais","vif"]],
    ["Falafels",["falafel","pois chiche","frit"],["rose","white"],["frais","vif"]],
    ["Chawarma",["chawarma","kebab"],["rose","red"],["fruité","épicé"]],
    ["Moussaka",["moussaka","aubergine","agneau"],["red"],["fruité","épicé"]],
    ["Gyros",["gyros","porc","grec"],["red","rose"],["fruité"]],
    ["Salade grecque",["salade","feta","olive"],["white","rose"],["frais","vif"]],
    ["Feta rôtie au miel",["feta","miel","rôti"],["white","rose"],["fruité"]],
    ["Dolmas",["dolma","riz","feuille de vigne"],["white","rose"],["frais"]],
    ["Paella valencienne",["paella","riz","poulet"],["rose","red"],["fruité"]],
    ["Paella aux fruits de mer",["paella","fruits de mer"],["rose","white"],["vif","fruité"]],
    ["Tortilla espagnole",["tortilla","œuf","pomme de terre"],["red","rose"],["fruité"]],
    ["Gambas al ajillo",["gambas","ail"],["white"],["vif","aromatique"]],
    ["Patatas bravas",["pomme de terre","épicé"],["red","rose"],["fruité"]],
    ["Pulpo a la gallega",["poulpe","paprika"],["white","rose"],["vif"]],
    ["Pan con tomate",["pain","tomate"],["rose","red"],["frais"]],
  ], ["rose","red"], ["fruité","épicé"]);
  R("Amériques", [
    ["Burger classique",["burger","bœuf"],["red"],["fruité","corsé"]],
    ["Cheeseburger",["burger","fromage"],["red"],["fruité"]],
    ["Bacon burger",["burger","bacon"],["red"],["corsé"]],
    ["Pulled pork",["porc","effiloché","barbecue"],["red"],["fruité","épicé"]],
    ["Ribs barbecue",["ribs","travers","barbecue"],["red"],["corsé","fruité"]],
    ["Brisket fumé",["bœuf","fumé","barbecue"],["red"],["corsé"]],
    ["Hot-dog",["hot-dog","saucisse"],["red","rose"],["fruité"]],
    ["Mac and cheese",["pâtes","fromage"],["white","red"],["rond"]],
    ["Poulet frit",["poulet","frit"],["white","sparkling"],["vif","frais"]],
    ["Wings barbecue",["poulet","barbecue","épicé"],["red","rose"],["fruité","épicé"]],
    ["Chili con carne",["chili","bœuf","haricot","épicé"],["red"],["épicé","fruité"]],
    ["Fajitas de poulet",["fajitas","poulet"],["rose","white"],["fruité","épicé"]],
    ["Fajitas de bœuf",["fajitas","bœuf"],["red","rose"],["fruité","épicé"]],
    ["Tacos al pastor",["tacos","porc"],["red","rose"],["épicé"]],
    ["Tacos de poisson",["tacos","poisson"],["white","rose"],["vif","frais"]],
    ["Burritos",["burrito","haricot"],["red","rose"],["fruité"]],
    ["Quesadillas",["quesadilla","fromage"],["rose","red"],["fruité"]],
    ["Enchiladas",["enchilada","épicé"],["red","rose"],["épicé"]],
    ["Guacamole et nachos",["guacamole","nachos","avocat"],["rose","white"],["frais"]],
    ["Ceviche",["ceviche","poisson","cru","citron"],["white","sparkling"],["vif","minéral"]],
    ["Empanadas",["empanada","viande"],["red","rose"],["fruité"]],
    ["Fish and chips",["poisson","frit"],["white","sparkling"],["vif","frais"]],
  ], ["red"], ["fruité"]);
  R("Europe & montagnes", [
    ["Goulash hongrois",["goulash","bœuf","paprika"],["red"],["épicé","corsé"]],
    ["Wiener schnitzel",["escalope","panée","veau"],["white","red"],["vif"]],
    ["Shepherd's pie",["hachis","agneau"],["red"],["fruité"]],
    ["Irish stew",["ragoût","agneau"],["red"],["corsé"]],
    ["Bortsch",["betterave","soupe"],["red","rose"],["fruité"]],
    ["Pierogi",["raviolis","pomme de terre"],["white"],["souple"]],
    ["Boulettes suédoises",["boulette","crème"],["red","white"],["rond"]],
    ["Raclette au fromage fumé",["raclette","fumé"],["white","red"],["vif"]],
    ["Rösti",["pomme de terre","poêlé"],["white","red"],["souple"]],
    ["Croziflette",["crozets","reblochon"],["white","red"],["vif","fruité"]],
  ], ["red","white"], ["fruité"]);
  R("Afrique & Créole", [
    ["Mafé",["mafé","cacahuète","bœuf"],["red"],["épicé","corsé"]],
    ["Thiéboudienne",["riz","poisson"],["white","rose"],["épicé"]],
    ["Poulet yassa",["yassa","poulet","citron","oignon"],["white","rose"],["vif","aromatique"]],
    ["Colombo de poulet",["colombo","poulet","épices"],["white","rose"],["aromatique","épicé"]],
    ["Rougail saucisse",["rougail","saucisse","épicé"],["red","rose"],["épicé","fruité"]],
    ["Accras de morue",["accras","morue","frit"],["white","sparkling"],["vif","frais"]],
    ["Poulet boucané",["poulet","fumé","créole"],["rose","red"],["épicé","fruité"]],
    ["Gombo",["gombo","ragoût"],["red","rose"],["épicé"]],
  ], ["rose","red"], ["épicé","fruité"]);
  // Desserts : classiques + fruits × préparations
  R("Desserts", [
    ["Fondant au chocolat",["chocolat","fondant"],["dessert","red"],["liquoreux","puissant"]],
    ["Mousse au chocolat",["chocolat","mousse"],["dessert","red"],["liquoreux"]],
    ["Profiteroles",["chocolat","chou","glace"],["dessert"],["liquoreux","sucré"]],
    ["Éclair au chocolat",["chocolat","éclair"],["dessert"],["sucré"]],
    ["Forêt-noire",["chocolat","cerise"],["dessert","red"],["liquoreux","fruité"]],
    ["Brownie",["chocolat","brownie"],["dessert","red"],["liquoreux"]],
    ["Crème brûlée",["crème brûlée","vanille"],["dessert"],["liquoreux","sucré"]],
    ["Crème caramel",["crème","caramel"],["dessert"],["sucré"]],
    ["Île flottante",["île flottante","crème"],["dessert","sparkling"],["sucré","léger"]],
    ["Riz au lait",["riz au lait"],["dessert"],["sucré"]],
    ["Panna cotta",["panna cotta","crème"],["dessert","sparkling"],["sucré","fruité"]],
    ["Flan pâtissier",["flan","vanille"],["dessert"],["sucré"]],
    ["Paris-Brest",["praliné","chou"],["dessert"],["sucré","liquoreux"]],
    ["Mille-feuille",["mille-feuille","crème"],["dessert","sparkling"],["sucré"]],
    ["Saint-Honoré",["chou","crème"],["dessert","sparkling"],["sucré"]],
    ["Opéra",["chocolat","café"],["dessert"],["liquoreux","puissant"]],
    ["Fraisier",["fraise","crème"],["dessert","sparkling"],["fruité","sucré"]],
    ["Baba au rhum",["baba","rhum"],["dessert"],["liquoreux","puissant"]],
    ["Kouign-amann",["beurre","caramel"],["dessert"],["sucré","liquoreux"]],
    ["Canelés",["canelé","rhum","vanille"],["dessert"],["sucré"]],
    ["Macarons",["macaron"],["dessert","sparkling"],["sucré","fruité"]],
    ["Tiramisu",["tiramisu","café","mascarpone"],["dessert"],["liquoreux","sucré"]],
    ["Cheesecake",["cheesecake","fromage frais"],["dessert","sparkling"],["sucré","fruité"]],
    ["Pavlova",["pavlova","meringue","fruits"],["dessert","sparkling"],["fruité","léger"]],
    ["Crêpes Suzette",["crêpe","orange","flambé"],["dessert"],["fruité","liquoreux"]],
    ["Gaufres chantilly",["gaufre","chantilly"],["dessert","sparkling"],["sucré"]],
    ["Churros",["churros","frit","sucre"],["dessert"],["sucré"]],
    ["Pain perdu",["pain perdu","caramel"],["dessert"],["sucré"]],
    ["Galette des rois",["frangipane","amande"],["dessert","sparkling"],["sucré"]],
    ["Mont-Blanc",["marron","meringue"],["dessert"],["sucré","liquoreux"]],
    ["Nougat glacé",["nougat","glacé","miel"],["dessert"],["sucré"]],
    ["Pêche Melba",["pêche","glace","framboise"],["dessert","sparkling"],["fruité"]],
    ["Poire Belle-Hélène",["poire","chocolat"],["dessert"],["fruité","liquoreux"]],
  ], ["dessert"], ["sucré"]);
  const FRUITS = ["pommes","poires","abricots","cerises","fraises","framboises","mirabelles","pêches","rhubarbe","citron"];
  for (const f of FRUITS) {
    add("Recettes", "Desserts", cap(`tarte aux ${f}`), ["tarte", f], ["dessert","sparkling"], ["fruité","sucré"]);
    add("Recettes", "Desserts", cap(`clafoutis aux ${f}`), ["clafoutis", f], ["dessert"], ["fruité","sucré"]);
    add("Recettes", "Desserts", cap(`crumble aux ${f}`), ["crumble", f], ["dessert"], ["fruité","sucré"]);
  }
  // Desserts glacés
  [["Glace vanille",["glace","vanille"]],["Glace chocolat",["glace","chocolat"]],
   ["Sorbet citron",["sorbet","citron"]],["Sorbet framboise",["sorbet","framboise"]],
   ["Banana split",["banane","glace","chocolat"]],["Coupe glacée",["glace","chantilly"]],
   ["Café gourmand",["café","mignardise"]],["Omelette norvégienne",["glace","meringue","flambé"]],
  ].forEach(([n, kw]) => add("Recettes", "Desserts", n, kw, ["dessert","sparkling"], ["sucré","fruité"]));
  // Déclinaisons transversales (curry / wok / brochettes / risotto / tajine de X)
  const DECL = [
    ["Curry de", ["crevettes","légumes","poisson","bœuf","porc"], ["curry"], ["white","rose"], ["aromatique","demi-sec"]],
    ["Wok de",   ["bœuf","poulet","crevettes","légumes","canard"], ["wok"], ["white","rose"], ["fruité","frais"]],
    ["Brochettes de", ["bœuf","poulet","agneau","crevettes","légumes","canard"], ["brochette","grillade"], ["red","rose"], ["fruité"]],
    ["Risotto aux", ["asperges vertes","cèpes","truffes","courgettes","crevettes","poireaux"], ["risotto"], ["white"], ["rond"]],
    ["Tajine de", ["légumes","bœuf","canard"], ["tajine"], ["red","rose"], ["épicé","fruité"]],
  ];
  for (const [pre, items, kw, ty, no] of DECL)
    for (const it of items)
      add("Recettes", "Déclinaisons du monde", `${pre} ${it}`, [...kw, it.split(" ")[0]], ty, no);
  // Street food & brunch
  R("Street food & brunch", [
    ["Club sandwich",["sandwich","poulet"],["white","rose"],["frais"]],
    ["Panini",["panini","fromage"],["red","rose"],["fruité"]],
    ["Wrap au poulet",["wrap","poulet"],["white","rose"],["frais"]],
    ["Bagel au saumon",["bagel","saumon"],["white","sparkling"],["vif","frais"]],
    ["Burger végétarien",["burger","végétarien"],["rose","red"],["fruité"]],
    ["Œufs Bénédicte",["œuf","hollandaise"],["white","sparkling"],["rond","vif"]],
    ["Pancakes au sirop d'érable",["pancake","sirop"],["dessert","sparkling"],["sucré"]],
    ["Avocado toast",["avocat","toast"],["white","sparkling"],["frais","vif"]],
    ["Granola et fruits",["granola","fruits","yaourt"],["sparkling","dessert"],["fruité","léger"]],
    ["Pan bagnat",["pan bagnat","thon"],["rose","white"],["frais"]],
  ], ["white","rose"], ["frais"]);
  // Occasions
  R("Occasions", [
    ["Apéritif dînatoire",["apéritif","tapas","amuse-bouche"],["sparkling","white","rose"],["vif","léger","frais"]],
    ["Brunch du dimanche",["brunch","œuf","viennoiserie"],["sparkling","white"],["léger","fruité"]],
    ["Pique-nique",["pique-nique","sandwich","salade"],["rose","white"],["frais","léger"]],
    ["Barbecue entre amis",["barbecue","grillade"],["red","rose"],["fruité","épicé"]],
    ["Dîner romantique",["gastronomique"],["sparkling","red"],["élégant","fruité"]],
    ["Repas de fête",["fête","festif","foie gras"],["sparkling","dessert","red"],["élégant","liquoreux"]],
    ["Réveillon",["réveillon","huître","foie gras"],["sparkling","white","dessert"],["élégant","minéral"]],
    ["Plateau télé",["plateau","fromage","charcuterie"],["red","white"],["fruité","souple"]],
    ["Raclette party",["raclette","fromage"],["white","red"],["vif","fruité"]],
    ["Soirée pizza",["pizza"],["red","rose"],["fruité","souple"]],
  ], ["sparkling","white"], ["vif","frais"]);

  // — Fusion de la bibliothèque manuelle (soignée), sans doublons —
  // Les anciennes catégories proches sont fusionnées dans les nouvelles.
  const CAT_MAP = { "Porc & charcuterie": "Porc", "Apéritif & entrées": "Apéritif", "Végétarien & légumes": "Légumes" };
  for (const [fam, cats] of Object.entries(FOOD_LIBRARY_BASE))
    for (const [cat, dishes] of Object.entries(cats))
      for (const [name, prof] of Object.entries(dishes)) {
        const tFam = (fam === "Aliments" && cat === "Desserts") ? "Recettes" : fam;
        add(tFam, CAT_MAP[cat] || cat, name, prof.kw, prof.types, prof.notes);
      }

  // — Tri alphabétique (fr) : catégories puis plats ; familles en ordre fixe —
  const sorted = {};
  for (const fam of Object.keys(L)) {
    sorted[fam] = {};
    for (const cat of Object.keys(L[fam]).sort((a, b) => a.localeCompare(b, "fr"))) {
      sorted[fam][cat] = {};
      for (const name of Object.keys(L[fam][cat]).sort((a, b) => a.localeCompare(b, "fr")))
        sorted[fam][cat][name] = L[fam][cat][name];
    }
  }
  return sorted;
})();
// Nombre total de plats référencés (affiché dans l'onglet Accords)
const FOOD_COUNT = Object.values(FOOD_LIBRARY)
  .reduce((a, cats) => a + Object.values(cats).reduce((b, d) => b + Object.keys(d).length, 0), 0);
// Messages d'erreur affichés à l'utilisateur selon le code retourné par le backend
const ERROR_MESSAGES = {
  quota_exceeded:      "⚠️ Quota Gemini dépassé (1 500/jour). Les résultats viennent d'Open Food Facts — ajoutez votre clé demain ou vérifiez votre quota sur aistudio.google.com.",
  invalid_key:         "🔑 Clé Gemini invalide ou expirée. Allez dans Paramètres → Appareils → Millésime → ⚙️ pour la mettre à jour.",
  service_unavailable: "🔄 Gemini temporairement indisponible. Les résultats viennent d'Open Food Facts.",
  parse_error:         "⚠️ Réponse Gemini inattendue. Réessayez ou remplissez manuellement.",
  // v7.1.5 : deux causes qui se cachaient derrière « service indisponible »
  no_model:            "🚫 Votre clé Gemini n'a accès à aucun modèle compatible. Vérifiez votre projet sur aistudio.google.com (l'API Generative Language doit être activée).",
  timeout:             "⏱️ Gemini a mis trop de temps à répondre. Réessayez — si cela persiste, réduisez la taille de la demande.",
  truncated:           "✂️ Réponse Gemini incomplète (trop longue). Réessayez, ou simplifiez la demande (moins de plats, description plus courte).",
  no_key:              "ℹ️ Résultats Open Food Facts. Configurez une clé Gemini pour obtenir notes de dégustation et accords mets-vins.",
  no_wine_found:       "📷 Aucune étiquette de vin reconnue. Assurez-vous que l'étiquette est nette et bien éclairée.",
};

const esc = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const safeUrl = url => /^https?:\/\//i.test(url ?? "") ? url : "#";
// Profils de bouteilles [rayon, hauteur] — SOURCE UNIQUE des deux vues : la 3D
// les tourne (LatheGeometry), la 2D les projette à plat (silhouette SVG).
// ── v7.1.0 : PROFILS RECALCULÉS SUR DIMENSIONS RÉELLES 75 cl ─────────────────
// Tables sources en MILLIMÈTRES (cotes CETIE/verriers), converties en unités de
// scène via K_MM. Fini le gabarit unique : chaque forme a désormais SON rayon
// et SA longueur — une flûte d'Alsace (360×⌀60, ratio 6:1) est réellement plus
// longue et plus fine qu'une champenoise (310×⌀88). L'entraxe des emplacements
// (SPACING) reste inchangé : la plus large (champenoise, 2r = 0,99) tient dans
// les 1,06 unités avec du jour.
const K_MM = 0.0113;                       // unités de scène par millimètre
const BOTTLE_MM = {
  // Bordelaise 300×⌀75 — fût droit ~62 %, épaule haute et courte (galbe validé)
  bordeaux: { H: 300, D: 75, pts: [[10,0], [2,19.3], [4,26], [7,31.7], [11,34.7], [15,36.3], [22,37.4], [46,37.5], [70,37.3], [94,37.5], [118,37.3], [142,37.5], [166,37.5], [168,37.5], [171,37.5], [174,37.5], [177,37.5], [180,37.1], [183,36.8], [186,36.2], [189,35.3], [192,34.3], [195,33], [198,31.3], [201,29.3], [204,27.1], [207,24.4], [210,21.5], [213,19], [216,17.4], [219,16.1], [222,15.4], [225,15.2], [228,15], [236,14.8], [244,14.6], [252,14.4], [262,13.8], [272,13.8], [280,13.6], [285,14.8], [289,14.8], [293,13.7], [296,13.5], [298,12.1], [300,0]] },
  // Bourguignonne 295×⌀80 — SANS épaule : fût conique, longue pente fuyante
  bourgogne: { H: 295, D: 80, pts: [[12,0], [0,24], [4,36], [9,39.5], [14,40], [130,40], [134,39.9], [138,39.8], [141,39.6], [145,39.5], [149,39.3], [153,39.1], [157,38.9], [160,38.7], [164,38.4], [168,38.2], [173,38], [177,37.5], [182,36.6], [187,35.5], [191,34.1], [196,32.4], [201,30.6], [205,28.6], [210,26.6], [215,24.6], [219,22.6], [224,20.8], [229,19.1], [233,17.7], [238,16.6], [243,15.7], [247,15.2], [252,15], [280,14.5], [285,14.3], [288,15.5], [293,15.5], [295,14.5], [295,0]] },
  // Champenoise 310×⌀88 — verre épais, piqûre profonde, pente très longue
  champagne: { H: 310, D: 88, pts: [[22,0], [0,27], [5,40], [11,43.5], [17,44], [140,44], [146,43.8], [152,43.3], [158,42.5], [164,41.4], [170,40], [175,38.4], [181,36.6], [187,34.7], [193,32.6], [199,30.5], [205,28.4], [211,26.3], [217,24.4], [223,22.6], [228,21], [234,19.6], [240,18.5], [246,17.7], [252,17.2], [258,17], [288,16.5], [293,16.5], [296,18.8], [303,19.2], [308,18.4], [310,13.5], [310,0]] },
  // Flûte d'Alsace 360×⌀60 — ratio 6:1, col et fût qui se confondent
  flute: { H: 360, D: 60, pts: [[8,0], [0,18], [4,27], [8,29.5], [12,30], [150,30], [158,29.9], [165,29.6], [172,29.1], [180,28.5], [188,27.6], [195,26.7], [202,25.6], [210,24.4], [218,23.2], [225,21.9], [232,20.6], [240,19.4], [248,18.2], [255,17.1], [262,16.2], [270,15.3], [278,14.7], [285,14.2], [292,13.9], [300,13.8], [344,13.2], [349,13], [352,14.2], [357,14.2], [360,13.3], [360,0]] },
  // Ligérienne 310×⌀73 — élancée, épaule douce intermédiaire
  loire: { H: 310, D: 73, pts: [[10,0], [0,22], [4,32], [8,35.8], [12,36.5], [170,36.5], [174,36.3], [178,35.7], [182,34.7], [186,33.3], [189,31.7], [193,29.8], [197,27.8], [201,25.7], [205,23.5], [209,21.5], [213,19.6], [216,18], [220,16.6], [224,15.6], [228,15], [232,14.8], [290,14.3], [295,14.1], [298,15.3], [305,15.3], [308,14.4], [310,14.2], [310,0]] },
  // Provençale (rosé) 300×⌀72 — fine, col allongé
  rose: { H: 300, D: 72, pts: [[9,0], [0,21], [4,31], [8,35.2], [12,36], [160,36], [164,35.7], [167,34.9], [171,33.6], [175,31.9], [179,29.8], [182,27.5], [186,25.1], [190,22.7], [193,20.4], [197,18.3], [201,16.6], [205,15.3], [208,14.5], [212,14.2], [282,13.6], [287,13.4], [290,14.6], [296,14.6], [300,13.7], [300,0]] },
};

// Métadonnées en unités de scène, calculées une fois : rayon de pose (r),
// hauteur (h), demi-longueur (half) — utilisées PARTOUT (3D, 2D, fantômes,
// positionnement, pyramide) : source unique, zéro littéral à désynchroniser.
const BOTTLE_METAS = {};
const BOTTLE_PROFILES = {};   // profils en unités [rayon, hauteur] (points du Lathe)
for (const [kind, m] of Object.entries(BOTTLE_MM)) {
  BOTTLE_PROFILES[kind] = m.pts.map(([h, r]) => [+(r * K_MM).toFixed(4), +(h * K_MM).toFixed(4)]);
  BOTTLE_METAS[kind] = {
    r:    +((m.D / 2) * K_MM).toFixed(4),
    h:    +(m.H * K_MM).toFixed(4),
    half: +((m.H * K_MM) / 2).toFixed(4),
  };
}
// Rayon de la bordelaise = référence historique (pose, pyramide, fantômes)
const BOTTLE_R = BOTTLE_METAS.bordeaux.r;
// Les profils sont DÉJÀ en unités réelles : plus aucune re-normalisation
// radiale (c'était le gabarit unique d'avant v7.1.0) — passe-plat conservé
// pour ne pas toucher les appelants.
const _normProfile = (pts) => pts;

// v7.0.2 : bordelaise par DÉFAUT pour rouges et blancs — c'est la forme la plus
// répandue et celle attendue dans une cave à dominante bordelaise. Les autres
// silhouettes restent choisies par la fiche (champ shape, détecté par Gemini ou
// manuel) ou déduites de la RÉGION via shapeKindOf ci-dessous.
const TYPE_SHAPE = { red: "bordeaux", white: "bordeaux", rose: "rose", sparkling: "champagne", dessert: "loire" };

// Déduction de la silhouette par région (v7.0.2) — appliquée UNIQUEMENT quand la
// fiche ne précise pas de forme : un bourgogne reste bourguignon, un alsace en
// flûte, un sauternes en bordelaise… Testée sur le champ region normalisé
// (minuscules sans accents). Source unique pour la 3D ET la 2D.
const REGION_SHAPES = [
  [/bourgogne|beaujolais|chablis|macon|mercurey|pommard|meursault|volnay|gevrey|nuits|beaune|rhone|chateauneuf|gigondas|vacqueyras|hermitage|cote.?rotie|cornas|crozes|saint.?joseph|condrieu/, "bourgogne"],
  [/alsace|riesling|gewurz/, "flute"],
  [/sauternes|barsac|monbazillac|loupiac|cadillac|sainte.?croix/, "bordeaux"],
  [/champagne|cremant|prosecco|cava|bulle/, "champagne"],
];
const shapeKindOf = (wine) => {
  if (wine?.shape && BOTTLE_PROFILES[wine.shape]) return wine.shape;   // choix explicite de la fiche
  if ((wine?.type || "red") === "sparkling") return "champagne";       // verre épais obligatoire
  const reg = normKey(wine?.region || "") + " " + normKey(wine?.appellation || "");
  if (reg.trim()) for (const [re, kind] of REGION_SHAPES) if (re.test(reg)) return kind;
  return TYPE_SHAPE[wine?.type || "red"] || "bordeaux";
};


// Projection à plat d'un profil 3D → silhouette SVG (viewBox 10×26) + repères
// d'habillage calculés (largeur de col/fût, haut et bas d'épaule).
const SX2D = 8.54, TOP2D = 2.55, BOT2D = 23.6;
const _shape2d = (kind) => {
  const pts = _normProfile(BOTTLE_PROFILES[kind]);
  const H = pts[pts.length - 1][1];
  const k = (BOT2D - TOP2D) / H;
  const y2 = (y) => +(BOT2D - y * k).toFixed(2);
  const body = pts.slice(1, -1);            // sans l'apex du punt ni le centre du goulot
  const maxR = Math.max(...body.map((p) => p[0]));
  const up = body.map(([r, y]) => `L${+(5 - r * SX2D).toFixed(2)},${y2(y)}`);
  const dn = [...body].reverse().map(([r, y]) => `L${+(5 + r * SX2D).toFixed(2)},${y2(y)}`);
  const d = `M${+(5 - body[0][0] * SX2D).toFixed(2)},${y2(body[0][1])} ${up.slice(1).join(" ")} ${dn.join(" ")} Z`;
  // Col = rayon minimal du goulot ; épaule : bas = dernier point au rayon max,
  // haut = premier point qui rejoint le rayon du col
  const neckR = Math.min(...body.filter(([r, y]) => y > H * 0.75 && y < H * 0.985).map((p) => p[0]));
  let iBody = 0;
  body.forEach((p, i) => { if (p[0] >= maxR * 0.96) iBody = i; });
  let iNeck = body.findIndex((p, i) => i > iBody && p[0] <= neckR * 1.18);
  if (iNeck < 0) iNeck = body.length - 2;
  return { d, nw: +(neckR * SX2D).toFixed(2), bw: +(maxR * SX2D).toFixed(2),
           shTop: y2(body[iNeck][1]), shBot: y2(body[iBody][1]) };
};
const BOTTLE_SHAPES = {};
for (const kind of Object.keys(BOTTLE_PROFILES)) BOTTLE_SHAPES[kind] = _shape2d(kind);

// Formats les plus courants : [valeur stockée, libellé affiché]
// ── Recherche dans la cave ────────────────────────────────────────────────────
// Un seul moteur pour la fenêtre 🔍, la liste des bouteilles et celle des casiers.
// Chaque mot tapé doit être trouvé quelque part dans la fiche, dans n'importe quel
// ordre ; accents, majuscules, tirets et pluriels ne comptent pas.
const _snorm = (v) => String(v ?? "").toLowerCase().replace(/œ/g, "oe").replace(/æ/g, "ae")
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/(\d),(\d)/g, "$1.$2");
const _swords = (v) => _snorm(v).match(/\d+(?:\.\d+)?|[a-z]+/g) || [];
const SEARCH_STOP = new Set(["de","du","des","d","la","le","les","l","un","une","et","en","au","aux","a","vin","vins","bouteille","bouteilles","cl","vol","s"]);
const SEARCH_ALIAS = { st: "saint", ste: "sainte", chateaux: "chateau", dom: "domaine" };
// Mots de couleur : ils visent la couleur du vin, pas « fruits rouges » dans les arômes
const SEARCH_COLOR = { rouge: "red", blanc: "white", blanche: "white", rose: "rose",
  effervescent: "sparkling", bulle: "sparkling", petillant: "sparkling", mousseux: "sparkling",
  liquoreux: "dessert", moelleux: "dessert", doux: "dessert" };
const SEARCH_SIZE_NAMES = { "37.5cl": "demi fillette", "150cl": "magnum", "300cl": "jeroboam", "450cl": "rehoboam", "600cl": "mathusalem" };

// Fiche → champs cherchables : [clé, libellé affiché, poids, texte, mots]
function searchFields(w, places) {
  const sizes = [...new Set([w.size || "75cl", ...(w.slots || []).map(s => s.size).filter(Boolean)])];
  return [
    ["name",      "Nom",           10, w.name],
    ["vintage",   "Millésime",      8, w.vintage],
    ["producer",  "Producteur",     7, w.producer],
    ["appellation","Appellation",   7, w.appellation],
    ["region",    "Région",         6, w.region],
    ["country",   "Pays",           6, w.country],
    ["grapes",    "Cépages",        6, Array.isArray(w.grapes) ? w.grapes.join(", ") : w.grapes],
    ["place",     "Emplacement",    5, places],
    ["size",      "Format",         5, sizes.map(z => `${z} ${SEARCH_SIZE_NAMES[z] || ""}`).join(" ")],
    ["alcohol",   "Degré",          4, w.alcohol > 0 ? String(w.alcohol) : ""],
    ["event",     "Occasion",       4, (EVENT_TYPES.find(e => e.v && e.v === w.event) || {}).l],
    ["gift",      "Provenance",     4, [w.gifted_by, w.provenance].filter(Boolean).join(" ")],
    ["notes",     "Notes perso",    4, typeof w.notes === "string" ? w.notes : ""],
    ["food",      "Accords",        3, w.food_pairing],
    ["tasting",   "Dégustation",    2, [w.tasting_notes, String(w.aroma_profile || "").replace(/:\d+/g, " ")].join(" ")],
  ].filter(f => f[3]).map(f => [...f, _swords(f[3])]);
}

function searchTokens(q) {
  const raw = _swords(q);
  const kept = raw.filter(t => !SEARCH_STOP.has(t));
  return (kept.length ? kept : raw).map(t => SEARCH_ALIAS[t] || t);
}
const _ssing = (t) => (t.length > 3 && /[sx]$/.test(t)) ? t.slice(0, -1) : t;

// Un mot tapé contre une fiche → { score, key, label } ou null
function searchToken(w, fields, tok, fuzzy, plain) {
  const isNum = /^\d/.test(tok), one = _ssing(tok);
  const color = plain ? null : (SEARCH_COLOR[tok] || SEARCH_COLOR[one]);
  if (color && w.type === color) return { score: 11, key: "type", label: "Couleur" };
  let best = null;
  for (const [key, label, weight, , words] of fields) {
    if (isNum && tok.length === 4 && key === "place") continue;       // une année vise le millésime, pas « Étage 7 - 2020 »
    if (color && key !== "name" && key !== "producer") continue;   // « rouge » ≠ « fruits rouges »
    for (const wd of words) {
      let m = 0;
      if (isNum) {
        // Chiffres : mot entier, sauf le millésime et le degré qu'on complète en tapant
        if (wd === tok) m = 1;
        else if ((key === "vintage" || key === "alcohol") && tok.length >= 2 && wd.startsWith(tok)) m = 0.8;
      } else if (wd === tok || _ssing(wd) === one) m = 1;
      else if (one.length >= 2 && wd.startsWith(one)) m = 0.8;
      else if (fuzzy && one.length >= 5 && !/^\d/.test(wd) && _snear(one, wd)) m = 0.4;
      if (m && (!best || m * weight > best.score)) best = { score: m * weight, key, label };
    }
  }
  return best;
}
// Une seule faute de frappe (lettre en trop, manquante, changée ou inversée),
// comparée au début du mot pour marcher pendant la saisie
function _snear(a, b) {
  const ok = (x, y) => {
    if (x === y) return true;
    let i = 0; while (i < x.length && i < y.length && x[i] === y[i]) i++;
    if (x.slice(i + 1) === y.slice(i + 1) || x.slice(i + 1) === y.slice(i) || x.slice(i) === y.slice(i + 1)) return true;
    return x[i] === y[i + 1] && x[i + 1] === y[i] && x.slice(i + 2) === y.slice(i + 2);
  };
  return a[0] === b[0] && [a.length - 1, a.length, a.length + 1].some(n => n <= b.length && ok(a, b.slice(0, n)));
}

// Recherche complète → { tokens, hits:[{wine, score, why}], fuzzy }
function searchWines(wines, q, placeOf) {
  const tokens = searchTokens(q);
  if (!tokens.length) return { tokens, hits: [], fuzzy: false };
  const prepared = wines.map(w => [w, searchFields(w, placeOf(w))]);
  // « fruits rouges » : là, c'est bien l'arôme qu'on cherche
  const plain = tokens.some(t => _ssing(t) === "fruit");
  const run = (fuzzy) => {
    const hits = [];
    for (const [w, fields] of prepared) {
      let score = 0; const why = [];
      const all = tokens.every((t) => {
        const r = searchToken(w, fields, t, fuzzy, plain);
        if (r) { score += r.score; if (!why.some(x => x.key === r.key)) why.push(r); }
        return !!r;
      });
      if (all) hits.push({ wine: w, score: score + ((w.slots || []).length ? 0.5 : -20), why });
    }
    return hits.sort((a, b) => b.score - a.score || String(a.wine.name || "").localeCompare(String(b.wine.name || ""), "fr")
      || String(a.wine.vintage || "").localeCompare(String(b.wine.vintage || "")));
  };
  const exact = run(false);
  if (exact.length) return { tokens, hits: exact, fuzzy: false };
  const near = run(true);
  return { tokens, hits: near, fuzzy: near.length > 0 };
}

// Texte échappé avec les mots trouvés surlignés
function searchMark(text, tokens) {
  return String(text ?? "").split(/([0-9]+(?:[.,][0-9]+)?|[A-Za-zÀ-ÖØ-öø-ÿœŒæÆ]+)/).map((part, i) => {
    if (!(i % 2)) return esc(part);
    const n = _snorm(part);
    const hit = tokens.some(t => /^\d/.test(t) ? (n === t || (n.length === 4 && t.length >= 2 && n.startsWith(t)))
                                               : (_ssing(n) === _ssing(t) || (_ssing(t).length >= 2 && n.startsWith(_ssing(t)))));
    return hit ? `<mark>${esc(part)}</mark>` : esc(part);
  }).join("");
}

const BOTTLE_SIZES = [
  ["37.5cl", "Demi / Fillette — 37,5 cl"],
  ["50cl",   "Bouteille 50 cl — 5 dl (Suisse, Jura, Tokaj…)"],
  ["75cl",   "Bouteille — 75 cl"],
  ["150cl",  "Magnum — 150 cl"],
  ["300cl",  "Jéroboam — 300 cl"],
  ["450cl",  "Réhoboam — 450 cl"],
  ["600cl",  "Mathusalem — 600 cl"],
];
// Formes de bouteille manuelles : [clé profil, libellé]
const BOTTLE_SHAPE_LABELS = [
  ["bordeaux",  "Bordelaise (épaules marquées)"],
  ["bourgogne", "Bourguignonne (épaules tombantes)"],
  ["champagne", "Champenoise (base large)"],
  ["flute",     "Flûte d'Alsace (fine et haute)"],
  ["rose",      "Provence / rosé"],
  ["loire",     "Ligérienne (Loire)"],
];
// Teinte du verre — TOUTES les bouteilles sont en verre transparent, le vin
// (couleur du type) est visible au travers
// Le verre du rouge est vert antique sombre et peu transparent (comme celui de
// l'effervescent) ; blanc/rosé/liquoreux restent en verre clair
// Verre du rouge : vert FROID (part de bleu) — un vert jauni multiplié par une
// robe grenat fabrique du marron
const GLASS_TINT = { red: "#3E5C4A", white: "#E4DDB0", rose: "#F0E6DC", sparkling: "#2F4A26", dessert: "#F2EEE0" };
// Force du filtre du verre (voile multiplicatif, partagé 2D/3D) — défaut 0.42
const GLASS_VOILE = { sparkling: 0.62 };
// Couleur du vin DANS la bouteille (≠ couleur d'accent UI du type) : choisie pour
// rester juste une fois filtrée par la teinte du verre — grenat à sous-ton bleuté
// pour le rouge (sinon marron sous verre vert), saumon pâle pour le rosé, paille
// pour l'effervescent (l'or vif virait au vert pomme), miel pour le liquoreux
// Rouge : robe sombre type photo de référence (presque noire, relevée par les
// reflets) — la capsule, elle, reste rouge vif pour identifier le type
const WINE_IN = { red: "#7E1426", white: "#EBDFA6", rose: "#E08C74", sparkling: "#7FA04E", dessert: "#C9881C" };
// Opacité de la robe — UNIQUE pour 2D et 3D. Référence photo : le rouge est quasi
// opaque, le rosé un peu plus transparent, le blanc encore plus (l'effervescent
// suit le blanc, le liquoreux le rosé)
// (assez denses pour que le fond sombre ne ternisse pas les robes claires)
const WINE_OPACITY = { red: 0.95, sparkling: 0.92, dessert: 0.88, rose: 0.80, white: 0.78 };

// Format de bouteille → facteurs d'échelle du rendu. L'ENTRAXE NE CHANGE JAMAIS :
// le rayon est borné par le jour entre bouteilles (magnum ×1.12 max → jour 0.03),
// la longueur par la profondeur de planche (×1.05 max). Le Ø croît moins vite que
// le volume (exposant 0.4).
const sizeLiters = (size) => {
  const s = String(size || "").toLowerCase().replace(",", ".").trim();
  const m = s.match(/([\d.]+)\s*(cl|ml|l)?/);
  if (!m) return 0.75;
  let v = parseFloat(m[1]);
  if (isNaN(v) || v <= 0) return 0.75;
  const unit = m[2] || (v >= 10 ? "cl" : "l");
  if (unit === "cl") v /= 100;
  else if (unit === "ml") v /= 1000;
  return v;
};
const sizeScale = (size) => {
  const v = sizeLiters(size) / 0.75;
  const clamp = (lo, x, hi) => Math.min(hi, Math.max(lo, x));
  // Exposant 0.5 : les petits formats (50 cl → ×0.82, 37,5 cl → ×0.76) s'affinent
  // nettement. Plafond magnum ×1.22 : maximum sans contact — deux magnums côte à
  // côte gardent un jour de 0.011 (limite de contact : ×1.2326 pour l'entraxe 1.06)
  return { r: clamp(0.76, Math.pow(v, 0.5), 1.22), l: clamp(0.90, Math.pow(v, 0.18), 1.05) };
};

// ── Identité visuelle par casier ────────────────────────────────────────────────
// Attribution déterministe par index : essence de bois + liseré d'accent + type de
// cadre (3D). Partagé 2D/3D. (`lt` = bois clair → texte sombre sur le bandeau.)
const RACK_WOODS = [
  { name: "chêne",    top: "#E2C290", side: "#B8905C", dark: "#7A5C38", lt: true  },
  { name: "noyer",    top: "#9C6B45", side: "#6E4A2E", dark: "#43291A", lt: false },
  { name: "merisier", top: "#C98B5E", side: "#9C6238", dark: "#6B4023", lt: false },
  { name: "grisé",    top: "#B9AE9F", side: "#8E8475", dark: "#5F574B", lt: true  },
  { name: "wengé",    top: "#6B5138", side: "#4A3623", dark: "#2A1E12", lt: false },
];
const RACK_ACCENTS = ["#C9A84C", "#9E4A52", "#6F8794", "#7F8F6A", "#B47A52", "#86728F"];
// "iron" = cave en fer forgé : étagères en métal sombre, montants ronds à boules,
// lisses avant — l'essence de bois du casier est alors ignorée
const RACK_FRAMES  = ["posts", "iron", "cross", "box", "legs"];
const rackStyleOf = (i) => ({
  wood:   RACK_WOODS[i % RACK_WOODS.length],
  accent: RACK_ACCENTS[i % RACK_ACCENTS.length],
  frame:  RACK_FRAMES[i % RACK_FRAMES.length],
});
// Clés de config YAML insensibles à la casse et aux accents : "Chêne" → "chene"
const normKey = (s) => String(s ?? "").trim().toLowerCase()
  .normalize("NFD").replace(/\p{Diacritic}/gu, "");

let _bmUid = 0;
const BOTTLE_MINI = (color, w = null, type = "red", flipped = false, size = null, shapeOverride = "") => {
  const sp = BOTTLE_SHAPES[(shapeOverride && BOTTLE_SHAPES[shapeOverride]) ? shapeOverride : (TYPE_SHAPE[type] || "bordeaux")];
  // Échelle du format (magnum/demi) : la bouteille change de taille DANS sa
  // cellule (ancrée au culot), la grille ne bouge pas
  const sc = sizeScale(size);
  const tf = (sc.r !== 1 || sc.l !== 1)
    ? `transform:scale(${sc.r.toFixed(3)},${sc.l.toFixed(3)});transform-origin:50% 100%;`
    : "";
  const { d: glass, nw, bw, shTop, shBot } = sp; // silhouette projetée du profil 3D
  const cid = "bm" + (++_bmUid);
  const f = (n) => +n.toFixed(2);
  const nL = f(5 - nw), nR = f(5 + nw), bL = f(5 - bw), bR = f(5 + bw);
  const isCh = type === "sparkling";
  const tint = GLASS_TINT[type];           // verre transparent : blanc, rosé, liquoreux
  const lblY = f(shBot + (22.5 - shBot) * 0.40);   // étiquette sur le bas du fût
  const lblH = 4.3, lblX = f(bL + 0.55), lblW = f(bw * 2 - 1.1);
  const colY = f(shTop - 1.45);                    // collerette juste au-dessus de l'épaule
  return `<svg class="dot-svg-b" viewBox="0 0 10 26" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMax meet" style="${w ? `width:${w}px;height:${Math.round(w * 2.6)}px` : 'width:100%;height:auto'};display:block;${tf}">
  <defs><clipPath id="${cid}"><path d="${glass}"/></clipPath></defs>
  <!-- Ombre au sol -->
  <ellipse class="bm-ground" cx="5" cy="25.3" rx="${f(bw * 0.92)}" ry="0.65" fill="black" opacity="0.38"/>
  <!-- Corps en verre -->
  ${tint ? `
  <path d="${glass}" fill="${tint}" opacity="0.40"/>
  <rect x="0" y="${f(shTop + 1.1)}" width="10" height="22" fill="${WINE_IN[type] || color}" opacity="${WINE_OPACITY[type] ?? 0.88}" clip-path="url(#${cid})"/>
  <!-- On voit le vin À TRAVERS le verre : voile multiplicatif de la teinte par-dessus -->
  <path d="${glass}" fill="${tint}" style="mix-blend-mode:multiply" opacity="${GLASS_VOILE[type] ?? 0.42}"/>
  <path d="${glass}" fill="none" stroke="${tint}" stroke-width="0.22" opacity="0.8"/>` : `
  <path d="${glass}" fill="${color}"/>
  ${isCh ? `<path d="${glass}" fill="black" opacity="0.30"/>` : ""}`}
  <!-- Reflets / ombres (clippés sur la silhouette) -->
  <rect x="${bL}" y="0" width="1.3" height="26" fill="white" opacity="${tint ? 0.24 : 0.14}" clip-path="url(#${cid})"/>
  <rect x="${f(bR - 1.5)}" y="0" width="1.5" height="26" fill="black" opacity="0.18" clip-path="url(#${cid})"/>
  <path d="M${f(bL + 0.85)},${f(shBot + 0.5)} Q${f(bL + 0.45)},17.5 ${f(bL + 0.85)},22.3" stroke="white" stroke-width="0.5" fill="none" stroke-linecap="round" opacity="0.55"/>
  <!-- Fond + piqûre -->
  <ellipse cx="5" cy="23.1" rx="${f(bw * 0.97)}" ry="1.0" fill="black" opacity="0.26" clip-path="url(#${cid})"/>
  ${isCh ? `
  <!-- Coiffe d'effervescent : rebord, tête de bouchon champignon (liège ombré), muselet -->
  <ellipse cx="5" cy="0.85" rx="${f(nw + 0.55)}" ry="0.62" fill="${color}"/>
  <ellipse cx="5" cy="0.74" rx="${f(nw + 0.45)}" ry="0.48" fill="white" opacity="0.20"/>
  <ellipse cx="5" cy="0.5" rx="${f(nw * 0.80)}" ry="0.48" fill="#C8A165"/>
  <ellipse cx="${f(5 + nw * 0.22)}" cy="0.64" rx="${f(nw * 0.62)}" ry="0.32" fill="#8B6B42" opacity="0.42"/>
  <ellipse cx="${f(5 - nw * 0.24)}" cy="0.32" rx="${f(nw * 0.42)}" ry="0.18" fill="white" opacity="0.34"/>
  <circle cx="${f(5 - nw * 0.38)}" cy="0.58" r="0.07" fill="#8B6B42" opacity="0.65"/>
  <circle cx="${f(5 + nw * 0.10)}" cy="0.36" r="0.06" fill="#8B6B42" opacity="0.55"/>
  <circle cx="${f(5 + nw * 0.45)}" cy="0.50" r="0.07" fill="#8B6B42" opacity="0.6"/>
  <path d="M${f(5 - nw * 0.78)},0.62 Q5,1.06 ${f(5 + nw * 0.78)},0.62" stroke="#7A5C38" stroke-width="0.14" fill="none" opacity="0.55"/>
  <!-- Muselet : brins par-dessus la tête + plaque -->
  <path d="M${f(5 - nw * 0.76)},0.94 Q${f(5 - nw * 0.70)},0.26 ${f(5 - 0.28)},0.20" stroke="#938A75" stroke-width="0.10" fill="none" opacity="0.9"/>
  <path d="M${f(5 + nw * 0.76)},0.94 Q${f(5 + nw * 0.70)},0.26 ${f(5 + 0.28)},0.20" stroke="#938A75" stroke-width="0.10" fill="none" opacity="0.9"/>
  <path d="M5,1.02 L5,0.34" stroke="#938A75" stroke-width="0.10" opacity="0.75"/>
  <ellipse cx="5" cy="0.26" rx="0.38" ry="0.18" fill="#C9A84C" stroke="#7A5C38" stroke-width="0.07"/>
  <rect x="${f(5 - nw - 0.32)}" y="0.9" width="${f((nw + 0.32) * 2)}" height="${f(shTop - 2.3)}" rx="0.45" fill="${color}"/>
  <rect x="${f(5 - nw - 0.32)}" y="0.9" width="1.0" height="${f(shTop - 2.3)}" fill="white" opacity="0.22"/>
  <rect x="${f(5 + nw - 0.55)}" y="0.9" width="0.87" height="${f(shTop - 2.3)}" fill="black" opacity="0.22"/>
  <line x1="${f(5 - nw - 0.32)}" y1="1.9" x2="${f(5 + nw + 0.32)}" y2="1.9" stroke="black" stroke-width="0.22" opacity="0.35"/>
  <!-- Collerette -->
  <rect x="${f(5 - nw - 0.34)}" y="${f(shTop - 1.55)}" width="${f((nw + 0.34) * 2)}" height="0.95" fill="#F2E8D5" opacity="0.95"/>
  <line x1="${f(5 - nw - 0.34)}" y1="${f(shTop - 0.82)}" x2="${f(5 + nw + 0.34)}" y2="${f(shTop - 0.82)}" stroke="${color}" stroke-width="0.3"/>` : `
  <!-- Bouchon de liège dépassant -->
  <rect x="${f(5 - nw * 0.72)}" y="0.12" width="${f(nw * 1.44)}" height="0.95" rx="0.3" fill="#C8A165"/>
  <rect x="${f(5 - nw * 0.72)}" y="0.12" width="0.5" height="0.95" fill="white" opacity="0.25"/>
  <!-- Capsule sur le col -->
  <rect x="${f(5 - nw - 0.22)}" y="0.95" width="${f((nw + 0.22) * 2)}" height="2.0" rx="0.4" fill="${color}"/>
  <rect x="${f(5 - nw - 0.22)}" y="0.95" width="${f((nw + 0.22) * 2)}" height="2.0" rx="0.4" fill="black" opacity="0.32"/>
  <rect x="${f(5 - nw - 0.22)}" y="0.95" width="0.8" height="2.0" fill="white" opacity="0.2"/>
  <line x1="${f(5 - nw - 0.22)}" y1="1.6" x2="${f(5 + nw + 0.22)}" y2="1.6" stroke="black" stroke-width="0.22" opacity="0.3"/>
  <line x1="${f(5 - nw - 0.22)}" y1="2.3" x2="${f(5 + nw + 0.22)}" y2="2.3" stroke="black" stroke-width="0.22" opacity="0.3"/>
  <!-- Collerette -->
  <rect x="${f(nL - 0.16)}" y="${colY}" width="${f((nw + 0.16) * 2)}" height="0.85" fill="#F2E8D5" opacity="0.92"/>
  <line x1="${f(nL - 0.16)}" y1="${f(colY + 0.62)}" x2="${f(nR + 0.16)}" y2="${f(colY + 0.62)}" stroke="${color}" stroke-width="0.28"/>`}
  <!-- Étiquette (bas du fût) : blason + fausses écritures. Sur une bouteille
       tête-bêche (SVG pivoté de 180° en CSS), le contenu est pré-pivoté pour
       que le texte reste à l'endroit. -->
  <g${flipped ? ` transform="rotate(180 5 ${f(lblY + lblH / 2)})"` : ""}>
  <rect x="${f(lblX + 0.3)}" y="${f(lblY + 0.3)}" width="${lblW}" height="${lblH}" rx="0.5" fill="black" opacity="0.28"/>
  <rect x="${lblX}" y="${lblY}" width="${lblW}" height="${lblH}" rx="0.5" fill="white" opacity="0.9"/>
  <!-- Couronne -->
  <path d="M4.62,${f(lblY + 0.42)} l0.18,-0.22 l0.2,0.18 l0.18,-0.18 l0.2,0.22 Z" fill="#C9A84C" opacity="0.95"/>
  <!-- Écu avec bande diagonale -->
  <path d="M4.55,${f(lblY + 0.5)} h0.9 v0.55 q0,0.45 -0.45,0.62 q-0.45,-0.17 -0.45,-0.62 Z" fill="${color}" opacity="0.9"/>
  <line x1="4.62" y1="${f(lblY + 0.58)}" x2="5.38" y2="${f(lblY + 1.32)}" stroke="white" stroke-width="0.16" opacity="0.7"/>
  <!-- Fausses écritures -->
  <rect x="${f(5 - lblW * 0.26)}" y="${f(lblY + 1.9)}" width="${f(lblW * 0.52)}" height="0.4" rx="0.2" fill="#4A3F30" opacity="0.85"/>
  <rect x="${f(5 - lblW * 0.34)}" y="${f(lblY + 2.55)}" width="${f(lblW * 0.68)}" height="0.2" rx="0.1" fill="#8A7D68" opacity="0.8"/>
  <rect x="${f(5 - lblW * 0.20)}" y="${f(lblY + 3.0)}" width="${f(lblW * 0.40)}" height="0.2" rx="0.1" fill="#8A7D68" opacity="0.8"/>
  <rect x="${f(5 - lblW * 0.27)}" y="${f(lblY + 3.55)}" width="${f(lblW * 0.54)}" height="0.24" rx="0.1" fill="${color}" opacity="0.7"/>
  </g>
</svg>`;
};

// Bouteille fantôme pour les emplacements vides (mode bottle)
const BOTTLE_GHOST = (w = null) => `<svg class="dot-svg-b" viewBox="0 0 10 26" xmlns="http://www.w3.org/2000/svg" style="${w ? `width:${w}px;height:${Math.round(w*2.6)}px` : 'width:100%;height:auto'};display:block">
  <rect x="3.5" y="0.2" width="3" height="2.4" rx="0.9" fill="rgba(255,255,255,0.05)" stroke="rgba(255,255,255,0.2)" stroke-width="0.4" stroke-dasharray="1.2 0.7"/>
  <rect x="3.8" y="2.5" width="2.4" height="4.2" fill="rgba(255,255,255,0.05)" stroke="rgba(255,255,255,0.2)" stroke-width="0.4" stroke-dasharray="1.2 0.7"/>
  <path d="M3.8,6.7 Q2.4,9.8 1.2,11.2 Q0.8,17 1.2,23 L8.8,23 Q9.2,17 8.8,11.2 Q7.6,9.8 6.2,6.7 Z" fill="rgba(255,255,255,0.05)" stroke="rgba(255,255,255,0.2)" stroke-width="0.4" stroke-dasharray="1.2 0.7"/>
  <ellipse cx="5" cy="23" rx="3.8" ry="1" fill="none" stroke="rgba(255,255,255,0.15)" stroke-width="0.4"/>
</svg>`;

const GLASS_SVG = `<svg viewBox="0 0 40 56" xmlns="http://www.w3.org/2000/svg">
  <path d="M8 2 Q8 20 20 30 Q32 20 32 2 Z" fill="#B23A48" opacity="0.92"/>
  <path d="M11 6 Q11 19 20 28" fill="none" stroke="#D98A8F" stroke-width="1" opacity="0.35"/>
  <path d="M14 22 Q17 27 20 29 Q23 27 26 22" fill="#922B21" opacity="0.5"/>
  <rect x="18.5" y="30" width="3" height="17" rx="1.5" fill="#7B241C"/>
  <ellipse cx="20" cy="48" rx="8" ry="2.2" fill="#6E2118"/>
</svg>`;

// Icône tire-bouchon colorée (manche bois + spirale métal) pour le bouton « À ouvrir »

// ── Référentiel viticole mondial (v7.1.9) ────────────────────────────────────
// POURQUOI : les champs Région et Pays étaient invisibles (type="hidden") et
// remplis uniquement par l'IA. Quand le scan échouait, l'utilisateur ne pouvait
// RIEN saisir — c'est le blocage remonté par la communauté. Ces champs sont
// désormais visibles, et ce référentiel normalise la saisie : une orthographe
// unique par région évite les doublons et donne à Gemini un contexte fiable.
// Hiérarchie PAYS → RÉGION → APPELLATION : chaque liste est filtrée par le
// niveau supérieur, donc l'utilisateur voit 15 à 40 propositions pertinentes
// au lieu de 765. La saisie libre reste toujours possible.
// ── Référentiel viticole mondial (v7.1.9) ────────────────────────────────────
// Pays → régions → appellations. Sert à NORMALISER la saisie : une orthographe
// stable aide Gemini à identifier le bon vin et évite les doublons de région
// signalés par la communauté. La saisie reste TOUJOURS libre (datalist, jamais
// select) : une appellation absente peut être tapée telle quelle.
// 16 pays · 140 régions · 1158 appellations · 277 cépages
// SOURCE UNIQUE : ne jamais réintroduire de seconde liste en parallèle, sous
// peine de divergences (une même région classée différemment selon la liste).
const WINE_WORLD = {"France":{"Bordeaux":["Bordeaux","Bordeaux Supérieur","Médoc","Haut-Médoc","Pauillac","Margaux","Saint-Julien","Saint-Estèphe","Listrac-Médoc","Moulis-en-Médoc","Pessac-Léognan","Graves","Graves Supérieures","Saint-Émilion","Saint-Émilion Grand Cru","Pomerol","Lalande-de-Pomerol","Fronsac","Canon-Fronsac","Castillon Côtes de Bordeaux","Francs Côtes de Bordeaux","Blaye Côtes de Bordeaux","Côtes de Bourg","Cadillac Côtes de Bordeaux","Entre-Deux-Mers","Sauternes","Barsac","Loupiac","Sainte-Croix-du-Mont","Cérons","Cadillac","Crémant de Bordeaux","Montagne-Saint-Émilion","Lussac-Saint-Émilion","Puisseguin-Saint-Émilion","Saint-Georges-Saint-Émilion","Sainte-Foy Côtes de Bordeaux","Bordeaux Clairet","Bordeaux Rosé","Graves de Vayres","Premières Côtes de Bordeaux","Sainte-Foy-Bordeaux"],"Bourgogne":["Bourgogne","Bourgogne Aligoté","Bourgogne Passe-Tout-Grains","Coteaux Bourguignons","Chablis","Petit Chablis","Chablis Premier Cru","Chablis Grand Cru","Irancy","Saint-Bris","Marsannay","Fixin","Gevrey-Chambertin","Chambertin","Chambertin-Clos de Bèze","Morey-Saint-Denis","Clos de la Roche","Clos de Tart","Chambolle-Musigny","Musigny","Bonnes-Mares","Vougeot","Clos de Vougeot","Vosne-Romanée","Romanée-Conti","La Tâche","Richebourg","Échézeaux","Grands Échézeaux","Nuits-Saint-Georges","Ladoix","Aloxe-Corton","Corton","Corton-Charlemagne","Pernand-Vergelesses","Savigny-lès-Beaune","Chorey-lès-Beaune","Beaune","Pommard","Volnay","Monthélie","Auxey-Duresses","Saint-Romain","Meursault","Puligny-Montrachet","Chassagne-Montrachet","Montrachet","Bâtard-Montrachet","Saint-Aubin","Santenay","Maranges","Rully","Mercurey","Givry","Montagny","Bouzeron","Mâcon","Mâcon-Villages","Pouilly-Fuissé","Pouilly-Loché","Pouilly-Vinzelles","Saint-Véran","Viré-Clessé","Crémant de Bourgogne","Bourgogne Côte d'Or","Bourgogne Hautes Côtes de Beaune","Bourgogne Hautes Côtes de Nuits","Bourgogne Chitry","Bourgogne Épineuil","Bourgogne Tonnerre","Bourgogne Côte Chalonnaise","Latricières-Chambertin","Mazis-Chambertin","Charmes-Chambertin","Griotte-Chambertin","Ruchottes-Chambertin","Chapelle-Chambertin","Mazoyères-Chambertin","Clos Saint-Denis","Clos des Lambrays","Romanée-Saint-Vivant","La Grande Rue","Chevalier-Montrachet","Bienvenues-Bâtard-Montrachet","Criots-Bâtard-Montrachet","Charlemagne","Blagny","Pernand-Vergelesses Île des Vergelesses"],"Beaujolais":["Beaujolais","Beaujolais-Villages","Brouilly","Côte de Brouilly","Chénas","Chiroubles","Fleurie","Juliénas","Morgon","Moulin-à-Vent","Régnié","Saint-Amour"],"Vallée du Rhône":["Côtes du Rhône","Côtes du Rhône Villages","Côte-Rôtie","Condrieu","Château-Grillet","Saint-Joseph","Crozes-Hermitage","Hermitage","Cornas","Saint-Péray","Châteauneuf-du-Pape","Gigondas","Vacqueyras","Vinsobres","Beaumes-de-Venise","Rasteau","Cairanne","Lirac","Tavel","Costières de Nîmes","Ventoux","Luberon","Grignan-les-Adhémar","Clairette de Die","Crémant de Die","Saint-Maurice","Muscat de Beaumes-de-Venise","Duché d'Uzès","Côtes du Vivarais","Laudun","Plan de Dieu","Signargues","Sablet","Séguret","Valréas","Visan","Chusclan","Massif d'Uchaux","Roaix"],"Provence":["Côtes de Provence","Côtes de Provence Sainte-Victoire","Côtes de Provence Fréjus","Côtes de Provence La Londe","Coteaux d'Aix-en-Provence","Coteaux Varois en Provence","Les Baux-de-Provence","Bandol","Cassis","Bellet","Palette","Pierrevert","Côtes de Provence Notre-Dame des Anges","Côtes de Provence Pierrefeu"],"Languedoc":["Languedoc","Corbières","Corbières-Boutenac","Minervois","Minervois La Livinière","Fitou","Faugères","Saint-Chinian","Picpoul de Pinet","Pic Saint-Loup","La Clape","Terrasses du Larzac","Limoux","Blanquette de Limoux","Crémant de Limoux","Cabardès","Malepère","Clairette du Languedoc","Muscat de Frontignan","Muscat de Lunel","Maury","Banyuls","Collioure","Côtes du Roussillon","Côtes du Roussillon Villages","Rivesaltes","Muscat de Rivesaltes","Grès de Montpellier","Pézenas","Sommières","Quatourze","Saint-Georges-d'Orques","Cabrières","Montpeyroux","Saint-Saturnin","Saint-Drézéry","Vérargues","Saint-Christol","Maury Sec","Côtes du Roussillon Les Aspres","Muscat de Mireval","Muscat de Saint-Jean-de-Minervois"],"Vallée de la Loire":["Muscadet","Muscadet Sèvre et Maine","Muscadet Côtes de Grandlieu","Gros Plant du Pays Nantais","Anjou","Anjou-Villages","Savennières","Coteaux du Layon","Chaume","Quarts de Chaume","Bonnezeaux","Saumur","Saumur-Champigny","Crémant de Loire","Coteaux de Saumur","Touraine","Vouvray","Montlouis-sur-Loire","Chinon","Bourgueil","Saint-Nicolas-de-Bourgueil","Cheverny","Cour-Cheverny","Valençay","Sancerre","Pouilly-Fumé","Pouilly-sur-Loire","Menetou-Salon","Quincy","Reuilly","Coteaux du Giennois","Rosé d'Anjou","Cabernet d'Anjou","Rosé de Loire","Jasnières","Coteaux du Vendômois","Saint-Pourçain","Coteaux de l'Aubance","Anjou Coteaux de la Loire","Savennières Roche aux Moines","Savennières Coulée de Serrant","Saumur Puy-Notre-Dame","Haut-Poitou","Châteaumeillant","Orléans","Orléans-Cléry","Coteaux du Loir","Fiefs Vendéens","Touraine-Amboise","Touraine-Mesland","Touraine-Azay-le-Rideau","Touraine-Chenonceaux","Touraine-Oisly","Touraine Noble Joué","Côte Roannaise","Côtes du Forez"],"Alsace":["Alsace","Alsace Grand Cru","Crémant d'Alsace","Alsace Riesling","Alsace Gewurztraminer","Alsace Pinot Gris","Alsace Pinot Noir","Alsace Muscat","Alsace Sylvaner","Alsace Pinot Blanc","Alsace Edelzwicker"],"Champagne":["Champagne","Coteaux Champenois","Rosé des Riceys","Champagne Grand Cru","Champagne Premier Cru","Champagne Blanc de Blancs","Champagne Blanc de Noirs","Champagne Rosé"],"Sud-Ouest":["Cahors","Madiran","Pacherenc du Vic-Bilh","Jurançon","Jurançon Sec","Irouléguy","Gaillac","Fronton","Bergerac","Côtes de Bergerac","Monbazillac","Pécharmant","Saussignac","Montravel","Buzet","Marcillac","Côtes de Duras","Côtes du Marmandais","Saint-Mont","Tursan","Béarn","Brulhois","Estaing","Entraygues-Le Fel","Coteaux du Quercy","Côtes de Millau","Rosette","Côtes de Montravel","Haut-Montravel","Floc de Gascogne","Béarn-Bellocq","Vins de Lavilledieu"],"Jura":["Côtes du Jura","Arbois","Château-Chalon","L'Étoile","Crémant du Jura","Macvin du Jura"],"Savoie":["Vin de Savoie","Roussette de Savoie","Seyssel","Crémant de Savoie","Bugey","Roussette du Bugey"],"Corse":["Vin de Corse","Patrimonio","Ajaccio","Vin de Corse Figari","Vin de Corse Porto-Vecchio","Vin de Corse Calvi","Vin de Corse Sartène","Muscat du Cap Corse"],"Lorraine":["Côtes de Toul","Moselle"],"Roussillon":["Banyuls","Banyuls Grand Cru","Collioure","Côtes du Roussillon","Côtes du Roussillon Villages","Maury","Muscat de Rivesaltes","Rivesaltes"]},"Italie":{"Toscane":["Chianti","Chianti Classico","Brunello di Montalcino","Rosso di Montalcino","Vino Nobile di Montepulciano","Rosso di Montepulciano","Bolgheri","Bolgheri Sassicaia","Carmignano","Vernaccia di San Gimignano","Morellino di Scansano","Maremma Toscana","Toscana IGT","Vin Santo del Chianti Classico","Chianti Rufina","Chianti Colli Senesi","Chianti Colli Fiorentini","Montecucco","Suvereto","Val di Cornia","Cortona","Terre di Pisa","Colli dell'Etruria Centrale","Elba Aleatico Passito"],"Piémont":["Barolo","Barbaresco","Barbera d'Alba","Barbera d'Asti","Dolcetto d'Alba","Langhe","Roero","Nebbiolo d'Alba","Gavi","Moscato d'Asti","Asti","Brachetto d'Acqui","Alta Langa","Grignolino d'Asti","Ruché di Castagnole Monferrato","Barbera del Monferrato","Dogliani","Diano d'Alba","Verduno Pelaverga","Colli Tortonesi","Cortese dell'Alto Monferrato","Nizza","Terre Alfieri","Gattinara","Ghemme","Boca","Bramaterra","Lessona","Carema","Dolcetto di Dogliani","Monferrato","Ruchè di Castagnole Monferrato"],"Vénétie":["Amarone della Valpolicella","Valpolicella","Valpolicella Ripasso","Recioto della Valpolicella","Soave","Soave Classico","Bardolino","Prosecco","Conegliano Valdobbiadene Prosecco","Asolo Prosecco","Lugana","Bianco di Custoza","Lessini Durello","Amarone della Valpolicella Classico","Valpolicella Classico","Soave Superiore","Gambellara","Breganze","Colli Euganei","Bagnoli","Piave","Arcole","Prosecco di Conegliano-Valdobbiadene","Recioto di Soave"],"Frioul-Vénétie Julienne":["Collio","Colli Orientali del Friuli","Friuli Grave","Friuli Isonzo","Ramandolo","Carso"],"Trentin-Haut-Adige":["Alto Adige","Trentino","Teroldego Rotaliano","Lago di Caldaro","Trento DOC"],"Lombardie":["Franciacorta","Oltrepò Pavese","Valtellina Superiore","Sforzato di Valtellina","Lugana"],"Émilie-Romagne":["Lambrusco di Sorbara","Lambrusco Grasparossa di Castelvetro","Sangiovese di Romagna","Albana di Romagna","Colli Bolognesi"],"Ombrie":["Orvieto","Sagrantino di Montefalco","Montefalco Rosso","Torgiano","Montefalco Sagrantino","Colli del Trasimeno","Colli Perugini","Assisi"],"Marches":["Verdicchio dei Castelli di Jesi","Verdicchio di Matelica","Rosso Conero","Rosso Piceno","Offida"],"Abruzzes":["Montepulciano d'Abruzzo","Trebbiano d'Abruzzo","Cerasuolo d'Abruzzo"],"Latium":["Frascati","Est! Est!! Est!!! di Montefiascone","Cesanese del Piglio"],"Campanie":["Taurasi","Fiano di Avellino","Greco di Tufo","Falanghina del Sannio","Aglianico del Taburno","Lacryma Christi del Vesuvio","Vesuvio","Costa d'Amalfi","Cilento","Irpinia","Sannio"],"Pouilles":["Primitivo di Manduria","Salice Salentino","Castel del Monte","Negroamaro","Locorotondo","Gioia del Colle","Primitivo di Manduria Dolce Naturale","Copertino","Brindisi","Squinzano","Nardò","Leverano","Manduria"],"Sicile":["Etna","Nero d'Avola","Cerasuolo di Vittoria","Marsala","Passito di Pantelleria","Sicilia DOC","Faro","Etna Rosso","Etna Bianco","Etna Rosato","Vittoria","Noto","Menfi","Contea di Sclafani","Alcamo","Erice"],"Sardaigne":["Vermentino di Gallura","Cannonau di Sardegna","Carignano del Sulcis","Vermentino di Sardegna","Turriga"],"Basilicate":["Aglianico del Vulture"],"Ligurie":["Cinque Terre","Rossese di Dolceacqua"],"Calabre":["Cirò"],"Frioul":["Carso","Colli Orientali del Friuli","Collio","Friuli Grave","Friuli Isonzo"]},"Espagne":{"Rioja":["Rioja","Rioja Alta","Rioja Alavesa","Rioja Oriental"],"Castille-et-León":["Ribera del Duero","Rueda","Toro","Bierzo","Cigales","Arribes","Tierra de León","Sierra de Salamanca","Valles de Benavente","Valtiendas"],"Catalogne":["Priorat","Montsant","Penedès","Cava","Terra Alta","Costers del Segre","Empordà","Conca de Barberà","Alella","Pla de Bages","Tarragona","Cava de Paraje Calificado","Corpinnat","Clàssic Penedès"],"Galice":["Rías Baixas","Ribeiro","Ribeira Sacra","Valdeorras","Monterrei"],"Andalousie":["Jerez-Xérès-Sherry","Manzanilla-Sanlúcar de Barrameda","Montilla-Moriles","Málaga","Sierras de Málaga","Condado de Huelva","Jerez Fino","Jerez Amontillado","Jerez Oloroso","Jerez Palo Cortado","Jerez Pedro Ximénez","Jerez Cream"],"Aragon":["Cariñena","Campo de Borja","Calatayud","Somontano"],"Navarre":["Navarra"],"Castille-La Manche":["La Mancha","Valdepeñas","Méntrida","Manchuela","Almansa"],"Communauté valencienne":["Valencia","Utiel-Requena","Alicante","Clariano","Terrazas de Contiendas"],"Murcie":["Jumilla","Yecla","Bullas"],"Canaries":["Lanzarote","Tacoronte-Acentejo","Ycoden-Daute-Isora"],"Baléares":["Binissalem","Pla i Llevant"],"Pays basque":["Txakoli de Getaria","Txakoli de Bizkaia","Txakoli de Álava"],"Madrid":["Vinos de Madrid","Arganda","Navalcarnero","San Martín de Valdeiglesias"],"Estrémadure":["Ribera del Guadiana"],"Levant":["Alicante","Bullas","Jumilla","Utiel-Requena","Valencia","Yecla"],"Îles Canaries":["Lanzarote","Tacoronte-Acentejo","Ycoden-Daute-Isora"],"Îles Baléares":["Binissalem","Pla i Llevant"]},"Portugal":{"Douro":["Douro","Porto","Porto Vintage","Porto Tawny","Porto LBV"],"Alentejo":["Alentejo","Alentejano","Borba","Reguengos","Vidigueira","Redondo"],"Vinho Verde":["Vinho Verde","Monção e Melgaço","Alvarinho de Monção e Melgaço"],"Dão":["Dão"],"Bairrada":["Bairrada"],"Lisbonne":["Bucelas","Colares","Óbidos","Alenquer","Carcavelos","Lisboa"],"Setúbal":["Setúbal","Palmela","Moscatel de Setúbal"],"Madère":["Madeira","Madeira Sercial","Madeira Verdelho","Madeira Bual","Madeira Malmsey"],"Açores":["Pico","Biscoitos","Graciosa"],"Tejo":["Tejo"],"Algarve":["Lagoa","Portimão","Tavira"],"Beiras":["Beira Interior","Távora-Varosa","Lafões"],"Península de Setúbal":["Península de Setúbal"],"Trás-os-Montes":["Trás-os-Montes","Chaves","Valpaços","Planalto Mirandês"]},"Allemagne":{"Mosel":["Mosel","Bernkasteler Doctor","Wehlener Sonnenuhr","Piesporter Goldtröpfchen","Ürziger Würzgarten","Erdener Treppchen","Graacher Himmelreich","Zeltinger Sonnenuhr","Brauneberger Juffer","Scharzhofberger","Saar","Ruwer"],"Rheingau":["Rheingau","Johannisberg","Rüdesheim","Hochheim","Erbach","Marcobrunn","Steinberg","Assmannshausen","Kiedrich","Oestrich"],"Rheinhessen":["Rheinhessen","Nierstein","Oppenheim","Nackenheim"],"Pfalz":["Pfalz","Forst","Deidesheim","Ruppertsberg","Wachenheim","Kallstadt","Bad Dürkheim","Gimmeldingen","Königsbach"],"Nahe":["Nahe","Schlossböckelheim","Niederhausen"],"Baden":["Baden","Kaiserstuhl","Ortenau","Tuniberg"],"Württemberg":["Württemberg","Bottwartal","Remstal"],"Franken":["Franken","Würzburger Stein","Escherndorfer Lump"],"Ahr":["Ahr","Walporzheim"],"Saale-Unstrut":["Saale-Unstrut"],"Sachsen":["Sachsen"]},"Autriche":{"Basse-Autriche":["Wachau","Kremstal","Kamptal","Traisental","Wagram","Weinviertel","Carnuntum","Thermenregion"],"Burgenland":["Neusiedlersee","Leithaberg","Mittelburgenland","Eisenberg","Ruster Ausbruch","Rust"],"Styrie":["Südsteiermark","Vulkanland Steiermark","Weststeiermark"],"Vienne":["Wiener Gemischter Satz"]},"États-Unis":{"Californie":["Napa Valley","Oakville","Rutherford","Stags Leap District","Howell Mountain","Spring Mountain District","Mount Veeder","Diamond Mountain District","Calistoga","Yountville","Los Carneros","Sonoma Valley","Russian River Valley","Alexander Valley","Dry Creek Valley","Knights Valley","Chalk Hill","Sonoma Coast","Anderson Valley","Paso Robles","Santa Barbara County","Santa Rita Hills","Santa Maria Valley","Santa Lucia Highlands","Monterey","Lodi","Sierra Foothills","Livermore Valley","Mendocino","Carneros","Green Valley of Russian River Valley","Bennett Valley","Fort Ross-Seaview","Petaluma Gap","Ballard Canyon","Happy Canyon of Santa Barbara","Edna Valley","Arroyo Grande Valley","Arroyo Seco","Chalone","Mount Harlan","Temecula Valley","Amador County","El Dorado","Clarksburg","Suisun Valley","Coombsville","Atlas Peak","Chiles Valley","St. Helena","Wild Horse Valley","Oak Knoll District","Lake County","Santa Ynez Valley"],"Oregon":["Willamette Valley","Dundee Hills","Ribbon Ridge","Yamhill-Carlton","Eola-Amity Hills","Umpqua Valley","Rogue Valley","Chehalem Mountains","McMinnville","Van Duzer Corridor","Laurelwood District","Tualatin Hills","Applegate Valley","Columbia Gorge"],"Washington":["Columbia Valley","Yakima Valley","Walla Walla Valley","Red Mountain","Horse Heaven Hills","Rattlesnake Hills","Wahluke Slope","Royal Slope","Candy Mountain","Snipes Mountain","Lake Chelan","Naches Heights","Ancient Lakes"],"New York":["Finger Lakes","Long Island","North Fork of Long Island","Hudson River Region","Cayuga Lake","Seneca Lake"],"Virginie":["Monticello","Shenandoah Valley (VA)","Middleburg","Shenandoah Valley"],"Texas":["Texas Hill Country","Texas High Plains"],"Idaho":["Snake River Valley"]},"Argentine":{"Mendoza":["Mendoza","Luján de Cuyo","Valle de Uco","Maipú","San Rafael","Tupungato","Agrelo","Gualtallary","Paraje Altamira","Los Chacayes","Vista Flores","Perdriel","Las Compuertas","Medrano","San Carlos","Tunuyán","Vistalba"],"Salta":["Cafayate","Valles Calchaquíes","Molinos"],"San Juan":["San Juan","Valle de Tulum","Pedernal","Valle de Pedernal","Valle de Zonda"],"Patagonie":["Río Negro","Neuquén","Patagonia","Chubut"],"La Rioja (AR)":["La Rioja"],"La Rioja":["Famatina"],"Catamarca":["Fiambalá"]},"Chili":{"Vallée Centrale":["Maipo Valley","Rapel Valley","Cachapoal Valley","Colchagua Valley","Curicó Valley","Maule Valley","Apalta","Marchigüe","Peumo","Requínoa","Los Lingues","Pumanque"],"Aconcagua":["Aconcagua Valley","Casablanca Valley","San Antonio Valley","Leyda Valley","Casablanca","Leyda","San Antonio"],"Coquimbo":["Elqui Valley","Limarí Valley","Choapa Valley","Choapa","Elqui","Limarí"],"Sud":["Itata Valley","Bío-Bío Valley","Malleco Valley","Bío Bío","Itata","Malleco"],"Valle Central":["Alto Maipo","Apalta","Cachapoal","Colchagua","Curicó","Maipo","Maule","Rapel"],"Austral":["Cautín","Osorno"]},"Australie":{"Australie-Méridionale":["Barossa Valley","Eden Valley","Clare Valley","McLaren Vale","Coonawarra","Adelaide Hills","Padthaway","Langhorne Creek","Wrattonbully","Southern Fleurieu","Kangaroo Island","Riverland","Currency Creek"],"Nouvelle-Galles du Sud":["Hunter Valley","Mudgee","Orange","Riverina","Canberra District","Hilltops"],"Victoria":["Yarra Valley","Mornington Peninsula","Rutherglen","Heathcote","Geelong","Grampians","Beechworth","King Valley","Macedon Ranges","Gippsland","Pyrenees","Alpine Valleys","Goulburn Valley","Nagambie Lakes","Strathbogie Ranges"],"Australie-Occidentale":["Margaret River","Great Southern","Frankland River","Pemberton","Mount Barker","Swan Valley"],"Tasmanie":["Tasmania","Tamar Valley","Coal River Valley","Pipers River"]},"Nouvelle-Zélande":{"Île du Sud":["Marlborough","Central Otago","Nelson","Canterbury","Waipara Valley","Awatere Valley","Wairau Valley","Southern Valleys","Bannockburn","Gibbston","Bendigo","Waitaki Valley","North Canterbury","Waipara"],"Île du Nord":["Hawke's Bay","Gimblett Gravels","Martinborough","Wairarapa","Gisborne","Auckland","Waiheke Island","Northland","Te Awanga","Bridge Pa Triangle","Matakana","Kumeu"]},"Afrique du Sud":{"Western Cape":["Stellenbosch","Paarl","Franschhoek","Constantia","Swartland","Walker Bay","Hemel-en-Aarde","Elgin","Robertson","Durbanville","Wellington","Tulbagh","Darling","Breedekloof","Cederberg","Simonsberg-Stellenbosch","Jonkershoek Valley","Banghoek","Devon Valley","Bottelary","Polkadraai Hills","Voor Paardeberg","Riebeekberg","Malmesbury","Piekenierskloof","Overberg","Sutherland-Karoo (WC)"],"Northern Cape":["Douglas","Sutherland-Karoo"],"Coastal Region":["Constantia","Darling","Durbanville","Franschhoek","Paarl","Stellenbosch","Swartland","Tygerberg"],"Cape South Coast":["Cape Agulhas","Elgin","Elim","Hemel-en-Aarde","Walker Bay"],"Breede River Valley":["Breedekloof","Robertson","Worcester"],"Olifants River":["Citrusdal Mountain","Lutzville Valley"],"Klein Karoo":["Calitzdorp","Langeberg-Garcia"]},"Suisse":{"Valais":["Valais","Fendant","Dôle","Chamoson","Fully"],"Vaud":["Lavaux","Dézaley","Calamin","Chablais","La Côte"],"Genève":["Genève"],"Neuchâtel":["Neuchâtel"],"Tessin":["Ticino"],"Grisons":["Bündner Herrschaft"]},"Hongrie":{"Tokaj":["Tokaji","Tokaji Aszú","Tokaji Szamorodni","Tokaji Eszencia","Tokaji Fordítás","Mád"],"Villány":["Villány"],"Eger":["Egri Bikavér"],"Somló":["Somló"],"Badacsony":["Badacsony"],"Balaton":["Balatonfüred-Csopak","Balaton-felvidék","Nagy-Somló","Badacsony"],"Szekszárd":["Szekszárd"]},"Grèce":{"Macédoine":["Naoussa","Amyndeon","Goumenissa","Amynteo"],"Péloponnèse":["Nemea","Mantinia","Patras","Nemea Grande Réserve","Monemvasia"],"Îles":["Santorini","Samos","Paros","Limnos","Rhodes","Nykteri","Vinsanto de Santorin","Muscat de Samos"],"Crète":["Peza","Archanes","Dafnes"],"Attique":["Retsina","Attiki"],"Cyclades":["Paros","Santorini"],"Îles Ioniennes":["Céphalonie","Robola de Céphalonie"],"Samos":["Muscat de Samos"]},"Autres pays":{"Europe":["Moldavie","Roumanie","Bulgarie","Croatie","Slovénie","Géorgie","Angleterre","Luxembourg","Serbie","République tchèque","Slovaquie","Macédoine du Nord","Monténégro","Ukraine","Russie","Turquie","Chypre","Malte","Kakhétie","Moselle luxembourgeoise","Sussex"],"Monde":["Canada","Uruguay","Brésil","Mexique","Pérou","Bolivie","Chine","Japon","Inde","Liban","Israël","Maroc","Algérie","Tunisie","Égypte","Thaïlande","Vietnam"],"Amériques":["Bolivie","Brésil","Canada","Canelones","Mexique","Niagara Peninsula","Okanagan Valley","Prince Edward County","Pérou","Serra Gaúcha","Uruguay","Vale dos Vinhedos","Valle de Guadalupe"],"Asie & Afrique":["Algérie","Chine","Galilée","Inde","Israël","Japon","Judean Hills","Liban","Maroc","Nashik","Ningxia","Thaïlande","Tunisie","Vallée de la Bekaa","Yamanashi"]}};
const WINE_GRAPES = ["Abouriou","Agiorgitiko","Aglianico","Aidani","Airén","Albariño","Alfrocheiro","Alicante Bouschet","Aligoté","Altesse","Alvarinho","Amigne","Antão Vaz","Arbane","Areni","Arinarnoa","Arinto","Arneis","Arrufiac","Assyrtiko","Athiri","Auxerrois","Bacchus","Baga","Barbera","Baroque","Bical","Blaufränkisch","Bobal","Bonarda","Bourboulenc","Bovale","Boğazkere","Braucol","Braucol (Fer Servadou)","Bual","Cabernet Franc","Cabernet Sauvignon","Caladoc","Cannonau","Carignan","Carignano","Cariñena","Carménère","Carricante","Casavecchia","Castelão","Castets","Catarratto","Catawba","Cereza","Chardonnay","Chasselas","Chenin","Chenin Blanc","Cinsault","Clairette","Coda di Volpe","Colombard","Completer","Concord","Cortese","Corvina","Counoise","Courbu","Criolla","Croatina","Côt","Dolcetto","Dornfelder","Duras","Elbling","Encruzado","Erbaluce","Falanghina","Favorita","Fer Servadou","Fernão Pires","Fiano","Folle Blanche","Frappato","Freisa","Friulano","Furmint","Gaglioppo","Gamay","Garganega","Garnacha","Garnacha Tinta","Gewurztraminer","Glera","Godello","Graciano","Greco","Grenache","Grenache (Garnacha)","Grenache Blanc","Grignolino","Grillo","Gringet","Grolleau","Gros Manseng","Grüner Veltliner","Humagne","Huxelrebe","Hárslevelű","Jacquère","Jaen","Juhfark","Jurançon Noir","Kadarka","Kerner","Kisi","Kékfrankos","Lagrein","Lemberger","Limnio","Loin de l'Œil","Loureiro","Macabeo","Malagousia","Malbec","Malbec (Côt)","Malmsey","Malvasia","Malvasia Istriana","Malvasía","Marsanne","Marselan","Mauzac","Mavrodaphne","Mazuelo","Melon","Melon de Bourgogne","Mencía","Merlot","Molette","Molinara","Monastrell","Mondeuse","Montepulciano","Moscatel","Moscato Bianco","Moschofilero","Mourvèdre","Mourvèdre (Monastrell)","Mtsvane","Muscadelle","Muscardin","Muscat","Muscat d'Alexandrie","Muscat d'Alsace","Muscat Ottonel","Muscat à Petits Grains","Müller-Thurgau","Nebbiolo","Negroamaro","Nerello Cappuccio","Nerello Mascalese","Nero d'Avola","Neuburger","Niagara","Nielluccio","Norton","Nuragus","Négrette","Palomino","Parellada","Passerina","Pecorino","Pedro Giménez","Pedro Ximénez","Perricone","Persan","Petit Courbu","Petit Manseng","Petit Meslier","Petit Verdot","Petite Arvine","Petite Sirah","Picolit","Picpoul","Piedirosso","Pineau d'Aunis","Pinot Blanc","Pinot Gris","Pinot Meunier","Pinot Noir","Pinotage","Plavac Mali","Portugieser","Poulsard","Prieto Picudo","Primitivo","Primitivo (Zinfandel)","Prunelard","Ramisco","Refosco","Ribolla Gialla","Riesling","Rivaner","Rkatsiteli","Robola","Roditis","Rolle","Rolle (Vermentino)","Romorantin","Rondinella","Rotgipfler","Roussanne","Ruchè","Ruché","Sacy","Sagrantino","Sangiovese","Sankt Laurent","Saperavi","Sauvignon Blanc","Sauvignon Gris","Sauvignonasse","Savagnin","Savatiano","Scheurebe","Schiava","Sciaccarello","Semillon","Sercial","Seyval Blanc","Spätburgunder","St. Laurent","Susumaniello","Sylvaner","Syrah","Syrah (Shiraz)","Sémillon","Tannat","Tempranillo","Teran","Teroldego","Terret Noir","Tibouren","Tinta Barroca","Tinta Roriz","Tinto Cão","Torrontés","Touriga Franca","Touriga Nacional","Trebbiano","Treixadura","Trincadeira","Trollinger","Trousseau","Ugni Blanc","Vaccarèse","Verdejo","Verdelho","Verdicchio","Vermentino","Vernaccia","Vidal","Vidiano","Vignoles","Vilana","Viognier","Vitovska","Viura","Viura (Macabeo)","Vranac","Welschriesling","Xarel·lo","Xinomavro","Zalema","Zibibbo","Zierfandler","Zinfandel","Zweigelt","Öküzgözü"];

// Index inverses : depuis une appellation, retrouver sa région et son pays.
const _WW_APP2 = (() => {
  const m = {};
  for (const [pays, regs] of Object.entries(WINE_WORLD))
    for (const [reg, apps] of Object.entries(regs))
      for (const a of apps) if (!m[normKey(a)]) m[normKey(a)] = { region: reg, country: pays };
  return m;
})();
const _WW_REG2 = (() => {
  const m = {};
  for (const [pays, regs] of Object.entries(WINE_WORLD))
    for (const reg of Object.keys(regs)) if (!m[normKey(reg)]) m[normKey(reg)] = pays;
  return m;
})();
const wwCountries = () => Object.keys(WINE_WORLD).sort((a, b) =>
  a === "Autres pays" ? 1 : b === "Autres pays" ? -1 : a.localeCompare(b));
const wwRegions = (pays) => {
  if (pays && WINE_WORLD[pays]) return Object.keys(WINE_WORLD[pays]).sort((a, b) => a.localeCompare(b));
  return Object.keys(_WW_REG2).length ? [...new Set(
    Object.values(WINE_WORLD).flatMap(r => Object.keys(r)))].sort((a, b) => a.localeCompare(b)) : [];
};
const wwAppellations = (pays, region) => {
  if (region) {
    const p = pays && WINE_WORLD[pays] && WINE_WORLD[pays][region] ? pays : _WW_REG2[normKey(region)];
    const list = p ? ((WINE_WORLD[p] || {})[region] || []) : [];
    if (list.length) return [...list].sort((a, b) => a.localeCompare(b));
  }
  if (pays && WINE_WORLD[pays])
    return [...new Set(Object.values(WINE_WORLD[pays]).flat())].sort((a, b) => a.localeCompare(b));
  return [...new Set(Object.values(WINE_WORLD).flatMap(r => Object.values(r).flat()))]
    .sort((a, b) => a.localeCompare(b));
};
const wwResolve = (appellation) => _WW_APP2[normKey(appellation || "")] || null;
const wwCountryOfRegion = (region) => _WW_REG2[normKey(region || "")] || "";

// ── Icônes HD des boutons du header (v7.1.0) ─────────────────────────────────
// Tracés vectoriels 512×512 de game-icons.net (Delapouite & Lorc, CC BY 3.0 —
// crédit dans le README). Choix utilisateur dans ⚙️ Options → Personnalisation,
// mémorisé par appareil (localStorage).
const HDR_ICON_PATHS = {
  "corkscrew": "M263.1 35.94c-1.5.5-4.2 1.73-7.4 3.77-6.9 4.38-15.8 11.85-24 19.98-8.1 8.13-15.6 17.03-20 23.92-2 3.16-3.2 5.81-3.7 7.31 15.7 15.38 31.3 25.88 44.6 33.88 13.9 8.3 25.1 13.4 32.9 21.1l.6.7.5.7c45.5 68.3 19.7 42.6 88 88l.7.5.7.6c7.7 7.8 12.8 19.1 21.1 32.9 8 13.3 18.5 28.9 33.9 44.6 1.5-.5 4.2-1.7 7.3-3.7 6.9-4.4 15.8-11.9 24-20 8.1-8.2 15.6-17.1 20-24 2-3.2 3.2-5.9 3.7-7.4-11.6-11.6-32.3-31.3-62.6-41.4l-3.6-1.1-1.7-3.4c-21.5-43.1-66-87.5-109-109.2l-3.3-1.6-1.2-3.48c-10.2-30.37-29.9-51.02-41.5-62.68zm32.5 157.86l-26.4 26.4 32.5 32.5 26.4-26.3c-16.7-11.1-21.4-15.9-32.5-32.6zm-34.9 43.3c-7.4 9.5-8.4 17-7.5 34.5.5 9.8-2.6 18.7-3.3 19.2-.8.7-2.3.6-6.7-.9-4.1-1.4-10.6-4.7-17.4-8.2-7-3.5-14.7-7.5-22.9-10-8.1-2.4-17.6-2.9-23 2.4-5.6 5.6-4.5 15.7-1.8 24 2.7 8.2 7.1 16.1 10.7 23.3 3.8 7.1 6.9 13.5 8.2 17.1 1.4 3.9 1.1 3.9.6 4.5-.4.4-.5.6-4.4-.7-3.7-1.2-10-4.4-17.2-8.1-7.1-3.7-15-8.1-23.2-10.7-8.3-2.8-18.4-3.8-24 1.8-5.5 5.5-4.5 15.6-1.7 23.9 2.6 8.2 7.1 16.1 10.7 23.2 3.6 7.2 6.8 13.5 8.2 17.1 1.2 4 1 4.1.5 4.6s-.5.7-4.4-.7c-3.7-1.2-10.1-4.4-17.1-8.2-7.2-3.6-15.1-8-23.3-10.7-8.29-2.7-18.41-3.8-23.99 1.8-5.45 5.5-4.88 15.1-2.26 23.3 2.61 8.2 6.71 16 10.32 23 3.68 7 6.79 13.4 8.34 17.5 5.66 15-58.55 14.4-68.09 12.2 6.43 16.5 80.48 34 94.38 16.4 4.4-6.3 3-16 .2-24.3-2.9-8.2-7-16-10.7-22.9-3.4-6.8-6.5-12.9-7.6-16.6-1.1-3.6-.9-3.8-.3-4.3.5-.5.5-.7 4.4.5 3.7 1.4 10.1 4.5 17.2 8.2 7.1 3.7 14.9 8 23.3 10.7 8.2 2.8 18.4 3.8 23.9-1.7 5.6-5.6 4.5-15.7 1.8-24s-7.1-16.1-10.7-23.2c-3.8-7.2-7-13.5-8.3-17.2-1.2-3.9-1-4-.6-4.4.6-.6.7-.8 4.5.5 3.7 1.4 10 4.5 17.2 8.3 7.1 3.6 15 7.9 23.2 10.7 8.3 2.7 18.4 3.8 23.9-1.7 5.7-5.7 4.6-15.8 1.9-24.1-2.8-8.3-7.1-16.1-10.7-23.2-3.8-7.1-6.9-13.5-8.3-17.2-1.2-3.8-1-3.9-.5-4.4.6-.6.8-.9 4.4.2 3.5 1.2 9.3 4 16.2 7.3 6.7 3.5 14.5 7.7 22.6 10.4 8.1 3 17.5 4.5 24.4.9 11.1-6.4 11.6-21.4 9.6-33-1.7-10.2-.1-16.8 3.8-22.6z",
  "wine-bottle": "M133.99 28v23.512h52.02V28h-52.02zm0 41.51v90.705c-26.01 17.34-43.347 39.014-43.347 56.353v260.735S90.64 494 107.98 494h103.967c17.411 0 17.41-17.34 17.41-17.34V216.568c0-17.34-17.338-39.014-43.347-56.353V69.51h-52.02zM107 252h106v162H107V252zm194.514 3l-2.051 6.154c-8.474 25.423-12.793 58.44-6.233 86.87 3.28 14.215 9.429 27.45 19.846 37.273 8.61 8.118 20.105 13.533 33.924 15.172v74.64C327.601 479.296 302 494 302 494h108s-25.601-14.705-45-18.89v-74.641c13.82-1.639 25.314-7.054 33.924-15.172 10.417-9.822 16.565-23.058 19.846-37.274 6.56-28.43 2.241-61.446-6.233-86.869l-2.05-6.154H301.513zM125 270v126h70V270h-70zm189.703 3h82.594c2.639 9.261 4.629 19.565 5.68 30h-93.954c1.051-10.435 3.041-20.739 5.68-30zm-6.486 48h95.566c-.116 8.04-.907 15.846-2.553 22.977-2.72 11.784-7.571 21.548-14.654 28.226C379.494 378.881 370.126 383 356 383c-14.125 0-23.494-4.12-30.576-10.797-7.083-6.678-11.935-16.442-14.654-28.226-1.646-7.131-2.437-14.938-2.553-22.977z",
  "champagne-cork": "M255.4 23.36c4.3 9.66 13.2 22.08 25.9 34.75 18 17.99 42.6 36.94 68.5 53.39 25.9 16.5 53 30.6 75.6 39.2 11.3 4.2 21.6 7.1 29.7 8.3 3.4.5 6.4.7 8.9.6-22.2-33.8-56.4-66.36-94.5-91.13-37.3-24.25-78.1-40.9-114.1-45.11zm-18.1 4.13c-41.7 28.17-56 76.31-65.5 124.01 8.1 17.3 35.4 46.3 71.3 72.1 36.6 26.3 81.9 50.1 123.5 60.3 34.5-8.8 56.1-26.4 71.3-48.1 12.4-17.6 20.4-38 26.7-58.1-3.9.1-8-.3-12.2-.9-10-1.4-21.2-4.7-33.4-9.3-22.6-8.6-48.2-21.8-73.3-37.3l-52.5 48.1 24.4-66.8c-18.3-13.05-35.2-26.88-49-40.67-14.7-14.63-26.3-28.9-31.3-43.34zM184 197.5L48.21 359l-.22.3c-.5.5-.63.6-.63 1.7s.28 3.2 1.45 6c2.35 5.6 7.92 13.6 15.85 22.2.57.6 1.18 1.3 1.78 1.9l27.01-22.9-19.34 30.6c15.51 15 36.19 31.3 57.99 45.7 21.1 14 43.4 26.3 62.6 34.3l37.8-71.3-12.1 79.6c6 1.3 11.2 1.7 14.9 1.4 6-.6 7.6-1.8 8.9-5.1l.1-.2 87.2-191.3c-8.4-3.1-16.9-6.6-25.3-10.5L278.9 308l11.8-34.1c-20.6-10.6-40.3-22.9-58.1-35.7-18.7-13.4-35.3-27.2-48.6-40.7z",
  "bow-tie": "M51.855 169.203C31.677 191.101 21 223.381 21 256s10.677 64.9 30.855 86.797c15.674-.505 44.822-4.243 73.961-11.527 21.772-5.443 43.342-13.134 58.973-21.8-5.558-6.025-8.448-13.975-10.55-22.91a107.81 107.81 0 0 1-1.323-6.603l-58.443 16.697-4.946-17.308 61.588-17.596c-.068-1.912-.115-3.83-.115-5.75s.047-3.838.115-5.75l-61.588-17.596 4.946-17.308 58.443 16.697a107.81 107.81 0 0 1 1.322-6.604c2.103-8.934 4.993-16.884 10.551-22.91-15.631-8.665-37.2-16.356-58.973-21.799-29.14-7.284-58.287-11.022-73.96-11.527zm408.29 0c-15.674.505-44.822 4.243-73.961 11.527-21.772 5.443-43.342 13.134-58.973 21.8 5.558 6.025 8.448 13.975 10.55 22.91.505 2.14.94 4.35 1.323 6.603l58.443-16.697 4.946 17.308-61.588 17.596c.068 1.912.115 3.83.115 5.75s-.047 3.838-.115 5.75l61.588 17.596-4.946 17.308-58.443-16.697a107.81 107.81 0 0 1-1.322 6.604c-2.103 8.934-4.993 16.884-10.551 22.91 15.631 8.665 37.2 16.356 58.973 21.799 29.14 7.284 58.287 11.022 73.96 11.527C480.324 320.899 491 288.619 491 256s-10.677-64.9-30.855-86.797zM256 205c-13.571 0-27.173.992-37.957 2.867-10.784 1.876-18.862 5.678-19.68 6.496-1.878 1.879-4.809 7.578-6.601 15.198C189.969 237.18 189 246.6 189 256c0 9.4.969 18.82 2.762 26.44 1.792 7.619 4.723 13.318 6.601 15.197.818.818 8.896 4.62 19.68 6.496C228.827 306.008 242.429 307 256 307c13.571 0 27.173-.992 37.957-2.867 10.784-1.876 18.862-5.678 19.68-6.496 1.878-1.879 4.809-7.578 6.601-15.198C322.031 274.82 323 265.4 323 256c0-9.4-.969-18.82-2.762-26.44-1.792-7.619-4.723-13.318-6.601-15.197-.818-.818-8.896-4.62-19.68-6.496C283.173 205.992 269.571 205 256 205z",
  "grapes": "M277.28 18.094c2.42 33.67-.094 66.692-8.967 99.187-.552-2.168-1.15-4.308-1.813-6.436-9.355-30.034-29.53-55.765-61.313-75.313-21.642-16.548-60.26-23.695-113.437-8.343 2.25 22.26 45.452 24.822 60.156 26.844C123.012 60.4 91.11 85.214 48.53 90.25c39.324 20.744 92.66 4.396 129.064-11.688-1.873 17.715-13.69 29.033-24.53 59.594 47.832-11.062 70.85-37.418 72.155-62.562 11.173 12.212 18.763 25.81 23.436 40.812 3.505 11.25 5.34 23.392 5.594 36.344 3.873 4.97 6.9 10.635 8.813 16.78 5.315-3.01 11.198-5.134 17.437-6.155 6.107-14.92 12.983-27.09 20.53-36.156 14.88-17.87 30.967-24.548 53.5-20.19l.033-.155c32.603 22.698 24.114 60.97 12.25 89.375 21.587-6.676 33.4-19.928 33.437-42.97 17.947 11.77 25.423 31.093 30.563 52.064 7.22-21.503 5.772-44.784-12.782-64.844l43.345 16.5c-27.924-33.363-54.318-68.923-105.28-68.688-26.457-4.45-49.91 4.967-67.376 24.563 7.41-31.25 9.436-62.938 7.28-94.78h-18.72zM212.53 150.97c-19.002 0-34.218 15.184-34.218 34.186 0 6.81 1.963 13.127 5.344 18.438 3.66-.807 7.452-1.25 11.344-1.25 13.056 0 25.03 4.807 34.28 12.72 10.44-5.836 17.44-17.008 17.44-29.908 0-19.002-15.186-34.187-34.19-34.187zm-58.405 18.686c-19.003 0-34.22 15.185-34.22 34.188 0 15.977 10.75 29.295 25.47 33.125 4.004-10.795 11.44-19.943 20.97-26.126-4.267-7.615-6.72-16.384-6.72-25.688 0-5.082.74-9.997 2.094-14.656-2.44-.544-4.984-.844-7.595-.844zm134.906 11.688c-19.002 0-34.217 15.185-34.217 34.187 0 3.495.51 6.866 1.468 10.032 4.125-1.04 8.44-1.593 12.876-1.593 16.203 0 30.745 7.38 40.47 18.936 8.274-6.225 13.593-16.133 13.593-27.375 0-19-15.186-34.186-34.19-34.186zM195 221.03c-19.003 0-34.22 15.218-34.22 34.22S176 289.47 195 289.47s34.22-15.218 34.22-34.22-15.217-34.22-34.22-34.22zm147.156 7.032c-.594 0-1.195.002-1.78.032-3.13 12.737-10.908 23.675-21.407 30.937 2.01 5.575 3.092 11.566 3.092 17.814 0 4.15-.523 8.182-1.437 12.062 5.863 4.74 13.34 7.563 21.53 7.563 19.004 0 34.22-15.218 34.22-34.22s-15.216-34.188-34.22-34.188zm-73 14.594c-8.17 0-15.644 2.82-21.5 7.53.16 1.673.25 3.352.25 5.064 0 12.203-4.18 23.462-11.187 32.438 4.49 13.63 17.23 23.375 32.436 23.375 19.003 0 34.22-15.217 34.22-34.22 0-19.002-15.217-34.187-34.22-34.187zm-144.25 11.094c-19.003 0-34.187 15.216-34.187 34.22 0 11.956 6.024 22.397 15.218 28.5 4.38-20.14 20.305-36.045 40.437-40.44-2.357-5.47-3.817-11.402-4.188-17.624-5.063-2.95-10.953-4.656-17.28-4.656zm32.72 39.72c-19.004 0-34.22 15.184-34.22 34.186 0 19.003 15.217 34.22 34.22 34.22 19 0 34.186-15.217 34.186-34.22 0-7.704-2.484-14.777-6.718-20.47-10.17-1.946-19.338-6.793-26.563-13.686-.3-.008-.603-.03-.905-.03zM222 300.686c-4.825 2.887-10.135 5.02-15.78 6.25 2.737 6.375 4.28 13.366 4.28 20.72 0 10.833-3.3 20.933-8.938 29.343 6.227 6.618 15.09 10.72 24.97 10.72 19.002 0 34.218-15.218 34.218-34.22 0-1.527-.122-3.028-.313-4.5-16.79-2.815-30.95-13.604-38.437-28.313zm91.03 5.657c-7.686 11.375-19.688 19.607-33.592 22.375 5.016 12.622 17.287 21.467 31.78 21.467 19.003 0 34.22-15.185 34.22-34.187 0-.313-.024-.627-.032-.938-1.075.066-2.16.094-3.25.094-10.745 0-20.76-3.25-29.125-8.812zm-38 48.125c-4.6 10.558-12.534 19.36-22.467 25.03 3.98 14.483 17.154 25 32.968 25 19.004 0 34.19-15.185 34.19-34.188 0-.71-.022-1.425-.064-2.125-2.75.445-5.567.688-8.437.688-13.967 0-26.708-5.495-36.19-14.406zm-86.31 15.936c-5.773 4.222-12.433 7.27-19.626 8.875-.816 2.942-1.28 6.036-1.28 9.25 0 19.004 15.184 34.19 34.186 34.19 19.002 0 34.22-15.186 34.22-34.19 0-1.006-.042-2.015-.126-3-3.103.575-6.3.876-9.563.876-14.775 0-28.19-6.147-37.81-16zm-61.282.625c-2.582 4.822-4.032 10.332-4.032 16.22 0 19.002 15.217 34.188 34.22 34.188.992 0 1.966-.044 2.936-.125-7.16-9.024-11.437-20.424-11.437-32.782 0-2.914.26-5.77.72-8.56-8.234-1.228-15.854-4.355-22.407-8.94zm122.968 38.72c-1.208 2.733-2.647 5.342-4.28 7.813 10.19 8.923 16.945 21.68 17.968 35.968 17.506-.66 31.472-14.26 32.75-31.592-3.65.802-7.43 1.25-11.313 1.25-13.452 0-25.763-5.1-35.124-13.438zm-17.094 21.313c-8.777 6.49-19.612 10.343-31.312 10.343-6.638 0-12.98-1.245-18.844-3.5-3.78 5.503-6 12.167-6 19.406 0 19.003 15.185 34.22 34.188 34.22 19.002 0 34.22-15.217 34.22-34.22 0-10.61-4.755-19.998-12.25-26.25z",
  "wine-glass": "M148.97 22.47l-6.25.093-2.564 6.156c-13.235 37.556-21.28 79-21.28 118.093 0 53.777 14.848 93.17 39.874 118.875 18.945 19.458 43.36 30.696 70.156 35 17.09 48.115 16.085 101.005-2.562 148.687-30.555 5.118-60.254 18.273-86.313 39.5h231.22c-26.066-21.23-55.75-34.384-86.313-39.5-18.667-47.734-19.62-100.686-2.468-148.844 26.58-4.382 50.84-15.552 69.75-34.842 25.184-25.692 40.186-65.08 40.186-118.875 0-39.093-8.045-80.537-21.28-118.094l-2.188-6.25h-219.97zm6.75 18.686h199.843c7.25 21.815 12.64 44.904 15.593 67.72h-231.03c2.953-22.816 8.344-45.905 15.593-67.72zm-17.47 86.406h234.78c.45 6.49.69 12.912.69 19.25 0 50.357-13.716 84.26-34.845 105.813-21.13 21.554-50.295 31.406-83.53 31.406-33.238 0-62.247-9.863-83.22-31.405s-34.563-55.437-34.563-105.813c0-6.338.24-12.76.688-19.25z"
};
const HDR_ICONS = [["bow-tie", "Nœud papillon"], ["wine-glass", "Verre"], ["grapes", "Grappe"],
  ["corkscrew", "Tire-bouchon"], ["wine-bottle", "Bouteille"], ["champagne-cork", "Bouchon"]];

// ── Import CellarTracker, Vivino, Excel, Vinotag (v8.0.2) ────────────────────
// Le fichier est lu dans le navigateur : rien à déposer sur le serveur.
const impNorm = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
// Champ → intitulés de colonnes reconnus, du plus sûr au plus vague
const IMP_FIELDS = {
  name:        ["Nom du vin", "wine", "wine name", "nom du vin", "nom", "vin", "cuvee", "userwine1", "designation"],
  producer:    ["Domaine", "producer", "winery", "domaine", "producteur", "chateau", "wine domain"],
  vintage:     ["Millésime", "vintage", "millesime", "annee", "millesime year"],
  qty:         ["Nombre de bouteilles", "quantity", "user cellar count", "quantite", "qte", "nombre de bouteilles", "nb bouteilles", "nombre", "nb", "bouteilles", "bottle quantity", "stock", "qty"],
  type:        ["Couleur", "wine type", "type de vin", "type", "couleur", "color", "colour", "category"],
  appellation: ["Appellation", "appellation"],
  region:      ["Région", "region", "wine region"],
  country:     ["Pays", "country", "pays", "wine country"],
  grapes:      ["Cépages", "varietal", "master varietal", "cepages", "cepage", "grapes"],
  size:        ["Format", "bottle size", "size", "format", "contenance", "taille"],
  price_paid:  ["Prix d'achat", "prix d achat", "prix achat", "purchase price", "bottle cost", "price", "bottle buying price", "cout", "prix paye", "prix"],
  price:       ["Valeur actuelle", "valuation", "myvalue", "my value", "valeur actuelle", "valeur", "ctvalue", "ct value", "prix actuel", "estimation", "bottle real price"],
  drink_from:  ["À boire à partir de", "beginconsume", "begin consume", "a boire a partir de", "a boire de", "a partir de", "debut apogee", "apogee debut", "wine apogee start"],
  drink_until: ["À boire avant", "endconsume", "end consume", "a boire avant", "jusqu a", "fin apogee", "apogee fin", "wine apogee end"],
  window:      ["Apogée (« 2025 - 2032 »)", "drinking window", "apogee", "garde"],
  added:       ["Date d'achat", "purchase date", "purchasedate", "date d achat", "date achat", "delivery date", "last bottle added"],
  store:       ["Lieu d'achat", "store", "store name", "storename", "lieu d achat", "magasin", "caviste", "fournisseur", "boutique"],
  place:       ["Emplacement", "bin", "location", "emplacement", "casier", "rangement"],
  notes:       ["Commentaire", "bottle note", "private note", "personal note", "commentaire", "commentaires", "remarques", "notes", "wine comment"],
};
const IMP_COUNTRY = { france: "France", italy: "Italie", spain: "Espagne", portugal: "Portugal", germany: "Allemagne", austria: "Autriche", switzerland: "Suisse", "united states": "États-Unis", usa: "États-Unis", argentina: "Argentine", chile: "Chili", australia: "Australie", "south africa": "Afrique du Sud", "new zealand": "Nouvelle-Zélande", greece: "Grèce", hungary: "Hongrie", lebanon: "Liban" };
const IMP_REGION = { burgundy: "Bourgogne", rhone: "Vallée du Rhône", "rhone valley": "Vallée du Rhône", "northern rhone": "Vallée du Rhône", "southern rhone": "Vallée du Rhône", "loire valley": "Val de Loire", loire: "Val de Loire", "languedoc roussillon": "Languedoc-Roussillon", languedoc: "Languedoc-Roussillon", "southwest france": "Sud-Ouest", "sud ouest": "Sud-Ouest", corsica: "Corse", savoy: "Savoie", tuscany: "Toscane", piedmont: "Piémont", "vallee du rhone": "Vallée du Rhône", "val de loire": "Val de Loire", bourgogne: "Bourgogne", toscana: "Toscane", piemonte: "Piémont" };
const impType = (v) => {
  const t = " " + impNorm(v) + " ";
  if (!t.trim()) return "";
  if (/sparkl|effervesc|champagne|cremant|mousseux|petillant|prosecco|cava/.test(t)) return "sparkling";
  if (/dessert|sweet|fortif|moelleux|liquoreux|doux|porto? |sauternes/.test(t)) return "dessert";
  if (/ros[ei]/.test(t)) return "rose";
  if (/white|blanc|weiss|bianco/.test(t)) return "white";
  if (/red|rouge|rosso|tinto/.test(t)) return "red";
  return "";
};
const impNum = (v) => { const s = String(v ?? "").replace(/[^\d.,-]/g, ""); if (!s) return 0; const c = s.lastIndexOf(","), d = s.lastIndexOf("."); const n = parseFloat(c > d ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "")); return n > 0 ? n : 0; };
const impYear = (v) => { const m = String(v ?? "").match(/\b(1[89]\d\d|20\d\d)\b/g); return m ? m[m.length - 1] : ""; };
const impDate = (v) => {
  const s = String(v ?? "").trim(); let m;
  if (/^\d{5}(\.\d+)?$/.test(s)) return new Date((parseFloat(s) - 25569) * 864e5).toISOString().slice(0, 10);   // date Excel
  if ((m = s.match(/^(\d{4})-(\d\d)-(\d\d)/))) return m[0];
  if ((m = s.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})/))) { let [, a, b, y] = m; if (+b > 12) [a, b] = [b, a]; return `${y}-${b.padStart(2, "0")}-${a.padStart(2, "0")}`; }
  return "";
};
const impSize = (v) => {
  const s = String(v ?? "").toLowerCase().replace(",", "."); if (!s.trim()) return "75cl";
  if (/magnum/.test(s)) return /double/.test(s) ? "300cl" : "150cl"; if (/demi|half/.test(s)) return "37.5cl";
  const n = parseFloat(s); if (!n) return "75cl"; const cl = /ml/.test(s) ? n / 10 : /cl/.test(s) ? n : n <= 18 ? n * 100 : n > 100 ? n / 10 : n;
  return BOTTLE_SIZES.map(([k]) => k).sort((a, b) => Math.abs(parseFloat(a) - cl) - Math.abs(parseFloat(b) - cl))[0];
};
// Fichier zip (Excel et export Vivino) : le navigateur sait décompresser tout seul
const impZip = (buf) => {
  const d = new DataView(buf), out = {}; let e = buf.byteLength - 22;
  while (e >= 0 && d.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error("Fichier illisible.");
  for (let i = 0, p = d.getUint32(e + 16, true), n = d.getUint16(e + 10, true); i < n; i++) {
    const nl = d.getUint16(p + 28, true), name = new TextDecoder().decode(new Uint8Array(buf, p + 46, nl)), how = d.getUint16(p + 10, true), size = d.getUint32(p + 20, true), at = d.getUint32(p + 42, true);
    out[name] = async () => {
      const raw = new Uint8Array(buf, at + 30 + d.getUint16(at + 26, true) + d.getUint16(at + 28, true), size);
      if (!how) return raw.slice().buffer;
      let ds; try { ds = new DecompressionStream("deflate-raw"); } catch (x) { throw new Error("Ce navigateur ne sait pas ouvrir ce fichier. Enregistrez-le en CSV."); }
      return new Response(new Blob([raw]).stream().pipeThrough(ds)).arrayBuffer();
    };
    p += 46 + nl + d.getUint16(p + 30, true) + d.getUint16(p + 32, true);
  }
  return out;
};
const impText = (buf) => { try { return new TextDecoder("utf-8", { fatal: true }).decode(buf).replace(/^\ufeff/, ""); } catch (e) { return new TextDecoder("windows-1252").decode(buf); } };
const impCsv = (text) => {
  const head = text.slice(0, 4000).split(/\r?\n/)[0], sep = ["\t", ";", ","].sort((a, b) => head.split(b).length - head.split(a).length)[0];
  const rows = []; let r = [], c = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const k = text[i];
    if (q) { if (k === '"') { if (text[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += k; }
    else if (k === '"' && !c) q = true;
    else if (k === sep) { r.push(c); c = ""; }
    else if (k === "\n") { r.push(c.replace(/\r$/, "")); rows.push(r); r = []; c = ""; }
    else c += k;
  }
  if (c || r.length) { r.push(c); rows.push(r); }
  return rows;
};
const impXlsx = async (zip) => {
  const xml = async (n) => zip[n] ? new DOMParser().parseFromString(impText(await zip[n]()), "application/xml") : null;
  const tag = (x, n) => [...(x?.getElementsByTagNameNS("*", n) || [])], txt = (x) => tag(x, "t").map((t) => t.textContent).join("");
  const strings = tag(await xml("xl/sharedStrings.xml"), "si").map(txt);
  const sheets = Object.keys(zip).filter((n) => /^xl\/worksheets\/[^/]+\.xml$/.test(n)).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  let best = [];
  for (const n of sheets) {                      // la feuille la plus remplie est la bonne
    const rows = tag(await xml(n), "row").map((r) => { const o = []; for (const c of tag(r, "c")) {
      const col = [...(c.getAttribute("r") || "").replace(/\d/g, "")].reduce((a, k) => a * 26 + k.charCodeAt(0) - 64, 0) - 1, t = c.getAttribute("t"), v = tag(c, "v")[0]?.textContent ?? "";
      o[col < 0 ? o.length : col] = t === "s" ? strings[+v] ?? "" : t === "inlineStr" ? txt(c) : v;
    } return Array.from(o, (x) => x ?? ""); });
    if (rows.length > best.length) best = rows;
  }
  return best;
};
const impMap = (head) => {
  const h = head.map(impNorm), map = {}, used = new Set();
  for (const [f, [, ...names]] of Object.entries(IMP_FIELDS)) for (const n of names) { const i = h.findIndex((x, j) => x === n && !used.has(j)); if (i >= 0) { map[f] = i; used.add(i); break; } }
  return map;
};
// Lit le fichier et renvoie { source, head, rows, map }
const impRead = async (file) => {
  const buf = await file.arrayBuffer(), sig = new Uint8Array(buf, 0, Math.min(2, buf.byteLength)); let rows, inner = file.name;
  if (sig[0] === 0x50 && sig[1] === 0x4b) {
    const zip = impZip(buf);
    if (zip["xl/workbook.xml"]) rows = await impXlsx(zip);
    else { const n = Object.keys(zip).find((k) => /(^|\/)cellar\.csv$/i.test(k)); if (!n) throw new Error("Ce fichier zip ne contient pas de cave (cellar.csv)."); inner = n; rows = impCsv(impText(await zip[n]())); }
  } else if (sig[0] === 0xd0 && sig[1] === 0xcf) throw new Error("Ancien format Excel (.xls). Enregistrez-le en .xlsx ou en CSV.");
  else rows = impCsv(impText(buf));
  rows = rows.filter((r) => r.some((c) => String(c).trim()));
  // La ligne des titres n'est pas toujours la première (tableau Excel avec un intitulé au-dessus)
  let at = 0, score = 0; rows.slice(0, 15).forEach((r, i) => { const s = Object.keys(impMap(r)).length; if (s > score) { score = s; at = i; } });
  const head = (rows[at] || []).map((x) => String(x).trim()), h = head.map(impNorm);
  const source = h.includes("iwine") || h.includes("beginconsume") ? "CellarTracker" : h.includes("user cellar count") || (h.includes("winery") && h.includes("wine name")) ? "Vivino" : h.includes("wine name") && h.includes("bottle quantity") ? "Vinotag" : /\.xlsx$/i.test(file.name) ? "Excel" : "Tableau";
  return { source, file: file.name, inner, head, rows: rows.slice(at + 1), map: impMap(head) };
};
// Lignes → vins : une ligne par bouteille ou par vin, le tout regroupé
const impWines = ({ rows, map, source }) => {
  const by = new Map();
  for (const r of rows) {
    const g = (f) => map[f] == null ? "" : String(r[map[f]] ?? "").trim();
    let name = g("name"); const producer = g("producer");
    if (source === "Vivino" && producer && !impNorm(name).includes(impNorm(producer))) name = `${producer} ${name}`.trim();
    if (!name) name = producer; if (!name) continue;
    const y0 = impYear(g("vintage")), vintage = +y0 > 1800 ? y0 : g("vintage") ? "" : impYear(name);
    if (vintage) name = name.replace(new RegExp(`\\s*\\b${vintage}\\b\\s*`), " ").trim() || name;
    const size = impSize(g("size")), key = [impNorm(name), vintage, size].join("|"), qty = map.qty == null ? 1 : g("qty") === "" ? 1 : Math.round(impNum(g("qty")));
    if (!qty) continue;                          // vin noté mais plus en cave
    const win = g("window").match(/(19|20)\d\d/g) || [], paid = impNum(g("price_paid")), co = impNorm(g("country")), re = impNorm(g("region")), app = g("appellation");
    let w = by.get(key);
    if (!w) by.set(key, w = { name, vintage, size, qty: 0, paid: 0, paidN: 0, places: [], producer, type: impType(g("type")) || impType(app), appellation: /^unknown/i.test(app) ? "" : app, region: IMP_REGION[re] || (/^unknown/i.test(g("region")) ? "" : g("region")), country: IMP_COUNTRY[co] || g("country"), grapes: g("grapes"),
      price: impNum(g("price")), drink_from: (impYear(g("drink_from")) || win[0] || "").replace("9999", ""), drink_until: (impYear(g("drink_until")) || win[1] || "").replace("9999", ""), added_date: impDate(g("added")), provenance: g("store"), notes: g("notes") });
    w.qty += qty; if (paid) { w.paid += paid * qty; w.paidN += qty; } if (g("place")) w.places.push(g("place"));
  }
  return [...by.values()].map((w) => ({ ...w, price_paid: w.paidN ? Math.round(w.paid / w.paidN * 100) / 100 : 0 })).map((w) => ({ ...w, price: w.price || w.price_paid }));
};

// ── En-tête personnalisable (v8.0.0) ─────────────────────────────────────────
// Trois cases au choix. `num` : la case affiche un chiffre ; sinon c'est un raccourci
// (icône). `menu` : fonction à part entière, donc présente dans le menu ⋯ tant qu'elle
// n'est pas affichée — rien ne devient inaccessible, rien n'apparaît deux fois.
const HDR_TILES = {
  bottles: { label: "bouteilles",  name: "Bouteilles",         icon: "🍾", menu: "Liste des bouteilles", num: (c) => c.bottles },
  racks:   { label: "casiers",     name: "Casiers",            icon: "🗄️", menu: "Liste des casiers",    num: (c) => c.racks },
  value:   { label: "valeur",      name: "Valeur",             icon: "💶", menu: "Valeur de la cave",    num: (c) => c.value > 0 ? `${Math.round(c.value).toLocaleString("fr-FR")} €` : "—" },
  ready:   { label: "à boire",     name: "À boire",            icon: "🕐", num: (c) => c.ready },
  free:    { label: "places",      name: "Places libres",      icon: "⬚",  num: (c) => c.free },
  map:     { label: "carte",       name: "Carte des vins",     icon: "🌍", menu: "Carte des vins" },
  journal: { label: "journal",     name: "Journal",            icon: "📓", menu: "Journal" },
  rebuy:   { label: "à racheter",  name: "À racheter",         icon: "🛒", menu: "À racheter", num: (c) => c.rebuy },
  bulk:    { label: "sélection",   name: "Sélection multiple", icon: "☑️", menu: "Sélection multiple" },
};
const HDR_TILES_DEFAULT = ["bottles", "racks", "value"];
// Liste sûre : 3 cases, clés connues, sans doublon ("" = case vide)
const hdrTilesClean = (v) => {
  if (!Array.isArray(v)) return [...HDR_TILES_DEFAULT];
  const seen = new Set();
  return [0, 1, 2].map((i) => (HDR_TILES[v[i]] && !seen.has(v[i])) ? (seen.add(v[i]), v[i]) : "");
};
const hdrIconSVG = (name, size = 16) =>
  `<svg viewBox="0 0 512 512" width="${size}" height="${size}" class="hdr-ico" aria-hidden="true">` +
  `<path fill="currentColor" d="${HDR_ICON_PATHS[name] || HDR_ICON_PATHS.corkscrew}"/></svg>`;

// ── Ombres de la vue 3D : deux implémentations conservées, au choix ───────────
// false (DÉFAUT, ACTIF) : ombre de CONTACT — un halo radial léger posé sous chaque
//   bouteille. Quasi gratuit en GPU (recommandé, surtout mobile/WebView).
// true  (INACTIF)        : ombres PCF PROJETÉES — vraie shadow map 2048² (bouteilles,
//   planches, cadre, ombres inter-étagères, directionnelles). Plus réaliste mais
//   lourd : c'est ce qui saturait le contexte WebGL (pertes de contexte / crash).
// Le code des DEUX modes est présent ci-dessous, gardé par cette constante :
// passer à `true` réactive intégralement les ombres PCF, sans rien réécrire.
const SHADOWS_3D_PCF = false;

// ── Classe principale ──────────────────────────────────────────────────────────

class MillesimeCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._hass       = null;
    this._data       = null;
    this._filter     = "all";
    this._filterEvent= "all";
    this._selected   = null;  // id bouteille sélectionnée
    this._searchHits = null;  // vins trouvés par la recherche, mis en évidence (Set d'ids)
    this._modal      = null;
    this._modalStyle = null;
    this._unsubs        = [];
    this._pendingRender = false;
    this._view       = "2d";  // "2d" | "dot" | "3d"
    this._viewTouched = false; // l'utilisateur a basculé manuellement (prime sur default_view)
    this._filtersOpen = false; // sous-menu repliable
    this._somMode   = "open";      // section du Sommelier : "open" | "audit" | "opp"
    this._filterTab = "accords";   // onglet actif de « À ouvrir »
    this._occasionFilter = "";     // occasion sélectionnée (surbrillance cave)
    let lblMode = "both";
    try { lblMode = localStorage.getItem("millesime-labelmode") || "both"; } catch (e) {}
    this._labelMode = ["plate", "bubble", "both"].includes(lblMode) ? lblMode : "both"; // repères 3D
    let aMode = "radar";
    try { aMode = localStorage.getItem("millesime-aroma-mode") || "radar"; } catch (e) {}
    this._aromaMode = ["radar", "bars"].includes(aMode) ? aMode : "radar";   // profil aromatique
    let autoAI = "1";
    try { autoAI = localStorage.getItem("millesime-auto-ai") ?? "1"; } catch (e) {}
    this._autoAI = autoAI !== "0";                                           // IA auto dans les accords
    this._three      = null;  // contexte WebGL (vue 3D)
    this._threeModP  = null;  // promesse du module three.js (chargé une fois)
    this._bulkMode   = false; // mode sélection multiple sur la vue cave
    this._bulkSel    = new Map(); // clé `${rackId}:${slot}` → { wine_id, rack_id, slot }
    this._journalTab = "tasting"; // onglet actif du journal ("tasting" | "exits")
    this._journalPendingOnly = false; // filtre "⏳ À noter" dans le journal
    // v7.3.0 — Verrouillage de l'édition des casiers (demandé par Usernet).
    // Une fois la cave décrite, les boutons Modifier / Déplacer / Supprimer
    // n'ont plus d'utilité quotidienne et exposent à une fausse manœuvre sur
    // un tableau de bord tactile. Jusqu'en 7.6.0, réglage par APPAREIL.
    //
    // v7.6.1 — le réglage suit désormais le COMPTE Home Assistant
    // (frontend/get_user_data). Par appareil, il « s'oubliait » : l'app mobile
    // change d'adresse entre la maison et l'extérieur, et chaque adresse a son
    // propre localStorage. localStorage ne sert plus que de cache, pour que la
    // cave s'affiche tout de suite dans le bon état avant la réponse du serveur.
    let rackLock = null;
    try { rackLock = localStorage.getItem("millesime-rack-lock"); } catch (e) {}
    this._rackLock = rackLock === "1";
    this._rackLockStored = rackLock === "0" || rackLock === "1";   // choix fait avant la 7.6.1
    let anim = null;
    try { anim = localStorage.getItem("millesime-shelf-anim"); } catch (e) {}
    this._shelfAnim = ["slow", "fast", "off"].includes(anim) ? anim : "slow";   // clayettes de la vue 3D
    this._openShelf = null;          // clayette ouverte : « casier|étagère »
    this._locateNew = false;         // « Localiser » vient d'être demandé
    this._userPrefsWait = {};        // choix faits avant la réponse du serveur
    // En-tête (v8.0.0) : compte HA, avec un cache par appareil pour l'affichage immédiat
    let hdr = null;
    try { hdr = JSON.parse(localStorage.getItem("millesime-header") || "null"); } catch (e) {}
    // Reprise de l'icône choisie avant la 8.0.0 pour « Sommelier » ou « À ouvrir »
    let oldIco = null;
    try { oldIco = localStorage.getItem("millesime-ico-som") || localStorage.getItem("millesime-ico-open"); } catch (e) {}
    this._hdrTiles = hdrTilesClean(hdr?.tiles);
    this._hdrIcon  = HDR_ICON_PATHS[hdr?.icon] ? hdr.icon : HDR_ICON_PATHS[oldIco] ? oldIco : "bow-tie";
    this._userPrefsOff = false;      // HA trop ancien ou refus : on reste par appareil
  }

  // ── Préférences du compte Home Assistant (v7.6.1) ─────────────────────────────
  // Stockées par HA lui-même, par utilisateur : elles suivent le compte sur tous
  // ses appareils et toutes ses adresses (locale, Nabu Casa…). Une tablette
  // murale connectée avec un autre compte garde donc son propre réglage.
  async _loadUserPrefs() {
    if (this._userPrefsLoading) return;
    this._userPrefsLoading = true;
    let res;
    try {
      res = await this._hass.connection.sendMessagePromise(
        { type: "frontend/get_user_data", key: MM_USER_PREFS_KEY });
    } catch (e) {
      this._userPrefsOff = true;          // on garde le réglage de l'appareil
      return;
    }
    const server = this._prefsObj(res?.value);
    // Un choix fait pendant la lecture est le plus récent : il gagne sur le serveur.
    // Reprise : le verrou posé sur cet appareil avant la 7.6.1 devient celui du compte.
    const wait = this._userPrefsWait;
    if (typeof server.rack_lock !== "boolean" && this._rackLockStored) wait.rack_lock ??= this._rackLock;
    this._userPrefsReady = true;
    const prefs = { ...server, ...wait };
    if (typeof prefs.rack_lock === "boolean") this._setRackLockLocal(prefs.rack_lock);
    if (prefs.header) this._setHeaderLocal(prefs.header);
    if (Object.keys(wait).length) this._saveUserPrefs(wait);
    this._userPrefsWait = {};
  }

  _prefsObj(v) { return (v && typeof v === "object" && !Array.isArray(v)) ? { ...v } : {}; }

  // Enregistre une partie des préférences. HA stocke l'objet entier : on relit donc
  // juste avant d'écrire, sinon une tablette ouverte depuis des jours effacerait un
  // réglage changé entre-temps sur le téléphone.
  async _saveUserPrefs(patch) {
    if (this._userPrefsOff || !this._hass?.connection) return;
    if (!this._userPrefsReady) { Object.assign(this._userPrefsWait, patch); return; }
    const conn = this._hass.connection;
    this._prefsQueue = (this._prefsQueue || Promise.resolve()).then(async () => {
      try {
        const cur = await conn.sendMessagePromise({ type: "frontend/get_user_data", key: MM_USER_PREFS_KEY });
        await conn.sendMessagePromise({ type: "frontend/set_user_data", key: MM_USER_PREFS_KEY,
          value: { ...this._prefsObj(cur?.value), ...patch } });
      } catch (e) {
        console.warn("[Millésime] préférences du compte non enregistrées :", e);
      }
    });
    return this._prefsQueue;
  }

  // En-tête : applique à l'écran et garde une copie sur l'appareil
  _setHeaderLocal({ tiles, icon } = {}) {
    const before = JSON.stringify([this._hdrTiles, this._hdrIcon]);
    if (tiles) this._hdrTiles = hdrTilesClean(tiles);
    if (HDR_ICON_PATHS[icon]) this._hdrIcon = icon;
    try { localStorage.setItem("millesime-header", JSON.stringify({ tiles: this._hdrTiles, icon: this._hdrIcon })); } catch (e) {}
    if (before === JSON.stringify([this._hdrTiles, this._hdrIcon])) return;
    if (this._modal && this._modalType !== "custom") this._pendingRender = true;
    else this._render();
  }

  // Applique l'état du verrou à l'écran et dans le cache de l'appareil.
  _setRackLockLocal(on) {
    const changed = this._rackLock !== !!on;
    this._rackLock = !!on;
    try { localStorage.setItem("millesime-rack-lock", this._rackLock ? "1" : "0"); } catch (e) {}
    if (!changed) return;
    if (!this._modal) this._render();
    else this._pendingRender = true;
  }

  /** Les boutons d'édition des casiers sont-ils masqués sur cet appareil ? */
  _racksLocked() { return !!this._rackLock; }

  setConfig(config) {
    this._config = config || {};
    // Priorité : choix manuel mémorisé (localStorage) > default_view YAML > 3D.
    // bottle_style: dot accepté comme alias déprécié.
    if (!this._viewTouched) {
      let saved = null;
      try { saved = localStorage.getItem("millesime-view"); } catch (e) {}
      if (saved === "2d" || saved === "dot" || saved === "3d") {
        this._view = saved;
      } else {
        const dv = normKey(this._config.default_view);
        this._view = dv === "2d" || dv === "dot" ? dv
          : this._config.bottle_style === "dot" ? "dot" : "3d";
      }
    }
    this._applyConfigColors();
    this._renderLoading();
  }

  _applyConfigColors() {
    const cfg = this._config;
    const set = (prop, val) => val
      ? this.style.setProperty(prop, val)
      : this.style.removeProperty(prop);
    set('--accent',         cfg.accent_color);
    set('--accent-h',       cfg.accent_hover_color);
    set('--header-accent',  cfg.header_accent_color || cfg.accent_color);
    set('--num',            cfg.accent_color);
    set('--wood-dk',        cfg.wood_dark);
    set('--wood-md',        cfg.wood_mid);
    set('--wood-lt',        cfg.wood_light);
    set('--gold',           cfg.gold_color);
    const serifName = cfg.font_serif || 'Playfair Display';
    const sansName  = cfg.font_sans  || 'Inter';
    this._fontSerif = `'${serifName}', serif`;
    this._fontSans  = `'${sansName}', sans-serif`;
    set('--font-serif', this._fontSerif);
    set('--font-sans',  this._fontSans);
    this.style.fontFamily = this._fontSans;
    this._injectFonts(serifName, sansName, cfg.font_url);
    if (cfg.font_size) {
      // Réglage explicite : taille fixe (priorité à la config YAML)
      this._fsBase = parseFloat(cfg.font_size) || 14;
      this.style.fontSize = this._fsBase + 'px';
      set('--fs-base', this._fsBase + 'px');
      this._fsModalCss = this._fsBase + 'px';
    } else {
      // Base FLUIDE par défaut : suit la largeur de la CARTE (unité cqi résolue via
      // le conteneur :host), bornée 13–18px. Tout le texte étant en em, l'ensemble
      // s'adapte en continu — y compris vers le HAUT sur grand écran (Full HD), où
      // l'ancien plafond 15px (atteint dès ~440px) bridait la carte. Appliquée sur
      // .card car un conteneur ne peut pas se mesurer lui-même (cqi sur :host
      // viserait le viewport).
      this._fsBase = 15;                       // médiane pour les calculs JS (labels 2D)
      this.style.removeProperty('font-size');
      // Pas d'inline : le défaut vient de :host (CARD_CSS) → surchargeable par card-mod.
      this.style.removeProperty('--fs-base');
      // Popups hors conteneur (document.body) → fluide en vw au lieu de cqi (cqi y
      // viserait le viewport). Plancher 14px (confort des formulaires au doigt),
      // plafond 21px : une boîte de dialogue peut être un peu plus généreuse que la
      // carte, et sur Full HD l'ancien plafond 18px paraissait petit.
      this._fsModalCss = 'clamp(14px, 2vw, 21px)';
    }
  }

  _injectFonts(serifName, sansName, customUrl) {
    const id   = 'mm-gfonts';
    const href = customUrl ||
      `https://fonts.googleapis.com/css2?family=${encodeURIComponent(serifName)}:wght@400;700&family=${encodeURIComponent(sansName)}:wght@300;400;500;600&display=swap`;
    let link = document.getElementById(id);
    if (link) {
      if (link.href === href) return;
      link.href = href;
    } else {
      link = document.createElement('link');
      link.id  = id;
      link.rel = 'stylesheet';
      link.href = href;
      document.head.appendChild(link);
    }
  }

  // ── Apparence d'un casier : style déterministe (rackStyleOf) surchargé par la
  // configuration YAML de la carte. `rack_defaults:` s'applique à tous les
  // casiers, `racks:` (clé = nom ou id du casier) surcharge casier par casier.
  //   material: chene | noyer | merisier | grise | wenge | fer   ← tous les éléments
  //   feet / cross_braces / roof : booléens (pieds, croisillons latéraux, toit)
  //   accent: couleur CSS du liseré
  // Sans config, l'ancien cadre déterministe est décomposé en mêmes éléments.
  _rackLook(rack, index) {
    const base = rackStyleOf(index);
    const cfg  = this._config || {};
    let ov = {};
    const named = cfg.racks;
    if (Array.isArray(named)) {
      ov = named.find((r) => r && (r.id === rack.id || normKey(r.name) === normKey(rack.name))) || {};
    } else if (named && typeof named === "object") {
      const k = Object.keys(named).find((k) => k === rack.id || normKey(k) === normKey(rack.name));
      ov = (k && named[k]) || {};
    }
    // Priorité croissante : style déterministe < rack_defaults (YAML) < style
    // stocké sur le casier (popup ⚙) < racks: (YAML par casier)
    ov = { ...(cfg.rack_defaults || {}), ...(rack?.style || {}), ...ov };

    // Matériau : essence de bois ou fer forgé, appliqué à tout le casier
    let wood = base.wood, iron = base.frame === "iron";
    const mk = normKey(ov.material);
    if (mk) {
      if (mk === "fer" || mk === "iron" || mk === "metal") iron = true;
      else {
        const w = RACK_WOODS.find((w) => normKey(w.name) === mk);
        if (w) { wood = w; iron = false; }
      }
    }

    // Cadre legacy décomposé en éléments indépendants, puis surcharge YAML
    const legacy = base.frame;
    const pick = (key, dflt) => (ov[key] === undefined ? dflt : !!ov[key]);
    const cross = pick("cross_braces", legacy === "cross");
    const roof  = pick("roof", legacy === "box");
    const feet  = pick("feet", legacy === "legs");
    // Panneaux latéraux pleins : réservés au caisson legacy non retouché
    const panels = legacy === "box" && ov.roof === undefined;
    // Montants d'angle : auto si croisillons/toit (ils s'y appuient) ou cadre
    // legacy à montants — débrayables explicitement (posts: false)
    const posts = pick("posts",
      cross || roof || legacy === "posts" || legacy === "cross" || legacy === "iron");
    return { wood, accent: ov.accent || base.accent, iron, posts, cross, roof, panels, feet };
  }

  set hass(hass) {
    const first = !this._hass;
    const themeChanged = this._hass?.themes !== hass.themes;
    const prevHass = this._hass;
    this._hass = hass;
    if (first) { this._subscribeUpdates(); this._fetchData(); this._loadUserPrefs(); }
    if (first || themeChanged) this._applyTheme();
    // Un capteur T°/hygro a changé : on ne met à jour QUE ses deux tuiles
    // (v7.6.2). Avant, toute la carte était redessinée — et, en vue 3D, toute
    // la scène reconstruite — à chaque nouvelle mesure, soit toutes les
    // minutes sur une cave équipée de capteurs.
    if (!first && prevHass) {
      const c = this._data?.cellar || {};
      for (const ent of [c.temp_entity, c.humid_entity]) {
        if (ent && prevHass.states[ent]?.state !== hass.states[ent]?.state) {
          if (!this._updateEnvTiles() && !this._modal) this._render();
          break;
        }
      }
    }
  }

  getCardSize() { return 8; }

  // Layout « sections » (HA 2024.11+) : la carte occupe toute la largeur par défaut
  // (grille de 12 colonnes) et reste redimensionnable, minimum 6 colonnes.
  getGridOptions() {
    return { columns: "full", rows: "auto", min_columns: 6, min_rows: 4 };
  }

  _applyTheme() {
    const themeVars = this._hass?.themes?.themes?.[this._hass?.themes?.theme] || {};
    const props = [
      'primary-background-color', 'secondary-background-color', 'card-background-color',
      'primary-text-color', 'secondary-text-color', 'divider-color',
      'primary-color', 'secondary-color', 'accent-color',
    ];
    props.forEach(p => {
      if (themeVars[p]) this.style.setProperty(`--${p}`, themeVars[p]);
      else this.style.removeProperty(`--${p}`);
    });
  }

  // ── WebSocket ────────────────────────────────────────────────────────────────

  // v7.6.2 — Les rechargements simultanés n'en font plus qu'un. Chaque
  // écriture faisait recharger TOUTE la cave trois fois (l'événement du
  // serveur, un appel direct, un filet à 600 ms) : trois transferts, trois
  // rendus, trois reconstructions 3D. Un appel pendant un chargement en cours
  // demande simplement « encore une fois après », et attend la fin.
  async _fetchData() {
    if (!this._hass) return;
    if (this._fetchP) { this._fetchAgain = true; return this._fetchP; }
    this._fetchP = (async () => {
      do { this._fetchAgain = false; await this._fetchOnce(); } while (this._fetchAgain);
    })();
    try { await this._fetchP; } finally { this._fetchP = null; }
  }

  // Après une écriture. Le serveur émet millesime_updated à chaque
  // enregistrement, ce qui déclenche déjà le rechargement : on l'attend au lieu
  // d'en lancer d'autres. Filet : si l'événement n'arrive pas (connexion
  // perturbée, service qui n'écrit rien), on recharge nous-mêmes.
  async _refreshAfterWrite() {
    const recent = () => this._lastEventAt && Date.now() - this._lastEventAt < 2000;
    const end = Date.now() + 600;
    while (!recent() && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
    if (recent()) { if (this._fetchP) await this._fetchP; return; }
    await this._fetchData();
  }

  async _fetchOnce() {
    // (v7.0.0 : l'ancien verrou _squelchUpdates a été retiré — la permutation
    // est désormais atomique côté backend, plus d'états intermédiaires à masquer)
    try {
      const raw = await this._hass.connection.sendMessagePromise({ type: "millesime/get_data" });
      // Les vins de TOUTES les caves, tels que le backend les connaît. La
      // projection ci-dessous les filtre sur la cave affichée : s'en servir pour
      // savoir si un emplacement est libre ferait passer pour vide un casier
      // d'une autre cave, qui est en réalité occupé.
      this._rawWines = Array.isArray(raw?.wines) ? raw.wines : [];
      // v7.6.2 — niveaux d'une superposition comptés depuis la clayette. Le
      // serveur le signale une fois ses données renumérotées. Tant qu'il ne
      // l'a pas fait (mise à jour installée, Home Assistant pas encore
      // redémarré), on lit les emplacements à l'ancienne : l'écran reste juste.
      this._lvlBottom = raw?.levels_from_bottom === true;
      this._serverVersion = typeof raw?.version === "string" ? raw.version : null;
      this._data = this._projectCellar(raw);
    } catch (err) {
      console.error("[Millésime] fetchData:", err);
      this._data = this._data || DEFAULT_DATA();
    }
    if (!this._modal) this._render();
    else this._pendingRender = true;
  }

  // ── Projection multi-caves ───────────────────────────────────────────────
  // Le backend renvoie cellars[] + wines[] (globaux). La carte travaille sur UNE
  // cave à la fois : la cave active est projetée sur data.cellar et les vins sont
  // filtrés sur ses casiers — tout le reste du code fonctionne ainsi à l'identique.
  // Choix de la cave : YAML cellar_id (carte épinglée) > localStorage > 1re cave.
  _projectCellar(raw) {
    const cellars = (raw?.cellars?.length ? raw.cellars : (raw?.cellar ? [{ id: "main", ...raw.cellar }] : []))
      .map(c => ({ ...c, id: c.id || "main" }));
    if (!cellars.length) cellars.push({ id: "main", name: "Millésime", racks: [] });
    let cid = this._config?.cellar_id || this._cellarId;
    if (!cid) { try { cid = localStorage.getItem("millesime-cellar"); } catch (e) {} }
    const cellar = cellars.find(c => c.id === cid) || cellars[0];
    this._cellarId = cellar.id;
    const rackIds = new Set((cellar.racks || []).map(r => r.id));
    // Vins de la cave active : slots restreints à ses casiers ; les vins jamais
    // placés (aucun slot) restent visibles partout, en attente de placement.
    const wines = (raw?.wines || []).flatMap(w => {
      // _idx : la position de l'emplacement dans la fiche du vin, AVANT filtrage.
      // C'est le seul index que le backend comprenne ; la position dans la liste
      // filtrée ne lui correspond plus dès qu'un vin a des bouteilles dans deux
      // caves — et on déplacerait alors la mauvaise bouteille.
      const all = (w.slots || []).map((s, i) => ({ ...s, _idx: i }));
      const slots = all.filter(s => rackIds.has(s.rack_id));
      if (!slots.length && all.length) return [];
      return [{ ...w, slots }];
    });
    return {
      cellar, cellars, wines,
      tasting_log: raw?.tasting_log || [],
      exit_log:    raw?.exit_log    || [],
      rebuy:       raw?.rebuy       || [],
      ai_usage:    raw?.ai_usage    || null,
      // v7.5.0 : la bibliothèque de coordonnées. Cette projection est une liste
      // BLANCHE — tout champ oublié ici n'atteint jamais la carte, sans la
      // moindre erreur : la carte du monde resterait simplement vide.
      geo_library: raw?.geo_library || {},
    };
  }

  // Index d'emplacement attendu par le backend, à partir de sa position dans la
  // liste filtrée par la cave affichée. Voir _projectCellar : les deux ne
  // coïncident que si le vin n'a de bouteilles que dans la cave courante.
  // Les vins de toutes les caves. Dans cette liste, la position d'un emplacement
  // EST l'index que connaît le backend : aucune conversion n'est nécessaire.
  _allWines() {
    return this._rawWines?.length ? this._rawWines : (this._data?.wines || []);
  }

  _realSlotIdx(wineId, posIdx) {
    const w = (this._data?.wines || []).find((x) => x.id === wineId);
    const s = w?.slots?.[posIdx];
    return Number.isInteger(s?._idx) ? s._idx : posIdx;
  }

  // ── Fenêtre de progression IA (v7.0.0) ─────────────────────────────────────
  // Petite fenêtre flottante commune à TOUS les appels Gemini : étapes nommées
  // + barre. Gemini ne renvoie la consommation de tokens QU'EN FIN de requête
  // (usageMetadata) : on affiche donc une estimation à l'envoi, puis les
  // chiffres réels et le cumul du jour à la réception. La barre progresse par
  // étapes (pas de pourcentage fictif) et plafonne à 90 % tant que la réponse
  // n'est pas arrivée.
  _aiProgressOpen(title, estTokens = 0) {
    this._aiProgressClose();                       // une seule fenêtre à la fois
    if (!document.querySelector("#mm-aiprog-css")) {
      const st = document.createElement("style");
      st.id = "mm-aiprog-css";
      st.textContent = `
        @keyframes mm-aiprog-fade { from{opacity:0} to{opacity:1} }
        @keyframes mm-aiprog-spin { to{transform:rotate(360deg)} }
        .mm-aiprog { position:fixed; left:50%; bottom:max(18px, env(safe-area-inset-bottom)); transform:translateX(-50%);
          z-index:100001; width:min(420px, calc(100vw - 24px)); box-sizing:border-box;
          background:#241a1a; color:#f0e6d2; border:1px solid #4a3535; border-radius:14px;
          padding:12px 14px; box-shadow:0 8px 30px rgba(0,0,0,0.55);
          font-family:system-ui,-apple-system,sans-serif; font-size:13px; animation:mm-aiprog-fade 0.15s ease; }
        .mm-aiprog .mm-spinner { width:14px; height:14px; border:2px solid #4a3535; border-top-color:#A8323F;
          border-radius:50%; display:inline-block; animation:mm-aiprog-spin 0.8s linear infinite; flex-shrink:0; }
        .mm-aiprog * { box-sizing:border-box; }
        .mm-aiprog-title { font-weight:700; margin-bottom:7px; display:flex; align-items:center; gap:7px; }
        .mm-aiprog-step { color:#c9b8a8; font-size:0.88em; min-height:1.2em; }
        .mm-aiprog-track { height:7px; background:#3a2b2b; border-radius:4px; overflow:hidden; margin:8px 0 7px; }
        .mm-aiprog-fill { height:100%; width:5%; background:linear-gradient(90deg,#7B1D2E,#A8323F); border-radius:4px; transition:width 0.5s ease; }
        .mm-aiprog-tokens { font-size:0.78em; color:#9c8a7a; font-variant-numeric:tabular-nums; }
        .mm-aiprog.mm-aiprog--done .mm-aiprog-fill { background:linear-gradient(90deg,#2E5C3B,#3f7a50); }
        .mm-aiprog.mm-aiprog--err  .mm-aiprog-fill { background:#8a2b2b; }
        /* Grand écran : suit la base fluide des popups (mobile : 13px d'origine) */
        @media (min-width: 800px) { .mm-aiprog { font-size:clamp(14px, 2vw, 18px); } }`;
      document.head.appendChild(st);
    }
    const el = document.createElement("div");
    el.className = "mm-aiprog";
    el.innerHTML = `
      <div class="mm-aiprog-title"><span class="mm-spinner"></span>${esc(title)}</div>
      <div class="mm-aiprog-step">Préparation de la cave…</div>
      <div class="mm-aiprog-track"><div class="mm-aiprog-fill"></div></div>
      <div class="mm-aiprog-tokens">${estTokens ? `~${estTokens.toLocaleString("fr-FR")} tokens à envoyer` : "&nbsp;"}</div>`;
    document.body.appendChild(el);
    this._aiProg = el;
    const fill = el.querySelector(".mm-aiprog-fill");
    const stepEl = el.querySelector(".mm-aiprog-step");
    const tokEl = el.querySelector(".mm-aiprog-tokens");
    const STEPS = ["Préparation de la cave…", "Envoi au sommelier…", "Analyse du sommelier…", "Rédaction de la réponse…"];
    let cur = 0;
    // Avance visuelle automatique bornée : l'étape « Analyse » est la plus longue
    const auto = setInterval(() => {
      if (cur < 2) return;
      const w = parseFloat(fill.style.width) || 5;
      if (w < 90) fill.style.width = Math.min(90, w + 4) + "%";
    }, 900);
    const api = {
      step: (i) => {
        cur = Math.min(i, STEPS.length - 1);
        stepEl.textContent = STEPS[cur];
        fill.style.width = [5, 22, 45, 92][cur] + "%";
      },
      done: (usage) => {
        clearInterval(auto);
        el.classList.add("mm-aiprog--done");
        el.querySelector(".mm-spinner")?.remove();
        stepEl.textContent = "Terminé ✓";
        fill.style.width = "100%";
        const c = usage?.call, d = usage?.day;
        // v7.0.1 : ajoute le % du budget quotidien estimé (free tier Gemini)
        const dayTotal = d ? (d.prompt || 0) + (d.output || 0) : 0;
        const dayPct = Math.min(100, Math.round((dayTotal / GEMINI_FREE_TIER_DAILY_BUDGET) * 100));
        if (c) tokEl.textContent =
          `${(c.prompt || 0).toLocaleString("fr-FR")} envoyés / ${(c.output || 0).toLocaleString("fr-FR")} reçus` +
          (d ? ` · aujourd'hui : ${dayTotal.toLocaleString("fr-FR")} tokens (${d.calls || 0} appels · ${dayPct} % du budget)` : "");
        setTimeout(() => api.close(), 3200);
      },
      fail: (message) => {
        clearInterval(auto);
        el.classList.add("mm-aiprog--err");
        el.querySelector(".mm-spinner")?.remove();
        stepEl.textContent = message || "Échec de la requête";
        fill.style.width = "100%";
        setTimeout(() => api.close(), 3500);
      },
      close: () => { clearInterval(auto); el.remove(); if (this._aiProg === el) this._aiProg = null; },
    };
    return api;
  }

  _aiProgressClose() { this._aiProg?.remove(); this._aiProg = null; }

  // Estimation grossière des tokens d'un envoi (~4 caractères/token)
  _estimateTokens(text) { return Math.round((text || "").length / 4); }

  // Changement de cave active (sélecteur d'en-tête ou fenêtre de gestion)
  _switchCellar(cid) {
    if (!cid || cid === this._cellarId) return;
    this._bulkMode = false;
    this._bulkSel?.clear();
    this._cellarId = cid;
    this._selected = null; this._searchHits = null; this._occasionFilter = ""; this._openShelf = null;
    try { localStorage.setItem("millesime-cellar", cid); } catch (e) {}
    this._fetchData();
  }

  _subscribeUpdates() {
    // Toujours recharger les données (même modale ouverte : _fetchData diffère
    // alors le rendu via _pendingRender, appliqué à la fermeture de la modale)
    this._hass.connection
      .subscribeEvents(() => { this._lastEventAt = Date.now(); this._fetchData(); }, `${DOMAIN}_updated`)
      .then((u) => { if (this.isConnected) this._unsubs.push(u); else u(); });
    // Progression du rafraîchissement des fiches (pourcentage)
    this._hass.connection
      .subscribeEvents((ev) => this._onRefreshProgress(ev.data || {}), `${DOMAIN}_refresh_progress`)
      .then((u) => { if (this.isConnected) this._unsubs.push(u); else u(); });
  }

  _onRefreshProgress(data) {
    const { done = 0, total = 0, finished = false } = data;
    if (!total) return;
    const pct = Math.round((done / total) * 100);
    // La barre s'affiche dans une zone dédiée sous l'en-tête de la carte
    // (les options sont désormais une fenêtre, fermée pendant l'opération).
    let bar = this.shadowRoot.getElementById("refresh-progress");
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "refresh-progress";
      bar.className = "refresh-progress";
      bar.innerHTML = `<div class="rp-label"></div><div class="rp-track"><div class="rp-fill"></div></div>`;
      const zone = this.shadowRoot.getElementById("refresh-progress-zone");
      (zone || this.shadowRoot).appendChild(bar);
    }
    bar.querySelector(".rp-label").textContent = `♻️ Complétion des fiches… ${done}/${total} (${pct} %)`;
    bar.querySelector(".rp-fill").style.width = `${pct}%`;
    if (finished) {
      bar.querySelector(".rp-label").textContent = `✓ Fiches complétées (${total})`;
      // v7.0.1 : affiche le % du budget quotidien de tokens consommé à la fin
      (async () => {
        try {
          const r = await this._hass.connection.sendMessagePromise({ type: "millesime/ai_usage" });
          const u = r?.usage || {};
          const tot = (u.prompt || 0) + (u.output || 0);
          const pctTok = Math.min(100, Math.round((tot / GEMINI_FREE_TIER_DAILY_BUDGET) * 100));
          bar.querySelector(".rp-label").textContent =
            `✓ Fiches complétées (${total}) · ${tot.toLocaleString("fr-FR")} tokens aujourd'hui (${pctTok} % du budget)`;
        } catch (e) { /* le compteur ne doit pas gêner la fin d'opération */ }
      })();
      setTimeout(() => bar.remove(), 5000);
    }
  }

  async _callService(service, data) {
    try {
      await this._hass.callService(DOMAIN, service, data);
      this._closeModal();
      await this._refreshAfterWrite();
      return true;
    } catch (err) {
      this._showToast("error", `Erreur : ${err.message || JSON.stringify(err)}`);
      return false;
    }
  }

  // ── Recherche texte ───────────────────────────────────────────────────────────

  async _searchWine(query, context = null) {
    try {
      const msg = { type: "millesime/search_wine", query };
      if (context && Object.keys(context).length) msg.context = context;   // v7.1.9
      return await this._hass.connection.sendMessagePromise(msg);
    } catch (err) {
      console.error("[Millésime] searchWine:", err);
      return { results: [], error: "service_unavailable", source: "off" };
    }
  }

  // ── Analyse photo ─────────────────────────────────────────────────────────────

  async _analyzePhoto(imageB64, mimeType) {
    try {
      return await this._hass.connection.sendMessagePromise({
        type:      "millesime/analyze_photo",
        image_b64: imageB64,
        mime_type: mimeType,
      });
    } catch (err) {
      console.error("[Millésime] analyzePhoto:", err);
      return { results: [], error: "service_unavailable", source: "gemini" };
    }
  }

  async _estimatePrice(query) {
    try {
      return await this._hass.connection.sendMessagePromise({
        type:  "millesime/estimate_price",
        query,
      });
    } catch (err) {
      return { price: 0, error: "service_unavailable" };
    }
  }

  // ── Toast notifications ───────────────────────────────────────────────────────

  _showToast(type, message) {
    const existing = document.querySelector(".mm-toast");
    if (existing) existing.remove();

    const toast = document.createElement("div");
    toast.className = `mm-toast mm-toast--${type}`;
    toast.textContent = message;
    document.body.appendChild(toast);

    // Injection CSS toast si pas déjà là
    if (!document.querySelector("#mm-toast-css")) {
      const s = document.createElement("style");
      s.id = "mm-toast-css";
      s.textContent = `
        .mm-toast {
          position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%);
          max-width: 420px; width: calc(100% - 32px);
          padding: 12px 16px; border-radius: 10px;
          font-family: Inter, sans-serif; font-size: 13px; line-height: 1.5;
          z-index: 999999; box-shadow: 0 4px 20px rgba(0,0,0,0.5);
          animation: mm-toast-in 0.2s ease;
        }
        @keyframes mm-toast-in { from { opacity:0; transform:translateX(-50%) translateY(10px); } }
        .mm-toast--error   { background:#2A0A0A; color:#ff8f8f; border:1px solid #5A1010; }
        .mm-toast--warning { background:#2A1E00; color:#ffc85a; border:1px solid #5A3F00; }
        .mm-toast--info    { background:#0A1A2A; color:#7db8f7; border:1px solid #1A4070; }
        .mm-toast--success { background:#0A2A15; color:#6ee098; border:1px solid #1A5030; }
        /* Grand écran : suit la base fluide des popups (mobile : 13px d'origine) */
        @media (min-width: 800px) { .mm-toast { font-size:clamp(14px, 2vw, 18px); } }
      `;
      document.head.appendChild(s);
    }

    setTimeout(() => toast.remove(), type === "error" ? 8000 : 5000);
  }

  // ── Confirmation modale (remplace window.confirm) ────────────────────────────

  // opts.checkbox : libellé d'une option à cocher dans la popup — la promesse
  // rend alors { checked } à la confirmation (toujours false à l'annulation)
  _confirm(message, opts = {}) {
    return new Promise(resolve => {
      const overlay = document.createElement("div");
      overlay.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,0.65);z-index:100000;display:flex;align-items:center;justify-content:center";
      overlay.style.setProperty('--font-sans', this._fontSans || "'Inter', sans-serif");
      overlay.style.setProperty('--fs-base',  this._fsModalCss || ((this._fsBase || 14) + 'px'));
      overlay.style.fontFamily = this._fontSans || "'Inter', sans-serif";
      overlay.style.fontSize   = this._fsModalCss || ((this._fsBase || 14) + 'px');
      const box = document.createElement("div");
      // Mobile : largeur d'origine (intouchée) ; grand écran : plus de taille figée → s'ajuste au contenu.
      const _confW = (typeof window !== "undefined" && window.innerWidth >= 800)
        ? "width:fit-content;max-width:min(60vw,36rem)" : "max-width:360px;width:90%";
      box.style.cssText = "background:#111;border:1px solid #333;border-radius:14px;padding:22px 24px;" + _confW + ";color:#EDE0CC;font-size:1em;line-height:1.6;box-shadow:0 8px 32px rgba(0,0,0,0.6)";
      const p = document.createElement("p");
      p.textContent = message;
      p.style.cssText = "margin:0 0 18px";
      const btns = document.createElement("div");
      btns.style.cssText = "display:flex;gap:8px;justify-content:flex-end";
      const cancel = document.createElement("button");
      cancel.textContent = "Annuler";
      cancel.style.cssText = "padding:8px 16px;border-radius:8px;border:1px solid #333;background:#222;color:#EDE0CC;cursor:pointer;font-size:1em;font-family:var(--font-sans)";
      const ok = document.createElement("button");
      ok.textContent = "Confirmer";
      ok.style.cssText = "padding:8px 16px;border-radius:8px;border:none;background:rgba(140,10,10,0.9);color:#ff8f8f;cursor:pointer;font-size:1em;font-weight:600;font-family:var(--font-sans)";
      box.append(p);
      let check = null;
      if (opts.checkbox) {
        p.style.cssText = "margin:0 0 12px";
        const lbl = document.createElement("label");
        lbl.style.cssText = "display:flex;align-items:center;gap:8px;margin:0 0 18px;cursor:pointer;font-size:0.95em";
        check = document.createElement("input");
        check.type = "checkbox";
        check.checked = !!opts.checked;
        lbl.append(check, document.createTextNode(opts.checkbox));
        box.append(lbl);
      }
      // Cases à cocher supplémentaires (v7.0.0) : opts.checkboxes = [{key, label, checked}]
      const extraChecks = [];
      if (Array.isArray(opts.checkboxes)) {
        for (const c of opts.checkboxes) {
          const lbl2 = document.createElement("label");
          lbl2.style.cssText = "display:flex;align-items:center;gap:8px;margin:0 0 14px;cursor:pointer;font-size:0.95em";
          const cb = document.createElement("input");
          cb.type = "checkbox";
          cb.checked = !!c.checked;
          lbl2.append(cb, document.createTextNode(c.label));
          box.append(lbl2);
          extraChecks.push({ key: c.key, el: cb });
        }
      }
      const done = val => { overlay.remove(); resolve(val); };
      cancel.onclick = () => done(false);
      ok.onclick = () => {
        if (!check && !extraChecks.length) { done(true); return; }
        const out = {};
        if (check) out.checked = check.checked;
        for (const c of extraChecks) out[c.key] = c.el.checked;
        done(out);
      };
      overlay.onclick = e => { if (e.target === overlay) done(false); };
      btns.append(cancel, ok);
      box.append(btns);
      overlay.appendChild(box);
      document.body.appendChild(overlay);
    });
  }

  // ── Modal ─────────────────────────────────────────────────────────────────────

  _openModal(type, opts = {}) {
    this._closeModal();
    this._modalType = type;
    // v7.0.1 / v7.1.2 : ouvrir une fiche de vin quitte TOUTE surbrillance en
    // cours — la localisation d'une bouteille (_selected) ET le filtre d'occasion
    // (_occasionFilter, qui grise les bouteilles hors occasion). C'était la seule
    // vue sans porte de sortie évidente.
    if (type === "detail" && (this._selected || this._searchHits || this._occasionFilter)) {
      this._selected = null;
      this._searchHits = null;
      this._occasionFilter = "";
      this._render();
    }
    const style = document.createElement("style");
    style.textContent = MODAL_CSS;
    document.head.appendChild(style);
    this._modalStyle = style;

    const overlay = document.createElement("div");
    overlay.className = "mm-overlay";
    const themeVars = this._hass?.themes?.themes?.[this._hass?.themes?.theme] || {};
    ['primary-background-color','secondary-background-color','card-background-color',
     'primary-text-color','secondary-text-color','divider-color','primary-color','secondary-color','accent-color']
      .forEach(p => { if (themeVars[p]) overlay.style.setProperty(`--${p}`, themeVars[p]); });
    if (this._config?.accent_color) overlay.style.setProperty('--mm-wine', this._config.accent_color);
    overlay.style.setProperty('--font-serif', this._fontSerif || "'Playfair Display', serif");
    overlay.style.setProperty('--font-sans',  this._fontSans  || "'Inter', sans-serif");
    overlay.style.setProperty('--fs-base',    this._fsModalCss || ((this._fsBase || 14) + 'px'));
    overlay.style.fontFamily = this._fontSans || "'Inter', sans-serif";
    overlay.style.fontSize   = this._fsModalCss || ((this._fsBase || 14) + 'px');
    const box = document.createElement("div");
    box.className = "mm-box" + ((type === "bottlelist" || type === "racklist") ? " mm-box-wide" : "");

    if (type === "rack")     box.innerHTML = this._rackFormHTML(opts.rack, opts);
    if (type === "bottle")    box.innerHTML = this._bottleFormHTML(opts.wine, opts.slot, opts.preset);
    this._rebuyDone = opts.rebuyId || null;
    if (type === "rebuy")     box.innerHTML = this._rebuyHTML();
    if (type === "rebuyask")  box.innerHTML = this._rebuyAskHTML(opts.wine);
    if (type === "import")    box.innerHTML = this._importHTML();
    if (type === "detail")    box.innerHTML = this._detailHTML(opts.wine);
    if (type === "duplicate") box.innerHTML = this._addSlotFormHTML(opts.wine);
    if (type === "history")   box.innerHTML = this._historyHTML();
    if (type === "drink")     box.innerHTML = this._drinkFormHTML(opts.wine);
    if (type === "release")   box.innerHTML = this._releaseFormHTML(opts);
    if (type === "tastingedit") box.innerHTML = this._tastingEditHTML(opts.entry, opts.from);
    if (type === "slotedit")  box.innerHTML = this._slotEditHTML(opts.wine, opts.slotIdx);
    if (type === "removepick") box.innerHTML = this._removePickHTML(opts.wine);
    if (type === "journal")   { if (opts.tab) this._journalTab = opts.tab; box.innerHTML = this._journalHTML(); }
    if (type === "search")    box.innerHTML = this._searchModalHTML();
    if (type === "bottlelist") box.innerHTML = this._bottleListHTML();
    if (type === "racklist")  box.innerHTML = this._rackListHTML();
    if (type === "options")   box.innerHTML = this._optionsHTML();
    if (type === "custom")    box.innerHTML = this._customHTML();
    if (type === "moverack") box.innerHTML = this._moveRackHTML(opts.rack);
    if (type === "bulkmove") box.innerHTML = this._bulkMoveHTML(opts.items);
    if (type === "sensors")   box.innerHTML = this._sensorsHTML();
    if (type === "cellars")   box.innerHTML = this._cellarsHTML();
    if (type === "racks")     box.innerHTML = this._racksHTML();
    if (type === "sommelier") box.innerHTML = this._sommelierHTML();
    if (type === "envhistory") box.innerHTML = this._envHistoryHTML(opts.entity, opts.kind);

    overlay.appendChild(box);
    document.body.appendChild(overlay);
    this._modal = overlay;

    overlay.addEventListener("click", (e) => { if (e.target === overlay) this._closeModal(); });
    box.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => this._closeModal()));

    if (type === "rack")     this._bindRackForm(box, opts.rack, opts);
    if (type === "bottle")    this._bindBottleForm(box, opts.wine, opts.slot);
    if (type === "detail")    this._bindDetailButtons(box, opts.wine);
    if (type === "detail")    this._bindGloss(box);   // glossaires ℹ️ arômes/structure (v7.1.0)
    if (type === "duplicate") this._bindAddSlotForm(box, opts.wine);
    if (type === "slotedit")  this._bindSlotEdit(box, opts.wine, opts.slotIdx);
    if (type === "removepick") this._bindRemovePick(box, opts.wine);
    if (type === "history") {
      this._bindHistory(box);
    }
    if (type === "drink")     this._bindDrinkForm(box, opts.wine);
    if (type === "rebuy")     this._bindRebuy(box);
    if (type === "rebuyask")  this._bindRebuyAsk(box, opts.wine);
    if (type === "import")    this._bindImport(box, opts.file);
    if (type === "release")   this._bindReleaseForm(box, opts);
    if (type === "bulkmove")  this._bindBulkMove(box, opts.items);
    if (type === "tastingedit") this._bindTastingEdit(box, opts.entry, opts.from);
    if (type === "journal")   this._bindJournal(box);
    if (type === "cellars")   this._bindCellars(box);
    if (type === "racks")     this._bindRacks(box);
    if (type === "sommelier") this._bindSommelier(box);
    if (type === "search")    this._bindSearchModal(box);
    if (type === "bottlelist") this._bindBottleList(box);
    if (type === "racklist")  this._bindRackList(box);
    if (type === "options")   this._bindOptionsModal(box);
    if (type === "custom")    this._bindCustomModal(box);
    if (type === "moverack") this._bindMoveRack(box, opts.rack);
    if (type === "sensors")   this._bindSensors(box);
    if (type === "envhistory") this._bindEnvHistory(box, opts.entity, opts.kind);
  }

  _closeModal() {
    this._ptW?.clear();
    this._modalType = null;
    this._modal?.remove();      this._modal      = null;
    this._modalStyle?.remove(); this._modalStyle = null;
    if (this._pendingRender) { this._pendingRender = false; this._render(); }
  }

  // ── HTML formulaire casier ─────────────────────────────────────────────────────

  _rackFormHTML(rack, opts = {}) {
    const next  = (this._data?.cellar?.racks?.length || 0) + 1;
    const isEdit = !!rack;
    const cellars = this._data?.cellars || [];
    const ownerCid = rack
      ? (cellars.find(c => (c.racks || []).some(r => r.id === rack.id))?.id || this._cellarId)
      : this._cellarId;
    return `
      <div class="mm-header">
        <span class="mm-title">${isEdit ? "Modifier le casier" : "Nouveau casier"}</span>
        <button class="mm-close" data-close>✕</button>
      </div>
      <div class="mm-body">
        <div class="mm-field">
          <label class="mm-label">Nom</label>
          <input class="mm-input" id="fl-name" type="text"
            value="${esc(rack?.name || "Casier " + next)}" placeholder="Bordeaux, Bourgogne...">
        </div>
        ${cellars.length > 1 ? `
        <div class="mm-field">
          <label class="mm-label">Cave</label>
          <select class="mm-input" id="fl-cellar">
            ${cellars.map(c => `<option value="${esc(c.id)}" ${c.id === ownerCid ? "selected" : ""}>${esc(c.name || "Cave")}</option>`).join("")}
          </select>
        </div>` : ""}
        <div class="mm-row">
          <div class="mm-field">
            <label class="mm-label">Colonnes</label>
            <input class="mm-input" id="fl-cols" type="number" value="${rack?.columns || 8}" min="1" max="20">
          </div>
          <div class="mm-field">
            <label class="mm-label">Étagères</label>
            <input class="mm-input" id="fl-shelves" type="number" value="${rack?.shelves || 2}" min="1" max="10">
          </div>
        </div>
        <div class="mm-field">
          <label class="mm-label">Disposition</label>
          <select class="mm-input" id="fl-layout">
            <option value="side_by_side"   ${(rack?.layout || "side_by_side") === "side_by_side" ? "selected" : ""}>Côte à côte</option>
            <option value="alternating"    ${rack?.layout === "alternating"    ? "selected" : ""}>Tête-bêche</option>
            <option value="alternating_2d" ${rack?.layout === "alternating_2d" ? "selected" : ""}>Tête-bêche alterné</option>
            <option value="quinconce"      ${rack?.layout === "quinconce"      ? "selected" : ""}>Quinconce</option>
            <option value="semi_lying"     ${rack?.layout === "semi_lying"     ? "selected" : ""}>Semi-couché</option>
            <option value="stacked"        ${rack?.layout === "stacked"        ? "selected" : ""}>Superposition</option>
            <option value="x_rack"         ${rack?.layout === "x_rack"         ? "selected" : ""}>Casier en X (quatre triangles)</option>
            <option value="x_diamond"      ${rack?.layout === "x_diamond"      ? "selected" : ""}>Cube en X à losange (douze compartiments)</option>
          </select>
          <div class="mm-hint" id="fl-layout-hint"></div>
        </div>
        <div class="mm-field" id="fl-xcaps-field" style="display:${rack?.layout === "x_rack" ? "block" : "none"}">
          <label class="mm-label">Taille du cube</label>
          <select class="mm-input" id="fl-xrows">
            ${[1, 2, 3, 4, 5, 6].map((k) => `<option value="${k}" ${this._xRows(rack) === k ? "selected" : ""}>${mmXTotal(k)} bouteilles — ${mmXPer(k)} par compartiment</option>`).join("")}
          </select>
          <div class="mm-hint">Les quatre compartiments d'un cube barré d'une croix sont le même triangle, tourné d'un quart de tour : ils tiennent donc tous autant de bouteilles. Comptez combien votre casier en aligne au sol, en bas — 3 au sol, c'est un cube de 24.</div>
        </div>
        <div class="mm-field" id="fl-xsize-field" style="display:${rack?.layout === "x_diamond" ? "block" : "none"}">
          <label class="mm-label">Taille du cube</label>
          <select class="mm-input" id="fl-xsize">
            ${[1, 2, 3, 4].map((k) => `<option value="${k}" ${this._xSize(rack) === k ? "selected" : ""}>${mmLosangeTotal(k)} bouteilles — ${k * k} par carré${k > 1 ? `, ${(k - 1) * k / 2} par triangle` : ""}</option>`).join("")}
          </select>
          <div class="mm-hint">Comptez les bouteilles le long d'un côté d'un des petits carrés du centre : 2 par côté, c'est un cube de 24.</div>
        </div>
        <div class="mm-field" id="fl-depth-field">
          <label class="mm-label">Rangées en profondeur</label>
          <select class="mm-input" id="fl-depth">
            <option value="1" ${(parseInt(rack?.depth, 10) || 1) === 1 ? "selected" : ""}>1 rangée</option>
            <option value="2" ${(parseInt(rack?.depth, 10) || 1) === 2 ? "selected" : ""}>2 rangées (une bouteille derrière l'autre)</option>
          </select>
          <div class="mm-hint">Clayette profonde : les bouteilles du fond se logent dans les creux de celles de devant, tête-bêche. La capacité double, et chaque emplacement indique son rang — la bouteille du fond ne se sort pas sans bouger celle de devant.</div>
        </div>
        <div class="mm-geo-warn" id="fl-geo-warn" role="alert" style="display:none"></div>
        <div class="mm-field" id="fl-levels-field" style="display:${rack?.layout === "stacked" ? "block" : "none"}">
          <label class="mm-label">Niveaux par clayette</label>
          <select class="mm-input" id="fl-levels">
            ${[2, 3, 4].map(n => `<option value="${n}" ${(rack?.levels || 2) === n ? "selected" : ""}>${n} niveaux</option>`).join("")}
          </select>
          <div class="mm-hint">Les bouteilles s'empilent sur chaque clayette. Capacité = colonnes × étagères × niveaux.</div>
        </div>
        <div class="mm-field">
          <label class="mm-label" id="fl-orient-label">Orientation</label>
          <select class="mm-input" id="fl-orientation">
            <option value="punt" ${(rack?.orientation || "punt") === "punt" ? "selected" : ""}>Piqûre (cul) devant</option>
            <option value="neck" ${rack?.orientation === "neck" ? "selected" : ""}>Goulot devant</option>
          </select>
          <div class="mm-hint" id="fl-orient-hint"></div>
        </div>
        ${this._rackStyleFieldsHTML(rack)}
      </div>
      <div class="mm-footer">
        ${opts.back === "racks"
          ? `<button class="mm-btn mm-btn-ghost" id="fl-back">← Casiers</button>`
          : `<button class="mm-btn mm-btn-ghost" data-close>Annuler</button>`}
        <button class="mm-btn mm-btn-primary" id="fl-submit">${isEdit ? "Enregistrer" : "Créer le casier"}</button>
      </div>`;
  }

  // Champs d'apparence du casier (matériau + pieds/croisillons/toit) : « Auto »
  // laisse le style déterministe — ou la config YAML de la carte — décider
  _rackStyleFieldsHTML(rack) {
    const stl = rack?.style || {};
    const mat = normKey(stl.material);
    const matOpt = (v, lbl) => `<option value="${v}" ${mat === v ? "selected" : ""}>${lbl}</option>`;
    const tri = (id, lbl, v) => `
          <div class="mm-field">
            <label class="mm-label">${lbl}</label>
            <select class="mm-input" id="${id}">
              <option value="">Auto</option>
              <option value="1" ${v === true  ? "selected" : ""}>Avec</option>
              <option value="0" ${v === false ? "selected" : ""}>Sans</option>
            </select>
          </div>`;
    return `
        <div class="mm-field">
          <label class="mm-label">Matériau</label>
          <select class="mm-input" id="fl-material">
            <option value="">Automatique</option>
            ${matOpt("chene", "Chêne")}
            ${matOpt("noyer", "Noyer")}
            ${matOpt("merisier", "Merisier")}
            ${matOpt("grise", "Bois grisé")}
            ${matOpt("wenge", "Wengé")}
            ${matOpt("fer", "Fer forgé")}
          </select>
        </div>
        <div class="mm-row">
          ${tri("fl-posts", "Montants",    stl.posts)}
          ${tri("fl-feet",  "Pieds",       stl.feet)}
        </div>
        <div class="mm-row">
          ${tri("fl-cross", "Croisillons", stl.cross_braces)}
          ${tri("fl-roof",  "Toit",        stl.roof)}
        </div>`;
  }

  _bindRackForm(box, rack, opts = {}) {
    // v7.6.1 : ouvert depuis Options › Casiers, on y revient après coup.
    const back = opts.back === "racks";
    box.querySelector("#fl-back")?.addEventListener("click", () => this._openModal("racks"));
    box.querySelector("#fl-submit").addEventListener("click", async () => {
      const name   = box.querySelector("#fl-name").value.trim() || "Nouveau casier";
      const cols   = parseInt(box.querySelector("#fl-cols").value) || 8;
      const shelves   = parseInt(box.querySelector("#fl-shelves").value) || 2;
      const layout = box.querySelector("#fl-layout").value;
      // Seuls les choix explicites sont stockés ; un style vide est envoyé quand
      // même pour permettre le retour complet à l'automatique côté backend
      const style = {};
      const mat = box.querySelector("#fl-material").value;
      if (mat) style.material = mat;
      [["#fl-posts", "posts"], ["#fl-feet", "feet"], ["#fl-cross", "cross_braces"], ["#fl-roof", "roof"]].forEach(([sel, key]) => {
        const v = box.querySelector(sel).value;
        if (v !== "") style[key] = v === "1";
      });
      const orientation = box.querySelector("#fl-orientation").value;
      const depth = Math.max(1, Math.min(2, parseInt(box.querySelector("#fl-depth")?.value, 10) || 1));
      const xrows = mmXSize(box.querySelector("#fl-xrows")?.value);
      const xsize = mmLosangeSize(box.querySelector("#fl-xsize")?.value);
      const levels = layout === "stacked"
        ? (parseInt(box.querySelector("#fl-levels")?.value) || 2) : 1;
      const targetCellar = box.querySelector("#fl-cellar")?.value || this._cellarId || undefined;
      let ok;
      if (rack) {
        ok = await this._callService("update_rack", { rack_id: rack.id, cellar_id: targetCellar, name, columns: cols, shelves, layout, levels, depth, xrows, xsize, orientation, style });
      } else {
        const slots = layout === "x_rack" ? mmXTotal(xrows)
          : layout === "x_diamond" ? mmLosangeTotal(xsize)
          : cols * shelves * levels * depth;
        ok = await this._callService("add_rack", { cellar_id: targetCellar, name, columns: cols, shelves, layout, levels, depth, xrows, xsize, orientation, slots, style });
      }
      if (ok && back) this._openModal("racks");
    });

    // Textes informatifs dynamiques (disposition + libellé/aide orientation)
    const LAYOUT_HINTS = {
      side_by_side:   "Toutes les bouteilles dans le même sens, alignées côte à côte.",
      alternating:    "Une bouteille sur deux est retournée (sens inversé) au fil des emplacements.",
      alternating_2d: "Alternance en damier : aucune voisine (haut/bas/gauche/droite) n'a le même sens. Imbrication optimale.",
      quinconce:      "Rangs décalés d'une demi-bouteille, façon nid d'abeille : gain de place maximal.",
      semi_lying:     "Bouteilles couchées et inclinées (~32°), une extrémité posée et l'autre relevée vers l'arrière, comme sur une clayette en pente.",
      stacked:        "Bouteilles empilées en 2 à 4 niveaux sur chaque clayette, comme dans les caves à forte densité.",
      x_rack:         "Cube barré d'une croix : quatre compartiments triangulaires, bouteilles vues par le bout. Ni colonne ni étagère — seule compte la taille du cube.",
      x_diamond:      "Cube barré d'une croix, avec un losange qui relie le milieu des côtés : quatre petits carrés au centre, huit petits triangles contre les parois. Bouteilles vues par le bout.",
    };
    const layoutSel = box.querySelector("#fl-layout");
    const orientSel = box.querySelector("#fl-orientation");
    const lblOrient = box.querySelector("#fl-orient-label");
    const hintL = box.querySelector("#fl-layout-hint");
    const hintO = box.querySelector("#fl-orient-hint");
    const isAlt = (v) => v === "alternating" || v === "alternating_2d" || v === "quinconce";
    const levelsField = box.querySelector("#fl-levels-field");
    const refresh = () => {
      const v = layoutSel.value;
      if (hintL) hintL.textContent = LAYOUT_HINTS[v] || "";
      if (levelsField) levelsField.style.display = v === "stacked" ? "block" : "none";
      // Le casier en X n'a ni colonne, ni étagère, ni profondeur : ces réglages
      // disparaissent au profit de la taille du cube.
      const isX = mmIsCube(v);
      const xcapsField = box.querySelector("#fl-xcaps-field");
      if (xcapsField) xcapsField.style.display = v === "x_rack" ? "block" : "none";
      const xsizeField = box.querySelector("#fl-xsize-field");
      if (xsizeField) xsizeField.style.display = v === "x_diamond" ? "block" : "none";
      const depthField = box.querySelector("#fl-depth-field");
      if (depthField) depthField.style.display = isX ? "none" : "block";
      box.querySelector("#fl-cols")?.closest(".mm-row")?.style.setProperty("display", isX ? "none" : "flex");
      // Pour les dispositions tête-bêche, l'orientation pilote par quoi on COMMENCE
      const alt = isAlt(v);
      if (lblOrient) lblOrient.textContent = alt ? "Première bouteille" : "Orientation";
      const opts = orientSel.querySelectorAll("option");
      if (alt) {
        opts[0].textContent = "Commencer par la piqûre (cul)";
        opts[1].textContent = "Commencer par le goulot";
        if (hintO) hintO.textContent = "Définit le sens de la 1ʳᵉ bouteille ; l'alternance suit.";
      } else if (v === "semi_lying") {
        opts[0].textContent = "Piqûre (cul) en bas";
        opts[1].textContent = "Goulot en bas";
        if (hintO) hintO.textContent = "Extrémité posée en bas ; l'autre est relevée vers l'arrière.";
      } else {
        opts[0].textContent = "Piqûre (cul) devant";
        opts[1].textContent = "Goulot devant";
        if (hintO) hintO.textContent = "Sens commun à toutes les bouteilles du casier.";
      }
    };
    layoutSel?.addEventListener("change", refresh);
    refresh();

    // v7.6.1 — Alerte avant de changer la forme d'un casier qui contient des
    // bouteilles. Chacune garde son NUMÉRO d'emplacement ; si la profondeur
    // change, ce numéro tombe ailleurs (devant ↔ derrière), et si la capacité
    // baisse, les derniers numéros n'ont plus de place à l'écran. Rien n'est
    // perdu côté données, mais mieux vaut le dire AVANT d'enregistrer.
    const warn = box.querySelector("#fl-geo-warn");
    const placed = rack
      ? this._allWines().flatMap(w => (w.slots || []).filter(sl => sl.rack_id === rack.id))
      : [];
    const curDepth = Math.max(1, Math.min(2, parseInt(rack?.depth, 10) || 1));
    const geoWarn = () => {
      if (!warn) return;
      if (!rack || !placed.length) { warn.style.display = "none"; return; }
      const v = layoutSel.value;
      const isX = mmIsCube(v);
      const cols = parseInt(box.querySelector("#fl-cols")?.value) || 8;
      const shelves = parseInt(box.querySelector("#fl-shelves")?.value) || 2;
      const levels = v === "stacked" ? (parseInt(box.querySelector("#fl-levels")?.value) || 2) : 1;
      const depth = Math.max(1, Math.min(2, parseInt(box.querySelector("#fl-depth")?.value, 10) || 1));
      const total = v === "x_rack" ? mmXTotal(mmXSize(box.querySelector("#fl-xrows")?.value))
        : v === "x_diamond" ? mmLosangeTotal(box.querySelector("#fl-xsize")?.value)
        : cols * shelves * levels * depth;
      const n = placed.length;
      const lost = placed.filter(sl => (sl.slot ?? 0) >= total).length;
      const msgs = [];
      if (!isX && depth !== curDepth) {
        const rangs = `${depth} rangée${depth > 1 ? "s" : ""}`;
        msgs.push(n > 1
          ? `Ce casier contient ${n} bouteilles. En passant à ${rangs}, chacune garde son numéro d'emplacement mais change de place à l'écran${depth > 1 ? " : une partie passe au rang arrière" : ""}.`
          : `Ce casier contient 1 bouteille. En passant à ${rangs}, elle garde son numéro d'emplacement mais change de place à l'écran${depth > 1 ? ", parfois au rang arrière" : ""}.`);
      }
      if (lost) {
        msgs.push(`${lost} bouteille${lost > 1 ? "s n'auront" : " n'aura"} plus de place dans le casier (${total} emplacements).`);
      }
      if (!msgs.length) { warn.style.display = "none"; return; }
      warn.innerHTML = `⚠️ ${msgs.map(esc).join(" ")}<br>Pour garder ${n > 1 ? "chaque bouteille à sa place" : "la bouteille à sa place"}, créez plutôt un nouveau casier puis déplacez-${n > 1 ? "les" : "la"} avec <b>Sélection › 🚚 Déplacer</b>.`;
      warn.style.display = "block";
    };
    ["#fl-depth", "#fl-layout", "#fl-cols", "#fl-shelves", "#fl-levels", "#fl-xrows", "#fl-xsize"].forEach((sel) => {
      const el = box.querySelector(sel);
      el?.addEventListener("change", geoWarn);
      el?.addEventListener("input", geoWarn);
    });
    geoWarn();
  }

  // ── Contradictions IA vs saisie (v7.1.9) ──────────────────────────────────
  // Jusqu'ici, un résultat Gemini ÉCRASAIT silencieusement ce que l'utilisateur
  // avait saisi. Or l'IA se trompe parfois de cuvée : on compare donc, et on
  // rend la main dès qu'un écart est significatif. Les champs vides sont
  // complétés sans rien demander — c'est justement le but de la recherche.
  _CONFLICT_FIELDS = [
    { id: "bt-vintage",     key: "vintage",     label: "Millésime",   icon: "📅", strong: true },
    { id: "bt-name",        key: "name",        label: "Nom du vin",  icon: "🍷" },
    { id: "bt-producer",    key: "producer",    label: "Producteur",  icon: "🏛️" },
    { id: "bt-appellation", key: "appellation", label: "Appellation", icon: "🏷️" },
    { id: "bt-region",      key: "region",      label: "Région",      icon: "🌍" },
    { id: "bt-country",     key: "country",     label: "Pays",        icon: "🗺️" },
    { id: "bt-price",       key: "price",       label: "Prix",        icon: "💶", price: true },
    { id: "bt-alcohol",     key: "alcohol",     label: "Degré",       icon: "🌡️", degree: true },
  ];

  // Deux textes sont « équivalents » si seules la casse, les accents ou la
  // ponctuation les séparent — inutile de déranger l'utilisateur pour ça.
  _sameText(a, b) {
    const n = (s) => String(s ?? "").toLowerCase()
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")   // accents retirés d'abord
      .replace(/[^a-z0-9]+/g, " ")                        // ponctuation → espace
      .replace(/\bch\b|\bchat\b|\bchateau\b/g, "chateau")  // « Ch. » ≡ « Château »
      .replace(/\bdom\b|\bdomaine\b/g, "domaine")
      .replace(/\s+/g, " ").trim();
    return n(a) === n(b);
  }

  _detectConflicts(box, w) {
    const conflicts = [], filled = [];
    for (const f of this._CONFLICT_FIELDS) {
      const el = box.querySelector(`#${f.id}`);
      if (!el) continue;
      const mine = String(el.value ?? "").trim();
      const theirs = String(w[f.key] ?? "").trim();
      if (!theirs || theirs === "0") continue;          // l'IA n'a rien à proposer
      if (!mine) { filled.push(f.label); continue; }    // champ vide → on complète
      if (f.price) {
        const a = parseFloat(mine.replace(",", ".")), b = parseFloat(theirs);
        if (!isFinite(a) || !isFinite(b) || a <= 0 || b <= 0) continue;
        const gap = Math.abs(b - a) / a;
        // Seuil de 30 % : un écart de prix marqué signale souvent une AUTRE cuvée
        if (gap >= 0.30) conflicts.push({ ...f, mine, theirs, gap: Math.round(gap * 100) });
        continue;
      }
      if (f.degree) {
        const a = parseFloat(mine.replace(",", ".")), b = parseFloat(theirs);
        if (a > 0 && b > 0 && Math.abs(a - b) >= 0.1) {
          conflicts.push({ ...f, mine: mine.replace(".", ",") + " % vol", theirs: theirs.replace(".", ",") + " % vol", value: b });
        }
        continue;
      }
      if (!this._sameText(mine, theirs)) conflicts.push({ ...f, mine, theirs });
    }
    return { conflicts, filled };
  }

  _conflictHTML(w, conflicts, filled) {
    const title = esc(w.name || "") + (w.vintage ? " " + esc(w.vintage) : "");
    return `
      <div class="mm-header">
        <span class="mm-title">⚖️ Vérifier la proposition</span>
        <button class="mm-close" data-close>✕</button>
      </div>
      <div class="mm-body">
        <div class="cf-intro">
          L'IA propose <b>${title}</b>.
          ${conflicts.length} information${conflicts.length > 1 ? "s diffèrent" : " diffère"} de votre saisie —
          choisissez ce qu'il faut garder.
        </div>
        ${filled.length ? `<div class="cf-ok">✓ ${filled.length} champ${filled.length > 1 ? "s vides ont" : " vide a"}
          été complété${filled.length > 1 ? "s" : ""} sans conflit (${esc(filled.join(", "))}).</div>` : ""}
        ${conflicts.map((c, i) => `
          <div class="cf-row" data-i="${i}">
            <div class="cf-lbl">${c.icon} ${esc(c.label)}</div>
            <div class="cf-opts">
              <button type="button" class="cf-opt sel" data-pick="mine">
                <span class="cf-t">Votre saisie</span>
                <span class="cf-v">${esc(c.mine)}${c.price ? " €" : ""}</span>
              </button>
              <button type="button" class="cf-opt" data-pick="theirs">
                <span class="cf-t">Proposition IA</span>
                <span class="cf-v">${esc(c.theirs)}${c.price ? " €" : ""}</span>
              </button>
            </div>
            ${c.strong ? `<div class="cf-flag">⚠️ Millésime différent — souvent le signe d'une autre bouteille.</div>` : ""}
            ${c.price ? `<div class="cf-flag">⚠️ Écart de ${c.gap} % — il s'agit peut-être d'une autre cuvée.</div>` : ""}
          </div>`).join("")}
      </div>
      <div class="mm-footer">
        <button class="mm-btn mm-btn-ghost" id="cf-keep">Garder toutes mes saisies</button>
        <button class="mm-btn mm-btn-primary" id="cf-apply">Valider mes choix</button>
      </div>`;
  }

  // Ouvre l'écran de vérification PAR-DESSUS le formulaire (v7.1.9) : le
  // formulaire reste intact dessous, on n'y touche qu'après décision.
  _openConflict(box, w, conflicts, filled) {
    const host = box.getRootNode?.() || document;
    const prev = host.querySelector?.(".cf-overlay");
    prev?.remove();
    const ov = document.createElement("div");
    ov.className = "cf-overlay";
    ov.innerHTML = `<div class="cf-box mm-box">${this._conflictHTML(w, conflicts, filled)}</div>`;
    (box.parentNode || document.body).appendChild(ov);

    const picks = conflicts.map(() => "mine");        // saisie utilisateur par défaut
    ov.querySelectorAll(".cf-row").forEach((row, i) => {
      row.querySelectorAll(".cf-opt").forEach((opt) =>
        opt.addEventListener("click", () => {
          row.querySelectorAll(".cf-opt").forEach(o => o.classList.remove("sel"));
          opt.classList.add("sel");
          picks[i] = opt.dataset.pick;
        }));
    });
    const close = () => ov.remove();
    ov.querySelector("[data-close]")?.addEventListener("click", close);
    ov.querySelector("#cf-keep")?.addEventListener("click", close);
    ov.querySelector("#cf-apply")?.addEventListener("click", () => {
      conflicts.forEach((c, i) => {
        if (picks[i] !== "theirs") return;
        const el = box.querySelector(`#${c.id}`);
        if (el) el.value = c.value ?? c.theirs;
      });
      box._mmSyncPickers?.();   // v7.1.10 : menus alignés après arbitrage
      close();
      this._showToast("success", "Fiche mise à jour ✓");
    });
  }

  // ── Menu déroulant + saisie libre (v7.1.10) ───────────────────────────────
  // Les listes de suggestions de la 7.1.9 n'offraient AUCUN repère visuel :
  // rien n'indiquait qu'un référentiel existait, et il fallait deviner qu'il
  // fallait taper pour voir des propositions. On rend donc un VRAI menu
  // déroulant (molette native sur mobile), doublé d'une option « Autre » qui
  // révèle un champ texte — la saisie libre reste possible pour une appellation
  // ou un cépage absent du référentiel.
  // L'identifiant reste porté par l'INPUT : la lecture du formulaire, le
  // remplissage par l'IA et la détection des contradictions fonctionnent sans
  // aucun changement.
  _pickerHTML(id, value, options, placeholder, label) {
    const v = String(value || "");
    const known = options.includes(v);
    const custom = !!v && !known;
    return `
      <label class="mm-label">${label}</label>
      <select class="mm-input mm-pick" id="${id}-sel">
        <option value="">— ${esc(placeholder)} —</option>
        ${options.map(o => `<option value="${esc(o)}"${o === v ? " selected" : ""}>${esc(o)}</option>`).join("")}
        <option value="__other__"${custom ? " selected" : ""}>✏️ Autre (saisir)…</option>
      </select>
      <input class="mm-input mm-pick-free" id="${id}" autocomplete="off"
        value="${esc(v)}" placeholder="${esc(placeholder)}"
        style="margin-top:6px${custom ? "" : ";display:none"}">`;
  }

  // Relie un menu à son champ. Retourne une fonction de rafraîchissement, pour
  // les listes en cascade (le pays filtre les régions, la région les appellations).
  _bindPicker(box, id, getOptions, placeholder, onChange) {
    const sel = box.querySelector(`#${id}-sel`);
    const inp = box.querySelector(`#${id}`);
    if (!sel || !inp) return () => {};

    const refresh = () => {
      const opts = getOptions() || [];
      const cur = String(inp.value || "");
      const known = opts.includes(cur);
      sel.innerHTML =
        `<option value="">— ${esc(placeholder)} —</option>` +
        opts.map(o => `<option value="${esc(o)}"${o === cur ? " selected" : ""}>${esc(o)}</option>`).join("") +
        `<option value="__other__"${cur && !known ? " selected" : ""}>✏️ Autre (saisir)…</option>`;
      inp.style.display = (cur && !known) ? "" : "none";
    };

    sel.addEventListener("change", () => {
      if (sel.value === "__other__") {
        inp.style.display = ""; inp.value = ""; inp.focus();
      } else {
        inp.value = sel.value; inp.style.display = "none";
      }
      onChange?.();
    });
    inp.addEventListener("change", () => onChange?.());
    return refresh;
  }

  // Contexte transmis à l'IA pour l'identification (v7.1.9, DÉFINIE en v7.1.11).
  // Cette fonction était appelée par la recherche et par « Identifier avec mes
  // infos » mais n'avait jamais été écrite : chaque recherche échouait aussitôt
  // sur « _formContext is not a function ». La promesse étant rejetée avant
  // toute mise à jour de l'affichage, le message « Recherche en cours… » restait
  // affiché indéfiniment et aucun résultat n'apparaissait.
  // On ne transmet que les champs RENSEIGNÉS : appellation, producteur et
  // millésime suffisent souvent à lever une ambiguïté (deux cuvées d'un même
  // château, par exemple), pour un surcoût de quelques dizaines de tokens.
  _formContext(box) {
    const v = (id) => box.querySelector(`#${id}`)?.value?.trim() || "";
    const ctx = {
      name:        v("bt-name"),
      vintage:     v("bt-vintage"),
      producer:    v("bt-producer"),
      appellation: v("bt-appellation"),
      region:      v("bt-region"),
      country:     v("bt-country"),
      grapes:      v("bt-grapes"),
    };
    // La couleur n'est transmise que si elle a été CHOISIE. Le sélecteur vaut
    // « rouge » par défaut : l'envoyer systématiquement orienterait l'IA vers un
    // rouge alors que l'utilisateur n'a rien indiqué.
    const t = box.querySelector("#bt-type")?.value || "";
    if (t && t !== "red") ctx.type = t;
    for (const k of Object.keys(ctx)) if (!ctx[k]) delete ctx[k];
    return ctx;
  }

  _bottleFormHTML(wine, pendingSlot, preset) {
    const racks = this._data?.cellar?.racks || [];
    const isEdit = !!wine;
    const b = wine || preset || {};
    return `
      <div class="mm-header">
        <span class="mm-title">${isEdit ? "Modifier le vin" : "Ajouter un vin"}</span>
        <button class="mm-close" data-close>✕</button>
      </div>
      <div class="mm-body">

        <!-- Bloc recherche / photo -->
        <div class="mm-search-block">
          <div class="mm-search-row">
            <div class="mm-search-wrap">
              <span class="mm-search-icon">🔍</span>
              <input class="mm-input mm-search-input" id="viv-query"
                placeholder="Rechercher : château, domaine, appellation..."
                value="${esc(b.name || "")}">
            </div>
            <button class="mm-btn-photo" id="btn-photo" title="Scanner l'étiquette">📷</button>
            <input type="file" id="photo-input" accept="image/*" style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0;overflow:hidden">
            <input type="file" id="photo-input-cam" accept="image/*" capture="environment" style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0;overflow:hidden">
          </div>
          <div id="search-banner"></div>
          <div id="viv-results" class="mm-viv-results"></div>
          <!-- v7.1.9 : identification À PARTIR DES CHAMPS déjà remplis. Sans ce
               bouton, un utilisateur dont le scan a échoué mais qui connaît son
               appellation n'avait aucun moyen de relancer l'IA. -->
          <button class="mm-btn-identify" id="bt-identify" type="button">
            🔍 Identifier avec mes infos
          </button>
          <div class="mm-idhint">Renseignez ce que vous savez (appellation, producteur, millésime…) :
            l'IA s'appuie dessus pour trouver le bon vin et compléter le reste.</div>
        </div>

        <!-- Aperçu image -->
        <div id="viv-img-preview"></div>

        <!-- Champs principaux -->
        <div class="mm-row">
          <div class="mm-field">
            <label class="mm-label">Nom du vin *</label>
            <input class="mm-input" id="bt-name" value="${esc(b.name || "")}" placeholder="Château Pétrus">
          </div>
          <div class="mm-field">
            <label class="mm-label">Millésime</label>
            <input class="mm-input" id="bt-vintage" value="${esc(b.vintage || "")}" placeholder="2019" maxlength="4">
          </div>
        </div>
        <div class="mm-row">
          <div class="mm-field">
            <label class="mm-label">Format</label>
            <select class="mm-input" id="bt-size">
              ${BOTTLE_SIZES.map(([val, lbl]) =>
                `<option value="${val}" ${(b.size || "75cl") === val ? "selected" : ""}>${lbl}</option>`).join("")}
            </select>
          </div>
          <div class="mm-field">
            <label class="mm-label">Coup de cœur</label>
            <button type="button" id="bt-favorite" class="mm-fav${b.favorite ? " on" : ""}"
              title="Coup de cœur" aria-pressed="${b.favorite ? "true" : "false"}">${b.favorite ? "★" : "☆"}</button>
          </div>
        </div>
        <div class="mm-field">
          <label class="mm-label">Forme de la bouteille</label>
          <select class="mm-input" id="bt-shape">
            <option value="" ${!b.shape ? "selected" : ""}>Automatique (IA / type de vin)</option>
            ${BOTTLE_SHAPE_LABELS.map(([val, lbl]) =>
              `<option value="${val}" ${b.shape === val ? "selected" : ""}>${lbl}</option>`).join("")}
          </select>
        </div>
        <div class="mm-row">
          <div class="mm-field">
            <label class="mm-label">Type</label>
            <select class="mm-input" id="bt-type">
              ${Object.entries(WINE_TYPES).map(([v, t]) =>
                `<option value="${v}" ${(b.type || "red") === v ? "selected" : ""}>${t.emoji} ${t.label}</option>`
              ).join("")}
            </select>
          </div>
          <div class="mm-field">
            <label class="mm-label">Alcool (% vol)</label>
            <input class="mm-input" id="bt-alcohol" type="number" step="0.1" min="0" max="25" inputmode="decimal"
              placeholder="13,5" value="${b.alcohol || ""}">
          </div>
        </div>
        <div class="mm-row">
          <div class="mm-field">
            <label class="mm-label">Prix d'achat (€)</label>
            <input class="mm-input" id="bt-paid" type="number" step="0.01" min="0" inputmode="decimal" placeholder="Payé par bouteille" value="${b.price_paid || ""}">
          </div>
          <div class="mm-field">
            <label class="mm-label">Valeur actuelle (€)</label>
            <input class="mm-input" id="bt-price" type="number" step="0.01" min="0" inputmode="decimal" placeholder="Prix du marché" value="${b.price || ""}">
          </div>
        </div>
        <div class="mm-row">
          <div class="mm-field">
            <label class="mm-label">Producteur</label>
            <input class="mm-input" id="bt-producer" list="dl-producer" autocomplete="off"
              value="${esc(b.producer || "")}" placeholder="Domaine...">
            <datalist id="dl-producer">
              ${this._producerSuggestions().map(n => `<option value="${esc(n)}"></option>`).join("")}
            </datalist>
          </div>
          <div class="mm-field">
            ${this._pickerHTML("bt-appellation", b.appellation,
              wwAppellations(b.country || "", b.region || ""), "Appellation", "Appellation")}
          </div>
        </div>
        <div class="mm-row">
          <div class="mm-field">
            <label class="mm-label">À boire à partir de</label>
            <input class="mm-input" id="bt-from" value="${esc(b.drink_from || "")}" placeholder="2025">
          </div>
          <div class="mm-field">
            <label class="mm-label">À boire avant</label>
            <input class="mm-input" id="bt-until" value="${esc(b.drink_until || "")}" placeholder="2035">
          </div>
        </div>
        <div class="mm-row">
          <div class="mm-field" style="grid-column:1/-1">
            <label class="mm-label">Note /5</label>
            <input class="mm-input" id="bt-vrating" type="number" step="0.1" min="0" max="5" value="${b.vivino_rating || ""}">
          </div>
        </div>

        ${!isEdit ? `
        <div class="mm-row">
          <div class="mm-field">
            <label class="mm-label">Casier *</label>
            <select class="mm-input" id="bt-rack">
              ${racks.map((f) =>
                `<option value="${esc(f.id)}" ${pendingSlot?.rack_id === f.id ? "selected" : ""}>${esc(f.name)}</option>`
              ).join("")}
            </select>
          </div>
          <div class="mm-field" style="grid-column:1/-1">
            <label class="mm-label">Emplacements (cliquer pour sélectionner)</label>
            <input type="hidden" id="bt-slots" value="${pendingSlot != null ? pendingSlot.slot : ""}">
            <div id="bt-slot-picker" class="sp-picker"></div>
          </div>
        </div>` : ""}

        ${(() => {
          const prov = this._provenanceOf(b);
          return `
        <div class="mm-row">
          <div class="mm-field" style="grid-column:1/-1">
            <label class="mm-label">Provenance</label>
            <select class="mm-input" id="bt-prov-type">
              ${PROVENANCE_TYPES.map(p =>
                `<option value="${p.v}" ${prov.type === p.v ? "selected" : ""}>${p.emoji ? p.emoji + " " : ""}${p.l}</option>`
              ).join("")}
            </select>
          </div>
        </div>
        <div class="mm-field" id="bt-prov-field" style="${(prov.type && prov.type !== "gift") ? "" : "display:none"}">
          <label class="mm-label" id="bt-prov-label">${esc((prov.emoji ? prov.emoji + " " : "") + prov.ask)}</label>
          <input class="mm-input" id="bt-provenance" list="bt-prov-list" autocomplete="off"
            value="${esc(prov.type === "gift" ? "" : prov.detail)}" placeholder="${esc(prov.eg ? "ex. " + prov.eg : "")}">
          <datalist id="bt-prov-list">
            ${this._provenanceSuggestions(prov.type).map(n => `<option value="${esc(n)}"></option>`).join("")}
          </datalist>
        </div>`;
        })()}
        <div class="mm-row">
          <div class="mm-field" style="grid-column:1/-1">
            <label class="mm-label">Événement</label>
            <select class="mm-input" id="bt-event">
              ${EVENT_TYPES.map(e =>
                `<option value="${e.v}" ${(b.event || "") === e.v ? "selected" : ""}>${e.emoji ? e.emoji + " " : ""}${e.l}</option>`
              ).join("")}
            </select>
          </div>
        </div>
        <div class="mm-field" id="bt-gift-field" style="${this._provenanceOf(b).type === "gift" ? "" : "display:none"}">
          <label class="mm-label">🎁 De la part de</label>
          <input class="mm-input" id="bt-gifted-by" list="bt-donors" autocomplete="off"
            value="${esc(b.gifted_by || "")}" placeholder="Qui vous a offert cette bouteille ?">
          <datalist id="bt-donors">
            ${this._donorSuggestions().map(n => `<option value="${esc(n)}"></option>`).join("")}
          </datalist>
        </div>

        <div class="mm-field">
          <label class="mm-label">Notes personnelles</label>
          <textarea class="mm-input mm-textarea" id="bt-notes"
            placeholder="Impressions, occasion...">${esc(b.notes || "")}</textarea>
        </div>

        <!-- Photo de la bouteille (prise / galerie / URL) -->
        <div class="mm-field">
          <label class="mm-label">📷 Photo de la bouteille</label>
          <div class="mm-photo-box">
            <div class="mm-photo-thumb ${b.image_url ? "" : "empty"}" id="bt-photo-thumb">
              ${b.image_url ? `<img src="${esc(b.image_url)}" alt="">` : `<span class="mm-photo-ph">Aucune photo</span>`}
            </div>
            <div class="mm-photo-actions">
              <button type="button" class="mm-photo-btn" id="bt-photo-cam">📷 Photo</button>
              <button type="button" class="mm-photo-btn" id="bt-photo-pick">🖼️ Galerie</button>
              <button type="button" class="mm-photo-btn mm-photo-btn-rm ${b.image_url ? "" : "hidden"}" id="bt-photo-rm">🗑️ Retirer</button>
            </div>
          </div>
          <input type="file" id="bt-photo-file" accept="image/*" style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0">
          <input type="file" id="bt-photo-file-cam" accept="image/*" capture="environment" style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0">
          <input class="mm-input mm-photo-url" id="bt-photo-url" placeholder="… ou coller un lien d'image (https://…)" autocomplete="off" value="${(b.image_url && /^https?:/i.test(b.image_url)) ? esc(b.image_url) : ""}">
          <div class="mm-photo-hint">La photo prise pour scanner l'étiquette devient aussi la photo affichée.</div>
        </div>

        <!-- v7.1.9 : ORIGINE — ces champs étaient cachés et remplis par l'IA
             seulement. Ils sont désormais saisissables, avec un référentiel
             mondial en cascade (pays → région → appellation). -->
        <div class="mm-section-title">🌍 Origine</div>
        <div class="mm-row">
          <div class="mm-field">
            ${this._pickerHTML("bt-country", b.country, wwCountries(), "Pays", "Pays")}
          </div>
          <div class="mm-field">
            ${this._pickerHTML("bt-region", b.region, wwRegions(b.country || ""), "Région", "Région")}
          </div>
        </div>
        <div class="mm-idhint" style="margin:-4px 0 10px">Choisir une appellation (plus haut)
          renseigne automatiquement la région et le pays.</div>
        <!-- v7.1.9 : CÉPAGES — nouveau champ, plusieurs valeurs possibles -->
        <div class="mm-section-title">🍇 Cépages</div>
        <div class="mm-field">
          <select class="mm-input mm-pick" id="bt-grape-sel">
            <option value="">— Ajouter un cépage (assemblages possibles) —</option>
            ${WINE_GRAPES.map(g => `<option value="${esc(g)}">${esc(g)}</option>`).join("")}
            <option value="__other__">✏️ Autre (saisir)…</option>
          </select>
          <input class="mm-input" id="bt-grape-pick" autocomplete="off" placeholder="Nom du cépage, puis Entrée"
            style="margin-top:6px;display:none">
          <div class="mm-chips" id="bt-grape-chips"></div>
          <input type="hidden" id="bt-grapes" value="${esc(b.grapes || "")}">
        </div>

        <!-- v7.1.9 : DÉGUSTATION — également cachés auparavant -->
        <div class="mm-section-title">👃 Dégustation</div>
        <div class="mm-field">
          <label class="mm-label">Notes de dégustation</label>
          <input class="mm-input" id="bt-tasting" value="${esc(b.tasting_notes || "")}"
            placeholder="Fruits noirs, tanins soyeux…">
        </div>
        <div class="mm-field">
          <label class="mm-label">Accords mets-vins</label>
          <input class="mm-input" id="bt-pairing" value="${esc(b.food_pairing || "")}"
            placeholder="Viandes rouges, fromages affinés">
        </div>

        <!-- URL techniques : restent cachées (non saisissables par nature) -->
        <input type="hidden" id="bt-image_url"   value="${esc(b.image_url  || "")}">
        <input type="hidden" id="bt-vivino_url"  value="${esc(b.vivino_url || "")}">
      </div>
      <div class="mm-footer">
        <button class="mm-btn mm-btn-ghost" data-close>Annuler</button>
        <button class="mm-btn mm-btn-primary" id="bt-submit">
          ${isEdit ? "Enregistrer" : "Ajouter à la cave"}
        </button>
      </div>`;
  }

  _bindBottleForm(box, wine, pendingSlot) {
    // ── v7.1.9 : cascade Pays → Région → Appellation ────────────────────────
    // Les listes proposées sont filtrées par le niveau supérieur (15 à 40 choix
    // au lieu de 765), et la déduction inverse remplit automatiquement les
    // niveaux parents quand on choisit une appellation ou une région.
    const cEl = box.querySelector("#bt-country");
    const rEl = box.querySelector("#bt-region");
    const aEl = box.querySelector("#bt-appellation");

    // v7.1.10 : les trois niveaux sont désormais de VRAIS menus déroulants
    // (_bindPicker), chacun renvoyant sa fonction de rafraîchissement. La
    // cascade et les déductions inverses sont inchangées : seul l'affichage
    // passe de la liste de suggestions au menu.
    let refRegions = () => {}, refApps = () => {};
    const refCountry = this._bindPicker(box, "bt-country", () => wwCountries(), "Pays",
      () => { refRegions(); refApps(); });
    refRegions = this._bindPicker(box, "bt-region",
      () => wwRegions((cEl?.value || "").trim()), "Région", () => {
        const c = wwCountryOfRegion((rEl?.value || "").trim());
        if (c && cEl && !cEl.value.trim()) { cEl.value = c; refCountry(); }  // déduction du pays
        refApps();
      });
    refApps = this._bindPicker(box, "bt-appellation",
      () => wwAppellations((cEl?.value || "").trim(), (rEl?.value || "").trim()), "Appellation", () => {
        const res = wwResolve((aEl?.value || "").trim());
        if (!res) return;
        if (rEl && !rEl.value.trim()) { rEl.value = res.region; }   // déduction de la région
        if (cEl && !cEl.value.trim()) { cEl.value = res.country; } // puis du pays
        refCountry(); refRegions();
      });
    refCountry(); refRegions(); refApps();
    // Rafraîchit les menus après un remplissage par l'IA (les valeurs changent
    // sans interaction utilisateur : sans cela le menu resterait désynchronisé)
    box._mmSyncPickers = () => { refCountry(); refRegions(); refApps(); };

    // ── v7.1.9 : cépages multiples (étiquettes retirables) ──────────────────
    const gHidden = box.querySelector("#bt-grapes");
    const gChips  = box.querySelector("#bt-grape-chips");
    const gPick   = box.querySelector("#bt-grape-pick");
    const grapes = (gHidden?.value || "").split(",").map(s => s.trim()).filter(Boolean);
    const renderGrapes = () => {
      if (gHidden) gHidden.value = grapes.join(", ");
      if (!gChips) return;
      gChips.innerHTML = grapes.map((g, i) =>
        `<span class="mm-chip"><b>${esc(g)}</b><span class="mm-chip-x" data-i="${i}">✕</span></span>`).join("");
      gChips.querySelectorAll(".mm-chip-x").forEach(x =>
        x.addEventListener("click", () => { grapes.splice(parseInt(x.dataset.i), 1); renderGrapes(); }));
    };
    const addGrape = () => {
      const v = (gPick?.value || "").trim();
      if (!v) return;
      // doublon insensible à la casse
      if (!grapes.some(g => g.toLowerCase() === v.toLowerCase())) grapes.push(v);
      if (gPick) gPick.value = "";
      renderGrapes();
    };
    gPick?.addEventListener("change", addGrape);
    gPick?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addGrape(); } });
    // v7.1.10 : le menu ajoute directement le cépage choisi ; « Autre » ouvre la
    // saisie libre pour un cépage absent du référentiel.
    const gSel = box.querySelector("#bt-grape-sel");
    gSel?.addEventListener("change", () => {
      if (gSel.value === "__other__") {
        if (gPick) { gPick.style.display = ""; gPick.value = ""; gPick.focus(); }
      } else if (gSel.value) {
        if (gPick) { gPick.value = gSel.value; gPick.style.display = "none"; }
        addGrape();
      }
      gSel.value = "";                     // le menu revient à son invite
    });
    renderGrapes();

    let searchTimer;
    const qInput   = box.querySelector("#viv-query");
    const results  = box.querySelector("#viv-results");
    const imgWrap  = box.querySelector("#viv-img-preview");
    const banner   = box.querySelector("#search-banner");
    const btnPhoto = box.querySelector("#btn-photo");
    const fileInput= box.querySelector("#photo-input");
    const fileInputCam = box.querySelector("#photo-input-cam");

    // Champ « De la part de » : piloté par la seule Provenance.
    const giftField = box.querySelector("#bt-gift-field");
    const provSel   = box.querySelector("#bt-prov-type");
    const provField = box.querySelector("#bt-prov-field");
    const provInput = box.querySelector("#bt-provenance");
    const provLabel = box.querySelector("#bt-prov-label");
    const provList  = box.querySelector("#bt-prov-list");
    const syncGift = () => {
      if (giftField) giftField.style.display = provSel?.value === "gift" ? "" : "none";
    };
    provSel?.addEventListener("change", () => {
      const t = provSel.value;
      const meta = PROVENANCE_LABEL[t] || PROVENANCE_LABEL[""];
      if (provField) provField.style.display = (t && t !== "gift") ? "" : "none";
      if (provLabel) provLabel.textContent = (meta.emoji ? meta.emoji + " " : "") + meta.ask;
      if (provInput) provInput.placeholder = meta.eg ? "ex. " + meta.eg : "";
      if (provList) {
        // Les suggestions sont filtrées par type : les cavistes ne polluent pas
        // la liste des foires aux vins, et inversement.
        provList.innerHTML = this._provenanceSuggestions(t)
          .map(n => `<option value="${esc(n)}"></option>`).join("");
      }
      // Aucun couplage vers Événement : « reçue en cadeau » est une provenance,
      // « ne pas toucher », « grande occasion » sont des intentions. Les écrire
      // toutes deux « Cadeau » affichait deux fois le même mot l'un sous l'autre.
      syncGift();
    });

    // ── Photo de la bouteille : preview + prise/galerie + URL + retrait ──
    const photoHidden = box.querySelector("#bt-image_url");
    const photoThumb  = box.querySelector("#bt-photo-thumb");
    const photoFile   = box.querySelector("#bt-photo-file");
    const photoUrl    = box.querySelector("#bt-photo-url");
    const photoRm     = box.querySelector("#bt-photo-rm");
    const setPhoto = (src) => {
      if (photoHidden) photoHidden.value = src || "";
      if (photoThumb) {
        photoThumb.classList.toggle("empty", !src);
        photoThumb.innerHTML = src ? `<img src="${esc(src)}" alt="">` : `<span class="mm-photo-ph">Aucune photo</span>`;
      }
      if (photoRm) photoRm.classList.toggle("hidden", !src);
    };
    // « Photo » ouvre l'appareil photo, « Galerie » le sélecteur classique.
    // DEUX inputs statiques distincts : l'attribut capture doit être présent dès la
    // création de l'input (les WebView Android ignorent un setAttribute dynamique
    // et ouvraient la pellicule à la place de l'appareil photo).
    const photoFileCam = box.querySelector("#bt-photo-file-cam");
    box.querySelector("#bt-photo-cam")?.addEventListener("click", async () => {
      // v7.0.1 : la caméra directe (getUserMedia) est TOUJOURS tentée en
      // premier — _captureViaCamera explique lui-même pourquoi si elle échoue
      const shot = await this._captureViaCamera();
      if (shot instanceof File) { onPhotoFile(shot); return; }
      if (shot === "cancel") return;
      photoFileCam?.click();   // repli : input statique avec capture
    });
    box.querySelector("#bt-photo-pick")?.addEventListener("click", () => photoFile?.click());
    // Accepte un <input type=file> ou directement un File (modal caméra)
    const onPhotoFile = async (inp) => {
      const file = inp instanceof File ? inp : inp.files?.[0];
      if (!file) return;
      if (photoThumb) {
        photoThumb.classList.remove("empty");
        photoThumb.innerHTML = `<span class="mm-photo-ph"><span class="mm-spinner"></span></span>`;
      }
      try {
        const compressed = await this._compressImage(file._scanDataUrl || file, 600, 0.7);
        setPhoto(compressed);
        if (photoUrl) photoUrl.value = "";   // on privilégie la photo prise
        this._showToast("success", "Photo ajoutée");
      } catch (e) {
        setPhoto(photoHidden?.value || "");
        this._showToast("error", "Impossible de lire cette image");
      }
      if (!(inp instanceof File)) inp.value = "";   // permet de reprendre la même photo ensuite
    };
    photoFile?.addEventListener("change", () => onPhotoFile(photoFile));
    photoFileCam?.addEventListener("change", () => onPhotoFile(photoFileCam));
    photoUrl?.addEventListener("change", () => {
      const v = (photoUrl.value || "").trim();
      if (v && /^https?:/i.test(v)) setPhoto(v);
      else if (!v) setPhoto("");
    });
    photoRm?.addEventListener("click", () => { setPhoto(""); if (photoUrl) photoUrl.value = ""; });

    // ── Auto-remplissage depuis un résultat ──────────────────────────────────
    // v7.1.9 : applique un résultat SANS écraser une saisie divergente. Les
    // champs vides sont complétés ; les écarts significatifs passent par
    // l'écran de vérification (_conflictHTML) où l'utilisateur tranche.
    const fillFrom = (w, force = false) => {
      const protectedIds = force ? new Set() : new Set(
        this._detectConflicts(box, w).conflicts.map(c => c.id));
      const set = (id, val) => {
        if (protectedIds.has(id)) return;          // conflit → laissé à l'utilisateur
        const el = box.querySelector(`#${id}`);
        if (el && val != null && val !== "" && val !== 0) el.value = val;
      };
      set("bt-name",        w.name);
      set("bt-vintage",     w.vintage);
      set("bt-producer",    w.producer);
      set("bt-appellation", w.appellation);
      set("bt-from",        w.drink_from  || "");
      set("bt-until",       w.drink_until || "");
      set("bt-vrating",     w.vivino_rating || "");
      set("bt-alcohol",     w.alcohol || "");          // degré lu sur l'étiquette par l'IA
      if (w.price > 0) { const el = box.querySelector("#bt-price"); if (el) el.value = w.price; }
      // N'écrase l'image que si l'utilisateur n'a pas déjà mis sa propre photo
      const imgEl = box.querySelector("#bt-image_url");
      if (imgEl && !imgEl.value && w.image_url) {
        imgEl.value = w.image_url;
        const th = box.querySelector("#bt-photo-thumb");
        const rm = box.querySelector("#bt-photo-rm");
        if (th) { th.classList.remove("empty"); th.innerHTML = `<img src="${esc(w.image_url)}" alt="">`; }
        if (rm) rm.classList.remove("hidden");
      }
      set("bt-vivino_url",  w.vivino_url  || "");
      set("bt-region",      w.region      || "");
      set("bt-country",     w.country     || "");
      set("bt-tasting",     w.tasting_notes || "");
      set("bt-pairing",     w.food_pairing  || "");
      if (w.grapes) { set("bt-grapes", w.grapes); box.dispatchEvent(new CustomEvent("mm-grapes-changed")); }
      box._mmSyncPickers?.();   // v7.1.10 : menus alignés sur les valeurs reçues
      const typeEl = box.querySelector("#bt-type");
      if (typeEl && w.type) typeEl.value = w.type;
      const shapeEl = box.querySelector("#bt-shape");
      if (shapeEl && w.shape) shapeEl.value = w.shape;   // forme détectée par Gemini
      results.innerHTML = "";
      results.style.display = "none";
      if (w.image_url) {
        imgWrap.innerHTML = `<img src="${esc(w.image_url)}"
          style="width:56px;display:block;margin:0 auto 10px;border-radius:8px;box-shadow:0 2px 8px rgba(0,0,0,0.5)">`;
      }
      if (!force) {
        const { conflicts, filled } = this._detectConflicts(box, w);
        if (conflicts.length) this._openConflict(box, w, conflicts, filled);
      }
    };

    // ── Affichage des résultats ───────────────────────────────────────────────
    const showResults = (response) => {
      // Nettoyer les anciens banners
      banner.innerHTML = "";
      const { results: wines = [], error, source } = response;

      // Afficher le banner d'erreur si besoin
      if (error) {
        const msg = ERROR_MESSAGES[error] || error;
        const level = ["quota_exceeded", "service_unavailable", "timeout", "truncated"].includes(error) ? "warning" : "error";
        banner.innerHTML = `<div class="mm-search-banner mm-search-banner--${level}">${msg}</div>`;
      } else if (source === "off" && box.querySelector("#viv-query").value.trim().length >= 3) {
        // Info discrète : résultats OFF sans erreur (pas de clé Gemini)
        // On ne l'affiche que si la recherche a produit des résultats
        if (wines.length > 0) {
          banner.innerHTML = `<div class="mm-search-banner mm-search-banner--info">
            ℹ️ Résultats Open Food Facts — ajoutez une clé Gemini pour les notes de dégustation.
          </div>`;
        }
      }

      if (!wines.length) {
        results.innerHTML = `<div class="mm-viv-loading">Aucun résultat — remplissez manuellement</div>`;
        results.style.display = "block";
        return;
      }

      results.style.display = "block";
      results.innerHTML = wines.map((w, i) => `
        <div class="mm-viv-item" data-idx="${i}">
          ${w.image_url
            ? `<img src="${esc(w.image_url)}" style="width:28px;border-radius:4px;flex-shrink:0">`
            : `<span style="font-size:1.38em;flex-shrink:0">${WINE_TYPES[w.type]?.emoji || "🍷"}</span>`}
          <div style="flex:1;min-width:0">
            <div class="mm-viv-name">${esc(w.name)}${w.vintage ? " " + esc(w.vintage) : ""}</div>
            <div class="mm-viv-sub">${[
              w.appellation ? esc(w.appellation) : null,
              w.region      ? esc(w.region)      : null,
              w.vivino_rating ? "⭐ " + w.vivino_rating : null
            ].filter(Boolean).join(" · ")}</div>
            ${w.tasting_notes ? `<div class="mm-viv-notes">${esc(w.tasting_notes)}</div>` : ""}
          </div>
        </div>`).join("");

      results.querySelectorAll(".mm-viv-item").forEach((el) =>
        el.addEventListener("click", () => fillFrom(wines[parseInt(el.dataset.idx)]))
      );
    };

    // ── Recherche texte avec debounce 600ms ───────────────────────────────────
    qInput?.addEventListener("input", () => {
      clearTimeout(searchTimer);
      const q = qInput.value.trim();
      if (q.length < 3) {
        results.innerHTML = "";
        results.style.display = "none";
        banner.innerHTML = "";
        return;
      }
      results.style.display = "block";
      results.innerHTML = `<div class="mm-viv-loading">
        <span class="mm-spinner"></span> Recherche en cours...
      </div>`;
      searchTimer = setTimeout(async () => {
        const response = await this._searchWine(q, this._formContext(box));   // v7.1.9
        showResults(response);
      }, 600);
    });

    // ── v7.1.9 : « Identifier avec mes infos » ───────────────────────────────
    // Part des CHAMPS remplis plutôt que du texte de recherche. Réponse au cas
    // remonté : scan infructueux, mais l'utilisateur connaît son appellation.
    box.querySelector("#bt-identify")?.addEventListener("click", async () => {
      const ctx = this._formContext(box);
      const q = [ctx.name, ctx.producer, ctx.appellation, ctx.vintage]
        .filter(Boolean).join(" ").trim();
      if (!q) {
        this._showToast("info", "Renseignez au moins le nom, le producteur ou l'appellation.");
        return;
      }
      results.style.display = "block";
      results.innerHTML = `<div class="mm-viv-loading"><span class="mm-spinner"></span> Identification en cours…</div>`;
      const response = await this._searchWine(q, ctx);
      showResults(response);
    });

    // ── Scan photo de l'étiquette ─────────────────────────────────────────────
    // Scan d'étiquette : sur mobile, proposer l'appareil photo direct ou la galerie.
    // Sur PC (souris), comportement inchangé : sélecteur de fichiers direct.
    btnPhoto?.addEventListener("click", () => {
      if (this._lastPT !== "touch") {
        fileInput?.click();   // PC : sélecteur de fichiers direct
        return;
      }
      banner.innerHTML = `
        <div class="mm-scan-choice">
          <button type="button" class="mm-scan-btn" id="scan-cam">📷 Prendre une photo</button>
          <button type="button" class="mm-scan-btn" id="scan-lib">🖼️ Galerie</button>
        </div>`;
      banner.querySelector("#scan-cam")?.addEventListener("click", async () => {
        banner.innerHTML = "";
        // v7.0.1 : caméra directe toujours tentée d'abord (diagnostic intégré)
        const shot = await this._captureViaCamera();
        if (shot instanceof File) { onScanFile(shot); return; }
        if (shot === "cancel") return;
        fileInputCam?.click();   // repli : input statique avec capture
      });
      banner.querySelector("#scan-lib")?.addEventListener("click", () => {
        banner.innerHTML = "";
        fileInput?.click();      // input sans capture → galerie / fichiers
      });
    });

    // Accepte un <input type=file> (parcours classique) ou directement un File
    // (photo issue du modal caméra getUserMedia)
    const onScanFile = async (inp) => {
      const file = inp instanceof File ? inp : inp.files?.[0];
      if (!file) return;

      // Aperçu immédiat (avant tout redimensionnement / encodage)
      imgWrap.innerHTML = `<div class="mm-photo-loading">
        ${file._scanDataUrl ? `<img src="${file._scanDataUrl}" style="width:80px;border-radius:8px;opacity:0.6;display:block;margin:0 auto 6px">` : ""}
        <div style="text-align:center;font-size:0.85em;color:var(--mm-muted,#888)">
          <span class="mm-spinner"></span> Analyse de l'étiquette...
        </div>
      </div>`;
      results.innerHTML = "";
      results.style.display = "none";
      banner.innerHTML = "";
      // Laisse le navigateur peindre l'indicateur de chargement immédiatement
      await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));

      // Redimensionner à 1024 px max (JPEG ~80-150 Ko) pour rester largement sous la
      // limite WebSocket de 4 Mo de Home Assistant (les photos galerie font 5-15 Mo)
      let scanDataUrl;
      let mimeType = "image/jpeg";
      try {
        scanDataUrl = file._scanDataUrl || await this._compressImage(file, 1024, 0.82);
      } catch (e) {
        // Repli si format exotique (ex: HEIC non décodable par WebView) mais < 2.5 Mo
        if (file.size && file.size < 2600000) {
          try {
            scanDataUrl = await new Promise((res, rej) => {
              const r = new FileReader();
              r.onload = () => res(String(r.result || ""));
              r.onerror = () => rej(new Error("Lecture impossible"));
              r.readAsDataURL(file);
            });
            mimeType = file.type || "image/jpeg";
          } catch (e2) { scanDataUrl = ""; }
        }
        if (!scanDataUrl) {
          imgWrap.innerHTML = `<div class="mm-photo-error">Impossible de lire cette image (format non supporté ou fichier trop lourd).</div>`;
          if (!(inp instanceof File)) inp.value = "";
          return;
        }
      }
      if (!file._scanDataUrl && mimeType === "image/jpeg") {
        imgWrap.innerHTML = `<div class="mm-photo-loading">
          <img src="${scanDataUrl}" style="width:80px;border-radius:8px;opacity:0.6;display:block;margin:0 auto 6px">
          <div style="text-align:center;font-size:0.85em;color:var(--mm-muted,#888)">
            <span class="mm-spinner"></span> Analyse de l'étiquette...
          </div>
        </div>`;
      }
      const comma = String(scanDataUrl || "").indexOf(",");
      const b64 = comma >= 0 ? String(scanDataUrl).slice(comma + 1) : "";
      if (!b64) {
        imgWrap.innerHTML = `<div class="mm-photo-error">Image vide ou format non supporté.</div>`;
        if (!(inp instanceof File)) inp.value = "";
        return;
      }

      // La photo scannée devient aussi la photo affichée de la bouteille (miniature 600 px)
      try {
        const compressed = await this._compressImage(scanDataUrl, 600, 0.7);
        const ph = box.querySelector("#bt-image_url");
        const th = box.querySelector("#bt-photo-thumb");
        const rm = box.querySelector("#bt-photo-rm");
        if (ph) ph.value = compressed;
        if (th) { th.classList.remove("empty"); th.innerHTML = `<img src="${esc(compressed)}" alt="">`; }
        if (rm) rm.classList.remove("hidden");
      } catch (e) { /* la compression échoue → on garde au moins l'analyse */ }
      const response = await this._analyzePhoto(b64, mimeType);

      const { results: wines = [], error } = response;

      // Nettoyer l'aperçu loading
      imgWrap.innerHTML = "";

      if (error === "invalid_key" || error === "no_key") {
        imgWrap.innerHTML = `<div class="mm-photo-error">${ERROR_MESSAGES.invalid_key}</div>`;
        return;
      }
      if (!wines.length) {
        imgWrap.innerHTML = `<div class="mm-photo-error">${ERROR_MESSAGES.no_wine_found}</div>`;
        return;
      }
      if (error) {
        banner.innerHTML = `<div class="mm-search-banner mm-search-banner--warning">${ERROR_MESSAGES[error] || esc(error)}</div>`;
      }

      if (wines.length === 1) {
        // Un seul vin identifié → remplissage direct
        fillFrom(wines[0]);
        this._showToast("success", `✅ Étiquette reconnue : ${wines[0].name}`);
      } else {
        // Plusieurs vins possibles → afficher les suggestions
        showResults({ results: wines, error: null, source: "gemini" });
        this._showToast("info", "📷 Plusieurs vins possibles — sélectionnez le bon");
      }
      if (!(inp instanceof File)) inp.value = "";   // permet de re-scanner la même photo ensuite
    };
    fileInput?.addEventListener("change", () => onScanFile(fileInput));
    fileInputCam?.addEventListener("change", () => onScanFile(fileInputCam));

    // ── Coup de cœur : étoile cliquable (★ pleine si actif, ☆ contour sinon) ──
    const fav = box.querySelector("#bt-favorite");
    fav?.addEventListener("click", () => {
      const on = fav.classList.toggle("on");
      fav.textContent = on ? "★" : "☆";
      fav.setAttribute("aria-pressed", on ? "true" : "false");
    });

    // ── Soumission du formulaire ──────────────────────────────────────────────
    box.querySelector("#bt-submit")?.addEventListener("click", async () => {
      const txt = (id) => box.querySelector(`#${id}`)?.value?.trim() || "";
      const num = (id) => parseFloat(box.querySelector(`#${id}`)?.value)  || 0;

      const name = txt("bt-name");
      if (!name) { this._showToast("error", "Le nom du vin est requis."); return; }

      const payload = {
        name,
        vintage:       txt("bt-vintage"),
        size:          txt("bt-size"),
        favorite:      !!box.querySelector("#bt-favorite")?.classList.contains("on"),
        type:          box.querySelector("#bt-type")?.value || "red",
        shape:         box.querySelector("#bt-shape")?.value || "",
        producer:      txt("bt-producer"),
        appellation:   txt("bt-appellation"),
        region:        txt("bt-region"),
        country:       txt("bt-country"),
        grapes:        txt("bt-grapes"),          // v7.1.9 : cépages (liste séparée par virgules)
        price:         num("bt-price") || num("bt-paid"),   // sans prix de marché, la valeur part du prix payé
        price_paid:    num("bt-paid"),
        alcohol:       Math.round(num("bt-alcohol") * 10) / 10,   // % vol, 0 = non renseigné
        drink_from:    txt("bt-from"),
        drink_until:   txt("bt-until"),
        notes:         txt("bt-notes"),
        tasting_notes: txt("bt-tasting"),
        food_pairing:  txt("bt-pairing"),
        vivino_rating: num("bt-vrating"),
        event:         box.querySelector("#bt-event")?.value || "",
        gifted_by:     box.querySelector("#bt-gifted-by")?.value?.trim() || "",
        provenance_type: box.querySelector("#bt-prov-type")?.value || "",
        // Pour un cadeau, le détail vit dans gifted_by : on n'écrit pas une
        // seconde fois le nom du donateur dans provenance.
        provenance:      (box.querySelector("#bt-prov-type")?.value === "gift")
                           ? "" : (box.querySelector("#bt-provenance")?.value?.trim() || ""),
        image_url:     txt("bt-image_url"),
        vivino_url:    txt("bt-vivino_url"),
      };

      try {
        if (wine) {
          await this._hass.callService(DOMAIN, "update_wine", { wine_id: wine.id, ...payload });
        } else {
          const rackId = box.querySelector("#bt-rack")?.value || "";
          const slotsStr = box.querySelector("#bt-slots")?.value || "0";
          const slots = slotsStr.split(",").map(s => parseInt(s.trim())).filter(n => !isNaN(n));
          if (!slots.length) slots.push(0);
          // Créer le vin au premier emplacement
          payload.rack_id = rackId;
          payload.slot     = slots[0];
          await this._hass.callService(DOMAIN, "add_wine", payload);
          // Ajouter les emplacements supplémentaires
          if (slots.length > 1) {
            let added = null;
            for (let attempt = 0; attempt < 5 && !added; attempt++) {
              if (attempt > 0) await new Promise(r => setTimeout(r, 400));
              const freshData = await this._hass.connection.sendMessagePromise({ type: "millesime/get_data" });
              added = (freshData.wines || []).find(w => w.name === name && w.slots?.some(s => s.rack_id === rackId && s.slot === slots[0]));
            }
            if (added) {
              for (let k = 1; k < slots.length; k++) {
                await this._hass.callService(DOMAIN, "add_slot", { wine_id: added.id, rack_id: rackId, slot: slots[k] });
              }
            } else {
              this._showToast("warning", "Emplacements supplémentaires non ajoutés (vin introuvable après création).");
            }
          }
        }
        const bought = !wine && this._rebuyDone;
        if (bought) { try { await this._hass.callService(DOMAIN, "rebuy_remove", { id: bought }); } catch (e) { /* le vin est bien rangé : la liste se corrige à la main */ } }
        this._closeModal();
        if (bought) this._showToast("success", "Rangé en cave et retiré de « À racheter »");
        // Rechargement immédiat (tous les add_wine/add_slot sont déjà persistés
        // à ce stade) + filet de sécurité différé
        await this._refreshAfterWrite();
      } catch (err) {
        this._showToast("error", `Erreur : ${err.message || JSON.stringify(err)}`);
      }
    });

    const renderPicker = () => this._renderSlotPicker(box, "bt-rack", "bt-slot-picker", "bt-slots", null, true);
    box.querySelector("#bt-rack")?.addEventListener("change", renderPicker);
    if (!wine) renderPicker();
  }

  // ── Casiers toutes caves confondues (v7.1.8) ──────────────────────────────
  // Le déplacement d'une bouteille ne listait que les casiers de la cave
  // COURANTE : transférer un vin vers une autre cave était impossible depuis
  // l'interface, alors que le backend le permet déjà (un emplacement ne connaît
  // que son rack_id). Ces deux aides donnent accès à l'ensemble des casiers.
  _allRacks() {
    const out = [];
    for (const c of (this._data?.cellars || [])) {
      for (const r of (c.racks || [])) out.push({ ...r, _cellarName: c.name || "Cave", _cellarId: c.id });
    }
    if (!out.length) {   // repli : ancienne charge utile sans « cellars »
      for (const r of (this._data?.cellar?.racks || [])) out.push({ ...r, _cellarName: "", _cellarId: "" });
    }
    return out;
  }

  _findRack(rackId) {
    return this._allRacks().find(r => r.id === rackId) || null;
  }

  _renderSlotPicker(box, rackSelectId, pickerId, slotInputId, excludeWineId = null, multiSelect = false) {
    const rackId   = box.querySelector(`#${rackSelectId}`)?.value;
    const rack     = this._findRack(rackId);   // v7.1.8 : toutes caves
    const picker    = box.querySelector(`#${pickerId}`);
    const slotInput = box.querySelector(`#${slotInputId}`);
    if (!picker || !rack) return;

    const geo   = this._rackGeom(rack);
    // Un cube n'a pas de colonnes : la grille du sélecteur n'est qu'une liste.
    const cols  = geo.kind === "x" ? 8 : (rack.columns || 8);
    const total = geo.total;
    // Toutes caves : un casier d'une autre cave est occupé pour de vrai, même
    // si la cave affichée n'en sait rien.
    const occupied = {};
    this._allWines().forEach(w => {
      if (w.id === excludeWineId) return;
      w.slots?.forEach(s => {
        if (s.rack_id === rackId) occupied[s.slot] = w;
      });
    });

    const selected = multiSelect
      ? new Set((slotInput.value || "").split(",").map(s => parseInt(s.trim())).filter(n => !isNaN(n)))
      : new Set([parseInt(slotInput.value) || 0]);

    let dots = "";
    // v7.6.2 — la grille se lit comme le casier : en superposition, la couche
    // posée sur la clayette en bas ; en profondeur, le rang du fond au-dessus.
    const order = [];
    for (const vr of this._visualRows(rack, Math.ceil(total / cols)))
      for (let c = 0; c < cols; c++) { const i = vr * cols + c; if (i < total) order.push(i); }
    for (const i of order) {
      const bt   = occupied[i];
      const wt   = bt ? (WINE_TYPES[bt.type] || WINE_TYPES.red) : null;
      const isSel = !bt && selected.has(i);
      dots += `<div class="sp-dot ${bt ? "sp-taken" : "sp-free"}${isSel ? " sp-sel" : ""}"
        data-s="${i}"
        style="${bt ? `--sp-c:${wt.color}` : isSel ? "--sp-c:#a78bfa" : ""}"
        title="${bt ? bt.name + (bt.vintage ? " " + bt.vintage : "") : this._slotLabel({ rack_id: rackId, slot: i })}"></div>`;
    }

    const selArr = [...selected].sort((a, b) => a - b);
    // Affichage humain : le même libellé que partout ailleurs (v7.6.2). Le
    // sélecteur avait sa propre formule, qui ignorait la profondeur : sur une
    // clayette profonde en superposition, il annonçait une « ét. 2 » inexistante.
    const fmtSlot = (n) => this._slotWhere(rack, n);
    const label = multiSelect
      ? `${selArr.length} emplacement${selArr.length > 1 ? "s" : ""} sélectionné${selArr.length > 1 ? "s" : ""} : <strong>${selArr.map(fmtSlot).join(", ")}</strong>`
      : `Emplacement sélectionné : <strong>${fmtSlot(selArr[0])}</strong>`;
    picker.innerHTML = `
      <div class="sp-grid" style="grid-template-columns:repeat(${cols},minmax(0,var(--sp-track,1fr)))">${dots}</div>
      <div class="sp-label">${label}</div>`;

    picker.querySelectorAll(".sp-free").forEach(dot => {
      dot.addEventListener("click", () => {
        const s = parseInt(dot.dataset.s);
        if (multiSelect) {
          if (selected.has(s)) selected.delete(s);
          else selected.add(s);
          slotInput.value = [...selected].sort((a, b) => a - b).join(",");
        } else {
          slotInput.value = s;
        }
        this._renderSlotPicker(box, rackSelectId, pickerId, slotInputId, excludeWineId, multiSelect);
      });
    });
  }

  // ── Libellé d'emplacement (commun à tous les affichages) ─────────────────────
  // Regroupe casier · étagère · position : l'étagère et la position (1-based) sont
  // déduites du numéro de slot et des colonnes du casier ; l'étagère est omise si
  // le casier n'en a qu'une.

  // Géométrie d'un casier, calculée UNE fois. La capacité se lisait auparavant
  // dans six endroits différents, chacun avec sa propre formule : ajouter la
  // profondeur sans centraliser aurait donné six capacités divergentes.
  // Les quatre triangles, dans l'ordre où ils sont numérotés.
  // Taille d'un cube en X : le nombre de rangs d'un compartiment. Un seul
  // nombre, parce qu'un cube n'a qu'une taille — les quatre compartiments sont
  // le même triangle tourné, ils tiennent donc tous autant de bouteilles.
  _xRows(rack) {
    if (rack?.xrows != null) return mmXSize(rack.xrows);
    // Casiers créés avec la saisie des quatre capacités (7.6.0 de développement)
    const raw = Array.isArray(rack?.xcaps) ? rack.xcaps : [];
    if (!raw.length) return 3;        // le cube de 24, le plus répandu
    const max = Math.max(0, ...raw.map((v) => parseInt(v, 10) || 0));
    for (let k = MM_X_MIN; k <= MM_X_MAX; k++) if (mmXPer(k) >= max) return k;
    return MM_X_MAX;
  }

  // Taille d'un cube à losange : k bouteilles par côté d'un petit carré.
  _xSize(rack) { return mmLosangeSize(rack?.xsize); }

  _rackGeom(rack) {
    // Cubes (en X, ou en X à losange) : pas de grille. Les places viennent du
    // pavage à 45° (mmCube), dans l'ordre des numéros d'emplacement.
    if (mmIsCube(rack?.layout)) {
      const diamond = rack.layout === "x_diamond";
      const rows = diamond ? this._xSize(rack) : this._xRows(rack);
      const cube = mmCube(rack.layout, rows);
      return { kind: "x", variant: cube.variant, rows, cube, radius: cube.R,
               per: diamond ? 0 : mmXPer(rows),
               cols: 1, levels: 1, depth: 1, shelves: 1,
               rowsPerShelf: 1, total: cube.pts.length };
    }
    const cols    = rack?.columns || 8;
    const levels  = rack?.layout === "stacked" ? Math.max(1, Math.min(4, rack.levels || 1)) : 1;
    const depth   = Math.max(1, Math.min(2, parseInt(rack?.depth, 10) || 1));
    const shelves = rack?.shelves || 2;
    const total   = rack?.slots || cols * shelves * levels * depth;
    // Rangées virtuelles par étagère : un niveau par couche, un rang par
    // profondeur. L'ordre compte — les emplacements consécutifs vont d'abord
    // d'avant en arrière, puis de couche en couche, puis d'étagère en étagère.
    return { cols, levels, depth, shelves, total, rowsPerShelf: levels * depth };
  }

  // Hauteur d'un niveau dans sa pile, 0 = posé sur la clayette (v7.6.2).
  // Le serveur renumérote les superpositions une fois ; avant cela (mise à jour
  // pas encore redémarrée), le niveau 0 des données est encore le haut.
  _lvlUp(level, levels) {
    return this._lvlBottom ? level : levels - 1 - level;
  }

  // Rangées virtuelles d'un casier dans l'ordre où on les voit, de haut en bas :
  // étagère par étagère (la 1re en haut), dans chaque étagère les niveaux du
  // haut de la pile vers la clayette, et pour une clayette profonde le rang du
  // fond avant celui de devant (il est dessiné au-dessus).
  _visualRows(rack, vrows) {
    const g = this._rackGeom(rack);
    if (g.kind === "x") return Array.from({ length: vrows }, (_, i) => i);
    const out = [];
    const perShelf = g.levels * g.depth;
    const shelvesN = Math.ceil(vrows / perShelf);
    const ranks = g.depth > 1 ? [1, 0] : [0];
    for (let sh = 0; sh < shelvesN; sh++) {
      for (let h = g.levels - 1; h >= 0; h--) {
        const level = this._lvlBottom ? h : g.levels - 1 - h;
        for (const rank of ranks) {
          const vr = (sh * g.levels + level) * g.depth + rank;
          if (vr < vrows) out.push(vr);
        }
      }
    }
    return out;
  }

  // Décompose un numéro d'emplacement en position physique.
  _slotPos(rack, slot) {
    const g = this._rackGeom(rack);
    if (g.kind === "x") {
      const cells = g.cube.cells;
      let ci = cells.length - 1;
      while (ci > 0 && slot < cells[ci].first) ci--;
      return { ...g, triangle: ci, cell: cells[ci], n: slot - cells[ci].first };
    }
    const col = (slot % g.cols);
    const vr  = Math.floor(slot / g.cols);
    const rank = vr % g.depth;                       // 0 = devant, 1 = derrière
    const rest = Math.floor(vr / g.depth);
    const level = rest % g.levels;                   // 0 = plus bas
    const shelf = Math.floor(rest / g.levels);
    return { ...g, col, vr, rank, level, shelf };
  }

  // Où est l'emplacement dans son casier, sans le nom du casier :
  // « ét. 2 · niv. 1 · rang arrière · n°3 », « losange haut · n°4 »…
  _slotWhere(rack, slot) {
    const p = this._slotPos(rack, slot);
    if (p.kind === "x") return `${p.cell.label} · n°${p.n + 1}`;
    const shelves = rack.shelves || Math.ceil(p.total / (p.cols * p.rowsPerShelf));
    const parts = [];
    if (shelves > 1) parts.push(`ét. ${p.shelf + 1}`);
    // v7.6.2 : niveau 1 = celui qui repose sur la clayette.
    if (p.levels > 1) parts.push(`niv. ${this._lvlUp(p.level, p.levels) + 1}`);
    // Le rang n'est pas un détail d'affichage : la bouteille du fond ne se sort
    // pas sans déplacer celle de devant.
    if (p.depth > 1) parts.push(p.rank === 0 ? "rang avant" : "rang arrière");
    parts.push(`n°${p.col + 1}`);
    return parts.join(" · ");
  }

  _slotLabel(s) {
    // v7.1.8 : recherche dans TOUTES les caves — depuis que le transfert entre
    // caves est possible, une bouteille peut se trouver hors de la cave
    // affichée ; sans cela son emplacement s'affichait comme un identifiant brut.
    const rack = this._findRack(s.rack_id);
    if (!rack) return `${s.rack_id} · n°${(s.slot || 0) + 1}`;
    const body = `${rack.name} · ${this._slotWhere(rack, s.slot || 0)}`;
    // Nom de cave en préfixe si la bouteille est dans une AUTRE cave que l'affichée
    const cur = this._data?.cellar?.id;
    return (rack._cellarId && cur && rack._cellarId !== cur && rack._cellarName)
      ? `${rack._cellarName} · ${body}` : body;
  }

  // Format effectif d'une bouteille : celui de l'emplacement, sinon celui du vin.
  // Retourne un texte uniquement s'il diffère du 75 cl standard.
  _slotSizeTxt(s, wine) {
    const sz = s.size || wine?.size || "";
    return sz && sizeLiters(sz) !== 0.75 ? sz : "";
  }

  // Badges d'emplacement (rendu commun fiche détail / recherche) — format affiché
  // s'il diffère de 75 cl, commentaire en infobulle (📝). `editable` rend chaque
  // badge cliquable (édition du format/commentaire de la bouteille).
  _slotBadges(slots, wine, editable = false) {
    return (slots || []).map((s, si) => {
      const szt = this._slotSizeTxt(s, wine);
      const tip = [s.comment, editable ? "cliquer pour modifier" : ""].filter(Boolean).join(" — ");
      return `<span class="mm-slot-badge${editable ? " mm-slot-badge--edit" : ""}"
        ${editable ? `data-slot-idx="${si}"` : ""}${tip ? ` title="${esc(tip)}"` : ""}>
        ${esc(this._slotLabel(s))}${szt ? ` · ${esc(szt)}` : ""}${s.comment ? " 📝" : ""}</span>`;
    }).join("");
  }

  // ── Profil aromatique (v7.0.0, refondu v7.0.1, nomenclature v7.1.0) ─────────
  // Format backend : "Fruité:45|Boisé:20|Épicé:15|…" sur les 11 SÉRIES
  // AROMATIQUES œnologiques (v7.1.0 : Empyreumatique, Fermentaire, Sous-bois,
  // Évolution remplacent Grillé, Lacté, Terreux, Tertiaire — anciens noms
  // mappés à la lecture via AROMA_LEGACY, rétro-compatibilité totale).
  // Parsé avec tolérance (ordre libre, familles inconnues ignorées, valeurs
  // bornées 0-100). Rendu au choix : radar ou barres horizontales, en SVG
  // natif — réglage dans ⚙️ Options (this._aromaMode). Depuis v7.0.1 : section
  // TOUJOURS visible sur la fiche (plus de repli), axes du radar ADAPTATIFS
  // selon la couleur du vin (AROMA_AXES_BY_TYPE) + toute famille présente,
  // couleurs du polygone reprises du type de vin.
  static AROMA_FAMILIES = ["Fruité", "Floral", "Végétal", "Minéral", "Épicé", "Boisé", "Empyreumatique", "Animal", "Fermentaire", "Sous-bois", "Évolution"];

  // v7.1.0 : rétro-compatibilité — les profils générés avant la nomenclature
  // experte utilisent les anciens noms de familles ; on les mappe à la lecture
  // pour que les fiches existantes s'affichent sans relancer l'IA.
  static AROMA_LEGACY = { "grille": "Empyreumatique", "lacte": "Fermentaire", "terreux": "Sous-bois", "tertiaire": "Évolution" };

  // v7.0.1 : axes PERTINENTS par couleur de vin — un blanc n'a pas d'axe
  // « Animal », un rouge n'a guère de « Fermentaire ». Le radar affiche les
  // axes de la couleur + toute famille non listée mais présente dans le profil.
  // v7.1.0 : nomenclature experte (séries aromatiques œnologiques).
  static AROMA_AXES_BY_TYPE = {
    red:       ["Fruité", "Boisé", "Épicé", "Végétal", "Animal", "Sous-bois", "Empyreumatique", "Évolution"],
    white:     ["Fruité", "Floral", "Minéral", "Boisé", "Végétal", "Fermentaire", "Empyreumatique", "Évolution"],
    rose:      ["Fruité", "Floral", "Minéral", "Végétal", "Épicé", "Fermentaire"],
    sparkling: ["Fruité", "Floral", "Minéral", "Empyreumatique", "Fermentaire", "Évolution"],
    dessert:   ["Fruité", "Floral", "Épicé", "Boisé", "Fermentaire", "Évolution"],
  };

  _aromaAxesFor(profile, type) {
    const base = this.constructor.AROMA_AXES_BY_TYPE[type] || this.constructor.AROMA_FAMILIES;
    // Familles hors liste mais réellement présentes (> 0) : on les ajoute pour
    // ne jamais perdre d'information sur un vin atypique
    const extra = this.constructor.AROMA_FAMILIES.filter(f => !base.includes(f) && (profile[f] || 0) > 0);
    return base.concat(extra);
  }

  _parseAromaProfile(str_) {
    if (!str_ || typeof str_ !== "string") return null;
    const norm = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const fams = this.constructor.AROMA_FAMILIES;
    const byNorm = Object.fromEntries(fams.map(f => [norm(f), f]));
    // v7.1.0 : les anciens noms (Grillé, Lacté, Terreux, Tertiaire) sont mappés
    // vers la nomenclature experte — les profils existants restent lisibles
    Object.assign(byNorm, this.constructor.AROMA_LEGACY);
    const out = {};
    for (const part of str_.split(/[|,;]/)) {
      const m = part.match(/^\s*([^:%]+?)\s*[:\s]\s*(\d{1,3})\s*%?\s*$/);
      if (!m) continue;
      const fam = byNorm[norm(m[1])];
      if (fam) out[fam] = Math.max(0, Math.min(100, parseInt(m[2])));
    }
    return Object.keys(out).length >= 2 ? out : null;   // au moins 2 familles = exploitable
  }

  _aromaRadarSVG(profile, type = "red") {
    const t = WINE_TYPES[type] || WINE_TYPES.red;
    const fams = this._aromaAxesFor(profile, type);
    const C = 50, R = 32, LR = 42;                       // centre, rayon, rayon libellés
    const pt = (i, r) => {
      const a = (Math.PI * 2 * i) / fams.length - Math.PI / 2;
      return [C + r * Math.cos(a), C + r * Math.sin(a)];
    };
    // Toiles de fond (25/50/75/100 %) + rayons — grille plus discrète (v7.0.1)
    let web = "";
    for (const f of [0.25, 0.5, 0.75, 1]) {
      const pts = fams.map((_, i) => pt(i, R * f).map(v => v.toFixed(1)).join(",")).join(" ");
      web += `<polygon points="${pts}" fill="none" stroke="var(--mm-border)" stroke-width="${f === 1 ? 0.45 : 0.2}" opacity="${f === 1 ? 0.9 : 0.5}"/>`;
    }
    web += fams.map((_, i) => {
      const [x, y] = pt(i, R);
      return `<line x1="${C}" y1="${C}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="var(--mm-border)" stroke-width="0.18" opacity="0.6"/>`;
    }).join("");
    // Polygone des valeurs (max de référence = plus grande famille, min 40 pour la lisibilité)
    const maxV = Math.max(40, ...Object.values(profile));
    const vpts = fams.map((f, i) => pt(i, R * ((profile[f] || 0) / maxV)));
    const poly = vpts.map(p => p.map(v => v.toFixed(1)).join(",")).join(" ");
    // Points aux sommets renseignés (v7.0.1 : lecture immédiate des pics)
    const dots = fams.map((f, i) => (profile[f] || 0) > 0
      ? `<circle cx="${vpts[i][0].toFixed(1)}" cy="${vpts[i][1].toFixed(1)}" r="1.1" fill="${t.color}" stroke="#fff" stroke-width="0.3"/>`
      : "").join("");
    // Libellés (famille + %) : plus gros, valeur en gras dans la couleur du vin
    const labels = fams.map((f, i) => {
      const v = profile[f] || 0;
      const [x, y] = pt(i, LR);
      const anchor = Math.abs(x - C) < 4 ? "middle" : (x > C ? "start" : "end");
      return `<text x="${x.toFixed(1)}" y="${(y + 1.3).toFixed(1)}" font-size="3.8" text-anchor="${anchor}"
                fill="${v ? "var(--mm-text)" : "var(--mm-muted)"}" opacity="${v ? 0.95 : 0.4}">${f}${v ? ` <tspan font-weight="bold" fill="${inkOf(t)}">${v}</tspan>` : ""}</text>`;
    }).join("");
    return `
      <svg class="aroma-svg" viewBox="-10 -5 120 110" role="img" aria-label="Profil aromatique (radar)">
        ${web}
        <polygon points="${poly}" fill="${t.glow}" stroke="${t.color}" stroke-width="1" stroke-linejoin="round"/>
        ${dots}
        ${labels}
      </svg>`;
  }

  _aromaBarsSVG(profile, type = "red") {
    const t = WINE_TYPES[type] || WINE_TYPES.red;
    const fams = this.constructor.AROMA_FAMILIES.filter(f => (profile[f] || 0) > 0)
      .sort((a, b) => (profile[b] || 0) - (profile[a] || 0));
    const ROW = 9, W = 100, LBL = 26, H = fams.length * ROW + 4;
    const maxV = Math.max(1, ...fams.map(f => profile[f]));
    const rows = fams.map((f, i) => {
      const y = 3 + i * ROW;
      const w = ((profile[f] / maxV) * (W - LBL - 12));
      return `
        <text x="${LBL - 1.5}" y="${y + 4.6}" font-size="3.5" fill="var(--mm-text)" text-anchor="end">${f}</text>
        <rect x="${LBL}" y="${y}" width="${W - LBL - 12}" height="6" rx="2" fill="var(--mm-border)" opacity="0.35"/>
        <rect x="${LBL}" y="${y}" width="${w.toFixed(1)}" height="6" rx="2" fill="${t.color}"/>
        <text x="${LBL + w + 1.5}" y="${y + 4.6}" font-size="3.4" fill="var(--mm-muted)">${profile[f]}%</text>`;
    }).join("");
    return `
      <svg class="aroma-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Profil aromatique (barres)"
           style="max-height:${fams.length * 26 + 12}px">${rows}</svg>`;
  }

  _aromaSectionHTML(w) {
    const profile = this._parseAromaProfile(w.aroma_profile);
    if (!profile) return "";
    // v7.0.1 : toujours visible sur la fiche — v7.1.0 : glossaire ℹ️ intégré
    const g = this._glossHTML("aroma", "fiche-a");
    return `
      <div class="aroma-box">
        <div class="aroma-summary aroma-summary--static">🌸 Profil aromatique ${g.btn}</div>
        <div class="aroma-body">
          ${g.panel}
          ${this._aromaMode === "bars" ? this._aromaBarsSVG(profile, w.type) : this._aromaRadarSVG(profile, w.type)}
          <div class="aroma-legend">Estimation IA du profil au stade actuel du vin — indicatif, à affiner à la dégustation.</div>
        </div>
      </div>`;
  }

  // ── Structure en bouche (v7.1.0) — barres 6 axes, toujours visible ─────────
  _structureSectionHTML(w) {
    const sp = this._parseStructureProfile(w.structure_profile);
    if (!sp) return "";
    const t = WINE_TYPES[w.type] || WINE_TYPES.red;
    const g = this._glossHTML("structure", "fiche-s");
    const rows = this.constructor.STRUCTURE_AXES
      .filter(a => sp[a] != null)
      .map(a => `
        <div class="st-row">
          <span class="st-lbl">${a}</span>
          <div class="st-trk"><div class="st-fil" style="width:${sp[a]}%;background:${t.color}"></div></div>
          <span class="st-val">${sp[a]}</span>
        </div>`).join("");
    return `
      <div class="aroma-box">
        <div class="aroma-summary aroma-summary--static">🍷 Structure ${g.btn}</div>
        <div class="aroma-body">
          ${g.panel}
          ${rows}
          <div class="aroma-legend">Profil de dégustation estimé par l'IA (0–100 par axe) — lancez « Compléter les fiches » pour l'obtenir sur les vins qui ne l'ont pas encore.</div>
        </div>
      </div>`;
  }

  _detailHTML(wine) {
    const b  = wine;
    const t  = WINE_TYPES[b.type] || WINE_TYPES.red;
    const vr = parseFloat(b.vivino_rating) || 0;
    const stars = vr > 0
      ? "★".repeat(Math.round(vr)) + "☆".repeat(5 - Math.round(vr)) : "";
    return `
      <div class="mm-header" style="background:linear-gradient(135deg,${t.color}18,transparent)">
        <button class="mm-close" data-close style="order:-1;font-size:1.54em">←</button>
        <span class="mm-title">${esc(b.name)}</span>
        <span style="color:${inkOf(t)};font-size:0.77em;font-weight:700;text-transform:uppercase;letter-spacing:1.5px">${t.label}</span>
      </div>
      <div class="mm-body">
        ${b.image_url
          ? `<div class="mm-detail-photo"><img src="${esc(b.image_url)}" alt="Photo de ${esc(b.name || "la bouteille")}"></div>`
          : `<div class="mm-detail-label">${this._wineLabelHTML(b)}</div>`}
        <div class="mm-detail-hero">
          <div class="mm-detail-name">${b.favorite ? "⭐ " : ""}${esc(b.name)}</div>
          <div class="mm-detail-sub">${[b.producer, b.appellation].filter(Boolean).map(esc).join(" · ")}</div>
          ${vr > 0 ? `
            <div style="color:${inkOf(t)};font-size:1.54em;margin-top:10px;letter-spacing:2px">${stars}</div>
            <div style="color:var(--mm-muted,#555);font-size:0.85em;margin-top:2px">${vr.toFixed(1)} / 5</div>` : ""}
          ${b.vivino_url ? `<a href="${safeUrl(b.vivino_url)}" target="_blank" class="mm-vivino-link">Voir sur Vivino →</a>` : ""}
        </div>
        ${this._serveHTML(b)}
        ${(() => { const q = this._rebuyOf(b); return `<button class="rb-in" id="det-rebuy">🛒 ${q ? "Sur votre liste « À racheter »" : "Ajouter à « À racheter »"}${q ? `<b>${q.qty} ×</b>` : ""}</button>`; })()}
        <div class="mm-detail-grid">
          ${_drow("Millésime",  b.vintage)}
          ${_drow("Format",     b.size || "75cl")}
          ${b.alcohol > 0 ? _drow("Degré", String(b.alcohol).replace(".", ",") + " % vol") : ""}
          ${_drow("Région",     [b.region, b.country].filter(Boolean).join(", "))}
          ${(() => { const p = parseFloat(b.price) || 0, q = parseFloat(b.price_paid) || 0, d = p - q, eur = (v) => this._eur(v); return `
          <div class="mm-drow"><span class="mm-drow-label">Prix d'achat</span><span class="mm-drow-value">${q ? eur(q) : "Non renseigné"}</span></div>
          <div class="mm-drow"><span class="mm-drow-label">Valeur actuelle</span><span class="mm-drow-value det-price-display">${p ? eur(p) : ""}${p && q && Math.abs(d) >= 0.5 ? ` <em class="pv pv--${d > 0 ? "up" : "down"}">${d > 0 ? "+" : "−"}${Math.round(Math.abs(d) / q * 100)} %</em>` : ""}</span></div>`; })()}
          ${(b.slots?.length > 0) ? `<div class="mm-drow" style="grid-column:1/-1">
            <span class="mm-drow-label">Emplacements</span>
            <span class="mm-drow-value mm-slot-badges" style="margin-top:2px">${this._slotBadges(b.slots, b, true)}</span>
          </div>` : ""}
          ${_drow("À boire",    (b.drink_from || b.drink_until)
                                ? (b.drink_from || "?") + " — " + (b.drink_until || "?") : "")}
          ${_drow("Ajouté le",  b.added_date || "")}
          ${b.event && EVENT_LABEL[b.event]?.l ? _drow("Événement", EVENT_LABEL[b.event].emoji + " " + EVENT_LABEL[b.event].l) : ""}
          ${(() => {
            // 7.5.0 : une seule ligne. Avant, la ligne « De la part de » était
            // affichée DEUX fois quand l'événement valait Cadeau, et la seconde
            // ré-échappait une valeur que _drow échappe déjà (Jean d'Arc → d&#39;Arc).
            const p = this._provenanceOf(b);
            return p.type
              ? _drow("Provenance", (p.emoji ? p.emoji + " " : "") + p.label + (p.detail ? " — " + p.detail : ""))
              : "";
          })()}
        </div>
        ${b.tasting_notes ? `<div class="mm-notes mm-tasting">🍷 ${esc(b.tasting_notes)}</div>` : ""}
        ${this._aromaSectionHTML(b)}
        ${this._structureSectionHTML(b)}
        ${b.food_pairing  ? `<div class="mm-notes mm-pairing">🍽️ ${esc(b.food_pairing)}</div>`  : ""}
        ${b.notes
          ? `<div class="mm-notes">"${esc(b.notes)}"</div>`
          : `<div class="mm-notes mm-notes--empty">Aucun commentaire — ✎ Modifier pour en ajouter</div>`}
      </div>
      <div class="mm-footer mm-footer-wrap">
        <div class="mm-footer-primary">
          <button class="mm-btn mm-btn-drink" id="det-drink">🍷 Boire</button>
          <button class="mm-btn mm-btn-release" id="det-release">🤝 Vendre / Offrir</button>
        </div>
        <div class="mm-footer-row">
          <button class="mm-btn mm-btn-danger" id="det-remove">🗑</button>
          <button class="mm-btn mm-btn-ghost"  id="det-price">💰 Valeur</button>
          <button class="mm-btn mm-btn-ghost"  id="det-dup">+ Emplacement</button>
          <button class="mm-btn mm-btn-ghost"  id="det-edit">✏️ Modifier</button>
        </div>
      </div>`;
  }

  // ── Formulaire ajout d'emplacement ──────────────────────────────────────────

  _addSlotFormHTML(wine) {
    const racks = this._data?.cellar?.racks || [];
    return `
      <div class="mm-header">
        <span class="mm-title">+ Ajouter un emplacement</span>
        <button class="mm-close" data-close>✕</button>
      </div>
      <div class="mm-body">
        <div class="mm-notes mm-tasting" style="margin-bottom:14px">
          Ajouter un emplacement pour <strong>${esc(wine.name)}${wine.vintage ? " " + esc(wine.vintage) : ""}</strong>
        </div>
        <div class="mm-row">
          <div class="mm-field">
            <label class="mm-label">Casier *</label>
            <select class="mm-input" id="dup-rack">
              ${racks.map(f => `<option value="${esc(f.id)}">${esc(f.name)}</option>`).join("")}
            </select>
          </div>
          <div class="mm-field" style="grid-column:1/-1">
            <label class="mm-label">Emplacement</label>
            <input type="hidden" id="dup-slot" value="">
            <div id="dup-slot-picker" class="sp-picker"></div>
          </div>
        </div>
      </div>
      <div class="mm-footer">
        <button class="mm-btn mm-btn-ghost" data-close>Annuler</button>
        <button class="mm-btn mm-btn-primary" id="dup-submit">Ajouter</button>
      </div>`;
  }

  _bindAddSlotForm(box, wine) {
    box.querySelector("#dup-submit")?.addEventListener("click", async () => {
      const btn     = box.querySelector("#dup-submit");
      const rackId = box.querySelector("#dup-rack")?.value;
      const slotRaw = box.querySelector("#dup-slot")?.value || "";
      const slots   = slotRaw.split(",").map(s => parseInt(s.trim())).filter(n => !isNaN(n));
      if (!rackId) { this._showToast("warning", "Sélectionnez un casier."); return; }
      if (slots.length === 0) { this._showToast("warning", "Sélectionnez au moins un emplacement."); return; }
      btn.textContent = "⏳ Ajout en cours...";
      btn.disabled = true;
      const failed = [];
      for (const slot of slots) {
        try {
          await this._hass.callService(DOMAIN, "add_slot", { wine_id: wine.id, rack_id: rackId, slot });
        } catch(e) {
          failed.push(slot);
        }
      }
      const added = slots.length - failed.length;
      this._closeModal();
      await this._refreshAfterWrite();
      if (failed.length) {
        this._showToast("warning", `${added} emplacement(s) ajouté(s), ${failed.length} en échec (n° ${failed.map(n => n + 1).join(", ")}).`);
      } else {
        this._showToast("success", `${slots.length} emplacement${slots.length > 1 ? "s" : ""} ajouté${slots.length > 1 ? "s" : ""} ✓`);
      }
    });

    const renderDupPicker = () => this._renderSlotPicker(box, "dup-rack", "dup-slot-picker", "dup-slot", null, true);
    box.querySelector("#dup-rack")?.addEventListener("change", renderDupPicker);
    renderDupPicker();
  }

  // ── Retrait ciblé / groupé ─────────────────────────────────
  // Permet de cocher plusieurs bouteilles d'un même vin pour les retirer en une
  // fois (sans quitter la liste si d'autres exemplaires restent) ou de les
  // basculer vers « Vendre / Offrir ».
  _removePickHTML(wine) {
    const slots = wine.slots || [];
    return `
      <div class="mm-header">
        <span class="mm-title">🗑️ Retirer des bouteilles</span>
        <button class="mm-close" data-close>✕</button>
      </div>
      <div class="mm-body">
        <div class="mm-notes mm-tasting" style="margin-bottom:12px">
          <strong>${esc(wine.name)}${wine.vintage ? " " + esc(wine.vintage) : ""}</strong><br>
          ${slots.length} bouteille${slots.length > 1 ? "s" : ""} en cave. Cochez celles à retirer — vous restez sur cet écran tant qu'il en reste.
          <br><small>Pour la garder au journal de dégustation, utilisez plutôt « Boire ».</small>
        </div>
        <div class="rp-toolbar">
          <button type="button" class="rp-toggle-btn" id="rp-toggle-all">Tout sélectionner</button>
          <span class="rp-count" id="rp-count">0 / ${slots.length} sélectionnée(s)</span>
        </div>
        <div class="rp-list">
          ${slots.map((s, i) => `
            <label class="rp-item rp-check-item">
              <input type="checkbox" class="rp-cb" data-idx="${i}" data-rack-id="${esc(s.rack_id)}" data-slot="${s.slot}">
              <span class="rp-loc">${esc(this._slotLabel(s))}</span>
              ${s.size || s.comment ? `<span class="rp-meta">${esc([s.size, s.comment].filter(Boolean).join(" · "))}</span>` : ""}
            </label>`).join("")}
        </div>
      </div>
      <div class="mm-footer mm-footer-wrap">
        <div class="mm-footer-row">
          <button class="mm-btn mm-btn-release" id="rp-release" disabled>🤝 Vendre / Offrir (0)</button>
          <button class="mm-btn mm-btn-danger" id="rp-remove-sel" disabled>🗑️ Retirer (0)</button>
        </div>
        <div class="mm-footer-row">
          <button class="mm-btn mm-btn-ghost" data-close>Fermer</button>
          <button class="mm-btn mm-btn-ghost" id="rp-all" style="color:#ff8080">🗑️ Tout retirer (${slots.length})</button>
        </div>
      </div>`;
  }

  _bindRemovePick(box, wine) {
    const cbs = [...box.querySelectorAll(".rp-cb")];
    const toggleBtn = box.querySelector("#rp-toggle-all");
    const countEl = box.querySelector("#rp-count");
    const btnRelease = box.querySelector("#rp-release");
    const btnRemove = box.querySelector("#rp-remove-sel");
    const btnAll = box.querySelector("#rp-all");

    const syncState = () => {
      cbs.forEach((cb) => cb.closest(".rp-check-item")?.classList.toggle("checked", cb.checked));
      const n = cbs.filter((cb) => cb.checked).length;
      if (countEl) countEl.textContent = `${n} / ${cbs.length} sélectionnée${n > 1 ? "s" : ""}`;
      if (toggleBtn) toggleBtn.textContent = n === cbs.length && cbs.length > 0 ? "Tout désélectionner" : "Tout sélectionner";
      if (btnRelease) { btnRelease.disabled = n === 0; btnRelease.textContent = `🤝 Vendre / Offrir (${n})`; }
      if (btnRemove)  { btnRemove.disabled  = n === 0; btnRemove.textContent  = `🗑️ Retirer (${n})`; }
    };

    cbs.forEach((cb) => cb.addEventListener("change", syncState));
    toggleBtn?.addEventListener("click", () => {
      const want = cbs.some((cb) => !cb.checked);
      cbs.forEach((cb) => { cb.checked = want; });
      syncState();
    });

    btnRelease?.addEventListener("click", () => {
      const checked = cbs.filter((cb) => cb.checked);
      if (!checked.length) return;
      const preselectedKeys = new Set(checked.map((cb) => `${cb.dataset.rackId}:${cb.dataset.slot}`));
      this._closeModal();
      this._openModal("release", { wine, preselectedKeys });
    });

    btnRemove?.addEventListener("click", async () => {
      const checked = cbs.filter((cb) => cb.checked);
      if (!checked.length) return;
      const items = checked.map((cb) => ({
        wine_id: wine.id,
        rack_id: cb.dataset.rackId,
        slot: parseInt(cb.dataset.slot),
      }));
      const rem = (wine.slots?.length || 0) - items.length;
      const msg = rem <= 0
        ? `Retirer les ${items.length} bouteilles de "${wine.name}" de la cave ?`
        : `Retirer ${items.length} bouteille${items.length > 1 ? "s" : ""} de la cave ?\n\n` +
          `Les ${rem} autre${rem > 1 ? "s" : ""} exemplaire${rem > 1 ? "s" : ""} restent en place.`;
      if (!(await this._confirm(msg))) return;

      btnRemove.disabled = true;
      btnRelease && (btnRelease.disabled = true);
      btnAll && (btnAll.disabled = true);
      btnRemove.textContent = "⏳ Retrait...";
      try {
        await this._hass.callService(DOMAIN, "release_bottles", { items, reason: "remove" });
        await this._refreshAfterWrite();
        const updatedWine = (this._data?.wines || []).find((w) => w.id === wine.id);
        this._showToast("success", `${items.length} bouteille${items.length > 1 ? "s" : ""} retirée${items.length > 1 ? "s" : ""} ✓`);
        if (updatedWine && (updatedWine.slots?.length || 0) > 0) {
          box.innerHTML = this._removePickHTML(updatedWine);
          this._bindRemovePick(box, updatedWine);
          box.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => this._closeModal()));
        } else {
          this._selected = null;
          this._closeModal();
        }
      } catch (err) {
        this._showToast("error", "Erreur : " + (err.message || err));
        syncState();
        btnAll && (btnAll.disabled = false);
      }
    });

    btnAll?.addEventListener("click", async () => {
      const n = wine.slots?.length || 0;
      if (await this._confirm(`Retirer "${wine.name}" et ses ${n} bouteilles de la cave ?`)) {
        this._selected = null;
        this._closeModal();
        await this._callService("remove_wine", { wine_id: wine.id });
      }
    });
    syncState();
  }

  _slotEditHTML(wine, slotIdx) {
    const s = wine.slots?.[slotIdx] || {};
    // v7.1.8 : casiers de TOUTES les caves, groupés par cave → transfert possible
    const racks = this._allRacks();
    const byCellar = {};
    for (const r of racks) (byCellar[r._cellarName || ""] ??= []).push(r);
    const multiCave = Object.keys(byCellar).length > 1;
    const rackOptions = multiCave
      ? Object.entries(byCellar).map(([cave, rs]) => `
          <optgroup label="${esc(cave)}">
            ${rs.map(f => `<option value="${esc(f.id)}" ${f.id === s.rack_id ? "selected" : ""}>${esc(f.name)}</option>`).join("")}
          </optgroup>`).join("")
      : racks.map(f => `<option value="${esc(f.id)}" ${f.id === s.rack_id ? "selected" : ""}>${esc(f.name)}</option>`).join("");
    return `
      <div class="mm-header">
        <span class="mm-title">🍾 Modifier la bouteille</span>
        <button class="mm-close" data-close>✕</button>
      </div>
      <div class="mm-body">
        <div class="mm-notes mm-tasting" style="margin-bottom:14px">
          <strong>${esc(wine.name)}${wine.vintage ? " " + esc(wine.vintage) : ""}</strong><br>
          ${esc(this._slotLabel(s))} — ces réglages ne concernent que cette bouteille,
          pas les autres exemplaires du vin.
        </div>
        <div class="mm-row">
          <div class="mm-field">
            <label class="mm-label">Format</label>
            <input class="mm-input" id="se-size" value="${esc(s.size || "")}"
              placeholder="${esc(wine.size || "75cl")} (vide = format du vin)">
          </div>
          <div class="mm-field" style="grid-column:1/-1">
            <label class="mm-label">Commentaire de cette bouteille</label>
            <input class="mm-input" id="se-comment" value="${esc(s.comment || "")}" placeholder="ex. : cadeau, étiquette abîmée…">
          </div>
        </div>
        <!-- Déplacement tactile : alternative au glisser-déposer (inopérant au doigt en 2D) -->
        <div class="mm-field" style="margin-top:6px">
          <label class="mm-label">📍 Déplacer cette bouteille${multiCave ? " (toutes caves)" : ""}</label>
          <select class="mm-input" id="se-rack">
            ${rackOptions}
          </select>
          <input type="hidden" id="se-slot" value="${Number.isInteger(s.slot) ? s.slot : 0}">
          <div id="se-slot-picker" class="sp-picker"></div>
        </div>
      </div>
      <div class="mm-footer">
        <button class="mm-btn mm-btn-danger" id="se-remove" title="Retirer uniquement cette bouteille de la cave">🗑️ Retirer</button>
        <button class="mm-btn mm-btn-ghost" data-close>Annuler</button>
        <button class="mm-btn mm-btn-primary" id="se-submit">Enregistrer</button>
      </div>`;
  }

  _bindSlotEdit(box, wine, slotIdx) {
    const cur = wine.slots?.[slotIdx] || {};
    // v7.1.7 : retrait UNITAIRE — retire ce seul emplacement sans passer par
    // « bue » (donc sans entrée au journal de dégustation). Le backend supprime
    // le vin automatiquement si c'était sa dernière bouteille.
    box.querySelector("#se-remove")?.addEventListener("click", async () => {
      const n = wine.slots?.length || 1;
      const msg = n > 1
        ? `Retirer cette bouteille de "${wine.name}" ?\n\nLes ${n - 1} autre(s) exemplaire(s) restent dans la cave.`
        : `Retirer "${wine.name}" de la cave ?\n\nC'est sa dernière bouteille.`;
      if (await this._confirm(msg)) {
        this._closeModal();
        await this._callService("remove_slot", { wine_id: wine.id, slot_idx: this._realSlotIdx(wine.id, slotIdx) });
      }
    });
    // Picker mono-sélection : le slot actuel de CETTE bouteille est exclu des
    // occupés (donc déplaçable sur lui-même = aucun déplacement) ; les slots des
    // autres bouteilles restent « pris » et non cliquables.
    const renderPicker = () => this._renderSlotPicker(box, "se-rack", "se-slot-picker", "se-slot", wine.id, false);
    box.querySelector("#se-rack")?.addEventListener("change", () => {
      // Casier changé : présélectionne le 1er emplacement libre du nouveau casier
      const rackId = box.querySelector("#se-rack").value;
      if (rackId !== cur.rack_id) {
        const rack = this._findRack(rackId);   // v7.1.8 : toutes caves
        const total = rack ? this._rackGeom(rack).total : 0;
        const taken = new Set();
        this._allWines().forEach(w => w.slots?.forEach(sl => {
          if (sl.rack_id === rackId && !(w.id === wine.id)) taken.add(sl.slot);
        }));
        let free = 0; while (free < total && taken.has(free)) free++;
        box.querySelector("#se-slot").value = free < total ? free : 0;
      }
      renderPicker();
    });
    renderPicker();

    box.querySelector("#se-submit")?.addEventListener("click", async () => {
      const tgtRack = box.querySelector("#se-rack")?.value || cur.rack_id;
      const tgtSlot = parseInt(box.querySelector("#se-slot")?.value);
      const moved = !isNaN(tgtSlot) && (tgtRack !== cur.rack_id || tgtSlot !== cur.slot);
      try {
        if (moved) {
          await this._hass.callService(DOMAIN, "move_slot", {
            wine_id: wine.id, slot_idx: this._realSlotIdx(wine.id, slotIdx), rack_id: tgtRack, slot: tgtSlot,
          });
        }
        await this._hass.callService(DOMAIN, "update_slot", {
          wine_id:  wine.id,
          slot_idx: this._realSlotIdx(wine.id, slotIdx),
          size:     box.querySelector("#se-size")?.value?.trim() || "",
          comment:  box.querySelector("#se-comment")?.value?.trim() || "",
        });
        this._closeModal();
        await this._refreshAfterWrite();
        if (moved) this._showToast("success", "Bouteille déplacée ✓");
      } catch (err) {
        this._showToast("error", `Erreur : ${err.message || JSON.stringify(err)}`);
      }
    });
  }

  // ── Formulaire « J'ai bu cette bouteille » ──────────────────────────────────

  _drinkFormHTML(wine) {
    const t = WINE_TYPES[wine.type] || WINE_TYPES.red;
    const today = new Date().toISOString().slice(0, 10);
    const multiSlot = (wine.slots?.length || 0) > 1;
    return `
      <div class="mm-header" style="background:linear-gradient(135deg,${t.color}18,transparent)">
        <span class="mm-title">🍷 Dégustation</span>
        <button class="mm-close" data-close>✕</button>
      </div>
      <div class="mm-body">
        <div class="mm-detail-hero" style="margin-bottom:14px">
          <div class="mm-detail-name">${esc(wine.name)}${wine.vintage ? " " + esc(wine.vintage) : ""}</div>
          <div class="mm-detail-sub">${[wine.producer, wine.appellation].filter(Boolean).map(esc).join(" · ")}</div>
        </div>

        ${this._serveHTML(wine)}
        ${multiSlot ? `
        <div class="mm-field">
          <label class="mm-label">Quelle bouteille ?</label>
          <select class="mm-input" id="drink-slot">
            ${wine.slots.map((s, i) => {
              const szt = this._slotSizeTxt(s, wine);
              return `<option value="${i}" data-rack-id="${esc(s.rack_id)}" data-slot="${s.slot}">${esc(this._slotLabel(s))}${szt ? ` · ${esc(szt)}` : ""}</option>`;
            }).join("")}
          </select>
        </div>` : `<input type="hidden" id="drink-slot" value="0">`}

        <div class="mm-field">
          <label class="mm-label">Ma note</label>
          <div class="mm-stars" id="drink-stars">
            ${[1,2,3,4,5].map(n => `<span class="mm-star" data-star="${n}">☆</span>`).join("")}
          </div>
          <input type="hidden" id="drink-rating" value="0">
        </div>

        <div class="mm-field">
          <label class="mm-label">Date de dégustation</label>
          <input class="mm-input" id="drink-date" type="date" value="${today}">
        </div>

        <div class="mm-field">
          <label class="mm-label">Commentaire de dégustation</label>
          <textarea class="mm-input mm-textarea" id="drink-comment"
            placeholder="Vos impressions : arômes, accord, contexte..."></textarea>
        </div>

        <div class="mm-notes" style="border-left-color:${t.color}">
          La bouteille est retirée de la cave et ajoutée à votre journal. Pas encore goûtée ? Cliquez <strong>⏳ Noter plus tard</strong> pour ajouter note et commentaire après coup.
        </div>
      </div>
      <div class="mm-footer mm-footer-wrap">
        <div class="mm-footer-primary">
          <button class="mm-btn mm-btn-later" id="drink-later">⏳ Noter plus tard</button>
          <button class="mm-btn mm-btn-drink" id="drink-submit">🍷 Valider</button>
        </div>
        <div class="mm-footer-row">
          <button class="mm-btn mm-btn-ghost" data-close>Annuler</button>
        </div>
      </div>`;
  }

  _bindStarPicker(box, starsId, hiddenId, initialVal = 0) {
    const stars  = [...box.querySelectorAll(`#${starsId} .mm-star`)];
    const hidden = box.querySelector(`#${hiddenId}`);
    const paint = (val) => {
      if (hidden) hidden.value = String(val);
      stars.forEach((s) => {
        const n = parseInt(s.dataset.star);
        s.textContent = n <= val ? "★" : "☆";
        s.classList.toggle("mm-star--on", n <= val);
      });
    };
    stars.forEach((s) => {
      s.addEventListener("click", () => {
        const v = parseInt(s.dataset.star);
        const cur = parseInt(hidden?.value || "0");
        paint(v === cur ? 0 : v);
      });
    });
    paint(initialVal);
    return hidden;
  }

  _bindDrinkForm(box, wine) {
    const hidden    = this._bindStarPicker(box, "drink-stars", "drink-rating", 0);
    const btnLater  = box.querySelector("#drink-later");
    const btnSubmit = box.querySelector("#drink-submit");

    const submitDrink = async (pending) => {
      const slotIdx    = parseInt(box.querySelector("#drink-slot")?.value) || 0;
      const pickedSlot = wine.slots?.[slotIdx] || null;
      const rating     = parseFloat(hidden?.value) || 0;
      const comment    = box.querySelector("#drink-comment")?.value?.trim() || "";
      const drunk      = box.querySelector("#drink-date")?.value || "";
      const payload    = {
        wine_id:        wine.id,
        slot_idx:       this._realSlotIdx(wine.id, slotIdx),
        rating,
        comment,
        drunk_date:     drunk,
        pending_review: pending,
      };
      if (pickedSlot) {
        payload.rack_id = pickedSlot.rack_id;
        payload.slot = pickedSlot.slot;
      }

      if (btnLater)  btnLater.disabled  = true;
      if (btnSubmit) btnSubmit.disabled = true;
      const activeBtn = pending ? btnLater : btnSubmit;
      if (activeBtn) activeBtn.textContent = "⏳ Enregistrement...";
      try {
        await this._hass.callService(DOMAIN, "drink_bottle", payload);
        this._closeModal();
        await this._refreshAfterWrite();
        this._showToast(
          "success",
          pending
            ? "Bouteille sortie — à noter plus tard dans le journal ⏳"
            : "Dégustation enregistrée 🍷"
        );
        this._askRebuy(wine);
      } catch (err) {
        if (btnLater)  { btnLater.disabled  = false; btnLater.textContent  = "⏳ Noter plus tard"; }
        if (btnSubmit) { btnSubmit.disabled = false; btnSubmit.textContent = "🍷 Valider"; }
        this._showToast("error", "Erreur : " + (err.message || err));
      }
    };

    btnLater?.addEventListener("click", () => submitDrink(true));
    btnSubmit?.addEventListener("click", () => submitDrink(false));
  }

  // ── Formulaire « 🤝 Vendre / Offrir » ──────────────────────────────────────

  _resolveReleaseEntries(opts = {}) {
    const wine = opts.wine || null;
    if (wine) {
      const pre = opts.preselectedKeys ? new Set(opts.preselectedKeys) : null;
      const slots = wine.slots || [];
      return slots.map((s, idx) => {
        const key = `${s.rack_id}:${s.slot}`;
        return {
          key,
          wine_id: wine.id,
          rack_id: s.rack_id,
          slot: s.slot,
          label: this._slotLabel(s),
          size: s.size || wine.size || "",
          comment: s.comment || "",
          price: parseFloat(wine.price) || 0,
          name: wine.name || "",
          vintage: wine.vintage || "",
          type: wine.type || "red",
          checked: pre ? pre.has(key) : (slots.length === 1 || idx === 0),
        };
      });
    }
    const winesAll = this._data?.wines || [];
    const out = [];
    for (const it of (opts.items || [])) {
      const w = winesAll.find((x) => x.id === it.wine_id);
      if (!w) continue;
      const sl = (w.slots || []).find((s) => s.rack_id === it.rack_id && s.slot === it.slot);
      if (!sl) continue;
      out.push({
        key: `${it.rack_id}:${it.slot}`,
        wine_id: w.id,
        rack_id: it.rack_id,
        slot: it.slot,
        label: this._slotLabel(sl),
        size: sl.size || w.size || "",
        comment: sl.comment || "",
        price: parseFloat(w.price) || 0,
        name: w.name || "",
        vintage: w.vintage || "",
        type: w.type || "red",
        checked: true,
      });
    }
    return out;
  }

  _releaseFormHTML(opts = {}) {
    const wine = opts.wine || null;
    const entries = this._resolveReleaseEntries(opts);
    const initSel = entries.filter((e) => e.checked);
    const initEst = initSel.reduce((s, e) => s + e.price, 0);
    const today = new Date().toISOString().slice(0, 10);
    const recipients = this._recipientSuggestions();
    const t = wine ? (WINE_TYPES[wine.type] || WINE_TYPES.red) : null;
    const hdrBg = t ? ` style="background:linear-gradient(135deg,${t.color}18,transparent)"` : "";
    const allChecked = entries.length > 0 && initSel.length === entries.length;

    let bottlesBlock = "";
    if (wine) {
      const hero = `
        <div class="mm-detail-hero" style="margin-bottom:${entries.length <= 1 ? "14" : "10"}px">
          <div class="mm-detail-name">${esc(wine.name)}${wine.vintage ? " " + esc(wine.vintage) : ""}</div>
          <div class="mm-detail-sub">${entries.length <= 1 && entries[0]
            ? [esc(entries[0].label), entries[0].size && entries[0].size !== "75cl" ? esc(entries[0].size) : "", entries[0].price > 0 ? `${Math.round(entries[0].price * 100) / 100} €` : ""].filter(Boolean).join(" · ")
            : [wine.producer, wine.appellation].filter(Boolean).map(esc).join(" · ")}</div>
        </div>`;
      if (entries.length <= 1) {
        bottlesBlock = hero;
      } else {
        bottlesBlock = hero + `
          <div class="mm-field">
            <div class="rp-toolbar">
              <label class="mm-label" style="margin:0">Bouteilles (<span id="rel-count">${initSel.length}</span> / ${entries.length})</label>
              <button type="button" class="rp-toggle-btn" id="rel-toggle-all">${allChecked ? "Tout décocher" : "Tout cocher"}</button>
            </div>
            <div class="rp-list rp-list--compact">
              ${entries.map((e, i) => `
                <label class="rp-item rp-check-item ${e.checked ? "checked" : ""}">
                  <input type="checkbox" class="rel-cb" data-i="${i}" ${e.checked ? "checked" : ""}>
                  <span class="rp-loc">${esc(e.label)}</span>
                  ${e.size || e.comment ? `<span class="rp-meta">${esc([e.size, e.comment].filter(Boolean).join(" · "))}</span>` : ""}
                </label>`).join("")}
            </div>
          </div>`;
      }
    } else {
      bottlesBlock = `
        <div class="mm-field">
          <div class="rp-toolbar">
            <label class="mm-label" style="margin:0">Lot sélectionné (<span id="rel-count">${entries.length}</span> bouteille${entries.length > 1 ? "s" : ""})</label>
          </div>
          <div class="rel-list">
            ${entries.map((e, i) => {
              const wt = WINE_TYPES[e.type] || WINE_TYPES.red;
              return `
                <div class="rel-item" data-rel-idx="${i}">
                  <span class="journal-dot" style="background:${wt.color};margin-top:0"></span>
                  <div class="rel-item-info">
                    <div class="rel-item-name">${esc(e.name)}${e.vintage ? " " + esc(e.vintage) : ""}</div>
                    <div class="rel-item-sub">${esc(e.label)}${e.size && e.size !== "75cl" ? " · " + esc(e.size) : ""}${e.price > 0 ? ` · ${Math.round(e.price * 100) / 100} €` : ""}</div>
                  </div>
                  <button type="button" class="rel-item-drop" data-rel-drop="${i}" title="Retirer du lot">✕</button>
                </div>`;
            }).join("")}
          </div>
        </div>`;
    }

    return `
      <div class="mm-header"${hdrBg}>
        <span class="mm-title">🤝 Vendre / Offrir</span>
        <button class="mm-close" data-close>✕</button>
      </div>
      <div class="mm-body">
        ${bottlesBlock}
        <div class="mm-field">
          <label class="mm-label">Type de sortie</label>
          <div class="sub-tabs" style="margin-bottom:0">
            <button type="button" class="sub-tab active" data-reason="sell">💰 Vente</button>
            <button type="button" class="sub-tab" data-reason="gift">🎁 Cadeau / Offert</button>
          </div>
        </div>

        <div class="mm-field">
          <label class="mm-label" id="rel-rec-lbl">Vendu à</label>
          <input class="mm-input" id="rel-recipient" list="rel-recipients" autocomplete="off"
            placeholder="Nom de l'acheteur / amie...">
          <datalist id="rel-recipients">
            ${recipients.map((n) => `<option value="${esc(n)}"></option>`).join("")}
          </datalist>
        </div>

        <div class="mm-field" id="rel-price-wrap">
          <label class="mm-label">Prix total de la vente (€)</label>
          <input class="mm-input" id="rel-price" type="number" step="0.01" min="0"
            value="${initEst > 0 ? Math.round(initEst * 100) / 100 : ""}" placeholder="0">
          <div class="rel-price-hint" id="rel-price-hint"></div>
        </div>

        <div class="mm-field">
          <label class="mm-label">Date</label>
          <input class="mm-input" id="rel-date" type="date" value="${today}">
        </div>

        <div class="mm-field">
          <label class="mm-label">Commentaire</label>
          <textarea class="mm-input mm-textarea" id="rel-comment"
            placeholder="Ex. Carton de 6, dîner, prix d'ami..."></textarea>
        </div>
      </div>
      <div class="mm-footer">
        <button class="mm-btn mm-btn-ghost" data-close>Annuler</button>
        <button class="mm-btn mm-btn-release" id="rel-submit" ${initSel.length === 0 ? "disabled" : ""}>
          💰 Enregistrer la vente (${initSel.length})
        </button>
      </div>`;
  }

  _bindReleaseForm(box, opts = {}) {
    const entries = this._resolveReleaseEntries(opts);
    const wine = opts.wine || null;
    const dropped = new Set();
    let reason = "sell";
    let priceTouched = false;

    const cbs = [...box.querySelectorAll(".rel-cb")];
    const countEl = box.querySelector("#rel-count");
    const toggleBtn = box.querySelector("#rel-toggle-all");
    const priceWrap = box.querySelector("#rel-price-wrap");
    const priceInput = box.querySelector("#rel-price");
    const priceHint = box.querySelector("#rel-price-hint");
    const recLbl = box.querySelector("#rel-rec-lbl");
    const recInput = box.querySelector("#rel-recipient");
    const submitBtn = box.querySelector("#rel-submit");

    const selectedEntries = () => {
      if (wine) {
        if (entries.length <= 1) return entries;
        return cbs.filter((cb) => cb.checked).map((cb) => entries[parseInt(cb.dataset.i)]).filter(Boolean);
      }
      return entries.filter((_, i) => !dropped.has(i));
    };

    const syncUI = (updatePrice = true) => {
      cbs.forEach((cb) => cb.closest(".rp-check-item")?.classList.toggle("checked", cb.checked));
      const sel = selectedEntries();
      const n = sel.length;
      const est = sel.reduce((s, e) => s + (e.price || 0), 0);
      if (countEl) countEl.textContent = String(n);
      if (toggleBtn) toggleBtn.textContent = n === cbs.length && cbs.length > 0 ? "Tout décocher" : "Tout cocher";
      if (updatePrice && !priceTouched && priceInput) {
        priceInput.value = est > 0 ? String(Math.round(est * 100) / 100) : "";
      }
      if (priceHint) {
        const entered = parseFloat(String(priceInput?.value || "").replace(",", "."));
        const parts = [];
        if (est > 0) parts.push(`Valeur fiches : ${Math.round(est * 100) / 100} €`);
        if (n > 1 && !isNaN(entered) && entered > 0) {
          parts.push(`soit ${(entered / n).toFixed(2).replace(".", ",")} € / bout.`);
        }
        priceHint.textContent = parts.join(" · ");
      }
      if (submitBtn) {
        submitBtn.disabled = n === 0;
        submitBtn.textContent = reason === "sell"
          ? `💰 Enregistrer la vente (${n})`
          : `🎁 Enregistrer le cadeau (${n})`;
      }
    };

    cbs.forEach((cb) => cb.addEventListener("change", () => syncUI(true)));
    toggleBtn?.addEventListener("click", () => {
      const want = cbs.some((cb) => !cb.checked);
      cbs.forEach((cb) => { cb.checked = want; });
      syncUI(true);
    });
    box.querySelectorAll("[data-rel-drop]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.dataset.relDrop);
        dropped.add(idx);
        btn.closest(".rel-item")?.remove();
        syncUI(true);
      })
    );

    box.querySelectorAll("[data-reason]").forEach((tab) =>
      tab.addEventListener("click", () => {
        reason = tab.dataset.reason || "sell";
        box.querySelectorAll("[data-reason]").forEach((b) => b.classList.toggle("active", b === tab));
        if (priceWrap) priceWrap.style.display = reason === "sell" ? "" : "none";
        if (recLbl) recLbl.textContent = reason === "sell" ? "Vendu à" : "Offert à";
        if (recInput) recInput.placeholder = reason === "sell" ? "Nom de l'acheteur / amie..." : "À qui offrez-vous cette bouteille ?";
        syncUI(false);
      })
    );

    priceInput?.addEventListener("input", () => {
      priceTouched = true;
      syncUI(false);
    });

    submitBtn?.addEventListener("click", async () => {
      const sel = selectedEntries();
      if (!sel.length) return;
      const items = sel.map((e) => ({ wine_id: e.wine_id, rack_id: e.rack_id, slot: e.slot }));
      const recipient = (recInput?.value || "").trim();
      const date = box.querySelector("#rel-date")?.value || "";
      const comment = (box.querySelector("#rel-comment")?.value || "").trim();
      const payload = { items, reason, recipient, date, comment };
      if (reason === "sell") {
        const rawP = String(priceInput?.value || "").trim().replace(",", ".");
        if (rawP !== "") {
          const parsed = parseFloat(rawP);
          if (isNaN(parsed) || parsed < 0) {
            this._showToast("warning", "Montant de vente invalide.");
            return;
          }
          payload.sale_price = parsed;
        }
      }

      submitBtn.textContent = "⏳ Enregistrement...";
      submitBtn.disabled = true;
      try {
        await this._hass.callService(DOMAIN, "release_bottles", payload);
        this._bulkMode = false;
        this._bulkSel?.clear();
        this._selected = null;
        this._closeModal();
        await this._refreshAfterWrite();
        this._showToast("success",
          reason === "sell"
            ? `Vente de ${items.length} bouteille${items.length > 1 ? "s" : ""} enregistrée 💰`
            : `${items.length} bouteille${items.length > 1 ? "s" : ""} enregistrée${items.length > 1 ? "s" : ""} en cadeau 🎁`
        );
        if (opts.wine) this._askRebuy(opts.wine);
      } catch (err) {
        this._showToast("error", "Erreur : " + (err.message || err));
        syncUI(false);
      }
    });

    syncUI(false);
  }

  // ── Journal (Dégustations + Ventes & Cadeaux) ───────────────────────────────

  _journalHTML() {
    const tab = this._journalTab === "exits" ? "exits" : "tasting";
    const tastings = (this._data?.tasting_log || []).slice().reverse();
    const exits = (this._data?.exit_log || []).slice().reverse()
      .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));

    const totalSpent = tastings.reduce((s, e) => s + (parseFloat(e.price) || 0), 0);
    const rated = tastings.filter((e) => (e.my_rating || 0) > 0);
    const avg = rated.length ? (rated.reduce((s, e) => s + e.my_rating, 0) / rated.length) : 0;
    const pendingList = tastings.filter((e) => e.pending_review === true);
    if (pendingList.length === 0) this._journalPendingOnly = false;
    const shownTastings = this._journalPendingOnly ? pendingList : tastings;

    const soldCount = exits.filter((e) => e.reason === "sell").reduce((s, e) => s + (Number(e.total_bottles) || 0), 0);
    const giftCount = exits.filter((e) => e.reason === "gift").reduce((s, e) => s + (Number(e.total_bottles) || 0), 0);
    const cashIn = exits.filter((e) => e.reason === "sell").reduce((s, e) => s + (parseFloat(e.sale_price) || 0), 0);
    const fmtEur = (v) => {
      const n = Math.round((parseFloat(v) || 0) * 100) / 100;
      return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(".", ",");
    };

    const tastingBody = tastings.length === 0 ? `
      <div style="text-align:center;padding:30px 0;color:var(--mm-muted,#555)">
        <div style="font-size:2.46em;margin-bottom:10px">🍷</div>
        <div>Aucune bouteille dégustée pour l'instant.</div>
        <div style="font-size:0.85em;margin-top:6px">Cliquez « Boire » sur une fiche.</div>
      </div>` : `
      <div class="hist-summary">
        <div class="hist-stat">
          <span class="hist-val">${tastings.length}</span>
          <span class="hist-lbl">Dégustées</span>
        </div>
        <div class="hist-stat">
          <span class="hist-val">${avg > 0 ? avg.toFixed(1) : "—"}</span>
          <span class="hist-lbl">Note moy.</span>
        </div>
        <div class="hist-stat">
          <span class="hist-val">${Math.round(totalSpent)}€</span>
          <span class="hist-lbl">Total</span>
        </div>
      </div>
      ${pendingList.length > 0 ? `
      <div class="journal-filter-bar">
        <button type="button" class="journal-filter-pill ${!this._journalPendingOnly ? "active" : ""}" data-jpending="0">Toutes (${tastings.length})</button>
        <button type="button" class="journal-filter-pill ${this._journalPendingOnly ? "active" : ""}" data-jpending="1">⏳ À noter (${pendingList.length})</button>
      </div>` : ""}
      <div class="journal-list">
        ${shownTastings.map((e) => {
          const t = WINE_TYPES[e.type] || WINE_TYPES.red;
          const r = parseFloat(e.my_rating) || 0;
          const stars = r > 0 ? "★".repeat(Math.round(r)) + "☆".repeat(5 - Math.round(r)) : "—";
          const isPending = e.pending_review === true;
          return `
          <div class="journal-row journal-row--editable ${isPending ? "journal-row--pending" : ""}" data-edit-tasting="${esc(e.id)}" title="Cliquer pour noter ou modifier">
            <div class="journal-main">
              <span class="journal-dot" style="background:${t.color}"></span>
              <div style="flex:1;min-width:0">
                <div class="journal-name">${esc(e.name)}${e.vintage ? " " + esc(e.vintage) : ""}</div>
                <div class="journal-sub">${[e.producer, e.appellation].filter(Boolean).map(esc).join(" · ")}</div>
                ${e.my_comment ? `<div class="journal-comment">« ${esc(e.my_comment)} »</div>` : ""}
              </div>
              <button type="button" class="journal-edit-btn ${isPending ? "journal-edit-btn--pending" : ""}" data-edit-tasting="${esc(e.id)}" title="${isPending ? "Noter cette dégustation" : "Modifier"}">${isPending ? "✏️ Noter" : "✏️"}</button>
              <button type="button" class="journal-del" data-del-tasting="${esc(e.id)}" title="Supprimer">✕</button>
            </div>
            <div class="journal-meta">
              ${isPending && r === 0
                ? `<span class="journal-badge journal-badge--pending">⏳ À noter</span>`
                : `<span class="journal-stars" style="color:${inkOf(t)}">${stars}</span>`}
              <span class="journal-date">📅 ${esc(e.drunk_date || "?")}</span>
              ${e.price ? `<span class="journal-price">${esc(String(e.price))}€</span>` : ""}
            </div>
          </div>`;
        }).join("")}
      </div>`;

    const exitsBody = exits.length === 0 ? `
      <div style="text-align:center;padding:30px 0;color:var(--mm-muted,#555)">
        <div style="font-size:2.46em;margin-bottom:10px">🤝</div>
        <div>Aucune vente ni bouteille offerte enregistrée.</div>
        <div style="font-size:0.85em;margin-top:6px">Utilisez « 🤝 Vendre / Offrir » sur une fiche ou « ☑️ Sélection » sur la cave.</div>
      </div>` : `
      <div class="hist-summary">
        <div class="hist-stat">
          <span class="hist-val">${soldCount}</span>
          <span class="hist-lbl">Vendues</span>
        </div>
        <div class="hist-stat">
          <span class="hist-val">${giftCount}</span>
          <span class="hist-lbl">Offertes</span>
        </div>
        <div class="hist-stat">
          <span class="hist-val">${fmtEur(cashIn)}€</span>
          <span class="hist-lbl">Encaissé</span>
        </div>
      </div>
      <div class="journal-list">
        ${exits.map((e) => {
          const isSell = e.reason === "sell";
          const nBot = Number(e.total_bottles) || (e.items || []).reduce((s, it) => s + (Number(it.quantity) || 1), 0);
          const badge = isSell
            ? `<span class="journal-badge journal-badge--sell">💰 Vente</span>`
            : `<span class="journal-badge journal-badge--gift">🎁 Cadeau</span>`;
          const priceHtml = isSell && e.sale_price != null
            ? `<span class="journal-price">💰 ${fmtEur(e.sale_price)}€${nBot > 1 && e.sale_price > 0 ? ` <small style="font-weight:400;color:var(--mm-muted)">(${(e.sale_price / nBot).toFixed(2).replace(".", ",")}€/u)</small>` : ""}</span>`
            : (e.estimated_value > 0
                ? `<span class="journal-price" style="color:var(--mm-muted);font-weight:500">est. ${fmtEur(e.estimated_value)}€</span>`
                : "");
          return `
          <div class="journal-row">
            <div class="journal-main">
              <div style="flex:1;min-width:0">
                <div class="journal-exit-head">
                  ${badge}
                  ${e.recipient ? `<span class="journal-rec">→ ${esc(e.recipient)}</span>` : ""}
                  <span class="journal-qty">${nBot} bout.</span>
                </div>
                <div class="journal-exit-items">
                  ${(e.items || []).map((it) => {
                    const wt = WINE_TYPES[it.type] || WINE_TYPES.red;
                    return `<div class="journal-exit-item">
                      <span class="journal-dot journal-dot--sm" style="background:${wt.color}"></span>
                      <span>${esc(it.name)}${it.vintage ? " " + esc(it.vintage) : ""}${it.size && it.size !== "75cl" ? ` <small>(${esc(it.size)})</small>` : ""}${it.quantity > 1 ? ` <b>×${it.quantity}</b>` : ""}</span>
                    </div>`;
                  }).join("")}
                </div>
                ${e.comment ? `<div class="journal-comment">« ${esc(e.comment)} »</div>` : ""}
              </div>
              <button class="journal-del" data-del-exit="${esc(e.id)}" title="Supprimer">✕</button>
            </div>
            <div class="journal-meta">
              <span class="journal-date">📅 ${esc(e.date || "?")}</span>
              ${priceHtml}
            </div>
          </div>`;
        }).join("")}
      </div>`;

    return `
      <div class="mm-header">
        <span class="mm-title">📓 Journal</span>
        <button class="mm-close" data-close>✕</button>
      </div>
      <div class="mm-body">
        <div class="sub-tabs" style="margin-bottom:12px">
          <button type="button" class="sub-tab ${tab === "tasting" ? "active" : ""}" data-jtab="tasting">🍷 Dégustations (${tastings.length})</button>
          <button type="button" class="sub-tab ${tab === "exits" ? "active" : ""}" data-jtab="exits">🤝 Ventes &amp; Cadeaux (${exits.length})</button>
        </div>
        ${tab === "exits" ? exitsBody : tastingBody}
      </div>
      <div class="mm-footer">
        <button class="mm-btn mm-btn-ghost" data-close>Fermer</button>
      </div>`;
  }

  _bindJournal(box) {
    const refreshJournal = () => {
      box.innerHTML = this._journalHTML();
      this._bindJournal(box);
      box.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => this._closeModal()));
    };
    box.querySelectorAll("[data-jtab]").forEach((btn) =>
      btn.addEventListener("click", () => {
        this._journalTab = btn.dataset.jtab === "exits" ? "exits" : "tasting";
        refreshJournal();
      })
    );
    box.querySelectorAll("[data-jpending]").forEach((btn) =>
      btn.addEventListener("click", () => {
        this._journalPendingOnly = btn.dataset.jpending === "1";
        refreshJournal();
      })
    );
    box.querySelectorAll("[data-edit-tasting]").forEach((el) =>
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (ev.target?.closest?.("[data-del-tasting]")) return;
        const entry = (this._data?.tasting_log || []).find((x) => x.id === el.dataset.editTasting);
        if (entry) this._openModal("tastingedit", { entry });
      })
    );
    box.querySelectorAll("[data-del-tasting]").forEach((btn) =>
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        if (!(await this._confirm("Supprimer cette dégustation du journal ?"))) return;
        try {
          await this._hass.callService(DOMAIN, "delete_tasting", { tasting_id: btn.dataset.delTasting });
          await this._refreshAfterWrite();
          refreshJournal();
        } catch (err) {
          this._showToast("error", "Erreur : " + (err.message || err));
        }
      })
    );
    box.querySelectorAll("[data-del-exit]").forEach((btn) =>
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        if (!(await this._confirm("Supprimer cette sortie du journal ?\n(Les bouteilles restent retirées de la cave.)"))) return;
        try {
          await this._hass.callService(DOMAIN, "delete_exit", { exit_id: btn.dataset.delExit });
          await this._refreshAfterWrite();
          refreshJournal();
        } catch (err) {
          this._showToast("error", "Erreur : " + (err.message || err));
        }
      })
    );
  }

  // ── Édition / finalisation d'une entrée du journal de dégustation ───────────

  _tastingEditHTML(entry, from) {
    if (!entry) return `<div class="mm-body"><p>Entrée introuvable.</p></div>`;
    const t = WINE_TYPES[entry.type] || WINE_TYPES.red;
    const today = new Date().toISOString().slice(0, 10);
    const meta = [entry.producer, entry.appellation, entry.size && entry.size !== "75cl" ? entry.size : "", entry.price ? `${entry.price} €` : ""].filter(Boolean);
    return `
      <div class="mm-header" style="background:linear-gradient(135deg,${t.color}18,transparent)">
        <span class="mm-title">${entry.pending_review === true ? "✏️ Noter la dégustation" : "✏️ Modifier la dégustation"}</span>
        <button class="mm-close" data-close>✕</button>
      </div>
      <div class="mm-body">
        <div class="mm-detail-hero" style="margin-bottom:14px">
          <div class="mm-detail-name">${esc(entry.name)}${entry.vintage ? " " + esc(entry.vintage) : ""}</div>
          <div class="mm-detail-sub">${meta.map((x) => esc(String(x))).join(" · ")}</div>
        </div>

        <div class="mm-field">
          <label class="mm-label">Ma note</label>
          <div class="mm-stars" id="tedit-stars">
            ${[1,2,3,4,5].map((n) => `<span class="mm-star" data-star="${n}">☆</span>`).join("")}
          </div>
          <input type="hidden" id="tedit-rating" value="${Math.round(parseFloat(entry.my_rating) || 0)}">
        </div>

        <div class="mm-field">
          <label class="mm-label">Date de dégustation</label>
          <input class="mm-input" id="tedit-date" type="date" value="${esc(entry.drunk_date || today)}">
        </div>

        <div class="mm-field">
          <label class="mm-label">Commentaire de dégustation</label>
          <textarea class="mm-input mm-textarea" id="tedit-comment"
            placeholder="Vos impressions : arômes, accord, contexte...">${esc(entry.my_comment || "")}</textarea>
        </div>
      </div>
      <div class="mm-footer">
        <button class="mm-btn mm-btn-ghost" id="tedit-back">${from === "map" ? "← Carte" : "← Journal"}</button>
        <button class="mm-btn mm-btn-drink" id="tedit-submit">💾 Enregistrer</button>
      </div>`;
  }

  _bindTastingEdit(box, entry, from) {
    if (!entry) return;
    // Ouverte depuis la carte (v7.6.3) : on y revient, pas dans le journal.
    const back = () => (from === "map" ? this._closeModal() : this._openModal("journal", { tab: "tasting" }));
    const initRating = Math.round(parseFloat(entry.my_rating) || 0);
    const hidden = this._bindStarPicker(box, "tedit-stars", "tedit-rating", initRating);

    box.querySelector("#tedit-back")?.addEventListener("click", back);

    box.querySelector("#tedit-submit")?.addEventListener("click", async () => {
      const btn = box.querySelector("#tedit-submit");
      const rating = parseFloat(hidden?.value) || 0;
      const comment = box.querySelector("#tedit-comment")?.value?.trim() || "";
      const drunkDate = box.querySelector("#tedit-date")?.value || "";
      btn.textContent = "⏳ Enregistrement...";
      btn.disabled = true;
      try {
        await this._hass.callService(DOMAIN, "update_tasting", {
          tasting_id: entry.id,
          rating,
          comment,
          drunk_date: drunkDate,
          pending_review: false,
        });
        await this._refreshAfterWrite();
        this._showToast("success", "Dégustation mise à jour ✓");
        back();
      } catch (err) {
        btn.textContent = "💾 Enregistrer";
        btn.disabled = false;
        this._showToast("error", "Erreur : " + (err.message || err));
      }
    });
  }

  // ── Recherche par nom dans toute la cave ─────────────────────────────────────

  _searchModalHTML() {
    return `
      <div class="mm-header">
        <span class="mm-title">Rechercher dans la cave</span>
        <button class="mm-close" data-close>✕</button>
      </div>
      <div class="gs-bar">
        <input type="search" id="gsearch-query" class="gs-input" enterkeyhint="search" inputmode="search"
          placeholder="Un nom, une année, un cépage…" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">
        <button class="gs-clear" id="gsearch-clear" aria-label="Effacer la recherche" hidden>✕</button>
      </div>
      <div class="mm-body gs-body" id="gsearch-results"></div>
      <div class="gs-foot" id="gsearch-foot" hidden><button class="mm-btn mm-btn-primary"></button></div>`;
  }

  // Noms des casiers où se trouve un vin (texte cherchable)
  _searchPlaces(w) {
    return [...new Set((w.slots || []).map(s => this._findRack(s.rack_id)?.name).filter(Boolean))].join(" ");
  }

  // Image d'un vin : portrait 3D s'il est prêt, sinon la bouteille dessinée de la vue 2D
  _portraitHTML(w) {
    const src = this._portraitOf?.(w);
    if (src) return `<img class="gs-bt" src="${src}" alt="">`;
    const t = WINE_TYPES[w.type] || WINE_TYPES.red;
    return `<span class="gs-bt gs-bt--2d" data-pt="${esc(w.id)}">${BOTTLE_MINI(t.color, null, w.type, false, w.size, shapeKindOf(w))}</span>`;
  }

  // Prépare les portraits 3D manquants, quelques-uns par image pour rester fluide
  _fillPortraits(root) {
    if (this._view !== "3d" || !this._portraitRender || !this._portraitOf) return;
    clearTimeout(this._ptTimer);
    const step = () => {
      if (!root.isConnected) return;
      const todo = [...root.querySelectorAll("[data-pt]")].slice(0, 4);
      if (!todo.length) return;
      const byId = Object.fromEntries((this._data?.wines || []).map(w => [w.id, w]));
      const of = (el) => byId[el.dataset.pt] || this._ptW?.get(el.dataset.pt);
      try { if (!this._portraitRender(todo.map(of).filter(Boolean))) return; }
      catch (e) { return; }                         // on garde la bouteille dessinée
      for (const el of todo) {
        const w = of(el), src = w && this._portraitOf(w);
        if (src) el.outerHTML = `<img ${el.dataset.ptc == null ? 'class="gs-bt" ' : ""}src="${src}" alt="">`; else el.removeAttribute("data-pt");
      }
      this._ptTimer = setTimeout(step, 16);
    };
    this._ptTimer = setTimeout(step, 30);
  }

  // Où est le vin, une ligne par casier : « Étage 3 · n°5 » ou « Étage 7 · 4 bouteilles »
  _searchWhere(w) {
    const by = new Map();
    for (const s of (w.slots || [])) { if (!by.has(s.rack_id)) by.set(s.rack_id, []); by.get(s.rack_id).push(s); }
    return [...by].map(([id, list]) => list.length === 1 ? this._slotLabel(list[0])
      : `${this._findRack(id)?.name || "Casier"} · ${list.length} bouteilles`);
  }

  // Suggestions tirées de la cave réelle : couleurs présentes, puis ce qui revient le plus
  _searchSuggestions(wines) {
    const top = (vals, n) => {
      const c = new Map();
      for (const v of vals) if (v) c.set(v, (c.get(v) || 0) + 1);
      return [...c].sort((a, b) => b[1] - a[1]).slice(0, n).map(x => x[0]);
    };
    return [
      ["Millésime",   top(wines.map(w => /^\d{4}$/.test(w.vintage) ? w.vintage : ""), 5)],
      ["Appellation", top(wines.map(w => w.appellation), 4)],
      ["Cépage",      top(wines.flatMap(w => String(Array.isArray(w.grapes) ? w.grapes.join(",") : (w.grapes || "")).split(",").map(g => g.trim())), 4)],
      ["Pays",        top(wines.map(w => w.country === "France" ? "" : w.country), 5)],
    ].filter(g => g[1].length);
  }

  _bindSearchModal(box) {
    const input   = box.querySelector("#gsearch-query");
    const clear   = box.querySelector("#gsearch-clear");
    const results = box.querySelector("#gsearch-results");
    const foot    = box.querySelector("#gsearch-foot");
    const wines   = () => this._data?.wines || [];
    const place   = (w) => this._searchPlaces(w);
    const setQuery = (q) => { input.value = q; render(); input.focus(); };

    const render = () => {
      const q = input.value;
      this._searchQuery = q;
      clear.hidden = !q;
      results.scrollTop = 0;
      const { tokens, hits, fuzzy } = searchWines(wines(), q, place);

      foot.hidden = true;
      if (!tokens.length) {
        const types = Object.keys(WINE_TYPES).map(t => wines().find(w => w.type === t)).filter(Boolean);
        results.innerHTML = `
          <div class="gs-shelf gs-shelf--types">${types.map(w => `
            <button class="gs-item" data-q="${esc(WINE_TYPES[w.type].label)}">
              ${this._portraitHTML(w)}<span class="gs-plank"></span>
              <span class="gs-name">${esc(WINE_TYPES[w.type].label)}</span></button>`).join("")}</div>
          ${this._searchSuggestions(wines()).map(([label, vals]) => `
          <div class="gs-sug"><div class="gs-sug-l">${label}</div>
            <div class="gs-chips">${vals.map(v => `<button class="gs-chip" data-q="${esc(v)}">${esc(v)}</button>`).join("")}</div></div>`).join("")}`;
      } else if (!hits.length) {
        // Rien ne réunit tous les mots : dire ce que chacun trouve seul
        const each = tokens.length > 1 ? tokens.map(t => [t, searchWines(wines(), t, place).hits.length]) : [];
        results.innerHTML = `<div class="gs-none"><b>Aucun vin ne correspond à « ${esc(q.trim())} »</b>
          ${each.some(x => x[1]) ? `<span>Mots pris séparément :</span>
            <div class="gs-chips">${each.map(([t, n]) => n
              ? `<button class="gs-chip" data-q="${esc(t)}">${esc(t)} · ${n}</button>`
              : `<span class="gs-chip gs-chip--off">${esc(t)} · 0</span>`).join("")}</div>`
          : `<span>Vérifiez l'orthographe ou essayez un mot plus court.</span>`}</div>`;
      } else {
        const nb = hits.reduce((n, h) => n + (h.wine.slots || []).length, 0);
        const marks = fuzzy ? [] : tokens;
        results.innerHTML = `
          <div class="gs-count">${fuzzy ? "Orthographe proche : " : ""}${hits.length} vin${hits.length > 1 ? "s" : ""} · ${nb} bouteille${nb > 1 ? "s" : ""}</div>
          <div class="gs-shelf">${hits.map(({ wine: w, why }) => {
            const n = (w.slots || []).length;
            const seen = ["name", "vintage", "type", "place", w.appellation ? "appellation" : "region"];
            const src = Object.fromEntries(searchFields(w, place(w)).map(f => [f[0], f[3]]));
            const x = why.find(y => !seen.includes(y.key));   // mot trouvé ailleurs que dans ce qui est affiché
            const txt = !x ? "" : x.key === "size" ? (SEARCH_SIZE_NAMES[w.size] || w.size || "75cl")
              : x.key === "alcohol" ? src.alcohol.replace(".", ",") + " % vol" : this._searchExcerpt(src[x.key], marks);
            const racks = [...new Set((w.slots || []).map(s => this._findRack(s.rack_id)?.name || "Casier"))];
            return `
            <div class="gs-item" data-id="${esc(w.id)}">
              <button class="gs-open" data-open aria-label="Ouvrir la fiche de ${esc(w.name || "ce vin")}">
                ${this._portraitHTML(w)}${n > 1 ? `<span class="gs-qty">×${n}</span>` : ""}</button>
              <span class="gs-plank"></span>
              ${n ? `<button class="gs-plate" data-loc title="${esc(this._searchWhere(w).join(", "))}" aria-label="Voir dans la cave : ${esc(racks.join(", "))}"><span>${esc(racks[0])}</span>${racks.length > 1 ? `<b>+${racks.length - 1}</b>` : ""}</button>`
                  : `<span class="gs-plate gs-plate--off"><span>À placer</span></span>`}
              <button class="gs-cap" data-open tabindex="-1">
                <span class="gs-name">${searchMark(w.name || "Sans nom", marks)}</span>
                <span class="gs-sub">${[w.vintage, w.appellation || w.region].filter(Boolean).map(v => searchMark(v, marks)).join(" · ")}</span>
                ${txt ? `<span class="gs-why">${searchMark(txt, marks)}</span>` : ""}
              </button>
            </div>`;
          }).join("")}${[3, 4].map(c => `<div class="gs-fill gs-fill--${c}"><span class="gs-bt"></span><span class="gs-plank"></span></div>`
            .repeat((c - hits.length % c) % c)).join("")}</div>`;
        const placed = hits.map(h => h.wine).filter(w => (w.slots || []).length);
        if (placed.length > 1) {
          foot.hidden = false;
          foot.querySelector("button").textContent = `Éclairer ces ${placed.length} vins dans la cave`;
          foot.querySelector("button").onclick = () => this._showHits(placed);
        }
      }
      this._fillPortraits(results);
      results.querySelectorAll("[data-q]").forEach(b => b.addEventListener("click", () => setQuery(b.dataset.q)));
    };

    results.addEventListener("click", (e) => {
      const row = e.target.closest(".gs-item[data-id]"); if (!row) return;
      const wine = wines().find(x => x.id === row.dataset.id); if (!wine) return;
      if (e.target.closest("[data-loc]")) this._locateBottle(wine);
      else this._openModal("detail", { wine });
    });
    // La recherche précédente revient à la réouverture (on enchaîne souvent plusieurs fiches)
    input.value = this._searchQuery || "";
    input.addEventListener("input", render);
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") input.blur(); });   // referme le clavier
    clear.addEventListener("click", () => setQuery(""));
    render();
    if (input.value) input.select();
  }

  // Extrait court autour du premier mot trouvé (notes, accords, dégustation)
  _searchExcerpt(text, tokens) {
    const t = String(text || "").replace(/\s+/g, " ").trim();
    if (t.length <= 70) return t;
    const parts = t.split(" ");
    let i = parts.findIndex(p => /<mark>/.test(searchMark(p, tokens))); if (i < 0) i = 0;
    let from = Math.max(0, i - 4), out = parts.slice(from).join(" ");
    if (out.length > 70) out = out.slice(0, 70).replace(/\s\S*$/, "") + "…";
    return (from ? "…" : "") + out;
  }

  // ── Liste des bouteilles (clic sur le compteur) + export CSV ────────────────

  _bottleListHTML() {
    const wines = this._data?.wines || [];

    // Ordre des couleurs imposé : Rouge → Blanc → Liquoreux → Rosé → Effervescent
    const COLOR_ORDER = ["red", "white", "dessert", "rose", "sparkling"];

    // Regroupement Couleur → Région → vins (châteaux)
    // v7.1.8 : la CLÉ de groupe est NORMALISÉE (minuscules, sans accents) pour
    // que « Vallée de la Loire » et « Vallée De La Loire » forment UN SEUL
    // groupe — c'était deux sections séparées, signalé par la communauté.
    // Le LIBELLÉ affiché est la variante la plus fréquente parmi les vins du
    // groupe (non destructif : aucune donnée modifiée, pur affichage).
    const groups = {};       // type → regionKey → [wine]
    const regionLabels = {}; // regionKey → { variante: occurrences }
    const normRegion = (s) => (s || "").trim().toLowerCase()
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ");
    let totalSlots = 0;
    for (const w of wines) {
      const count = (w.slots || []).length;
      if (count === 0) continue;
      totalSlots += count;
      const raw = (w.region || "").trim() || "Sans région";
      const key = normRegion(raw);
      (regionLabels[key] ??= {});
      regionLabels[key][raw] = (regionLabels[key][raw] || 0) + count;
      (groups[w.type] ??= {});
      (groups[w.type][key] ??= []).push(w);
    }
    const regionLabel = (key) => {
      const variants = regionLabels[key] || {};
      return Object.entries(variants).sort((a, b) => b[1] - a[1])[0]?.[0] || key;
    };

    const orderedTypes = Object.keys(groups).sort(
      (a, b) => (COLOR_ORDER.indexOf(a) + 1 || 99) - (COLOR_ORDER.indexOf(b) + 1 || 99)
    );
    const fmtEvent = (e) => (EVENT_TYPES.find(x => x.v === e)?.l) || "";
    const slotCount = (w) => (w.slots || []).length;

    const body = totalSlots === 0
      ? `<div class="mm-empty-hint">Aucune bouteille dans la cave.</div>`
      : `<div class="vlist">
          ${orderedTypes.map((tp) => {
            const t = WINE_TYPES[tp] || WINE_TYPES.red;
            const regions = groups[tp];
            const tCount = Object.values(regions).reduce((s, arr) => s + arr.reduce((a, w) => a + slotCount(w), 0), 0);
            const regionNames = Object.keys(regions).sort((a, b) => regionLabel(a).localeCompare(regionLabel(b)));
            return `
            <div class="vlist-color-head" style="--c:${t.color}">
              <span class="vlist-swatch" style="background:${t.color}"></span>
              <span class="vlist-color-name">${esc(t.label)}</span>
              <span class="vlist-count" style="color:${inkOf(t)}">${tCount}</span>
            </div>
            ${regionNames.map((rg) => {
              const items = regions[rg].sort((a, b) => (a.name || "").localeCompare(b.name || ""));
              return `
              <div class="vlist-region-head">${esc(regionLabel(rg))}</div>
              ${items.map((w) => {
                const n = slotCount(w);
                const apo = (w.drink_from || w.drink_until)
                  ? `${esc(w.drink_from || "?")}–${esc(w.drink_until || "?")}` : "";
                // Ligne 1 (infos libres) : appellation, note, format
                const meta = [];
                if (w.appellation) meta.push(`<span class="vm">📍 ${esc(w.appellation)}</span>`);
                if (w.vivino_rating) meta.push(`<span class="vm">★ ${w.vivino_rating}</span>`);
                if (w.size && String(w.size) !== "75cl") meta.push(`<span class="vm">🍾 ${esc(String(w.size))}</span>`);
                // Ligne 2 : 2 colonnes ALIGNÉES (apogée | occasion) — la quantité passe en haut
                const cols = `
                  <div class="vlist-wine-cols">
                    <span class="vcol vcol-apo">${apo ? `🕐 ${apo}` : ""}</span>
                    <span class="vcol vcol-occ">${w.event ? `📅 ${esc(fmtEvent(w.event))}` : ""}</span>
                  </div>`;
                return `
                <div class="vlist-wine" data-wine="${esc(w.id)}">
                  <div class="vlist-wine-top">
                    <span class="vlist-wine-name">${w.favorite ? '<span class="vfav">★</span> ' : ""}${esc(w.name || "Sans nom")}${w.vintage ? ` <i>${esc(w.vintage)}</i>` : ""}</span>
                    <span class="vlist-wine-tail">
                      <span class="vlist-wine-qty">×${n}</span>
                      <span class="vlist-wine-price">${w.price ? Math.round(w.price) + "€" : ""}</span>
                    </span>
                  </div>
                  ${meta.length ? `<div class="vlist-wine-meta">${meta.join("")}</div>` : ""}
                  ${cols}
                  ${typeof w.notes === "string" && w.notes.trim()
                    ? `<div class="vlist-wine-notes" title="Notes personnelles">📝 ${esc(w.notes.trim())}</div>` : ""}
                </div>`;
              }).join("")}`;
            }).join("")}`;
          }).join("")}
        </div>`;

    return `
      <div class="mm-header">
        <span class="mm-title">🍷 ${totalSlots} bouteille${totalSlots > 1 ? "s" : ""}</span>
        <button class="mm-close" data-close>✕</button>
      </div>
      <div class="vlist-search-wrap">
        <input type="text" id="vlist-search" class="vlist-search" placeholder="🔍 Un nom, une année, un cépage…" autocomplete="off">
      </div>
      <div class="mm-body">${body}</div>
      <div class="mm-footer">
        <button class="mm-btn mm-btn-ghost" data-close>Fermer</button>
        <button class="mm-btn mm-btn-primary" id="blist-export">⬇️ Exporter en CSV</button>
      </div>`;
  }

  _bindBottleList(box) {
    box.querySelectorAll(".vlist-wine[data-wine]").forEach((row) =>
      row.addEventListener("click", () => {
        const wine = (this._data?.wines || []).find((w) => w.id === row.dataset.wine);
        if (wine) this._locateBottle(wine);
      })
    );
    box.querySelector("#blist-export")?.addEventListener("click", () => this._exportCSV());

    // Recherche en direct dans la liste
    const search = box.querySelector("#vlist-search");
    if (search) {
      const apply = () => {
        const { tokens, hits } = searchWines(this._data?.wines || [], search.value, (w) => this._searchPlaces(w));
        const ok = new Set(hits.map(h => h.wine.id));
        box.querySelectorAll(".vlist-wine[data-wine]").forEach((row) => {
          row.style.display = (!tokens.length || ok.has(row.dataset.wine)) ? "" : "none";
        });
        // Masquer les en-têtes région/couleur devenus vides
        box.querySelectorAll(".vlist-region-head").forEach((rh) => {
          let n = rh.nextElementSibling, any = false;
          while (n && n.classList.contains("vlist-wine")) {
            if (n.style.display !== "none") { any = true; break; }
            n = n.nextElementSibling;
          }
          rh.style.display = any ? "" : "none";
        });
        box.querySelectorAll(".vlist-color-head").forEach((ch) => {
          let n = ch.nextElementSibling, any = false;
          while (n && !n.classList.contains("vlist-color-head")) {
            if (n.classList.contains("vlist-wine") && n.style.display !== "none") { any = true; break; }
            n = n.nextElementSibling;
          }
          ch.style.display = any ? "" : "none";
        });
      };
      search.addEventListener("input", apply);
      setTimeout(() => search.focus(), 120);
    }
  }

  // ── Liste des casiers : un casier → les bouteilles qu'il contient ──
  _rackListHTML() {
    const racks = this._data?.cellar?.racks || [];
    const wines = this._data?.wines || [];
    const fmtEvent = (e) => (EVENT_TYPES.find(x => x.v === e)?.l) || "";

    // Index : rack_id → [{wine, slot}]
    const byRack = {};
    for (const w of wines) {
      for (const s of (w.slots || [])) {
        (byRack[s.rack_id] ??= []).push({ wine: w, slot: s.slot });
      }
    }
    const totalBottles = wines.reduce((a, w) => a + (w.slots || []).length, 0);

    const body = racks.length === 0
      ? `<div class="mm-empty-hint">Aucun casier dans la cave.</div>`
      : `<div class="vlist">
          ${racks.map((rack, fi) => {
            const rackName = rack.name || `Casier ${fi + 1}`;
            const capacity = this._rackGeom(rack).total;
            const entries = (byRack[rack.id] || []).sort((a, b) => a.slot - b.slot);
            const n = entries.length;
            const pct = capacity > 0 ? Math.round((n / capacity) * 100) : 0;
            const rows = entries.length === 0
              ? `<div class="rk-empty">Casier vide</div>`
              : entries.map(({ wine: w, slot }) => {
                  const t = WINE_TYPES[w.type] || WINE_TYPES.red;
                  const apo = (w.drink_from || w.drink_until)
                    ? `${esc(w.drink_from || "?")}–${esc(w.drink_until || "?")}` : "";
                  const meta = [];
                  if (w.appellation) meta.push(`<span class="vm">📍 ${esc(w.appellation)}</span>`);
                  if (w.vivino_rating) meta.push(`<span class="vm">★ ${w.vivino_rating}</span>`);
                  if (apo) meta.push(`<span class="vm">🕐 ${apo}</span>`);
                  if (w.event) meta.push(`<span class="vm">📅 ${esc(fmtEvent(w.event))}</span>`);
                  return `
                  <div class="vlist-wine rk-wine" data-wine="${esc(w.id)}"
                       data-rack="${esc(rackName)}">
                    <div class="vlist-wine-top">
                      <span class="vlist-wine-name"><span class="rk-dot" style="background:${t.color}"></span>${w.favorite ? '<span class="vfav">★</span> ' : ""}${esc(w.name || "Sans nom")}${w.vintage ? ` <i>${esc(w.vintage)}</i>` : ""}</span>
                      <span class="vlist-wine-tail">
                        <span class="rk-slot">N°${slot + 1}</span>
                        <span class="vlist-wine-price">${w.price ? Math.round(w.price) + "€" : ""}</span>
                      </span>
                    </div>
                    ${meta.length ? `<div class="vlist-wine-meta">${meta.join("")}</div>` : ""}
                  </div>`;
                }).join("");
            return `
            <div class="rk-head" data-rack-head>
              <span class="rk-name">📦 ${esc(rackName)}</span>
              <span class="rk-stat">${n}/${capacity} · ${pct}%</span>
            </div>
            ${rows}`;
          }).join("")}
        </div>`;

    return `
      <div class="mm-header">
        <span class="mm-title">📦 ${racks.length} casier${racks.length > 1 ? "s" : ""} · ${totalBottles} bouteille${totalBottles > 1 ? "s" : ""}</span>
        <button class="mm-close" data-close>✕</button>
      </div>
      <div class="vlist-search-wrap">
        <input type="text" id="rklist-search" class="vlist-search" placeholder="🔍 Un nom, une année, un casier…" autocomplete="off">
      </div>
      <div class="mm-body">${body}</div>
      <div class="mm-footer">
        <button class="mm-btn mm-btn-ghost" data-close>Fermer</button>
      </div>`;
  }

  _bindRackList(box) {
    // Clic sur un vin → localiser dans la cave (même mécanique que la liste des vins)
    box.querySelectorAll(".rk-wine[data-wine]").forEach((row) =>
      row.addEventListener("click", () => {
        const wine = (this._data?.wines || []).find((w) => w.id === row.dataset.wine);
        if (wine) this._locateBottle(wine);
      })
    );
    // Recherche en direct
    const search = box.querySelector("#rklist-search");
    if (search) {
      const apply = () => {
        // Par casier : seul le casier de LA ligne compte (un vin peut être dans plusieurs)
        const wines = this._data?.wines || [], cache = new Map();
        const hitsFor = (rackName) => {
          if (!cache.has(rackName)) cache.set(rackName, new Set(searchWines(wines, search.value, () => rackName).hits.map(h => h.wine.id)));
          return cache.get(rackName);
        };
        const q = searchTokens(search.value).length > 0;
        box.querySelectorAll(".rk-wine[data-rack]").forEach((row) => {
          row.style.display = (!q || hitsFor(row.dataset.rack).has(row.dataset.wine)) ? "" : "none";
        });
        // Masquer les en-têtes de casier (et "Casier vide") devenus sans résultat
        box.querySelectorAll(".rk-head[data-rack-head]").forEach((rh) => {
          let n = rh.nextElementSibling, any = false;
          while (n && !n.classList.contains("rk-head")) {
            if (n.classList.contains("rk-wine") && n.style.display !== "none") { any = true; break; }
            n = n.nextElementSibling;
          }
          rh.style.display = any ? "" : "none";
          // les lignes "Casier vide" suivent le sort de leur en-tête
          let m = rh.nextElementSibling;
          while (m && !m.classList.contains("rk-head")) {
            if (m.classList.contains("rk-empty")) m.style.display = (any || !q) ? (q ? "none" : "") : "none";
            m = m.nextElementSibling;
          }
        });
      };
      search.addEventListener("input", apply);
      setTimeout(() => search.focus(), 120);
    }
  }

  // ── Panneau d'infos au survol (souris) / appui long (tactile iPhone) ────────
  _showBottlePanel(wine, anchorEl, pinned = false) {
    this._hideBottlePanel();
    if (!wine) return;
    // CSS injecté une fois dans document.head (le panneau vit hors shadow DOM, comme le toast)
    if (!document.querySelector("#mm-bpanel-css")) {
      const st = document.createElement("style");
      st.id = "mm-bpanel-css";
      st.textContent = `
        .mm-bottle-panel {
          position:fixed; z-index:999998; width:230px; max-width:calc(100vw - 16px);
          background:#15110E; border:1px solid #2E2620; border-radius:12px;
          padding:11px 13px; box-shadow:0 8px 28px rgba(0,0,0,0.6);
          font-family:Inter, sans-serif; color:#EDE0CC; pointer-events:none;
          opacity:0; transform:translateY(4px); transition:opacity 0.13s ease, transform 0.13s ease;
        }
        .mm-bottle-panel.show { opacity:1; transform:translateY(0); }
        .mm-bottle-panel .bp-head {
          display:flex; flex-direction:column; gap:2px; padding-bottom:7px; margin-bottom:7px;
          border-bottom:2px solid #7B1D2E;
        }
        .mm-bottle-panel .bp-name { font-family:Georgia, serif; font-size:1.02em; font-weight:700; line-height:1.25; }
        .mm-bottle-panel .bp-name i { color:#9A8C78; font-style:italic; }
        .mm-bottle-panel .bp-type { font-size:0.72em; font-weight:600; text-transform:uppercase; letter-spacing:0.5px; }
        .mm-bottle-panel .bp-row { display:flex; justify-content:space-between; gap:10px; font-size:0.78em; padding:2px 0; }
        .mm-bottle-panel .bp-l { color:#8A7E6C; white-space:nowrap; }
        .mm-bottle-panel .bp-v { color:#EDE0CC; text-align:right; }
        .mm-bottle-panel .bp-foot {
          display:flex; justify-content:space-between; margin-top:8px; padding-top:7px;
          border-top:1px solid #2E2620; font-size:0.84em; font-weight:600; color:#C9A84C;
        }
        .mm-bottle-panel.pinned { border-color:#7B1D2E; }
        .mm-bottle-panel.pinned:active { transform:scale(0.98); }
        /* v7.6.4 — notes personnelles, seulement si elles existent (demande de Gaet24) */
        .mm-bottle-panel .bp-notes {
          margin-top:7px; padding-top:7px; border-top:1px solid #2E2620;
        }
        .mm-bottle-panel .bp-notes .bp-l { display:block; font-size:0.72em; text-transform:uppercase; letter-spacing:0.5px; margin-bottom:3px; }
        .mm-bottle-panel .bp-note-t {
          font-size:0.8em; line-height:1.4; color:#EDE0CC; font-style:italic;
          white-space:pre-line; overflow-wrap:anywhere;
          display:-webkit-box; -webkit-line-clamp:5; -webkit-box-orient:vertical; overflow:hidden;
        }
        .mm-bottle-panel .bp-tap {
          margin-top:9px; padding-top:8px; border-top:1px dashed #3a302a;
          text-align:center; font-size:0.78em; font-weight:600; color:#E0A85A;
        }
        .mm-bottle-panel .bp-label { font-size:7px; max-width:128px; margin:0 auto 9px; }
        .mm-bottle-panel .bp-photo { max-width:120px; margin:0 auto 9px; border-radius:8px; overflow:hidden; background:#15110d; }
        .mm-bottle-panel .bp-photo img { display:block; width:100%; max-height:150px; object-fit:contain; }
        /* Grand écran (≥800px) : plus de largeur figée — l'aperçu se dimensionne à son contenu,
           et l'étiquette/photo suivent la police (en em) au lieu de rester en px. */
        @media (min-width: 800px) {
          .mm-bottle-panel { width:fit-content; max-width:min(40vw, 30rem); }
          .mm-bottle-panel .bp-label { font-size:0.5em; max-width:9.2em; }
          .mm-bottle-panel .bp-photo { max-width:8.6em; }
          .mm-bottle-panel .bp-photo img { max-height:10.7em; }
        }
      `;
      document.head.appendChild(st);
    }
    const t = WINE_TYPES[wine.type] || WINE_TYPES.red;
    const apo = (wine.drink_from || wine.drink_until)
      ? `${esc(wine.drink_from || "?")} – ${esc(wine.drink_until || "?")}` : "";
    const evt = wine.event ? (EVENT_LABEL[wine.event]?.emoji + " " + EVENT_LABEL[wine.event]?.l) : "";
    const n = (wine.slots || []).length;
    const row = (lbl, val) => val ? `<div class="bp-row"><span class="bp-l">${lbl}</span><span class="bp-v">${esc(String(val))}</span></div>` : "";
    const notes = typeof wine.notes === "string" ? wine.notes.trim() : "";

    const panel = document.createElement("div");
    panel.className = "mm-bottle-panel";
    // Hors conteneur (document.body) → poser la base fluide comme les modales,
    // sinon le contenu en em retombe sur la police par défaut du body.
    panel.style.fontSize = this._fsModalCss || ((this._fsBase || 14) + 'px');
    panel.innerHTML = `
      ${wine.image_url
        ? `<div class="bp-photo"><img src="${esc(wine.image_url)}" alt=""></div>`
        : `<div class="bp-label">${this._wineLabelHTML(wine)}</div>`}
      <div class="bp-head" style="border-color:${t.color}">
        <span class="bp-name">${wine.favorite ? "⭐ " : ""}${esc(wine.name || "Sans nom")}${wine.vintage ? ` <i>${esc(wine.vintage)}</i>` : ""}</span>
        <span class="bp-type" style="color:${inkOf(t)}">${t.emoji} ${t.label}</span>
      </div>
      ${row("Producteur", wine.producer)}
      ${row("Appellation", wine.appellation)}
      ${row("Région", [wine.region, wine.country].filter(Boolean).join(", "))}
      ${wine.alcohol > 0 ? row("Degré", String(wine.alcohol).replace(".", ",") + " % vol") : ""}
      ${wine.vivino_rating ? row("Note", wine.vivino_rating + " / 5 ★") : ""}
      ${apo ? row("Apogée", apo) : ""}
      ${evt ? row("Occasion", evt) : ""}
      ${(() => {
        const p = this._provenanceOf(wine);
        return p.type ? row("Provenance", (p.emoji ? p.emoji + " " : "") + p.label + (p.detail ? " — " + p.detail : "")) : "";
      })()}
      ${row("Format", wine.size || "75cl")}
      ${notes ? `<div class="bp-notes"><span class="bp-l">📝 Notes personnelles</span><div class="bp-note-t">${esc(notes)}</div></div>` : ""}
      <div class="bp-foot">
        <span>${wine.price ? Math.round(wine.price) + " €" : "Prix —"}</span>
        <span>Qté : ${n}</span>
      </div>`;
    document.body.appendChild(panel);
    this._bottlePanel = panel;

    requestAnimationFrame(() => panel.classList.add("show"));

    // Mode épinglé (tactile) : l'aperçu reste, devient cliquable → ouvre la fiche,
    // et un toucher en dehors le referme.
    if (pinned) {
      panel.classList.add("pinned");
      panel.style.pointerEvents = "auto";
      panel.style.cursor = "pointer";
      const hint = document.createElement("div");
      hint.className = "bp-tap";
      hint.textContent = "Toucher pour la fiche →";
      panel.appendChild(hint);
      panel.addEventListener("click", () => {
        this._hideBottlePanel();
        this._openModal("detail", { wine });
      });
      // Referme si on touche ailleurs (le geste courant est déjà passé : on écoute le suivant)
      this._panelDismiss = (ev) => {
        if (this._bottlePanel && !this._bottlePanel.contains(ev.target)) this._hideBottlePanel();
      };
      document.addEventListener("pointerdown", this._panelDismiss, true);
    }

    // Placement : une fois le contenu complet, puis de nouveau quand la photo arrive
    // (sa hauteur n'est connue qu'à ce moment-là)
    const anchor = anchorEl.getBoundingClientRect();
    this._placePanel(panel, anchor);
    const img = panel.querySelector(".bp-photo img");
    if (img && !img.complete) {
      img.addEventListener("load", () => this._placePanel(panel, anchor), { once: true });
      img.addEventListener("error", () => { img.parentElement.remove(); this._placePanel(panel, anchor); }, { once: true });
    }
  }

  // Pose l'aperçu à côté de la bouteille sans la cacher : au-dessus, sinon en dessous,
  // sinon sur le côté. S'il manque un peu de place, la photo se réduit.
  _placePanel(panel, r) {
    if (!panel.isConnected) return;
    const GAP = 8, W = window.innerWidth, H = window.innerHeight;
    const above = r.top - 2 * GAP, below = H - r.bottom - 2 * GAP;
    const sideL = r.left - 2 * GAP, sideR = W - r.right - 2 * GAP;
    const pic = panel.querySelector(".bp-photo img, .bp-label");
    const box = pic?.closest(".bp-photo, .bp-label");
    if (box) { box.style.display = ""; pic.style.maxHeight = ""; }
    const pw = panel.offsetWidth, full = panel.offsetHeight;
    const beside = Math.max(sideL, sideR) >= pw;
    const lack = full - Math.max(above, below);
    if (lack > 0 && !beside && box) {
      const h = pic.offsetHeight - lack;
      if (h >= 56 && pic.tagName === "IMG") pic.style.maxHeight = h + "px";
      else box.style.display = "none";
    }
    const ph = panel.offsetHeight;
    const mid = (v, max) => Math.max(GAP, Math.min(v, max - GAP));
    let left = mid(r.left + r.width / 2 - pw / 2, W - pw), top;
    if (ph <= above) top = r.top - ph - GAP;
    else if (ph <= below) top = r.bottom + GAP;
    else if (beside) {
      left = sideL >= pw ? r.left - pw - GAP : r.right + GAP;
      top = mid(r.top + r.height / 2 - ph / 2, H - ph);
    } else top = above >= below ? GAP : Math.max(GAP, H - ph - GAP);
    panel.style.left = left + "px";
    panel.style.top = top + "px";
  }

  _hideBottlePanel() {
    if (this._panelDismiss) { document.removeEventListener("pointerdown", this._panelDismiss, true); this._panelDismiss = null; }
    if (this._bottlePanel) { this._bottlePanel.remove(); this._bottlePanel = null; }
    if (this._lpTimer) { clearTimeout(this._lpTimer); this._lpTimer = null; }
    if (this._lp3Timer) { clearTimeout(this._lp3Timer); this._lp3Timer = null; }
  }

  // Fin de toute mise en évidence (Localiser ou recherche)
  _clearHighlight() {
    if (!this._selected && !this._searchHits && !this._occasionFilter) return false;
    this._selected = null; this._searchHits = null; this._occasionFilter = "";
    this._render();
    return true;
  }

  // Recherche : éclaire les vins trouvés, les autres bouteilles s'effacent
  _showHits(wines) {
    this._closeModal();
    this._selected = null; this._occasionFilter = "";
    this._openShelf = null;          // clayettes fermées : on veut voir toute la cave
    this._searchHits = new Set(wines.map(w => w.id));
    this._render();
    this._showToast("info", `${wines.length} vins éclairés dans la cave`);
  }

  _locateBottle(wine) {
    const slot = (wine.slots || [])[0];
    this._closeModal();
    this._searchHits = null; this._occasionFilter = "";
    this._selected = wine.id;
    this._locateNew = true;          // la vue 3D ouvre sa clayette une fois, si elles y sont toutes
    this._render();
    // Défilement vers la bouteille (utile en 2D / pastilles ; en 3D le halo suffit)
    setTimeout(() => {
      const sel = slot
        ? this.shadowRoot.querySelector(`[data-wine-id="${wine.id}"][data-rack-id="${slot.rack_id}"]`)
        : this.shadowRoot.querySelector(`[data-wine-id="${wine.id}"]`);
      if (sel) {
        sel.scrollIntoView({ behavior: "smooth", block: "center" });
        sel.classList.add("bottle-flash");
        setTimeout(() => sel.classList.remove("bottle-flash"), 2000);
      }
      this._showToast("info", `${wine.name || "Vin"} mis en valeur — touchez ailleurs pour revenir`);
    }, 160);
  }

  _exportCSV() {
    const wines = this._data?.wines || [];
    const cols = ["Nom", "Millésime", "Type", "Appellation", "Région", "Pays", "Producteur",
                  "Prix", "Prix d'achat", "Note", "Degré", "Format", "Emplacement", "Événement", "Coup de cœur", "Apogée début", "Apogée fin",
                  "Provenance", "Détail provenance"];
    const cell = (v) => {
      const s = String(v ?? "");
      return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [cols.join(";")];
    for (const w of wines) {
      const t = WINE_TYPES[w.type] || WINE_TYPES.red;
      const evt = (EVENT_TYPES.find(x => x.v === w.event)?.l) || "";
      const prov = this._provenanceOf(w);
      for (const s of (w.slots || [])) {
        lines.push([
          w.name, w.vintage, t.label, w.appellation, w.region, w.country, w.producer,
          w.price || "", w.price_paid || "", w.vivino_rating || "", w.alcohol ? String(w.alcohol).replace(".", ",") : "", s.size || w.size || "75cl",
          this._slotLabel(s), evt, w.favorite ? "Oui" : "", w.drink_from || "", w.drink_until || "",
          prov.type ? prov.label : "", prov.detail,
        ].map(cell).join(";"));
      }
    }
    const csv = "\ufeff" + lines.join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `millesime-cave-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    this._showToast("success", "Export CSV téléchargé 📥");
  }

  // ── Capteurs température / hygrométrie ──────────────────────────────────────

  // ── Sommelier IA v7.0.0 : conseil d'achat & analyse d'opportunité ──────────
  // Concepts inspirés de ha-cellier-ia (aldoushx), réimplémentés nativement.
  // Les prix affichés sont des ESTIMATIONS du modèle, jamais des cotations.

  // v8.0.0 : une seule fenêtre. « À ouvrir » (ma cave), « Conseil d'achat » et
  // « Opportunité » (ce que je n'ai pas encore).
  _sommelierHTML() {
    const mode = this._somMode;
    const cellarName = esc(this._data?.cellar?.name || "Millésime");
    const REGIONS = ["", "Bordeaux", "Bourgogne", "Vallée du Rhône", "Loire", "Alsace",
      "Champagne", "Beaujolais", "Languedoc-Roussillon", "Provence", "Sud-Ouest",
      "Jura", "Savoie", "Corse", "Italie", "Espagne", "Portugal", "Allemagne", "Monde"];
    return `
      <div class="mm-header">
        <span class="mm-title">Sommelier — ${cellarName}</span>
        <button class="mm-close" data-close>✕</button>
      </div>
      <div class="mm-body">
        <div class="seg3 som-mode" id="som-mode">
          <button type="button" class="seg3-btn ${mode === "open" ? "active" : ""}" data-mode="open">🍾<span class="seg3-lbl">À ouvrir</span></button>
          <button type="button" class="seg3-btn ${mode === "audit" ? "active" : ""}" data-mode="audit">🛒<span class="seg3-lbl">Conseil d'achat</span></button>
          <button type="button" class="seg3-btn ${mode === "opp" ? "active" : ""}" data-mode="opp">🏪<span class="seg3-lbl">Opportunité</span></button>
        </div>
        <div class="som-pane" data-pane="open" ${mode === "open" ? "" : "hidden"}>${this._openPaneHTML()}</div>
        <div class="som-pane" data-pane="audit" ${mode === "audit" ? "" : "hidden"}>
          <div class="acc-hint">L'IA audite l'équilibre de la cave (styles, trous et embouteillages d'apogée) et propose <b>5 achats précis</b> pour la compléter. Prix indicatifs.</div>
          <div class="som-fields">
            <label class="acc-menu-lbl">💶 Budget max / bouteille</label>
            <input type="number" class="mm-input" id="som-budget" value="30" min="5" max="5000" step="5">
            <label class="acc-menu-lbl">📍 Région prioritaire</label>
            <select class="mm-input" id="som-region">
              ${REGIONS.map(r => `<option value="${esc(r)}">${r || "Toutes régions"}</option>`).join("")}
            </select>
          </div>
          <button class="acc-go acc-menu-go" id="som-audit-go">🛒 Lancer l'audit</button>
          <div class="acc-list" id="som-audit-result"></div>
        </div>
        <div class="som-pane" data-pane="opp" ${mode === "opp" ? "" : "hidden"}>
          <div class="acc-hint">En magasin devant une bouteille ? Saisissez-la (ou scannez l'étiquette 📷) : l'IA vérifie les doublons, l'embouteillage d'apogée, le millésime et le prix à viser.</div>
          <div class="acc-searchwrap">
            <input type="text" class="mm-input acc-search" id="som-opp-text" placeholder="ex. Château Talbot Saint-Julien 2019" autocomplete="off">
            <button class="acc-go" id="som-opp-scan" title="Scanner l'étiquette">📷</button>
          </div>
          <input type="file" id="som-opp-file" accept="image/*" capture="environment" style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0">
          <button class="acc-go acc-menu-go" id="som-opp-go">🏪 Analyser l'opportunité</button>
          <div class="acc-list" id="som-opp-result"></div>
        </div>
      </div>`;
  }

  _bindSommelier(box) {
    this._bindOpenPane(box);
    // Sélecteur de segment
    box.querySelectorAll("#som-mode .seg3-btn").forEach((btn) =>
      btn.addEventListener("click", () => {
        this._somMode = btn.dataset.mode;
        box.querySelectorAll("#som-mode .seg3-btn").forEach(b => b.classList.toggle("active", b === btn));
        box.querySelectorAll(".som-pane").forEach(p => { p.hidden = p.dataset.pane !== this._somMode; });
      })
    );

    const estCellar = () => this._estimateTokens(
      JSON.stringify((this._data?.wines || []).map(w => (w.name || "") + (w.appellation || "") + (w.aroma_profile || "")))) + 400;

    // ── Conseil d'achat ──
    box.querySelector("#som-audit-go")?.addEventListener("click", async () => {
      const result = box.querySelector("#som-audit-result");
      if (!(this._data?.wines || []).length) {
        if (result) result.innerHTML = `<div class="acc-empty">Cette cave est vide : l'audit n'a rien à analyser.</div>`;
        return;
      }
      const budget = parseFloat(box.querySelector("#som-budget")?.value) || 30;
      const region = box.querySelector("#som-region")?.value || "";
      const prog = this._aiProgressOpen("Sommelier — audit de la cave", estCellar());
      if (result) result.innerHTML = "";
      try {
        prog.step(1);
        const req = this._hass.connection.sendMessagePromise({
          type: "millesime/audit_cellar", budget, region, cellar_id: this._cellarId || null });
        prog.step(2);
        const res = await req;
        if (res?.error) {
          prog.fail(res.error === "no_key" ? "Clé Gemini absente : configurez-la dans l'intégration" : `IA indisponible (${res.error})`);
          return;
        }
        prog.step(3);
        const r = res.result || {};
        prog.done(res.usage);
        if (result) {
          const sug = (r.suggestions || []).slice(0, 5);
          result.innerHTML =
            (r.balance ? `<div class="som-balance">📊 ${esc(r.balance)}</div>` : "") +
            (sug.length ? sug.map((s, i) => {
              const t = WINE_TYPES[s.color] || WINE_TYPES.red;
              return `
                <div class="menu-choice">
                  <div class="menu-choice-head">
                    <span class="som-rank">${i + 1}</span>
                    <span class="rk-dot" style="background:${t.color}"></span>
                    <b>${esc(s.name || "?")}</b>
                  </div>
                  <div class="som-sug-meta">
                    ${s.appellation ? `<span>📍 ${esc(s.appellation)}</span>` : ""}
                    ${s.vintages ? `<span>🕐 ${esc(String(s.vintages))}</span>` : ""}
                    ${s.price ? `<span>💶 ~${esc(String(s.price))} (indicatif)</span>` : ""}
                    ${s.qty ? `<span>🍾 ×${esc(String(s.qty))}</span>` : ""}
                  </div>
                  ${s.reason ? `<div class="menu-choice-reason">${esc(s.reason)}</div>` : ""}
                </div>`;
            }).join("") : `<div class="acc-empty">Aucune suggestion reçue.</div>`);
        }
      } catch (e) { prog.fail("Erreur réseau : réessayez"); }
    });

    // ── Opportunité : scan d'étiquette (réutilise analyze_photo + compression) ──
    const oppText = box.querySelector("#som-opp-text");
    const oppFile = box.querySelector("#som-opp-file");
    box.querySelector("#som-opp-scan")?.addEventListener("click", () => oppFile?.click());
    oppFile?.addEventListener("change", async () => {
      const file = oppFile.files?.[0];
      if (!file) return;
      const prog = this._aiProgressOpen("Lecture de l'étiquette…");
      try {
        prog.step(1);
        const compressed = await this._compressImage(file);
        const b64 = compressed.split(",")[1];
        prog.step(2);
        const res = await this._hass.connection.sendMessagePromise({
          type: "millesime/analyze_photo", image_b64: b64, mime_type: "image/jpeg" });
        const best = (res?.results || [])[0];
        if (!best) { prog.fail("Étiquette non reconnue — saisissez le vin à la main"); return; }
        prog.done();
        if (oppText) oppText.value =
          [best.name, best.vintage, best.appellation].filter(Boolean).join(" ");
        box.querySelector("#som-opp-go")?.click();      // enchaîne l'analyse
      } catch (e) { prog.fail("Erreur de lecture de la photo"); }
      finally { oppFile.value = ""; }
    });

    // ── Opportunité : analyse ──
    box.querySelector("#som-opp-go")?.addEventListener("click", async () => {
      const result = box.querySelector("#som-opp-result");
      const wineText = (oppText?.value || "").trim();
      if (wineText.length < 3) {
        if (result) result.innerHTML = `<div class="acc-empty">Décrivez le vin repéré (nom, millésime…).</div>`;
        return;
      }
      const prog = this._aiProgressOpen("Sommelier — analyse d'opportunité", estCellar());
      if (result) result.innerHTML = "";
      try {
        prog.step(1);
        const req = this._hass.connection.sendMessagePromise({
          type: "millesime/opportunity", wine_text: wineText, cellar_id: this._cellarId || null });
        prog.step(2);
        const res = await req;
        if (res?.error) {
          prog.fail(res.error === "no_key" ? "Clé Gemini absente : configurez-la dans l'intégration" : `IA indisponible (${res.error})`);
          return;
        }
        prog.step(3);
        const r = res.result || {};
        prog.done(res.usage);
        const V = { "achat conseillé": ["✅", "som-verdict--ok"], "achat possible": ["🟡", "som-verdict--mid"], "achat déconseillé": ["⛔", "som-verdict--no"] };
        const [vIcon, vClass] = V[(r.verdict || "").toLowerCase()] || ["ℹ️", ""];
        if (result) result.innerHTML = `
          <div class="som-verdict ${vClass}">${vIcon} <b>${esc(r.verdict || "Analyse")}</b>${r.qty ? ` — ${esc(String(r.qty))} bouteille${r.qty > 1 ? "s" : ""} conseillée${r.qty > 1 ? "s" : ""}` : ""}</div>
          <div class="som-opp-rows">
            ${r.closest ? `<div class="som-opp-row">🍷 <b>Le plus proche en cave :</b> ${esc(r.closest)}</div>` : ""}
            ${r.vintage_advice ? `<div class="som-opp-row">🕐 <b>Millésime à viser :</b> ${esc(String(r.vintage_advice))}</div>` : ""}
            ${r.price_hint ? `<div class="som-opp-row">💶 <b>Prix raisonnable :</b> ${esc(String(r.price_hint))} <small>(estimation, pas une cotation)</small></div>` : ""}
            ${r.reason ? `<div class="som-opp-row">💬 ${esc(r.reason)}</div>` : ""}
          </div>`;
      } catch (e) { prog.fail("Erreur réseau : réessayez"); }
    });
  }

  _cellarsHTML() {
    const cellars = this._data?.cellars || [];
    const rows = cellars.map(c => {
      const nRacks = (c.racks || []).length;
      const deletable = cellars.length > 1 && nRacks === 0;
      return `
        <div class="mm-cave-row" data-cid="${esc(c.id)}">
          <input class="mm-input mm-cave-name" type="text" value="${esc(c.name || "Cave")}" maxlength="40">
          <span class="mm-cave-meta">${nRacks} casier${nRacks > 1 ? "s" : ""}${c.id === this._cellarId ? " · active" : ""}</span>
          <button class="mm-cave-btn" data-save-cave title="Renommer">💾</button>
          <button class="mm-cave-btn ${deletable ? "" : "mm-cave-btn--off"}" data-del-cave
            title="${deletable ? "Supprimer cette cave" : "Suppression impossible : videz d'abord la cave (et gardez-en au moins une)"}">🗑️</button>
        </div>`;
    }).join("");
    return `
      <div class="mm-header">
        <span class="mm-title">🏰 Gérer les caves</span>
        <button class="mm-close" data-close>✕</button>
      </div>
      <div class="mm-body">
        <p class="mm-hint" style="margin-bottom:12px">Chaque cave possède ses casiers, ses capteurs T°/hygro et son historique de valeur. Le journal de dégustation reste commun.</p>
        <div class="mm-cave-list">${rows}</div>
      </div>
      <div class="mm-footer">
        <button class="mm-btn mm-btn-ghost" data-close>Fermer</button>
        <button class="mm-btn mm-btn-primary" id="cave-add">➕ Ajouter une cave</button>
      </div>`;
  }

  _bindCellars(box) {
    box.querySelectorAll(".mm-cave-row").forEach(row => {
      const cid = row.dataset.cid;
      row.querySelector("[data-save-cave]")?.addEventListener("click", async () => {
        const name = row.querySelector(".mm-cave-name")?.value.trim();
        if (!name) return;
        if (await this._callService("rename_cellar", { cellar_id: cid, name }))
          this._showToast("success", "Cave renommée ✓");
      });
      row.querySelector("[data-del-cave]:not(.mm-cave-btn--off)")?.addEventListener("click", async () => {
        const ok = await this._confirm("Supprimer cette cave (vide) ? Cette action est définitive.");
        if (!ok) return;
        if (cid === this._cellarId) this._cellarId = null;   // rebascule sur la 1re cave
        if (await this._callService("remove_cellar", { cellar_id: cid })) {
          this._showToast("success", "Cave supprimée ✓");
          this._closeModal();
        }
      });
    });
    box.querySelector("#cave-add")?.addEventListener("click", async () => {
      const n = (this._data?.cellars?.length || 0) + 1;
      if (await this._callService("add_cellar", { name: `Cave ${n}` })) {
        this._showToast("success", "Cave créée ✓ — renommez-la puis sélectionnez-la dans l'en-tête");
        this._closeModal();
      }
    });
  }

  // ── Options › Casiers : ordre et réglages (v7.6.1) ──────────────────────────
  // Demandé par gerardsamara : un casier ajouté se range toujours en bas, et
  // rien ne permettait de le remonter. Cette fenêtre liste les casiers de chaque
  // cave dans l'ordre d'affichage, du haut vers le bas, avec ▲ ▼ pour les
  // déplacer et ⚙️ pour les régler. Elle reste accessible casiers verrouillés :
  // le verrou protège la cave d'une fausse manœuvre au doigt, pas les Options.
  _racksHTML() {
    const cellars = (this._data?.cellars || []).filter(Boolean);
    const LAYOUT = {
      side_by_side: "Côte à côte", alternating: "Tête-bêche", alternating_2d: "Tête-bêche alterné",
      quinconce: "Quinconce", semi_lying: "Semi-couché", stacked: "Superposition", x_rack: "Casier en X",
      x_diamond: "Cube à losange",
    };
    const occ = {};
    for (const w of this._allWines()) for (const s of (w.slots || [])) occ[s.rack_id] = (occ[s.rack_id] || 0) + 1;
    const many = cellars.length > 1;
    const section = (c) => {
      const racks = c.racks || [];
      const rows = racks.length === 0
        ? `<div class="mm-rk-empty">Aucun casier dans cette cave.</div>`
        : racks.map((r, i) => {
            const geo = this._rackGeom(r);
            const n = occ[r.id] || 0;
            const desc = [LAYOUT[r.layout] || LAYOUT.side_by_side];
            if (geo.kind !== "x") {
              desc.push(`${geo.cols} × ${geo.shelves}`);
              if (geo.levels > 1) desc.push(`${geo.levels} niveaux`);
              if (geo.depth > 1) desc.push("2 rangées");
            }
            desc.push(`${n}/${geo.total} bouteilles`);
            return `
            <div class="mm-rk-row" data-rk="${esc(r.id)}" data-cid="${esc(c.id)}">
              <span class="mm-rk-pos">${i + 1}</span>
              <span class="mm-rk-txt"><b>${esc(r.name || `Casier ${i + 1}`)}</b><small>${esc(desc.join(" · "))}</small></span>
              <button type="button" class="mm-rk-btn" data-rk-up title="Monter" aria-label="Monter ${esc(r.name || "")}" ${i === 0 ? "disabled" : ""}>▲</button>
              <button type="button" class="mm-rk-btn" data-rk-down title="Descendre" aria-label="Descendre ${esc(r.name || "")}" ${i === racks.length - 1 ? "disabled" : ""}>▼</button>
              <button type="button" class="mm-rk-btn" data-rk-edit title="Modifier" aria-label="Modifier ${esc(r.name || "")}">⚙️</button>
            </div>`;
          }).join("");
      return `
        <div class="mm-rk-cave">
          ${many ? `<div class="mm-rk-cave-name">🏰 ${esc(c.name || "Cave")}${c.id === this._cellarId ? ` <small>· affichée</small>` : ""}</div>` : ""}
          ${rows}
        </div>`;
    };
    return `
      <div class="mm-header">
        <span class="mm-title">🗄️ Casiers</span>
        <button class="mm-close" data-close>✕</button>
      </div>
      <div class="mm-body">
        <p class="mm-hint" style="margin-bottom:12px">Du haut vers le bas, dans l'ordre de la cave. ▲ ▼ déplacent un casier ; ses bouteilles le suivent.</p>
        <div class="mm-rk-list">${cellars.map(section).join("")}</div>
      </div>
      <div class="mm-footer">
        <button class="mm-btn mm-btn-ghost" data-close>Fermer</button>
        <button class="mm-btn mm-btn-primary" id="rk-add">➕ Ajouter un casier</button>
      </div>`;
  }

  _bindRacks(box) {
    box.querySelectorAll(".mm-rk-row").forEach((row) => {
      const rid = row.dataset.rk, cid = row.dataset.cid;
      row.querySelector("[data-rk-up]")?.addEventListener("click", () => this._moveRackOrder(cid, rid, -1, "up"));
      row.querySelector("[data-rk-down]")?.addEventListener("click", () => this._moveRackOrder(cid, rid, +1, "down"));
      row.querySelector("[data-rk-edit]")?.addEventListener("click", () => {
        const rack = (this._data?.cellars || []).find(c => c.id === cid)?.racks?.find(r => r.id === rid);
        if (rack) this._openModal("rack", { rack, back: "racks" });
      });
    });
    box.querySelector("#rk-add")?.addEventListener("click", () => this._openModal("rack", { back: "racks" }));
  }

  // Redessine la fenêtre Casiers sur place (sans la refermer) et rend le focus
  // au bouton qui vient de servir — on enchaîne volontiers ▲ ▲ ▲.
  _refreshRacksModal(focusRid, focusDir) {
    if (this._modalType !== "racks" || !this._modal) return;
    const box = this._modal.querySelector(".mm-box");
    if (!box) return;
    const scroll = box.querySelector(".mm-body")?.scrollTop || 0;
    box.innerHTML = this._racksHTML();
    box.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => this._closeModal()));
    this._bindRacks(box);
    const body = box.querySelector(".mm-body");
    if (body) body.scrollTop = scroll;
    if (focusRid) {
      const row = [...box.querySelectorAll(".mm-rk-row")].find(r => r.dataset.rk === focusRid);
      let btn = row?.querySelector(focusDir === "up" ? "[data-rk-up]" : "[data-rk-down]");
      if (btn?.disabled) btn = row.querySelector(focusDir === "up" ? "[data-rk-down]" : "[data-rk-up]");
      btn?.focus();
    }
  }

  // Monte ou descend un casier d'un cran dans sa cave.
  // L'écran change tout de suite ; les envois partent un par un, dans l'ordre
  // des clics, chacun avec l'ordre COMPLET voulu — le dernier arrivé a donc
  // toujours raison. On ne relit le serveur qu'une fois la file vide, pour ne
  // pas faire revenir en arrière un écran qui a déjà pris de l'avance.
  _moveRackOrder(cid, rid, delta, dir) {
    const cellar = (this._data?.cellars || []).find(c => c.id === cid);
    const racks = cellar?.racks || [];
    const i = racks.findIndex(r => r.id === rid);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= racks.length) return;
    const next = racks.slice();
    [next[i], next[j]] = [next[j], next[i]];
    cellar.racks = next;
    if (this._data.cellar && this._data.cellar.id === cid && this._data.cellar !== cellar) this._data.cellar.racks = next;
    this._pendingRender = true;            // la cave derrière se redessine à la fermeture
    this._refreshRacksModal(rid, dir);
    const ids = next.map(r => r.id);
    this._rackOrderPending = (this._rackOrderPending || 0) + 1;
    this._rackOrderQ = (this._rackOrderQ || Promise.resolve()).then(async () => {
      try {
        await this._hass.callService(DOMAIN, "reorder_racks", { cellar_id: cid, rack_ids: ids });
      } catch (err) {
        this._rackOrderFailed = true;
        this._showToast("error", `Ordre non enregistré : ${err?.message || err}`);
      }
      if (--this._rackOrderPending > 0) return;
      const failed = this._rackOrderFailed;
      this._rackOrderFailed = false;
      await this._fetchData();             // l'état du serveur fait foi
      this._refreshRacksModal();
      if (!failed) this._showToast("success", "Ordre des casiers enregistré ✓");
    });
    return this._rackOrderQ;
  }

  _sensorsHTML() {
    const cellar = this._data?.cellar || {};
    return `
      <div class="mm-header">
        <span class="mm-title">🌡️ Capteurs — ${esc(cellar.name || "Cave")}</span>
        <button class="mm-close" data-close>✕</button>
      </div>
      <div class="mm-body">
        <p class="mm-hint" style="margin-bottom:14px">Choisissez les capteurs Home Assistant à afficher. Les listes se chargent depuis vos entités.</p>
        <div class="mm-field">
          <label class="mm-label">🌡️ Capteur de température</label>
          <select class="mm-input" id="sensor-temp"><option value="">⏳ Chargement…</option></select>
        </div>
        <div class="mm-field">
          <label class="mm-label">💧 Capteur d'hygrométrie</label>
          <select class="mm-input" id="sensor-humid"><option value="">⏳ Chargement…</option></select>
        </div>
      </div>
      <div class="mm-footer">
        <button class="mm-btn mm-btn-ghost" data-close>Annuler</button>
        <button class="mm-btn mm-btn-primary" id="sensors-save">Enregistrer</button>
      </div>`;
  }

  async _bindSensors(box) {
    const cellar = this._data?.cellar || {};
    const tSel = box.querySelector("#sensor-temp");
    const hSel = box.querySelector("#sensor-humid");

    // Charger la liste des capteurs depuis le backend
    let sensors = { temperature: [], humidity: [], other: [] };
    try {
      const resp = await this._hass.connection.sendMessagePromise({ type: "millesime/list_sensors" });
      // v7.1.8 : le try/catch ne protégeait que l'ENVOI. Une réponse partielle
      // ou inattendue écrasait la valeur par défaut, et le rendu plantait sur
      // « length of undefined ». On normalise systématiquement les 3 listes.
      sensors = {
        temperature: Array.isArray(resp?.temperature) ? resp.temperature : [],
        humidity:    Array.isArray(resp?.humidity)    ? resp.humidity    : [],
        other:       Array.isArray(resp?.other)       ? resp.other       : [],
      };
    } catch (err) {
      console.error("[Millésime] list_sensors:", err);
    }

    const opt = (s, sel) => `<option value="${esc(s.entity_id)}" ${s.entity_id === sel ? "selected" : ""}>${esc(s.name)}${s.unit ? ` (${esc(s.state)}${esc(s.unit)})` : ""}</option>`;
    const fill = (sel, primary, current) => {
      if (!sel) return;
      const list = Array.isArray(primary) ? primary : [];
      const groups = [];
      groups.push(`<option value="">— Aucun —</option>`);
      if (list.length) groups.push(`<optgroup label="Capteurs ${sel === tSel ? "température" : "humidité"}">${list.map(s => opt(s, current)).join("")}</optgroup>`);
      if (sensors.other.length) groups.push(`<optgroup label="Autres capteurs">${sensors.other.map(s => opt(s, current)).join("")}</optgroup>`);
      sel.innerHTML = groups.join("");
    };
    fill(tSel, sensors.temperature, cellar.temp_entity || "");
    fill(hSel, sensors.humidity, cellar.humid_entity || "");

    box.querySelector("#sensors-save")?.addEventListener("click", async () => {
      const btn = box.querySelector("#sensors-save");
      btn.textContent = "⏳…"; btn.disabled = true;
      try {
        await this._hass.connection.sendMessagePromise({
          type: "millesime/set_sensors",
          cellar_id: this._cellarId || null,
          temp_entity: tSel.value || null,
          humid_entity: hSel.value || null,
        });
        await this._refreshAfterWrite();
        this._closeModal();
        this._showToast("success", "Capteurs enregistrés ✓");
      } catch (err) {
        btn.textContent = "Enregistrer"; btn.disabled = false;
        this._showToast("error", "Erreur : " + (err.message || err));
      }
    });
  }

  _envHistoryHTML(entity, kind) {
    const cur = this._sensorVal(entity);
    const icon = kind === "temperature" ? "🌡️" : "💧";
    const title = kind === "temperature" ? "Température" : "Hygrométrie";
    return `
      <div class="mm-header">
        <span class="mm-title">${icon} ${title}</span>
        <button class="mm-close" data-close>✕</button>
      </div>
      <div class="mm-body">
        <div style="display:flex;align-items:baseline;gap:10px;margin-bottom:4px">
          <span style="font-size:2em;font-weight:700;color:var(--mm-text);font-family:var(--font-serif,Georgia,serif)">${cur ? `${cur.value}${cur.unit}` : "—"}</span>
          <span style="font-size:0.82em;color:var(--mm-muted)">${cur ? esc(cur.name) : esc(entity)}</span>
        </div>
        <div class="env-range" style="display:flex;gap:6px;margin:10px 0">
          ${[["24h", 24], ["7 j", 168], ["30 j", 720]].map(([lbl, h], i) =>
            `<button class="env-range-btn ${i === 1 ? "active" : ""}" data-hours="${h}">${lbl}</button>`).join("")}
        </div>
        <div id="env-chart-wrap" style="width:100%;height:200px;background:var(--mm-bg0,#0D0D0D);border-radius:8px;border:1px solid var(--mm-border,#222)"></div>
      </div>
      <div class="mm-footer">
        <button class="mm-btn mm-btn-ghost" data-close>Fermer</button>
      </div>`;
  }

  async _bindEnvHistory(box, entity, kind) {
    const wrap = box.querySelector("#env-chart-wrap");
    const unit = this._sensorVal(entity)?.unit || (kind === "temperature" ? "°" : "%");
    const load = async (hours) => {
      wrap.innerHTML = `<div style="display:flex;align-items:center;justify-content:center;height:100%;color:var(--mm-muted);font-size:0.9em">⏳ Chargement…</div>`;
      let points = [];
      try {
        const res = await this._hass.connection.sendMessagePromise({
          type: "millesime/entity_history", entity_id: entity, hours,
        });
        points = res.points || [];
      } catch (err) {
        console.error("[Millésime] entity_history:", err);
      }
      this._renderEntityChart(wrap, points, unit);
    };
    box.querySelectorAll(".env-range-btn").forEach((b) =>
      b.addEventListener("click", () => {
        box.querySelectorAll(".env-range-btn").forEach(x => x.classList.remove("active"));
        b.classList.add("active");
        load(parseInt(b.dataset.hours, 10));
      })
    );
    load(168);  // 7 jours par défaut
  }

  _renderEntityChart(wrap, points, unit) {
    wrap.innerHTML = "";
    const tv     = this._hass?.themes?.themes?.[this._hass?.themes?.theme] || {};
    const cBg    = tv['primary-background-color'] || '#0D0D0D';
    const cGrid  = tv['divider-color']            || '#222';
    const cMuted = tv['secondary-text-color']     || '#777';
    const cText  = tv['primary-text-color']       || '#EDE0CC';
    const cAccent= this._config?.accent_color || '#B23A48';
    const sans   = this._fontSans || 'Inter,sans-serif';

    if (!points || points.length < 2) {
      wrap.innerHTML = `<div style="display:flex;align-items:center;justify-content:center;height:100%;color:${cMuted};font-size:0.9em;font-family:${sans}">Pas assez de données sur cette période</div>`;
      return;
    }

    const NS = "http://www.w3.org/2000/svg";
    const W = wrap.offsetWidth || wrap.parentElement?.offsetWidth || 340;
    const H = 200;
    const pad = { t: 16, r: 14, b: 26, l: 44 };
    const cw = W - pad.l - pad.r, ch = H - pad.t - pad.b;

    const ts = points.map(p => new Date(p.t).getTime());
    const vs = points.map(p => p.v);
    const tMin = Math.min(...ts), tMax = Math.max(...ts);
    const vMin = Math.min(...vs), vMax = Math.max(...vs);
    const vSpanRaw = vMax - vMin;
    const lo = vMin - (vSpanRaw || 1) * 0.12;
    const hi = vMax + (vSpanRaw || 1) * 0.12;
    const span = hi - lo || 1;
    const tSpan = tMax - tMin || 1;

    const px = t => pad.l + ((t - tMin) / tSpan) * cw;
    const py = v => pad.t + ch - ((v - lo) / span) * ch;
    const mk = tag => document.createElementNS(NS, tag);
    const at = (el, a) => { Object.entries(a).forEach(([k, v]) => el.setAttribute(k, v)); return el; };

    const svg = at(mk("svg"), { width: W, height: H, viewBox: `0 0 ${W} ${H}` });
    svg.style.cssText = "display:block;width:100%;height:100%";
    const defs = mk("defs");
    const grad = at(mk("linearGradient"), { id: "eg", x1: "0", y1: "0", x2: "0", y2: "1" });
    grad.appendChild(at(mk("stop"), { offset: "0%", "stop-color": cAccent, "stop-opacity": "0.35" }));
    grad.appendChild(at(mk("stop"), { offset: "100%", "stop-color": cAccent, "stop-opacity": "0.02" }));
    defs.appendChild(grad); svg.appendChild(defs);
    svg.appendChild(at(mk("rect"), { x: 0, y: 0, width: W, height: H, fill: cBg }));

    for (let g = 0; g <= 4; g++) {
      const v = hi - span * g / 4;
      const y = (pad.t + ch * g / 4).toFixed(1);
      svg.appendChild(at(mk("line"), { x1: pad.l, y1: y, x2: W - pad.r, y2: y, stroke: cGrid, "stroke-width": "1" }));
      const txt = at(mk("text"), { x: pad.l - 5, y: (parseFloat(y) + 3.5).toFixed(1), "text-anchor": "end", fill: cMuted, "font-size": "10", "font-family": sans });
      txt.textContent = (Math.round(v * 10) / 10) + unit;
      svg.appendChild(txt);
    }

    // Étiquettes de temps (début / milieu / fin)
    [0, 0.5, 1].forEach(f => {
      const t = tMin + tSpan * f;
      const d = new Date(t);
      const x = px(t);
      const lbl = tSpan > 36 * 3600 * 1000
        ? `${d.getDate()}/${d.getMonth() + 1}`
        : `${String(d.getHours()).padStart(2, "0")}h`;
      const txt = at(mk("text"), { x: x, y: H - 8, "text-anchor": f === 0 ? "start" : f === 1 ? "end" : "middle", fill: cMuted, "font-size": "10", "font-family": sans });
      txt.textContent = lbl;
      svg.appendChild(txt);
    });

    const line = points.map((p, i) => `${i === 0 ? "M" : "L"} ${px(ts[i]).toFixed(1)} ${py(p.v).toFixed(1)}`).join(" ");
    const area = `${line} L ${px(tMax).toFixed(1)} ${(pad.t + ch).toFixed(1)} L ${px(tMin).toFixed(1)} ${(pad.t + ch).toFixed(1)} Z`;
    svg.appendChild(at(mk("path"), { d: area, fill: "url(#eg)" }));
    svg.appendChild(at(mk("path"), { d: line, fill: "none", stroke: cAccent, "stroke-width": "2", "stroke-linejoin": "round", "stroke-linecap": "round" }));

    // Min / max
    const tMaxV = ts[vs.indexOf(vMax)], tMinV = ts[vs.indexOf(vMin)];
    [[tMaxV, vMax], [tMinV, vMin]].forEach(([t, v]) =>
      svg.appendChild(at(mk("circle"), { cx: px(t).toFixed(1), cy: py(v).toFixed(1), r: "2.5", fill: cText })));

    wrap.appendChild(svg);
  }

  // ── Déplacer plusieurs bouteilles, d'une cave à l'autre (v7.6.0) ───────────
  // Demandé par fafane84 : il tient une « zone de stockage » tampon à côté de
  // sa cave rangée, et déplaçait ses bouteilles une par une. La sélection
  // multiple savait déjà vendre et retirer ; elle sait maintenant déplacer.

  // Les emplacements d'un casier déjà pris, hors ceux qu'on est en train de
  // déplacer — sans quoi une bouteille qui reste dans le même casier se
  // bloquerait elle-même.
  _slotsPris(rackId, saufItems = []) {
    const hors = new Set(saufItems.map((it) => it.rack_id + ":" + it.slot));
    const pris = new Set();
    for (const w of this._allWines()) {
      for (const sl of (w.slots || [])) {
        if (sl.rack_id !== rackId) continue;
        if (hors.has(sl.rack_id + ":" + sl.slot)) continue;
        pris.add(sl.slot);
      }
    }
    return pris;
  }

  // Les casiers de TOUTES les caves, en <optgroup> par cave.
  _rackOptionsHTML(exclureRackId = null, selected = null) {
    const parCave = new Map();
    for (const r of this._allRacks()) {
      if (r.id === exclureRackId) continue;
      const cle = r._cellarName || "Ma cave";
      if (!parCave.has(cle)) parCave.set(cle, []);
      parCave.get(cle).push(r);
    }
    const libre = (r) => this._rackGeom(r).total - this._slotsPris(r.id).size;
    const opt = (r) => `<option value="${esc(r.id)}" ${r.id === selected ? "selected" : ""}>` +
      `${esc(r.name)} — ${libre(r)} place${libre(r) > 1 ? "s" : ""} libre${libre(r) > 1 ? "s" : ""}</option>`;
    if (parCave.size <= 1) return [...parCave.values()].flat().map(opt).join("");
    return [...parCave.entries()]
      .map(([cave, rs]) => `<optgroup label="${esc(cave)}">${rs.map(opt).join("")}</optgroup>`).join("");
  }

  _bulkMoveHTML(items = []) {
    const n = items.length;
    const caves = new Set(this._allRacks().map((r) => r._cellarId)).size;
    return `
      <div class="mm-header">
        <span class="mm-title">🚚 Déplacer ${n} bouteille${n > 1 ? "s" : ""}</span>
        <button class="mm-close" data-close>✕</button>
      </div>
      <div class="mm-body">
        <div class="mm-notes mm-tasting" style="margin-bottom:14px">
          Les bouteilles rejoindront les premiers emplacements libres du casier choisi${
            caves > 1 ? ", dans la cave que vous voulez" : ""}.
        </div>
        <div class="mm-field">
          <label class="mm-label">Casier de destination *</label>
          <select class="mm-input" id="bm-dest">${this._rackOptionsHTML()}</select>
          <div class="mm-hint" id="bm-info"></div>
        </div>
      </div>
      <div class="mm-footer">
        <button class="mm-btn mm-btn-ghost" data-close>Annuler</button>
        <button class="mm-btn mm-btn-primary" id="bm-submit">Déplacer</button>
      </div>`;
  }

  _bindBulkMove(box, items = []) {
    const sel  = box.querySelector("#bm-dest");
    const info = box.querySelector("#bm-info");
    const btn  = box.querySelector("#bm-submit");

    // Places libres à destination, en tenant compte des bouteilles déplacées.
    const placesLibres = (rackId) => {
      const rack = this._findRack(rackId);
      if (!rack) return [];
      const total = this._rackGeom(rack).total;
      const pris = this._slotsPris(rackId, items);
      const out = [];
      for (let i = 0; i < total; i++) if (!pris.has(i)) out.push(i);
      return out;
    };

    const majInfo = () => {
      const libres = placesLibres(sel?.value);
      const assez = libres.length >= items.length;
      if (info) {
        info.textContent = assez
          ? `${items.length} bouteille${items.length > 1 ? "s" : ""} pour ${libres.length} place${libres.length > 1 ? "s" : ""} libre${libres.length > 1 ? "s" : ""}.`
          : `Pas assez de place : ${libres.length} libre${libres.length > 1 ? "s" : ""} pour ${items.length} bouteille${items.length > 1 ? "s" : ""}.`;
        info.style.color = assez ? "" : "var(--mm-danger, #e06c6c)";
      }
      if (btn) btn.disabled = !assez;
    };
    sel?.addEventListener("change", majInfo);
    majInfo();

    btn?.addEventListener("click", async () => {
      const dest = sel?.value;
      const rack = this._findRack(dest);
      if (!rack) { this._showToast("warning", "Sélectionnez une destination."); return; }
      const libres = placesLibres(dest);
      if (libres.length < items.length) {
        this._showToast("error", `Pas assez de place : ${libres.length} emplacement(s) libre(s) pour ${items.length} bouteille(s).`);
        return;
      }
      // Un emplacement se déplace par son RANG dans la fiche du vin, pas par sa
      // position dans le casier : il faut retrouver l'index.
      const byId = new Map(this._allWines().map((w) => [w.id, w]));
      const aDeplacer = [];
      for (const it of items) {
        const w = byId.get(it.wine_id);
        const idx = (w?.slots || []).findIndex((sl) => sl.rack_id === it.rack_id && sl.slot === it.slot);
        if (idx >= 0) aDeplacer.push({ wine_id: it.wine_id, slot_idx: idx, depuis: it });
      }
      if (!aDeplacer.length) { this._showToast("warning", "Ces bouteilles ne sont plus en cave."); return; }

      btn.disabled = true;
      btn.textContent = "⏳ Déplacement...";
      let faits = 0;
      try {
        for (let i = 0; i < aDeplacer.length; i++) {
          const m = aDeplacer[i];
          // Déjà à sa place : on ne dérange pas le backend pour rien.
          if (m.depuis.rack_id === dest && libres[i] === m.depuis.slot) { faits++; continue; }
          await this._hass.callService(DOMAIN, "move_slot", {
            wine_id: m.wine_id, slot_idx: m.slot_idx, rack_id: dest, slot: libres[i],
          });
          faits++;
        }
        this._closeModal();
        this._bulkMode = false;
        this._bulkSel?.clear();
        await this._refreshAfterWrite();
        const cave = rack._cellarName ? ` (${rack._cellarName})` : "";
        this._showToast("success", `${faits} bouteille${faits > 1 ? "s" : ""} déplacée${faits > 1 ? "s" : ""} vers ${rack.name}${cave} ✓`);
      } catch (err) {
        btn.disabled = false;
        btn.textContent = "Déplacer";
        await this._fetchData();
        this._showToast("error", `${faits} déplacée(s), puis erreur : ${err.message || err}`);
      }
    });
  }

  _moveRackHTML(rack) {
    const cnt = (this._data?.wines || []).reduce(
      (n, w) => n + (w.slots?.filter(s => s.rack_id === rack.id).length || 0), 0);
    return `
      <div class="mm-header">
        <span class="mm-title">📦 Déplacer le casier</span>
        <button class="mm-close" data-close>✕</button>
      </div>
      <div class="mm-body">
        <div class="mm-notes mm-tasting" style="margin-bottom:14px">
          Déplacer les <strong>${cnt} bouteille(s)</strong> de « ${esc(rack.name)} » vers un autre casier,
          dans la cave que vous voulez. Les bouteilles seront placées dans les premiers emplacements libres.
        </div>
        <div class="mm-field">
          <label class="mm-label">Casier de destination *</label>
          <select class="mm-input" id="mv-dest">${this._rackOptionsHTML(rack.id)}</select>
        </div>
      </div>
      <div class="mm-footer">
        <button class="mm-btn mm-btn-ghost" data-close>Annuler</button>
        <button class="mm-btn mm-btn-primary" id="mv-submit">Déplacer</button>
      </div>`;
  }

  _bindMoveRack(box, rack) {
    box.querySelector("#mv-submit")?.addEventListener("click", async () => {
      const btn  = box.querySelector("#mv-submit");
      const dest = box.querySelector("#mv-dest")?.value;
      if (!dest) { this._showToast("warning", "Sélectionnez une destination."); return; }

      // v7.6.0 : toutes caves, et la capacité réelle du casier — la formule
      // colonnes × étagères ignorait la superposition, la profondeur et le
      // casier en X, et annonçait donc des places qui n'existaient pas.
      const destRack = this._findRack(dest);
      if (!destRack) { this._showToast("warning", "Sélectionnez une destination."); return; }
      const destTotal = this._rackGeom(destRack).total;

      // Emplacements à déplacer (vin + index de slot) et occupation de la destination
      const toMove = [];
      const occupied = new Set();
      this._allWines().forEach(w => w.slots?.forEach((s, i) => {
        if (s.rack_id === rack.id) toMove.push({ wine_id: w.id, slot_idx: i });
        if (s.rack_id === dest)     occupied.add(s.slot);
      }));
      const freeSlots = [];
      for (let i = 0; i < destTotal; i++) if (!occupied.has(i)) freeSlots.push(i);

      if (freeSlots.length < toMove.length) {
        this._showToast("error",
          `Pas assez de place : ${freeSlots.length} emplacement(s) libre(s) pour ${toMove.length} bouteille(s).`);
        return;
      }

      btn.textContent = "⏳ Déplacement...";
      btn.disabled = true;
      try {
        for (let i = 0; i < toMove.length; i++) {
          await this._hass.callService(DOMAIN, "move_slot", {
            wine_id:  toMove[i].wine_id,
            slot_idx: toMove[i].slot_idx,
            rack_id: dest,
            slot:     freeSlots[i],
          });
        }
        this._closeModal();
        this._refreshAfterWrite();
        const cave = destRack._cellarName ? ` (${destRack._cellarName})` : "";
        this._showToast("success", `${toMove.length} bouteille(s) déplacée(s) vers ${destRack.name}${cave} ✓`);
      } catch (err) {
        btn.textContent = "Déplacer";
        btn.disabled = false;
        this._showToast("error", "Erreur lors du déplacement : " + (err.message || err));
      }
    });
  }

  // ── À racheter (v8.0.2) ─────────────────────────────────────────────────────
  // La bouteille telle que dans la cave si son portrait est prêt, sinon sa silhouette en
  // attendant : _fillPortraits la remplace. Vaut aussi pour un vin qui n'est pas en cave.
  _portraitHTML(w, width) {
    const src = this._portraitOf?.(w), t = WINE_TYPES[w.type] || WINE_TYPES.red;
    if (src) return `<img src="${src}" alt="">`;
    const id = `x${(this._ptN = (this._ptN || 0) + 1)}`; (this._ptW ||= new Map()).set(id, w);
    return `<span data-pt="${id}" data-ptc="">${BOTTLE_MINI(t.color, width, w.type, false, w.size, shapeKindOf(w))}</span>`;
  }
  _miniOf(w, h = 54) {
    return `<span class="rb-ico" style="height:${h}px">${this._portraitHTML(w, Math.round(h / 3.6))}</span>`;
  }
  _eur(v) { return v.toLocaleString("fr-FR", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 }) + " €"; }
  _rebuyOf(w) { const n = this._normText(w.name); return (this._data?.rebuy || []).find((r) => r.wine_id === w.id || (this._normText(r.name) === n && r.type === w.type)); }
  _normText(s) { return impNorm(s); }
  // Posé juste après la sortie de la dernière bouteille
  _rebuyAskHTML(w) {
    const t = WINE_TYPES[w.type] || WINE_TYPES.red, p = this._provenanceOf(w), paid = w.price_paid || 0;
    return `
      <div class="mm-header"><span class="mm-title">C'était la dernière</span><button class="mm-close" data-close>✕</button></div>
      <div class="mm-body">
        <div class="rb-ask">${this._miniOf(w, 150)}
          <div><b>${esc(w.name)}</b>${w.vintage ? `<i>${esc(w.vintage)}</i>` : ""}<em style="color:${inkOf(t)}">${t.label}${w.appellation ? ` · ${esc(w.appellation)}` : ""}</em>
            <p>${paid ? `Payé ${this._eur(paid)}` : w.price ? `Environ ${this._eur(w.price)}` : ""}${p.type && p.type !== "gift" && p.detail ? `<br>${esc(p.detail)}` : ""}</p></div></div>
        <div class="rb-q"><span>Combien en racheter ?</span>${this._stepHTML("ask", 1)}</div>
      </div>
      <div class="mm-footer"><button class="mm-btn mm-btn-ghost" data-close>Non merci</button><button class="mm-btn mm-btn-primary" id="rb-yes">Ajouter à la liste</button></div>`;
  }
  _stepHTML(id, n) { return `<span class="rb-step" data-step="${esc(id)}"><button data-d="-1" aria-label="Moins" ${n < 2 ? "disabled" : ""}>−</button><b>${n}</b><button data-d="1" aria-label="Plus">+</button></span>`; }
  _bindSteps(box, on) {
    box.querySelectorAll(".rb-step").forEach((s) => s.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
      const o = s.querySelector("b"), n = Math.max(1, Math.min(99, +o.textContent + +b.dataset.d)); o.textContent = n; s.firstElementChild.disabled = n < 2; on?.(s.dataset.step, n);
    })));
  }
  _bindRebuyAsk(box, w) {
    this._bindSteps(box); this._fillPortraits(box);
    box.querySelector("#rb-yes")?.addEventListener("click", async () => { if (await this._callService("rebuy_add", { ...this._rebuyFields(w), qty: +box.querySelector(".rb-step b").textContent })) this._showToast("success", "Ajouté à votre liste « À racheter »"); });
  }
  _rebuyFields(w) { const o = { wine_id: w.id }; for (const k of ["name", "vintage", "type", "shape", "producer", "appellation", "region", "country", "grapes", "size", "price", "price_paid", "alcohol", "provenance_type", "provenance", "food_pairing", "tasting_notes", "vivino_rating", "image_url"]) if (w[k]) o[k] = w[k]; return o; }
  // À la sortie d'une bouteille : s'il n'en reste aucune et que le vin n'est pas déjà sur la liste
  _askRebuy(w) { if (w && !this._allWines().some((x) => x.id === w.id) && !this._rebuyOf(w)) { this._openModal("rebuyask", { wine: w }); return true; } return false; }
  _rebuyHTML() {
    const l = this._data?.rebuy || [], sum = l.reduce((a, r) => a + (r.price_paid || r.price || 0) * r.qty, 0), n = l.reduce((a, r) => a + r.qty, 0);
    const todos = Object.keys(this._hass?.states || {}).filter((k) => k.startsWith("todo.") && ((this._hass.states[k].attributes?.supported_features ?? 1) & 1));
    return `
      <div class="mm-header"><span class="mm-title">À racheter</span><button class="mm-close" data-close>✕</button></div>
      <div class="mm-body">
        ${l.length ? `<div class="rb-sum"><b>${n} bouteille${n > 1 ? "s" : ""}</b><span>${sum ? `environ ${Math.round(sum).toLocaleString("fr-FR")} €` : ""}</span></div>` : `<div class="acc-empty">Votre liste est vide.<br><br>Quand vous sortirez la dernière bouteille d'un vin, Millésime vous proposera de l'ajouter ici. Vous pouvez aussi le faire depuis la fiche d'un vin.</div>`}
        ${l.map((r) => { const t = WINE_TYPES[r.type] || WINE_TYPES.red, p = this._provenanceOf(r), inn = this._allWines().filter((x) => this._normText(x.name) === this._normText(r.name)).reduce((a, x) => a + (x.slots || []).length, 0); return `
          <div class="rb-row">${this._miniOf({ ...r, id: r.wine_id }, 78)}
            <div class="rb-t"><b>${esc(r.name)}${r.vintage ? ` <span class="az-vint">${esc(r.vintage)}</span>` : ""}</b>
              <span><em style="color:${inkOf(t)}">${t.label}</em>${r.price_paid ? ` · payé ${this._eur(r.price_paid)}` : r.price ? ` · environ ${this._eur(r.price)}` : ""}</span>
              <span>${inn ? `Encore ${inn} en cave` : "Plus en cave"}${p.type && p.type !== "gift" && p.detail ? ` · ${esc(p.detail)}` : ""}</span>
              <div class="rb-a">${this._stepHTML(r.id, r.qty)}<button class="rb-ok" data-got="${esc(r.id)}">Acheté</button><button class="rb-x" data-rm="${esc(r.id)}" aria-label="Retirer ${esc(r.name)} de la liste">✕</button></div></div></div>`; }).join("")}
        ${l.length ? `<div class="rb-send"><b>L'emporter chez le caviste</b>
          ${todos.length ? `<div class="rb-todo"><select class="mm-input" id="rb-todo" aria-label="Liste de tâches Home Assistant">${todos.map((k) => `<option value="${esc(k)}">${esc(this._hass.states[k].attributes?.friendly_name || k)}</option>`).join("")}</select><button class="mm-btn mm-btn-ghost" id="rb-send">Envoyer</button></div>` : ""}
          <button class="mm-btn mm-btn-ghost rb-wide" id="rb-copy">Partager ou copier la liste</button></div>` : ""}
      </div>
      <div class="mm-footer"><button class="mm-btn mm-btn-ghost" data-close>Fermer</button></div>`;
  }
  _bindRebuy(box) {
    this._fillPortraits(box);
    const l = this._data?.rebuy || [], by = (id) => l.find((r) => r.id === id), line = (r) => `${r.qty} × ${r.name}${r.vintage ? " " + r.vintage : ""}${r.price_paid ? ` (payé ${this._eur(r.price_paid)})` : ""}`;
    this._bindSteps(box, async (id, qty) => { const r = by(id); r.qty = qty; const n = l.reduce((a, x) => a + x.qty, 0), s = l.reduce((a, x) => a + (x.price_paid || x.price || 0) * x.qty, 0); box.querySelector(".rb-sum").innerHTML = `<b>${n} bouteille${n > 1 ? "s" : ""}</b><span>${s ? `environ ${Math.round(s).toLocaleString("fr-FR")} €` : ""}</span>`; try { await this._hass.callService(DOMAIN, "rebuy_update", { id, qty }); } catch (e) { this._showToast("error", "Erreur : " + (e.message || e)); } });
    box.querySelectorAll("[data-rm]").forEach((b) => b.addEventListener("click", async () => { if (await this._callService("rebuy_remove", { id: b.dataset.rm })) this._openModal("rebuy"); }));
    box.querySelectorAll("[data-got]").forEach((b) => b.addEventListener("click", () => { const r = by(b.dataset.got); this._openModal("bottle", { preset: { ...r, id: undefined, notes: "" }, rebuyId: r.id }); }));
    box.querySelector("#rb-send")?.addEventListener("click", async () => { const e = box.querySelector("#rb-todo").value; try { for (const r of l) await this._hass.callService("todo", "add_item", { entity_id: e, item: line(r) }); this._showToast("success", `${l.length} vin${l.length > 1 ? "s" : ""} envoyé${l.length > 1 ? "s" : ""} vers « ${this._hass.states[e]?.attributes?.friendly_name || e} »`); } catch (x) { this._showToast("error", "Erreur : " + (x.message || x)); } });
    box.querySelector("#rb-copy")?.addEventListener("click", async () => { const t = l.map(line).join("\n"); try { if (navigator.share) return await navigator.share({ title: "À racheter", text: t }); } catch (e) { if (e?.name === "AbortError") return; } try { await navigator.clipboard.writeText(t); this._showToast("success", "Liste copiée"); } catch (e) { this._showToast("warning", "Copie impossible sur cet appareil"); } });
  }

  // ── Import d'un fichier (v8.0.2) ────────────────────────────────────────────
  _importHTML() {
    const how = [["CellarTracker", ["Ouvrez cellartracker.com sur un ordinateur : l'export n'existe pas dans l'application.", "Allez dans « My Cellar », puis « Export ».", "Cochez les colonnes voulues (prix, valeur, garde) et choisissez CSV."]],
      ["Vivino", ["Sur vivino.com, ouvrez les réglages, puis la gestion du compte.", "Demandez l'export de vos données. Il arrive par e-mail, parfois après un long délai.", "Envoyez le fichier zip ici, sans l'ouvrir. Il ne contient pas les prix payés."]],
      ["Excel ou autre tableau", ["Une ligne par vin, avec les titres des colonnes sur la première ligne.", "Le nom du vin suffit. Millésime, couleur, prix et nombre sont repris s'ils y sont.", "Formats acceptés : .xlsx et .csv."]]];
    return `
      <div class="mm-header"><span class="mm-title">Importer des vins</span><button class="mm-close" data-close>✕</button></div>
      <div class="mm-body"><div id="im">
        <label class="im-drop"><input type="file" id="im-file" accept=".csv,.tsv,.txt,.xlsx,.zip"><b>Choisir un fichier</b><span>CellarTracker, Vivino, Excel, CSV ou Vinotag</span></label>
        <div id="im-err" role="alert"></div>
        <h4 class="im-h">Où trouver ce fichier ?</h4>
        ${how.map(([t, s]) => `<details class="im-how"><summary>${t}</summary><ol>${s.map((x) => `<li>${x}</li>`).join("")}</ol></details>`).join("")}
        <p class="im-n">Rien n'est ajouté à la cave avant votre accord : vous verrez d'abord la liste complète.</p>
      </div></div>
      <div class="mm-footer" id="im-foot"><button class="mm-btn mm-btn-ghost" data-close>Annuler</button></div>`;
  }
  _bindImport(box, file) {
    const load = async (f) => {
      const err = box.querySelector("#im-err"); err.textContent = "";
      try { const d = await impRead(f); if (d.map.name == null && d.map.producer == null) d.need = true; this._importList(box, d); }
      catch (e) { err.textContent = e.message || "Fichier illisible."; }
    };
    box.querySelector("#im-file")?.addEventListener("change", (e) => { if (e.target.files[0]) load(e.target.files[0]); });
    if (file) load(file);
  }
  _importList(box, d) {
    const all = this._rawWines || this._allWines(), im = box.querySelector("#im"), foot = box.querySelector("#im-foot");
    const same = (w) => all.find((x) => String(x.vintage || "") === w.vintage && (impNorm(x.name) === impNorm(w.name) || impNorm(`${x.producer} ${x.name}`) === impNorm(w.name) || impNorm(x.name) === impNorm(`${w.producer} ${w.name}`)));
    const racks = this._data?.cellar?.racks || [], occ = racks.reduce((a, r) => a + this._allWines().reduce((n, w) => n + (w.slots || []).filter((s) => s.rack_id === r.id).length, 0), 0), free = racks.reduce((a, r) => a + this._rackGeom(r).total, 0) - occ;
    const st = { place: "rack", list: [], open: !!d.need };
    const read = () => { st.list = impWines(d).map((w) => { const x = same(w); return { ...w, dup: x, on: !x }; }); };
    const S = (n, a, b) => `${n.toLocaleString("fr-FR")} ${n > 1 ? b || a + "s" : a}`;
    const paint = () => {
      const on = st.list.filter((w) => w.on), nb = on.reduce((a, w) => a + w.qty, 0), dup = st.list.filter((w) => w.dup).length, bad = st.list.filter((w) => !w.type).length, okc = Object.keys(d.map).length;
      const top = box.querySelector(".mm-body").scrollTop;
      im.innerHTML = `
        <div class="im-top"><b>${esc(d.source)}</b><span>${S(st.list.length, "vin")}, ${S(st.list.reduce((a, w) => a + w.qty, 0), "bouteille")}</span></div>
        <details class="im-how" id="im-col" ${st.open ? "open" : ""}><summary>${okc} colonne${okc > 1 ? "s" : ""} reconnue${okc > 1 ? "s" : ""} sur ${d.head.length}</summary><div class="im-map">
          ${Object.entries(IMP_FIELDS).map(([f, [lbl]]) => `<label><span>${lbl}</span><select class="mm-input" data-f="${f}"><option value="">Aucune</option>${d.head.map((h, i) => `<option value="${i}" ${d.map[f] === i ? "selected" : ""}>${esc(h || `Colonne ${i + 1}`)}</option>`).join("")}</select></label>`).join("")}</div></details>
        ${st.list.length ? `
        <h4 class="im-h">Où les ranger ?</h4>
        <div class="im-seg" role="group" aria-label="Rangement"><button data-pl="rack" aria-pressed="${st.place === "rack"}"><b>Casier « À ranger »</b><span>Vous les placez ensuite vous-même</span></button><button data-pl="free" aria-pressed="${st.place === "free"}" ${free > 0 ? "" : "disabled"}><b>Places libres</b><span>${free > 0 ? `${S(free, "place libre", "places libres")}, dans l'ordre des casiers` : "Plus aucune place libre"}</span></button></div>
        ${st.place === "free" && nb > free ? `<p class="im-w">Il manque ${S(nb - free, "place")} : le reste ira dans un casier « À ranger ».</p>` : ""}
        <h4 class="im-h">Les vins<span><button class="im-lk" data-all="${on.length === st.list.length ? 0 : 1}">${on.length === st.list.length ? "Tout décocher" : "Tout cocher"}</button></span></h4>
        ${dup ? `<p class="im-w">${S(dup, "vin")} déjà dans votre cave, décoché${dup > 1 ? "s" : ""} pour éviter les doublons. Si vous le${dup > 1 ? "s" : ""} cochez, les bouteilles s'ajoutent à la fiche existante.</p>` : ""}
        ${bad ? `<p class="im-w">${S(bad, "vin")} sans couleur : choisissez-la dans la liste, sinon ce sera rouge.</p>` : ""}
        ${st.list.map((w, i) => { const t = WINE_TYPES[w.type]; return `<div class="im-row${w.on ? "" : " off"}"><label><input type="checkbox" data-i="${i}" ${w.on ? "checked" : ""}>${this._miniOf({ ...w, type: w.type || "red", id: w.dup?.id }, 58)}
          <span class="rb-t"><b>${esc(w.name)}${w.vintage ? ` <span class="az-vint">${esc(w.vintage)}</span>` : ""}</b><span>${t ? `<em style="color:${inkOf(t)}">${t.label}</em>` : ""}${[w.appellation || w.region, w.size !== "75cl" ? w.size.replace(".", ",") : ""].filter(Boolean).map((x) => (t ? " · " : "") + esc(x)).join("")}</span><span>${w.dup ? "Déjà dans votre cave" : w.price_paid ? `Payé ${this._eur(w.price_paid)}` : w.price ? `Valeur ${this._eur(w.price)}` : "Sans prix"}</span></span><strong>${w.qty} ×</strong></label>
          ${w.type ? "" : `<select class="mm-input" data-ty="${i}" aria-label="Couleur de ${esc(w.name)}"><option value="">Couleur ?</option>${Object.entries(WINE_TYPES).map(([v, x]) => `<option value="${v}">${x.label}</option>`).join("")}</select>`}</div>`; }).join("")}`
        : `<p class="im-w">Aucun vin trouvé. Indiquez ci-dessus quelle colonne contient le nom du vin.</p>`}`;
      foot.innerHTML = `<button class="mm-btn mm-btn-ghost" id="im-back">Autre fichier</button><button class="mm-btn mm-btn-primary" id="im-go" ${nb ? "" : "disabled"}>${nb ? `Importer ${S(nb, "bouteille")}` : "Rien à importer"}</button>`;
      box.querySelector(".mm-body").scrollTop = top;
      this._fillPortraits(im);
      im.querySelector("#im-col").ontoggle = (e) => { st.open = e.target.open; };
      im.querySelectorAll("[data-f]").forEach((s) => { s.onchange = () => { if (s.value === "") delete d.map[s.dataset.f]; else d.map[s.dataset.f] = +s.value; read(); paint(); }; });
      im.querySelectorAll("[data-pl]").forEach((b) => { b.onclick = () => { st.place = b.dataset.pl; paint(); }; });
      im.querySelectorAll("[data-i]").forEach((c) => { c.onchange = () => { st.list[+c.dataset.i].on = c.checked; paint(); }; });
      im.querySelectorAll("[data-ty]").forEach((s) => { s.onchange = () => { st.list[+s.dataset.ty].type = s.value; paint(); }; });
      const a = im.querySelector("[data-all]"); if (a) a.onclick = () => { st.list.forEach((w) => { w.on = a.dataset.all === "1"; }); paint(); };
      foot.querySelector("#im-back").onclick = () => this._openModal("import");
      foot.querySelector("#im-go").onclick = async (e) => {
        e.target.disabled = true; e.target.textContent = "Import en cours...";
        const wines = on.map(({ dup, on: _o, paid, paidN, places, ...w }) => ({ ...w, type: w.type || "red", wine_id: dup?.id, comment: [...new Set(places)].slice(0, 3).join(", ") }));
        try { await this._hass.callService(DOMAIN, "import_wines", { wines, place: st.place, cellar_id: this._cellarId || undefined, source: d.source }); await this._refreshAfterWrite(); this._importDone(box, on.length, nb, st.place, free, wines); }
        catch (x) { this._showToast("error", "Erreur : " + (x.message || x)); e.target.disabled = false; e.target.textContent = "Réessayer"; }
      };
    };
    read(); paint();
  }
  _importDone(box, n, nb, place, free, wines) {
    const S = (k, a) => `${k.toLocaleString("fr-FR")} ${a}${k > 1 ? "s" : ""}`, miss = wines.filter((w) => !w.drink_until).length;
    box.querySelector("#im").innerHTML = `<div class="im-done"><b>${S(nb, "bouteille")} importée${nb > 1 ? "s" : ""}</b><span>${S(n, "vin")}, ${place === "rack" ? "dans le casier « À ranger »" : nb > free ? "dans vos places libres et le casier « À ranger »" : "dans vos places libres"}</span></div>
      ${miss ? `<p class="im-n">${S(miss, "vin")} sans date d'apogée. L'IA peut ${miss > 1 ? "les" : "le"} compléter, avec les arômes et les accords.</p><button class="mm-btn mm-btn-ghost rb-wide" id="im-ai">Compléter les fiches</button>` : ""}
      <button class="mm-btn mm-btn-ghost rb-wide" id="im-undo">Annuler cet import</button>`;
    box.querySelector("#im-foot").innerHTML = `<button class="mm-btn mm-btn-primary" id="im-end">Voir ma cave</button>`;
    box.querySelector(".mm-body").scrollTop = 0;
    box.querySelector("#im-end").onclick = () => this._closeModal();
    box.querySelector("#im-ai")?.addEventListener("click", () => this._callService("refresh_wines", { fill_missing: true }).then((k) => k && this._showToast("info", "Les fiches se complètent en arrière-plan")));
    box.querySelector("#im-undo").onclick = async () => { if (await this._callService("import_undo", {})) this._showToast("success", "Import annulé, votre cave est comme avant"); };
  }

  // ── Historique valeur cave ──────────────────────────────────────────────────

  _historyHTML() {
    const history = this._data?.cellar?.value_history || [];
    const last    = history[history.length - 1];
    return `
      <div class="mm-header">
        <span class="mm-title">📈 Valeur de la cave</span>
        <button class="mm-close" data-close>✕</button>
      </div>
      <div class="mm-body">
        ${history.length === 0 ? `
          <div style="text-align:center;padding:30px 0;color:var(--mm-muted,#555)">
            <div style="font-size:2.46em;margin-bottom:10px">📊</div>
            <div>Aucun historique enregistré.</div>
            <div style="font-size:0.85em;margin-top:6px">La valeur se relève toute seule à chaque changement dans la cave.</div>
          </div>` : `
          ${(() => {
            const v = last?.value || 0, c = last?.cost, d = v - (c || 0), e = (x) => Math.round(x).toLocaleString("fr-FR") + " €", S = (k) => k > 1 ? "s" : "";
            const m = this._data.wines.filter((w) => !w.price_paid && w.price > 0 && (w.slots || []).length).length;
            return `
          <div class="vl-top"><div><small>Valeur actuelle</small><b>${e(v)}</b></div>${c ? `<div class="vl-gain${d < 0 ? " vl-gain--down" : ""}"><small>${d < 0 ? "Moins-value" : "Plus-value"}</small><b>${d < 0 ? "−" : "+"}${e(Math.abs(d))}</b>${Math.abs(d) / c >= 0.005 ? `<i>${d < 0 ? "−" : "+"}${Math.round(Math.abs(d) / c * 100)} %</i>` : ""}</div>` : ""}</div>
          ${c ? `<div class="vl-leg"><span><i class="k1"></i>Valeur ${e(v)}</span><span><i class="k2"></i>Prix payé ${e(c)}</span></div>` : ""}
          ${m ? `<p class="vl-note">${c ? `${m} vin${S(m)} sans prix d'achat : compté${S(m)} à ${m > 1 ? "leur" : "sa"} valeur actuelle, sans effet sur la plus-value.` : "Indiquez ce que vous avez payé dans la fiche de chaque vin pour suivre la plus-value, ou partez des valeurs actuelles."}</p>
          <button class="mm-btn mm-btn-ghost rb-wide" id="hist-fill">${c ? `Reprendre ${m > 1 ? "leur" : "sa"} valeur comme prix d'achat` : "Reprendre les valeurs comme prix d'achat"}</button>` : ""}`;
          })()}
          <div id="hist-chart-wrap" class="vl-chart"></div>
          <div class="hist-table">
            ${[...history].reverse().slice(0, 12).map(h => `
              <div class="hist-row">
                <span class="hist-date">${h.date.split("-").reverse().join("/")}</span>
                <span class="hist-bottles">${h.bottles} 🍾</span>
                <span class="vl-cost">${h.cost ? "payé " + Math.round(h.cost).toLocaleString("fr-FR") + " €" : ""}</span>
                <span class="hist-price">${Math.round(h.value).toLocaleString("fr-FR")} €</span>
              </div>`).join("")}
          </div>`}
      </div>
      <div class="mm-footer">
        <button class="mm-btn mm-btn-ghost" data-close>Fermer</button>
        <button class="mm-btn mm-btn-primary" id="hist-snapshot">📸 Enregistrer la valeur</button>
      </div>`;
  }

  _bindHistory(box) {
    // Dessiner le graphique immédiatement (DOM pur, pas de timing)
    const wrap = box.querySelector("#hist-chart-wrap");
    if (wrap) this._renderChart(wrap, this._data?.cellar?.value_history || []);

    box.querySelector("#hist-fill")?.addEventListener("click", async () => {
      const m = this._data.wines.filter((w) => !w.price_paid && w.price > 0 && (w.slots || []).length);
      if (!(await this._confirm(`Recopier la valeur actuelle comme prix d'achat pour ${m.length} vin${m.length > 1 ? "s" : ""} ? Vous pourrez corriger chaque prix dans la fiche du vin.`))) return;
      if (await this._callService("fill_purchase_prices", { cellar_id: this._cellarId || undefined })) { this._showToast("success", "Prix d'achat complétés"); this._openModal("history"); }
    });
    box.querySelector("#hist-snapshot")?.addEventListener("click", async () => {
      const btn = box.querySelector("#hist-snapshot");
      btn.textContent = "⏳ Enregistrement...";
      btn.disabled = true;
      try {
        // Appel direct (sans fermer le modal) ; laisser le backend persister avant de relire
        await this._hass.callService(DOMAIN, "value_snapshot", {});
        await this._refreshAfterWrite();
        // Rafraîchir le contenu du modal en place
        box.innerHTML = this._historyHTML();
        this._bindHistory(box);
        box.querySelectorAll("[data-close]").forEach(b =>
          b.addEventListener("click", () => this._closeModal()));
        this._showToast("success", "Valeur enregistrée ✓");
        // _bindHistory s'occupe déjà du chart via le wrap

      } catch(err) {
        btn.textContent = "📸 Enregistrer la valeur";
        btn.disabled = false;
        this._showToast("error", "Erreur : " + (err.message || err));
      }
    });

  }



  _renderChart(wrap, history) {
    if (history.length < 2) { wrap.innerHTML = `<div class="acc-empty">La courbe apparaît au deuxième relevé.</div>`; return; }
    const W = wrap.clientWidth || 350, H = 230, L = 46, R = 12, T = 14, B = 28, t0 = +new Date(history[0].date), t1 = +new Date(history.at(-1).date);
    const hc = history.filter((h) => h.cost != null), all = history.flatMap((h) => [h.value, h.cost || 0]), top = Math.max(...all) * 1.06, st = [100, 200, 250, 500, 1000, 2000, 5000, 10000].find((k) => top / k <= 5) || 20000, hi = Math.ceil(top / st) * st;
    const x = (d) => L + (+new Date(d) - t0) / (t1 - t0 || 1) * (W - L - R), y = (v) => T + (1 - v / hi) * (H - T - B);
    // En escalier : la valeur ne bouge qu'au moment d'un relevé
    const pts = (l, k) => l.map((h, i) => i ? `H${x(h.date).toFixed(1)} V${y(h[k]).toFixed(1)}` : `M${x(h.date).toFixed(1)} ${y(h[k]).toFixed(1)}`).join(" ");
    const back = [...hc].reverse().map((h, i, a) => (i ? `H${x(h.date).toFixed(1)} ` : "") + (a[i + 1] ? `V${y(a[i + 1].cost).toFixed(1)}` : "")).join(" ");
    let g = ""; for (let v = 0; v <= hi; v += st) g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="vg"/><text x="${L - 7}" y="${y(v) + 4}" text-anchor="end">${v.toLocaleString("fr-FR")}</text>`;
    const mo = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."]; let mx = "", lastX = -99; const c = new Date(t0); c.setDate(1); c.setMonth(c.getMonth() + 1);
    for (; +c <= t1; c.setMonth(c.getMonth() + 1)) { const p = x(c); if (p - lastX > 46 && p < W - 20) { mx += `<text x="${p}" y="${H - 8}" text-anchor="middle">${mo[c.getMonth()]}</text>`; lastX = p; } }
    const z = history.at(-1);
    wrap.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="Valeur et prix payé">${g}${mx}
      ${hc.length ? `<path d="${pts(hc, "value")} V${y(hc.at(-1).cost).toFixed(1)} ${back} Z" class="va"/><path d="${pts(hc, "cost")}" class="vc"/>` : ""}<path d="${pts(history, "value")}" class="vv"/>
      ${hc.length ? `<circle cx="${x(hc.at(-1).date)}" cy="${y(hc.at(-1).cost)}" r="4" class="pc"/>` : ""}<circle cx="${x(z.date)}" cy="${y(z.value)}" r="4.5" class="pv0"/>
      <g class="vt" hidden><line y1="${T}" y2="${H - B}"/><circle r="4.5" class="pv0"/><circle r="4" class="pc"/></g></svg><div class="vtip" hidden></div>`;
    const tip = wrap.querySelector(".vtip"), gt = wrap.querySelector(".vt");
    const mv = (e) => { const r = wrap.getBoundingClientRect(), px = (e.clientX - r.left) / r.width * W; let h = history[0]; for (const k of history) if (Math.abs(x(k.date) - px) < Math.abs(x(h.date) - px)) h = k;
      const X = x(h.date), e2 = (v) => Math.round(v).toLocaleString("fr-FR") + " €"; gt.removeAttribute("hidden"); const [ln, c1, c2] = gt.children; ln.setAttribute("x1", X); ln.setAttribute("x2", X); c1.setAttribute("cx", X); c1.setAttribute("cy", y(h.value)); c2.setAttribute("cx", X); c2.setAttribute("cy", y(h.cost ?? h.value)); c2.style.display = h.cost == null ? "none" : "";
      tip.hidden = false; tip.innerHTML = `<b>${h.date.split("-").reverse().join("/")}</b><br>Valeur ${e2(h.value)}${h.cost == null ? "" : `<br>Payé ${e2(h.cost)}`}`; tip.style.left = Math.max(0, Math.min(r.width - 128, X / W * r.width - 64)) + "px"; };
    wrap.onpointermove = wrap.onpointerdown = mv;
  }

  _bindDetailButtons(box, wine) {

    // Badges d'emplacement cliquables : édition du format/commentaire de LA bouteille
    box.querySelectorAll(".mm-slot-badge--edit").forEach((el) =>
      el.addEventListener("click", () => {
        this._closeModal();
        this._openModal("slotedit", { wine, slotIdx: parseInt(el.dataset.slotIdx) || 0 });
      })
    );

    // Retirer : v7.1.7 — une seule bouteille OU tout le vin. Avant, ce bouton
    // supprimait toujours TOUS les exemplaires (un vin = une fiche + N
    // emplacements) : impossible de retirer une bouteille sans la marquer bue.
    box.querySelector("#det-remove")?.addEventListener("click", async () => {
      const cnt = wine.slots?.length || 0;
      if (cnt > 1) {
        this._closeModal();
        this._openModal("removepick", { wine });   // choix de l'emplacement
        return;
      }
      if (await this._confirm(`Retirer "${wine.name}" de la cave ?`)) {
        this._selected = null;
        await this._callService("remove_wine", { wine_id: wine.id });
      }
    });

    // Modifier les infos du vin
    box.querySelector("#det-edit")?.addEventListener("click", () => {
      this._closeModal();
      this._openModal("bottle", { wine });
    });

    // Ajouter un emplacement
    box.querySelector("#det-dup")?.addEventListener("click", () => {
      this._closeModal();
      this._openModal("duplicate", { wine });
    });

    // J'ai bu cette bouteille
    box.querySelector("#det-drink")?.addEventListener("click", () => {
      this._closeModal();
      this._openModal("drink", { wine });
    });

    // Vendre / Offrir
    box.querySelector("#det-release")?.addEventListener("click", () => {
      this._closeModal();
      this._openModal("release", { wine });
    });

    // Estimer le prix
    box.querySelector("#det-rebuy")?.addEventListener("click", async () => {
      if (this._rebuyOf(wine)) return this._openModal("rebuy");
      if (await this._callService("rebuy_add", { ...this._rebuyFields(wine), qty: 1 })) this._showToast("success", "Ajouté à votre liste « À racheter »");
    });
    box.querySelector("#det-price")?.addEventListener("click", async () => {
      const btn   = box.querySelector("#det-price");
      const query = [wine.name, wine.vintage, wine.appellation].filter(Boolean).join(" ");
      if (!query) { this._showToast("warning", "Nom du vin manquant."); return; }

      btn.textContent = "⏳ Recherche...";
      btn.disabled    = true;

      const resp = await this._estimatePrice(query);

      if (resp.error || !resp.price) {
        btn.textContent = "💰 Prix";
        btn.disabled    = false;
        this._showToast("warning",
          resp.error === "invalid_key"
            ? "🔑 Clé Gemini requise pour estimer le prix."
            : resp.price === 0
              ? "Prix introuvable pour ce vin."
              : "Estimation impossible, réessayez."
        );
        return;
      }

      btn.textContent = `✅ ${resp.price} €`;

      // Mettre à jour la fiche prix affiché
      const priceEl = box.querySelector(".det-price-display");
      if (priceEl) priceEl.textContent = resp.price + " €";

      // Enregistrer après 1.5s
      setTimeout(async () => {
        await this._callService("update_wine", { wine_id: wine.id, price: resp.price });
        btn.textContent = "💰 Prix";
        btn.disabled    = false;
        this._showToast("success", `Prix mis à jour : ${resp.price} €`);
      }, 1500);
    });
  }

  // ── Rendu principal ───────────────────────────────────────────────────────────

  _fontCSS() {
    const ff = this._fontSans || "'Inter', sans-serif";
    const fs = (this._fsBase || 13) + 'px';
    return `<style>:host{font-family:${ff};font-size:${fs}}</style>`;
  }

  // card_mod-friendly : on écrit le contenu dans un conteneur stable (#mm-root) au
  // lieu d'écraser tout le shadowRoot. Les <style> injectés par card_mod sont des
  // FRÈRES de #mm-root → ils survivent à chaque re-rendu (plus de flash de style).
  _writeRoot(html) {
    let root = this.shadowRoot.getElementById("mm-root");
    if (!root) {
      root = document.createElement("div");
      root.id = "mm-root";
      this.shadowRoot.appendChild(root);
    }
    root.innerHTML = html;
  }

  _renderLoading() {
    this._writeRoot(CARD_CSS + this._fontCSS() + `
      <div class="card">
        <div class="loading-state"><div class="loading-glass">${GLASS_SVG}</div></div>
      </div>`);
  }

  _render() {
    this._hideBottlePanel();   // éviter un panneau orphelin après reconstruction du DOM
    this._bulkPrune();
    const data   = this._data || DEFAULT_DATA();
    const racks = data.cellar?.racks || [];
    const wines  = data.wines || [];
    this._writeRoot(CARD_CSS + this._fontCSS() + `
      <div class="card${this._bulkMode ? " card--bulk" : ""}">
        ${this._renderHeader(data, wines)}
        <div class="cellar">
          ${this._view === "map"
            ? this._renderMapStage()
            : racks.length === 0
            ? this._renderEmpty()
            : (this._view === "3d"
                ? `<div class="view3d-stage" id="view3d-stage"></div>`
                : (() => {
                    const maxCols = Math.max(...racks.map(f => f.columns || 8), 1);
                    return racks.map((f, i) => this._renderRack(f, wines, i, maxCols)).join("");
                  })())}
        </div>
        <div id="bulk-bar-zone">${this._renderBulkBarHTML()}</div>
      </div>`);
    this._bindCardListeners(data, wines);
    this._renderVersionBanner();
    if (this._view === "3d") this._mount3D(); else { this._openShelf = null; this._unmount3D(); }
  }

  // ── Carte et serveur de versions différentes (v7.6.2) ───────────────────────
  // Après une mise à jour, deux pièges : l'app garde l'ancienne carte en cache
  // (fafane84 n'a pas vu la 7.6.0), ou Home Assistant n'a pas encore été
  // redémarré et l'ancien serveur tourne toujours. Les deux se lisent ici.
  _versionGap() {
    if (!this._data || this._serverVersion === undefined) return null;
    const card = MILLESIME_CARD_VERSION, srv = this._serverVersion;
    if (srv === card) return null;
    const num = (v) => String(v || "0").split(".").map((x) => parseInt(x, 10) || 0);
    const cmp = (a, b) => { const x = num(a), y = num(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
    // Serveur muet (7.6.1 ou avant) ou plus ancien : il reste à redémarrer.
    if (!srv || cmp(srv, card) < 0) return { kind: "restart", card, srv };
    return { kind: "reload", card, srv };
  }

  _renderVersionBanner() {
    const gap = this._versionGap();
    const root = this.shadowRoot?.querySelector(".card");
    if (!gap || !root || this._versionBannerClosed === `${gap.kind}:${gap.srv}`) return;
    const div = document.createElement("div");
    div.className = "mm-ver-banner";
    div.setAttribute("role", "status");
    div.innerHTML = gap.kind === "reload"
      ? `<span>🔄 Millésime ${esc(gap.srv)} est installé, mais cet écran affiche encore la ${esc(gap.card)}. Rechargez la page (sur l'app mobile : vider le cache du frontend).</span>
         <button class="mm-ver-btn" data-ver-reload>Recharger</button><button class="mm-ver-x" data-ver-close title="Masquer">✕</button>`
      : `<span>⚙️ Millésime ${esc(gap.card)} est installé : redémarrez Home Assistant pour terminer la mise à jour${gap.srv ? ` (le serveur tourne encore en ${esc(gap.srv)})` : ""}.</span>
         <button class="mm-ver-x" data-ver-close title="Masquer">✕</button>`;
    root.prepend(div);
    div.querySelector("[data-ver-reload]")?.addEventListener("click", () => { try { location.reload(); } catch (e) {} });
    div.querySelector("[data-ver-close]")?.addEventListener("click", () => {
      this._versionBannerClosed = `${gap.kind}:${gap.srv}`;
      div.remove();
    });
  }

  // Chiffres de l'en-tête
  _hdrCounts(data, wines) {
    const racks = data.cellar?.racks || [];
    const n = (w) => w.slots?.length || 0;
    const bottles = wines.reduce((t, w) => t + n(w), 0);
    const seats = racks.reduce((t, r) => t + this._rackGeom(r).total, 0);
    return {
      bottles, racks: racks.length,
      value: wines.reduce((t, w) => t + (w.price || 0) * n(w), 0),
      // Bouteilles dans leur fenêtre, ou qui l'ont dépassée
      ready: wines.reduce((t, w) => t + (["now", "past"].includes(this._apogeeState(w)) ? n(w) : 0), 0),
      free: Math.max(0, seats - bottles),
      rebuy: (data.rebuy || []).reduce((a, r) => a + r.qty, 0),
      pending: (data.tasting_log || []).filter((e) => e.pending_review === true).length,
    };
  }

  // Une case de l'en-tête (aussi utilisée par l'aperçu de la personnalisation)
  _hdrTileHTML(key, counts, attrs) {
    const t = HDR_TILES[key];
    if (!t) return "";
    const on = (key === "map" && this._view === "map") || (key === "bulk" && this._bulkMode);
    const dot = key === "journal" && counts.pending ? `<i class="h2-dot">${counts.pending}</i>` : "";
    return `<button type="button" class="h2-stat${t.num ? "" : " h2-stat--ico"}${on ? " on" : ""}" ${attrs} title="${esc(t.name)}">
      <b>${t.num ? t.num(counts) : t.icon}</b><span>${t.label}</span>${dot}</button>`;
  }

  // v8.0.0 — Ligne 1 : la cave, ses capteurs, le menu ⋯.
  //          Ligne 2 : trois cases au choix ; ligne 3, sur la même grille : Chercher, Sommelier (que boire / quoi acheter), Ajouter.
  _renderHeader(data, wines) {
    const c = this._hdrCounts(data, wines);
    const onMap = this._view === "map";
    const occ = EVENT_TYPES.find((e) => e.v && e.v === this._occasionFilter);
    const lit = this._selected || this._searchHits || occ;
    const ico = (d) => `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" aria-hidden="true">${d}</svg>`;
    const plus = ico('<path d="M12 5v14M5 12h14"/>');
    const first = onMap
      ? `<button class="h2-act" data-act="map">${ico('<path d="M14.5 5l-7 7 7 7"/>')}Ma cave</button>`
      : lit
      ? `<button class="h2-act h2-act--lit" data-act="clear" title="Afficher de nouveau toutes les bouteilles">${ico('<path d="M6 6l12 12M18 6L6 18"/>')}Tout voir</button>`
      : `<button class="h2-act" data-act="search" title="Rechercher un vin">${ico('<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5l5 5"/>')}Chercher</button>`;
    const tx = this._envTexts(), env = [];
    if (data.cellar?.temp_entity)  env.push(`<button class="h2-env" id="env-temp" data-act="temp" title="Température"><span class="env-value">${esc(tx.temp)}</span></button>`);
    if (data.cellar?.humid_entity) env.push(`<button class="h2-env" id="env-humid" data-act="humid" title="Hygrométrie"><span class="env-value">${esc(tx.humid)}</span></button>`);
    const item = (act, icon, label, note = "") => `<button class="h2-mi" data-act="${act}"><span aria-hidden="true">${icon}</span>${label}${note ? `<b>${note}</b>` : ""}</button>`;
    const hidden = Object.keys(HDR_TILES).filter((k) => HDR_TILES[k].menu && !this._hdrTiles.includes(k) && !(onMap && k === "map"));
    const pendingHidden = c.pending > 0 && hidden.includes("journal");

    return `
      <div class="header">
        <div class="h2-top">
          <div class="h2-name"><span class="header-glass">${GLASS_SVG}</span>
            ${(data.cellars?.length || 0) > 1 && !this._config?.cellar_id
              ? `<select class="cellar-select" id="sel-cellar" title="Changer de cave">
                  ${data.cellars.map(x =>
                    `<option value="${esc(x.id)}" ${x.id === this._cellarId ? "selected" : ""}>${esc(x.name || "Cave")}</option>`).join("")}
                </select>`
              : `<div class="header-name">${esc(data.cellar?.name || "Millésime")}</div>`}</div>
          ${env.length ? `<div class="h2-envs">${env.join("")}</div>` : ""}
          <div class="add-wrap h2-more">
            <button class="h2-dots" data-menu="more" aria-label="Plus d'actions" aria-haspopup="true">
              <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2.1"/><circle cx="12" cy="12" r="2.1"/><circle cx="19" cy="12" r="2.1"/></svg>
              ${pendingHidden ? `<i class="h2-dot">${c.pending}</i>` : ""}</button>
            <div class="add-menu h2-menu" data-menu-of="more" hidden>
              ${hidden.map((k) => item(k, HDR_TILES[k].icon, HDR_TILES[k].menu, k === "journal" && c.pending ? `${c.pending} à noter` : k === "rebuy" && c.rebuy ? c.rebuy : "")).join("")}
              ${item("options", "⚙️", "Options")}
            </div>
          </div>
        </div>
        ${this._hdrTiles.some(Boolean) ? `<div class="h2-row h2-stats">${this._hdrTiles.map((k) => this._hdrTileHTML(k, c, `data-act="${k}"`) || "<i></i>").join("")}</div>` : ""}
        <div class="h2-row h2-acts">
          ${first}
          <button class="h2-act h2-act--wine" data-act="sommelier" title="${occ ? `Occasion affichée : ${esc(occ.l)}` : "Que boire, quoi acheter"}">${hdrIconSVG(this._hdrIcon)}Sommelier</button>
          ${this._racksLocked() && data.cellar?.racks?.length
            // Casiers verrouillés : il ne reste qu'un choix, le bouton y va tout droit.
            // Une cave sans casier garde le menu, sinon on ne pourrait rien y ranger.
            ? `<button class="h2-act" data-act="add-bottle" title="Ajouter un vin">${plus}Ajouter</button>`
            : `<div class="add-wrap">
            <button class="h2-act" data-menu="add" aria-haspopup="true" title="Ajouter un vin ou un casier">${plus}Ajouter</button>
            <div class="add-menu" data-menu-of="add" hidden>
              ${item("add-bottle", "🍷", "Un vin")}
              ${item("add-rack", "🗄️", "Un casier")}
            </div>
          </div>`}
        </div>
      </div>
      <div id="refresh-progress-zone"></div>`;
  }

  // Toutes les actions de l'en-tête (cases, boutons et menus) passent par ici
  _headerAct(act) {
    const cellar = this._data?.cellar || {};
    switch (act) {
      case "bottles": return this._openModal("bottlelist");
      case "racks":
      case "free":    return this._openModal("racklist");
      case "value":   return this._openModal("history");
      case "ready":   this._somMode = "open"; this._filterTab = "apogee"; return this._openModal("sommelier");
      case "journal": return this._openModal("journal");
      case "rebuy":   return this._openModal("rebuy");
      case "map":     return this._toggleMap();
      case "bulk":
        if (this._view === "map") this._toggleMap();
        this._openShelf = null;          // on choisit dans toute la cave, clayettes fermées
        this._toggleBulkMode();
        return this._render();
      case "temp":    return this._openModal("envhistory", { entity: cellar.temp_entity, kind: "temperature" });
      case "humid":   return this._openModal("envhistory", { entity: cellar.humid_entity, kind: "humidity" });
      case "options":
      case "sommelier": return this._openModal(act);
      case "clear":   return this._clearHighlight();
      case "search":
        this._openModal("search");
        // Dans le geste même : iOS n'ouvre le clavier que si le focus suit le toucher
        this._modal?.querySelector("#gsearch-query")?.focus();
        return;
      case "add-rack":  return this._openModal("rack");
      case "add-bottle":
        if (!cellar.racks?.length) return this._showToast("error", "Créez d'abord un casier !");
        return this._openModal("bottle");
    }
  }

  // Carte des vins : bascule, et revient à la vue d'où l'on vient.
  // Non mémorisée dans localStorage : c'est une exploration, pas un mode
  // d'affichage quotidien — on retrouve sa cave au rechargement.
  _toggleMap() {
    if (this._view === "map") {
      this._view = this._viewBeforeMap || "2d";
    } else {
      if (this._bulkMode) this._toggleBulkMode(false);
      this._viewBeforeMap = this._view;
      this._view = "map";
      this._mapLevel = "world";
      this._mapEnsureGeo();
    }
    this._render();
  }

  // ── Fenêtre Options (modal dédié, remplace l'ancien menu repliable) ──
  _optionsHTML() {
    const labelSel = `
      <div class="seg3" id="seg-labelmode" role="group" aria-label="Repères 3D">
        ${[["plate", "🏷️", "Étiquette"], ["bubble", "🔵", "Bulle"], ["both", "⊕", "Les deux"]]
          .map(([v, icon, lbl]) =>
            `<button type="button" class="seg3-btn ${this._labelMode === v ? "active" : ""}" data-mode="${v}" title="${lbl}">${icon}<span class="seg3-lbl">${lbl}</span></button>`)
          .join("")}
      </div>`;
    const cellarName = esc(this._data?.cellar?.name || "Millésime");
    return `
      <div class="mm-header">
        <span class="mm-title">⚙️ Options</span>
        <button class="mm-close" data-close>✕</button>
      </div>
      <div class="mm-body">
        <div class="mm-opt-list">
          <!-- v7.0.2 : ACTIONS cliquables d'abord, RÉGLAGES à choix ensuite -->
          <button class="mm-opt-item" id="btn-refresh">
            <span class="mm-opt-emoji">♻️</span>
            <span class="mm-opt-txt"><b>Compléter les fiches</b><small>Fusionne les doublons puis remplit les champs vides via l'IA</small></span>
          </button>
          <button class="mm-opt-item" id="btn-custom">
            <span class="mm-opt-emoji">🎨</span>
            <span class="mm-opt-txt"><b>Personnalisation</b><small>Les 3 cases de l'en-tête et l'icône du Sommelier</small></span>
          </button>
          <button class="mm-opt-item" id="btn-racks">
            <span class="mm-opt-emoji">🗄️</span>
            <span class="mm-opt-txt"><b>Casiers</b><small>Ordre du haut vers le bas, et réglages de chaque casier</small></span>
          </button>
          <button class="mm-opt-item" id="btn-cellars">
            <span class="mm-opt-emoji">🏰</span>
            <span class="mm-opt-txt"><b>Gérer les caves</b><small>Ajouter, renommer ou supprimer des caves</small></span>
          </button>
          <button class="mm-opt-item" id="btn-sensors">
            <span class="mm-opt-emoji">🌡️</span>
            <span class="mm-opt-txt"><b>Capteurs T° / humidité</b><small>Associer les sondes de « ${cellarName} »</small></span>
          </button>
          <button class="mm-opt-item" id="btn-import">
            <span class="mm-opt-emoji">📥</span>
            <span class="mm-opt-txt"><b>Importer des données</b><small>CellarTracker, Vivino, Excel, CSV ou Vinotag</small></span>
          </button>
          <div class="mm-opt-item mm-opt-static">
            <div class="mm-opt-row">
              <span class="mm-opt-emoji">👁️</span>
              <span class="mm-opt-txt"><b>Mode d'affichage</b><small>Rendu de la cave sur la carte (mémorisé sur cet appareil)</small></span>
            </div>
            <div class="seg3" id="seg-viewmode" role="group" aria-label="Mode d'affichage">
              ${[["2d", "▦", "Bouteilles"], ["dot", "⠿", "Pastilles"], ["3d", "🧊", "3D"]]
                .map(([v, icon, lbl]) =>
                  `<button type="button" class="seg3-btn ${this._view === v ? "active" : ""}" data-mode="${v}" title="${lbl}">${icon}<span class="seg3-lbl">${lbl}</span></button>`)
                .join("")}
            </div>
            <!-- v7.0.2 : espacement des clayettes — déplié UNIQUEMENT en vue 3D,
                 appliqué en direct sur la scène, mémorisé par appareil -->
            <div class="opt-gap ${this._view === "3d" ? "" : "opt-gap--hidden"}" id="opt-gap">
              <div class="opt-gap-head">
                <span>↕️ Espacement des clayettes</span>
                <b id="opt-gap-val">${this._shelfGapPct()} %</b>
              </div>
              <input type="range" id="opt-gap-range" min="60" max="180" step="5" value="${this._shelfGapPct()}" aria-label="Espacement des clayettes">
              <small class="opt-gap-hint">Appliqué en direct · mémorisé sur cet appareil</small>
              <div class="opt-gap-head opt-anim-head"><span>↔️ Clayettes coulissantes</span></div>
              <div class="seg3" id="seg-shelfanim" role="group" aria-label="Clayettes coulissantes">
                ${[["slow", "Lentes"], ["fast", "Rapides"], ["off", "Désactivées"]].map(([v, lbl]) =>
                  `<button type="button" class="seg3-btn ${this._shelfAnim === v ? "active" : ""}" data-mode="${v}"><span class="seg3-lbl">${lbl}</span></button>`).join("")}
              </div>
              <small class="opt-gap-hint">Touchez une clayette ou une bouteille : elle avance vers vous · mémorisé sur cet appareil</small>
            </div>
          </div>
          <div class="mm-opt-item mm-opt-static">
            <div class="mm-opt-row">
              <span class="mm-opt-emoji">🧊</span>
              <span class="mm-opt-txt"><b>Repères 3D</b><small>Affichage des noms sur les casiers en vue 3D</small></span>
            </div>
            ${labelSel}
          </div>
          <div class="mm-opt-item mm-opt-static">
            <div class="mm-opt-row">
              <span class="mm-opt-emoji">🌸</span>
              <span class="mm-opt-txt"><b>Profil aromatique</b><small>Type de graphique dans la fiche du vin</small></span>
            </div>
            <div class="seg3" id="seg-aromamode">
              <button type="button" class="seg3-btn ${this._aromaMode === "radar" ? "active" : ""}" data-mode="radar">🕸️<span class="seg3-lbl">Radar</span></button>
              <button type="button" class="seg3-btn ${this._aromaMode === "bars" ? "active" : ""}" data-mode="bars">📊<span class="seg3-lbl">Barres</span></button>
            </div>
          </div>
          <div class="mm-opt-item mm-opt-static">
            <div class="mm-opt-row">
              <span class="mm-opt-emoji">✨</span>
              <span class="mm-opt-txt"><b>IA automatique dans les accords</b><small>Affine chaque recherche d'accord via Gemini, sans bouton</small></span>
            </div>
            <div class="seg3" id="seg-autoai">
              <button type="button" class="seg3-btn ${this._autoAI ? "active" : ""}" data-mode="on">✓<span class="seg3-lbl">Activée</span></button>
              <button type="button" class="seg3-btn ${!this._autoAI ? "active" : ""}" data-mode="off">✕<span class="seg3-lbl">Désactivée</span></button>
            </div>
          </div>
          <div class="mm-opt-item mm-opt-static">
            <div class="mm-opt-row">
              <span class="mm-opt-emoji">\u{1F512}</span>
              <span class="mm-opt-txt"><b>Édition des casiers</b><small>Masque Modifier / Déplacer / Supprimer sur la cave (mémorisé pour votre compte Home Assistant, sur tous vos appareils)</small></span>
            </div>
            <div class="seg3" id="seg-racklock" role="group" aria-label="Édition des casiers">
              <button type="button" class="seg3-btn ${!this._rackLock ? "active" : ""}" data-mode="off">\u{1F513}<span class="seg3-lbl">Déverrouillée</span></button>
              <button type="button" class="seg3-btn ${this._rackLock ? "active" : ""}" data-mode="on">\u{1F512}<span class="seg3-lbl">Verrouillée</span></button>
            </div>
          </div>
          <div class="mm-opt-tokens" id="opt-tokens">Consommation IA du jour : chargement…</div>
          <div class="mm-opt-version">Millésime ${esc(MILLESIME_CARD_VERSION)}${
            this._serverVersion && this._serverVersion !== MILLESIME_CARD_VERSION
              ? ` · serveur ${esc(this._serverVersion)}` : this._serverVersion === null ? " · serveur à redémarrer" : ""}</div>
        </div>
      </div>`;
  }

  // Espacement des clayettes en % (v7.0.2) — 100 = espacement historique
  _shelfGapPct() {
    if (this._shelfGap == null) {
      let v = 100;
      try { v = parseInt(localStorage.getItem("millesime-shelf-gap")) || 100; } catch (e) {}
      this._shelfGap = Math.max(60, Math.min(180, v));
    }
    return this._shelfGap;
  }

  // ── Personnalisation (v8.0.0) : les 3 cases de l'en-tête et l'icône du Sommelier ──
  _customHTML() {
    return `
      <div class="mm-header">
        <span class="mm-title">Personnalisation</span>
        <button class="mm-close" data-close>✕</button>
      </div>
      <div class="mm-body">
        <div class="cz-l">Les 3 cases de l'en-tête</div>
        <div class="cz-hint">Touchez une case, puis ce que vous voulez y mettre.</div>
        <div class="cz-slots" id="cz-slots"></div>
        <div class="cz-grid" id="cz-grid"></div>
        <div class="cz-hint">Ce que vous n'affichez pas reste dans le menu ⋯.</div>
        <div class="cz-l">L'icône du Sommelier</div>
        <div class="ico-choices" id="cz-icons">
          ${HDR_ICONS.map(([name, lbl]) => `
            <button type="button" class="ico-choice ${this._hdrIcon === name ? "sel" : ""}" data-ico="${name}">
              <span class="ico-check">✓</span>${hdrIconSVG(name, 27)}<span class="ico-lbl">${lbl}</span></button>`).join("")}
        </div>
        <div class="cz-hint">Mémorisé pour votre compte Home Assistant, sur tous vos appareils. Icônes : game-icons.net (Delapouite &amp; Lorc), licence CC BY 3.0.</div>
      </div>`;
  }

  _bindCustomModal(box) {
    const slots = box.querySelector("#cz-slots"), grid = box.querySelector("#cz-grid");
    let cur = 0;                                          // case en cours de réglage
    const counts = this._hdrCounts(this._data || DEFAULT_DATA(), this._data?.wines || []);
    const save = (patch) => {
      this._setHeaderLocal(patch);                        // la carte change derrière la fenêtre
      this._saveUserPrefs({ header: { tiles: this._hdrTiles, icon: this._hdrIcon } });
    };
    const paint = () => {
      slots.innerHTML = this._hdrTiles.map((k, i) => {
        const at = `data-slot="${i}" aria-pressed="${i === cur}"`;
        return this._hdrTileHTML(k, counts, at) || `<button type="button" class="h2-stat" ${at} title="Case vide"><b>—</b><span>vide</span></button>`;
      }).join("");
      const used = this._hdrTiles;
      grid.innerHTML = [...Object.keys(HDR_TILES), ""].map((k) => {
        const at = k ? used.indexOf(k) : -1, t = HDR_TILES[k];
        const sel = used[cur] === k;
        return `<button type="button" class="cz-opt ${sel ? "sel" : ""}" data-key="${k}">
          <span aria-hidden="true">${t ? t.icon : "∅"}</span>${t ? t.name : "Rien"}${at >= 0 ? `<b>${at + 1}</b>` : ""}</button>`;
      }).join("");
    };
    slots.addEventListener("click", (e) => {
      const b = e.target.closest("[data-slot]"); if (!b) return;
      cur = +b.dataset.slot; paint();
    });
    grid.addEventListener("click", (e) => {
      const b = e.target.closest("[data-key]"); if (!b) return;
      const k = b.dataset.key, tiles = [...this._hdrTiles], at = k ? tiles.indexOf(k) : -1;
      if (at >= 0) tiles[at] = tiles[cur];                // déjà affichée ailleurs : on échange
      tiles[cur] = k;
      save({ tiles }); paint();
    });
    box.querySelector("#cz-icons").addEventListener("click", (e) => {
      const b = e.target.closest("[data-ico]"); if (!b) return;
      save({ icon: b.dataset.ico });
      box.querySelectorAll(".ico-choice").forEach(x => x.classList.toggle("sel", x === b));
    });
    paint();
  }

  _bindOptionsModal(box) {
    // Mode d'affichage (v7.0.1 : déplacé depuis le header)
    box.querySelectorAll("#seg-viewmode .seg3-btn").forEach((btn) =>
      btn.addEventListener("click", () => {
        this._viewTouched = true;
        this._view = btn.dataset.mode;
        try { localStorage.setItem("millesime-view", this._view); } catch (err) {}
        box.querySelectorAll("#seg-viewmode .seg3-btn").forEach(b => b.classList.toggle("active", b === btn));
        // v7.0.2 : le réglage d'espacement n'a de sens qu'en 3D
        box.querySelector("#opt-gap")?.classList.toggle("opt-gap--hidden", this._view !== "3d");
        this._render();   // la carte derrière la fenêtre bascule immédiatement
      })
    );
    // v7.0.2 : espacement des clayettes — libellé en direct pendant le glissé,
    // application (re-rendu 3D) au relâchement pour rester fluide sur iPhone
    const gapRange = box.querySelector("#opt-gap-range");
    gapRange?.addEventListener("input", () => {
      const el = box.querySelector("#opt-gap-val");
      if (el) el.textContent = `${gapRange.value} %`;
    });
    gapRange?.addEventListener("change", () => {
      this._shelfGap = Math.max(60, Math.min(180, parseInt(gapRange.value) || 100));
      try { localStorage.setItem("millesime-shelf-gap", String(this._shelfGap)); } catch (err) {}
      if (this._view === "3d") this._render();
    });
    box.querySelectorAll("#seg-shelfanim .seg3-btn").forEach((btn) =>
      btn.addEventListener("click", () => {
        if (this._shelfAnim === btn.dataset.mode) return;
        this._shelfAnim = btn.dataset.mode;
        this._openShelf = null;
        try { localStorage.setItem("millesime-shelf-anim", this._shelfAnim); } catch (e) {}
        box.querySelectorAll("#seg-shelfanim .seg3-btn").forEach(b => b.classList.toggle("active", b === btn));
        this._render();
      }));
    box.querySelectorAll("#seg-aromamode .seg3-btn").forEach((btn) =>
      btn.addEventListener("click", () => {
        this._aromaMode = btn.dataset.mode;
        try { localStorage.setItem("millesime-aroma-mode", this._aromaMode); } catch (err) {}
        box.querySelectorAll("#seg-aromamode .seg3-btn").forEach(b => b.classList.toggle("active", b === btn));
      })
    );
    box.querySelectorAll("#seg-racklock .seg3-btn").forEach((btn) =>
      btn.addEventListener("click", () => {
        this._rackLock = btn.dataset.mode === "on";
        try { localStorage.setItem("millesime-rack-lock", this._rackLock ? "1" : "0"); } catch (err) {}
        this._saveUserPrefs({ rack_lock: this._rackLock });   // v7.6.1 : suit le compte HA
        box.querySelectorAll("#seg-racklock .seg3-btn").forEach(b => b.classList.toggle("active", b === btn));
        // La cave est derrière la fenêtre d'options : on la redessine tout de
        // suite pour que l'effet soit visible sans refermer puis rouvrir.
        this._render();
      })
    );
    box.querySelectorAll("#seg-autoai .seg3-btn").forEach((btn) =>
      btn.addEventListener("click", () => {
        this._autoAI = btn.dataset.mode === "on";
        try { localStorage.setItem("millesime-auto-ai", this._autoAI ? "1" : "0"); } catch (err) {}
        box.querySelectorAll("#seg-autoai .seg3-btn").forEach(b => b.classList.toggle("active", b === btn));
      })
    );
    // Compteur de tokens du jour (remis à zéro à minuit côté backend).
    // v7.0.1 : barre de progression contre le budget quotidien estimé du
    // free tier Gemini (GEMINI_FREE_TIER_DAILY_BUDGET), % affiché SUR la barre.
    (async () => {
      const el = box.querySelector("#opt-tokens");
      if (!el) return;
      try {
        const r = await this._hass.connection.sendMessagePromise({ type: "millesime/ai_usage" });
        const u = r?.usage || {};
        const total = (u.prompt || 0) + (u.output || 0);
        const pct = Math.min(100, Math.round((total / GEMINI_FREE_TIER_DAILY_BUDGET) * 100));
        const warn = pct >= 80;
        el.innerHTML = `
          <div class="mm-tokbar-label">Consommation IA du jour :
            <b>${total.toLocaleString("fr-FR")}</b> / ~${GEMINI_FREE_TIER_DAILY_BUDGET.toLocaleString("fr-FR")} tokens
            ${total ? `(${(u.prompt || 0).toLocaleString("fr-FR")} envoyés · ${(u.output || 0).toLocaleString("fr-FR")} reçus · ${u.calls || 0} appels)` : "(aucune requête pour l'instant)"}
          </div>
          <div class="mm-tokbar-track">
            <div class="mm-tokbar-fill ${warn ? "mm-tokbar-fill--warn" : ""}" style="width:${Math.max(pct, 2)}%"></div>
            <span class="mm-tokbar-pct">${pct} %</span>
          </div>
          <div class="mm-tokbar-hint">Budget estimé du free tier Gemini (≈ 250 requêtes/j) — remis à zéro chaque nuit, quotas Google susceptibles de changer.</div>`;
      } catch (e) { el.textContent = "Consommation IA du jour : indisponible"; }
    })();
    box.querySelectorAll("#seg-labelmode .seg3-btn").forEach((btn) =>
      btn.addEventListener("click", () => {
        this._labelMode = btn.dataset.mode;
        try { localStorage.setItem("millesime-labelmode", this._labelMode); } catch (err) {}
        box.querySelectorAll("#seg-labelmode .seg3-btn").forEach(b => b.classList.toggle("active", b === btn));
        if (this._view === "3d") this._render();
      })
    );
    box.querySelector("#btn-import")?.addEventListener("click", () => this._openModal("import"));
    box.querySelector("#btn-refresh")?.addEventListener("click", async () => {
      const res = await this._confirm(
        "Rafraîchir toutes les fiches ? Les doublons (même nom, millésime, type) seront " +
        "fusionnés avec regroupement des emplacements, puis les champs vides seront " +
        "complétés via Gemini. Les données saisies ne sont jamais écrasées — sauf si l'une " +
        "des options ci-dessous est cochée. " +
        "L'opération peut prendre plusieurs minutes selon le nombre de vins.",
        {
          checkbox: "💰 Mettre à jour les prix (prix moyen constaté par Gemini)",
          checkboxes: [{
            key: "tighten_apogee",
            label: "📐 Resserrer les fenêtres d'apogée trop larges (> 12 ans d'écart)",
          }, {
            key: "update_geo",
            label: "📍 Compléter les coordonnées des châteaux (pour la carte)",
          }, {
            key: "include_tasting",
            label: "🍷 Compléter aussi les vins déjà bus (pays, accords… jamais le prix)",
          }],
        }
      );
      if (!res) return;
      this._showToast("info", "Rafraîchissement lancé — suivez la progression sous l'en-tête…");
      await this._callService("refresh_wines", {
        update_prices: !!res.checked,
        tighten_apogee: !!res.tighten_apogee,
        update_geo: !!res.update_geo,
        include_tasting: !!res.include_tasting,
      });
    });
    box.querySelector("#btn-cellars")?.addEventListener("click", () => this._openModal("cellars"));
    box.querySelector("#btn-racks")?.addEventListener("click", () => this._openModal("racks"));
    box.querySelector("#btn-custom")?.addEventListener("click", () => this._openModal("custom"));   // v7.1.0
    box.querySelector("#btn-sensors")?.addEventListener("click", () => this._openModal("sensors"));
  }

  // Compresse une image (File ou data URL) : redimensionne à ~600px max,
  // JPEG qualité 0.7 → ~40-80 Ko, pour ne pas alourdir le stockage HA.
  // ── Repli caméra via getUserMedia (Android, issue #7) ────────────────────────
  // Sur certains appareils Android, la WebView ouvre la galerie même avec un
  // input statique portant l'attribut capture. v7.0.1 : getUserMedia est tenté
  // sur TOUS les appareils qui l'exposent (plus seulement Android) — c'est le
  // seul chemin qui garantit l'appareil photo. L'API n'existe qu'en contexte
  // sécurisé (HTTPS / app compagnon en URL externe / localhost) : en HTTP
  // local, on prévient explicitement l'utilisateur avant le repli galerie.
  // Explique POURQUOI la galerie risque de s'ouvrir à la place de l'appareil
  // photo (appelé juste avant le repli sur l'input statique).
  // v7.1.8 : formulation revue — plusieurs utilisateurs ont pris ce message pour
  // une panne de Millésime. Ce n'en est pas une : les navigateurs INTERDISENT
  // l'accès à la caméra sur une connexion non sécurisée, aucune application ne
  // peut le contourner. Le scan reste possible via la galerie.
  _cameraFallbackNotice(reason) {
    if (reason === "insecure") {
      this._showToast("info",
        "Photo depuis la galerie : l'accès direct à l'appareil photo est réservé " +
        "aux connexions sécurisées (https). Ce n'est pas un défaut de Millésime — " +
        "prenez la photo avec votre appareil photo puis choisissez-la dans la galerie, " +
        "ou accédez à Home Assistant en https (URL externe / Nabu Casa) pour la prise directe.");
    } else if (reason === "denied") {
      this._showToast("error",
        "Accès caméra refusé — vérifiez les permissions de l'app Home Assistant " +
        "(Réglages → Applications → Home Assistant → Autorisations → Appareil photo). " +
        "En attendant, la photo depuis la galerie fonctionne.");
    }
  }

  // Résout avec : File (photo capturée) | "cancel" (fermé par l'utilisateur)
  // | null (échec technique → l'appelant retombe sur l'input statique).
  async _captureViaCamera() {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      this._cameraFallbackNotice("insecure");
      return null;
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
    } catch (err) {
      console.warn("[Millésime] getUserMedia indisponible :", err);
      this._cameraFallbackNotice(
        (err && (err.name === "NotAllowedError" || err.name === "SecurityError")) ? "denied" : "insecure");
      return null;
    }
    return new Promise((resolve) => {
      const overlay = document.createElement("div");
      overlay.style.cssText = "position:fixed;inset:0;z-index:100000;background:#000;display:flex;flex-direction:column;";
      const video = document.createElement("video");
      video.autoplay = true; video.playsInline = true; video.muted = true;
      video.style.cssText = "flex:1;min-height:0;width:100%;object-fit:contain;background:#000;";
      video.srcObject = stream;
      const bar = document.createElement("div");
      bar.style.cssText = "display:flex;gap:14px;justify-content:center;align-items:center;background:#111;" +
        "padding:16px 16px calc(env(safe-area-inset-bottom, 0px) + 16px);";
      const mkBtn = (txt, primary) => {
        const b = document.createElement("button");
        b.type = "button"; b.textContent = txt;
        b.style.cssText = "border:none;border-radius:999px;padding:14px 26px;font-size:1em;cursor:pointer;" +
          (primary ? "background:#7B1D2E;color:#fff;font-weight:600;" : "background:#333;color:#ddd;");
        return b;
      };
      const btnShot = mkBtn("📷 Capturer", true);
      const btnCancel = mkBtn("Annuler", false);
      const done = (result) => {
        try { stream.getTracks().forEach((t) => t.stop()); } catch (err) {}
        overlay.remove();
        resolve(result);
      };
      let capturing = false;
      btnShot.addEventListener("click", () => {
        if (capturing) return;
        capturing = true;
        btnShot.disabled = true;
        btnShot.textContent = "⏳ Capture…";
        try { video.pause(); } catch (err) {}

        // Redimensionne directement à 1024 px max pendant la capture (suffisant
        // pour Gemini Vision et évite d'encoder 1920x1080 sur un flux caméra actif)
        const maxDim = 1024;
        let w = video.videoWidth || 1280;
        let h = video.videoHeight || 720;
        if (w > h && w > maxDim) { h = Math.round(h * maxDim / w); w = maxDim; }
        else if (h > maxDim)     { w = Math.round(w * maxDim / h); h = maxDim; }

        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        canvas.getContext("2d").drawImage(video, 0, 0, w, h);

        // Coupe immédiatement le flux caméra et ferme l'overlay avant l'encodage JPEG
        try { stream.getTracks().forEach((t) => t.stop()); } catch (err) {}
        overlay.remove();

        try {
          const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
          const b64 = dataUrl.split(",")[1] || "";
          const bin = atob(b64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          const file = new File([bytes], "capture.jpg", { type: "image/jpeg" });
          file._scanDataUrl = dataUrl;
          resolve(file);
        } catch (err) {
          resolve(null);
        }
      });
      btnCancel.addEventListener("click", () => done("cancel"));
      bar.appendChild(btnCancel);
      bar.appendChild(btnShot);
      overlay.appendChild(video);
      overlay.appendChild(bar);
      document.body.appendChild(overlay);
    });
  }

  async _compressImage(fileOrDataUrl, maxSize = 600, quality = 0.7) {
    const drawToJpeg = (source, sw, sh) => {
      let w = sw, h = sh;
      if (w > h && w > maxSize) { h = Math.round(h * maxSize / w); w = maxSize; }
      else if (h > maxSize)     { w = Math.round(w * maxSize / h); h = maxSize; }
      const cv = document.createElement("canvas");
      cv.width = w; cv.height = h;
      const ctx = cv.getContext("2d");
      ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, w, h);
      ctx.drawImage(source, 0, 0, w, h);
      return cv.toDataURL("image/jpeg", quality);
    };

    // Chemin rapide sans blob: URL (évite les blocages CSP des WebView Android/iOS)
    if (fileOrDataUrl instanceof Blob && typeof createImageBitmap === "function") {
      try {
        const bmp = await createImageBitmap(fileOrDataUrl);
        try {
          return drawToJpeg(bmp, bmp.width, bmp.height);
        } finally {
          try { bmp.close(); } catch (e) {}
        }
      } catch (e) { /* repli FileReader ci-dessous */ }
    }

    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        try { resolve(drawToJpeg(img, img.width, img.height)); }
        catch (e) { reject(e); }
      };
      img.onerror = () => reject(new Error("Image illisible"));
      if (typeof fileOrDataUrl === "string") {
        img.src = fileOrDataUrl;
      } else {
        const r = new FileReader();
        r.onload = () => { img.src = r.result; };
        r.onerror = () => reject(new Error("Lecture fichier impossible"));
        r.readAsDataURL(fileOrDataUrl);
      }
    });
  }

  // v7.1.9 : producteurs déjà saisis dans la cave — normalise « Ch. Saint Ahon »
  // vs « Château Saint Ahon » sans liste mondiale à maintenir.
  _producerSuggestions() {
    const seen = new Map();
    for (const w of (this._data?.wines || [])) {
      const p = (w.producer || "").trim();
      if (p) seen.set(p.toLowerCase(), p);
    }
    return [...seen.values()].sort((a, b) => a.localeCompare(b));
  }

  // Provenance effective d'un vin, avec repli sur les données d'avant la 7.5.0 :
  // une bouteille qui porte un donateur EST une bouteille reçue en cadeau. On la
  // lit comme telle sans toucher au fichier de données — aucune migration.
  _provenanceOf(w) {
    let type = w?.provenance_type || "";
    if (!type && ((w?.gifted_by || "").trim() || w?.event === "gift")) type = "gift";
    const meta = PROVENANCE_LABEL[type] || PROVENANCE_LABEL[""];
    const detail = (type === "gift" ? (w?.gifted_by || "") : (w?.provenance || "")).trim();
    return { type, detail, label: meta.l, emoji: meta.emoji, ask: meta.ask, eg: meta.eg };
  }

  // Valeurs déjà saisies pour un type donné. Le cadeau retombe sur la liste des
  // donateurs, qui existe déjà et sert aussi au journal Ventes & Cadeaux.
  _provenanceSuggestions(type) {
    if (type === "gift") return this._donorSuggestions();
    if (!type) return [];
    const set = new Set();
    for (const w of (this._data?.wines || [])) {
      if ((w.provenance_type || "") !== type) continue;
      const v = (w.provenance || "").trim();
      if (v) set.add(v);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }

  // ── Coordonnées (7.5.0) ───────────────────────────────────────────────────
  // La carte ne calcule rien : elle lit la bibliothèque remplie par Gemini côté
  // intégration. Même cascade qu'au backend — château, appellation, région, pays
  // — et la précision retenue est renvoyée pour que la carte distingue une
  // position exacte d'une position approchée.
  _geoNorm(v) {
    return String(v ?? "").toLowerCase()
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/\b(19|20)\d{2}\b/g, "")
      .replace(/\s+/g, " ").trim();
  }

  _geoKey(kind, ...parts) {
    const vals = parts.map(p => this._geoNorm(p));
    if (!vals.length || !vals[0]) return "";
    return kind + "|" + vals.filter(Boolean).join("|");
  }

  _geoCandidates(w) {
    const prod = (w?.producer || "").trim(), app = (w?.appellation || "").trim();
    const reg = (w?.region || "").trim(), cty = (w?.country || "").trim();
    return [
      this._geoKey("estate", prod, app || reg, cty),
      this._geoKey("appellation", app, cty),
      this._geoKey("region", reg, cty),
      this._geoKey("country", cty),
    ].filter(Boolean);
  }

  _geoOf(w) {
    const lib = this._data?.geo_library || {};
    for (const key of this._geoCandidates(w)) {
      const hit = lib[key];
      if (hit && typeof hit.lat === "number" && typeof hit.lon === "number") {
        return { lat: hit.lat, lon: hit.lon, precision: key.split("|")[0], key };
      }
    }
    return null;
  }

  // Position d'une appellation : celle que Gemini lui a donnée si elle est dans
  // la bibliothèque, sinon le barycentre de ses vins déjà situés. La précision
  // retenue est celle du meilleur point disponible — la carte distingue toujours
  // une position exacte d'une approchée.
  _appellationGeo(app, country, fallbackPts) {
    const lib = this._data?.geo_library || {};
    const hit = lib[this._geoKey("appellation", app, country)];
    if (hit && typeof hit.lat === "number" && typeof hit.lon === "number") {
      return { lat: hit.lat, lon: hit.lon, precision: "appellation" };
    }
    const pts = (fallbackPts || []).filter((p) => p && typeof p.lat === "number");
    if (!pts.length) return null;
    const lat = pts.reduce((s, p) => s + p.lat, 0) / pts.length;
    const lon = pts.reduce((s, p) => s + p.lon, 0) / pts.length;
    const best = pts.some((p) => p.precision === "estate") ? "estate" : pts[0].precision;
    return { lat, lon, precision: best };
  }

  // Combien de bouteilles sont situées, et à quelle finesse.
  _geoCoverage() {
    let exact = 0, approx = 0, none = 0;
    for (const w of (this._data?.wines || [])) {
      const qty = (w.slots || []).length;
      if (qty <= 0) continue;
      const g = this._geoOf(w);
      if (!g) none += qty;
      else if (g.precision === "estate") exact += qty;
      else approx += qty;
    }
    return { exact, approx, none, total: exact + approx + none };
  }

  // ── Carte des vins : données ──────────────────────────────────────────────

  // Les contours ne sont chargés QUE si la carte est ouverte, et une seule fois
  // par session. Un utilisateur qui ne s'en sert pas ne télécharge jamais les
  // 560 Ko — c'est tout l'intérêt de ne pas les avoir embarqués dans la carte.
  async _mapEnsureGeo() {
    if (this._geoFeat) return this._geoFeat;
    if (this._geoLoading) return this._geoLoading;
    this._geoLoading = (async () => {
      try {
        const res = await fetch(MAP_GEO_URL + "?v=" + MILLESIME_CARD_VERSION, { cache: "force-cache" });
        if (!res.ok) throw new Error("HTTP " + res.status);
        const topo = await res.json();
        this._geoFeat = mmTopoDecode(topo, "countries");
        this._geoIdx = null;          // l'index par nom suit les contours
        this._geoErr = this._geoFeat.length ? "" : "fichier illisible";
      } catch (e) {
        this._geoFeat = [];
        this._geoErr = String(e.message || e);
      }
      this._geoLoading = null;
      if (this._view === "map") this._render();
      return this._geoFeat;
    })();
    return this._geoLoading;
  }

  // Index des contours par nom normalisé, français ET anglais : la cave stocke
  // « Italie », Natural Earth dit « Italy ». Les deux mènent au même pays.
  // v7.6.3 — un pays se reconnaît sous TOUS ses noms : français, anglais,
  // code ISO (« US », « it »), et les formes courantes (« USA », « UK »…).
  // Avant, la saisie devait coïncider avec le nom exact : « Italy » et
  // « Italie » faisaient deux pays, et « US » n'en faisait aucun.
  _countryNorm(v) {
    return this._geoNorm(v).replace(/[^a-z0-9]+/g, " ").trim();
  }

  _mapIndex() {
    if (this._geoIdx) return this._geoIdx;
    const idx = {}, byA2 = {};
    for (const f of (this._geoFeat || [])) {
      if (f.a2 && /^[A-Z]{2}$/.test(f.a2)) byA2[f.a2] = f;
    }
    for (const [alias, a2] of Object.entries(MM_COUNTRY_ALIAS)) {
      if (byA2[a2]) idx[alias] = byA2[a2];
    }
    for (const a2 of Object.keys(byA2)) idx[a2.toLowerCase()] = byA2[a2];
    // Les vrais noms passent en dernier : ils l'emportent sur tout alias.
    for (const f of (this._geoFeat || [])) {
      if (f.en) idx[this._countryNorm(f.en)] = f;
      if (f.fr) idx[this._countryNorm(f.fr)] = f;
    }
    this._geoIdx = idx;
    return idx;
  }

  // Identifiant stable d'un contour. Quelques territoires n'ont ni code ISO ni
  // id dans le fichier des contours : leur nom anglais sert alors de clé, pour
  // qu'ils ne se confondent pas entre eux.
  _featureKey(f) {
    if (f.a2 && /^[A-Z]{2}$/.test(f.a2)) return f.a2;
    return f.id || this._countryNorm(f.en || f.fr);
  }

  // Un pays de la cave : ce qu'on y possède, ce qu'on y a bu, ses domaines.
  // Les bouteilles bues viennent du journal de dégustation : c'est la « coche »
  // demandée — un pays goûté mais vide se distingue d'un pays jamais touché.
  _mapCountries() {
    const idx = this._mapIndex();
    const out = new Map();
    const touch = (name) => {
      const raw = (name || "").trim();
      if (!raw) return null;
      // Un pays reconnu est rangé sous son contour (un seul pays pour
      // « Italy » et « Italie ») et affiché sous son nom français.
      const feature = idx[this._countryNorm(raw)] || null;
      const key = feature ? "c:" + this._featureKey(feature) : "t:" + this._countryNorm(raw);
      if (!out.has(key)) {
        out.set(key, {
          key, label: feature ? (feature.fr || feature.en || raw) : raw, feature,
          flag: feature ? mmFlag(feature.a2) : "",
          bottles: 0, drunk: 0, tasted: [], estates: new Map(), regions: new Map(), value: 0,
        });
      }
      return out.get(key);
    };
    for (const w of (this._data?.wines || [])) {
      const qty = (w.slots || []).length;
      if (qty <= 0) continue;
      const c = touch(w.country);
      if (!c) continue;
      c.bottles += qty;
      c.value += (Number(w.price) || 0) * qty;
      const estateName = (w.producer || w.appellation || w.name || "").trim();
      if (estateName) {
        const ek = this._geoNorm(estateName);
        if (!c.estates.has(ek)) {
          c.estates.set(ek, { label: estateName, bottles: 0, wines: [], geo: this._geoOf(w) });
        }
        const e = c.estates.get(ek);
        e.bottles += qty;
        e.wines.push(w);
        if (!e.geo) e.geo = this._geoOf(w);
      }

      // Région viticole. Si elle n'est pas renseignée, le référentiel sait la
      // déduire de l'appellation : « Pauillac » suffit à dire « Bordeaux ».
      const regName = (w.region || "").trim()
        || (wwResolve(w.appellation || "")?.region || "").trim();
      const rk = this._geoNorm(regName) || "~";
      if (!c.regions.has(rk)) {
        c.regions.set(rk, {
          key: rk, label: regName || "Sans région", unknown: !regName,
          bottles: 0, value: 0, appellations: new Map(), estates: new Map(),
        });
      }
      const r = c.regions.get(rk);
      r.bottles += qty;
      r.value += (Number(w.price) || 0) * qty;

      const appName = (w.appellation || "").trim();
      const ak = this._geoNorm(appName) || "~";
      if (!r.appellations.has(ak)) {
        r.appellations.set(ak, {
          key: ak, label: appName || "Sans appellation", unknown: !appName,
          // Pays tel que saisi : c'est sous ce nom que la bibliothèque de
          // coordonnées connaît l'appellation (clé appellation|nom|pays).
          rawCountry: (w.country || "").trim(),
          bottles: 0, wines: [], pts: [],
        });
      }
      const a = r.appellations.get(ak);
      a.bottles += qty;
      a.wines.push(w);
      const g = this._geoOf(w);
      if (g) a.pts.push(g);

      if (estateName) {
        const ek2 = this._geoNorm(estateName);
        if (!r.estates.has(ek2)) {
          r.estates.set(ek2, { label: estateName, bottles: 0, wines: [], geo: this._geoOf(w),
                               appellation: appName });
        }
        const e2 = r.estates.get(ek2);
        e2.bottles += qty;
        e2.wines.push(w);
        if (!e2.geo) e2.geo = this._geoOf(w);
      }
    }
    for (const t of (this._data?.tasting_log || [])) {
      const c = touch(t.country);
      if (c) { c.drunk += 1; c.tasted.push(t); }
    }
    return [...out.values()].sort((a, b) => b.bottles - a.bottles || a.label.localeCompare(b.label));
  }

  // ── Carte des vins : rendu ────────────────────────────────────────────────

  _renderMapStage() {
    if (!this._geoFeat) {
      this._mapEnsureGeo();
      return `<div class="map-stage map-stage--wait"><div class="map-wait">
        <span class="map-wait-globe">🌍</span>
        <span>Chargement des contours…</span></div></div>`;
    }
    if (!this._geoFeat.length) {
      return `<div class="map-stage map-stage--wait"><div class="map-wait">
        <span class="map-wait-globe">🗺️</span>
        <span>Contours indisponibles${this._geoErr ? " — " + esc(this._geoErr) : ""}</span>
        <span class="map-wait-hint">La carte a besoin du fichier millesime-geo.json, livré avec l'intégration.</span>
      </div></div>`;
    }
    const level = this._mapLevel || "world";
    if (level === "estate")    return this._renderMapEstate();
    if (level === "region")    return this._renderMapRegion();
    if (level === "sommelier") return this._renderMapSommelier();
    if (level === "country")   return this._renderMapCountry();
    return this._renderMapWorld();
  }

  // Niveau 1 — le monde : où ma cave a poussé.
  _renderMapWorld() {
    const W = 980, H = 440;
    const proj = mmFit(mmBounds(this._geoFeat), W, H, 6);
    const countries = this._mapCountries();
    const byFeature = new Map();
    for (const c of countries) if (c.feature) byFeature.set(c.feature, c);

    const owned = [], visited = [], rest = [];
    for (const f of this._geoFeat) {
      const c = byFeature.get(f);
      const d = mmPath(f.rings, proj);
      if (!d) continue;
      if (c && c.bottles > 0) owned.push({ d, c });
      else if (c && c.drunk > 0) visited.push({ d, c });
      else rest.push(d);
    }
    const max = Math.max(1, ...owned.map((o) => o.c.bottles));
    const shade = (n) => MAP_RAMP[Math.min(MAP_RAMP.length - 1,
      Math.floor((1 - n / max) * (MAP_RAMP.length - 1) + 0.0001))];

    const totalPays = this._geoFeat.length;
    const nOwned = owned.length, nVisited = visited.length;
    const cave = countries.reduce((s, c) => s + c.bottles, 0);

    return `<div class="map-stage">
      <div class="map-split">
        <div class="map-canvas">
          <svg viewBox="0 0 ${W} ${H}" class="map-svg" role="img"
               aria-label="Carte du monde des pays représentés dans la cave">
            <path class="mp-sphere" d="${mmSpherePath(proj)}"/>
            <path class="mp-grat" d="${mmGraticule(proj)}"/>
            <path class="mp-rest" d="${rest.join("")}"/>
            ${visited.map((v) => `<path class="mp-visited" d="${v.d}"
              data-country="${esc(v.c.key)}"><title>${esc(v.c.label)} — ${v.c.drunk} dégustée${v.c.drunk > 1 ? "s" : ""}, plus rien en cave</title></path>`).join("")}
            ${owned.map((o) => `<path class="mp-owned" d="${o.d}" fill="${shade(o.c.bottles)}"
              data-country="${esc(o.c.key)}"><title>${esc(o.c.label)} — ${o.c.bottles} bouteille${o.c.bottles > 1 ? "s" : ""}</title></path>`).join("")}
          </svg>
          <div class="map-legend">
            <span class="ml-item"><i class="ml-sw ml-sw--owned"></i>en cave</span>
            <span class="ml-item"><i class="ml-sw ml-sw--visited"></i>déjà bu, cave vide</span>
            <span class="ml-item ml-hint">Cliquez un pays</span>
          </div>
        </div>
        <aside class="map-side">
          <div class="map-kpi">
            <span class="mk-n">${nOwned}<span class="mk-tot">/${totalPays}</span></span>
            <span class="mk-l">pays en cave${nVisited ? ` · ${nVisited} déjà bu${nVisited > 1 ? "s" : ""}` : ""}</span>
          </div>
          ${(() => {
            const cov = this._geoCoverage();
            return cov.none > 0
              ? `<div class="map-note">📍 ${cov.none} bouteille${cov.none > 1 ? "s" : ""} sans position.
                   Lancez ♻️ Compléter les fiches en cochant les coordonnées, ou le service
                   <code>millesime.update_geo_library</code>.</div>`
              : "";
          })()}
          ${this._renderPassport(countries)}
          ${this._renderShareBottle(countries, cave)}
        </aside>
      </div>
    </div>`;
  }

  // Le passeport : une pastille par pays, pleine si la cave en contient encore,
  // creuse si le pays n'a laissé qu'un souvenir au journal.
  _renderPassport(countries) {
    const shown = countries.filter((c) => c.bottles > 0 || c.drunk > 0).slice(0, 28);
    if (!shown.length) return "";
    return `<div class="map-pp">
      <div class="pp-head">Passeport</div>
      <div class="pp-grid">
        ${shown.map((c, i) => {
          const full = c.bottles > 0;
          const info = full
            ? `${c.bottles} bouteille${c.bottles > 1 ? "s" : ""}${c.estates.size ? ` · ${c.estates.size} domaine${c.estates.size > 1 ? "s" : ""}` : ""}`
            : `${c.drunk} dégustée${c.drunk > 1 ? "s" : ""} · plus rien en cave`;
          const right = i % 4 >= 2 ? " pp-dot--r" : "";
          return `<button type="button" class="pp-dot${full ? "" : " pp-dot--empty"}${right}"
            data-country="${esc(c.key)}" aria-label="${esc(c.label)}">
            <span class="pp-ini${c.flag ? " pp-ini--flag" : ""}">${c.flag || esc(c.label.slice(0, 2).toUpperCase())}</span>
            <span class="pp-tip">
              <span class="pp-tip-name">${c.flag ? c.flag + " " : ""}${esc(c.label)}</span>
              <span class="pp-tip-info">${esc(info)}</span>
              ${c.value > 0 ? `<span class="pp-tip-sub">${Math.round(c.value)} € en cave</span>` : ""}
            </span>
          </button>`;
        }).join("")}
      </div>
    </div>`;
  }

  // Répartition de la cave (v7.6.3) : une bouteille pleine, du fond jusqu'au
  // bouchon de liège, remplie par couches — une par pays, le premier au fond.
  // Chaque couche a une SURFACE proportionnelle à son nombre de bouteilles :
  // la même fonction de profil dessine la bouteille et place les couches. Les
  // petits pays, qui montent dans l'épaule et le goulot plus étroits, y
  // gagnent en hauteur — l'inverse des carrés, où ils devenaient illisibles.
  // Au-delà de 8 pays, les derniers se regroupent en une couche « Autres
  // pays » ; la liste, elle, reste complète. Couches et lignes ouvrent le pays.
  _renderShareBottle(countries, cave) {
    const live = countries.filter((c) => c.bottles > 0);
    if (!live.length || !cave) return "";
    const MAXL = 8;
    const grouped = live.length > MAXL;
    const keep = grouped ? MAXL - 1 : live.length;
    const colOf = (i) => (i < keep ? MM_SHARE_COLS[i % MM_SHARE_COLS.length] : MM_SHARE_OTHER);
    const layers = live.slice(0, keep).map((c, i) => ({ c, n: c.bottles, col: colOf(i) }));
    if (grouped) {
      const rest = live.slice(keep);
      layers.push({ other: rest.length, n: rest.reduce((t, c) => t + c.bottles, 0), col: MM_SHARE_OTHER });
    }

    // Profil : demi-largeur selon la hauteur (goulot, épaule, corps).
    const CX = 75, TOP = 20, CORK_B = 50, NECK_B = 74, SH_B = 124, BOT = 292;
    const half = (y) => {
      if (y <= NECK_B) return 11.5;
      if (y <= SH_B) { const t = (y - NECK_B) / (SH_B - NECK_B); return 11.5 + 33.5 * t * t * (3 - 2 * t); }
      return 45;
    };
    const f1 = (v) => v.toFixed(1);
    const side = [];
    for (let y = TOP; y <= BOT - 8; y += 2) side.push([y, half(y)]);
    const outline = `M${f1(CX - 11.5)},${TOP} `
      + side.map(([y, h]) => `L${f1(CX + h)},${y}`).join(" ")
      + ` Q${CX + 45},${BOT} ${CX + 37},${BOT} H${CX - 37} Q${CX - 45},${BOT} ${CX - 45},${BOT - 8} `
      + side.slice().reverse().map(([y, h]) => `L${f1(CX - h)},${y}`).join(" ") + " Z";

    // Surface cumulée depuis le fond, puis le haut de chaque couche.
    const STEP = 0.25, cumul = [];
    let acc = 0;
    for (let y = BOT; y >= CORK_B; y -= STEP) { acc += 2 * half(y) * STEP; cumul.push([y, acc]); }
    const total = layers.reduce((t, l) => t + l.n, 0);
    let run = 0, prev = BOT;
    const rects = [], seps = [];
    layers.forEach((l, i) => {
      run += l.n;
      const target = (run / total) * acc;
      const yTop = i === layers.length - 1 ? CORK_B
        : (cumul.find(([, a]) => a >= target) || [CORK_B])[0];
      const tip = l.c ? `${l.c.label} — ${l.n} bouteille${l.n > 1 ? "s" : ""}`
                      : `${l.other} autres pays — ${l.n} bouteille${l.n > 1 ? "s" : ""}`;
      rects.push(`<rect x="0" y="${f1(yTop)}" width="150" height="${f1(prev - yTop + 0.5)}" fill="${l.col}"
        ${l.c ? `data-country="${esc(l.c.key)}" class="msb-layer"` : ""}><title>${esc(tip)}</title></rect>`);
      if (i < layers.length - 1) {
        seps.push(`<line x1="${f1(CX - half(yTop))}" y1="${f1(yTop)}" x2="${f1(CX + half(yTop))}" y2="${f1(yTop)}"/>`);
      }
      prev = yTop;
    });

    const uid = (this._shareUid = (this._shareUid || 0) + 1);
    const ids = { body: `msb-b${uid}`, glass: `msb-g${uid}`, cork: `msb-c${uid}`, corkClip: `msb-k${uid}` };
    // Liège : grains placés de façon déterministe (pas d'aléa entre deux rendus).
    const grains = Array.from({ length: 26 }, (_, k) =>
      `<circle cx="${CX - 9 + ((k * 37) % 18)}" cy="${16 + ((k * 53) % 34)}" r="${(0.7 + (k % 3) * 0.35).toFixed(2)}"/>`).join("");
    const nPays = live.length;
    const pct = (n) => { const p = (n / cave) * 100; return p > 0 && p < 0.5 ? "<1 %" : `${Math.round(p)} %`; };

    return `<div class="map-share">
      <div class="tm-head">Répartition de la cave</div>
      <div class="msb-body">
        <svg class="msb-svg" viewBox="0 0 150 300" role="img"
             aria-label="Répartition de la cave : ${cave} bouteille${cave > 1 ? "s" : ""}, ${nPays} pays">
          <defs>
            <clipPath id="${ids.body}"><path d="${outline}"/></clipPath>
            <linearGradient id="${ids.glass}" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stop-color="#000" stop-opacity=".38"/><stop offset=".24" stop-color="#fff" stop-opacity=".26"/>
              <stop offset=".40" stop-color="#fff" stop-opacity=".04"/><stop offset="1" stop-color="#000" stop-opacity=".42"/>
            </linearGradient>
            <linearGradient id="${ids.cork}" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stop-color="#B98A55"/><stop offset=".45" stop-color="#E2BE88"/><stop offset="1" stop-color="#A9784A"/>
            </linearGradient>
            <clipPath id="${ids.corkClip}"><rect x="${CX - 10}" y="14" width="20" height="${CORK_B - 14}" rx="2.5"/></clipPath>
          </defs>
          <g clip-path="url(#${ids.body})"><rect width="150" height="300" fill="#2a2321"/>${rects.join("")}
            <g class="msb-seps">${seps.join("")}</g></g>
          <g clip-path="url(#${ids.corkClip})"><rect x="${CX - 10}" y="14" width="20" height="${CORK_B - 14}" fill="url(#${ids.cork})"/>
            <g class="msb-grain">${grains}</g></g>
          <g clip-path="url(#${ids.body})" pointer-events="none"><rect width="150" height="300" fill="url(#${ids.glass})"/></g>
          <g class="msb-label" pointer-events="none">
            <rect x="${CX - 38}" y="168" width="76" height="86" rx="4" class="msb-lab-a"/>
            <rect x="${CX - 34.5}" y="171.5" width="69" height="79" rx="2.5" class="msb-lab-b"/>
            <text x="${CX}" y="187" class="msb-t1">MILLÉSIME</text>
            <line x1="${CX - 18}" y1="192" x2="${CX + 18}" y2="192" class="msb-rule"/>
            <text x="${CX}" y="219" class="msb-t2">${cave}</text>
            <text x="${CX}" y="231" class="msb-t3">bouteille${cave > 1 ? "s" : ""}</text>
            <text x="${CX}" y="245" class="msb-t4">${nPays} PAYS</text>
          </g>
          <path d="${outline}" class="msb-outline" pointer-events="none"/>
          <rect x="${CX - 13.5}" y="${TOP}" width="27" height="5" rx="2" class="msb-ring" pointer-events="none"/>
        </svg>
        <div class="msb-legend">
          ${live.map((c, i) => `<button type="button" class="msb-row" data-country="${esc(c.key)}">
            <i class="msb-sw" style="background:${colOf(i)}"></i>
            <span class="msb-flag">${c.flag || ""}</span>
            <span class="msb-name">${esc(c.label)}</span>
            <span class="msb-n">${c.bottles}</span>
            <span class="msb-p">${pct(c.bottles)}</span>
          </button>`).join("")}
        </div>
      </div>
    </div>`;
  }

  // Niveau 2 — un pays : où sont les domaines.
  _renderMapCountry() {
    const c = this._mapCountries().find((x) => x.key === this._mapCountry);
    if (!c || !c.feature) { this._mapLevel = "world"; return this._renderMapWorld(); }
    const W = 620, H = 440;
    const proj = mmFit(mmMainBounds(c.feature), W, H, 26);

    // Les voisins donnent le contexte : un domaine alsacien doit se lire comme
    // proche de l'Allemagne, pas comme flottant dans le vide.
    const b = mmMainBounds(c.feature);
    const pad = Math.max(b.x1 - b.x0, b.y1 - b.y0) * 0.9;
    const near = this._geoFeat.filter((f) => {
      if (f === c.feature) return false;
      const fb = mmBounds([f]);
      return fb.x1 > b.x0 - pad && fb.x0 < b.x1 + pad && fb.y1 > b.y0 - pad && fb.y0 < b.y1 + pad;
    });

    const regions = [...c.regions.values()].sort((a, z) => z.bottles - a.bottles);
    const apps = [];
    for (const r of regions) {
      for (const a of r.appellations.values()) {
        const g = this._appellationGeo(a.label, a.rawCountry || c.label, a.pts);
        apps.push({ ...a, region: r, geo: g, xy: g ? proj.pt(g.lon, g.lat) : null });
      }
    }
    apps.sort((a, z) => z.bottles - a.bottles);
    const placed = apps.filter((a) => a.xy);
    const unplaced = apps.length - placed.length;

    return `<div class="map-stage">
      ${this._mapCrumb([c.label])}
      <div class="map-split map-split--country">
        <div class="map-canvas">
          <svg viewBox="0 0 ${W} ${H}" class="map-svg" role="img" aria-label="Carte de ${esc(c.label)}">
            <path class="mp-near" d="${near.map((f) => mmPath(f.rings, proj, 0.3)).join("")}"/>
            <path class="mp-focus" d="${mmPath(c.feature.rings, proj, 0.25)}"/>
            ${placed.map((a) => {
              const exact = a.geo.precision === "estate";
              const r = Math.max(5, Math.min(13, 4 + Math.sqrt(a.bottles) * 2.6));
              return `<g class="mp-pin${exact ? "" : " mp-pin--approx"}" data-region="${esc(a.region.key)}">
                ${exact ? "" : `<circle class="mp-halo" cx="${a.xy[0].toFixed(1)}" cy="${a.xy[1].toFixed(1)}" r="${(r + 7).toFixed(1)}"/>`}
                <circle class="mp-dot" cx="${a.xy[0].toFixed(1)}" cy="${a.xy[1].toFixed(1)}" r="${r.toFixed(1)}"/>
                <text class="mp-dotn" x="${a.xy[0].toFixed(1)}" y="${(a.xy[1] + 3.6).toFixed(1)}">${a.bottles}</text>
                <title>${esc(a.label)} — ${a.bottles} bouteille${a.bottles > 1 ? "s" : ""}${a.region.unknown ? "" : " · " + esc(a.region.label)}</title>
              </g>`;
            }).join("")}
          </svg>
          <div class="map-legend">
            ${c.bottles > 0
              ? `<span class="ml-item"><i class="ml-sw ml-sw--pin"></i>appellation localisée</span>
                 <span class="ml-item"><i class="ml-sw ml-sw--halo"></i>position approchée</span>
                 <span class="ml-item ml-hint">Cliquez une région</span>`
              : `<span class="ml-item"><i class="ml-sw ml-sw--visited"></i>déjà bu, cave vide</span>`}
          </div>
        </div>
        <aside class="map-side">
          <div class="map-kpi">
            ${c.bottles > 0
              ? `<span class="mk-n">${c.bottles}</span>
                 <span class="mk-l">bouteille${c.bottles > 1 ? "s" : ""} · ${regions.length} région${regions.length > 1 ? "s" : ""} · ${c.estates.size} domaine${c.estates.size > 1 ? "s" : ""}</span>`
              : `<span class="mk-n">${c.drunk}</span>
                 <span class="mk-l">dégustée${c.drunk > 1 ? "s" : ""} · plus rien en cave</span>`}
          </div>
          ${unplaced ? `<div class="map-note">📍 ${unplaced} appellation${unplaced > 1 ? "s" : ""} sans coordonnées — lancez ♻️ Compléter les fiches en cochant les coordonnées.</div>` : ""}
          ${regions.length ? `<div class="map-list">
            ${regions.map((r) => `<button type="button" class="ml-row" data-region="${esc(r.key)}">
              <span class="ml-name">${esc(r.label)}</span>
              <span class="ml-meta">${r.appellations.size} appel.</span>
              <span class="ml-q">${r.bottles}</span>
            </button>`).join("")}
          </div>` : ""}
          ${this._renderTastedList(c)}
          <button type="button" class="mm-btn mm-btn-som" id="map-som">🍷 Conseils du sommelier · ${esc(c.label)}</button>
        </aside>
      </div>
    </div>`;
  }

  // v7.6.3 — les vins de ce pays déjà bus, tirés du journal de dégustation :
  // le souvenir d'un pays dont la cave est vide, ou ce qu'on y a déjà goûté.
  // Toucher une ligne ouvre la dégustation (note, commentaire, date).
  _renderTastedList(c) {
    const list = (c.tasted || []).slice()
      .sort((a, b) => String(b.drunk_date || "").localeCompare(String(a.drunk_date || "")));
    if (!list.length) return "";
    const MAX = 12;
    const fmt = (d) => {
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || ""));
      return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
    };
    return `<div class="map-tasted">
      <div class="pp-head">Déjà bu${list.length > 1 ? "s" : ""} · ${list.length}</div>
      <div class="map-list">
        ${list.slice(0, MAX).map((t) => {
          const r = Math.round(parseFloat(t.my_rating) || 0);
          return `<button type="button" class="ml-row ml-row--tasted" data-tasting="${esc(t.id || "")}">
            <span class="ml-name">${esc(t.name || "Sans nom")}${t.vintage ? ` <span class="ml-vin">${esc(String(t.vintage))}</span>` : ""}</span>
            <span class="ml-meta">${esc(fmt(t.drunk_date))}</span>
            <span class="ml-q ml-stars">${r > 0 ? "★".repeat(r) : "—"}</span>
          </button>`;
        }).join("")}
      </div>
      ${list.length > MAX ? `<div class="map-note">… et ${list.length - MAX} autre${list.length - MAX > 1 ? "s" : ""} dans 📓 le journal.</div>` : ""}
    </div>`;
  }

  // Niveau 3 — une région viticole : ses appellations, nommées sur la carte.
  // C'est l'étage que la maquette montrait sous le nom de « Bordelais » et qui
  // manquait à la 7.5.0 : on passait de la France à un domaine sans transition.
  _renderMapRegion() {
    const c = this._mapCountries().find((x) => x.key === this._mapCountry);
    const r = c && c.regions.get(this._mapRegion);
    if (!r) { this._mapLevel = "country"; return this._renderMapCountry(); }
    const W = 620, H = 440;

    const apps = [...r.appellations.values()]
      .map((a) => ({ ...a, geo: this._appellationGeo(a.label, a.rawCountry || c.label, a.pts) }))
      .sort((x, z) => z.bottles - x.bottles);
    const pts = apps.filter((a) => a.geo).map((a) => a.geo);

    // Cadrage sur les appellations elles-mêmes, pas sur le pays : c'est tout
    // l'intérêt de cet étage. Une marge minimale évite qu'une région d'une
    // seule appellation ne donne un zoom absurde au niveau de la parcelle.
    let proj;
    if (pts.length) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of pts) {
        const [x, y] = mmNE1(p.lon, p.lat);
        x0 = Math.min(x0, x); x1 = Math.max(x1, x);
        y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
      const MIN = 0.035;                       // ≈ 200 km de côté
      const padX = Math.max(MIN - (x1 - x0), (x1 - x0) * 0.35) / 2;
      const padY = Math.max(MIN - (y1 - y0), (y1 - y0) * 0.35) / 2;
      proj = mmFit({ x0: x0 - padX, y0: y0 - padY, x1: x1 + padX, y1: y1 + padY }, W, H, 12);
    } else {
      proj = mmFit(mmMainBounds(c.feature), W, H, 26);
    }

    const near = this._geoFeat.filter((f) => f.id !== c.feature?.id);
    const estates = [...r.estates.values()].sort((a, z) => z.bottles - a.bottles);
    const placed = apps.filter((a) => a.geo);

    return `<div class="map-stage">
      ${this._mapCrumb([c.label, r.label])}
      <div class="map-split map-split--country">
        <div class="map-canvas">
          <svg viewBox="0 0 ${W} ${H}" class="map-svg" role="img" aria-label="Carte de ${esc(r.label)}">
            <path class="mp-near" d="${near.map((f) => mmPath(f.rings, proj, 0.3)).join("")}"/>
            ${c.feature ? `<path class="mp-focus" d="${mmPath(c.feature.rings, proj, 0.2)}"/>` : ""}
            ${mmPlaceLabels(placed.map((a) => {
              const xy = proj.pt(a.geo.lon, a.geo.lat);
              return { a, x: xy[0], y: xy[1], label: a.label,
                       r: Math.max(5, Math.min(14, 4 + Math.sqrt(a.bottles) * 2.8)) };
            }), W, H).map(({ pin, lab }) => {
              const exact = pin.a.geo.precision === "estate";
              return `<g class="mp-pin${exact ? "" : " mp-pin--approx"}" data-appellation="${esc(pin.a.key)}">
                ${exact ? "" : `<circle class="mp-halo" cx="${pin.x.toFixed(1)}" cy="${pin.y.toFixed(1)}" r="${(pin.r + 7).toFixed(1)}"/>`}
                <circle class="mp-dot" cx="${pin.x.toFixed(1)}" cy="${pin.y.toFixed(1)}" r="${pin.r.toFixed(1)}"/>
                <text class="mp-lab" x="${lab.x.toFixed(1)}" y="${lab.y.toFixed(1)}" text-anchor="${lab.anchor}">${esc(pin.label)}</text>
                <title>${esc(pin.label)} — ${pin.a.bottles} bouteille${pin.a.bottles > 1 ? "s" : ""}</title>
              </g>`;
            }).join("")}
          </svg>
          <div class="map-legend">
            <span class="ml-item"><i class="ml-sw ml-sw--pin"></i>appellation localisée</span>
            <span class="ml-item"><i class="ml-sw ml-sw--halo"></i>position approchée</span>
          </div>
        </div>
        <aside class="map-side">
          <div class="map-kpi">
            <span class="mk-n">${r.bottles}</span>
            <span class="mk-l">bouteille${r.bottles > 1 ? "s" : ""} · ${apps.length} appellation${apps.length > 1 ? "s" : ""}${r.value > 0 ? ` · ${Math.round(r.value)} €` : ""}</span>
          </div>
          <div class="map-list">
            ${estates.map((e) => `<button type="button" class="ml-row" data-estate="${esc(e.label)}">
              <span class="ml-name">${esc(e.label)}${e.appellation ? `<i class="ml-sub">${esc(e.appellation)}</i>` : ""}</span>
              <span class="ml-meta">${e.geo ? (e.geo.precision === "estate" ? "📍" : "◌") : "—"}</span>
              <span class="ml-q">${e.bottles}</span>
            </button>`).join("")}
          </div>
        </aside>
      </div>
    </div>`;
  }

  // Niveau 4 — un domaine : ce que j'en ai, millésime par millésime.
  _renderMapEstate() {
    const c = this._mapCountries().find((x) => x.key === this._mapCountry);
    const r = c && c.regions.get(this._mapRegion);
    // Le domaine est cherché d'abord dans la région où l'on vient d'entrer,
    // sinon dans tout le pays : on peut y arriver par les deux chemins.
    const e = (r && [...r.estates.values()].find((x) => x.label === this._mapEstate))
           || (c && [...c.estates.values()].find((x) => x.label === this._mapEstate));
    if (!e) { this._mapLevel = r ? "region" : "country"; return r ? this._renderMapRegion() : this._renderMapCountry(); }
    const rows = e.wines.slice().sort((a, b) =>
      String(b.vintage || "").localeCompare(String(a.vintage || "")));
    const value = rows.reduce((s, w) => s + (Number(w.price) || 0) * (w.slots || []).length, 0);
    return `<div class="map-stage">
      ${this._mapCrumb(r ? [c.label, r.label, e.label] : [c.label, e.label])}
      <div class="map-estate">
        <div class="me-head">
          <span class="me-name">${esc(e.label)}</span>
          <span class="me-sub">${esc(c.label)}${e.geo ? (e.geo.precision === "estate" ? " · 📍 localisé" : " · ◌ position approchée") : ""}</span>
        </div>
        <div class="me-kpis">
          <span class="me-kpi"><b>${e.bottles}</b>bouteille${e.bottles > 1 ? "s" : ""}</span>
          <span class="me-kpi"><b>${rows.length}</b>vin${rows.length > 1 ? "s" : ""}</span>
          <span class="me-kpi"><b>${Math.round(value)} €</b>valeur</span>
        </div>
        <div class="me-rows">
          ${rows.map((w) => {
            const q = (w.slots || []).length;
            const t = WINE_TYPES[w.type] || WINE_TYPES.red;
            return `<button type="button" class="me-row" data-wine="${esc(w.id)}">
              <span class="me-y">${esc(String(w.vintage || "—"))}</span>
              <span class="me-wn">${t.emoji} ${esc(w.name || "Sans nom")}</span>
              <span class="me-ap">${esc(w.appellation || w.region || "")}</span>
              <span class="me-q">${q}</span>
            </button>`;
          }).join("")}
        </div>
      </div>
    </div>`;
  }

  // Niveau 4 — le sommelier du pays : ce qu'il faut boire, et sa spécialité.
  _renderMapSommelier() {
    const c = this._mapCountries().find((x) => x.key === this._mapCountry);
    if (!c) { this._mapLevel = "world"; return this._renderMapWorld(); }
    const adv = this._mapAdvice;
    const loading = this._mapAdviceLoading;
    return `<div class="map-stage">
      ${this._mapCrumb([c.label, "Sommelier"])}
      <div class="map-som">
        <div class="ms-head"><span class="ms-ico">🍷</span>
          <span class="ms-t">Le sommelier · vos vins — ${esc(c.label)}</span></div>
        ${loading
          ? `<div class="ms-wait">Le sommelier réfléchit…</div>`
          : adv && adv.country === c.key
            ? `<div class="ms-body">
                ${adv.specialty ? `<div class="ms-spec"><span class="ms-lab">Spécialité du pays</span>${esc(adv.specialty)}</div>` : ""}
                ${(adv.picks || []).map((p) => `<div class="ms-pick">
                  <div class="ms-pn">${esc(p.name || "")}${p.vintage ? ` <i>${esc(String(p.vintage))}</i>` : ""}</div>
                  <div class="ms-pw">${esc(p.why || "")}</div>
                  ${p.pairing ? `<div class="ms-pp">🍽️ ${esc(p.pairing)}</div>` : ""}
                </div>`).join("")}
                ${adv.note ? `<div class="ms-note">${esc(adv.note)}</div>` : ""}
              </div>`
            : `<div class="ms-wait">Aucun conseil pour l'instant.</div>`}
      </div>
    </div>`;
  }

  _mapCrumb(parts) {
    return `<div class="map-crumb">
      <button type="button" class="map-back" id="map-back" aria-label="Retour">&#8249;</button>
      <span class="mc-path">${parts.map((p) => `<span>${esc(p)}</span>`).join(`<i>›</i>`)}</span>
    </div>`;
  }

  // ── Carte des vins : navigation ───────────────────────────────────────────

  _bindMapListeners(root) {
    const go = (fn) => { fn(); this._render(); };
    root.querySelectorAll("[data-country]").forEach((el) =>
      el.addEventListener("click", () => go(() => {
        this._mapCountry = el.dataset.country;
        this._mapRegion = null;
        this._mapLevel = "country";
      })));
    root.querySelectorAll("[data-region]").forEach((el) =>
      el.addEventListener("click", () => go(() => {
        this._mapRegion = el.dataset.region;
        this._mapLevel = "region";
      })));
    root.querySelectorAll("[data-estate]").forEach((el) =>
      el.addEventListener("click", () => go(() => {
        this._mapEstate = el.dataset.estate;
        this._mapLevel = "estate";
      })));
    root.querySelectorAll("[data-wine]").forEach((el) =>
      el.addEventListener("click", () => {
        const w = (this._data?.wines || []).find((x) => x.id === el.dataset.wine);
        if (w) this._openModal("detail", { wine: w });
      }));
    root.querySelector("#map-back")?.addEventListener("click", () => go(() => {
      // Un étage à la fois, en sens inverse de la descente.
      const UP = { estate: this._mapRegion ? "region" : "country",
                   region: "country", sommelier: "country", country: "world", world: "world" };
      this._mapLevel = UP[this._mapLevel] || "world";
      if (this._mapLevel === "country") this._mapEstate = null;
      if (this._mapLevel === "world") this._mapRegion = null;
    }));
    root.querySelector("#map-som")?.addEventListener("click", () => this._mapAskSommelier());
    root.querySelectorAll("[data-tasting]").forEach((el) =>
      el.addEventListener("click", () => {
        const t = (this._data?.tasting_log || []).find((x) => x.id === el.dataset.tasting);
        if (t) this._openModal("tastingedit", { entry: t, from: "map" });
      }));
  }

  async _mapAskSommelier() {
    const c = this._mapCountries().find((x) => x.key === this._mapCountry);
    if (!c) return;
    this._mapLevel = "sommelier";
    this._mapAdviceLoading = true;
    this._render();
    try {
      const res = await this._hass.connection.sendMessagePromise({
        type: "millesime/country_advice",
        country: c.label,
        cellar_id: this._cellarId || undefined,
      });
      // Convention maison : { result } ou { error }. Les codes d'erreur sont
      // traduits ici — « no_key » ne veut rien dire pour qui lit la carte.
      const MSG = {
        no_key: "Aucune clé Gemini n'est configurée : le sommelier a besoin de l'IA.",
        empty_cellar: "Aucun vin de ce pays en cave.",
        empty_query: "Pays non reconnu.",
        quota: "Quota Gemini atteint pour aujourd'hui.",
      };
      this._mapAdvice = res?.error
        ? { country: c.key, note: MSG[res.error] || ("Le sommelier n'a pas répondu (" + res.error + ").") }
        : { country: c.key, ...(res?.result || {}) };
    } catch (e) {
      this._mapAdvice = { country: c.key, note: "Le sommelier n'a pas répondu : " + (e?.message || e) };
    }
    this._mapAdviceLoading = false;
    this._render();
  }

  _donorSuggestions() {
    // Noms de donateurs déjà saisis (champ « De la part de »), pour l'autocomplétion
    const set = new Set();
    for (const w of (this._data?.wines || [])) {
      const g = (w.gifted_by || "").trim();
      if (g) set.add(g);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }

  _recipientSuggestions() {
    // Noms déjà saisis pour les ventes / cadeaux + donateurs
    const set = new Set(this._donorSuggestions());
    for (const e of (this._data?.exit_log || [])) {
      const r = (e.recipient || "").trim();
      if (r) set.add(r);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }

  _sensorVal(entityId) {
    // Valeur courante d'un capteur, lue en temps réel depuis hass.states
    if (!entityId || !this._hass) return null;
    const st = this._hass.states[entityId];
    if (!st || st.state === "unavailable" || st.state === "unknown") return null;
    const v = parseFloat(st.state);
    return {
      value: isNaN(v) ? st.state : v,
      unit: st.attributes?.unit_of_measurement || "",
      name: st.attributes?.friendly_name || entityId,
    };
  }

  // Textes des tuiles capteurs : une seule source pour le rendu complet et
  // pour la mise à jour partielle.
  _envTexts() {
    const cellar = this._data?.cellar || {};
    const temp = this._sensorVal(cellar.temp_entity);
    const humid = this._sensorVal(cellar.humid_entity);
    return {
      temp:  `🌡️ ${temp ? `${temp.value}${temp.unit || "°"}` : "—"}`,
      humid: `💧 ${humid ? `${humid.value}${humid.unit || "%"}` : "—"}`,
    };
  }

  // Mise à jour des deux tuiles seules. false si elles ne sont pas à l'écran.
  _updateEnvTiles() {
    const r = this.shadowRoot;
    const t = r?.querySelector("#env-temp .env-value"), h = r?.querySelector("#env-humid .env-value");
    if (!t && !h) return false;
    const tx = this._envTexts();
    if (t && t.textContent !== tx.temp) t.textContent = tx.temp;
    if (h && h.textContent !== tx.humid) h.textContent = tx.humid;
    return true;
  }

  // ── Mode sélection multiple sur la vue cave ──────────────────────────────

  _bulkKey(rackId, slot) { return `${rackId}:${slot}`; }

  _bulkPrune() {
    if (!this._bulkSel?.size) return;
    const live = new Map();
    for (const w of (this._data?.wines || [])) {
      for (const s of (w.slots || [])) live.set(this._bulkKey(s.rack_id, s.slot), w.id);
    }
    for (const [k, it] of this._bulkSel.entries()) {
      const wid = live.get(k);
      if (!wid) this._bulkSel.delete(k);
      else if (it.wine_id !== wid) it.wine_id = wid;
    }
  }

  _renderBulkBarHTML() {
    if (!this._bulkMode) return "";
    const wines = this._data?.wines || [];
    const byId = new Map(wines.map((w) => [w.id, w]));
    const n = this._bulkSel.size;
    let est = 0;
    for (const it of this._bulkSel.values()) {
      const w = byId.get(it.wine_id);
      est += parseFloat(w?.price || 0) || 0;
    }
    const label = n > 0
      ? `<b>${n}</b> bouteille${n > 1 ? "s" : ""}${est > 0 ? ` · ~${Math.round(est)}€` : ""}`
      : `Touchez les bouteilles à sélectionner`;
    return `
      <div class="bulk-bar" id="bulk-bar">
        <div class="bulk-info">${label}</div>
        <div class="bulk-actions">
          <button type="button" class="bulk-btn bulk-btn--move" id="bulk-move" ${n === 0 ? "disabled" : ""}>🚚 Déplacer</button>
          <button type="button" class="bulk-btn bulk-btn--release" id="bulk-release" ${n === 0 ? "disabled" : ""}>🤝 Vendre / Offrir</button>
          <button type="button" class="bulk-btn bulk-btn--remove" id="bulk-remove" ${n === 0 ? "disabled" : ""}>🗑️ Retirer</button>
          <button type="button" class="bulk-btn bulk-btn--cancel" id="bulk-cancel" title="Quitter la sélection">✕</button>
        </div>
      </div>`;
  }

  _updateBulkBar() {
    const zone = this.shadowRoot?.getElementById("bulk-bar-zone");
    if (!zone) return;
    zone.innerHTML = this._renderBulkBarHTML();
    this._bindBulkBar();
  }

  _bindBulkBar() {
    const s = this.shadowRoot;
    if (!s) return;
    s.getElementById("bulk-cancel")?.addEventListener("click", () => this._toggleBulkMode(false));
    s.getElementById("bulk-release")?.addEventListener("click", () => {
      if (!this._bulkSel.size) return;
      this._openModal("release", { items: [...this._bulkSel.values()] });
    });
    s.getElementById("bulk-move")?.addEventListener("click", () => {
      if (!this._bulkSel.size) return;
      this._openModal("bulkmove", { items: [...this._bulkSel.values()] });
    });
    const btnRm = s.getElementById("bulk-remove");
    const btnRel = s.getElementById("bulk-release");
    btnRm?.addEventListener("click", async () => {
      if (!this._bulkSel.size) return;
      const items = [...this._bulkSel.values()];
      if (!(await this._confirm(
        `Retirer ${items.length} bouteille${items.length > 1 ? "s" : ""} de la cave ?\n\n` +
        `Aucune entrée ne sera ajoutée au journal des ventes/cadeaux.`
      ))) return;
      btnRm.disabled = true;
      btnRel && (btnRel.disabled = true);
      btnRm.textContent = "⏳...";
      try {
        await this._hass.callService(DOMAIN, "release_bottles", { items, reason: "remove" });
        this._bulkMode = false;
        this._bulkSel.clear();
        await this._refreshAfterWrite();
        this._showToast("success", `${items.length} bouteille${items.length > 1 ? "s" : ""} retirée${items.length > 1 ? "s" : ""} ✓`);
      } catch (err) {
        this._showToast("error", "Erreur : " + (err.message || err));
        this._updateBulkBar();
      }
    });
  }

  _toggleBulkMode(force) {
    this._bulkMode = typeof force === "boolean" ? force : !this._bulkMode;
    if (this._bulkMode) {
      this._hideBottlePanel();
    } else {
      this._bulkSel.clear();
      this.shadowRoot?.querySelectorAll(".dot--bulk").forEach((d) => d.classList.remove("dot--bulk"));
    }
    this.shadowRoot?.querySelector(".card")?.classList.toggle("card--bulk", this._bulkMode);
    this.shadowRoot?.querySelector('.h2-stat[data-act="bulk"]')?.classList.toggle("on", this._bulkMode);
    this._three?.syncBulk?.();
    this._updateBulkBar();
  }

  _toggleBulkItem(wineId, rackId, slot, dotEl) {
    if (!wineId || !rackId || isNaN(slot)) return;
    const k = this._bulkKey(rackId, slot);
    if (this._bulkSel.has(k)) {
      this._bulkSel.delete(k);
      dotEl?.classList.remove("dot--bulk");
    } else {
      this._bulkSel.set(k, { wine_id: wineId, rack_id: rackId, slot });
      dotEl?.classList.add("dot--bulk");
    }
    this._three?.syncBulk?.();
    this._updateBulkBar();
  }

  // Page "À ouvrir" : 4 onglets depuis v7.0.1 (Accords, Envie de…, Apogée, Occasions)
  // Section « À ouvrir » de la fenêtre Sommelier : que boire, parmi ce que j'ai
  _openPaneHTML() {
    const tab = this._filterTab;
    const occBtns = EVENT_TYPES.filter(e => e.v).map(e =>
      `<button class="occ-btn ${this._occasionFilter === e.v ? "active" : ""}" data-occ="${e.v}">${e.emoji} ${e.l}</button>`
    ).join("");
    const TABS = [["accords", "🍽️", "Accords"], ["envie", "🍷", "Envie de…"], ["apogee", "🕐", "Apogée"], ["occasions", "🥂", "Occasions"]];
    const panel = (k, html) => `<div class="sub-panel ${tab === k ? "active" : ""}" data-panel="${k}">${html}</div>`;
    return `
      <div class="sub-tabs">${TABS.map(([k, i, l]) =>
        `<button class="sub-tab ${tab === k ? "active" : ""}" data-tab="${k}">${i} ${l}</button>`).join("")}</div>
      ${panel("accords", this._accordsHTML())}
      ${panel("envie", this._envieHTML())}
      ${panel("apogee", this._apogeeHTML())}
      ${panel("occasions", `
        <div class="occ-hint">Choisissez une occasion : la fenêtre se ferme et les bouteilles concernées s'affichent en surbrillance dans la cave.</div>
        <div class="occ-btns">
          <button class="occ-btn ${!this._occasionFilter ? "active" : ""}" data-occ="">Tout afficher</button>
          ${occBtns}
        </div>`)}`;
  }

  // ── APOGÉE : état d'une bouteille selon ses dates et l'année courante ──
  // États d'apogée (v7.0.0, fenêtres affinées) :
  //   now  = AUJOURD'HUI dans la fenêtre [drink_from, drink_until] — y compris
  //          en fin de fenêtre : c'est là que l'urgence est maximale, le tri
  //          par drink_until croissant (top 10) fait remonter ces vins en tête
  //   soon = la fenêtre s'ouvre dans les 2 ans
  //   keep = la fenêtre s'ouvre au-delà de 2 ans
  //   past = la fenêtre est dépassée
  _apogeeState(w) {
    const now = new Date().getFullYear();
    const from = parseInt(w.drink_from) || 0;
    const until = parseInt(w.drink_until) || 0;
    if (!from && !until) return "none";
    if (until && until < now) return "past";
    if (from && from > now) return (from <= now + 2) ? "soon" : "keep";
    return "now";
  }

  // Urgence d'un vin « à boire » : fin de fenêtre la plus proche d'abord ;
  // à fin égale, la fenêtre ouverte depuis le plus longtemps passe devant
  _apogeeUrgencySort(a, b) {
    const ua = parseInt(a.drink_until) || 9999, ub = parseInt(b.drink_until) || 9999;
    if (ua !== ub) return ua - ub;
    return (parseInt(a.drink_from) || 0) - (parseInt(b.drink_from) || 0);
  }

  // ── Filtres du Profil de garde (v7.0.1) : couleur de vin + région ──────────
  // this._apoColor ("" = toutes) et this._apoRegion ("" = toutes) s'appliquent
  // au graphique, aux compteurs d'état, au top priorités et aux listes.
  _apoFilteredWines() {
    let wines = this._data?.wines || [];
    if (this._apoColor)  wines = wines.filter(w => (w.type || "red") === this._apoColor);
    if (this._apoRegion) wines = wines.filter(w => (w.region || "").trim() === this._apoRegion);
    return wines;
  }

  _apoRegionsList() {
    const set = new Set();
    for (const w of (this._data?.wines || [])) {
      const r = (w.region || "").trim();
      if (r) set.add(r);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }

  // Rendu d'une bouteille pour une liste (réutilisé Apogée + Accords)
  // ── Étiquette de vin générée (style « vraie étiquette », sobre) ──
  // Styles inline en em → autonome et scalable (la taille est pilotée par le conteneur).
  // Affichée en grand sur la fiche et en miniature sur l'aperçu. S'adapte si des infos manquent.
  _wineLabelHTML(w) {
    const producer = (w.producer || "").trim();
    const name = (w.name || "Sans nom").trim();
    const showProducer = producer && producer.toLowerCase() !== name.toLowerCase();
    const appellation = (w.appellation || "").trim();
    const vintage = (w.vintage || "").toString().trim();
    const regionLine = [w.region, w.country].filter(Boolean).map(s => String(s).trim()).filter(Boolean).join(" · ");
    return `
      <div class="mm-wlabel" style="background:linear-gradient(180deg,#f7f1e6,#ece2cf);border:0.09em solid #b9ab8f;border-radius:0.45em;padding:1.1em 1em;box-shadow:0 0.4em 1.2em rgba(0,0,0,0.45);">
        <div style="border:0.09em solid #bfa04f;border-radius:0.25em;padding:1em 0.8em;text-align:center;">
          ${showProducer ? `<div style="font-size:0.8em;letter-spacing:0.18em;color:#5a4632;text-transform:uppercase;line-height:1.25;">${esc(producer)}</div>
          <div style="height:0.07em;width:55%;margin:0.45em auto 0.55em;background:#bfa04f;opacity:0.55;"></div>` : ""}
          <div style="font-family:Georgia,'Times New Roman',serif;font-size:1.65em;font-weight:bold;color:#241a12;line-height:1.12;">${esc(name)}</div>
          ${appellation ? `<div style="font-size:0.85em;font-style:italic;color:#4a3826;margin-top:0.4em;line-height:1.2;">${esc(appellation)}</div>` : ""}
          ${vintage ? `<div style="font-family:Georgia,serif;font-size:1.9em;font-weight:bold;color:#3a2a1c;letter-spacing:0.08em;margin-top:0.5em;">${esc(vintage)}</div>` : ""}
          ${regionLine ? `<div style="font-size:0.64em;letter-spacing:0.13em;color:#6a5946;text-transform:uppercase;margin-top:0.45em;line-height:1.2;">${esc(regionLine)}</div>` : ""}
          <div style="font-size:0.58em;color:#9c8a6a;opacity:0.75;margin-top:0.75em;letter-spacing:0.02em;">🍷 Millésime</div>
        </div>
      </div>`;
  }

  _miniWineRow(w, extra = "") {
    const t = WINE_TYPES[w.type] || WINE_TYPES.red;
    const n = (w.slots || []).length;
    const apo = (w.drink_from || w.drink_until)
      ? `${esc(w.drink_from || "?")}–${esc(w.drink_until || "?")}` : "";
    const sub = [w.appellation, w.region].filter(Boolean).map(esc).join(" · ");
    return `
      <div class="vlist-wine ap-wine" data-wine="${esc(w.id)}">
        <div class="vlist-wine-top">
          <span class="vlist-wine-name"><span class="rk-dot" style="background:${t.color}"></span>${esc(w.name || "Sans nom")}${w.vintage ? ` <i>${esc(w.vintage)}</i>` : ""}</span>
          <span class="vlist-wine-tail">
            ${extra}
            <span class="rk-slot">×${n}</span>
            <span class="vlist-wine-price">${w.price ? Math.round(w.price) + "€" : ""}</span>
          </span>
        </div>
        ${(sub || apo) ? `<div class="vlist-wine-meta">${sub ? `<span class="vm">📍 ${sub}</span>` : ""}${apo ? `<span class="vm">🕐 ${apo}</span>` : ""}</div>` : ""}
      </div>`;
  }

  // Onglet Apogée : toutes les bouteilles, chacune avec sa courbe de garde
  _apogeeHTML() {
    const Y = new Date().getFullYear(), wines = this._apoFilteredWines();
    const nb = (l) => l.reduce((a, w) => a + (w.slots || []).length, 0);
    const G = { past: [], now: [], soon: [], keep: [], none: [] };
    wines.forEach((w) => G[this._apogeeState(w)].push(w));
    const F = (w) => parseInt(w.drink_from) || 0, U = (w) => parseInt(w.drink_until) || 0;
    for (const k of ["past", "now"]) G[k].sort((x, y) => this._apogeeUrgencySort(x, y));
    for (const k of ["soon", "keep"]) G[k].sort((x, y) => F(x) - F(y) || U(x) - U(y));
    const S = { past: ["Dépassés", "Apogée dépassée"], now: ["À boire", "À boire maintenant"], soon: ["Bientôt", "Bientôt prêts"], keep: ["À garder", "À garder"] };
    const W = 300, BASE = 27;
    const section = (k) => {
      const l = G[k];
      // Échelle propre au groupe : chaque vin y tient en entier
      let lo = Math.min(Y - 1, ...l.map((w) => F(w) || U(w) - 3 || Y)) - 1, hi = Math.max(Y + 1, ...l.map((w) => U(w) || F(w) + 3 || Y)) + 1;
      if (k === "past") hi = Y + 1;
      const X = (y) => (y - lo) / (hi - lo) * W, span = hi - lo, step = span > 24 ? 10 : span > 11 ? 5 : 2, ticks = [];
      for (let y = Math.ceil(lo / step) * step; y < hi; y += step) if (Math.abs(X(y) - X(Y)) > 34 && X(y + 0.5) > 14 && X(y + 0.5) < W - 14) ticks.push(y);
      const xn = X(Y + 0.5), pc = (x) => (x / W * 100).toFixed(2) + "%";
      const rows = l.map((w) => {
        const t = WINE_TYPES[w.type] || WINE_TYPES.red, f = F(w) || U(w) - 3, u = U(w) || F(w) + 3, n = (w.slots || []).length;
        const x1 = X(f), x2 = X(u + 1), up = Math.min(14, (x2 - x1) * 0.3), h = 21, m = (a, b, q) => (a + (b - a) * q).toFixed(1);
        // Montée, plateau, déclin
        const d = `M${x1.toFixed(1)} ${BASE} C${m(x1, x1 + up, 0.6)} ${BASE} ${m(x1, x1 + up, 0.5)} ${BASE - h} ${(x1 + up).toFixed(1)} ${BASE - h} L${(x2 - up).toFixed(1)} ${BASE - h} C${m(x2 - up, x2, 0.5)} ${BASE - h} ${m(x2 - up, x2, 0.4)} ${BASE} ${x2.toFixed(1)} ${BASE} Z`;
        const id = "az" + esc(w.id), col = t.color, ago = Y - u;
        const say = k === "past" ? `${ago} an${ago > 1 ? "s" : ""} de trop` : k === "now" ? (u === Y && U(w) ? "cette année" : U(w) ? `jusqu'en ${u}` : `depuis ${f}`) : `dès ${f}`;
        return `<div class="az-row az-${k}">
          <button class="az-main" data-wine="${esc(w.id)}">
            <span class="az-ico">${this._portraitHTML(w, 24)}</span>
            <span class="az-txt">
              <span class="az-l1"><span class="az-name">${esc(w.name || "Sans nom")}${w.vintage ? ` <span class="az-vint">${esc(w.vintage)}</span>` : ""}</span><b class="az-say">${say}</b></span>
              <span class="az-l2"><em style="color:${inkOf(t)}">${t.label}</em>${w.appellation || w.region ? ` · ${esc(w.appellation || w.region)}` : ""}${n > 1 ? ` · ${n} bouteilles` : ""}</span>
              <svg class="az-svg" viewBox="0 0 ${W} 31" preserveAspectRatio="none" aria-hidden="true">
                <defs><clipPath id="${id}"><rect x="${xn.toFixed(1)}" y="0" width="${W}" height="31"/></clipPath></defs>
                <line x1="0" x2="${W}" y1="${BASE}" y2="${BASE}" class="az-base"/>
                <path d="${d}" fill="${col}" opacity="0.3"/>${k === "past" ? "" : `<path d="${d}" fill="${col}" opacity="0.95" clip-path="url(#${id})"/>`}
                <path d="${d}" fill="none" stroke="${col}" stroke-width="1.4" vector-effect="non-scaling-stroke"/>
                <line x1="${xn.toFixed(1)}" x2="${xn.toFixed(1)}" y1="1" y2="${BASE + 3}" class="az-today" vector-effect="non-scaling-stroke"/>
              </svg>
            </span></button>
          <button class="az-pin" data-loc="${esc(w.id)}" title="Localiser dans la cave" aria-label="Localiser ${esc(w.name || "ce vin")} dans la cave"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="6.5"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg></button>
        </div>`;
      }).join("");
      const b = nb(l);
      return `<section class="az-sec"><div class="az-head"><h4>${S[k][1]}<span>${l.length} vin${l.length > 1 ? "s" : ""}${b !== l.length ? `, ${b} bouteilles` : ""}</span></h4>
        <div class="az-axis"><div>${ticks.map((y) => `<i style="left:${pc(X(y + 0.5))}">${y}</i>`).join("")}<i class="az-y" style="left:${pc(xn)}">${Y}</i></div></div></div>${rows}</section>`;
    };
    const sel = this._apoSel && G[this._apoSel].length ? this._apoSel : "", keys = Object.keys(S).filter((k) => G[k].length);
    const opt = (v, l, on) => `<option value="${esc(v)}" ${on ? "selected" : ""}>${esc(l)}</option>`;
    return `
      <div class="az-tiles">${Object.keys(S).map((k) => `<button class="az-tile az-t-${k}" data-sel="${k}" aria-pressed="${sel === k}" ${G[k].length ? "" : "disabled"}><b>${nb(G[k])}</b><span>${S[k][0]}</span></button>`).join("")}</div>
      <div class="apo-filters">
        <select class="mm-input apo-fsel" id="apo-f-color" aria-label="Couleur">${opt("", "Toutes couleurs", false)}${Object.entries(WINE_TYPES).map(([v, t]) => opt(v, t.label, this._apoColor === v)).join("")}</select>
        <select class="mm-input apo-fsel" id="apo-f-region" aria-label="Région">${opt("", "Toutes régions", false)}${this._apoRegionsList().map((r) => opt(r, r, this._apoRegion === r)).join("")}</select>
      </div>
      ${keys.length || G.none.length ? keys.filter((k) => !sel || k === sel).map(section).join("")
        : `<div class="acc-empty">${this._apoColor || this._apoRegion ? "Aucun vin ne correspond aux filtres." : "Aucune date d'apogée renseignée. Lancez « Compléter les fiches » dans les options."}</div>`}
      ${G.none.length && !sel ? `<section class="az-sec"><div class="az-head"><h4>Sans dates<span>${G.none.length} vin${G.none.length > 1 ? "s" : ""}${nb(G.none) !== G.none.length ? `, ${nb(G.none)} bouteilles` : ""}</span></h4></div>${G.none.map((w) => {
        const t = WINE_TYPES[w.type] || WINE_TYPES.red, n = (w.slots || []).length;
        return `<div class="az-row"><button class="az-main" data-wine="${esc(w.id)}"><span class="az-ico">${this._portraitHTML(w, 24)}</span>
          <span class="az-txt az-txt--mid"><span class="az-l1"><span class="az-name">${esc(w.name || "Sans nom")}${w.vintage ? ` <span class="az-vint">${esc(w.vintage)}</span>` : ""}</span></span><span class="az-l2"><em style="color:${inkOf(t)}">${t.label}</em>${w.appellation || w.region ? ` · ${esc(w.appellation || w.region)}` : ""}${n > 1 ? ` · ${n} bouteilles` : ""}</span><span class="az-l2">Apogée à compléter</span></span></button>
          <button class="az-pin" data-loc="${esc(w.id)}" aria-label="Localiser ${esc(w.name || "ce vin")} dans la cave"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="6.5"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg></button></div>`; }).join("")}</section>` : ""}`;
  }

  // Service (v8.0.2) : température et carafe, déduites de la couleur, de l'âge et des tanins.
  // Calculé sur place : aucun appel à l'IA.
  _serveOf(w) {
    const tan = parseInt((String(w.structure_profile || "").match(/Tanins:(\d+)/) || [])[1]) || 0, v = parseInt(w.vintage) || 0, age = v ? new Date().getFullYear() - v : 0;
    if (w.type === "sparkling") return { temp: "6 à 8 °C", air: "Pas de carafe", tip: "Au frais debout 3 h avant." };
    if (w.type === "rose") return { temp: "8 à 10 °C", air: "Pas de carafe", tip: "Sortir du réfrigérateur 10 min avant." };
    if (w.type === "dessert") return { temp: "8 à 10 °C", air: "Pas de carafe", tip: "Se garde quelques jours ouvert, au frais." };
    if (w.type === "white") return { temp: age > 5 ? "11 à 13 °C" : "9 à 11 °C", air: age > 5 ? "Ouvrir 20 min avant" : "Pas de carafe", tip: "Trop froid, il perd ses arômes." };
    if (age > 20) return { temp: "16 à 17 °C", air: "Ouvrir juste avant", tip: "Vin âgé : à laisser debout la veille, puis à verser doucement." };
    if (tan >= 65) return { temp: "16 à 18 °C", air: age && age > 10 ? "Carafe 30 min" : "Carafe 1 à 2 h", tip: "Tanins marqués : l'air les assouplit." };
    return { temp: "14 à 16 °C", air: "Ouvrir 30 min avant", tip: "Souple : une carafe n'est pas utile." };
  }
  _serveHTML(w) {
    const s = this._serveOf(w);
    return `<div class="sv">
      <div class="sv-i"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M9 13.6V5a3 3 0 0 1 6 0v8.6a4.6 4.6 0 1 1-6 0Z"/><path d="M12 9v7.2"/><circle cx="12" cy="17.2" r="1.7" fill="currentColor" stroke="none"/></svg><span><small>Servir à</small><b>${esc(s.temp)}</b></span></div>
      <div class="sv-i"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"><path d="M9.6 2.8h4.8M10.4 2.8v6.4c0 2.3-5.9 4.3-5.9 8.6 0 2 1.4 3.4 3.4 3.4h8.2c2 0 3.4-1.4 3.4-3.4 0-4.3-5.9-6.3-5.9-8.6V2.8"/><path d="M5.6 15.4c2.2-1 4.2.8 6.4 0s4.2-1 6.4 0"/></svg><span><small>Aérer</small><b>${esc(s.air)}</b></span></div>
      ${s.tip ? `<p>${esc(s.tip)}</p>` : ""}</div>`;
  }

  // ── ACCORDS : score d'une bouteille pour un plat donné ──
  _matchScore(w, dish) {
    const norm = (s) => (s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    let score = 0;
    const pairing = norm(w.food_pairing);
    // 1) Correspondance avec les accords générés par l'IA (le plus fiable)
    for (const k of (dish.kw || [])) { if (pairing && pairing.includes(norm(k))) score += 10; }
    // 2) Type de vin idéal
    if ((dish.types || []).includes(w.type)) score += 4;
    // 3) Caractéristiques (notes de dégustation)
    const notes = norm(w.tasting_notes);
    for (const n of (dish.notes || [])) { if (notes && notes.includes(norm(n))) score += 2; }
    return score;
  }

  _accordsHTML() {
    // v7.0.0 : deux modes — « Un plat » (bibliothèque locale + IA auto) et
    // « Menu complet » (3 services, l'IA choisit 1-2 bouteilles DE LA CAVE)
    const fams = Object.keys(FOOD_LIBRARY);
    const famOpts = fams.map(f => `<option value="${esc(f)}">${esc(f)}</option>`).join("");
    const mode = this._accMode || "dish";
    return `
      <div class="seg3 seg3--sub acc-mode" id="acc-mode">
        <button type="button" class="seg3-btn ${mode === "dish" ? "active" : ""}" data-mode="dish">🍽️<span class="seg3-lbl">Un plat</span></button>
        <button type="button" class="seg3-btn ${mode === "menu" ? "active" : ""}" data-mode="menu">🍷<span class="seg3-lbl">Menu complet</span></button>
      </div>
      <div class="acc-pane" id="acc-pane-dish" style="display:${mode === "dish" ? "block" : "none"}">
        <div class="acc-hint">🍽️ <b>${FOOD_COUNT} plats référencés</b> — tapez un plat, ou parcourez les catégories : l'app propose les bouteilles de votre cave qui s'accordent le mieux.</div>
        <div class="acc-searchwrap">
          <input type="text" class="mm-input acc-search" id="acc-search" placeholder="🍽️ Quel plat ? (ex. bœuf bourguignon, curry de poulet, raclette…)" autocomplete="off">
          <button class="acc-go" id="acc-go">Trouver</button>
        </div>
        <div class="acc-or">— ou parcourir —</div>
        <div class="acc-selects">
          <select class="mm-input acc-sel" id="acc-fam"><option value="">— Famille —</option>${famOpts}</select>
          <select class="mm-input acc-sel" id="acc-cat" disabled><option value="">— Catégorie —</option></select>
          <select class="mm-input acc-sel" id="acc-dish" disabled><option value="">— Plat —</option></select>
        </div>
        <div class="acc-list" id="acc-list"></div>
      </div>
      <div class="acc-pane" id="acc-pane-menu" style="display:${mode === "menu" ? "block" : "none"}">
        <div class="acc-hint">🍷 Décrivez le repas : le sommelier IA choisit <b>1 à 2 bouteilles de votre cave</b> qui couvrent l'ensemble — pas besoin d'ouvrir trois bouteilles à deux ! Un champ peut rester vide.</div>
        <div class="acc-menu-fields">
          <label class="acc-menu-lbl">🥗 Entrée</label>
          <input type="text" class="mm-input" id="menu-starter" placeholder="ex. velouté de potimarron" autocomplete="off">
          <label class="acc-menu-lbl">🍖 Plat</label>
          <input type="text" class="mm-input" id="menu-main" placeholder="ex. côte de bœuf, gratin dauphinois" autocomplete="off">
          <label class="acc-menu-lbl">🍰 Dessert</label>
          <input type="text" class="mm-input" id="menu-dessert" placeholder="ex. tarte tatin" autocomplete="off">
        </div>
        <button class="acc-go acc-menu-go" id="menu-go">🍷 Choisir dans ma cave</button>
        <div class="acc-list" id="acc-menu-result"></div>
      </div>`;
  }

  // Construit un "profil de plat" depuis un texte libre via la table d'ingrédients
  _dishFromText(text) {
    const norm = (s) => (s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const q = norm(text);
    if (!q) return null;
    const types = {}, notes = {}, kw = [];
    let matched = 0;
    for (const [syns, prof] of PAIR_KEYWORDS) {
      if (syns.some(s => q.includes(norm(s)))) {
        matched++;
        kw.push(...syns);
        for (const t of (prof.types || [])) types[t] = (types[t] || 0) + 1;
        for (const n of (prof.notes || [])) notes[n] = (notes[n] || 0) + 1;
      }
    }
    if (!matched) return { kw: [text], types: [], notes: [], unknown: true };
    // garde les types/notes les plus fréquents
    const top = (obj) => Object.entries(obj).sort((a, b) => b[1] - a[1]).map(e => e[0]);
    return { kw, types: top(types), notes: top(notes), unknown: false };
  }

  // Rendu d'une liste de résultats d'accords (commun local + IA)
  _renderAccordsResults(list, items, { approx = false, ai = false } = {}) {
    const wines = this._data?.wines || [];
    if (!items.length) {
      list.innerHTML = `<div class="acc-empty">Aucune bouteille adaptée dans votre cave pour ce plat.</div>`;
      return;
    }
    const badge = (s) => s >= 14 ? `<span class="acc-badge acc-top">★ idéal</span>`
                      : s >= 10 ? `<span class="acc-badge">très bon</span>`
                      : s >= 4  ? `<span class="acc-badge acc-ok">bon</span>` : `<span class="acc-badge acc-low">proche</span>`;
    const head = ai ? `<div class="acc-aibadge">✨ Sélection IA selon votre cave</div>`
              : approx ? `<div class="acc-approx">Aucun accord parfait en local — voici les plus proches :</div>` : "";
    list.innerHTML = head + `<div class="vlist">${items.map(x => {
      const reason = x.reason ? `<div class="acc-reason">${esc(x.reason)}</div>` : "";
      return this._miniWineRow(x.w, ai ? "" : badge(x.s)) + reason;
    }).join("")}</div>`;
    list.querySelectorAll(".ap-wine[data-wine]").forEach((row) =>
      row.addEventListener("click", () => {
        const w = wines.find(x => x.id === row.dataset.wine);
        if (w) this._locateBottle(w);
      })
    );
  }

  // Matching local pour un profil de plat → bouteilles scorées
  _localMatch(dish) {
    const wines = this._data?.wines || [];
    const scored = wines.map(w => ({ w, s: this._matchScore(w, dish) })).sort((a, b) => b.s - a.s);
    const strong = scored.filter(x => x.s >= 4);
    if (strong.length) return { items: strong.slice(0, 30), approx: false };
    return { items: scored.filter(x => x.s > 0).slice(0, 10), approx: true };
  }

  // Appel IA : Gemini choisit parmi la cave
  // v7.0.0 : deux modes d'appel.
  //  - manuel (bouton ✨) : l'attente remplace la liste, comme avant ;
  //  - auto (keepLocal)   : le résultat LOCAL reste affiché — instantané — et
  //    l'IA le remplace silencieusement quand elle répond. En cas d'absence de
  //    clé, on mémorise (this._noKey) pour ne plus re-tenter dans la session.
  async _aiPairing(dish, list, { keepLocal = false } = {}) {
    let hint = null;
    if (keepLocal) {
      hint = document.createElement("div");
      hint.className = "acc-ai-hint";
      hint.innerHTML = `<span class="mm-spinner"></span> L'IA affine avec votre cave…`;
      list.appendChild(hint);
    } else {
      list.innerHTML = `<div class="acc-loading"><span class="mm-spinner"></span> L'IA choisit dans votre cave…</div>`;
    }
    try {
      const res = await this._hass.connection.sendMessagePromise({ type: "millesime/pair_food", dish });
      const wines = this._data?.wines || [];
      if (res?.error) {
        if (res.error === "no_key") this._noKey = true;      // plus d'auto-IA cette session
        hint?.remove();
        if (!keepLocal)
          list.innerHTML = `<div class="acc-empty">IA indisponible (${esc(res.error)}). Réessayez plus tard.</div>`;
        return;
      }
      const items = (res?.results || [])
        .map(r => ({ w: wines.find(w => w.id === r.id), reason: r.reason }))
        .filter(x => x.w);
      hint?.remove();
      if (keepLocal && !items.length) return;                // rien de mieux : on garde le local
      this._renderAccordsResults(list, items, { ai: true });
    } catch (e) {
      hint?.remove();
      if (!keepLocal) list.innerHTML = `<div class="acc-empty">Erreur IA. Réessayez plus tard.</div>`;
    }
  }

  _bindApogee(box) {
    const wines = this._apoFilteredWines();
    // v7.0.1 : filtres couleur / région → on reconstruit le panneau entier
    // (compteurs et listes) avec le filtre appliqué
    const rebind = () => {
      const panel = box.querySelector('[data-panel="apogee"]');
      if (!panel) return;
      panel.innerHTML = this._apogeeHTML();
      this._bindApogee(box);
    };
    box.querySelector("#apo-f-color")?.addEventListener("change", (e) => {
      this._apoColor = e.target.value || "";
      rebind();
    });
    box.querySelector("#apo-f-region")?.addEventListener("change", (e) => {
      this._apoRegion = e.target.value || "";
      rebind();
    });
    box.querySelectorAll("[data-sel]").forEach((b) => b.addEventListener("click", () => {
      this._apoSel = this._apoSel === b.dataset.sel ? "" : b.dataset.sel; rebind();
    }));
    this._fillPortraits(box.querySelector('[data-panel="apogee"]') || box);
    const byId = (id) => wines.find((x) => x.id === id);
    box.querySelectorAll(".az-main").forEach((r) => r.addEventListener("click", () => this._openModal("detail", { wine: byId(r.dataset.wine) })));
    box.querySelectorAll(".az-pin").forEach((r) => r.addEventListener("click", () => this._locateBottle(byId(r.dataset.loc))));
  }

  // ── « Envie de… » (v7.0.1) ──────────────────────────────────────────────────
  // Parfois on veut simplement boire un bon vin, sans occasion ni plat : on
  // choisit le profil aromatique du moment (+ couleur éventuelle) et le
  // sommelier IA propose UNE bouteille de la cave — bon profil, bonne apogée —
  // avec son PRIX affiché pour aider à trancher. Repli local (scoring sur
  // aroma_profile) si l'IA est indisponible.
  // ── Structure (v7.1.0) ─────────────────────────────────────────────────────
  // Axes de dégustation stockés (0-100 indépendants) + chips grand public de
  // « Envie de… » mappées sur ces axes (+1 = recherché élevé, -1 = recherché bas)
  static STRUCTURE_AXES = ["Tanins", "Corps", "Acidité", "Gras", "Alcool", "Persistance"];
  static STRUCTURE_CHIPS = [
    { l: "Tannique",        axis: "Tanins",      dir: +1 },
    { l: "Souple",          axis: "Tanins",      dir: -1 },
    { l: "Corsé",           axis: "Corps",       dir: +1 },
    { l: "Léger",           axis: "Corps",       dir: -1 },
    { l: "Vif & frais",     axis: "Acidité",     dir: +1 },
    { l: "Rond & moelleux", axis: "Gras",        dir: +1 },
    { l: "Puissant",        axis: "Alcool",      dir: +1 },
    { l: "Long en bouche",  axis: "Persistance", dir: +1 },
  ];

  // Glossaires ℹ️ (v7.1.0) — définitions d'une ligne pour les non-initiés
  static GLOSSARY = {
    aroma: [
      ["Fruité", "fruits frais, mûrs ou confits : agrumes, fruits rouges, noirs, exotiques"],
      ["Floral", "rose, violette, acacia, tilleul"],
      ["Végétal", "herbe coupée, buis, poivron, menthe"],
      ["Minéral", "pierre à fusil, craie, silex, iode"],
      ["Épicé", "poivre, réglisse, cannelle, girofle"],
      ["Boisé", "vanille, cèdre, notes de fût"],
      ["Empyreumatique", "fumé, grillé, torréfié, café, cacao"],
      ["Animal", "cuir, gibier, musc"],
      ["Fermentaire", "beurre, brioche, levure — issus de la fermentation"],
      ["Sous-bois", "champignon, humus, truffe, feuille morte"],
      ["Évolution", "fruits secs, miel, cire : la maturité du vin"],
    ],
    structure: [
      ["Tanins", "astringence qui assèche le palais"],
      ["Corps", "densité et volume en bouche"],
      ["Acidité", "fraîcheur, vivacité qui fait saliver"],
      ["Gras", "onctuosité, texture enveloppante"],
      ["Alcool", "chaleur perçue en fin de bouche"],
      ["Persistance", "durée des arômes après la gorgée, en caudalies"],
    ],
    envieStructure: [
      ["Tannique", "du grip, des tanins présents"],
      ["Souple", "tanins fondus, tout en douceur"],
      ["Corsé", "riche et dense"],
      ["Léger", "facile, digeste"],
      ["Vif & frais", "la tension qui désaltère"],
      ["Rond & moelleux", "caressant, enrobé"],
      ["Puissant", "intense et chaleureux"],
      ["Long en bouche", "des arômes qui durent"],
    ],
  };

  // Bouton ℹ️ + panneau glossaire dépliable (un tap ouvre, un tap referme)
  _glossHTML(key, id) {
    const rows = (this.constructor.GLOSSARY[key] || [])
      .map(([t, d]) => `<p class="gl-row"><b>${esc(t)}</b> — ${esc(d)}</p>`).join("");
    return {
      btn: `<button type="button" class="gl-info" data-gl="${id}" aria-label="Définitions" title="Définitions">i</button>`,
      panel: `<div class="gl-panel" id="gl-${id}" hidden>${rows}</div>`,
    };
  }

  _bindGloss(box) {
    box.querySelectorAll(".gl-info").forEach((b) =>
      b.addEventListener("click", () => {
        const p = box.querySelector(`#gl-${b.dataset.gl}`);
        if (!p) return;
        p.hidden = !p.hidden;
        b.classList.toggle("on", !p.hidden);
      })
    );
  }

  _envieHTML() {
    const fams = this.constructor.AROMA_FAMILIES;
    // v7.1.0 : classe PROPRE .envie-chip (plus de .occ-btn partagé — c'était la
    // cause de la fermeture de la fenêtre à chaque sélection de critère)
    const chips = fams.map(f =>
      `<button type="button" class="envie-chip ${(this._envieWants || []).includes(f) ? "active" : ""}" data-fam="${esc(f)}">${esc(f)}</button>`
    ).join("");
    const sChips = this.constructor.STRUCTURE_CHIPS.map(c =>
      `<button type="button" class="envie-chip envie-chip--s ${(this._envieWantsS || []).includes(c.l) ? "active" : ""}" data-schip="${esc(c.l)}">${esc(c.l)}</button>`
    ).join("");
    const colorOpts = [`<option value="">🍷 Peu importe la couleur</option>`]
      .concat(Object.entries(WINE_TYPES).map(([v, t]) =>
        `<option value="${v}" ${this._envieColor === v ? "selected" : ""}>${t.emoji} ${t.label}</option>`))
      .join("");
    const gA = this._glossHTML("aroma", "envie-a");
    const gS = this._glossHTML("envieStructure", "envie-s");
    return `
      <div class="occ-hint">Envie d'un bon vin, tout simplement ? Choisissez le profil du moment :
        le sommelier propose <b>une seule bouteille</b> de votre cave, au bon profil et à la bonne apogée — avec son prix.</div>
      <div class="envie-grp">🌸 Arômes ${gA.btn}</div>
      ${gA.panel}
      <div class="envie-chips" id="envie-chips">${chips}</div>
      <div class="envie-grp">🍷 Structure ${gS.btn}</div>
      ${gS.panel}
      <div class="envie-chips" id="envie-chips-s">${sChips}</div>
      <select class="mm-input envie-color" id="envie-color">${colorOpts}</select>
      <button class="acc-go envie-go" id="envie-go">🍷 Envie de… trouver mon vin</button>
      <div class="acc-list" id="envie-result"></div>`;
  }

  // Repli local : score = intensités des familles aromatiques choisies
  // + adéquation de STRUCTURE (v7.1.0 : sur structure_profile si présent,
  // sinon heuristique par type/région), bonus apogée « à boire maintenant ».
  _parseStructureProfile(str_) {
    if (!str_ || typeof str_ !== "string") return null;
    const norm = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const byNorm = Object.fromEntries(this.constructor.STRUCTURE_AXES.map(a => [norm(a), a]));
    const out = {};
    for (const part of str_.split(/[|,;]/)) {
      const m = part.match(/^\s*([^:%]+?)\s*[:\s]\s*(\d{1,3})\s*%?\s*$/);
      if (!m) continue;
      const ax = byNorm[norm(m[1])];
      if (ax) out[ax] = Math.max(0, Math.min(100, parseInt(m[2])));
    }
    return Object.keys(out).length >= 2 ? out : null;
  }

  _envieStructureScore(w, wantsS) {
    if (!wantsS.length) return 0;
    const chips = this.constructor.STRUCTURE_CHIPS.filter(c => wantsS.includes(c.l));
    const sp = this._parseStructureProfile(w.structure_profile);
    if (sp) {
      // Données réelles : dir +1 → l'axe compte positivement ; dir -1 → on
      // récompense un axe BAS (100 - valeur)
      return chips.reduce((a, c) => {
        const v = sp[c.axis];
        if (v == null) return a;
        return a + (c.dir > 0 ? v : 100 - v);
      }, 0);
    }
    // Heuristique de secours (fiches pas encore complétées) : type + région
    const reg = ((w.region || "") + " " + (w.appellation || "")).toLowerCase();
    let s = 0;
    for (const c of chips) {
      if (c.l === "Tannique")
        s += (w.type === "red" ? 40 : 0) + (/madiran|cahors|bordeaux|medoc|saint-est|sud-ouest/.test(reg) ? 30 : 0);
      if (c.l === "Souple")   s += (w.type === "red" && /bourgogne|beaujolais|loire/.test(reg) ? 50 : 20);
      if (c.l === "Corsé")    s += (/chateauneuf|gigondas|madiran|cahors|priorat/.test(reg) ? 60 : (w.type === "red" ? 25 : 5));
      if (c.l === "Léger")    s += (w.type === "rose" || /beaujolais|gamay|loire/.test(reg) ? 55 : 15);
      if (c.l === "Vif & frais") s += (w.type === "white" || w.type === "sparkling" ? 50 : 10);
      if (c.l === "Rond & moelleux") s += (w.type === "dessert" ? 60 : /meursault|chardonnay/.test(reg) ? 45 : 15);
      if (c.l === "Puissant") s += (/chateauneuf|amarone|barolo|madiran/.test(reg) ? 60 : (w.type === "red" ? 25 : 5));
      if (c.l === "Long en bouche") s += 20;   // neutre sans donnée
    }
    return s;
  }

  _envieLocalPick(wants, wantsS, color) {
    const wines = (this._data?.wines || [])
      .filter(w => (w.slots || []).length)
      .filter(w => !color || (w.type || "red") === color);
    let best = null, bestScore = -1;
    for (const w of wines) {
      const prof = this._parseAromaProfile(w.aroma_profile);
      if (!prof && !wantsS.length) continue;
      let s = prof ? wants.reduce((a, f) => a + (prof[f] || 0), 0) : 0;
      s += this._envieStructureScore(w, wantsS);
      const st = this._apogeeState(w);
      if (st === "now") s += 60;
      else if (st === "soon") s += 15;
      else if (st === "past") s -= 40;
      else if (st === "keep") s -= 60;
      if (s > bestScore) { bestScore = s; best = w; }
    }
    return best;
  }

  _envieResultHTML(w, extra = {}) {
    const t = WINE_TYPES[w.type] || WINE_TYPES.red;
    const apo = (w.drink_from || w.drink_until)
      ? `${esc(w.drink_from || "?")} – ${esc(w.drink_until || "?")}` : "apogée non renseignée";
    return `
      <div class="envie-card">
        <div class="envie-card-head">
          <span class="rk-dot" style="background:${t.color}"></span>
          <b>${esc(w.name || "Sans nom")}</b>${w.vintage ? ` <i>${esc(w.vintage)}</i>` : ""}
          <span class="envie-price">${w.price ? Math.round(w.price) + " €" : "prix non renseigné"}</span>
        </div>
        <div class="envie-card-meta">${[w.appellation, w.region].filter(Boolean).map(esc).join(" · ")} · 🕐 ${apo}</div>
        ${extra.match  ? `<div class="envie-card-line">🌸 ${esc(extra.match)}</div>`  : ""}
        ${extra.apogee ? `<div class="envie-card-line">🕐 ${esc(extra.apogee)}</div>` : ""}
        ${extra.serve  ? `<div class="envie-card-line">🍾 ${esc(extra.serve)}</div>`  : ""}
        <button class="mm-btn mm-btn-ghost envie-locate" data-wine="${esc(w.id)}">📍 Voir dans la cave</button>
      </div>`;
  }

  _bindEnvie(box) {
    const result = box.querySelector("#envie-result");
    this._bindGloss(box.querySelector('[data-panel="envie"]') || box);
    // Rangée ARÔMES (multi-sélection)
    box.querySelectorAll("#envie-chips .envie-chip").forEach((chip) =>
      chip.addEventListener("click", () => {
        const f = chip.dataset.fam;
        this._envieWants = this._envieWants || [];
        if (this._envieWants.includes(f)) this._envieWants = this._envieWants.filter(x => x !== f);
        else this._envieWants.push(f);
        chip.classList.toggle("active", this._envieWants.includes(f));
      })
    );
    // Rangée STRUCTURE (v7.1.0, multi-sélection)
    box.querySelectorAll("#envie-chips-s .envie-chip").forEach((chip) =>
      chip.addEventListener("click", () => {
        const c = chip.dataset.schip;
        this._envieWantsS = this._envieWantsS || [];
        if (this._envieWantsS.includes(c)) this._envieWantsS = this._envieWantsS.filter(x => x !== c);
        else this._envieWantsS.push(c);
        chip.classList.toggle("active", this._envieWantsS.includes(c));
      })
    );
    box.querySelector("#envie-color")?.addEventListener("change", (e) => {
      this._envieColor = e.target.value || "";
    });
    const showResult = (w, extra = {}) => {
      if (!result) return;
      result.innerHTML = this._envieResultHTML(w, extra);
      result.querySelector(".envie-locate")?.addEventListener("click", () => {
        const wine = (this._data?.wines || []).find(x => x.id === w.id);
        if (wine) this._locateBottle(wine);
      });
    };
    box.querySelector("#envie-go")?.addEventListener("click", async () => {
      const wants = this._envieWants || [];
      const wantsS = this._envieWantsS || [];
      if (!wants.length && !wantsS.length) {
        if (result) result.innerHTML = `<div class="acc-empty">Choisissez au moins un critère (arôme ou structure) ci-dessus.</div>`;
        return;
      }
      const wines = this._data?.wines || [];
      if (!wines.length) {
        if (result) result.innerHTML = `<div class="acc-empty">Cette cave est vide : ajoutez des bouteilles d'abord.</div>`;
        return;
      }
      const est = this._estimateTokens(JSON.stringify(
        wines.map(w => (w.name || "") + (w.aroma_profile || "") + (w.structure_profile || "")))) + 250;
      const prog = this._aiProgressOpen("Sommelier — envie du moment", est);
      if (result) result.innerHTML = "";
      try {
        prog.step(1);
        const req = this._hass.connection.sendMessagePromise({
          type: "millesime/craving",
          wants, wants_structure: wantsS,
          color: this._envieColor || null, cellar_id: this._cellarId || null,
        });
        prog.step(2);
        const res = await req;
        if (res?.error) {
          // IA indisponible → repli local silencieux (arômes + structure)
          const local = this._envieLocalPick(wants, wantsS, this._envieColor || "");
          if (local) {
            prog.close();
            showResult(local, { match: "Sélection locale (IA indisponible) : meilleur profil correspondant dans votre cave." });
          } else {
            prog.fail(res.error === "no_key"
              ? "Clé Gemini absente : configurez-la dans l'intégration"
              : `IA indisponible (${res.error})`);
            if (result) result.innerHTML = `<div class="acc-empty">Aucun profil aromatique renseigné — lancez « Compléter les fiches » (⚙️ Options).</div>`;
          }
          return;
        }
        prog.step(3);
        const r = res.result || {};
        const w = wines.find(x => x.id === r.id);
        if (!w) {
          prog.fail("Aucune bouteille de la cave ne correspond");
          if (result) result.innerHTML = `<div class="acc-empty">Le sommelier n'a rien trouvé d'adapté à cette envie.</div>`;
          return;
        }
        prog.done(res.usage);
        showResult(w, { match: r.match, apogee: r.apogee, serve: r.serve });
      } catch (e) {
        // Erreur réseau → même repli local
        const local = this._envieLocalPick(wants, wantsS, this._envieColor || "");
        if (local) { prog.close(); showResult(local, { match: "Sélection locale (hors ligne) : meilleur profil correspondant." }); }
        else prog.fail("Erreur réseau : réessayez");
      }
    });
  }

  _bindAccords(box) {
    const selFam  = box.querySelector("#acc-fam");
    const selCat  = box.querySelector("#acc-cat");
    const selDish = box.querySelector("#acc-dish");
    const search  = box.querySelector("#acc-search");
    const goBtn   = box.querySelector("#acc-go");
    const list    = box.querySelector("#acc-list");

    const fill = (sel, items, placeholder) => {
      sel.innerHTML = `<option value="">${placeholder}</option>` +
        items.map(i => `<option value="${esc(i)}">${esc(i)}</option>`).join("");
    };

    // Affiche un résultat local puis, selon le réglage ⚙️ « IA automatique »,
    // lance l'affinage Gemini SANS bouton (v7.0.0). Si l'IA est désactivée ou
    // sans clé, le bouton ✨ manuel reste disponible comme avant.
    const runDish = (dish, label, { fromText = false } = {}) => {
      if (!list) return;
      // Plat inconnu de la table locale → on passe directement à l'IA
      if (fromText && dish.unknown) { this._aiPairing(label, list); return; }
      const { items, approx } = this._localMatch(dish);
      this._renderAccordsResults(list, items, { approx });
      if (this._autoAI && !this._noKey) {
        this._aiPairing(label, list, { keepLocal: true });
      } else {
        const ai = document.createElement("button");
        ai.className = "acc-ai-btn";
        ai.textContent = approx ? "✨ Demander à l'IA (plus précis)" : "✨ Affiner avec l'IA";
        ai.addEventListener("click", () => this._aiPairing(label, list));
        list.appendChild(ai);
      }
    };

    // ── Recherche libre ──
    const doSearch = () => {
      const txt = (search?.value || "").trim();
      if (!txt) return;
      const dish = this._dishFromText(txt);
      runDish(dish, txt, { fromText: true });
    };
    goBtn?.addEventListener("click", doSearch);
    search?.addEventListener("keydown", (e) => { if (e.key === "Enter") doSearch(); });

    // ── Sélecteur de mode (Un plat / Menu complet) ──
    box.querySelectorAll("#acc-mode .seg3-btn").forEach((btn) =>
      btn.addEventListener("click", () => {
        this._accMode = btn.dataset.mode;
        box.querySelectorAll("#acc-mode .seg3-btn").forEach(b => b.classList.toggle("active", b === btn));
        const pd = box.querySelector("#acc-pane-dish"), pm = box.querySelector("#acc-pane-menu");
        if (pd) pd.style.display = this._accMode === "dish" ? "block" : "none";
        if (pm) pm.style.display = this._accMode === "menu" ? "block" : "none";
      })
    );

    // ── Menu complet : l'IA choisit 1-2 bouteilles de la cave active ──
    box.querySelector("#menu-go")?.addEventListener("click", async () => {
      const val = (id) => (box.querySelector("#" + id)?.value || "").trim();
      const menu = { starter: val("menu-starter"), main: val("menu-main"), dessert: val("menu-dessert") };
      const result = box.querySelector("#acc-menu-result");
      if (!menu.starter && !menu.main && !menu.dessert) {
        if (result) result.innerHTML = `<div class="acc-empty">Renseignez au moins un service du repas.</div>`;
        return;
      }
      const wines = this._data?.wines || [];
      if (!wines.length) {
        if (result) result.innerHTML = `<div class="acc-empty">Cette cave est vide : ajoutez des bouteilles avant de demander un accord.</div>`;
        return;
      }
      const est = this._estimateTokens(JSON.stringify(
        wines.map(w => (w.name || "") + (w.appellation || "") + (w.aroma_profile || "")))) + 350;
      const prog = this._aiProgressOpen("Sommelier — accord sur le repas", est);
      if (result) result.innerHTML = "";
      try {
        prog.step(1);
        const req = this._hass.connection.sendMessagePromise({
          type: "millesime/pair_menu", ...menu, cellar_id: this._cellarId || null });
        prog.step(2);
        const res = await req;
        if (res?.error) {
          prog.fail(res.error === "no_key"
            ? "Clé Gemini absente : configurez-la dans l'intégration"
            : `IA indisponible (${res.error})`);
          return;
        }
        prog.step(3);
        const r = res.result || {};
        const choices = (r.choices || [])
          .map(c => ({ w: wines.find(w => w.id === c.id), covers: c.covers, reason: c.reason }))
          .filter(x => x.w);
        if (!choices.length) {
          prog.fail("Aucune bouteille de la cave ne convient");
          if (result) result.innerHTML = `<div class="acc-empty">Le sommelier n'a rien trouvé d'adapté dans cette cave.</div>`;
          return;
        }
        prog.done(res.usage);
        if (result) {
          result.innerHTML = choices.map(({ w, covers, reason }) => {
            const t = WINE_TYPES[w.type] || WINE_TYPES.red;
            return `
              <div class="menu-choice">
                <div class="menu-choice-head">
                  <span class="rk-dot" style="background:${t.color}"></span>
                  <b>${esc(w.name || "Sans nom")}</b>${w.vintage ? ` <i>${esc(w.vintage)}</i>` : ""}
                  ${covers ? `<span class="menu-covers">${esc(covers)}</span>` : ""}
                </div>
                ${reason ? `<div class="menu-choice-reason">${esc(reason)}</div>` : ""}
                <button class="mm-btn mm-btn-ghost menu-locate" data-wine="${esc(w.id)}">📍 Voir dans la cave</button>
              </div>`;
          }).join("") +
          (r.service ? `<div class="menu-service">🍾 ${esc(r.service)}</div>` : "") +
          (r.note ? `<div class="menu-note">ℹ️ ${esc(r.note)}</div>` : "");
          result.querySelectorAll(".menu-locate").forEach((b) =>
            b.addEventListener("click", () => {
              const w = wines.find(x => x.id === b.dataset.wine);
              if (w) this._locateBottle(w);      // ferme la fenêtre + surbrillance 2D/3D
            })
          );
        }
      } catch (e) {
        prog.fail("Erreur réseau : réessayez");
      }
    });

    // ── Déroulants ──
    selFam?.addEventListener("change", () => {
      const fam = selFam.value;
      if (fam && FOOD_LIBRARY[fam]) { fill(selCat, Object.keys(FOOD_LIBRARY[fam]), "— Catégorie —"); selCat.disabled = false; }
      else { selCat.innerHTML = `<option value="">— Catégorie —</option>`; selCat.disabled = true; }
      selDish.innerHTML = `<option value="">— Plat —</option>`; selDish.disabled = true;
      if (list) list.innerHTML = "";
    });
    selCat?.addEventListener("change", () => {
      const fam = selFam.value, cat = selCat.value;
      if (fam && cat && FOOD_LIBRARY[fam]?.[cat]) { fill(selDish, Object.keys(FOOD_LIBRARY[fam][cat]), "— Plat —"); selDish.disabled = false; }
      else { selDish.innerHTML = `<option value="">— Plat —</option>`; selDish.disabled = true; }
      if (list) list.innerHTML = "";
    });
    selDish?.addEventListener("change", () => {
      const fam = selFam.value, cat = selCat.value, dishName = selDish.value;
      const dish = FOOD_LIBRARY[fam]?.[cat]?.[dishName];
      if (!dish) { if (list) list.innerHTML = ""; return; }
      if (search) search.value = "";   // les deux modes ne se mélangent pas
      runDish(dish, dishName);
    });
  }

  _bindOpenPane(box) {
    box.querySelectorAll(".sub-tab").forEach((t) =>
      t.addEventListener("click", () => {
        this._filterTab = t.dataset.tab;
        box.querySelectorAll(".sub-tab").forEach(x => x.classList.toggle("active", x === t));
        box.querySelectorAll(".sub-panel").forEach(p =>
          p.classList.toggle("active", p.dataset.panel === this._filterTab));
      })
    );
    this._bindApogee(box);
    this._bindAccords(box);
    this._bindEnvie(box);
    // Occasion : sélection unique → ferme la page + surbrillance dans la cave.
    // v7.1.0 : bind SCOPÉ au panneau Occasions — avant, il capturait aussi les
    // chips « Envie de… » (même classe) et fermait la fenêtre à chaque critère.
    box.querySelectorAll('[data-panel="occasions"] .occ-btn').forEach((b) =>
      b.addEventListener("click", () => {
        this._occasionFilter = b.dataset.occ || "";
        this._selected = null; this._searchHits = null;   // une seule mise en évidence à la fois
        this._openShelf = null;
        this._closeModal();
        this._render();
        if (this._occasionFilter) {
          const lbl = (EVENT_TYPES.find(e => e.v === this._occasionFilter) || {}).l || "";
          this._showToast("info", `Surbrillance : ${lbl}`);
        }
      })
    );
  }

  _renderEmpty() {
    return `
      <div class="empty-state">
        <div class="empty-glass">${GLASS_SVG}</div>
        <div class="empty-title">Cave vide</div>
        <div class="empty-sub">Touchez « Ajouter », puis « Un casier », pour commencer</div>
      </div>`;
  }

  _renderRack(rack, allWines, index, maxCols = null) {
    // Build a map: slotNumber → { wine, slotIdx }
    const slotMap = {};
    allWines.forEach(w => {
      w.slots?.forEach((s, si) => {
        if (s.rack_id === rack.id) slotMap[s.slot] = { wine: w, slotIdx: si, size: s.size };
      });
    });

    const cols  = rack.columns || 8;
    const { total, depth } = this._rackGeom(rack);
    const isAlt  = rack.layout === "alternating";
    const isAlt2 = rack.layout === "alternating_2d";
    const isQc   = rack.layout === "quinconce";
    const lm = this._config?.bottle_label || "none";
    // font-size:0.85em × line-height:1.3 = 14.3px + padding-top:1px → 16px par label
    const lblCount = (lm === "name_vintage" || lm === "vintage_name") ? 2 : lm === "none" ? 0 : 1;
    const labelExtraH = lblCount * Math.ceil((this._fsBase || 13) * 0.85 * 1.3 + 1);
    const pct   = Math.round((Object.keys(slotMap).length / total) * 100);

    const byType = {};
    Object.values(slotMap).forEach(({ wine }) => {
      byType[wine.type] = (byType[wine.type] || 0) + 1;
    });
    const counters = Object.entries(byType)
      .map(([t, n]) => `<span class="type-count" style="color:${inkOf(WINE_TYPES[t] || WINE_TYPES.red)}">${n}x</span>`)
      .join("");

    const _dot = (i, extraStyle = "", extraCls = "") => {
      const entry   = slotMap[i];
      const wine    = entry?.wine || null;
      const slotIdx = entry?.slotIdx ?? -1;
      const filteredType  = this._filter !== "all" && wine && wine.type !== this._filter;
      const filteredEvent = this._filterEvent !== "all" && wine && (wine.event || "") !== this._filterEvent;
      const filteredOcc   = this._occasionFilter && wine && (wine.event || "") !== this._occasionFilter;
      // Vin sélectionné dans la liste : grise toutes les AUTRES bouteilles (comme les occasions)
      const filteredSel   = wine && ((this._selected && wine.id !== this._selected) || (this._searchHits && !this._searchHits.has(wine.id)));
      const filtered = filteredType || filteredEvent || filteredOcc || filteredSel;
      const wt  = wine ? WINE_TYPES[wine.type] || WINE_TYPES.red : null;
      const sel = wine && wine.id === this._selected;
      const shelf2d = Math.floor(i / cols);
      const col2d = i % cols;
      const orient2d = rack.orientation === "neck" ? 0 : 1;   // même logique qu'en 3D (piqûre devant = retourné)
      const isAltL = isAlt || isAlt2 || isQc;
      // v7.3.1 — même règle qu'en 3D : l'alternance tête-bêche repart de zéro à
      // chaque clayette (col2d), au lieu de courir sur l'index global (issue #14).
      const baseAlt = (isAlt && col2d % 2 === 1) || ((isAlt2 || isQc) && (shelf2d + col2d) % 2 === 1) ? 1 : 0;
      // Profondeur : la rangée du fond est tête-bêche par rapport à celle de
      // devant — c'est ce qui permet aux deux de se nicher l'une dans l'autre.
      const rank2d = depth > 1 ? (shelf2d % depth) : 0;
      const alt = ((isAltL ? baseAlt : 0) ^ orient2d ^ rank2d) === 1;
      const dotStyle = wine ? `opacity:${filtered ? 0.15 : 1}` : "";
      const isCircle = this._view === "dot";

      let labelEls = "";
      if (lm !== "none") {
        const nm = wine ? (wine.name || "").trim() : "";
        const yr = wine ? (wine.vintage || "").trim() : "";
        const short = (s, n) => s.length > n ? s.slice(0, n - 1) + "…" : s;
        const nbsp = s => s.replace(/ /g, "\u00A0");
        // transparent pour les cases vides, coloré pour les vins
        const col = wine ? `color:${inkOf(wt)}` : `color:transparent`;
        const lbl = t => `<span class="dot-lbl" style="${col};display:flex;justify-content:center;align-items:center;width:100%">${t}</span>`;
        const ph = "\u00A0"; // placeholder invisible qui conserve la hauteur de ligne
        if      (lm === "vintage")      labelEls = lbl(yr || ph);
        else if (lm === "name")         labelEls = lbl(nm ? nbsp(short(nm, 15)) : ph);
        else if (lm === "name_vintage") labelEls = lbl(nm ? nbsp(short(nm, 12)) : ph) + lbl(yr || ph);
        else if (lm === "vintage_name") labelEls = lbl(yr || ph) + lbl(nm ? nbsp(short(nm, 12)) : ph);
      }

      // Taille FLUIDE : plus aucune dimension en pixels fixes ici. La largeur des
      // bouteilles/pastilles est plafonnée en CSS (clamp + cqi → progressif avec la
      // largeur de carte) et, sous ce plafond, suit la largeur de colonne (1fr) →
      // aucun débordement, quel que soit le nombre de colonnes. (Le `.dot` garde
      // width:100% : la cible tactile reste toute la cellule.)
      const bottleContent = wine
        ? (isCircle
            ? `<svg class="dot-svg-c" viewBox="0 0 10 10" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;display:block"><circle cx="5" cy="5" r="5" fill="${wt.dot}"/><circle cx="5" cy="5" r="5" fill="white" opacity="0.12"/><ellipse cx="3.5" cy="3.5" rx="1.5" ry="1" fill="white" opacity="0.2"/></svg>`
            : BOTTLE_MINI(wt.color, null, wine.type, alt, entry.size || wine.size, shapeKindOf(wine)))
        : (isCircle
            ? `<svg class="dot-svg-c" viewBox="0 0 10 10" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;display:block"><circle cx="5" cy="5" r="4.5" fill="none" stroke="rgba(255,255,255,0.2)" stroke-width="0.8" stroke-dasharray="1.8 1.2"/></svg>`
            : BOTTLE_GHOST());

      const isBulk = !!(wine && this._bulkMode && this._bulkSel?.has(this._bulkKey(rack.id, i)));
      const dotEl = `<div
        class="dot ${wine ? "dot--filled" : "dot--empty"} ${sel ? "dot--selected" : ""} ${isBulk ? "dot--bulk" : ""} ${!isCircle && alt ? "dot--alt" : ""} ${isCircle && alt ? "dot--c-alt" : ""}"
        data-slot="${i}" data-rack-id="${rack.id}" data-wine-id="${wine?.id || ""}" data-slot-idx="${slotIdx}"
        style="${dotStyle}"
        title="${wine
          ? esc(wine.name) + (wine.vintage ? " " + esc(wine.vintage) : "") + " — " + esc(this._slotLabel({ rack_id: rack.id, slot: i }))
          : esc(this._slotLabel({ rack_id: rack.id, slot: i })) + " — cliquer pour ajouter"}"
      >${bottleContent}</div>`;

      const labelsHtml = labelEls ? `<div class="dot-labels" style="height:${labelExtraH}px">${labelEls}</div>` : "";
      // La hauteur de cellule n'est plus imposée : elle découle de la hauteur réelle
      // (fluide) de la bouteille + des libellés. `grid-auto-rows:auto` s'en charge.
      return `<div class="dot-cell${lm !== "none" ? " dot-cell--labeled" : ""}${extraCls}"${extraStyle ? ` style="${extraStyle}"` : ""}>${dotEl}${labelsHtml}</div>`;
    };

    let dots = "";
    let dotsStyle = `grid-template-columns:repeat(${cols},1fr);grid-auto-rows:auto`;

    if (isQc) {
      // Grille double-colonne : chaque bouteille occupe 2 colonnes
      // Les étagères impaires sont décalées d'une colonne → quinconce parfait
      dotsStyle = `grid-template-columns:repeat(${cols * 2 + 1},1fr);grid-auto-rows:auto;padding-top:4px`;
      const numRows = Math.ceil(total / cols);
      for (let row = 0; row < numRows; row++) {
        const odd = row % 2 === 1;
        for (let col = 0; col < cols; col++) {
          const i = row * cols + col;
          if (i >= total) break;
          const gc = odd ? col * 2 + 2 : col * 2 + 1;
          dots += _dot(i, `grid-column:${gc}/span 2`);
        }
      }
    } else if (this._rackGeom(rack).kind === "x") {
      // Le casier en X ne se range pas en grille : on dessine le cube, sa croix
      // et les bouteilles vues par le bout, à leur place dans chaque triangle.
      const xg = this._rackGeom(rack);
      let pins = "";
      {
        xg.cube.pts.forEach((pt, i) => {
          const entry = slotMap[i];
          const wine = entry?.wine || null;
          const wt = wine ? (WINE_TYPES[wine.type] || WINE_TYPES.red) : null;
          const hidden = wine && (
            (this._filter !== "all" && wine.type !== this._filter) ||
            (this._filterEvent !== "all" && (wine.event || "") !== this._filterEvent) ||
            (this._occasionFilter && (wine.event || "") !== this._occasionFilter) ||
            (this._searchHits && !this._searchHits.has(wine.id)) ||
            (this._selected && wine.id !== this._selected));
          const selected = wine && wine.id === this._selected;
          const bulk = !!(wine && this._bulkMode && this._bulkSel?.has(this._bulkKey(rack.id, i)));
          const title = wine
            ? `${wine.name}${wine.vintage ? " " + wine.vintage : ""} — ${this._slotLabel({ rack_id: rack.id, slot: i })}`
            : `${this._slotLabel({ rack_id: rack.id, slot: i })} — cliquer pour ajouter`;
          pins += `<g class="xr-slot${wine ? " xr-slot--filled" : " xr-slot--empty"}${selected ? " xr-slot--sel" : ""}${bulk ? " xr-slot--bulk" : ""}"
              data-slot="${i}" data-rack-id="${esc(rack.id)}" data-wine-id="${esc(wine?.id || "")}"
              data-slot-idx="${entry?.slotIdx ?? -1}" opacity="${hidden ? 0.15 : 1}">
            <circle cx="${pt.x.toFixed(2)}" cy="${pt.y.toFixed(2)}" r="${pt.r.toFixed(2)}"
              fill="${wine ? wt.dot : "none"}"
              stroke="${wine ? "rgba(255,255,255,0.35)" : "rgba(255,255,255,0.22)"}"
              stroke-width="${wine ? 0.5 : 0.4}"${wine ? "" : ` stroke-dasharray="1.6 1.1"`}/>
            ${wine ? `<circle cx="${(pt.x - pt.r * 0.3).toFixed(2)}" cy="${(pt.y - pt.r * 0.3).toFixed(2)}" r="${(pt.r * 0.3).toFixed(2)}" fill="#fff" opacity="0.18"/>` : ""}
            <title>${esc(title)}</title>
          </g>`;
        });
      }
      const losange = xg.variant === "diamond";
      dotsStyle = "display:block";
      dots = `<svg class="xr-svg" viewBox="-3 -3 106 106" role="img"
          aria-label="${losange ? "Cube en X à losange" : "Casier en X"} — ${total} emplacement${total > 1 ? "s" : ""}">
        <rect class="xr-box" x="0" y="0" width="100" height="100" rx="2"/>
        <path class="xr-cross" d="M0 0 L100 100 M100 0 L0 100${losange ? " M50 0 L100 50 L50 100 L0 50 Z" : ""}"/>
        ${pins}
      </svg>`;
    } else if (depth > 1) {
      // Clayette profonde : deux rangées par étagère. La rangée du fond est
      // dessinée AU-DESSUS de celle de devant et décalée d'une demi-colonne —
      // c'est ainsi qu'on lit une profondeur sur un écran plat, et aucune
      // bouteille n'en cache une autre.
      dotsStyle = `grid-template-columns:repeat(${cols * 2 + 1},1fr);grid-auto-rows:auto;padding-top:4px`;
      const vrows = Math.ceil(total / cols);
      // Ordre visuel (v7.6.2) : le fond avant le devant, donc au-dessus ; en
      // superposition, le haut de la pile avant la couche posée sur la clayette.
      for (const vr of this._visualRows(rack, vrows)) {
        const rank = vr % depth;
        for (let col = 0; col < cols; col++) {
          const i = vr * cols + col;
          if (i >= total) break;
          const gc = rank === 1 ? col * 2 + 2 : col * 2 + 1;
          dots += _dot(i, `grid-column:${gc}/span 2`, rank === 1 ? " dot-cell--back" : "");
        }
      }
    } else {
      // Superposition (v7.6.2) : on dessine la pile comme on la voit, la couche
      // posée sur la clayette en bas. Pour les autres casiers, l'ordre est inchangé.
      const vrows = Math.ceil(total / cols);
      for (const vr of this._visualRows(rack, vrows)) {
        for (let col = 0; col < cols; col++) {
          const i = vr * cols + col;
          if (i >= total) break;
          dots += _dot(i);
        }
      }
    }

    // Un casier = un meuble : largeur proportionnelle à ses colonnes (cellules de
    // taille constante d'un casier à l'autre), centré — comme en 3D. Les ~72px
    // compensent les éléments fixes (compteurs, actions, gouttières).
    const ratio = maxCols ? Math.min(1, cols / maxCols) : 1;
    // Habillage fixe du casier, qui ne suit pas le nombre de colonnes :
    // marges du cadre + compteurs + gouttières, plus la colonne d'icônes quand
    // l'édition est déverrouillée. Verrouillée, les 24 px d'icônes et leur
    // gouttière sont rendus aux bouteilles.
    const chromePx = this._racksLocked() ? 48 : 72;
    const widthStyle = ratio < 1
      ? `width:calc((100% - ${chromePx}px) * ${ratio.toFixed(3)} + ${chromePx}px);align-self:center;`
      : "";
    // Identité du casier : essence de bois (bordure + bandeau) et liseré d'accent ;
    // les casiers en fer forgé ont un bandeau métal sombre
    const st = this._rackLook(rack, index);
    const isIron = st.iron;
    const labelStyle = isIron
      ? `background:linear-gradient(90deg,#15151A,#34343E,#525260,#34343E,#15151A);` +
        `border-color:#525260;border-bottom:3px solid ${st.accent};color:#F2E8D5;`
      : `background:linear-gradient(90deg,${st.wood.dark},${st.wood.side},${st.wood.top},${st.wood.side},${st.wood.dark});` +
        `border-color:${st.wood.top};border-bottom:3px solid ${st.accent};` +
        `color:${st.wood.lt ? "#2E2115" : "#F2E8D5"};`;
    return `
      <div class="rack" style="animation-delay:${index * 0.06}s;${widthStyle}">
        <div class="rack-frame" style="border-color:${isIron ? "#4A4A55" : st.wood.side}">
          <div class="rack-counters">${counters}</div>
          <div class="rack-dots" style="${dotsStyle}">${dots}</div>
          ${this._racksLocked() ? "" : `
          <div class="rack-actions">
            <button class="icon-btn" data-edit-rack="${esc(rack.id)}" title="Modifier">⚙</button>
            <button class="icon-btn" data-move-rack="${esc(rack.id)}" title="Déplacer le contenu">📦</button>
            <button class="icon-btn" data-del-rack="${esc(rack.id)}"  title="Supprimer">✕</button>
          </div>`}
        </div>
        <div class="rack-label" style="${labelStyle}">
          <span>${esc(rack.name)}</span><span class="rack-pct" style="color:${st.wood.lt ? "#5F4A30" : st.wood.top}">${pct}%</span>
        </div>
      </div>`;
  }

  // ── Permutation de deux emplacements occupés ─────────────────────────────────
  // v7.0.0 : appel du service atomique swap_slots (porté de la PR #6, crédit
  // Pulpyyyy). Fini le swap en 3 étapes via slot temporaire : l'échange se fait
  // en une seule écriture backend → fonctionne même cave PLEINE, plus besoin du
  // verrou _squelchUpdates ni d'états intermédiaires à l'écran.
  // Nom historique conservé : appelé par le drag & drop souris 2D/3D et tactile.

  async _swapViaTemp(src, tgt) {
    try {
      await this._hass.callService(DOMAIN, "swap_slots", {
        wine_id_a: src.wineId, slot_idx_a: this._realSlotIdx(src.wineId, src.slotIdx),
        wine_id_b: tgt.wineId, slot_idx_b: this._realSlotIdx(tgt.wineId, tgt.slotIdx),
      });
    } catch (err) {
      this._showToast("error", `Erreur permutation : ${err.message || JSON.stringify(err)}`);
    }
    await this._refreshAfterWrite();   // un seul rendu, avec l'état final
  }

  // ════════════════════════════════════════════════════════════════════
  //  VUE 3D — moteur Three.js (WebGL) : éclairage studio, ombres douces
  // ════════════════════════════════════════════════════════════════════

  _loadThree() {
    if (!this._threeModP) {
      this._threeModP = import("https://cdn.jsdelivr.net/npm/three@0.161.0/build/three.module.js");
    }
    return this._threeModP;
  }

  _unmount3D() {
    const t = this._three;
    if (!t) return;
    if (t.shelfAnim) t.shelfAnim.state.gone = true;   // arrête l'animation en cours
    try {
      t.ro?.disconnect();
      window.removeEventListener("orientationchange", t.onOrient);
      const el = t.renderer.domElement;
      el.removeEventListener("webglcontextlost", t.onCtxLost);
      el.removeEventListener("webglcontextrestored", t.onCtxRestored);
      el.removeEventListener("click", t.onPick);
      el.removeEventListener("pointerdown", t.onDown);
      el.removeEventListener("pointermove", t.onMove);
      el.removeEventListener("pointerup", t.onUp);
      el.removeEventListener("pointercancel", t.onCancel);
      t.scene.traverse((o) => {
        o.geometry?.dispose?.();
        if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => {
          // Libérer TOUTES les textures du matériau (pas seulement .map) : envMap,
          // bumpMap, etc. sinon elles fuient d'un montage à l'autre.
          for (const v of Object.values(m)) v?.isTexture && v.dispose?.();
          m.dispose();
        });
      });
      t.trash().forEach((d) => d.dispose());
      t.renderer.dispose();
      // Libérer IMMÉDIATEMENT le contexte WebGL. Sans ça, dispose() seul laisse le
      // contexte vivant jusqu'au GC : les remontages (rotation/reconnexion) les
      // accumulent, le navigateur tue les plus anciens (limite ~16 contextes) et
      // crache des "GL_INVALID_OPERATION / Texture is immutable". Les écouteurs
      // contextlost/restored ont été retirés ci-dessus → pas de boucle de remontage.
      t.renderer.forceContextLoss?.();
      el.remove();
    } catch (e) { /* noop */ }
    this._three = null;
  }

  // Profils de révolution (r, y) par forme de bouteille
  _bottleProfile(THREE, kind = "bordeaux") {
    // Profils partagés avec la 2D (BOTTLE_PROFILES) — source unique en unités
    // RÉELLES (v7.1.0) : chaque forme a son rayon et sa longueur propres
    return _normProfile(BOTTLE_PROFILES[kind] || BOTTLE_PROFILES.bordeaux).map(([x, y]) => new THREE.Vector2(x, y));
  }

  async _mount3D() {
    this._unmount3D();
    const mountTok = (this._mountTok = (this._mountTok || 0) + 1);
    const stage = this.shadowRoot.getElementById("view3d-stage");
    if (!stage) return;
    // Conserver la hauteur précédente pendant le remontage (évite le saut de scroll)
    const prevH = this._lastH3D || 0;
    if (prevH > 60) stage.style.height = prevH + "px";
    stage.innerHTML = `<div class="three-loading"><span class="mm-spinner"></span> Vue 3D…</div>`;

    let THREE;
    try {
      THREE = await this._loadThree();
    } catch (e) {
      this._showToast("warning", "Vue 3D indisponible (chargement WebGL). Retour à la vue 2D.");
      this._view = "2d";
      this._viewTouched = true;   // ne pas re-basculer en 3D si setConfig est rappelé
      this._render();
      return;
    }
    // Le rendu a pu changer pendant le chargement (ou un montage plus récent a pris la main),
    // ou la carte a pu être détachée (changement de vue Lovelace) pendant le chargement
    if (mountTok !== this._mountTok || !this.isConnected) return;
    if (this._view !== "3d" || !this.shadowRoot.getElementById("view3d-stage")) return;

    const data   = this._data || DEFAULT_DATA();
    const racks = data.cellar?.racks || [];
    const wines  = data.wines || [];
    if (!racks.length) { stage.innerHTML = ""; return; }

    const fallbackTo2D = (msg) => {
      this._unmount3D();
      this._showToast("warning", msg || "Vue 3D indisponible sur ce navigateur — passage en vue 2D.");
      this._view = "2d";
      this._viewTouched = true;
      this._render();
    };

    // Vérification préalable WebGL matériel (évite un canvas noir/vide sur desktop
    // lorsque l'accélération GPU est désactivée ou saturée par une grande cave)
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, stencil: true, powerPreference: "high-performance" });
    } catch (e1) {
      try {
        renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, stencil: true });
      } catch (e2) {
        fallbackTo2D("WebGL indisponible sur ce navigateur — passage en vue 2D.");
        return;
      }
    }
    const glCtx = renderer.getContext();
    if (!glCtx || glCtx.isContextLost?.()) {
      try { renderer.dispose(); } catch (e) {}
      fallbackTo2D("Contexte WebGL indisponible — passage en vue 2D.");
      return;
    }
    try {
      const dbg = glCtx.getExtension?.("WEBGL_debug_renderer_info");
      const gpuName = String(
        (dbg && glCtx.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) ||
        glCtx.getParameter(glCtx.RENDERER) || ""
      );
      if (/swiftshader|llvmpipe|softpipe|basic render driver|software/i.test(gpuName)) {
        try { renderer.dispose(); renderer.forceContextLoss?.(); } catch (e) {}
        fallbackTo2D("Accélération matérielle GPU désactivée sur ce navigateur — passage en vue 2D.");
        return;
      }
    } catch (e) {}

    // slot occupé → { wine, slotIdx }
    const slotOf = {};
    wines.forEach(w => w.slots?.forEach((s, si) => {
      slotOf[`${s.rack_id}:${s.slot}`] = { wine: w, slotIdx: si, size: s.size };
    }));

    const width = stage.clientWidth || 360;

    // ── Scène ──
    const scene = new THREE.Scene();

    // ── Lumières (studio doux) ──
    scene.add(new THREE.AmbientLight(0xfff4e0, 0.55));
    const key = new THREE.DirectionalLight(0xffffff, 1.35);
    key.position.set(5, 12, 9);
    if (SHADOWS_3D_PCF) {                       // PCF projeté — inactif par défaut
      key.castShadow = true;
      key.shadow.mapSize.set(2048, 2048);
      key.shadow.bias = -0.0004;
      key.shadow.radius = 5;
    }
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xc9d4ff, 0.35);
    fill.position.set(-6, 4, 5);
    scene.add(fill);
    const rim = new THREE.DirectionalLight(0xffe2c0, 0.3);
    rim.position.set(0, 6, -8);
    scene.add(rim);

    // ── Géométries partagées, par forme de bouteille ──
    // Bouteille couchée le long de Z, goulot vers le spectateur (+Z), posée sur le dos.
    // `rest` = rayon max (hauteur de repos) ; l'étiquette est placée sur le bas du fût,
    // bande centrée vers le haut (après rotateX(π/2), "haut" = -cosθ → bande sur θ=π).
    // v7.1.0 : mkSet piloté par BOTTLE_METAS — demi-longueur, rayon de pose et
    // hauteur PROPRES à chaque forme (fini le 1.86/3.72 universel). Toutes les
    // cotes d'accessoires ci-dessous sont issues des tables MILLIMÉTRIQUES
    // réelles (converties via K_MM) : capsule sur la bague, bouchon dans le
    // goulot, collerette sur le col, étiquette sur le fût droit.
    // v8.0.0 — Le vin occupe l'intérieur du verre (paroi ~7 % du rayon), posé
    // au-dessus du culot et rempli jusque sous la capsule, qui cache l'air du col.
    const wineProfile = (kind, o) => {
      const P = BOTTLE_PROFILES[kind] || BOTTLE_PROFILES.bordeaux;
      const fillY = (o.capPts ? o.capPts[0][1] : o.capY - o.capH / 2) - K_MM;
      const pts = [];
      for (let i = 0; i < P.length; i++) {
        const [r, y] = P[i];
        if (y <= fillY) { pts.push([r * 0.93, y + (y < 45 * K_MM ? 5 * K_MM : 0)]); continue; }
        const [r0, y0] = P[i - 1];
        pts.push([(r0 + (r - r0) * (fillY - y0) / (y - y0)) * 0.93, fillY]);
        break;
      }
      pts.push([0, fillY]);
      return pts.map(([r, y]) => new THREE.Vector2(r, y));
    };
    const mkSet = (kind, o) => {
      const meta = BOTTLE_METAS[kind] || BOTTLE_METAS.bordeaux;
      const xf = (g) => { g.rotateX(Math.PI / 2); g.translate(0, meta.r, -meta.half); return g; };
      const set = {
        rest:   meta.r,               // hauteur de pose = rayon réel de la forme
        half:   meta.half,            // demi-longueur réelle (positionnement, tilt, drag)
        hUnits: meta.h,
        // Extrémité avant (pointe du bouchon, plaque comprise sur l'effervescent)
        tip:    o.corkY + o.corkH / 2 - meta.half + (o.muselet ? 0.09 : 0),
        // v7.6.2 — 32 segments au lieu de 48 : le corps faisait 89 % des
        // triangles de la scène, pour un écart à l'écran sous le seuil visible.
        body:   xf(new THREE.LatheGeometry(this._bottleProfile(THREE, kind), 32)),
        // Le vin : volume intérieur, visible dans les verres clairs seulement
        bodyIn: xf(new THREE.LatheGeometry(wineProfile(kind, o), 24)),
        cap:    o.capPts
          ? xf(new THREE.LatheGeometry(o.capPts.map(([r, y]) => new THREE.Vector2(r, y)), 24))
          : xf(new THREE.CylinderGeometry(o.capR, o.capR2 || o.capR, o.capH, 24).translate(0, o.capY, 0)),
        cork:   xf(new THREE.CylinderGeometry(o.corkR, o.corkR2 || o.corkR, o.corkH, 18).translate(0, o.corkY, 0)),
        corkTop: o.muselet
          ? xf(new THREE.SphereGeometry(o.corkR, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2)
              .scale(1, 0.26, 1).translate(0, o.corkY + o.corkH / 2, 0))
          : null,
        collar: xf(new THREE.CylinderGeometry(o.colR, o.colR2 || o.colR, o.colH, 24, 1, true).translate(0, o.colY, 0)),
        label:  xf(new THREE.CylinderGeometry(meta.r + 0.01, meta.r + 0.01, o.labelH, 32, 1, true, Math.PI - 1.05, 2.1).translate(0, o.labelY, 0)),
      };
      if (!o.capPts) {
        // Ourlet en bas de jupe de la capsule, fusionné : aucun objet en plus
        const hem = new THREE.TorusGeometry((o.capR2 || o.capR) + 0.004, 0.009, 8, 32);
        hem.rotateX(Math.PI / 2);
        hem.translate(0, o.capY - o.capH / 2 + 0.01, 0);
        set.cap = mmMergeGeos(THREE, [set.cap, xf(hem)]);
      }
      if (o.muselet) {
        // Muselet recalé sur les cotes réelles : ceinture sur la bague, brins
        // jusqu'au bord de la plaque, plaque bombée + sertissage sur la tête
        const beltY = o.musBeltY, headY = o.corkY + o.corkH / 2;
        const ring = new THREE.TorusGeometry(o.musBeltR, 0.012, 8, 28);
        ring.rotateX(Math.PI / 2);
        ring.translate(0, beltY, 0);
        const wires = [0, Math.PI / 2, Math.PI, -Math.PI / 2].map((a) => {
          const wg = new THREE.CylinderGeometry(0.012, 0.012, headY + 0.05 - beltY, 6);
          wg.translate(0, (headY + 0.05 - beltY) / 2, 0);
          wg.rotateZ(0.15);
          wg.translate(o.musBeltR, beltY, 0);
          wg.rotateY(a);
          return wg;
        });
        const rim = new THREE.TorusGeometry(0.155, 0.012, 8, 28);
        rim.rotateX(Math.PI / 2);
        rim.translate(0, headY + 0.052, 0);
        const clips = [0, Math.PI / 2, Math.PI, -Math.PI / 2].map((a) => {
          const cg = new THREE.BoxGeometry(0.075, 0.02, 0.028);
          cg.translate(0.150, headY + 0.064, 0);
          cg.rotateY(a);
          return cg;
        });
        // Dix pièces (bague, chapeau, quatre fils, quatre agrafes) qui ne se
        // séparent jamais : une seule géométrie, donc un seul appel de dessin.
        set.muselet = [mmMergeGeos(THREE, [ring, rim, ...wires, ...clips].map(xf))];
        set.plaque  = xf(new THREE.SphereGeometry(0.155, 22, 12, 0, Math.PI * 2, 0, Math.PI / 2)
          .scale(1, 0.22, 1).translate(0, headY + 0.050, 0));
        set.plaqueDecal = xf(new THREE.CircleGeometry(0.118, 24).rotateX(-Math.PI / 2).translate(0, headY + 0.088, 0));
      }
      return set;
    };
    // Cotes d'accessoires par forme — millimètres réels convertis (K_MM) :
    // capsule couvrant la bague, bouchon affleurant, collerette décorative,
    // étiquette centrée sur le fût cylindrique de CHAQUE silhouette.
    const setBordeaux  = mkSet("bordeaux",  { capR: 0.167, capR2: 0.165, capH: 0.542, capY: 3.119, corkR: 0.136, corkH: 0.136, corkY: 3.301, colR: 0.181,   colH: 0.203, colY: 2.768, labelH: 1.073, labelY: 1.158 });
    const setLoire     = mkSet("loire",     { capR: 0.185, capR2: 0.168, capH: 0.328, capY: 3.35, corkR: 0.132, corkH: 0.136, corkY: 3.424, colR: 0.175, colH: 0.203, colY: 3.062, labelH: 1.073, labelY: 1.102 });
    const setFlute     = mkSet("flute",     { capR: 0.176, capR2: 0.16, capH: 0.328, capY: 3.915, corkR: 0.13, corkH: 0.136, corkY: 3.989, colR: 0.168, colH: 0.203, colY: 3.627, labelH: 0.96, labelY: 0.989 });
    const setRose      = mkSet("rose",      { capR: 0.18, capR2: 0.163, capH: 0.35, capY: 3.226, corkR: 0.13, corkH: 0.136, corkY: 3.311, colR: 0.169,   colH: 0.203, colY: 2.881, labelH: 1.017, labelY: 1.051 });
    const setBourgogne = mkSet("bourgogne", { capR: 0.188, capR2: 0.171, capH: 0.339, capY: 3.175,   corkR: 0.134, corkH: 0.136, corkY: 3.266, colR: 0.177, colH: 0.203, colY: 2.859, labelH: 1.073, labelY: 1.045 });
    const setChampagne = mkSet("champagne", {
      capPts: [[0.209, 3.028], [0.194, 3.232], [0.19, 3.39], [0.192, 3.435], [0.206, 3.48], [0.22, 3.526], [0.232, 3.565], [0.226, 3.588], [0.136, 3.593]],
      corkR: 0.22, corkR2: 0.153, corkH: 0.203, corkY: 3.706,
      colR: 0.201, colR2: 0.26, colH: 0.565, colY: 2.746,
      labelH: 0.96, labelY: 0.989,
      muselet: true, musBeltY: 3.526, musBeltR: 0.24400000000000002 });
    // v7.0.2 : sélection UNIFIÉE par silhouette (shapeKindOf : fiche → région →
    // type) — geoByKind indexe par forme, geoByType reste le repli par type.
    const geoByKind = {
      bordeaux: setBordeaux, bourgogne: setBourgogne, flute: setFlute,
      rose: setRose, champagne: setChampagne, loire: setLoire,
    };
    const geoByType = {
      red:       setBordeaux,   // bordelaise (v7.0.2 : défaut — épaule haute typique)
      white:     setBordeaux,   // bordelaise (Alsace/Bourgogne déduits de la région)
      rose:      setRose,       // bordelaise au col allongé (type Provence/Loire)
      sparkling: setChampagne,
      dessert:   setBordeaux,   // bordelaise aussi (Sauternes/Monbazillac)
    };

    // Emplacement vide : projection à plat d'une bordelaise (couchée comme les
    // bouteilles, orientée selon la parité du slot) — un peu plus étroite que les
    // vraies bouteilles pour bien se distinguer
    // v7.1.0 : le fantôme reste une bordelaise — demi-longueur RÉELLE
    const GHOST_HALF = BOTTLE_METAS.bordeaux.half;
    const GHOST_DZ_PUNT = 2.0 - GHOST_HALF;          // piqûre devant : cul au bord
    const GHOST_DZ_NECK = 2.0 - (GHOST_HALF + 0.11); // goulot devant : verre au bord
    const ghostPts = _normProfile(BOTTLE_PROFILES.bordeaux).slice(1, -1)
      .map(([r, y]) => [r * 0.85, y]);
    const ghostShape = new THREE.Shape();
    ghostPts.forEach(([r, y], i) => {
      const yy = GHOST_HALF - y;                       // goulot → +Z après rotateX(-π/2)
      if (i === 0) ghostShape.moveTo(r, yy); else ghostShape.lineTo(r, yy);
    });
    [...ghostPts].reverse().forEach(([r, y]) => ghostShape.lineTo(-r, GHOST_HALF - y));
    const emptyGeo = new THREE.ShapeGeometry(ghostShape);
    emptyGeo.rotateX(-Math.PI / 2);
    // La même silhouette, prête à être cernée (v8.0.3) : chaque point porte la direction
    // du bord à cet endroit, d'où le trait tire son écart
    const ghostHull = emptyGeo.clone();
    {
      const p = ghostHull.attributes.position, n = ghostHull.attributes.normal, N = p.count, a = new THREE.Vector3(), b = new THREE.Vector3();
      for (let i = 0; i < N; i++) {
        a.fromBufferAttribute(p, (i + N - 1) % N); b.fromBufferAttribute(p, (i + 1) % N);
        b.sub(a).normalize(); n.setXYZ(i, b.x, b.y, b.z);
      }
    }
    // Contour de la silhouette (remplace l'anneau)
    const ghostEdge = new THREE.BufferGeometry().setFromPoints(
      ghostPts.map(([r, y]) => new THREE.Vector3(r, 0, -(GHOST_HALF - y)))
        .concat([...ghostPts].reverse().map(([r, y]) => new THREE.Vector3(-r, 0, -(GHOST_HALF - y))))
    );

    // ── Ombre de contact (MODE ACTIF, SHADOWS_3D_PCF=false) : halo doux posé sur
    //    la planche, sous chaque bouteille. Léger ; pas d'ombre d'une étagère sur
    //    l'autre. Le matériau/géométrie sont créés ici, le mesh par bouteille n'est
    //    ajouté que si le mode PCF est désactivé (voir plus bas).
    const _shCv = document.createElement("canvas");
    _shCv.width = _shCv.height = 128;
    const _shx = _shCv.getContext("2d");
    const _shg = _shx.createRadialGradient(64, 64, 5, 64, 64, 62);
    _shg.addColorStop(0, "rgba(0,0,0,0.42)");
    _shg.addColorStop(0.6, "rgba(0,0,0,0.16)");
    _shg.addColorStop(1, "rgba(0,0,0,0)");
    _shx.fillStyle = _shg; _shx.fillRect(0, 0, 128, 128);
    const contactTex = new THREE.CanvasTexture(_shCv);
    contactTex.colorSpace = THREE.SRGBColorSpace;
    const contactMat = new THREE.MeshBasicMaterial({ map: contactTex, transparent: true, depthWrite: false });
    const contactGeo = new THREE.PlaneGeometry(1.05, 3.5);
    contactGeo.rotateX(-Math.PI / 2);
    const contactSpots = [];   // v7.6.2 : une ombre de contact par bouteille, fusionnées

    // ── Matériaux par type de vin ──
    // v8.0.0 — Deux familles de verre, comme en vrai :
    //  · sombre (rouge, effervescent) : opaque et réfléchissant, on ne voit pas à
    //    travers une bouteille de bordeaux dans une cave ;
    //  · clair (blanc, rosé, liquoreux) : fine pellicule de reflets, et c'est la
    //    robe du vin qu'on voit. Sans auto-éclairage : il donnait un aspect laiteux.
    // Pas de `transmission` (réfraction réelle) : elle redessine toute la scène dans
    // un tampon de la taille du canevas, trop lourd sur téléphone pour une grande cave.
    // Teinte des bouteilles estompées
    const GLASS_3D = { red: 0x3E5C4A, white: 0xE4DDB0, rose: 0xF0E6DC, sparkling: 0x2F4A26, dessert: 0xF2EEE0 };
    // Environnement de réflexion des muselets et des plaques (envMap par matériau,
    // pas scene.environment : le bois et l'éclairage n'y sont pas soumis)
    const envCv = document.createElement("canvas");
    envCv.width = 256;
    envCv.height = 128;
    const ec = envCv.getContext("2d");
    const envGrad = ec.createLinearGradient(0, 0, 0, 128);
    envGrad.addColorStop(0, "#56503F");
    envGrad.addColorStop(0.5, "#2C2822");
    envGrad.addColorStop(1, "#14120E");
    ec.fillStyle = envGrad;
    ec.fillRect(0, 0, 256, 128);
    ec.fillStyle = "#FFF3DD";                  // « fenêtres » chaudes
    ec.fillRect(30, 16, 26, 36);
    ec.fillRect(150, 12, 40, 26);
    ec.fillStyle = "#D8E4F2";                  // contre-jour froid
    ec.fillRect(224, 30, 16, 32);
    const metalEnv = new THREE.CanvasTexture(envCv);
    metalEnv.mapping = THREE.EquirectangularReflectionMapping;
    metalEnv.colorSpace = THREE.SRGBColorSpace;

    // Godrons : plissé vertical des coiffes/capsules (bump map) — les reflets se
    // strient le long de la courbure, c'est ce qui donne la lecture du volume
    const fluteCv = document.createElement("canvas");
    fluteCv.width = 256;
    fluteCv.height = 64;
    const fc = fluteCv.getContext("2d");
    for (let px = 0; px < 256; px++) {
      const v = 150 + Math.round(90 * Math.sin((px / 256) * Math.PI * 2 * 36));
      fc.fillStyle = `rgb(${v},${v},${v})`;
      fc.fillRect(px, 0, 1, 64);
    }
    const fluteTex = new THREE.CanvasTexture(fluteCv);
    fluteTex.wrapS = fluteTex.wrapT = THREE.RepeatWrapping;

    // Environnement « cave » du verre, du vin et des capsules : intérieur sombre,
    // bandeau LED au plafond (une barre : un anneau dessinait un « 8 » sur
    // l'épaule), reflets latéraux doux
    const caveCv = document.createElement("canvas");
    caveCv.width = 512; caveCv.height = 256;
    const cx2 = caveCv.getContext("2d");
    const caveGrad = cx2.createLinearGradient(0, 0, 0, 256);
    caveGrad.addColorStop(0, "#3a332b"); caveGrad.addColorStop(0.45, "#17130f"); caveGrad.addColorStop(1, "#060504");
    cx2.fillStyle = caveGrad; cx2.fillRect(0, 0, 512, 256);
    cx2.fillStyle = "#fff6e6"; cx2.fillRect(200, 22, 112, 9);
    cx2.fillStyle = "rgba(255,240,215,0.45)"; cx2.fillRect(190, 33, 132, 5);
    for (const cx of [80, 314]) {
      const lg = cx2.createLinearGradient(cx - 40, 0, cx + 40, 0);
      lg.addColorStop(0, "rgba(233,216,188,0)"); lg.addColorStop(0.5, "rgba(233,216,188,0.35)"); lg.addColorStop(1, "rgba(233,216,188,0)");
      cx2.fillStyle = lg; cx2.fillRect(cx - 40, 50, 80, 120);
    }
    const caveEnv = new THREE.CanvasTexture(caveCv);
    caveEnv.mapping = THREE.EquirectangularReflectionMapping;
    caveEnv.colorSpace = THREE.SRGBColorSpace;

    const DARK_GLASS  = { red: 0x14221a, sparkling: 0x22401f };
    const CLEAR_GLASS = { white: [0xdfe8dc, 0.10], rose: [0xf1ebe5, 0.09], dessert: [0xe6e2cf, 0.10] };
    const CLEAR_WINE  = { white: 0xDCC04A, rose: 0xE2877E, dessert: 0xC98A1E };
    // Repère de couleur porté par la capsule (feuille métallique teintée)
    const CAP_3D = { red: 0x6b1424, white: 0xCFC6A2, rose: 0xD996A4, sparkling: 0x24492f, dessert: 0xC8962F };
    const mats = {}, capMats = {}, fadedMats = {}, wineInMats = {};
    for (const k of Object.keys(WINE_TYPES)) {
      if (DARK_GLASS[k]) {
        mats[k] = new THREE.MeshPhysicalMaterial({ color: DARK_GLASS[k], roughness: 0.06, metalness: 0,
          clearcoatRoughness: 0.04, envMap: caveEnv, envMapIntensity: 1.6 });
      } else {
        const [glass, opacity] = CLEAR_GLASS[k] || CLEAR_GLASS.white;
        mats[k] = new THREE.MeshPhysicalMaterial({ color: glass, transparent: true, opacity, roughness: 0.09, metalness: 0,
          envMap: caveEnv, envMapIntensity: 1.6 });
        wineInMats[k] = new THREE.MeshPhysicalMaterial({ color: CLEAR_WINE[k] || CLEAR_WINE.white, roughness: 0.05, metalness: 0,
          clearcoat: 0.4, envMap: caveEnv, envMapIntensity: 0.9, transparent: true, opacity: 0.55, depthWrite: false });
      }
      // Bouteille estompée (filtre, recherche, vin localisé)
      fadedMats[k] = new THREE.MeshPhysicalMaterial({ color: GLASS_3D[k] || 0xE7E2D4, roughness: 0.06, metalness: 0,
        transparent: true, opacity: 0.13, clearcoat: 1, clearcoatRoughness: 0.08 });
      capMats[k] = new THREE.MeshPhysicalMaterial({ color: CAP_3D[k] || CAP_3D.red, metalness: 0.75, roughness: 0.32,
        clearcoat: 0.6, clearcoatRoughness: 0.2, bumpMap: fluteTex, bumpScale: k === "sparkling" ? 0.035 : 0.01,
        envMap: caveEnv, envMapIntensity: 1.25 });
    }
    // Liège moucheté (grain + lenticelles) : texture canvas partagée par tous les bouchons
    const corkCv = document.createElement("canvas");
    corkCv.width = corkCv.height = 64;
    const cc = corkCv.getContext("2d");
    cc.fillStyle = "#C8A165";
    cc.fillRect(0, 0, 64, 64);
    for (let i = 0; i < 220; i++) {
      const x = Math.random() * 64, y = Math.random() * 64, r = Math.random() * 1.6 + 0.4;
      cc.fillStyle = Math.random() < 0.72 ? "rgba(122,90,52,0.75)" : "rgba(238,216,172,0.7)";
      cc.beginPath();
      cc.ellipse(x, y, r, r * (0.4 + Math.random() * 0.6), Math.random() * Math.PI, 0, 6.3);
      cc.fill();
    }
    const corkTex = new THREE.CanvasTexture(corkCv);
    corkTex.colorSpace = THREE.SRGBColorSpace;
    corkTex.wrapS = corkTex.wrapT = THREE.RepeatWrapping;
    const corkMat  = new THREE.MeshStandardMaterial({
      map: corkTex, roughness: 0.9, metalness: 0,
      bumpMap: corkTex, bumpScale: 0.028,   // grain du liège en relief
    });
    // Muselet : fil métallique sombre, plaque gris métal
    const museletMat = new THREE.MeshStandardMaterial({
      color: 0x807A6A, roughness: 0.35, metalness: 0.85,
      envMap: metalEnv, envMapIntensity: 0.9,
    });
    // Plaque : métal poli — reflets d'environnement appuyés + vernis
    const plaqueMat  = new THREE.MeshPhysicalMaterial({
      color: 0xD8D8D8, roughness: 0.10, metalness: 0.92,
      clearcoat: 1, clearcoatRoughness: 0.08,
      envMap: metalEnv, envMapIntensity: 1.35,
    });
    // Blason imprimé de la plaque (décalque transparent) : couronne, écu à bande
    // et lettrage circulaire factice, encre olive comme les vraies capsules
    const decalCv = document.createElement("canvas");
    decalCv.width = decalCv.height = 256;
    const dc = decalCv.getContext("2d");
    const ink = "#56523A";
    dc.fillStyle = ink;
    dc.beginPath();                                  // couronne
    dc.moveTo(104, 96); dc.lineTo(110, 80); dc.lineTo(120, 92); dc.lineTo(128, 76);
    dc.lineTo(136, 92); dc.lineTo(146, 80); dc.lineTo(152, 96);
    dc.closePath();
    dc.fill();
    dc.beginPath();                                  // écu
    dc.moveTo(100, 102); dc.lineTo(156, 102); dc.lineTo(156, 138);
    dc.quadraticCurveTo(156, 158, 128, 168);
    dc.quadraticCurveTo(100, 158, 100, 138);
    dc.closePath();
    dc.fill();
    dc.save();
    dc.clip();
    dc.strokeStyle = "rgba(255,255,255,0.8)";        // bande diagonale
    dc.lineWidth = 10;
    dc.beginPath(); dc.moveTo(94, 110); dc.lineTo(162, 162); dc.stroke();
    dc.restore();
    dc.strokeStyle = ink;                            // lettrage circulaire factice
    dc.lineWidth = 9;
    dc.lineCap = "round";
    for (let a = -2.55; a <= -0.6; a += 0.21) {
      dc.beginPath(); dc.arc(128, 128, 100, a, a + 0.10); dc.stroke();
    }
    for (let a = 0.6; a <= 2.55; a += 0.21) {
      dc.beginPath(); dc.arc(128, 128, 100, a, a + 0.10); dc.stroke();
    }
    const decalTex = new THREE.CanvasTexture(decalCv);
    decalTex.colorSpace = THREE.SRGBColorSpace;
    decalTex.anisotropy = 8;
    const plaqueDecalMat = new THREE.MeshStandardMaterial({
      map: decalTex, transparent: true, roughness: 0.55, metalness: 0.25,
    });
    const labelMat = new THREE.MeshStandardMaterial({ color: 0xEFE6D0, roughness: 0.85, metalness: 0, side: THREE.DoubleSide });
    // Collerette : face avant seule, sinon son envers se voyait à travers le verre clair
    const collarMat = Object.assign(labelMat.clone(), { side: THREE.FrontSide });

    // ── Étiquettes texturées : blason, titre et fausses écritures (canvas par type) ──
    const mkLabelTex = (accent, labelName) => {
      const cv = document.createElement("canvas");
      cv.width = 256; cv.height = 256;
      const c2 = cv.getContext("2d");
      // labelName fourni par la bouteille (vrai nom du vin)
      // Fond crème + liseré
      c2.fillStyle = "#EFE6D0"; c2.fillRect(0, 0, 256, 256);
      c2.strokeStyle = accent; c2.lineWidth = 4; c2.strokeRect(13, 13, 230, 230);
      // Couronne
      c2.fillStyle = "#C9A84C";
      c2.beginPath();
      c2.moveTo(108, 40); c2.lineTo(114, 26); c2.lineTo(122, 36); c2.lineTo(128, 22);
      c2.lineTo(134, 36); c2.lineTo(142, 26); c2.lineTo(148, 40);
      c2.closePath(); c2.fill();
      // Écu avec bande diagonale
      c2.fillStyle = accent;
      c2.beginPath();
      c2.moveTo(104, 44); c2.lineTo(152, 44); c2.lineTo(152, 74);
      c2.quadraticCurveTo(152, 92, 128, 100);
      c2.quadraticCurveTo(104, 92, 104, 74);
      c2.closePath(); c2.fill();
      c2.save(); c2.clip();
      c2.strokeStyle = "rgba(255,255,255,0.75)"; c2.lineWidth = 9;
      c2.beginPath(); c2.moveTo(100, 50); c2.lineTo(156, 96); c2.stroke();
      c2.restore();
      // Titre en serif
      c2.fillStyle = "#3A3024"; c2.textAlign = "center";
      // Titre = nom réel du vin, taille auto-ajustée, jusqu'à 2 lignes
      const wineName = (labelName || "Millésime").trim() || "Millésime";
      c2.fillStyle = "#3A3024"; c2.textAlign = "center";
      const words = wineName.split(/\s+/);
      let ln1 = "", ln2 = "";
      for (const w of words) {
        if ((ln1 + " " + w).trim().length <= 14 && !ln2) ln1 = (ln1 + " " + w).trim();
        else ln2 = (ln2 + " " + w).trim();
      }
      if (ln2.length > 16) ln2 = ln2.slice(0, 15) + "…";
      const fsz = Math.max(18, 32 - Math.max(ln1.length, ln2.length));
      c2.font = `bold italic ${fsz}px Georgia, 'Times New Roman', serif`;
      if (ln2) { c2.fillText(ln1, 128, 132); c2.fillText(ln2, 128, 132 + fsz + 2); }
      else c2.fillText(ln1, 128, 142);
      // Lignes de fausse écriture
      c2.fillStyle = "#6B5E4A";
      c2.fillRect(58, 162, 140, 6);
      c2.fillRect(78, 182, 100, 5);
      c2.fillRect(96, 200, 64, 5);
      c2.fillStyle = accent;
      c2.fillRect(88, 222, 80, 7);
      return cv;
    };
    // Texture solidaire de la bouteille : sur une bouteille tête-bêche (lacet 180°),
    // le texte apparaît renversé — il suit le sens bouchon/culot, comme en 2D.
    // Étiquettes générées par (type + nom du vin), mises en cache
    const labelMatCache = new Map();
    const labelMatFor = (tp, name) => {
      const key = tp + "|" + ((name || "").trim() || "Millésime");
      if (labelMatCache.has(key)) return labelMatCache.get(key);
      const tex = new THREE.CanvasTexture(mkLabelTex(LABEL_INK[tp], name));
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      tex.center.set(0.5, 0.5);
      tex.rotation = 0;
      const mat = new THREE.MeshStandardMaterial({
        map: tex, roughness: 0.85, metalness: 0, side: THREE.DoubleSide,
      });
      labelMatCache.set(key, mat);
      return mat;
    };
    // Bois texturé : grain en canvas, décliné par essence (RACK_WOODS, une essence
    // par casier via rackStyleOf) — matériaux mis en cache par essence
    const mkWoodTex = (base, dark) => {
      const cv = document.createElement("canvas");
      cv.width = cv.height = 256;
      const c2 = cv.getContext("2d");
      c2.fillStyle = base;
      c2.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 46; i++) {                  // veines horizontales irrégulières
        const yy = Math.random() * 256;
        c2.strokeStyle = Math.random() < 0.72 ? dark : "#FFFFFF";
        c2.globalAlpha = 0.05 + Math.random() * 0.10;
        c2.lineWidth = 0.6 + Math.random() * 1.8;
        c2.beginPath();
        c2.moveTo(0, yy);
        c2.bezierCurveTo(85, yy + (Math.random() * 8 - 4), 170, yy + (Math.random() * 8 - 4), 256, yy + (Math.random() * 6 - 3));
        c2.stroke();
      }
      c2.globalAlpha = 1;
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = 4;
      return tex;
    };
    // Fer forgé : métal sombre légèrement verni
    const ironMat = new THREE.MeshPhysicalMaterial({
      color: 0x202027, roughness: 0.42, metalness: 0.6,
      clearcoat: 0.55, clearcoatRoughness: 0.3,
      envMap: metalEnv, envMapIntensity: 0.7,
    });
    const woodMats = {};
    const woodOf = (wood) => {
      if (!woodMats[wood.name]) {
        woodMats[wood.name] = {
          top:  new THREE.MeshStandardMaterial({ map: mkWoodTex(wood.top,  wood.dark), roughness: 0.72, metalness: 0 }),
          side: new THREE.MeshStandardMaterial({ map: mkWoodTex(wood.side, wood.dark), roughness: 0.8,  metalness: 0 }),
        };
      }
      return woodMats[wood.name];
    };
    const PLANK_H = 0.22;
    // Plaque-étiquette (porte-étiquette de cave) fixée au chant avant de chaque
    // planche : taille indépendante de l'épaisseur de la planche, fond crème,
    // cadre couleur d'accent du casier, texte sombre — lisible sur toute essence.
    const mkPlaqueTex = (label, accent, pw, ph) => {
      const cv = document.createElement("canvas");
      cv.width = Math.min(2048, Math.round(pw * 300));
      cv.height = Math.round(ph * 300);
      const c2 = cv.getContext("2d");
      c2.fillStyle = "#F2E8D5";
      c2.fillRect(0, 0, cv.width, cv.height);
      c2.strokeStyle = accent;
      c2.lineWidth = Math.max(6, cv.height * 0.07);
      c2.strokeRect(c2.lineWidth / 2 + 2, c2.lineWidth / 2 + 2, cv.width - c2.lineWidth - 4, cv.height - c2.lineWidth - 4);
      c2.fillStyle = "#2A1C0E";
      let fs = Math.round(cv.height * 0.52);
      c2.font = `700 ${fs}px Inter, sans-serif`;
      while (fs > 20 && c2.measureText(label).width > cv.width - cv.height) {
        fs -= 4;
        c2.font = `700 ${fs}px Inter, sans-serif`;
      }
      c2.textAlign = "center";
      c2.textBaseline = "middle";
      c2.fillText(label, cv.width / 2, cv.height * 0.54);
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      return tex;
    };
    // v7.0.1 : silhouettes des emplacements vides nettement plus discrètes —
    // les « ombres » sombres gênaient la lecture, surtout en superposition
    const emptyMat = new THREE.MeshBasicMaterial({ color: 0x202020, transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false });
    const ringMat  = new THREE.LineBasicMaterial({ color: 0x3a3a3a, transparent: true, opacity: 0.42 });
    // v7.1.0 / v7.1.2 : en SUPERPOSITION, les fantômes des couches AU-DESSUS de
    // la rangée de base sont MASQUÉS (visible=false) au repos — l'opacité 0 ne
    // suffisait pas : le matériau écrivait quand même dans le depth buffer et
    // occultait le fond, laissant une trace sombre disgracieuse (bug v7.1.x).
    // Ils restent tappables (le raycaster interroge la liste des cibles, pas la
    // visibilité) et réapparaissent le temps d'un glisser/déposer.
    const emptyMatUp = new THREE.MeshBasicMaterial({ color: 0x202020, transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false });
    const ringMatUp  = new THREE.LineBasicMaterial({ color: 0x3a3a3a, transparent: true, opacity: 0.42 });
    const _upperGhosts = [];   // meshes + rings des couches hautes (toggle groupé)
    let _ghostsShown = false;  // état courant (drag en cours ?) pour le picking
    const showUpperGhosts = (on) => {
      _ghostsShown = on;
      for (const o of _upperGhosts) o.visible = on;
    };

    // ── Contour de sélection (v8.0.1) ──
    // Toute la silhouette de la bouteille est entourée d'un trait doré d'épaisseur
    // constante à l'écran : net pour une sélection multiple ou une recherche, avec un
    // halo pour un vin localisé. Dessiné par-dessus la scène, il reste entier même
    // derrière une voisine ; un masque (pochoir) propre à chaque bouteille protège
    // l'intérieur, sinon l'or se verrait à travers le verre clair.
    const SEL_GOLD = 0xFFB419;
    const pxToClip = { value: new THREE.Vector2() };     // 1 px CSS en coordonnées écran, réglé par layout()
    const outlineTrash = [];                             // à libérer au démontage
    const keepForTrash = (o) => { outlineTrash.push(o); return o; };
    const flat = { depthTest: false, depthWrite: false, transparent: true, stencilWrite: true };
    const maskMat = keepForTrash(new THREE.MeshBasicMaterial({ ...flat, colorWrite: false,
      stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp }));
    const strokeMat = (width, opacity, flatShape = false) => {
      const m = keepForTrash(new THREE.MeshBasicMaterial({ ...flat, color: SEL_GOLD, toneMapped: false, opacity,
        side: THREE.DoubleSide, stencilFunc: THREE.NotEqualStencilFunc }));
      m.onBeforeCompile = (sh) => {
        sh.uniforms.pxToClip = pxToClip;
        sh.uniforms.strokePx = { value: width };
        // Bouteille : on s'écarte selon la normale. Ombre à plat : perpendiculairement au bord
        sh.vertexShader = "uniform vec2 pxToClip; uniform float strokePx;\n" + sh.vertexShader.replace("#include <project_vertex>",
          `#include <project_vertex>
           vec2 away = (normalMatrix * normal).xy;
           ${flatShape ? "away = vec2(-away.y, away.x);" : ""}
           gl_Position.xy += normalize(away + 1e-6) * pxToClip * strokePx * gl_Position.w;`);
      };
      m.customProgramCacheKey = () => flatShape ? "mm-stroke-flat" : "mm-stroke";
      return m;
    };
    const sharpLine = strokeMat(2.4, 1), glowLine = strokeMat(1.9, 1);
    const GLOW = [9, 8, 7, 6, 5, 4, 3], glowOp = (w) => 0.05 + 0.012 * (9 - w);
    const glowMats  = GLOW.map((w) => strokeMat(w, glowOp(w)));
    let ghostMats = null;                                // créés au premier déplacement
    const hullOf = (set) => set.hull ||= keepForTrash(mmMergeGeos(THREE,
      [set.body, set.cap, set.cork, set.corkTop, set.plaque, ...(set.muselet || [])].filter(Boolean).map((g) => g.clone())));
    let lastRef = 0;
    const addOutline = (grp, glow) => {
      const empty = grp.userData.empty === true;         // l'ombre d'un emplacement vide
      const hull = empty ? ghostHull : hullOf(grp.userData.set), ref = (lastRef = lastRef % 255 + 1), kit = new THREE.Group();
      if (empty && !ghostMats) keepForTrash(ghostHull);
      if (empty) ghostMats ||= { glow: GLOW.map((w) => strokeMat(w, glowOp(w), true)), line: strokeMat(1.9, 1, true) };
      const add = (mat, order) => {
        const m = new THREE.Mesh(hull, mat);
        m.renderOrder = order;
        m.onBeforeRender = () => { mat.stencilRef = ref; };   // matériaux partagés, masque propre à la bouteille
        kit.add(m);
      };
      add(maskMat, 20);
      if (glow) (empty ? ghostMats.glow : glowMats).forEach((m) => add(m, 21));
      add(empty ? ghostMats.line : glow ? glowLine : sharpLine, 22);
      grp.add(kit);
      return kit;
    };

    // ── Construction des casiers, étagère par étagère (fidèle à la grille 2D) ──
    // Un "rack" de données = un casier indépendant : largeur propre (colonnes ×
    // espacement constant), étagères internes identiques.
    // Les casiers peuvent donc avoir des dimensions et dispositions différentes.
    const SPACING  = 1.06;                     // espacement des bouteilles (constant partout)
    // v7.0.2 : espacement des clayettes réglable (⚙️ Options, vue 3D) — le
    // facteur module la distance ENTRE clayettes et entre casiers ; la hauteur
    // d'emboîtement des piles (LAYER_DY) reste physique, donc inchangée.
    const gapK = this._shelfGapPct() / 100;
    const SHELF_DY   = 2.0 * gapK;               // entre étagères d'un même casier
    const RACK_GAP = 1.1 * gapK;                 // espace entre casiers
    const rollOf = (fi, i) => ((((i + 1) * 2654435761 + fi * 97) >>> 0) % 1000 / 1000 - 0.5) * 0.18;   // ±5°
    const pickables = [];
    const rackAnchors = [];                   // pour les overlays HTML
    let yCursor = 0;                           // haut du casier courant

    // ── Clayettes coulissantes (v8.0.0) ──
    // Chaque étagère physique est un groupe : planche, plaque, ombres et bouteilles
    // avancent ensemble. `slides` vaut null si l'animation est coupée (Options).
    const slides = this._shelfAnim === "off" ? null : { groups: new Map(), cur: null, parts: [] };
    let shelfAnim = null;                      // moteur d'animation, créé après le premier dessin
    const sceneAdd = scene.add.bind(scene);
    if (slides) scene.add = (...objs) => {
      const sg = slides.cur && slides.groups.get(slides.cur);
      if (sg) { sg.add(...objs); return scene; }
      return sceneAdd(...objs);
    };
    racks.forEach((rack, fi) => {
      const layout = rack.layout || "side_by_side";
      // v7.6.2 — un cube n'a pas de colonnes : une place par « rangée ». Le
      // formulaire laisse pourtant `columns` à sa valeur (8 par défaut) ; avec
      // elle, la 3D entassait toutes les bouteilles d'un cube en X sur quelques
      // points. Le bon nombre de places vient du pavage, pas de ce champ.
      const cols  = mmIsCube(layout) ? 1 : (rack.columns || 8);
      // Superposition : les bouteilles s'empilent en 2 à 4 couches par clayette.
      // La grille de slots reste linéaire : chaque « rangée virtuelle » est une
      // couche ; `levels` rangées consécutives partagent la même planche.
      const levels = layout === "stacked" ? Math.max(1, Math.min(4, rack.levels || 1)) : 1;
      // v7.0.1 : empilement en PYRAMIDE — les couches supérieures reposent dans
      // les creux de la couche du dessous (décalage d'un demi-entraxe, géré plus
      // bas) ; la hauteur de couche correspond à l'emboîtement réel :
      // dy = √((2r)² − (S/2)²) ≈ 0.66 pour r = 0.424 (bordelaise réelle, v7.1.0)
      // et S = 1.06 — les formes plus fines s'emboîtent un peu plus, marge OK.
      const LAYER_DY = 0.66;                                   // hauteur d'une couche emboîtée
      const shelfStep = SHELF_DY + (levels - 1) * LAYER_DY;    // pas entre clayettes
      const { total, depth } = this._rackGeom(rack);
      const shelves  = Math.ceil(total / cols);                // rangées virtuelles
      const physShelves = Math.max(1, Math.ceil(shelves / (levels * depth)));
      // Profondeur : deux rangs sur une clayette deux fois plus profonde. Le
      // rang du fond recule, le rang de devant avance ; la planche suit.
      const PLANK_DZ = depth > 1 ? 7.4 : 4.0;
      const ROW_DZ   = depth > 1 ? 1.85 : 0;
      // Casier en X : pas de grille. Les emplacements sont ceux du pavage des
      // quatre triangles, vus de face — exactement ce qu'on voit du cube dans la
      // vraie cave, les bouteilles pointant vers soi. Le reste de la boucle ne
      // change pas : seules les coordonnées sont fournies autrement.
      const xPack = (() => {
        if (!mmIsCube(layout)) return null;
        const xg = this._rackGeom(rack);
        const R = xg.radius;                      // rayon commun, repère 0–100
        const pts = xg.cube.pts;
        // Côté du cube : c'est le pavage qui le fixe, pas l'inverse. Un cercle
        // de rayon R dans le repère 0–100 doit mesurer, une fois dans la scène,
        // le rayon réel d'une bouteille — sinon elles se chevauchent ou flottent.
        const XR_WORLD = SPACING / 2;             // même jeu que sur une clayette
        return { pts, size: (XR_WORLD * 100) / R, losange: xg.variant === "diamond" };
      })();
      const orient = rack.orientation === "neck" ? 0 : 1;     // punt(piqûre)=1→retourné→piqûre devant ; neck(goulot)=0→défaut→goulot devant
      const tilt   = layout === "semi_lying";
      const halfW = xPack ? xPack.size / 2 : (cols * SPACING) / 2;
      const yTop = yCursor;
      let occ = 0;
      const plankW = cols * SPACING + 1.1;
      const rackName = rack.name || `Casier ${fi + 1}`;
      const showPlate = this._labelMode === "plate" || this._labelMode === "both";
      const st0 = this._rackLook(rack, fi);        // essence + accent + cadre du casier
      // Un cube en X n'a ni montants, ni toit, ni pieds, ni croisillons de
      // casier : il a quatre parois et une croix. On neutralise donc les
      // éléments de cadre, qui sinon se superposent au cube.
      const st = mmIsCube(rack.layout)
        ? { ...st0, posts: false, cross: false, panels: false, roof: false, feet: false }
        : st0;
      const isIron = st.iron;                      // fer forgé : pas de bois du tout
      const wm = woodOf(st.wood);
      const plaqueEdge = new THREE.MeshStandardMaterial({ color: st.accent, roughness: 0.5, metalness: 0.2 });

      for (let r = 0; r < shelves; r++) {
        // Étagère physique + niveau dans la pile (h = 0 : sur la clayette, v7.6.2)
        // Ordre des emplacements : le rang varie en premier, puis le niveau,
        // puis l'étagère — même décomposition que _slotPos côté carte.
        const rank = r % depth;
        const rest = Math.floor(r / depth);
        const psh = Math.floor(rest / levels);
        // v7.6.2 — h : hauteur dans la pile (0 = sur la clayette) ; lv : rang
        // compté depuis le haut de la pile, qui sert à placer la couche.
        const h = this._lvlUp(rest % levels, levels), lv = levels - 1 - h;
        // Le pavage donne l'AXE de la bouteille ; shelfY est sa ligne de repos,
        // c'est-à-dire un rayon plus bas. Sans ce décalage, le rang du haut
        // sort du cube par le toit.
        const shelfY = xPack
          ? yTop - (xPack.pts[r] ? (xPack.pts[r].y / 100) * xPack.size : 0) - BOTTLE_R
          : yTop - psh * shelfStep - lv * LAYER_DY;
        // La planche est posée une seule fois par étagère physique : au rang
        // de devant de la couche de base, sinon on empilerait deux planches.
        // Un casier en X n'a aucune planche : ses bouteilles reposent dans les
        // triangles, pas sur des clayettes.
        const isBase = xPack ? false : (h === 0 && rank === 0);
        // v7.0.1 : pyramide — une couche sur deux (en partant de la base) est
        // décalée d'un demi-entraxe : les bouteilles reposent dans les creux
        const stackOff = (layout === "stacked" && (h % 2) === 1) ? SPACING / 2 : 0;
        if (slides) {
          // Les cubes en X et le semi-couché (vitrine) ne sont pas des tiroirs
          const k = (xPack || tilt) ? null : `${rack.id}|${psh}`;
          slides.cur = k;
          if (k && !slides.groups.has(k)) {
            const sg = new THREE.Group();
            sg.userData = { rackId: rack.id, shelfKey: k, shelfY, halfW: plankW / 2, dz: PLANK_DZ, depth, levels };
            slides.groups.set(k, sg); sceneAdd(sg);
          }
        }

        // Étagère : planche en bois (dessus affleurant le repos des bouteilles),
        // ou tôle fine sombre pour les caves en fer forgé — une seule planche
        // par étagère physique (sous la couche de base de la pile)
        if (isBase) {
        const plank = new THREE.Mesh(
          new THREE.BoxGeometry(plankW, isIron ? 0.10 : PLANK_H, PLANK_DZ),
          isIron ? ironMat : [wm.side, wm.side, wm.top, wm.side, wm.side, wm.side]
        );
        plank.position.set(0, shelfY - (isIron ? 0.05 : PLANK_H / 2), 0);
        if (SHADOWS_3D_PCF) { plank.receiveShadow = true; plank.castShadow = true; }
        scene.add(plank);
        if (slides && slides.cur) { slides.groups.get(slides.cur).userData.shelfY = shelfY; plank.userData = { shelfKey: slides.cur }; slides.parts.push(plank); }

        if (isIron) {
          // Lisse avant décorative sous la tôle
          const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, plankW - 0.2, 10), ironMat);
          rail.rotation.z = Math.PI / 2;
          rail.position.set(0, shelfY - 0.17, PLANK_DZ / 2 - 0.08);
          if (SHADOWS_3D_PCF) rail.castShadow = true;
          scene.add(rail);
        }

        // Plaque-étiquette accrochée au chant avant : nom du casier + position de
        // l'étagère (si plusieurs) — taille indépendante de l'épaisseur de la planche
        if (showPlate) {
          const lblTxt = physShelves > 1 ? `${rackName} · ${psh + 1}` : rackName;
          const pw = Math.min(plankW - 0.6, Math.max(1.4, lblTxt.length * 0.17 + 0.5));
          const ph = 0.42;
          const plaque = new THREE.Mesh(
            new THREE.BoxGeometry(pw, ph, 0.035),
            [plaqueEdge, plaqueEdge, plaqueEdge, plaqueEdge,
             new THREE.MeshStandardMaterial({ map: mkPlaqueTex(lblTxt, st.accent, pw, ph), roughness: 0.6, metalness: 0 }),
             plaqueEdge]
          );
          plaque.position.set(0, shelfY - 0.245, PLANK_DZ / 2 + 0.02);
          scene.add(plaque);
          if (slides && slides.cur) { plaque.userData = { shelfKey: slides.cur }; slides.parts.push(plaque); }
        }
        }  // fin isBase (planche / lisse / plaque)

        for (let c = 0; c < cols; c++) {
          const i = r * cols + c;
          if (i >= total) break;
          const entry = slotOf[`${rack.id}:${i}`];
          const x = xPack
            ? (xPack.pts[r] ? ((xPack.pts[r].x / 100) - 0.5) * xPack.size : 0)
            : -halfW + SPACING / 2 + c * SPACING + stackOff;
          // Pas de décalage avant/arrière : bouteilles parallèles, entièrement sur la
          // clayette (3.3 à 4.1 de long selon la forme pour 4.0 de profondeur)
          // Rang avant devant, rang arrière au fond. Sur une clayette simple,
          // les bouteilles restent centrées comme avant.
          const stag = xPack ? 0 : (depth > 1 ? (rank === 0 ? ROW_DZ : -ROW_DZ) : 0);
          // Tête-bêche : parité de base + sens de départ (orient) ; côte à côte/semi : orient = sens commun
          // v7.3.1 — Tête-bêche : l'alternance repart de zéro à CHAQUE clayette.
          // Elle se calculait sur l'index global `i`, donc avec un nombre de
          // colonnes IMPAIR la parité basculait d'une clayette à l'autre et la
          // rangée du dessous se retrouvait inversée (3 colonnes : goulot-cul-
          // goulot, puis cul-goulot-cul). Signalé par uchi317, issue #14.
          // Avec un nombre de colonnes PAIR, `c % 2` et `i % 2` sont identiques :
          // les caves existantes concernées sont donc inchangées.
          const baseParity = layout === "alternating" ? c % 2
            : (layout === "alternating_2d" || layout === "quinconce") ? (r + c) % 2 : 0;
          const isAltLayout = layout === "alternating" || layout === "alternating_2d" || layout === "quinconce";
          // Les deux rangs sont tête-bêche : goulots du fond vers l'arrière.
          const parity = xPack ? orient
            : ((isAltLayout ? (baseParity ^ orient) : orient) ^ (depth > 1 ? rank : 0));

          if (!entry) {
            // Même alignement au bord avant que les vraies bouteilles (la silhouette
            // n'a pas de bouchon : le verre est placé là où serait celui d'une bordelaise)
            const gdz = parity === 1 ? GHOST_DZ_PUNT : GHOST_DZ_NECK;
            // v7.1.0 : couche haute de superposition → matériaux invisibles au repos
            const upper = layout === "stacked" && !isBase;
            const disc = new THREE.Mesh(emptyGeo, upper ? emptyMatUp : emptyMat);
            disc.position.set(x, shelfY + 0.012, stag + gdz);
            const ring = new THREE.LineLoop(ghostEdge, upper ? ringMatUp : ringMat);
            ring.position.set(x, shelfY + 0.013, stag + gdz);
            if (parity === 1) disc.rotation.y = ring.rotation.y = Math.PI;
            disc.userData = { empty: true, slot: i, rackId: rack.id, base: { x, shelfY, stag, fi, i, parity }, ring };
            // v7.1.2 : couche haute masquée au repos (visible=false → aucun rendu,
            // aucune écriture profondeur), révélée pendant le drag & drop
            if (upper) { disc.visible = false; ring.visible = false; disc._ghUp = true; ring._ghUp = true; _upperGhosts.push(disc, ring); }
            pickables.push(disc);
            scene.add(disc, ring);
            continue;
          }
          occ++;

          const wine = entry.wine;
          const tp = WINE_TYPES[wine.type] ? wine.type : "red";
          const filtered =
            (this._filter !== "all" && wine.type !== this._filter) ||
            (this._filterEvent !== "all" && (wine.event || "") !== this._filterEvent) ||
            (this._occasionFilter && (wine.event || "") !== this._occasionFilter) ||
            // Vin sélectionné dans la liste : on grise toutes les AUTRES bouteilles
            (this._searchHits && !this._searchHits.has(wine.id)) ||
            (this._selected && wine.id !== this._selected);

          // v7.0.2 : silhouette via shapeKindOf (fiche → région → type) — même
          // logique que la 2D, rendu identique dans toutes les vues
          const shapeKey = shapeKindOf(wine);
          const set = geoByKind[shapeKey] || geoByType[tp] || setBordeaux;
          const g = new THREE.Group();
          const body = new THREE.Mesh(set.body, filtered ? fadedMats[tp] : mats[tp]);
          if (SHADOWS_3D_PCF) { body.castShadow = !filtered; body.receiveShadow = true; }
          const cap  = new THREE.Mesh(set.cap, capMats[tp]);
          // Tête du champignon en liège : la couronne autour de la plaque (fût évasé
          // + bord de la calotte) est en liège apparent, seul le centre est couvert
          // par la plaque métallique
          const cork = new THREE.Mesh(set.cork, corkMat);
          const corkTop = set.corkTop ? new THREE.Mesh(set.corkTop, corkMat) : null;
          // Collerette : prolonge la coiffe sur l'effervescent, crème sinon
          const col  = new THREE.Mesh(set.collar, tp === "sparkling" ? capMats[tp] : collarMat);
          // Étiquette : texture solidaire de la bouteille (tête-bêche → texte renversé avec elle)
          const lblMat = labelMatFor(tp, wine.name) || labelMat;
          const lbl  = new THREE.Mesh(set.label, lblMat);
          cap.visible = cork.visible = lbl.visible = !filtered;
          // Collerette masquée en disposition semi-couchée (demande utilisateur)
          col.visible = !filtered && !tilt;
          // Ombre de contact : couche de base uniquement (superposition) et
          // hors mode PCF (qui projette déjà ses propres ombres)
          if (!filtered && isBase && !SHADOWS_3D_PCF) {
            // Immobiles : rassemblées en une seule pièce après la boucle.
            contactSpots.push([x, shelfY + 0.011, stag, slides?.cur]);
          }
          g.add(body, cap, cork, col, lbl);
          if (corkTop) {
            corkTop.visible = !filtered;
            g.add(corkTop);
          }
          if (set.muselet) {
            for (const geo of set.muselet) {
              const m = new THREE.Mesh(geo, museletMat);
              m.visible = !filtered;
              g.add(m);
            }
            const pl = new THREE.Mesh(set.plaque, plaqueMat);
            pl.visible = !filtered;
            g.add(pl);
            const dm = new THREE.Mesh(set.plaqueDecal, plaqueDecalMat);
            dm.visible = !filtered;
            g.add(dm);
          }
          if (wineInMats[tp]) {
            // Vin visible dans le verre clair. renderOrder : le vin se dessine avant
            // le verre pour une superposition correcte.
            const wineIn = new THREE.Mesh(set.bodyIn, wineInMats[tp]);
            wineIn.visible = !filtered;
            wineIn.renderOrder = 1;
            body.renderOrder = 2;
            g.add(wineIn);
          }

          if (parity === 1) g.rotation.y = Math.PI;
          // Roulis très léger (déterministe par slot) : juste assez pour un rendu
          // vivant, sans casser l'alignement ni l'entraxe régulier (PJ : répartition).
          const roll = rollOf(fi, i);
          g.rotation.z = roll;
          // Échelle du format (magnum/demi) : radiale en x/y, longueur en z —
          // bornée par sizeScale pour ne jamais déranger l'entraxe
          const sc = sizeScale(entry.size || wine.size);   // format de LA bouteille
          // Plafond de longueur par forme : bouchon compris, la bouteille ne doit
          // jamais déborder de la planche (profondeur 4.0, marge 0.02)
          // v7.1.0 : la flûte (4.07 u) peut déborder légèrement de la clayette
          // (4.0 u) comme en vraie cave — le clamp ne bride plus que les
          // grands formats (magnum et au-delà)
          const scL = Math.min(sc.l, 4.40 / (set.tip + set.half));
          g.scale.set(sc.r, sc.r, scL);
          // Alignement au bord avant de la clayette (z = +2) : pointe du bouchon au
          // bord pour les bouteilles à l'endroit, culot au bord pour les tête-bêche.
          // Le pivot du roulis étant le point de contact (l'axe est à y = rest·sc.r),
          // on compense x et y pour que l'axe reste à l'aplomb exact de l'emplacement
          g.position.set(
            x + set.rest * sc.r * Math.sin(roll),
            shelfY + set.rest * sc.r * (1 - Math.cos(roll)),
            stag + (parity === 1 ? 2.0 - set.half * scL : 2.0 - set.tip * scL)
          );
          if (tilt) {
            // Semi-couché : bouteille couchée inclinée ~32°. L'extrémité choisie est
            // posée EN BAS À L'AVANT, l'autre relevée vers l'arrière.
            //  - "piqûre en bas" (parity 1) → piqûre/cul au sol devant, goulot en l'air
            //  - "goulot en bas" (parity 0) → goulot au sol devant, piqûre en l'air
            const TILT = 0.56;                              // ~32°
            const puntDown = (parity === 1);
            g.rotation.set(0, 0, 0);
            if (puntDown) g.rotation.y = Math.PI;           // amène la piqûre vers l'avant
            g.rotation.x = TILT;                            // bascule l'extrémité avant vers le bas
            // Distance du centre à l'extrémité BASSE selon l'orientation (la pointe
            // du bouchon est un peu plus longue que la piqûre) → levage exact pour
            // que cette extrémité repose sur la planche sans passer dessous.
            const downDist = (puntDown ? set.half : set.tip) * scL;
            g.position.set(
              x,
              shelfY + downDist * Math.sin(TILT) + 0.02,
              stag + (puntDown ? 2.0 - set.half * scL : 2.0 - set.tip * scL)
            );
          }
          g.userData = {
            wineId: wine.id, slotIdx: entry.slotIdx, slot: i, rackId: rack.id,
            // Pour la dépose optimiste exacte : coordonnées du slot + paramètres
            // de placement de CETTE bouteille (forme/format)
            base: { x, shelfY, stag, fi, i, parity },
            set, rest: set.rest, tip: set.tip, half: set.half, scR: sc.r, scL,
          };

          if (wine.id === this._selected || this._searchHits?.has(wine.id)) {
            addOutline(g, wine.id === this._selected);
          }
          body.userData = g.userData;
          cap.userData = g.userData;
          pickables.push(body);
          if (slides) Object.assign(g.userData, { shelfKey: slides.cur, rank, depth, h, levels, tilt: !!tilt, xpack: !!xPack });
          scene.add(g);
        }
      }

      if (slides) slides.cur = null;   // le cadre du casier reste fixe
      const yBot = xPack ? yTop - xPack.size
        : yTop - (physShelves - 1) * shelfStep - (levels - 1) * LAYER_DY;

      // ── Cadre du casier : éléments composables (montants / croisillons / toit /
      // caisson / pieds), tous rendus dans le matériau du casier (bois ou fer) ──
      const frTop = yTop + 1.0, frBot = yBot - PLANK_H;
      const frH = frTop - frBot;
      const frameMat = isIron ? ironMat : wm.side;
      const addBeam = (w, h, d, x, y, z, rotX = 0) => {
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), frameMat);
        if (rotX) m.rotation.x = rotX;
        m.position.set(x, y, z);
        if (SHADOWS_3D_PCF) m.castShadow = m.receiveShadow = true;
        scene.add(m);
      };
      const px = plankW / 2 - 0.07, pz = 2.0 - 0.07, yMid = (frTop + frBot) / 2;
      if (st.posts) {
        if (isIron) {
          // Fer forgé : montants ronds aux quatre coins, boules de faîtage
          // (pas de boules sous un toit — elles le transperceraient)
          for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
            const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, frH, 10), ironMat);
            post.position.set(sx * px, yMid, sz * pz);
            if (SHADOWS_3D_PCF) post.castShadow = post.receiveShadow = true;
            scene.add(post);
            if (!st.roof) {
              const ball = new THREE.Mesh(new THREE.SphereGeometry(0.085, 12, 10), ironMat);
              ball.position.set(sx * px, frTop + 0.07, sz * pz);
              if (SHADOWS_3D_PCF) ball.castShadow = true;
              scene.add(ball);
            }
          }
        } else {
          for (const sx of [-1, 1]) for (const sz of [-1, 1])
            addBeam(0.14, frH, 0.14, sx * px, yMid, sz * pz);
        }
      }
      if (st.cross) {
        // Croisillons en X sur les flancs (dans le plan z/y)
        const L = Math.hypot(3.6, frH), th = Math.atan2(3.6, frH);
        for (const sx of [-1, 1]) {
          addBeam(0.05, L, 0.04, sx * (plankW / 2 + 0.03), yMid, 0,  th);
          addBeam(0.05, L, 0.04, sx * (plankW / 2 + 0.03), yMid, 0, -th);
        }
      }
      if (st.panels) {
        // Caisson fermé : panneaux latéraux pleins
        addBeam(0.10, frH, 4.0, -(plankW / 2 + 0.05), yMid, 0);
        addBeam(0.10, frH, 4.0,  (plankW / 2 + 0.05), yMid, 0);
      }
      if (st.roof || st.panels) {
        // Toit : plateau supérieur sur toute l'emprise
        addBeam(plankW + 0.3, 0.12, 4.0, 0, frTop + 0.06, 0);
      }
      if (st.feet) {
        for (const sx of [-1, 1]) for (const sz of [-1, 1])
          addBeam(0.14, 0.55, 0.14, sx * px, frBot - 0.275, sz * pz);
      }

      // Le cube et sa croix : quatre parois, deux diagonales. Les bouteilles
      // reposent dans les quatre triangles ainsi formés.
      if (xPack) {
        const sz = xPack.size, hz = sz / 2;
        const cyMid = (yTop + yBot) / 2;
        const DZ = 3.4;                           // profondeur du cube
        const TH = 0.16;                          // épaisseur des parois
        const mat = isIron ? ironMat : [wm.side, wm.side, wm.top, wm.side, wm.side, wm.side];
        const wall = (w, h, x, y) => {
          const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, DZ), mat);
          m.position.set(x, y, 0);
          if (SHADOWS_3D_PCF) { m.castShadow = true; m.receiveShadow = true; }
          scene.add(m);
        };
        wall(sz + TH * 2, TH, 0, yTop + TH / 2);          // paroi haute
        wall(sz + TH * 2, TH, 0, yBot - TH / 2);          // paroi basse
        wall(TH, sz, -hz - TH / 2, cyMid);                // paroi gauche
        wall(TH, sz,  hz + TH / 2, cyMid);                // paroi droite
        for (const sign of [1, -1]) {
          const diag = new THREE.Mesh(
            new THREE.BoxGeometry(sz * Math.SQRT2, 0.11, DZ * 0.92), mat);
          diag.position.set(0, cyMid, 0);
          diag.rotation.z = sign * Math.PI / 4;
          if (SHADOWS_3D_PCF) { diag.castShadow = true; diag.receiveShadow = true; }
          scene.add(diag);
        }
        // Cube à losange : quatre montants entre les milieux des côtés.
        // Repère 0–100 (y vers le bas) → scène : centre du montant, et pente
        // ±45° selon le quart du cube.
        if (xPack.losange) {
          for (const [cx, cy, a] of [[25, 25, 1], [75, 25, -1], [75, 75, 1], [25, 75, -1]]) {
            const bar = new THREE.Mesh(
              new THREE.BoxGeometry(sz * Math.SQRT2 / 2, 0.11, DZ * 0.92), mat);
            bar.position.set((cx / 100 - 0.5) * sz, yTop - (cy / 100) * sz, 0);
            bar.rotation.z = a * Math.PI / 4;
            if (SHADOWS_3D_PCF) { bar.castShadow = true; bar.receiveShadow = true; }
            scene.add(bar);
          }
        }
      }
      rackAnchors.push({ rack, fi, yTop, yBot, halfW, occ, total });
      // Casier suivant : sous la dernière étagère, avec un écart visuel
      // Espace réservé sous le casier pour ses repères (plaque/bulle) → espacement
      // visuel uniforme quel que soit le mode d'affichage des repères 3D.
      const plateReserve  = (this._labelMode === "plate" || this._labelMode === "both") ? 0.55 : 0;
      const bubbleReserve = (this._labelMode === "bubble" || this._labelMode === "both") ? 1.25 : 0;
      const markReserve = Math.max(plateReserve, bubbleReserve);
      // Si le PROCHAIN casier est semi-couché, ses bouteilles montent ~2 unités
      // au-dessus de sa planche → on réserve de l'espace au-dessus de lui (sous CE
      // casier) pour qu'elles ne percutent pas la clayette/les repères du dessus.
      const nextRack = racks[fi + 1];
      const nextTilted = nextRack && (nextRack.layout || "side_by_side") === "semi_lying";
      const tiltReserve = nextTilted ? 1.60 : 0;   // v7.1.0 : marge élargie (flûte semi-couchée plus haute)
      yCursor = yBot - SHELF_DY - RACK_GAP - markReserve - tiltReserve;
    });

    // Ombres de contact : une pièce pour toute la scène au lieu d'une par bouteille.
    if (slides) scene.add = sceneAdd;
    if (contactSpots.length) {
      // … ou par clayette, puisque les ombres coulissent avec elle
      const byKey = new Map();
      for (const sp of contactSpots) { const k = sp[3] || ""; if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(sp); }
      for (const [k, list] of byKey) {
        const merged = mmMergeGeos(THREE, list.map(([cx, cy, cz]) => contactGeo.clone().translate(cx, cy, cz)));
        const m = new THREE.Mesh(merged, contactMat);
        (k && slides && slides.groups.get(k) ? slides.groups.get(k) : scene).add(m);
      }
    }
    contactGeo.dispose();

    // Marqueur de dépôt (drag & drop)
    let dropKit = null, dropOn = null;
    const markDrop = (o) => {
      const on = o && (o.userData.empty ? o : o.parent);
      if (on === dropOn) return;
      if (dropKit) dropOn.remove(dropKit);
      dropOn = on || null;
      dropKit = on ? addOutline(on, true) : null;
    };

    // ── Cadrage au plus juste : pleine largeur, hauteur exacte ──
    const bbox = new THREE.Box3().setFromObject(scene);
    const c3 = bbox.getCenter(new THREE.Vector3());
    const s3 = bbox.getSize(new THREE.Vector3());
    const MARGIN_X = 1.03;
    // Petite cave : on cadre au moins la largeur d'un casier de 6 bouteilles. Sans ce
    // plancher, trois bouteilles occupaient toute la carte et paraissaient énormes à
    // côté d'une grande cave. Les clayettes gardent leur taille et sont centrées.
    const fitX = Math.max(s3.x, 6 * SPACING + 1.1);
    const PAD_TOP = 0.45, PAD_BOT = 0.95;     // marges monde (bas = place du badge)

    // v7.1.8 — HAUTEUR VISIBLE RÉELLE, calculée dans le repère de la CAMÉRA.
    // La caméra regarde la scène avec ~16° d'élévation : sous cette inclinaison,
    // une scène profonde occupe à l'écran PLUS de hauteur que sa hauteur monde
    // (s3.y). Le cadrage se basait pourtant sur s3.y, d'où un contenu tronqué —
    // le premier casier était rogné, et l'écart grandissait avec l'espacement
    // des clayettes (d'où le contournement « régler l'espacement à 60 % »
    // signalé par la communauté).
    // On projette donc les 8 coins de la boîte englobante dans le repère caméra
    // et on mesure l'amplitude verticale réelle. Sécurité anti-régression : on
    // ne fait qu'ÉLARGIR le cadrage — une scène déjà entièrement visible reste
    // affichée à l'identique.
    const camOffset = new THREE.Vector3(4.2, 8.0, 28);
    const _viewRot = new THREE.Matrix4().lookAt(
      camOffset, new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 1, 0),
    );
    const _viewInv = new THREE.Matrix4().copy(_viewRot).invert();
    let _camMinY = Infinity, _camMaxY = -Infinity;
    for (const cx of [bbox.min.x, bbox.max.x]) {
      for (const cyy of [bbox.min.y, bbox.max.y]) {
        for (const cz of [bbox.min.z, bbox.max.z]) {
          const p = new THREE.Vector3(cx - c3.x, cyy - c3.y, cz - c3.z).applyMatrix4(_viewInv);
          if (p.y < _camMinY) _camMinY = p.y;
          if (p.y > _camMaxY) _camMaxY = p.y;
        }
      }
    }
    // Hauteur retenue : la plus grande entre la mesure monde (comportement
    // historique) et la mesure caméra (réalité de l'écran) → jamais plus petit
    const viewH = Math.max(s3.y, (_camMaxY - _camMinY) || s3.y);

    // Lumière clé : viser le centre de la scène. En mode contact (défaut) il n'y a
    // pas de shadow map ; en mode PCF on cadre la shadow camera sur toute la scène.
    key.target.position.copy(c3);
    scene.add(key.target);
    key.position.set(c3.x + 5, c3.y + s3.y / 2 + 8, c3.z + 9);
    if (SHADOWS_3D_PCF) {                       // cadrage de la shadow map — inactif par défaut
      const sc = key.shadow.camera;
      sc.left = -(s3.x / 2 + 3); sc.right = s3.x / 2 + 3;
      sc.top  =  s3.y / 2 + 4;   sc.bottom = -(s3.y / 2 + 4);
      sc.near = 1; sc.far = 90;
      sc.updateProjectionMatrix();
    }

    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);

    // ── Configuration Renderer HD (créé en amont) ──
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    if (SHADOWS_3D_PCF) {                       // shadow map PCF — inactif par défaut
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;

    const canvas3d = renderer.domElement;
    let ctxLossCount = 0;
    const onCtxLost = (e) => {
      e.preventDefault();
      ctxLossCount++;
      setTimeout(() => {
        if (this._view === "3d" && (ctxLossCount >= 2 || glCtx.isContextLost?.())) {
          fallbackTo2D("Mémoire WebGL insuffisante sur cet écran — passage en vue 2D.");
        }
      }, 1500);
    };
    const onCtxRestored = () => {
      if (this._view === "3d") requestAnimationFrame(() => this._mount3D());
    };
    canvas3d.addEventListener("webglcontextlost", onCtxLost, false);
    canvas3d.addEventListener("webglcontextrestored", onCtxRestored, false);

    stage.innerHTML = "";
    stage.appendChild(renderer.domElement);
    renderer.domElement.style.cssText = "display:block;width:100%;height:100%;border-radius:12px;touch-action:pan-y";

    const draw = () => {
      // Ne JAMAIS appeler render() sur un contexte perdu : three lit alors
      // gl.getProgramInfoLog() == null et plante sur `null.trim()` (visible via
      // le chemin PMREM de génération de l'env-map au premier rendu).
      if (glCtx.isContextLost?.()) return;
      const front = shelfAnim?.state.renderOpen;
      if (!front) { renderer.render(scene, cam); return; }
      // Passe 1 : la cave sans la clayette ouverte, puis le voile. Passe 2 : la
      // clayette ouverte seule, par-dessus (profondeur remise à zéro)
      front.visible = false; renderer.render(scene, cam); front.visible = true;
      const hidden = [];
      for (const o of scene.children) if (o !== front && !o.isLight && o.visible) { o.visible = false; hidden.push(o); }
      const bg = scene.background, ac = renderer.autoClear;
      scene.background = null; renderer.autoClear = false; renderer.clearDepth();
      renderer.render(scene, cam);
      scene.background = bg; renderer.autoClear = ac;
      for (const o of hidden) o.visible = true;
    };

    // ── Overlays : badge sous chaque clayette + rail vertical à droite ──
    const placeOverlays = (w, h) => {
      stage.querySelectorAll(".t3-badge,.t3-rail").forEach((el) => el.remove());
      const toPx = (x, y, z) => {
        const p = new THREE.Vector3(x, y, z).project(cam);
        return { x: (p.x * 0.5 + 0.5) * w, y: (-p.y * 0.5 + 0.5) * h };
      };
      // v7.0.1 : TOUS les rails alignés sur le bord droit du casier le plus
      // large — avant, chaque rail suivait la largeur de SON casier, d'où des
      // menus en zigzag quand les casiers avaient des colonnes différentes.
      const maxHalfW = Math.max(0, ...rackAnchors.map(a => a.halfW));
      rackAnchors.forEach(({ rack, fi, yTop, yBot, halfW, occ, total }) => {
        const pct = Math.round((occ / total) * 100);

        if (this._labelMode === "bubble" || this._labelMode === "both") {
          // Bulle rattachée à SON casier : sous le bord avant de sa dernière étagère.
          // En mode "both", on la descend un peu plus pour passer sous la plaque.
          const bubbleY = yBot - (this._labelMode === "both" ? 0.50 : 0.32);
          const pb = toPx(0, bubbleY, (Math.max(1, rack.depth || 1) > 1 ? 7.4 : 4) / 2 + 0.06);
          const badge = document.createElement("div");
          badge.className = "t3-badge";
          badge.style.left = pb.x + "px";
          badge.style.top  = pb.y + "px";
          badge.innerHTML = `<b>${fi + 1}</b> ${esc(rack.name)} <span>${pct}%</span>`;
          stage.appendChild(badge);
          if (slides && !mmIsCube(rack.layout) && rack.layout !== "semi_lying") {
            // L'étiquette d'un casier l'ouvre, comme la plaque ou la planche
            badge.classList.add("t3-badge--tap");
            badge.addEventListener("click", (ev) => { ev.stopPropagation(); shelfAnim?.openRack(rack.id); });
          }
        }

        // Rail vertical : position horizontale COMMUNE (bord droit du plus
        // large), position verticale propre à chaque casier
        // v7.0.2 : rail ANCRÉ AU BORD DROIT de la carte (zone réservée RAIL_PX),
        // plus au bord du casier le plus large — les clayettes profitent de
        // toute la largeur. railMarginPx compense le centrage sur desktop large.
        if (this._racksLocked()) return;    // pas de rail : rien à poser
        const pr = toPx(maxHalfW, yTop + 0.7, 0);
        const rail = document.createElement("div");
        rail.className = "t3-rail";
        rail.style.top = Math.max(4, pr.y - 50) + "px";
        rail.style.right = (railMarginPx + 6) + "px";
        rail.innerHTML = `
          <button class="icon-btn" data-edit-rack="${esc(rack.id)}" title="Modifier">⚙</button>
          <button class="icon-btn" data-move-rack="${esc(rack.id)}" title="Déplacer le contenu">📦</button>
          <button class="icon-btn" data-del-rack="${esc(rack.id)}" title="Supprimer">✕</button>`;
        stage.appendChild(rail);
      });
      this._bind3DOverlays(stage, data, wines);
    };

    // ── Layout : la largeur dicte l'échelle, la hauteur suit le contenu ──
    let curW = 0;
    let railMarginPx = 0;                      // centrage desktop : décalage du rail (v7.0.2)
    // v7.0.2 : 48 → 40 px — réserve ajustée à la largeur réelle du rail,
    // la scène (donc les clayettes) récupère la différence
    // Zone réservée au rail d'actions, à droite de la scène. Verrouillée,
    // il n'y a plus de rail : la scène — donc les clayettes — récupère tout.
    const RAIL_PX = this._racksLocked() ? 0 : 40;
    // Largeur de rendu PLAFONNÉE : au-delà, la scène ne s'étire plus (bouteilles
    // géantes sur desktop) — on garde l'échelle de ~MAX_W px et on CENTRE le casier
    // dans la largeur réelle. Sous MAX_W (mobile/colonne), marge = 0 → inchangé.
    const MAX_W = 780;
    // v7.1.11 — PLAFOND GPU. Une grande cave (13 casiers × 3 niveaux) demande un
    // canvas de plusieurs milliers de pixels ; multiplié par le pixelRatio du
    // mobile, le tampon de rendu dépassait la taille maximale de texture du GPU
    // (4096 px sur la quasi-totalité des appareils Android). Le navigateur
    // écrêtait alors silencieusement le tampon : les casiers du haut
    // disparaissaient, et l'image ne correspondant plus à la projection, les
    // taps et le glisser-déposer tombaient à côté. Sur PC, la limite plus élevée
    // masquait le problème — d'où un bug invisible côté développeur.
    const maxTex = glCtx?.getParameter?.(glCtx.MAX_TEXTURE_SIZE) || 4096;
    const maxRb  = glCtx?.getParameter?.(glCtx.MAX_RENDERBUFFER_SIZE) || 4096;
    const maxVp  = glCtx?.getParameter?.(glCtx.MAX_VIEWPORT_DIMS);
    const maxVpH = (maxVp && maxVp[1]) ? maxVp[1] : 4096;
    // Plafond conservateur 4096 px (évite les échecs MSAA 4× / canvas vides sur
    // écran Retina/HiDPI desktop quand une cave comporte beaucoup d'étagères)
    const MAX_TEX = Math.max(2048, Math.min(maxTex, maxRb, maxVpH, 4096));
    const SAFE_PX = Math.floor(MAX_TEX * 0.97);      // marge de sécurité
    const layout = (w) => {
      curW = w;
      const effW = Math.min(w, MAX_W);
      const usable = Math.max(120, effW - RAIL_PX);
      let pxPerUnit = usable / (fitX * MARGIN_X);
      let h = Math.max(150, Math.round((viewH + PAD_TOP + PAD_BOT) * pxPerUnit));

      // 1) On réduit d'abord la finesse du rendu (jusqu'à 1) : la scène reste
      //    entière, seule la netteté baisse — invisible sur une cave normale.
      const wantDpr = Math.min(window.devicePixelRatio || 1, 2);
      let dpr = wantDpr;
      while (dpr > 1 && (h * dpr > SAFE_PX || w * dpr > SAFE_PX)) dpr -= 0.25;
      dpr = Math.max(1, Math.min(dpr, SAFE_PX / Math.max(h, w, 1)));
      // 2) Si la scène dépasse encore à finesse 1, on dézoome pour TOUT montrer
      //    plutôt que d'en tronquer une partie.
      if (h > SAFE_PX) {
        const k = SAFE_PX / h;
        pxPerUnit *= k;
        h = Math.max(150, Math.round(h * k));
      }
      renderer.setPixelRatio(dpr);
      const hW = (fitX * MARGIN_X) / 2;
      const extra = RAIL_PX / pxPerUnit;       // unités monde à droite (hors clayettes)
      // Marge de centrage quand la carte dépasse MAX_W (sinon 0)
      const margin = Math.max(0, (w - effW) / (2 * pxPerUnit));
      railMarginPx = Math.round(margin * pxPerUnit);   // v7.0.2 : le rail suit le centrage
      const hH = h / (2 * pxPerUnit);
      const cy = c3.y - (PAD_BOT - PAD_TOP) / 2;
      cam.left = -(hW + margin); cam.right = hW + extra + margin; cam.top = hH; cam.bottom = -hH;
      // Cadrage d'origine : élévation ~16° + léger décalage latéral (vue 3/4 douce).
      // La projection orthographique garde toutes les bouteilles parallèles malgré
      // le décalage — pas de point de fuite par bouteille.
      cam.position.set(c3.x + 4.2, cy + 8.0, c3.z + 28);
      cam.lookAt(new THREE.Vector3(c3.x, cy, c3.z));
      cam.updateProjectionMatrix();
      stage.style.height = h + "px";
      this._lastH3D = h;
      renderer.setSize(w, h);
      pxToClip.value.set(2 / w, 2 / h);
      draw();
      placeOverlays(w, h);
      if (shelfAnim) { shelfAnim.relayout(); draw(); }
    };
    layout(width);

    // ── Picking + drag & drop (raycaster) ──
    const ray = new THREE.Raycaster();
    const ptr = new THREE.Vector2();
    const setPtr = (e) => {
      const r = renderer.domElement.getBoundingClientRect();
      ptr.x = ((e.clientX - r.left) / r.width) * 2 - 1;
      ptr.y = -((e.clientY - r.top) / r.height) * 2 + 1;
    };
    const pickAt = (e, objs) => {
      setPtr(e);
      ray.setFromCamera(ptr, cam);
      // v7.1.9 : DEUX PASSES. Auparavant on révélait d'emblée les fantômes des
      // couches hautes (invisibles depuis la v7.1.2 mais devant rester
      // tappables) : un fantôme placé devant une bouteille était alors touché
      // en premier, ce qui volait le clic à la bouteille.
      // Passe 1 — ce qui est RÉELLEMENT visible a toujours la priorité.
      const hit = ray.intersectObjects(objs.filter(o => o.visible), false)[0];
      if (hit) return hit;
      // Passe 2 — rien de visible sous le curseur : on teste alors les
      // emplacements masqués, le temps de l'intersection seulement.
      const hidden = objs.filter(o => !o.visible);
      if (!hidden.length) return undefined;
      for (const o of hidden) o.visible = true;
      const hit2 = ray.intersectObjects(hidden, false)[0];
      for (const o of hidden) o.visible = o._ghUp ? _ghostsShown : false;
      return hit2;
    };

    // Clic simple : "click" est synthétisé par iOS après un vrai tap
    // et jamais après un scroll → fiable sur iPhone
    // Portrait d'un vin : la même bouteille que dans la cave (forme, verre, robe,
    // étiquette, format), debout sur fond transparent. Rendue dans un coin du canevas
    // de la cave, copiée, puis la cave est redessinée dans la même image : rien ne clignote.
    {
      const pScene = new THREE.Scene();
      pScene.add(new THREE.AmbientLight(0xfff4e0, 0.75));
      const pk = new THREE.DirectionalLight(0xffffff, 1.5); pk.position.set(3, 5, 8); pScene.add(pk);
      const pf = new THREE.DirectionalLight(0xc9d4ff, 0.5); pf.position.set(-6, 2, 5); pScene.add(pf);
      const PW = 1.36, PH = 4.5;
      const pCam = new THREE.OrthographicCamera(-PW / 2, PW / 2, PH - 0.12, -0.12, 0.1, 40);
      pCam.position.set(0, 0.8, 10); pCam.lookAt(0, 0.0, 0);
      const cache = (this._portraits ||= new Map());
      // Vins clairs en portrait : robe éclairée par l'arrière, comme une bouteille devant une lampe
      const pw = {}, PWC = { white: 0xECCB55, rose: 0xF2958A, dessert: 0xE29A2A };
      const pWine = (tp) => {
        return pw[tp] ||= Object.assign(wineInMats[tp].clone(), { color: new THREE.Color(PWC[tp]),
          emissive: new THREE.Color(PWC[tp]).multiplyScalar(0.14), opacity: 0.74 });
      };
      const build = (wine) => {
        const tp = WINE_TYPES[wine.type] ? wine.type : "red";
        const set = geoByKind[shapeKindOf(wine)] || geoByType[tp] || setBordeaux;
        const g = new THREE.Group(), add = (geo, mat, ro) => { const m = new THREE.Mesh(geo, mat); if (ro) m.renderOrder = ro; g.add(m); };
        add(set.body, mats[tp], 2); add(set.cap, capMats[tp]); add(set.cork, corkMat);
        if (set.corkTop) add(set.corkTop, corkMat);
        add(set.collar, tp === "sparkling" ? capMats[tp] : collarMat);
        add(set.label, labelMatFor(tp, wine.name) || labelMat);
        if (set.muselet) { for (const geo of set.muselet) add(geo, museletMat); add(set.plaque, plaqueMat); add(set.plaqueDecal, plaqueDecalMat); }
        if (wineInMats[tp]) {
          const m = new THREE.Mesh(set.bodyIn, pWine(tp)); m.renderOrder = 1;
          g.add(m);
        }
        const sc = sizeScale(wine.size), scL = Math.min(sc.l, 4.40 / (set.tip + set.half));
        g.scale.set(sc.r, sc.r, scL);
        const stand = new THREE.Group(); stand.add(g);
        g.position.set(0, -set.rest * sc.r, set.half * scL);   // axe centré, culot au sol
        stand.rotation.x = -Math.PI / 2;
        const face = new THREE.Group(); face.add(stand); face.rotation.y = Math.PI;
        return face;
      };
      const keyOf = (w) => [shapeKindOf(w), w.type, w.name, w.size || "75cl"].join("|");
      this._portraitOf = (w) => cache.get(keyOf(w)) || null;
      this._portraitRender = (list) => {
        if (glCtx.isContextLost?.()) return false;
        const dpr = renderer.getPixelRatio(), cv = renderer.domElement;
        const w = Math.min(204, cv.width), h = Math.min(Math.round(w * PH / PW), cv.height);
        const vp = new THREE.Vector4(), ac = renderer.autoClear; renderer.getViewport(vp);
        renderer.autoClear = true; renderer.setScissorTest(true);
        renderer.setViewport(0, 0, w / dpr, h / dpr); renderer.setScissor(0, 0, w / dpr, h / dpr);
        for (const wine of list) {
          const k = keyOf(wine); if (cache.has(k)) continue;
          const m = build(wine); pScene.add(m);
          renderer.render(pScene, pCam);
          const c = document.createElement("canvas"); c.width = w; c.height = h;
          c.getContext("2d").drawImage(cv, 0, cv.height - h, w, h, 0, 0, w, h);
          pScene.remove(m);
          cache.set(k, c.toDataURL("image/png"));
        }
        renderer.setScissorTest(false); renderer.setViewport(vp); renderer.autoClear = ac;
        draw();
        return true;
      };
    }

    // ── Moteur des clayettes : tiroir, bouteille tirée, caméra ──
    if (slides) shelfAnim = (() => {
      const st = { open: null, pulled: null, busy: false, cam0: null, renderOpen: null, slide: 0, solo: null, gone: false };
      const dim = new THREE.Mesh(new THREE.PlaneGeometry(400, 400),
        new THREE.MeshBasicMaterial({ color: 0x0a0806, transparent: true, opacity: 0, depthWrite: false, depthTest: false }));
      dim.renderOrder = 999;
      dim.position.z = 2.35; dim.visible = false; sceneAdd(dim);
      const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)");
      let instant = false;                     // réouverture sans mouvement après un redessin
      const D = () => (instant || calm?.matches) ? 0 : this._shelfAnim === "fast" ? 300 : 750;

      // ── Profils de mouvement (t de 0 à 1) ──
      const cubicIO = (t) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      const E = {
        inOut: cubicIO,
        out: (t) => 1 - Math.pow(1 - t, 3),
        // Descente dans le berceau : la bouteille accélère (pesanteur) jusqu'au contact
        fall: (t) => t * t,
        // Tiroir tiré à la main : accélération, freinage des coulisses, petit rebond
        // en butée de fin de course (1,2 % de la course, résorbé en fin de mouvement)
        drawerOpen: (t) => {
          const a = 0.8;
          if (t < a) return 1.012 * cubicIO(t / a);
          const u = (t - a) / (1 - a);
          return 1.012 - 0.012 * (1 - Math.pow(1 - u, 2));
        },
        // Fermeture amortie (type « soft-close ») : vive au départ, freinée sur la fin
        drawerClose: (t) => 1 - Math.pow(1 - t, 4),
        // Bouteille dans une case : frottement au démarrage, puis elle glisse
        friction: (t) => t < 0.5 ? 8 * t * t * t * t : 1 - 8 * Math.pow(1 - t, 4),
      };
      const tween = (dur, fn) => new Promise((res) => {
        if (!dur) { fn(1); draw(); res(); return; }
        const t0 = performance.now();
        const step = (now) => {
          if (st.gone) return;                 // scène démontée : la suite n'a plus lieu d'être
          const t = Math.min(1, Math.max(0, (now - t0) / dur));
          fn(t); draw();
          if (t < 1) requestAnimationFrame(step); else res();
        };
        requestAnimationFrame(step);
      });
      const overlays = (show) => stage.querySelectorAll(".t3-badge,.t3-rail")
        .forEach((el) => el.classList.toggle("t3-off", !show));
      const camState = () => ({ pos: cam.position.clone(), q: cam.quaternion.clone(),
        l: cam.left, r: cam.right, t: cam.top, b: cam.bottom, zoom: cam.zoom });
      const applyCam = (a, b, e) => {
        cam.position.lerpVectors(a.pos, b.pos, e);
        cam.quaternion.slerpQuaternions(a.q, b.q, e);
        cam.left = a.l + (b.l - a.l) * e; cam.right = a.r + (b.r - a.r) * e;
        cam.top = a.t + (b.t - a.t) * e; cam.bottom = a.b + (b.b - a.b) * e;
        cam.zoom = a.zoom + (b.zoom - a.zoom) * e;
        cam.updateProjectionMatrix();
      };
      // Vue plus plongeante (~30°) pour voir dans le tiroir. La caméra reste accrochée
      // à l'étagère FERMÉE : c'est la clayette qui avance, pas la vue qui la suit.
      const camFor = (sg) => {
        const c0 = st.cam0;
        const T0 = new THREE.Vector3(0, sg.userData.shelfY + 0.5, 0);
        const tmp = cam.clone(); tmp.position.copy(c0.pos); tmp.quaternion.copy(c0.q);
        tmp.left = c0.l; tmp.right = c0.r; tmp.top = c0.t; tmp.bottom = c0.b; tmp.zoom = c0.zoom;
        tmp.updateProjectionMatrix(); tmp.updateMatrixWorld();
        const p0 = T0.clone().project(tmp);
        const dir = new THREE.Vector3(4.2, 15.5, 25).normalize();
        tmp.position.copy(T0).addScaledVector(dir, 30); tmp.lookAt(T0);
        const { shelfY, dz, halfW } = sg.userData, LIM = 0.975;
        let hw = (c0.r - c0.l) / 2, hh = (c0.t - c0.b) / 2, cx, cy, x0, x1;
        const at = (x, y, z) => new THREE.Vector3(x, y, z).project(tmp);
        const frame = () => {
          cx = -p0.x * hw; cy = -p0.y * hh;
          tmp.left = cx - hw; tmp.right = cx + hw; tmp.top = cy + hh; tmp.bottom = cy - hh; tmp.zoom = 1;
          tmp.updateProjectionMatrix(); tmp.updateMatrixWorld();
          const xs = [-halfW, halfW].flatMap((x) => [st.slide - dz / 2, st.slide + dz / 2].map((z) => at(x, shelfY, z).x));
          x0 = Math.min(...xs); x1 = Math.max(...xs);
        };
        frame();
        // La clayette sortie doit tenir dans le cadre : léger recul si elle est plus large
        // que la carte, puis on décale la vue juste ce qu'il faut sur le côté ou vers le bas
        const k = (x1 - x0) / (2 * LIM);
        if (k > 1) { hw *= k; hh *= k; frame(); }
        cx += (x0 < -LIM ? x0 + LIM : x1 > LIM ? x1 - LIM : 0) * hw;
        const yf = at(0, shelfY - 0.35, st.slide + dz / 2).y;
        if (yf < -0.88) cy += (yf + 0.88) * hh;
        return { pos: tmp.position.clone(), q: tmp.quaternion.clone(),
          l: cx - hw, r: cx + hw, t: cy + hh, b: cy - hh, zoom: 1 };
      };

      // ── Trajectoire de la main selon l'endroit où se trouve la bouteille ──
      const X1 = new THREE.Vector3(1, 0, 0);
      const pitch = (a) => new THREE.Quaternion().setFromAxisAngle(X1, a);   // a < 0 : l'avant se relève
      const plan = (g) => {
        const ud = g.userData, p0 = g.position.clone(), q0 = g.quaternion.clone();
        const len = (ud.tip + ud.half) * (ud.scL || 1);       // longueur réelle, bouchon compris
        const r = ud.rest * (ud.scR || 1);                    // rayon réel
        // Axe de la bouteille ramené à l'horizontale, orienté vers soi
        const ax = new THREE.Vector3(0, 0, 1).applyQuaternion(q0); ax.y = 0;
        if (ax.z < 0) ax.negate(); ax.normalize();
        const keys = [];
        const add = (dp, dq, f, ease, back) => {
          const last = keys.length ? keys[keys.length - 1] : { p: p0, q: q0 };
          keys.push({ p: last.p.clone().add(dp), q: dq ? last.q.clone().premultiply(dq) : last.q.clone(), f, ease, back });
        };
        if (ud.tilt) {
          // Vitrine : on soulève la bouteille de son appui, puis on la ramène vers soi en la couchant
          add(new THREE.Vector3(0, 0.55, 0.25), null, 0.4, E.out, E.fall);
          add(new THREE.Vector3(0, 0.1, 1.3), pitch(-0.42), 0.6, E.inOut, E.inOut);
        } else if (ud.xpack) {
          // Case en X ou en losange : aucune place pour la soulever, on la tire dans son axe
          add(ax.clone().multiplyScalar(len * 0.62), null, 1.0, E.friction, E.inOut);
        } else if (ud.depth > 1 && ud.rank === 1) {
          // Rang du fond : on la monte au-dessus du rang de devant, puis on l'avance par-dessus
          add(new THREE.Vector3(0, 2 * r + 0.12, 0), pitch(-0.04), 0.45, E.out, E.fall);
          add(new THREE.Vector3(0, 0, len * 0.5 + 2 * 1.85), null, 0.6, E.inOut, E.inOut);
        } else {
          // Clayette : on la décolle du berceau (~1,5 cm), puis on la tire dans son axe.
          // L'entraxe (1,06) dépasse le plus gros diamètre (champagne 0,99) : rien ne
          // touche les voisines ; et 1,5 cm reste bien sous l'étagère du dessus.
          add(new THREE.Vector3(0, 0.15, 0), pitch(-0.035), 0.3, E.out, E.fall);
          add(ax.clone().multiplyScalar(len * 0.6), null, 0.6, E.inOut, E.inOut);
        }
        // Pile : les bouteilles qui reposent sur celle-ci (et celles posées sur elles)
        // sont soulevées d'abord, tenues pendant qu'on sort la bouteille, puis reposées
        const above = [];
        if (ud.levels > 1 && ud.shelfKey) {
          const all = pickables.filter(o => o.userData.wineId && o.userData.shelfKey === ud.shelfKey && o.userData.rank === ud.rank).map(o => o.parent);
          const seen = new Set([g]);
          const climb = (b) => all.forEach((o) => {
            const u2 = o.userData;
            if (!seen.has(o) && u2.h === b.userData.h + 1 && Math.abs(u2.base.x - b.userData.base.x) < 0.8) {
              seen.add(o); above.push({ g: o, p0: o.position.clone(), q0: o.quaternion.clone(),
                p1: o.position.clone().add(new THREE.Vector3(0, 0.45 + 0.12 * (u2.h - ud.h), 0)) });
              climb(o);
            }
          });
          climb(g);
        }
        return { g, p0, q0, keys, above };
      };
      const liftAbove = (pl, up, dur) => pl.above.length ? tween(dur, (t) => {
        const e = up ? E.out(t) : E.fall(t);
        for (const a of pl.above) up ? a.g.position.lerpVectors(a.p0, a.p1, e) : a.g.position.lerpVectors(a.p1, a.p0, e);
      }) : Promise.resolve();
      const seg = (g, a, b, dur, ease) => tween(dur, (t) => {
        const e = ease(t);
        g.position.lerpVectors(a.p, b.p, e);
        g.quaternion.slerpQuaternions(a.q, b.q, e);
      });
      const extract = async (pl, speed = 1) => {
        await liftAbove(pl, true, D() * 0.45 * speed);
        let cur = { p: pl.p0, q: pl.q0 };
        for (const k of pl.keys) { await seg(pl.g, cur, k, D() * k.f * speed, k.ease); cur = k; }
      };
      const putBack = async (pl, speed = 0.8) => {
        const ks = [{ p: pl.p0, q: pl.q0 }, ...pl.keys];
        for (let i = ks.length - 1; i > 0; i--) await seg(pl.g, ks[i], ks[i - 1], D() * ks[i].f * speed, ks[i].back || E.inOut);
        pl.g.position.copy(pl.p0); pl.g.quaternion.copy(pl.q0);
        await liftAbove(pl, false, D() * 0.4 * speed);
      };
      const pullBack = async () => { const pl = st.pulled; if (!pl) return; st.pulled = null; await putBack(pl); };
      const pull = async (g) => {
        if (st.pulled && st.pulled.g === g) return;
        await pullBack();
        const pl = plan(g); st.pulled = pl;
        await extract(pl);
      };

      // Contour à l'écran d'une bouteille, là où elle se trouve
      const anchorOf = (g) => {
        const b = new THREE.Box3().setFromObject(g), c = renderer.domElement.getBoundingClientRect();
        const xs = [], ys = [];
        for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) {
          const v = new THREE.Vector3(x, y, z).project(cam);
          xs.push(c.left + (v.x + 1) / 2 * c.width); ys.push(c.top + (1 - v.y) / 2 * c.height);
        }
        const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
        return { getBoundingClientRect: () => ({ left, right, top, bottom, width: right - left, height: bottom - top }) };
      };

      // ── Tiroir ──
      const close = async () => {
        if (!st.open) return;
        await pullBack();
        const o1 = dim.material.opacity;
        if (st.solo) {
          st.solo = null;
        } else {
          const sg = slides.groups.get(st.open), c1 = camState(), z1 = sg.position.z;
          await tween(D(), (t) => {
            sg.position.z = z1 * (1 - E.drawerClose(t));
            dim.material.opacity = o1 * (1 - E.inOut(t));
            applyCam(c1, st.cam0, E.inOut(t));
          });
        }
        dim.material.opacity = 0; dim.visible = false;
        st.open = null; st.renderOpen = null; this._openShelf = null; overlays(true); draw();
      };
      const open = async (k) => {
        if (st.open === k) return;
        if (st.open) await close();
        const sg = slides.groups.get(k); if (!sg) return;
        st.cam0 = camState();
        // Coulisses : sortie aux 2/3 pour une clayette simple (comme une cave réelle,
        // pour ne pas basculer), sortie totale pour une double profondeur (rang du fond)
        // ou une pile (il faut de la place au-dessus pour soulever les bouteilles)
        st.slide = sg.userData.dz * ((sg.userData.depth > 1 || sg.userData.levels > 1) ? 1.0 : 0.7);
        const c1 = camFor(sg);
        overlays(false); dim.visible = true; st.renderOpen = sg;
        await tween(D() * 1.15, (t) => {
          sg.position.z = st.slide * E.drawerOpen(t);
          dim.material.opacity = 0.66 * E.inOut(Math.min(1, t * 1.3));
          applyCam(st.cam0, c1, E.inOut(t));
        });
        sg.position.z = st.slide;
        st.open = this._openShelf = k;         // retenue : un redessin de la carte la laisse ouverte
      };
      // Bouteille sans clayette (vitrine, case en X ou en losange) : elle sort seule
      const soloOpen = async (g) => {
        if (st.open) await close();
        st.open = "#solo"; st.solo = g; st.renderOpen = g;
        overlays(false); dim.visible = true;
        const pl = plan(g); st.pulled = pl;
        const fade = tween(D() * 0.6, (t) => { dim.material.opacity = 0.66 * E.inOut(t); });
        await Promise.all([fade, extract(pl)]);
      };
      // Étiquette d'un casier : ouvre sa clayette (la plus basse s'il en a plusieurs,
      // c'est celle sous laquelle l'étiquette est posée)
      const run = async (fn) => { st.busy = true; try { await fn(); } finally { st.busy = false; } };
      const openRack = async (rackId) => {
        if (st.busy) return;
        const ks = [...slides.groups.keys()].filter((k) => slides.groups.get(k).userData.rackId === rackId);
        if (ks.length) await run(() => open(ks[ks.length - 1]));
      };
      const origOf = (g) => (st.pulled && st.pulled.g === g) ? st.pulled.p0.clone() : null;
      const dragStart = (g) => {
        if (!st.open) return;
        const pl = st.pulled;
        if (pl && pl.g === g) {
          // La bouteille tenue part avec le doigt : on ne la remet pas dans son berceau
          st.pulled = null; g.quaternion.copy(pl.q0);
          for (const a of pl.above) a.g.position.copy(a.p0);
        }
        if (g.parent && g.parent !== scene) scene.attach(g);   // ne suit plus la clayette
        if (!st.busy) run(close);
      };
      const relayout = () => {
        if (!st.open) return;
        overlays(false);
        if (!st.solo) { st.cam0 = camState(); applyCam(st.cam0, camFor(slides.groups.get(st.open)), 1); }
      };

      // « Localiser » : la clayette s'ouvre d'elle-même, si toutes les bouteilles du
      // vin y sont. Une seule fois : un redessin ne la rouvre pas si on l'a refermée.
      const reveal = () => {
        const keys = new Set(pickables.filter(o => o.userData.wineId === this._selected).map(o => o.userData.shelfKey || "#"));
        if (keys.size !== 1 || keys.has("#")) return;
        const k = [...keys][0];
        setTimeout(() => {
          if (st.gone) return;
          const rc = renderer.domElement.getBoundingClientRect();
          const v = new THREE.Vector3(0, slides.groups.get(k).userData.shelfY, 2).project(cam);
          window.scrollBy({ top: rc.top + (1 - v.y) / 2 * rc.height - window.innerHeight * 0.55, behavior: "smooth" });
          setTimeout(() => { if (!st.gone && !st.open && !st.busy) run(() => open(k)); }, 450);
        }, 250);
      };
      const resume = () => {
        if (this._locateNew) { this._locateNew = false; this._openShelf = null; if (this._selected) reveal(); return; }
        const k = this._openShelf;
        if (!k) return;
        if (!slides.groups.has(k)) { this._openShelf = null; return; }
        instant = true;                        // tout se fait sans attendre : durée nulle
        run(() => open(k)).finally(() => { instant = false; });
      };

      // ── Toucher ──
      const pick = async (e) => {
        if (this._bulkMode) return false;
        if (st.busy) return true;
        // Ce qui est sorti passe devant le reste : la bouteille seule, ou le tiroir ouvert et le voile
        const hit = st.solo
          ? (pickAt(e, pickables.filter(o => o.parent === st.solo)) || pickAt(e, [dim]))
          : pickAt(e, st.open ? [...pickables, ...slides.parts, dim] : pickables);
        const u = hit && hit.object.userData;
        if (hit && hit.object === dim) { await run(close); if (this._selected) this._clearHighlight(); return true; }
        if (u && u.shelfKey && !u.wineId && !u.empty) { await run(() => st.open === u.shelfKey ? close() : open(u.shelfKey)); return true; }
        if (u && u.wineId) {
          const wine = wines.find((w) => w.id === u.wineId); if (!wine) return true;
          const g = hit.object.parent;
          if (u.shelfKey) await run(async () => { await open(u.shelfKey); await pull(g); });
          else if (st.solo !== g) await run(() => soloOpen(g));
          if (this._lastPT === "touch") this._showBottlePanel(wine, anchorOf(g), true);
          else this._openModal("detail", { wine });
          return true;
        }
        if (u && u.empty) {
          const k = hit.object.parent && hit.object.parent.userData.shelfKey;
          if (k && st.open !== k) { await run(() => open(k)); }
          if (k) { this._openModal("bottle", { slot: { rack_id: u.rackId, slot: u.slot } }); return true; }
          return false;
        }
        if (!hit) {
          const sh = pickAt(e, slides.parts);
          if (sh) { const k = sh.object.userData.shelfKey; await run(() => st.open === k ? close() : open(k)); return true; }
          if (st.open) { await run(close); return true; }
        }
        return false;
      };
      return { state: st, pick, openRack, origOf, dragStart, relayout, resume };
    })();
    const onPick = async (e) => {
      if (this._t3Suppress) return;            // un drag vient de se terminer
      if (shelfAnim && await shelfAnim.pick(e)) return;
      const hit = pickAt(e, pickables);
      if (!hit) {
        // Toucher/clic dans le vide : referme l'aperçu épinglé éventuel
        if (this._bottlePanel) this._hideBottlePanel();
        else this._clearHighlight();             // « touchez ailleurs pour revenir »
        return;
      }
      const u = hit.object.userData;
      if (this._bulkMode) {
        if (u.empty) return;
        const wine = wines.find((w) => w.id === u.wineId);
        if (wine) this._toggleBulkItem(wine.id, u.rackId, u.slot, null);
        return;
      }
      if (u.empty) {
        this._openModal("bottle", { slot: { rack_id: u.rackId, slot: u.slot } });
        return;
      }
      const wine = wines.find((w) => w.id === u.wineId);
      if (!wine) return;
      if (this._lastPT === "touch") {
        // Tactile : 1er tap → aperçu épinglé (la fiche s'ouvre en touchant l'aperçu)
        this._showBottlePanel(wine, anchorFromEvent(e), true);
      } else {
        // Souris : ouverture directe de la fiche
        this._openModal("detail", { wine });
      }
    };
    renderer.domElement.addEventListener("click", onPick);

    // Drag & drop : déplacer vers un slot vide, permuter sur un slot occupé
    let drag = null;          // { ud, obj, group, orig, sx, sy, active }
    let hoverTarget = null;   // userData du slot survolé pendant le drag
    let hoverObj = null;      // objet 3D correspondant (pour le placement optimiste)

    const onDown = (e) => {
      if (shelfAnim?.state.busy) return;
      if (!e.isPrimary || this._bulkMode) return;
      // v7.1.9 CORRECTIF : ne chercher QUE parmi les bouteilles.
      // pickAt révèle temporairement les emplacements vides des couches hautes
      // (pour qu'ils restent tappables malgré visible=false). En superposition,
      // un de ces fantômes pouvait se trouver DEVANT une bouteille : le rayon le
      // touchait en premier, il n'a pas de wineId, et la fonction sortait —
      // rendant tout déplacement impossible alors que le simple tap marchait.
      const hit = pickAt(e, pickables.filter(o => o.userData && o.userData.wineId));
      if (!hit) return;
      drag = {
        ud: hit.object.userData, obj: hit.object,
        group: hit.object.parent,
        orig: shelfAnim?.origOf(hit.object.parent) || hit.object.parent.position.clone(),
        sx: e.clientX, sy: e.clientY, active: false,
      };
    };

    // ── Défilement automatique pendant le glisser (v7.1.11) ──────────────────
    // Sur une grande cave, la scène 3D mesure plusieurs milliers de pixels : on
    // ne voit que deux ou trois étages à la fois. Le glisser-déposer exigeant
    // que la source ET la destination soient visibles en même temps, déplacer
    // une bouteille vers un autre étage était tout simplement IMPOSSIBLE.
    // En approchant du haut ou du bas de l'écran, la page défile donc d'elle-même.
    const EDGE_PX = 90;          // zone sensible en bord d'écran
    const SPEED_MAX = 22;        // pixels par image, au contact du bord
    let _scrollRAF = null, _scrollV = 0, _lastPtrEvt = null;
    const scroller = () => {
      if (!drag || !drag.active || !_scrollV) { _scrollRAF = null; return; }
      const before = window.scrollY;
      window.scrollBy(0, _scrollV);
      // Le contenu suit le curseur pendant le défilement (sinon la bouteille
      // resterait figée à l'écran alors que la scène bouge sous elle)
      if (window.scrollY !== before && _lastPtrEvt) onMove(_lastPtrEvt);
      _scrollRAF = requestAnimationFrame(scroller);
    };
    const updateAutoScroll = (e) => {
      if (!drag || !drag.active) { _scrollV = 0; return; }
      const vh = window.innerHeight || 800;
      const top = e.clientY, bottom = vh - e.clientY;
      // Vitesse minimale de 1 px : sans elle, l'arrondi créait une bande morte à
      // l'entrée de la zone où le défilement ne démarrait pas.
      const spd = (d) => Math.max(1, Math.round(SPEED_MAX * (1 - d / EDGE_PX)));
      if (top < EDGE_PX)          _scrollV = -spd(top);
      else if (bottom < EDGE_PX)  _scrollV =  spd(bottom);
      else                        _scrollV = 0;
      if (_scrollV && !_scrollRAF) _scrollRAF = requestAnimationFrame(scroller);
    };

    const onMove = (e) => {
      if (!drag) return;
      if (!drag.active) {
        if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 7) return;
        drag.active = true;
        shelfAnim?.dragStart(drag.group);      // la clayette se referme, la bouteille suit le doigt
        showUpperGhosts(true);   // v7.1.0 : cibles des couches hautes visibles pendant le drag
        // Profondeur NDC de la bouteille : la déprojection doit se faire dans son
        // plan caméra, pas au milieu du frustum (sinon elle saute hors de la vue)
        drag.ndcZ = drag.orig.clone().project(cam).z;
        try { renderer.domElement.setPointerCapture(e.pointerId); } catch (err) { /* noop */ }
      }
      e.preventDefault();
      // La bouteille suit le curseur dans son plan caméra (effet "ghost")
      setPtr(e);
      const wp = new THREE.Vector3(ptr.x, ptr.y, drag.ndcZ).unproject(cam);
      drag.group.position.set(wp.x, wp.y + 0.3, wp.z);
      // Cible survolée : slots vides + bouteilles (sauf la bouteille déplacée)
      const targets = pickables.filter(o =>
        o !== drag.obj &&
        !(o.userData.wineId === drag.ud.wineId && o.userData.slotIdx === drag.ud.slotIdx));
      let hitObj = pickAt(e, targets)?.object || null;
      if (!hitObj) {
        // Rabattement : cible la plus proche du curseur en espace écran (~40 px)
        let bestD = 0.004;
        targets.forEach(o => {
          const p = (o.userData.empty ? o.position : o.parent.position).clone().project(cam);
          const d = (p.x - ptr.x) * (p.x - ptr.x) + (p.y - ptr.y) * (p.y - ptr.y);
          if (d < bestD) { bestD = d; hitObj = o; }
        });
      }
      if (hitObj) {
        hoverTarget = hitObj.userData;
        hoverObj = hitObj;
        markDrop(hitObj);
      } else {
        hoverTarget = null;
        hoverObj = null;
        markDrop(null);
      }
      _lastPtrEvt = e;            // v7.1.11 : mémorisé pour le défilement auto
      updateAutoScroll(e);
      draw();
    };

    // Pose une bouteille sur son emplacement : même calcul que le rendu, donc la
    // confirmation du serveur ne fait plus rien bouger.
    const placeExact = (group, base) => {
      const { rest, scR, half, tip, scL } = group.userData;
      const roll = rollOf(base.fi, base.i);
      group.rotation.set(0, base.parity === 1 ? Math.PI : 0, roll);
      group.position.set(
        base.x + rest * scR * Math.sin(roll),
        base.shelfY + rest * scR * (1 - Math.cos(roll)),
        base.stag + 2.0 - (base.parity === 1 ? half : tip) * scL
      );
    };

    const endDrag = (commit) => {
      if (!drag) return;
      _scrollV = 0; _lastPtrEvt = null;        // v7.1.11 : stoppe le défilement auto
      if (_scrollRAF) { cancelAnimationFrame(_scrollRAF); _scrollRAF = null; }
      showUpperGhosts(false);   // v7.1.0 : les cibles des couches hautes se rangent
      const wasActive = drag.active;
      const src = drag.ud;
      const group = drag.group, orig = drag.orig;
      const t = hoverTarget, tObj = hoverObj;
      hoverTarget = null; hoverObj = null;
      markDrop(null);
      drag = null;
      if (!wasActive) { draw(); return; }      // simple clic → onPick s'en charge
      // Empêcher le "click" synthétisé juste après le drag d'ouvrir une fiche
      this._t3Suppress = true;
      setTimeout(() => { this._t3Suppress = false; }, 80);
      if (!commit || !t || !tObj) {
        group.position.copy(orig);             // drag annulé → retour à l'origine
        draw();
        return;
      }
      // Placement optimiste : la bouteille reste à destination (et la cible d'un
      // swap prend l'ancienne place) en attendant le rafraîchissement des données.
      if (t.empty) {
        // Permutation bouteille ↔ emplacement vide : la bouteille va à destination
        // ET la silhouette vide prend immédiatement la place libérée — l'état
        // affiché est déjà l'état final, le refresh ne change plus rien
        const srcBase = group.userData.base;
        // ⚠ t === tObj.userData : capturer la destination AVANT de réécrire le userData
        const destRackId = t.rackId, destSlot = t.slot;
        placeExact(group, tObj.userData.base);
        const gdz = srcBase.parity === 1 ? GHOST_DZ_PUNT : GHOST_DZ_NECK;
        const ry  = srcBase.parity === 1 ? Math.PI : 0;
        tObj.position.set(srcBase.x, srcBase.shelfY + 0.012, srcBase.stag + gdz);
        tObj.rotation.y = ry;
        if (tObj.userData.ring) {
          tObj.userData.ring.position.set(srcBase.x, srcBase.shelfY + 0.013, srcBase.stag + gdz);
          tObj.userData.ring.rotation.y = ry;
        }
        // La silhouette représente désormais le slot source (cible valide avant refresh)
        Object.assign(tObj.userData, { slot: src.slot, rackId: src.rackId, base: srcBase });
        draw();
        this._hass.callService(DOMAIN, "move_slot", {
          wine_id: src.wineId, slot_idx: this._realSlotIdx(src.wineId, src.slotIdx), rack_id: destRackId, slot: destSlot,
        }).then(() => this._refreshAfterWrite())
          .catch((err) => {
            this._showToast("error", `Erreur : ${err.message || JSON.stringify(err)}`);
            this._fetchData();
          });
      } else {
        const tgtGroup = tObj.parent;
        const srcBase = group.userData.base;
        placeExact(group, tgtGroup.userData.base);
        placeExact(tgtGroup, srcBase);
        draw();
        this._swapViaTemp(
          { wineId: src.wineId, slotIdx: src.slotIdx, rackId: src.rackId, slot: src.slot },
          { wineId: t.wineId,   slotIdx: t.slotIdx,   rackId: t.rackId,   slot: t.slot }
        );
      }
    };
    const onUp     = () => endDrag(true);
    const onCancel = () => endDrag(false);

    renderer.domElement.addEventListener("pointerdown", onDown);
    renderer.domElement.addEventListener("pointermove", onMove);
    renderer.domElement.addEventListener("pointerup", onUp);
    renderer.domElement.addEventListener("pointercancel", onCancel);

    // ── Panneau d'infos 3D : survol (souris) + appui long (iPhone) ──
    // On réutilise le raycaster : la bouteille survolée → panneau positionné près du curseur.
    const wineAt = (e) => {
      const hit = pickAt(e, pickables);
      const u = hit?.object?.userData;
      if (!u || u.empty || !u.wineId) return null;
      return wines.find((w) => w.id === u.wineId) || null;
    };
    // Ancre virtuelle = position du curseur (le panneau se place juste au-dessus)
    const anchorFromEvent = (e) => ({
      getBoundingClientRect: () => ({
        left: e.clientX, right: e.clientX, width: 0,
        top: e.clientY, bottom: e.clientY, height: 0,
      }),
    });
    // Survol SOURIS uniquement : aperçu qui suit le curseur (sans gêner le drag)
    let hoverWineId = null;
    renderer.domElement.addEventListener("mousemove", (e) => {
      if (this._lastPT === "touch") return;           // le tactile passe par onPick (aperçu épinglé)
      if (drag && drag.active) { this._hideBottlePanel(); hoverWineId = null; return; }
      const wine = wineAt(e);
      if (wine) {
        if (wine.id !== hoverWineId) { hoverWineId = wine.id; this._showBottlePanel(wine, anchorFromEvent(e)); }
        else if (this._bottlePanel) {  // suit le curseur
          const r = anchorFromEvent(e).getBoundingClientRect();
          const p = this._bottlePanel;
          let left = r.left - p.offsetWidth / 2;
          let top = r.top - p.offsetHeight - 12;
          left = Math.max(8, Math.min(left, window.innerWidth - p.offsetWidth - 8));
          if (top < 8) top = r.bottom + 12;
          p.style.left = left + "px"; p.style.top = top + "px";
        }
      } else { hoverWineId = null; this._hideBottlePanel(); }
    });
    renderer.domElement.addEventListener("mouseleave", () => {
      if (this._lastPT === "touch") return;
      hoverWineId = null; this._hideBottlePanel();
    });

    // ── Redimensionnement (largeur uniquement) ──
    const ro = new ResizeObserver(() => {
      const w = stage.clientWidth || curW;
      if (Math.abs(w - curW) > 1) layout(w);
    });
    ro.observe(stage);

    // 2) Certaines WebView vident le back-buffer SANS émettre "webglcontextlost" :
    //    au changement d'orientation, on remesure et on redessine une fois la
    //    nouvelle taille stabilisée (double rAF). Couvre aussi le cas où la
    //    largeur reste identique (le ResizeObserver ne se déclencherait pas).
    const onOrient = () => requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (this._view !== "3d" || !this._three) return;
        const w = stage.clientWidth || curW;
        if (w > 0 && Math.abs(w - curW) > 1) layout(w); else draw();
      }));
    window.addEventListener("orientationchange", onOrient);

    const syncBulk = () => {
      for (const o of pickables) {
        const u = o.userData;
        if (!u || u.empty || !u.wineId || !o.parent) continue;
        const grp = o.parent;
        const want = !!(this._bulkMode && this._bulkSel?.has(this._bulkKey(u.rackId, u.slot)));
        if (want && !grp._bulkHalo) {
          grp._bulkHalo = addOutline(grp, false);
        } else if (!want && grp._bulkHalo) {
          grp.remove(grp._bulkHalo);
          grp._bulkHalo = null;
        }
      }
      draw();
    };

    this._three = { shelfAnim, renderer, scene, cam, ro, canvas3d, onCtxLost, onCtxRestored, onOrient, onPick, onDown, onMove, onUp, onCancel, syncBulk,
      // Hors scène au démontage : à libérer explicitement
      trash: () => [...outlineTrash, metalEnv, caveEnv, ...Object.values(mats), ...Object.values(capMats),
        ...Object.values(fadedMats), ...Object.values(wineInMats)] };
    shelfAnim?.resume();
    if (this._bulkMode && this._bulkSel?.size) syncBulk();

    if (glCtx.isContextLost?.()) {
      fallbackTo2D("Contexte WebGL perdu au rendu 3D — passage en vue 2D.");
      return;
    }
  }

  _bind3DOverlays(stage, data, wines) {
    stage.querySelectorAll("[data-edit-rack]").forEach((btn) =>
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const rack = data.cellar.racks.find((f) => f.id === btn.dataset.editRack);
        this._openModal("rack", { rack });
      })
    );
    stage.querySelectorAll("[data-move-rack]").forEach((btn) =>
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const rack = data.cellar.racks.find((f) => f.id === btn.dataset.moveRack);
        if (data.cellar.racks.length < 2) {
          this._showToast("warning", "Créez un second casier pour pouvoir déplacer le contenu.");
          return;
        }
        this._openModal("moverack", { rack });
      })
    );
    stage.querySelectorAll("[data-del-rack]").forEach((btn) =>
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const fid   = btn.dataset.delRack;
        const rack = data.cellar.racks.find((f) => f.id === fid);
        const cnt   = wines.reduce((s, w) => s + (w.slots?.filter(sl => sl.rack_id === fid).length || 0), 0);
        const msg   = cnt > 0
          ? `Supprimer "${rack?.name}" et ses ${cnt} bouteille(s) ?`
          : `Supprimer le casier "${rack?.name}" ?`;
        if (await this._confirm(msg)) await this._callService("remove_rack", { rack_id: fid });
      })
    );
  }

  // ── Listeners carte ────────────────────────────────────────────────────────────

  _bindCardListeners(data, wines) {
    const s = this.shadowRoot;

    // Mémorise le type de pointeur (souris vs tactile) pour adapter le comportement
    // des bouteilles : tactile = aperçu épinglé, souris = survol + clic direct.
    // Attaché UNE seule fois (le shadowRoot survit aux re-renders, sinon accumulation).
    if (!this._ptTracked) {
      this._ptTracked = true;
      s.addEventListener("pointerdown", (e) => { this._lastPT = e.pointerType || "mouse"; }, true);
    }

    if (this._view === "map") this._bindMapListeners(s);

    this._bindBulkBar();

    s.getElementById("sel-cellar")?.addEventListener("change", (e) => this._switchCellar(e.target.value));

    // En-tête v8.0.0 : un seul écouteur pour les cases, les boutons et les deux menus,
    // posé une fois pour toutes (le shadowRoot survit aux rendus)
    if (!this._hdrBound) {
      this._hdrBound = true;
      s.addEventListener("click", (e) => {
        const path = e.composedPath();
        const find = (attr) => path.find((el) => el.dataset && attr in el.dataset && el.closest?.(".header"));
        const opener = find("menu")?.dataset.menu;
        s.querySelectorAll(".add-menu").forEach((m) => { m.hidden = m.dataset.menuOf !== opener || !m.hidden; });
        const act = find("act")?.dataset.act;
        if (act) this._headerAct(act);
      });
    }

    s.querySelectorAll(".dot").forEach((dot) => {
      const wineId = dot.dataset.wineId;
      const wine = wineId ? wines.find(w => w.id === wineId) : null;
      const slot   = parseInt(dot.dataset.slot);
      const rackId = dot.dataset.rackId;

      dot.addEventListener("click", () => {
        // Un glisser tactile vient de se terminer → on neutralise le click induit
        if (this._suppressClick) { this._suppressClick = false; return; }
        if (this._bulkMode) {
          if (!wine) return;
          this._toggleBulkItem(wine.id, rackId, slot, dot);
          return;
        }
        // Case vide → formulaire d'ajout (souris comme tactile)
        if (!wine) { this._openModal("bottle", { slot: { rack_id: rackId, slot } }); return; }
        if (this._lastPT === "touch") {
          // Tactile : 1er tap → aperçu épinglé (la fiche s'ouvre en touchant l'aperçu)
          this._showBottlePanel(wine, dot, true);
        } else {
          // Souris : ouvre la fiche directement
          this._openModal("detail", { wine });
        }
      });

      // Survol souris (desktop uniquement) → aperçu non épinglé
      if (wine) {
        dot.removeAttribute("title");   // évite le doublon avec le panneau
        dot.addEventListener("mouseenter", () => { if (this._lastPT !== "touch") this._showBottlePanel(wine, dot); });
        dot.addEventListener("mouseleave", () => { if (this._lastPT !== "touch") this._hideBottlePanel(); });
      }
    });

    s.querySelectorAll("[data-edit-rack]").forEach((btn) =>
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const rack = data.cellar.racks.find((f) => f.id === btn.dataset.editRack);
        this._openModal("rack", { rack });
      })
    );

    s.querySelectorAll("[data-move-rack]").forEach((btn) =>
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const rack = data.cellar.racks.find((f) => f.id === btn.dataset.moveRack);
        if (data.cellar.racks.length < 2) {
          this._showToast("warning", "Créez un second casier pour pouvoir déplacer le contenu.");
          return;
        }
        this._openModal("moverack", { rack });
      })
    );

    s.querySelectorAll("[data-del-rack]").forEach((btn) =>
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const fid   = btn.dataset.delRack;
        const rack = data.cellar.racks.find((f) => f.id === fid);
        const cnt   = wines.reduce((s, w) => s + (w.slots?.filter(sl => sl.rack_id === fid).length || 0), 0);
        const msg   = cnt > 0
          ? `Supprimer "${rack?.name}" et ses ${cnt} bouteille(s) ?`
          : `Supprimer le casier "${rack?.name}" ?`;
        if (await this._confirm(msg)) await this._callService("remove_rack", { rack_id: fid });
      })
    );

    // ── Glisser-déposer ────────────────────────────────────────────────────────
    s.querySelectorAll(".dot--filled").forEach((dot) => {
      dot.setAttribute("draggable", "true");
      dot.addEventListener("dragstart", (e) => {
        if (this._bulkMode) { e.preventDefault(); return; }
        const wineId  = dot.dataset.wineId;
        const slotIdx = dot.dataset.slotIdx;
        if (!wineId) return;
        this._draggingWineId = wineId;
        e.dataTransfer.setData("text/plain", `${wineId}:${slotIdx}:${dot.dataset.rackId}:${dot.dataset.slot}`);
        e.dataTransfer.effectAllowed = "move";
        setTimeout(() => dot.classList.add("dot--dragging"), 0);
      });
      dot.addEventListener("dragend", () => {
        this._draggingWineId = null;
        dot.classList.remove("dot--dragging");
        s.querySelectorAll(".dot--drag-over").forEach(d => d.classList.remove("dot--drag-over"));
      });
      // Swap : dépôt sur un slot occupé
      dot.addEventListener("dragover", (e) => {
        if (dot.dataset.wineId === this._draggingWineId) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        dot.classList.add("dot--drag-over");
      });
      dot.addEventListener("dragleave", () => dot.classList.remove("dot--drag-over"));
      dot.addEventListener("drop", async (e) => {
        e.preventDefault();
        dot.classList.remove("dot--drag-over");
        const parts = (e.dataTransfer.getData("text/plain") || "").split(":");
        const srcWineId  = parts[0];
        const srcSlotIdx = parseInt(parts[1]);
        const srcRackId = parts[2];
        const srcSlot    = parseInt(parts[3]);
        const tgtWineId  = dot.dataset.wineId;
        const tgtSlotIdx = parseInt(dot.dataset.slotIdx);
        const tgtRackId = dot.dataset.rackId;
        const tgtSlot    = parseInt(dot.dataset.slot);
        if (!srcWineId || !tgtWineId || srcWineId === tgtWineId) return;
        if (isNaN(srcSlotIdx) || isNaN(srcSlot) || isNaN(tgtSlotIdx) || isNaN(tgtSlot)) return;

        await this._swapViaTemp(
          { wineId: srcWineId, slotIdx: srcSlotIdx, rackId: srcRackId, slot: srcSlot },
          { wineId: tgtWineId, slotIdx: tgtSlotIdx, rackId: tgtRackId, slot: tgtSlot }
        );
      });
    });

    s.querySelectorAll(".dot--empty").forEach((dot) => {
      dot.addEventListener("dragover", (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        dot.classList.add("dot--drag-over");
      });
      dot.addEventListener("dragleave", () => dot.classList.remove("dot--drag-over"));
      dot.addEventListener("drop", async (e) => {
        e.preventDefault();
        dot.classList.remove("dot--drag-over");
        const [wineId, slotIdxStr] = (e.dataTransfer.getData("text/plain") || "").split(":");
        const slotIdx    = parseInt(slotIdxStr);
        const targetSlot = parseInt(dot.dataset.slot);
        const targetRack = dot.dataset.rackId;
        if (!wineId || isNaN(slotIdx) || isNaN(targetSlot)) return;
        await this._callService("move_slot", { wine_id: wineId, slot_idx: this._realSlotIdx(wineId, slotIdx), rack_id: targetRack, slot: targetSlot });
      });
    });

    // ── Glisser-déposer TACTILE (mobile) ───────────────────────────────────────
    // Le DnD HTML5 natif (souris, ci-dessus) ne s'arme pas au toucher : on l'assure
    // en touch events. Appui maintenu (~260 ms) pour « saisir » (distingue du tap
    // d'aperçu et du défilement), puis on suit le doigt jusqu'au dépôt.
    const allDots   = Array.from(s.querySelectorAll(".dot"));
    const dotAtPoint = (x, y) => allDots.find((d) => {
      const r = d.getBoundingClientRect();
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    });
    const clearOver = () => s.querySelectorAll(".dot--drag-over").forEach((d) => d.classList.remove("dot--drag-over"));

    s.querySelectorAll(".dot--filled").forEach((dot) => {
      let td = null;   // état du geste : {x0, y0, timer, active}
      const stop = () => {
        if (td?.timer) clearTimeout(td.timer);
        td = null;
        dot.classList.remove("dot--grab");
        clearOver();
      };
      dot.addEventListener("touchstart", (e) => {
        if (this._bulkMode || !dot.dataset.wineId || e.touches.length !== 1) return;
        const t = e.touches[0];
        td = { x0: t.clientX, y0: t.clientY, timer: null, active: false };
        td.timer = setTimeout(() => {
          if (!td) return;
          td.active = true;
          dot.classList.add("dot--grab");
          try { navigator.vibrate?.(15); } catch (_) { /* noop */ }
        }, 260);
      }, { passive: true });
      dot.addEventListener("touchmove", (e) => {
        if (!td) return;
        const t = e.touches[0];
        if (!td.active) {
          // Bougé avant l'appui long = défilement : on abandonne (laisse scroller)
          if (Math.hypot(t.clientX - td.x0, t.clientY - td.y0) > 10) stop();
          return;
        }
        e.preventDefault();                 // drag armé → on bloque le défilement
        clearOver();
        const over = dotAtPoint(t.clientX, t.clientY);
        if (over && over !== dot) over.classList.add("dot--drag-over");
      }, { passive: false });
      dot.addEventListener("touchend", async (e) => {
        if (!td) return;
        const active = td.active;
        const t = e.changedTouches[0];
        stop();
        if (!active) return;                // simple appui → on laisse le click agir
        // Neutralise le click synthétique qui suit (sécurité : auto-reset)
        this._suppressClick = true;
        setTimeout(() => { this._suppressClick = false; }, 500);
        const tgt = dotAtPoint(t.clientX, t.clientY);
        if (!tgt || tgt === dot) return;
        const src = {
          wineId: dot.dataset.wineId, slotIdx: parseInt(dot.dataset.slotIdx),
          rackId: dot.dataset.rackId,  slot: parseInt(dot.dataset.slot),
        };
        if (tgt.classList.contains("dot--filled") && tgt.dataset.wineId && tgt.dataset.wineId !== src.wineId) {
          await this._swapViaTemp(src, {
            wineId: tgt.dataset.wineId, slotIdx: parseInt(tgt.dataset.slotIdx),
            rackId: tgt.dataset.rackId,  slot: parseInt(tgt.dataset.slot),
          });
        } else if (tgt.classList.contains("dot--empty")) {
          await this._callService("move_slot", {
            wine_id: src.wineId, slot_idx: this._realSlotIdx(src.wineId, src.slotIdx),
            rack_id: tgt.dataset.rackId, slot: parseInt(tgt.dataset.slot),
          });
        }
      }, { passive: false });
      dot.addEventListener("touchcancel", stop, { passive: true });
    });
  }

  connectedCallback() {
    // Lovelace détache la carte lors d'un changement de vue (subview) puis la
    // ré-attache au retour : disconnectedCallback a démonté la 3D et coupé les
    // abonnements. On remonte tout ici. Le tout premier attachement, lui, reste
    // géré par `set hass` (sinon on créerait des abonnements en double).
    if (!this._hass || !this._wasDisconnected) return;
    this._wasDisconnected = false;
    this._subscribeUpdates();
    this._fetchData();   // recharge les données puis re-render → remonte la vue 3D
  }

  disconnectedCallback() {
    this._unsubs.forEach((f) => { try { f(); } catch (e) { /* déjà fermé */ } });
    this._unsubs = [];
    this._wasDisconnected = true;
    this._closeModal();
    this._unmount3D();
    this._hideBottlePanel();
    document.querySelector("#mm-toast-css")?.remove();
    document.querySelector("#mm-bpanel-css")?.remove();
    this._aiProgressClose();                          // fenêtre de progression IA
    document.querySelector("#mm-aiprog-css")?.remove();
  }
}

// ── Utilitaires ────────────────────────────────────────────────────────────────

const DEFAULT_DATA = () => ({ cellar: { id: "main", name: "Millésime", racks: [] }, cellars: [{ id: "main", name: "Millésime", racks: [] }], wines: [], tasting_log: [], exit_log: [] });

function _drow(label, value) {
  if (!value) return "";
  return `<div class="mm-drow">
    <span class="mm-drow-label">${label}</span>
    <span class="mm-drow-value">${esc(String(value))}</span>
  </div>`;
}

// ── CSS de la carte ────────────────────────────────────────────────────────────

const CARD_CSS = `<style>
/* v7.6.2 — bandeau « mise à jour à terminer » */
.mm-ver-banner {
  display:flex; align-items:center; gap:8px; margin:0 0 8px; padding:8px 10px;
  border-radius:10px; font-size:0.82em; line-height:1.4;
  background:rgba(214,150,40,0.12); border:1px solid rgba(214,150,40,0.55); color:var(--cream, #EDE0CC);
}
.mm-ver-banner span { flex:1; min-width:0; }
.mm-ver-btn {
  flex:none; padding:6px 10px; border-radius:8px; cursor:pointer; font:inherit; font-weight:600;
  background:rgba(214,150,40,0.25); border:1px solid rgba(214,150,40,0.7); color:inherit;
}
.mm-ver-x { flex:none; background:none; border:none; color:inherit; opacity:0.6; cursor:pointer; font-size:1em; padding:4px; }
:host {
  display: block; position: relative; font-size: var(--fs-base, 13px);
  /* Défaut FLUIDE de la base typographique posé ici (feuille de style) et non plus
     en inline → un override card-mod « :host { --fs-base: … } » peut le surcharger.
     Seule la config YAML font_size: repasse en inline (choix explicite, prioritaire). */
  --fs-base: clamp(13px, 3.1cqi, 18px);
  /* Le responsive est piloté par la largeur de la CARTE (container query), pas du
     viewport : une carte dans une colonne étroite se compacte même sur grand écran. */
  container-type: inline-size; container-name: mm;
  /* v8.0.1 — accents pris sur la cave : bordeaux des capsules, chêne des clayettes,
     laiton des numéros. Ils ne suivent plus --primary-color, dont le bleu jurait avec
     le rendu 3D ; fonds et textes restent ceux du thème. Pour retrouver la couleur du
     thème : accent_color: var(--primary-color) dans la configuration de la carte. */
  --red:#7B1D2E; --red-h:#9A2A3E; --gold:#C9A84C;
  --accent:#7B1D2E;
  --accent-h:#9A2A3E;
  --brass-ink: color-mix(in srgb, #B8923A 72%, var(--primary-text-color, #EDE0CC));
  --bg-0: var(--primary-background-color, #080808);
  --bg-1: var(--card-background-color, #111);
  --bg-2: var(--secondary-background-color, #181818);
  --bg-3: color-mix(in srgb, var(--card-background-color, #222) 70%, var(--primary-text-color, white) 30%);
  --bg-4: color-mix(in srgb, var(--card-background-color, #2A2A2A) 55%, var(--primary-text-color, white) 45%);
  --cream: var(--primary-text-color, #EDE0CC);
  /* v7.2.0 — Texte posé sur les pastilles de verre SOMBRE de la vue 3D
     (.t3-badge, .t3-rail). Ces pastilles sont volontairement sombres quel que
     soit le thème, car elles flottent au-dessus du canvas 3D dont le fond est
     fixe. Leur texte ne doit donc PAS suivre --primary-text-color : en thème
     clair celui-ci vaut un quasi-noir, et les boutons Modifier/Déplacer/
     Supprimer devenaient invisibles sur fond noir (signalé par gerardsamara,
     confirmé par mrgrlscz). Couleur fixe, claire, indépendante du thème. */
  --on-glass: #EDE0CC;
  --on-glass-dim: #C08A50;
  --muted: var(--secondary-text-color, #5A5A5A);
  --border: var(--divider-color, #222);
  --wood-dk: color-mix(in srgb, #1C1208 65%, var(--card-background-color, #000) 35%);
  --wood-md: color-mix(in srgb, #3D2510 65%, var(--card-background-color, #000) 35%);
  --wood-lt: color-mix(in srgb, #6B3A15 65%, var(--card-background-color, #000) 35%);
  /* ── Surcharges configurables via YAML ── */
  --header-accent:#C08A50;
}
* { box-sizing:border-box; margin:0; padding:0; }

/* Base de police appliquée ici (descendant du conteneur :host) pour que le clamp
   en cqi de --fs-base se mesure sur la largeur de la CARTE, pas du viewport. */
.card { background:var(--bg-0); border-radius:18px; overflow:hidden; border:1px solid var(--border); font-size:var(--fs-base, 13px); }
/* Grand écran : les contrôles (button/select/input) n'héritent pas de la police par
   défaut (UA ~13px système) → uniformise sur la base fluide. :where = spécificité
   nulle, toute taille explicite d'une classe garde la priorité. Mobile inchangé. */
@media (min-width: 800px) {
  :where(.card) :where(button, input, select, textarea) { font-family:inherit; font-size:inherit; }
}

.loading-state { display:flex; align-items:center; justify-content:center; height:180px; }
.loading-glass { width:36px; opacity:0.5; animation:pulse-anim 1.4s ease-in-out infinite; }
@keyframes pulse-anim { 0%,100%{opacity:0.3} 50%{opacity:0.8} }

.header {
  background:linear-gradient(160deg,color-mix(in srgb,var(--card-background-color,#111) 75%,var(--header-accent,#C08A50) 25%) 0%,var(--card-background-color,#111) 100%);
  border-bottom:1px solid var(--border); position:relative;
}
.header::after {
  content:''; position:absolute; bottom:0; left:14px; right:14px; height:1px;
  background:linear-gradient(90deg,transparent,var(--header-accent,var(--red))44,transparent);
}
.header-glass {
  width:clamp(28px,3.7cqi,34px);
  animation:float-anim 3s ease-in-out infinite;
}
@keyframes float-anim { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-3px)} }
.header-name { font-family:var(--font-serif); font-size:clamp(0.85em,2.4cqi,1.25em); color:var(--cream); line-height:1.2; }
.cellar-select {
  font-family:var(--font-serif); font-size:clamp(0.85em,2.4cqi,1.25em); color:var(--cream); line-height:1.2;
  background:transparent; border:none; border-bottom:1px dashed rgba(255,255,255,0.25);
  padding:0 2px 1px 0; cursor:pointer; max-width:180px;
}
.cellar-select:focus { outline:none; border-bottom-color:var(--accent); }
.cellar-select option { background:#241a1a; color:#f0e6d2; }
.hdr-ico { flex:0 0 auto; width:clamp(14px,2.6cqi,17px); height:auto; }
.add-wrap { position:relative; min-width:0; }
.add-menu {
  position:absolute; top:calc(var(--hdrh) + 5px); right:0; z-index:30; min-width:150px;
  background:var(--bg-2); border:1px solid var(--border); border-radius:11px; padding:5px;
  box-shadow:0 10px 26px rgba(0,0,0,0.45);
}

/* ── Ligne d'options repliable (sous le verre du logo) ── */
/* Zone de progression « Compléter les fiches » (sous l'en-tête) */
/* ── En-tête v8.0.0 : la cave et ses capteurs, puis cases et boutons sur la même grille ── */
.header { display:block; padding:4px 14px 12px; }
.h2-top { display:flex; align-items:center; gap:10px; height:44px; }
.h2-name { flex:0 1 auto; display:flex; align-items:center; gap:7px; min-width:0; }
.h2-name .header-glass { flex:0 0 auto; width:16px; line-height:0; animation:none; display:block; }
.h2-name .header-name { font-size:1.12em; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.h2-name .cellar-select { flex:0 1 auto; min-width:0; text-overflow:ellipsis; }
.h2-envs { flex:0 0 auto; display:flex; gap:2px; margin-left:auto; }
.h2-env { min-height:44px; padding:0 5px; border:0; background:none; font:inherit; cursor:pointer; }
.h2-env .env-value { font-family:inherit; font-size:0.86em; font-weight:500; color:var(--cream); opacity:0.82; }
.h2-more { flex:0 0 auto; margin:0 -11px 0 -8px; }
.h2-name + .h2-more { margin-left:auto; }
.h2-dots { position:relative; width:44px; height:44px; display:flex; align-items:center; justify-content:center; border:0; border-radius:10px; background:none; color:var(--cream); cursor:pointer; }
.h2-row { display:grid; grid-template-columns:repeat(3, minmax(0, 1fr)); gap:8px; }
.h2-row + .h2-row { margin-top:8px; }
.h2-stat, .h2-act { width:100%; min-width:0; box-sizing:border-box; border-radius:10px; color:var(--cream); font:inherit; cursor:pointer; }
.h2-stat { position:relative; height:52px; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:5px; padding:0 4px; border:0; background:color-mix(in srgb, var(--cream) 7%, transparent); }
.h2-stat b { height:1.2em; font-family:var(--font-serif); font-size:1.2em; line-height:1.2em; white-space:nowrap; }
.h2-stat--ico b { font-family:inherit; }
.h2-stat span { font-size:0.76em; line-height:1; opacity:0.76; }
.h2-stat.on { color:var(--brass-ink); box-shadow:inset 0 0 0 1px #C9A84C; }
.h2-dot { position:absolute; top:3px; right:3px; min-width:17px; height:17px; padding:0 4px; box-sizing:border-box; border-radius:9px; background:#C9A84C; color:#1a1008; font-style:normal; font-size:0.72em; font-weight:700; line-height:17px; text-align:center; }
.h2-act { height:44px; display:flex; align-items:center; justify-content:center; gap:7px; padding:0 6px; border:1px solid var(--border); background:var(--bg-2); font-size:0.96em; font-weight:600; white-space:nowrap; transition:background 0.15s; }
.h2-act svg { flex:0 0 auto; }
.h2-act--wine { background:#7B1D2E; border-color:#7B1D2E; color:#fff; }
.h2-act--lit { background:rgba(201,168,76,0.22); border-color:#C9A84C; color:var(--brass-ink); }
.h2-menu { top:46px; right:4px; min-width:218px; }
.h2-mi { display:flex; align-items:center; gap:11px; width:100%; min-height:44px; padding:0 12px; border:0; border-radius:8px; background:none; color:var(--cream); font:inherit; font-size:0.98em; text-align:left; cursor:pointer; }
.h2-mi b { margin-left:auto; font-size:0.8em; font-weight:600; color:var(--brass-ink); }
.h2-act:hover, .h2-stat:hover { filter:brightness(1.15); }
.h2-dots:hover, .h2-mi:hover { background:var(--bg-3); }
.header button:focus-visible { outline:2px solid #C9A84C; outline-offset:1px; }
.h2-acts .add-menu { top:49px; }
.h2-menu, .h2-acts .add-menu { z-index:40; }
@container mm (max-width: 340px) { .h2-row { gap:6px; } .h2-act { gap:5px; font-size:0.88em; padding:0 3px; } .h2-top { gap:4px; } .h2-env { padding:0 3px; } .h2-more { margin-left:-3px; } }
@container mm (min-width: 640px) { .header { padding:6px 20px 14px; } .h2-stat { height:60px; } }
#refresh-progress-zone { padding:0 14px; }
#refresh-progress-zone .refresh-progress { margin:8px 0; }
.seg3 { display:flex; flex:1; min-width:0; border:1px solid var(--border); border-radius:8px; overflow:hidden; background:var(--bg-2); }
.seg3-btn {
  flex:1; min-width:0; display:flex; align-items:center; justify-content:center; gap:4px;
  padding:7px 4px; border:none; background:transparent; color:var(--muted);
  font-size:clamp(0.76em,1.4cqi,0.95em); cursor:pointer; transition:all 0.13s; border-right:1px solid var(--border);
}
.seg3-btn:last-child { border-right:none; }
.seg3-btn:hover { background:var(--bg-3); color:var(--cream); }
.seg3-btn.active { background:var(--accent); color:#fff; font-weight:600; }
.seg3-lbl { font-size:clamp(0.82em,1.5cqi,1.0em); }

.mm-empty-hint { text-align:center; color:var(--muted); padding:24px 0; font-size:0.85em; }
.mm-hint { font-size:0.66em; font-style:italic; color:color-mix(in srgb, var(--primary-text-color, #EDE0CC) 78%, var(--card-background-color, #111)); margin-top:9px; line-height:1.4; }
.env-value { font-size:clamp(0.92em,1.7cqi,1.1em); font-weight:700; color:var(--cream); font-family:var(--font-serif); line-height:1; white-space:nowrap; }

.cellar { padding:12px 14px; display:flex; flex-direction:column; gap:2px; }
.empty-state { text-align:center; padding:44px 20px; }
.empty-glass { width:36px; margin:0 auto 12px; opacity:0.4; }
.empty-title { font-family:var(--font-serif); color:var(--cream); font-size:clamp(1.15em,2.5cqi,1.6em); margin-bottom:5px; }
.empty-sub { font-size:clamp(0.92em,1.6cqi,1.1em); color:var(--muted); }

.rack { margin-bottom:10px; animation:slide-in 0.3s ease-out both; }
@keyframes slide-in { from{opacity:0;transform:translateY(8px)} to{opacity:1;transform:translateY(0)} }

.rack-frame {
  display:flex; align-items:center; gap:6px;
  background:var(--bg-1); border:1px solid var(--border); border-bottom:none;
  border-radius:10px 10px 0 0; padding:8px 9px; min-height:0;
}
.rack-counters { display:flex; flex-direction:column; align-items:flex-end; gap:1px; min-width:24px; }
.type-count { font-size:clamp(0.69em,1.1cqi,0.85em); font-weight:700; display:block; }
.rack-actions { display:flex; flex-direction:column; gap:3px; margin-left:2px; }
.icon-btn { background:none; border:none; cursor:pointer; font-size:clamp(0.85em,1.5cqi,1.05em); padding:2px; opacity:0.3; color:var(--cream); transition:opacity 0.15s; line-height:1; }
.icon-btn:hover { opacity:1; }

.rack-dots { display:grid; flex:1; gap:4px 3px; align-items:stretch; overflow:visible; }
/* Rangée du fond : légèrement reculée et plus discrète. Elle reste parfaitement
   cliquable — c'est une bouteille comme une autre, simplement moins accessible
   dans la vraie cave. */
.dot-cell--back { opacity:0.78; transform:scale(0.9); transform-origin:center bottom; }
/* Casier en X : le cube et sa croix, les bouteilles vues par le bout. */
.xr-svg { display:block; width:100%; height:auto; max-height:70vh; }
.xr-box { fill:rgba(255,255,255,0.025); stroke:var(--wood-top,#8A6A42); stroke-width:1.4; }
.xr-cross { stroke:var(--wood-top,#8A6A42); stroke-width:1.4; fill:none; stroke-linecap:round; }
.xr-slot { cursor:pointer; }
.xr-slot--filled:hover circle:first-child { stroke:#F4E6D6; stroke-width:1; }
.xr-slot--sel circle:first-child { stroke:#FFB419; stroke-width:1.4; filter:drop-shadow(0 0 1.5px #FFB419); }
.xr-slot--bulk circle:first-child { stroke:#FFB419; stroke-width:1.4; }
.dot-cell--back:hover { opacity:1; }
/* Le .dot occupe toute la cellule (cible tactile pleine largeur) ; le SVG à
   l'intérieur est plafonné et centré. Plus de hauteur fixe : elle suit la
   bouteille (fluide). */
.dot { width:100%; cursor:pointer; transition:transform 0.12s, filter 0.12s; display:flex; align-items:flex-end; justify-content:center; }
/* Taille FLUIDE et progressive : le plafond grandit/diminue avec la largeur de la
   CARTE (cqi) ; sous ce plafond, la largeur suit la colonne (1fr) → jamais de
   débordement, quel que soit le nombre de colonnes ou la largeur d'écran. */
.dot-svg-b { width:100%; max-width:clamp(17px, 5.6cqi, 34px); height:auto; }
/* v7.2.0 — Taille de la pastille = ce que l'on voit RÉELLEMENT de la bouteille
   (signalé par Usernet). Jusqu'ici la correspondance était inversée : le goulot
   donnait le gros cercle et la piqûre le petit, l'exact contraire de la vue 3D
   et de la réalité (corps ~7,5 cm de diamètre, goulot ~2,8 cm).
   La variable alt vaut vrai quand la PIQÛRE est tournée vers l'avant → gros
   cercle ; faux quand c'est le GOULOT → petit cercle.
   La cible tactile reste la cellule entière (.dot garde width 100%), la
   réduction du cercle ne gêne donc pas l'appui sur mobile. */
.dot-svg-c { width:100%; max-width:clamp(13px, 4.2cqi, 27px); height:auto; }   /* goulot devant */
.dot--c-alt .dot-svg-c { max-width:clamp(20px, 6.4cqi, 42px); }                /* piqûre devant */
.dot--empty { opacity:0.3; }
.dot--empty:hover { opacity:0.55; transform:scale(1.08); }
.dot--filled { filter:drop-shadow(0 2px 3px rgba(0,0,0,0.45)); }
.dot--filled:hover { transform:scale(1.12) translateY(-2px); filter:drop-shadow(0 4px 7px rgba(0,0,0,0.55)); }
/* v8.0.1 : la bouteille (ou la pastille) sélectionnée est entourée d'un trait doré ;
   avec un halo quand elle est localisée */
.dot--selected, .dot--bulk, .dot--filled.dot--selected:hover, .dot--filled.dot--bulk:hover { filter:none; }
.dot--selected, .dot--bulk { position:relative; z-index:4; }
.dot-cell:has(.dot--selected), .dot-cell:has(.dot--bulk), .dot-cell:has(.dot--drag-over) { overflow:visible; }   /* le trait dépasse un peu de la cellule */
.dot--selected svg, .dot--bulk svg, .dot--drag-over svg {
  --o:#FFB419; overflow:visible;
  filter:drop-shadow(1px 0 0 var(--o)) drop-shadow(-1px 0 0 var(--o)) drop-shadow(0 1px 0 var(--o)) drop-shadow(0 -1px 0 var(--o));
}
.dot--selected svg, .dot--drag-over svg {
  filter:drop-shadow(1px 0 0 var(--o)) drop-shadow(-1px 0 0 var(--o)) drop-shadow(0 1px 0 var(--o)) drop-shadow(0 -1px 0 var(--o)) drop-shadow(0 0 5px var(--o));
}
.dot--selected .bm-ground, .dot--bulk .bm-ground, .dot--drag-over .bm-ground { display:none; }   /* l'ombre au sol ne fait pas partie du contour */
.card--bulk .dot--empty { pointer-events:none; opacity:0.16; }
.card--bulk .dot--filled { cursor:pointer; }
.card--bulk .view3d-stage canvas { cursor:pointer; }
@keyframes bottle-flash {
  0%, 100% { filter:drop-shadow(0 0 4px var(--gold)); }
  50% { filter:drop-shadow(0 0 14px var(--gold)) drop-shadow(0 0 22px var(--gold)); }
}
.bottle-flash { animation:bottle-flash 0.5s ease-in-out 4; z-index:5; }
/* Barre de progression « Compléter les fiches » (dans le menu options) */
.refresh-progress {
  margin-top:10px;
  background:var(--bg-2); border:1px solid var(--border); border-radius:10px;
  padding:9px 11px;
}
.rp-label { font-size:clamp(0.78em,1.4cqi,0.92em); color:var(--cream); margin-bottom:6px; font-weight:600; }
.rp-track { height:7px; background:var(--bg-1); border-radius:4px; overflow:hidden; }
.rp-fill { height:100%; width:0; background:linear-gradient(90deg,#2BA5C7,#1E88C7); border-radius:4px; transition:width 0.3s ease; }
.dot--alt { transform:rotate(180deg); }
.dot--alt:hover { transform:rotate(180deg) scale(1.12) translateY(2px); }
/* Bandeau flottant sélection multiple */
.bulk-bar {
  position:sticky; bottom:8px; z-index:25; margin:8px 12px 10px;
  padding:9px 12px; border-radius:12px;
  background:rgba(20,16,14,0.94); border:1px solid #C9A84C;
  box-shadow:0 8px 24px rgba(0,0,0,0.55); backdrop-filter:blur(6px);
  display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px;
}
.bulk-info { font-size:0.88em; color:var(--on-glass); }
.bulk-info b { color:#F0C850; font-family:var(--font-serif); font-size:1.12em; }
.bulk-actions { display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin-left:auto; }
.bulk-btn {
  border:1px solid var(--border); border-radius:8px; padding:7px 11px;
  font-size:0.84em; font-weight:600; cursor:pointer; font-family:var(--font-sans); transition:all 0.13s;
}
.bulk-btn:disabled { opacity:0.4; cursor:not-allowed; }
.bulk-btn--release { background:linear-gradient(135deg,#8F6B20,#C9982B); border-color:#D8B25C; color:#181209; }
.bulk-btn--release:hover:not(:disabled) { filter:brightness(1.08); }
.bulk-btn--move { background:rgba(60,110,160,0.22); border-color:#3d6b96; color:#9ec8f0; }
.bulk-btn--move:hover:not(:disabled) { background:rgba(60,110,160,0.36); }
.bulk-btn--remove { background:rgba(160,30,30,0.22); border-color:#8c2a2a; color:#ff8e8e; }
.bulk-btn--remove:hover:not(:disabled) { background:rgba(160,30,30,0.36); }
.bulk-btn--cancel { background:var(--bg-2); color:var(--muted); padding:7px 10px; }
.bulk-btn--cancel:hover { color:var(--cream); }
.dot--dragging { opacity:0.25 !important; cursor:grabbing !important; }
.dot--grab { transform:scale(1.3) translateY(-3px) !important; filter:drop-shadow(0 0 9px var(--gold)) !important; opacity:1 !important; position:relative; z-index:6; cursor:grabbing; }
.dot--filled[draggable="true"] { cursor:grab; }
/* v8.0.3 : l'emplacement visé porte le même trait doré qu'une bouteille localisée */
.dot--drag-over { filter:none !important; opacity:1 !important; position:relative; z-index:4; }
.dot--empty.dot--drag-over svg { filter:drop-shadow(0 0 1.5px #FFB419) drop-shadow(0 0 4px #FFB419); }
.dot--empty.dot--drag-over svg * { fill:none; stroke:#FFB419; stroke-width:0.5; stroke-dasharray:none; }

/* ─── Scène 3D (Three.js) ─── */
.view3d-stage {
  position:relative; background:linear-gradient(180deg,#15100C 0%,#0C0A08 100%);
  border:1px solid var(--border); border-radius:12px; overflow:hidden;
}
.three-loading {
  display:flex; align-items:center; justify-content:center; gap:8px;
  height:170px; color:var(--muted); font-size:clamp(0.92em,1.6cqi,1.1em);
}
.view3d-stage .mm-spinner {
  display:inline-block; width:12px; height:12px;
  border:2px solid var(--border); border-top-color:var(--accent);
  border-radius:50%; animation:t3-spin 0.7s linear infinite;
}
@keyframes t3-spin { to{transform:rotate(360deg)} }
.t3-badge {
  position:absolute; transform:translateX(-50%); display:flex; align-items:center; gap:6px;
  background:rgba(14,12,10,0.82); border:1px solid #2E2620;
  border-radius:8px; padding:3px 10px; font-size:clamp(0.77em,1.4cqi,0.98em); color:var(--on-glass);
  letter-spacing:0.5px; pointer-events:none; backdrop-filter:blur(3px);
  white-space:nowrap;
}
.t3-badge--tap { pointer-events:auto; cursor:pointer; }
.t3-badge, .t3-rail { transition:opacity 0.2s; }
.t3-badge.t3-off, .t3-rail.t3-off { opacity:0; pointer-events:none; }
.t3-badge b { color:var(--num, #D8B25C); font-family:var(--font-serif); font-size:1.2em; }
.t3-badge span { color:var(--on-glass-dim); font-size:0.9em; }
.t3-rail {
  position:absolute; right:6px; display:flex; flex-direction:column; gap:10px;
  background:rgba(14,12,10,0.82); border:1px solid #2E2620;
  border-radius:9px; padding:7px 5px; backdrop-filter:blur(3px);
}
.t3-rail .icon-btn { opacity:0.85; font-size:1em; color:var(--on-glass); }
.t3-rail .icon-btn:hover { opacity:1; }
.t3-rail .icon-btn:focus-visible { opacity:1; outline:2px solid var(--accent); outline-offset:2px; border-radius:4px; }

.rack-label {
  background:linear-gradient(90deg,var(--wood-dk),var(--wood-md),var(--wood-lt),var(--wood-md),var(--wood-dk));
  border:1px solid var(--wood-lt); border-top:none; border-radius:0 0 10px 10px;
  display:flex; align-items:center; justify-content:center; gap:8px; padding:4px 12px;
  font-size:clamp(0.69em,1.4cqi,0.92em); font-weight:600; color:var(--gold); letter-spacing:2px; text-transform:uppercase;
}
.rack-pct { color:var(--wood-lt); font-size:clamp(0.62em,1.0cqi,0.78em); }


/* ─── Historique valeur ─── */
.hist-summary { display:flex; gap:8px; margin-bottom:8px; }
.hist-stat { flex:1; display:flex; flex-direction:column; align-items:center;
  padding:8px; background:var(--bg-2); border-radius:8px; border:1px solid var(--border); }
.hist-val { font-size:1.23em; font-weight:700; color:var(--cream); font-family:var(--font-serif); }
.hist-lbl { font-size:0.69em; color:var(--muted); text-transform:uppercase; letter-spacing:1px; margin-top:2px; }
.hist-table { margin-top:12px; display:flex; flex-direction:column; gap:4px; }
.hist-row { display:flex; align-items:center; padding:5px 8px; background:var(--bg-2);
  border-radius:6px; border:1px solid var(--border); font-size:0.85em; }
.hist-date { color:var(--muted); flex:1; }
.hist-bottles { color:var(--muted); margin-right:12px; }
.hist-price { color:var(--cream); font-weight:600; font-family:var(--font-serif); }

/* ─── Cellule bouteille (dot-cell) ─── */
.dot-cell {
  display:flex; flex-direction:column; align-items:center;
  justify-content:flex-start; width:100%; overflow:hidden;
}
.dot-cell > .dot {
  flex-shrink:0;
}
.dot-labels {
  width:100%; overflow:hidden; flex-shrink:0;
  display:flex; flex-direction:column; align-items:stretch;
}
.dot-lbl {
  display:block; width:100%; box-sizing:border-box;
  font-size:0.85em; font-weight:700; text-align:center; line-height:1.3;
  white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
  text-transform:uppercase; letter-spacing:0.4px; opacity:0.9; padding-top:1px;
  flex:1;
}

/* ─── Responsive : container queries (largeur de la CARTE, pas du viewport) ─── */
/* Palier « étroit » : carte compacte (téléphone plein écran, demi-colonne…) */
@container mm (max-width: 500px) {
  .cellar { padding:6px 5px; }
  .rack-frame { padding:4px 5px; }
  .rack-dots { gap:2px !important; }
  /* Les bouteilles/pastilles se réduisent désormais en continu (clamp cqi) :
     plus besoin de forcer une hauteur en pixels par palier. */
  .dot-lbl { font-size:0.69em; letter-spacing:0; }
  .rack-label { font-size:0.54em; letter-spacing:1px; padding:3px 8px; }
}
/* Palier « très étroit » : petits téléphones / colonnes serrées */
@container mm (max-width: 360px) {
  .cellar { padding:5px 4px; }
}

/* ─── v7.5.0 : vue carte ───────────────────────────────────────────────────
   Le panneau suit la mécanique de .view3d-stage : il vit DANS .cellar, avec
   ses marges, au lieu d'être une fenêtre posée par-dessus. C'est ce qui évite
   la couture brutale entre l'en-tête et la carte. */
.map-stage { background:var(--bg-1); border:1px solid var(--border); border-radius:12px; overflow:hidden; }
.map-stage--wait { min-height:260px; display:flex; align-items:center; justify-content:center; }
.map-wait { display:flex; flex-direction:column; align-items:center; gap:10px; padding:28px 20px;
  text-align:center; color:var(--muted); font-size:clamp(0.82em,1.6cqi,0.96em); }
.map-wait-globe { font-size:2.4em; opacity:0.8; animation:mapPulse 1.8s ease-in-out infinite; }
.map-wait-hint { font-size:0.85em; max-width:36ch; line-height:1.45; opacity:0.75; }
@keyframes mapPulse { 0%,100% { opacity:0.45; } 50% { opacity:1; } }

.map-split { display:flex; align-items:stretch; }
.map-canvas { position:relative; flex:1 1 auto; min-width:0;
  /* L'estuaire de la Gironde est un trou dans le polygone terrestre : il prend
     le fond du conteneur. Un fond « mer » plutôt qu'un noir de panneau. */
  background:#0D1419; }
.map-canvas svg { display:block; width:100%; height:auto; }
.map-side { flex:none; width:330px; box-sizing:border-box; padding:12px 13px;
  border-left:1px solid var(--border); display:flex; flex-direction:column; gap:12px; }

.mp-sphere  { fill:#0D1419; stroke:#1F2A30; stroke-width:1; }
.mp-grat    { fill:none; stroke:rgba(190,170,140,0.10); stroke-width:0.6; }
.mp-rest    { fill:#1B2026; stroke:#121820; stroke-width:0.5; }
.mp-visited { fill:rgba(192,138,80,0.55); stroke:#E0B080; stroke-width:0.6; cursor:pointer; }
.mp-owned   { stroke:#D9707A; stroke-width:0.7; cursor:pointer; }
.mp-visited:hover, .mp-owned:hover { stroke:#F4E6D6; stroke-width:1.4; }
.mp-near    { fill:#1B2026; stroke:#121820; stroke-width:0.6; }
.mp-focus   { fill:#2A2320; stroke:#C08A50; stroke-width:1.1; }
.mp-halo    { fill:rgba(224,176,128,0.18); stroke:rgba(224,176,128,0.45); stroke-width:0.8; }
.mp-dot     { fill:#A8323F; stroke:#F4E6D6; stroke-width:1.2; cursor:pointer; }
.mp-pin--approx .mp-dot { fill:rgba(192,138,80,0.9); }
.mp-dotn    { fill:#FFF; font-size:9px; font-weight:700; text-anchor:middle;
  pointer-events:none; paint-order:stroke; stroke:rgba(0,0,0,0.45); stroke-width:2.5px; }
.mp-pin:hover .mp-dot { fill:#C04A5A; }
/* Étiquette d'appellation : contour tracé AVANT le remplissage (paint-order),
   sinon le texte devient illisible dès qu'il passe sur une punaise ou un fleuve. */
.mp-lab { fill:#F4E6D6; font-size:11px; font-weight:600; paint-order:stroke;
  stroke:rgba(8,10,12,0.85); stroke-width:3px; pointer-events:none; }
.ml-sub { display:block; font-style:normal; font-size:0.82em; color:var(--muted); }

.map-legend { position:absolute; left:10px; bottom:9px; display:flex; align-items:center;
  gap:14px; flex-wrap:wrap; padding:5px 10px; border-radius:9px;
  background:rgba(10,9,8,0.82); border:1px solid var(--border);
  font-size:clamp(0.66em,1.25cqi,0.8em); color:#B9AB9A; }
.ml-item { display:flex; align-items:center; gap:6px; }
.ml-hint { color:#E0B080; }
.ml-sw { width:10px; height:10px; border-radius:2px; flex:none; }
.ml-sw--owned   { background:#A23346; border:1px solid #D9707A; }
.ml-sw--visited { background:rgba(192,138,80,0.6); border:1px solid #E0B080; }
.ml-sw--pin     { border-radius:50%; background:#A8323F; border:1px solid #F4E6D6; }
.ml-sw--halo    { border-radius:50%; background:rgba(224,176,128,0.25); border:1px solid rgba(224,176,128,0.6); }

.map-kpi { display:flex; flex-direction:column; gap:1px; }
.mk-n { font-size:clamp(1.5em,3.4cqi,2.1em); font-weight:700; color:var(--cream); line-height:1; }
.mk-tot { font-size:0.5em; font-weight:600; color:var(--muted); }
.mk-l { font-size:clamp(0.68em,1.3cqi,0.82em); color:var(--muted); }

.map-pp { display:flex; flex-direction:column; gap:7px; }
.pp-head, .tm-head { font-size:clamp(0.64em,1.2cqi,0.76em); font-weight:600; letter-spacing:0.12em;
  text-transform:uppercase; color:var(--muted); }
.tm-head { display:flex; align-items:baseline; justify-content:space-between; gap:8px; }
.pp-grid { position:relative; display:grid; grid-template-columns:repeat(4,1fr); gap:5px; }
.pp-dot { position:relative; aspect-ratio:1.9; border-radius:5px; border:0; padding:0; cursor:pointer;
  background:#A8323F; display:flex; align-items:center; justify-content:center; }
.pp-dot--empty { background:#2A2320; border:1px solid rgba(224,176,128,0.55); }
.pp-ini { font-size:clamp(0.62em,1.2cqi,0.76em); font-weight:700; letter-spacing:0.06em; color:#F4E6D6; }
.pp-ini--flag { font-size:clamp(1em,2cqi,1.25em); letter-spacing:0; line-height:1; }
.pp-dot--empty .pp-ini { color:#E0B080; }
.pp-dot:hover, .pp-dot:focus-visible { outline:2px solid var(--cream); outline-offset:1px; }
/* Le tooltip s'ouvre VERS LE HAUT : vers le bas il sortait du panneau et se
   faisait couper par l'overflow du conteneur. */
.pp-tip { display:none; position:absolute; bottom:calc(100% + 9px); left:0; z-index:5;
  width:200px; box-sizing:border-box; padding:9px 11px; background:#15120F;
  border:1px solid #3A3632; border-radius:10px; box-shadow:0 10px 28px rgba(0,0,0,0.6);
  text-align:left; flex-direction:column; gap:3px; cursor:default; pointer-events:none; }
.pp-dot--r .pp-tip { left:auto; right:0; }
.pp-dot:hover .pp-tip, .pp-dot:focus-visible .pp-tip { display:flex; }
.pp-tip-name { font-size:clamp(0.8em,1.5cqi,0.95em); font-weight:700; color:#F0E4D2; }
.pp-tip-info { font-size:clamp(0.68em,1.3cqi,0.82em); font-weight:600; color:#E0B080; }
.pp-tip-sub  { font-size:clamp(0.66em,1.25cqi,0.8em); color:#9E9284; }

.map-share { display:flex; flex-direction:column; gap:9px; }
.msb-body { display:flex; align-items:center; gap:12px; }
.msb-svg { width:clamp(92px, 30%, 124px); flex:none; height:auto; display:block; }
.msb-layer { cursor:pointer; }
.msb-layer:hover { filter:brightness(1.15); }
.msb-seps line { stroke:#151515; stroke-width:1.3; }
.msb-grain circle { fill:#8a6a42; opacity:.75; }
.msb-outline { fill:none; stroke:rgba(240,228,210,.38); stroke-width:1.2; }
.msb-ring { fill:rgba(240,228,210,.22); stroke:rgba(240,228,210,.4); stroke-width:.8; }
.msb-lab-a { fill:rgba(244,232,214,.16); stroke:rgba(244,232,214,.55); stroke-width:.9; }
.msb-lab-b { fill:none; stroke:rgba(244,232,214,.28); stroke-width:.6; }
.msb-rule { stroke:rgba(250,240,226,.5); stroke-width:.6; }
.msb-label text { text-anchor:middle; font-family:Georgia,"Times New Roman",serif; }
.msb-t1 { fill:rgba(250,240,226,.92); font-size:8.5px; letter-spacing:1.6px; }
.msb-t2 { fill:#FBF3E6; font-size:26px; font-weight:700; }
.msb-t3 { fill:rgba(250,240,226,.85); font-size:8px; font-style:italic; }
.msb-t4 { fill:rgba(250,240,226,.75); font-size:7px; letter-spacing:1.2px; }
.msb-legend { flex:1; min-width:0; display:flex; flex-direction:column; gap:3px; }
.msb-row { display:grid; grid-template-columns:11px 1.4em minmax(0,1fr) auto 3.2em; align-items:center;
  gap:7px; padding:4px 6px; border:0; border-radius:7px; background:transparent; color:var(--cream);
  font:inherit; font-size:clamp(0.78em,1.45cqi,0.92em); text-align:left; cursor:pointer; }
.msb-row:hover, .msb-row:focus-visible { background:rgba(255,255,255,.05); outline:none; }
.msb-sw { width:11px; height:11px; border-radius:3px; }
.msb-flag { line-height:1; }
.msb-name { font-weight:600; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.msb-n { font-weight:700; text-align:right; }
.msb-p { color:var(--muted); text-align:right; font-size:0.9em; }
.map-tasted { display:flex; flex-direction:column; gap:7px; margin-top:4px; }
.ml-vin { color:var(--muted); font-weight:500; }
.ml-stars { color:var(--brass-ink); letter-spacing:1px; font-size:0.85em; }
.map-crumb { display:flex; align-items:center; gap:9px; padding:9px 12px;
  border-bottom:1px solid var(--border); background:var(--bg-2); }
.map-back { width:28px; height:28px; flex:none; border-radius:8px; border:1px solid var(--border);
  background:var(--bg-1); color:var(--cream); font-size:1.15em; line-height:1; cursor:pointer; }
.map-back:hover { border-color:#C08A50; color:#E0B080; }
.mc-path { display:flex; align-items:center; gap:7px; flex-wrap:wrap;
  font-size:clamp(0.78em,1.5cqi,0.94em); font-weight:600; color:var(--cream); }
.mc-path i { font-style:normal; color:var(--muted); }

.map-note code { font-size:0.92em; color:var(--brass-ink); }
.map-note { padding:8px 10px; border-radius:9px; background:rgba(224,176,128,0.1);
  border:1px solid rgba(224,176,128,0.3); color:var(--brass-ink); line-height:1.45;
  font-size:clamp(0.68em,1.3cqi,0.8em); }
.map-list { flex:1; min-height:0; overflow-y:auto; display:flex; flex-direction:column; gap:3px; }
.ml-row { display:grid; grid-template-columns:1fr auto auto; align-items:center; gap:8px;
  padding:6px 8px; border-radius:8px; border:1px solid transparent; background:var(--bg-2);
  color:var(--cream); text-align:left; cursor:pointer; font-size:clamp(0.72em,1.4cqi,0.88em); }
.ml-row:hover { border-color:#C08A50; }
.ml-name { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.ml-meta { color:var(--muted); font-size:0.9em; }
.ml-q { min-width:22px; text-align:right; font-weight:700; color:var(--brass-ink); }
/* Le style commun des boutons (.mm-btn) vit dans MODAL_CSS, qui n'est
   injecté que dans les fenêtres : posé dans la carte, ce bouton restait un
   bouton système blanc. Style complet ici (v7.6.3). */
.mm-btn-som { width:100%; padding:10px 14px; border:0; border-radius:9px; background:#7B1D2E;
  color:#F4E6D6; font:inherit; font-weight:600; cursor:pointer; transition:filter .15s; }
.mm-btn-som:hover, .mm-btn-som:focus-visible { filter:brightness(1.18); outline:none; }

.map-estate { padding:14px 16px; display:flex; flex-direction:column; gap:12px; }
.me-head { display:flex; flex-direction:column; gap:2px; }
.me-name { font-size:clamp(1.05em,2.4cqi,1.5em); font-weight:700; color:var(--cream); }
.me-sub { font-size:clamp(0.7em,1.35cqi,0.84em); color:var(--muted); }
.me-kpis { display:flex; gap:10px; flex-wrap:wrap; }
.me-kpi { display:flex; flex-direction:column; padding:7px 11px; border-radius:9px;
  background:var(--bg-2); border:1px solid var(--border);
  font-size:clamp(0.66em,1.25cqi,0.78em); color:var(--muted); }
.me-kpi b { font-size:1.6em; color:var(--cream); line-height:1.1; }
.me-rows { display:flex; flex-direction:column; gap:4px; }
.me-row { display:grid; grid-template-columns:58px 1fr 1fr auto; align-items:center; gap:10px;
  padding:8px 10px; border-radius:9px; border:1px solid var(--border); background:var(--bg-2);
  color:var(--cream); text-align:left; cursor:pointer; font-size:clamp(0.74em,1.4cqi,0.9em); }
.me-row:hover { border-color:#C08A50; }
.me-y { font-weight:700; color:var(--brass-ink); }
.me-wn, .me-ap { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.me-ap { color:var(--muted); }
.me-q { font-weight:700; }

.map-som { padding:14px 16px; display:flex; flex-direction:column; gap:12px; }
.ms-head { display:flex; align-items:center; gap:9px; }
.ms-ico { font-size:1.5em; }
.ms-t { font-size:clamp(1em,2.2cqi,1.35em); font-weight:700; color:var(--cream); }
.ms-wait { padding:22px; text-align:center; color:var(--muted); }
.ms-body { display:flex; flex-direction:column; gap:10px; }
.ms-spec { padding:9px 11px; border-radius:9px; background:rgba(201,168,76,0.12);
  border:1px solid rgba(201,168,76,0.35); color:var(--brass-ink); line-height:1.5;
  font-size:clamp(0.76em,1.45cqi,0.9em); }
.ms-lab { display:block; font-size:0.78em; letter-spacing:0.1em; text-transform:uppercase;
  color:var(--muted); margin-bottom:3px; }
.ms-pick { padding:10px 12px; border-radius:10px; background:var(--bg-2);
  border:1px solid var(--border); display:flex; flex-direction:column; gap:3px; }
.ms-pn { font-size:clamp(0.86em,1.65cqi,1.02em); font-weight:700; color:var(--cream); }
.ms-pn i { font-style:normal; color:var(--brass-ink); }
.ms-pw { font-size:clamp(0.74em,1.4cqi,0.88em); line-height:1.5; color:var(--muted); }
.ms-pp { font-size:clamp(0.72em,1.35cqi,0.85em); color:var(--brass-ink); }
.ms-note { font-size:clamp(0.72em,1.35cqi,0.85em); color:var(--muted); line-height:1.5; }

@container mm (max-width: 760px) {
  .map-split { flex-direction:column; }
  .map-side { width:100%; border-left:0; border-top:1px solid var(--border); }
  .pp-grid { grid-template-columns:repeat(6,1fr); }
  .pp-dot--r .pp-tip { left:0; right:auto; }
  .pp-tip { width:190px; }
}
@container mm (max-width: 560px) {
  .map-legend { position:static; border-radius:0; border:0; border-top:1px solid var(--border); }
  .pp-grid { grid-template-columns:repeat(5,1fr); }
  .me-row { grid-template-columns:48px 1fr auto; }
  .me-ap { display:none; }
}

/* Transitions douces : l'en-tête, les filtres et les boutons grandissent en
   continu avec la largeur de la carte via clamp(em, …cqi, em) sur les règles de
   base — plus de palier-saut « large », et les bornes em respectent font_size. */
</style>`;

// ── CSS du modal ────────────────────────────────────────────────────────────────

const MODAL_CSS = `
@keyframes mm-fade  { from{opacity:0} to{opacity:1} }
@keyframes mm-slide { from{opacity:0;transform:translateY(-18px)} to{opacity:1;transform:translateY(0)} }
@keyframes mm-spin  { to{transform:rotate(360deg)} }

/* box-sizing universel, scopé au modal (monté dans document.body, hors shadow
   root : la règle * de la carte ne s'y applique pas). Sans lui, les <div> en
   width:100% + padding débordent à droite — les <button> non, car la feuille
   de style des navigateurs les met déjà en border-box. Corrige le décalage de
   la tuile « Repères 3D » dans la fenêtre Options. */
.mm-overlay, .mm-overlay * { box-sizing:border-box; }

.mm-overlay {
  position:fixed; inset:0; background:rgba(0,0,0,0.75); z-index:99999;
  display:flex; align-items:flex-start; justify-content:center;
  padding-top:max(8px, env(safe-area-inset-top));
  padding-bottom:env(safe-area-inset-bottom);
  animation:mm-fade 0.15s ease; font-family:var(--font-sans); font-size:var(--fs-base, 13px);
  --mm-bg0: var(--primary-background-color, #080808);
  --mm-bg1: var(--card-background-color, #111);
  --mm-bg2: var(--secondary-background-color, #181818);
  --mm-bg3: color-mix(in srgb, var(--card-background-color, #1A1A1A) 80%, var(--primary-text-color, white) 20%);
  --mm-text: var(--primary-text-color, #EDE0CC);
  --mm-muted: var(--secondary-text-color, #555);
  --mm-border: var(--divider-color, #222);
  --mm-accent: var(--header-accent, #7B1D2E);
  --mm-wine:#7B1D2E;
  --mm-red: color-mix(in srgb, #B23A48 78%, var(--primary-text-color, #EDE0CC));
  --brass-ink: color-mix(in srgb, #B8923A 72%, var(--primary-text-color, #EDE0CC));
  --mm-red-h:#9A2A3E;
}
.mm-box {
  background:var(--mm-bg1); border:1px solid var(--mm-border); border-top:none;
  border-radius:0 0 20px 20px;
  width:100%; max-width:520px; overflow-x:hidden;
  /* dvh = hauteur de vue dynamique : tient compte des barres mobiles (Safari iOS) */
  max-height:calc(100dvh - max(16px, env(safe-area-inset-top)) - env(safe-area-inset-bottom));
  display:flex; flex-direction:column;
  animation:mm-slide 0.22s ease-out; color:var(--mm-text);
  overflow:hidden;
}
/* Liste des bouteilles : occupe toute la largeur dispo (PC comme mobile) */
.mm-box-wide { max-width:min(680px, 95vw); }
/* ── Liste des bouteilles : arborescence Couleur → Région → Châteaux ── */
.vlist { display:flex; flex-direction:column; }
.vlist-color-head { display:flex; align-items:center; gap:10px; padding:11px 2px 7px; margin-top:6px;
  border-bottom:2px solid var(--c, var(--mm-accent,#7B1D2E)); }
.vlist-color-head:first-child { margin-top:0; }
.vlist-swatch { width:13px; height:13px; border-radius:50%; box-shadow:0 0 5px rgba(0,0,0,0.35); flex-shrink:0; }
.vlist-color-name { font-family:var(--font-serif,Georgia,serif); font-size:0.98em; font-weight:bold;
  letter-spacing:1px; color:var(--mm-text); text-transform:uppercase; }
.vlist-count { margin-left:auto; font-size:0.78em; color:var(--c, var(--mm-accent,#7B1D2E)); }
.vlist-region-head { font-size:0.84em; color:var(--mm-muted); padding:11px 0 4px 2px; }
.vlist-wine { padding:7px 10px 8px; margin-left:14px; border-left:2px solid var(--mm-border);
  cursor:pointer; transition:background 0.12s; }
.vlist-wine:hover { background:var(--mm-bg3); }
.vlist-wine-top { display:flex; align-items:baseline; justify-content:space-between; gap:10px; }
.vlist-wine-name { font-size:0.92em; color:var(--mm-text); min-width:0; overflow:hidden; text-overflow:ellipsis; }
.vlist-wine-name i { color:var(--mm-muted); font-style:italic; font-family:var(--font-serif,Georgia,serif); }
.vfav { color:#E0A82E; }
/* Queue de ligne : quantité AVANT le prix */
.vlist-wine-tail { display:flex; align-items:baseline; gap:8px; white-space:nowrap; flex-shrink:0; }
.vlist-wine-qty { font-size:0.78em; color:var(--mm-muted); font-variant-numeric:tabular-nums; }
.vlist-wine-price { font-size:0.86em; font-weight:600; color:var(--mm-text); white-space:nowrap; font-variant-numeric:tabular-nums; }
.vlist-wine-meta { display:flex; gap:14px; flex-wrap:wrap; margin-top:4px; }
.vlist-wine-meta .vm { font-size:0.74em; color:var(--mm-muted); white-space:nowrap; }
/* Colonnes alignées : apogée | occasion (grille fixe → alignement vertical) */
.vlist-wine-cols { display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-top:4px; }
.vlist-wine-cols .vcol { font-size:0.74em; color:var(--mm-muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
/* v7.6.4 — notes personnelles sous le vin (2 lignes au plus ; tout est dans la fiche) */
.vlist-wine-notes { margin-top:4px; font-size:0.76em; line-height:1.4; color:var(--mm-text); opacity:0.82;
  font-style:italic; white-space:pre-line; overflow-wrap:anywhere;
  display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
/* Liste des casiers : en-tête de casier + lignes de vins */
.rk-head { display:flex; align-items:center; justify-content:space-between; gap:10px;
  padding:11px 2px 7px; margin-top:10px; border-bottom:2px solid var(--mm-accent,#7B1D2E); }
.rk-head:first-child { margin-top:0; }
.rk-name { font-family:var(--font-serif,Georgia,serif); font-size:0.98em; font-weight:bold;
  letter-spacing:0.5px; color:var(--mm-text); }
.rk-stat { font-size:0.78em; color:var(--mm-red); font-variant-numeric:tabular-nums; white-space:nowrap; }
.rk-empty { font-size:0.8em; color:var(--mm-muted); font-style:italic; padding:6px 0 6px 16px; }
.rk-dot { display:inline-block; width:9px; height:9px; border-radius:50%; margin-right:7px; vertical-align:middle; box-shadow:0 0 4px rgba(0,0,0,0.4); }
.rk-slot { font-size:0.76em; color:var(--mm-muted); font-variant-numeric:tabular-nums; }
.env-range-btn {
  flex:1; padding:6px 4px; border-radius:7px; border:1px solid var(--mm-border);
  background:var(--mm-bg2); color:var(--mm-muted); font-size:0.82em; cursor:pointer;
  font-family:var(--font-sans); transition:all 0.13s;
}
.env-range-btn:hover { color:var(--mm-text); }
.env-range-btn.active { background:var(--mm-accent); color:#fff; border-color:var(--mm-accent); }
/* Personnalisation de l'en-tête (la fenêtre vit hors du shadowRoot : styles propres) */
.cz-l { font-weight:600; font-size:1.02em; margin:4px 0 4px; }
.ico-choices + .cz-hint, .cz-grid + .cz-hint { margin-top:10px; }
.cz-hint { font-size:0.86em; line-height:1.45; color:color-mix(in srgb, var(--mm-text) 68%, transparent); margin-bottom:12px; }
.cz-hint + .cz-l { margin-top:22px; }
.cz-slots { display:grid; grid-template-columns:repeat(3, minmax(0, 1fr)); gap:8px; margin-bottom:12px; }
.cz-slots .h2-stat { position:relative; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:6px; height:70px; border:1px solid var(--mm-border); border-radius:12px; background:var(--mm-bg0); color:var(--mm-text); font:inherit; cursor:pointer; }
.cz-slots .h2-stat b { font-size:1.35em; line-height:1; }
.cz-slots .h2-stat span { font-size:0.84em; }
.cz-slots .h2-dot { display:none; }
.cz-slots [aria-pressed="true"] { border-color:#C9A84C; box-shadow:0 0 0 1px #C9A84C; }
.cz-grid { display:grid; grid-template-columns:repeat(2, minmax(0, 1fr)); gap:8px; }
.cz-opt { min-height:46px; display:flex; align-items:center; gap:9px; padding:0 11px; border:1px solid var(--mm-border); border-radius:10px; background:none; color:var(--mm-text); font:inherit; font-size:0.93em; text-align:left; cursor:pointer; }
.cz-opt.sel { border-color:#C9A84C; background:rgba(201,168,76,0.16); }
.cz-opt b { margin-left:auto; min-width:20px; height:20px; border-radius:10px; background:#C9A84C; color:#1a1008; font-size:0.8em; line-height:20px; text-align:center; }
/* Fenêtre de recherche */
.gs-bar { position:relative; padding:12px 20px 0; }
.gs-input {
  width:100%; box-sizing:border-box; height:46px; padding:0 44px 0 14px; border-radius:10px;
  background:var(--mm-bg3); border:1px solid var(--mm-border); color:var(--mm-text);
  font-family:inherit; font-size:16px; outline:none; -webkit-appearance:none; appearance:none;   /* 16px : pas de zoom iOS */
}
.gs-input::-webkit-search-cancel-button { display:none; }
.gs-input::placeholder { color:var(--gs-soft); }
.gs-input:focus { border-color:var(--mm-accent); }
.gs-clear { position:absolute; right:22px; top:13px; width:44px; height:44px; border:0; background:none; color:var(--gs-soft); font-size:15px; cursor:pointer; }
.gs-clear[hidden] { display:none; }
.mm-body.gs-body { flex:0 1 auto; height:min(560px, 62vh); }   /* hauteur fixe : la fenêtre ne saute pas pendant la saisie */
.gs-bar, .gs-body { --gs-soft:color-mix(in srgb, var(--mm-text) 68%, transparent); }
.gs-count { font-size:0.86em; color:var(--gs-soft); margin-bottom:4px; }
/* Les vins trouvés sont debout sur une clayette, l'étiquette du casier dessous */
.gs-shelf { display:grid; grid-template-columns:repeat(3, minmax(0, 1fr)); row-gap:2px; margin:-26px -6px 0; }
.gs-fill { display:none; }
.gs-fill--3 { display:block; }
.gs-item { position:relative; min-width:0; display:flex; flex-direction:column; align-items:center; padding:0; border:0; background:none; color:var(--mm-text); font:inherit; }
button.gs-item { cursor:pointer; }
.gs-open, .gs-shelf--types .gs-item { background:radial-gradient(ellipse 46% 44% at 50% 66%, rgba(255,228,176,0.30), rgba(255,228,176,0.08) 60%, transparent 100%); }
.gs-open { position:relative; width:100%; display:flex; justify-content:center; align-items:flex-end; padding:0; border:0; background-color:transparent; cursor:pointer; }
.gs-bt { display:block; height:222px; width:auto; aspect-ratio:1.36 / 4.5; object-fit:contain; margin-bottom:-4px; position:relative; z-index:1; filter:drop-shadow(5px 3px 5px rgba(0,0,0,0.45)); }
.gs-bt--2d { display:flex; align-items:flex-end; }
.gs-bt--2d svg { width:100% !important; }
.gs-plank { display:block; width:100%; height:15px; background:linear-gradient(180deg,#E9CDA0 0,#DDB981 5px,#B8905C 5px,#9A7446 100%); }
.gs-qty { position:absolute; right:8px; bottom:8px; z-index:2; min-width:26px; padding:2px 6px; box-sizing:border-box; border-radius:12px; background:var(--mm-bg1,#1c1614); color:var(--mm-text); border:1px solid var(--mm-border); font-size:0.82em; font-weight:700; text-align:center; }
.gs-plate { position:relative; z-index:2; margin-top:-12px; max-width:calc(100% - 14px); min-height:26px; display:inline-flex; align-items:center; gap:5px; padding:3px 9px; box-sizing:border-box; border:1px solid #b9ab8f; border-radius:3px; background:linear-gradient(180deg,#f7f1e6,#e6dac3); color:#2E2115; font:inherit; font-size:0.8em; font-weight:700; cursor:pointer; box-shadow:0 2px 4px rgba(0,0,0,0.4); }
.gs-plate::after { content:""; position:absolute; inset:-10px -6px; }   /* zone tactile plus large */
.gs-plate span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.gs-plate b { flex:0 0 auto; color:#7B1D2E; }
.gs-plate--off { cursor:default; opacity:0.7; }
.gs-cap { display:flex; flex-direction:column; gap:2px; width:100%; padding:9px 6px 0; box-sizing:border-box; border:0; background:none; color:inherit; font:inherit; text-align:center; cursor:pointer; }
.gs-name { font-size:0.92em; font-weight:600; line-height:1.25; overflow-wrap:anywhere; }
.gs-cap .gs-name { display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:3; overflow:hidden; }
.gs-sub, .gs-why { font-size:0.82em; line-height:1.35; color:var(--gs-soft); }
.gs-why { display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden; }
.gs-shelf mark { background:rgba(201,168,76,0.34); color:var(--mm-text); border-radius:3px; padding:0 1px; }
.gs-shelf--types { grid-template-columns:repeat(5, minmax(0, 1fr)); margin-bottom:20px; }
.gs-shelf--types .gs-bt { height:min(178px, 46vw); }
.gs-shelf--types .gs-name { font-size:0.8em; margin-top:7px; overflow-wrap:normal; }
.gs-count { position:relative; z-index:2; margin-bottom:4px; }
.gs-foot { padding:10px 20px 14px; border-top:1px solid var(--mm-border); }
.gs-foot[hidden] { display:none; }
.gs-foot .mm-btn { width:100%; min-height:44px; }
@media (min-width:620px) { .gs-fill--3 { display:none; } .gs-fill--4 { display:block; } .gs-shelf:not(.gs-shelf--types) { grid-template-columns:repeat(4, minmax(0, 1fr)); } }
.gs-open:focus-visible, .gs-plate:focus-visible, .gs-item:focus-visible, .gs-chip:focus-visible { outline:2px solid var(--mm-accent); outline-offset:2px; }
.gs-sug { margin-bottom:14px; }
.gs-sug-l { font-size:0.86em; color:var(--gs-soft); margin-bottom:6px; }
.gs-chips { display:flex; flex-wrap:wrap; gap:8px; }
.gs-chip { min-height:38px; padding:0 13px; display:inline-flex; align-items:center; border-radius:19px; border:1px solid var(--mm-border); background:var(--mm-bg3); color:var(--mm-text); font:inherit; font-size:0.92em; cursor:pointer; }
.gs-chip:hover { border-color:var(--mm-accent); }
.gs-chip--off { opacity:0.5; cursor:default; }
.gs-none { display:flex; flex-direction:column; gap:10px; padding:18px 0; }
.gs-none > span { color:var(--gs-soft); font-size:0.92em; }
.vlist-search-wrap { padding:10px 20px 0; }
.vlist-search {
  width:100%; box-sizing:border-box; padding:9px 12px; border-radius:9px;
  border:1px solid var(--mm-border); background:var(--mm-bg2); color:var(--mm-text);
  font-size:0.92em; font-family:var(--font-sans,Inter,sans-serif); outline:none;
}
.vlist-search:focus { border-color:var(--mm-accent); }
.vlist-search::placeholder { color:var(--mm-muted); }
/* Page « À ouvrir » : sous-onglets + boutons occasion (dans le modal) */
.sub-tabs { display:flex; gap:5px; margin-bottom:14px; }
.sub-tab {
  flex:1; padding:9px 4px; border-radius:8px; border:1px solid var(--mm-border);
  background:var(--mm-bg2); color:var(--mm-muted); font-size:0.78em; font-weight:600;
  cursor:pointer; transition:all 0.13s; white-space:nowrap;
}
.sub-tab:hover { color:var(--mm-text); }
.sub-tab.active { background:var(--mm-accent); color:#fff; border-color:var(--mm-accent); }
.sub-panel { display:none; }
.sub-panel.active { display:block; }
.occ-hint { font-size:0.82em; color:var(--mm-muted); margin-bottom:12px; line-height:1.4; }
.occ-btns { display:flex; flex-wrap:wrap; gap:8px; }
.occ-btn {
  padding:10px 16px; border-radius:18px; border:1px solid var(--mm-border);
  background:var(--mm-bg2); color:var(--mm-text); font-size:0.86em; font-weight:500;
  cursor:pointer; transition:all 0.13s;
}
.occ-btn:hover { border-color:var(--mm-accent); }
.occ-btn.active { background:var(--mm-accent); color:#fff; border-color:var(--mm-accent); }
/* Apogée */
/* Apogée : une courbe de garde par vin */
.az-tiles { display:grid; grid-template-columns:repeat(4,1fr); gap:8px; margin-bottom:10px; }
.az-tile { min-width:0; padding:9px 2px 8px; border:1px solid var(--mm-border); border-radius:10px; background:var(--mm-bg2); color:var(--mm-text); cursor:pointer; font:inherit; text-align:center; }
.az-tile b { display:block; font-family:var(--font-serif); font-size:1.5em; line-height:1.1; font-weight:600; }
.az-tile span { display:block; margin-top:3px; font-size:0.76em; color:var(--mm-muted); white-space:nowrap; }
.az-t-past b { color:var(--mm-red); } .az-t-now b { color:var(--brass-ink); }
.az-tile[aria-pressed=true] { background:#7B1D2E; border-color:#7B1D2E; }
.az-tile[aria-pressed=true] b, .az-tile[aria-pressed=true] span { color:#fff; }
.az-tile:disabled { opacity:0.45; cursor:default; }
.az-sec { margin:0 -20px; padding:0 0 14px; }
.az-head { position:sticky; top:-16px; z-index:3; padding:14px 20px 5px; background:var(--mm-bg1); border-bottom:1px solid var(--mm-border); }
.az-head h4 { display:flex; align-items:baseline; justify-content:space-between; margin:0 0 5px; font-family:var(--font-serif); font-size:1.14em; font-weight:600; color:var(--mm-text); }
.az-head h4 span { font-family:var(--font-sans); font-size:0.72em; font-weight:400; color:var(--mm-muted); }
.az-axis { padding:0 40px 0 50px; }
.az-axis div { position:relative; height:1.25em; font-size:0.76em; }
.az-axis i { position:absolute; transform:translateX(-50%); font-style:normal; color:var(--mm-muted); font-variant-numeric:tabular-nums; }
.az-axis .az-y { color:var(--brass-ink); font-weight:700; }
.az-row { display:grid; grid-template-columns:1fr 44px; align-items:center; padding:0 16px 0 20px; border-bottom:1px solid var(--mm-border); }
.az-main { min-width:0; display:grid; grid-template-columns:50px 1fr; align-items:end; padding:10px 0 0; border:0; background:none; color:var(--mm-text); font:inherit; text-align:left; cursor:pointer; }
.az-ico { align-self:end; width:38px; height:90px; overflow:hidden; display:flex; align-items:flex-end; justify-content:center; border-radius:18px 18px 0 0; background:linear-gradient(180deg, rgba(222,196,130,0.10), rgba(222,196,130,0.42)); }
.az-ico img { display:block; flex:none; height:100px; width:auto; margin-bottom:-2px; }
.az-txt--mid { align-self:center; }
.az-txt { min-width:0; display:block; padding-bottom:8px; }
.az-l1 { display:flex; align-items:baseline; gap:6px; font-size:0.97em; }
.az-name { min-width:0; overflow-wrap:break-word; line-height:1.25; font-weight:600; }
.az-vint { color:var(--mm-muted); font-weight:400; } .az-say { margin-left:auto; padding-left:6px; white-space:nowrap; font-size:0.84em; font-weight:600; color:var(--mm-text); }
.az-past .az-say { color:var(--mm-red); } .az-now .az-say { color:var(--brass-ink); }
.az-l2 { display:block; margin-top:2px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:0.8em; color:var(--mm-muted); }
.az-l2 em { font-style:normal; font-weight:600; }
.az-svg { display:block; width:100%; height:31px; margin-top:5px; overflow:visible; }
.az-base { stroke:var(--mm-border); stroke-width:1; } .az-today { stroke:#C9A84C; stroke-width:2; }
.az-pin { width:44px; height:52px; display:flex; align-items:center; justify-content:flex-end; border:0; background:none; color:var(--mm-muted); cursor:pointer; }
.az-pin:hover { color:var(--brass-ink); }
.az-tile:focus-visible, .az-main:focus-visible, .az-pin:focus-visible { outline:2px solid #C9A84C; outline-offset:-2px; }
/* À racheter */
.rb-ico { flex:none; display:flex; align-items:flex-end; justify-content:center; width:36px; } .rb-ico img { display:block; height:100%; width:auto; } .rb-ico span, .az-ico span { display:flex; align-items:flex-end; }
.rb-ask { display:flex; gap:16px; align-items:center; margin-bottom:16px; } .rb-ask .rb-ico { width:58px; } .rb-ask b { display:block; font-family:var(--font-serif); font-size:1.3em; line-height:1.2; font-weight:600; color:var(--mm-text); } .rb-ask i { display:block; font-style:normal; color:var(--mm-muted); } .rb-ask em { display:block; margin-top:4px; font-style:normal; font-size:0.9em; } .rb-ask p { margin:8px 0 0; font-size:0.92em; line-height:1.45; color:var(--mm-text); }
.rb-q { display:flex; align-items:center; justify-content:space-between; padding-top:14px; border-top:1px solid var(--mm-border); color:var(--mm-text); }
.rb-step { display:inline-flex; align-items:center; border:1px solid var(--mm-border); border-radius:10px; background:var(--mm-bg2); } .rb-step button { width:44px; height:42px; border:0; background:none; color:var(--mm-text); font-size:1.35em; line-height:1; cursor:pointer; } .rb-step button:disabled { opacity:0.3; } .rb-step b { min-width:22px; text-align:center; color:var(--mm-text); font-variant-numeric:tabular-nums; }
.rb-sum { display:flex; align-items:baseline; justify-content:space-between; padding-bottom:10px; border-bottom:1px solid var(--mm-border); color:var(--mm-text); } .rb-sum b { font-family:var(--font-serif); font-size:1.4em; font-weight:600; } .rb-sum span { color:var(--mm-muted); }
.rb-row { display:flex; gap:12px; padding:12px 0; border-bottom:1px solid var(--mm-border); } .rb-t { min-width:0; flex:1; display:block; } .rb-t b { display:block; line-height:1.25; font-weight:600; color:var(--mm-text); overflow-wrap:break-word; } .rb-t > span { display:block; margin-top:2px; font-size:0.84em; color:var(--mm-muted); } .rb-t em { font-style:normal; font-weight:600; }
.rb-a { display:flex; align-items:center; gap:8px; margin-top:9px; } .rb-ok { flex:1; min-height:44px; border:0; border-radius:10px; background:#7B1D2E; color:#fff; font:inherit; font-weight:600; cursor:pointer; } .rb-x { width:44px; height:44px; border:0; background:none; color:var(--mm-muted); font-size:1.05em; cursor:pointer; }
.rb-send { padding-top:16px; color:var(--mm-text); } .rb-todo { display:grid; grid-template-columns:1fr auto; gap:8px; margin-top:9px; } .rb-wide { width:100%; min-height:44px; margin-top:9px; }
.sv + .rb-in { margin-top:-2px; } .rb-in { display:flex; align-items:center; gap:10px; width:100%; min-height:44px; margin:0 0 12px; padding:0 13px; border:1px solid var(--mm-border); border-radius:10px; background:var(--mm-bg2); color:var(--mm-text); font:inherit; font-size:0.93em; text-align:left; cursor:pointer; } .rb-in b { margin-left:auto; color:var(--brass-ink); font-weight:600; }
/* Import */
.im-drop { position:relative; display:block; padding:24px 16px; border:2px dashed #C9A84C; border-radius:14px; background:rgba(201,168,76,0.08); text-align:center; cursor:pointer; color:var(--mm-text); } .im-drop input { position:absolute; inset:0; width:100%; opacity:0; cursor:pointer; font-size:0; } .im-drop b { display:block; font-family:var(--font-serif); font-size:1.35em; font-weight:600; } .im-drop span { font-size:0.88em; color:var(--mm-muted); } .im-drop:focus-within { outline:2px solid #C9A84C; outline-offset:2px; }
#im-err:not(:empty) { margin-top:10px; padding:10px 12px; border-radius:10px; background:rgba(178,58,72,0.18); color:var(--mm-text); }
.im-h { display:flex; align-items:baseline; justify-content:space-between; margin:20px 0 8px; font-family:var(--font-serif); font-size:1.12em; font-weight:600; color:var(--mm-text); } .im-lk { min-height:36px; border:0; background:none; color:var(--brass-ink); font:600 0.8em var(--font-sans); cursor:pointer; }
.im-how { border-bottom:1px solid var(--mm-border); color:var(--mm-text); } .im-how summary { min-height:46px; display:flex; align-items:center; justify-content:space-between; cursor:pointer; list-style:none; } .im-how summary::-webkit-details-marker { display:none; } .im-how summary::after { content:""; width:8px; height:8px; margin-right:5px; border-right:2px solid var(--mm-muted); border-bottom:2px solid var(--mm-muted); transform:rotate(45deg); } .im-how[open] summary::after { transform:rotate(-135deg); } .im-how ol { margin:0 0 12px; padding-left:20px; color:var(--mm-muted); font-size:0.92em; line-height:1.5; }
.im-n { margin:14px 0 0; font-size:0.88em; line-height:1.45; color:var(--mm-muted); } .im-w { margin:8px 0; padding:9px 12px; border-radius:10px; background:rgba(201,168,76,0.12); font-size:0.88em; line-height:1.45; color:var(--mm-text); }
.im-top { display:flex; align-items:baseline; justify-content:space-between; padding-bottom:8px; border-bottom:1px solid var(--mm-border); } .im-top b { font-family:var(--font-serif); font-size:1.4em; font-weight:600; color:var(--mm-text); } .im-top span { color:var(--mm-muted); font-size:0.93em; }
.im-map { padding-bottom:12px; } .im-map label { display:grid; grid-template-columns:1fr 1.1fr; align-items:center; gap:10px; margin-bottom:7px; font-size:0.9em; }
.im-seg { display:grid; grid-template-columns:1fr 1fr; gap:8px; } .im-seg button { padding:11px 12px; border:1px solid var(--mm-border); border-radius:11px; background:var(--mm-bg2); color:var(--mm-text); font:inherit; text-align:left; cursor:pointer; } .im-seg button[aria-pressed=true] { border-color:#C9A84C; box-shadow:inset 0 0 0 1px #C9A84C; } .im-seg button:disabled { opacity:0.45; } .im-seg b { display:block; font-size:0.95em; } .im-seg span { display:block; margin-top:2px; font-size:0.8em; line-height:1.35; color:var(--mm-muted); }
.im-row { padding:8px 0; border-bottom:1px solid var(--mm-border); content-visibility:auto; contain-intrinsic-size:auto 78px; } .im-row label { display:flex; align-items:center; gap:10px; cursor:pointer; } .im-row input { flex:none; width:22px; height:22px; accent-color:#7B1D2E; } .im-row strong { flex:none; color:var(--mm-text); font-weight:600; } .im-row.off .rb-t, .im-row.off .rb-ico, .im-row.off strong { opacity:0.5; } .im-row > select { margin:6px 0 2px 32px; width:calc(100% - 32px); }
.im-done { padding:14px 0 6px; text-align:center; } .im-done b { display:block; font-family:var(--font-serif); font-size:1.5em; font-weight:600; color:var(--mm-text); } .im-done span { color:var(--mm-muted); }
.vl-note { margin:4px 0 10px; font-size:0.86em; line-height:1.45; color:var(--mm-muted); }
.vt[hidden] { display:none; } .mm-btn-primary:disabled { opacity:0.45; cursor:default; transform:none; }
/* Service */
.sv { display:grid; grid-template-columns:1fr 1fr; margin:0 0 12px; border:1px solid rgba(201,168,76,0.45); border-radius:10px; background:rgba(201,168,76,0.08); color:var(--mm-text); overflow:hidden; }
.sv-i { display:flex; align-items:center; gap:9px; padding:11px 10px; } .sv-i + .sv-i { border-left:1px solid rgba(201,168,76,0.3); }
.sv-i svg { flex-shrink:0; color:var(--brass-ink); } .sv-i small { display:block; font-size:0.74em; color:var(--mm-muted); } .sv-i b { display:block; font-size:0.98em; line-height:1.2; }
.sv p { grid-column:1/-1; margin:0; padding:8px 12px 9px; border-top:1px solid rgba(201,168,76,0.3); font-size:0.85em; line-height:1.4; color:var(--mm-muted); }
.pv { font-style:normal; font-size:0.86em; font-weight:600; } .pv--up { color:#2E9E6B; } .pv--down { color:var(--mm-red); }
/* Valeur */
.vl-top { display:flex; justify-content:space-between; align-items:flex-end; margin-bottom:12px; } .vl-top small { display:block; font-size:0.82em; color:var(--mm-muted); }
.vl-top b { font-family:var(--font-serif); font-size:1.9em; line-height:1.15; font-weight:600; color:var(--mm-text); } .vl-gain { text-align:right; } .vl-gain b { font-size:1.3em; color:#2E9E6B; } .vl-gain i { font-style:normal; margin-left:6px; font-size:0.9em; color:#2E9E6B; } .vl-gain--down b, .vl-gain--down i { color:var(--mm-red); }
.vl-leg { display:flex; gap:18px; font-size:0.84em; color:var(--mm-text); } .vl-leg i { display:inline-block; width:16px; height:3px; border-radius:2px; margin-right:6px; vertical-align:middle; background:#B23A48; } .vl-leg .k2 { background:none; border-top:3px dashed #C9A84C; height:0; }
.vl-chart { position:relative; margin-top:6px; touch-action:pan-y; } .vl-chart svg { display:block; overflow:visible; } .vl-chart text { font-size:11px; fill:var(--mm-muted); font-family:var(--font-sans); }
.vg { stroke:var(--mm-border); } .va { fill:#2E9E6B; opacity:0.16; } .vv { fill:none; stroke:#B23A48; stroke-width:2.5; stroke-linejoin:round; } .vc { fill:none; stroke:#C9A84C; stroke-width:2; stroke-dasharray:5 4; } .pv0 { fill:#B23A48; } .pc { fill:#C9A84C; } .vt line { stroke:var(--mm-muted); stroke-dasharray:2 3; }
.vtip { position:absolute; top:4px; width:128px; padding:7px 9px; border-radius:8px; background:var(--mm-bg1); border:1px solid var(--mm-border); color:var(--mm-text); font-size:0.78em; line-height:1.45; pointer-events:none; box-shadow:0 4px 14px rgba(0,0,0,0.25); }
.vtip[hidden] { display:none; } .vl-cost { margin-left:auto; padding-right:10px; font-size:0.86em; color:var(--mm-muted); }
.acc-hint { font-size:0.82em; color:var(--mm-muted); margin-bottom:12px; line-height:1.4; }
/* Grand écran uniquement (le mobile garde ses tailles d'origine, non testées) :
   textes explicatifs des popups un peu plus lisibles, largeurs non figées. */
@media (min-width: 800px) {
  /* Les contrôles de formulaire n'héritent PAS de la police par défaut (UA ~13px
     système) → boutons/champs plus petits que le texte voisin. Reset à spécificité
     NULLE (:where) : toute taille explicite posée par une classe garde la priorité. */
  :where(.mm-overlay) :where(button, input, select, textarea) { font-family:inherit; font-size:inherit; }
  .mm-overlay .acc-hint, .mm-overlay .occ-hint { font-size:0.92em; line-height:1.45; }
  .mm-overlay .mm-hint { font-size:0.9em; line-height:1.45; }
  .mm-overlay .mm-photo-hint { font-size:0.9em; }
  .mm-box      { width:clamp(34rem, 60vw, 60rem); max-width:none; }
  .mm-box-wide { width:min(90vw, 80rem); max-width:none; }
  /* Étiquette générée sur la fiche : suit la police de la modale (px figés sur mobile) */
  .mm-detail-label { font-size:0.79em; max-width:11.8em; }
}
.acc-approx { font-size:0.76em; color:var(--mm-muted); font-style:italic; margin-top:10px; }
.acc-list { margin-top:6px; }
.ap-wine { cursor:pointer; }
/* Accords */
.acc-selects { display:flex; flex-direction:column; gap:8px; }
.acc-sel { width:100%; }
.acc-empty { text-align:center; padding:20px 8px; color:var(--mm-muted); font-style:italic; font-size:0.85em; }
.acc-badge {
  font-size:0.66em; font-weight:700; padding:2px 7px; border-radius:10px;
  background:var(--mm-bg3); color:var(--mm-text); white-space:nowrap;
}
.acc-badge.acc-top { background:#C9A84C; color:#1a1206; }
.acc-badge.acc-ok  { background:#3a6b4a; color:#fff; }
.acc-badge.acc-low { background:var(--mm-bg2); color:var(--mm-muted); }
/* Recherche libre + IA */
.acc-searchwrap { display:flex; gap:8px; margin-bottom:10px; }
.acc-search { flex:1; }
.acc-go {
  padding:0 16px; border-radius:10px; border:none; background:var(--mm-accent);
  color:#fff; font-size:0.86em; font-weight:600; cursor:pointer; white-space:nowrap;
}
.acc-go:hover { filter:brightness(1.1); }
.acc-or { text-align:center; font-size:0.72em; color:var(--mm-muted); margin:4px 0 10px; letter-spacing:1px; }
.acc-ai-btn {
  display:block; width:100%; margin-top:12px; padding:11px;
  border-radius:10px; border:1px solid #C9A84C; background:transparent;
  color:#C9A84C; font-size:0.86em; font-weight:600; cursor:pointer; transition:all 0.13s;
}
.acc-ai-btn:hover { background:#C9A84C; color:#1a1206; }
.acc-aibadge { font-size:0.78em; color:#C9A84C; font-weight:600; margin-bottom:10px; }
.acc-reason { font-size:0.74em; color:var(--mm-muted); font-style:italic; margin:-4px 0 8px 4px; line-height:1.35; }
.acc-loading { display:flex; align-items:center; gap:10px; justify-content:center; padding:24px 8px; color:var(--mm-muted); font-size:0.86em; }
/* Fenêtre Options */
.mm-opt-list { display:flex; flex-direction:column; gap:10px; }
.mm-opt-item {
  box-sizing:border-box; /* explicite : la tuile Repères 3D est une <div>, pas un <button> */
  display:flex; align-items:center; gap:13px; width:100%; text-align:left;
  padding:13px 14px; border-radius:12px; border:1px solid var(--mm-border);
  background:var(--mm-bg2); color:var(--mm-text); cursor:pointer; transition:border-color 0.13s;
}
.mm-opt-item:hover { border-color:var(--mm-accent); }
.mm-opt-static { cursor:default; flex-direction:column; align-items:stretch; gap:11px; }
.mm-opt-static:hover { border-color:var(--mm-border); }
/* v7.0.2 : espacement des clayettes — sous le sélecteur de vue, visible en 3D */
.opt-gap { padding-top:10px; border-top:1px dashed #5a2a33; }
.opt-gap--hidden { display:none; }
.opt-gap-head { display:flex; justify-content:space-between; align-items:baseline; margin-bottom:6px; font-size:0.84em; color:var(--mm-text); }
.opt-gap-head b { color:var(--mm-red); font-variant-numeric:tabular-nums; }
.opt-gap input[type="range"] { width:100%; accent-color:#7B1D2E; }
.opt-anim-head { margin-top:14px; }
.opt-gap-hint { display:block; margin-top:5px; font-size:0.68em; color:var(--mm-muted); }
.mm-opt-row { display:flex; align-items:center; gap:13px; min-width:0; }
.mm-opt-tokens { font-size:0.72em; color:var(--mm-muted); text-align:center; padding:2px 4px 0; font-variant-numeric:tabular-nums; }
/* Profil aromatique (fiche du vin) */
/* v7.0.1 : seg3 GÉNÉRIQUE dans toute fenêtre — les sélecteurs « Un plat /
   Menu complet » et « Conseil d'achat / Opportunité » n'avaient aucun style
   propre dans les modales (le CSS de la carte ne s'y applique pas) et
   n'étaient donc pas au format des autres boutons. */
.mm-body .seg3 { display:flex; width:100%; border:1px solid var(--mm-border); border-radius:10px; overflow:hidden; background:var(--mm-bg2); box-sizing:border-box; }
.mm-body .seg3-btn {
  flex:1; min-width:0; display:flex; align-items:center; justify-content:center; gap:6px;
  padding:11px 4px; border:none; border-right:1px solid var(--mm-border);
  background:transparent; color:var(--mm-muted); font-size:0.84em; cursor:pointer; transition:all 0.13s;
}
.mm-body .seg3-btn:last-child { border-right:none; }
.mm-body .seg3-btn:hover { color:var(--mm-text); }
.mm-body .seg3-btn.active { background:var(--mm-accent); color:#fff; font-weight:600; }
.mm-body .seg3-lbl { font-size:0.92em; }
/* Sous-menus (choix de mode DANS une page) : teinte rouge Millésime distinctive (v7.0.2) */
.mm-body .seg3--sub { border-color:#5a2a33; background:rgba(123,29,46,0.10); }
.mm-body .seg3--sub .seg3-btn { border-right-color:#5a2a33; }
.mm-body .seg3--sub .seg3-btn.active { background:#7B1D2E; }
/* ── Menus déroulants du référentiel (v7.1.10) ── */
/* La flèche est le repère visuel qui manquait en 7.1.9 : elle signale
   immédiatement qu'une liste existe, sans avoir à deviner qu'il faut taper. */
select.mm-pick {
  appearance:none; -webkit-appearance:none;
  background-image:linear-gradient(45deg,transparent 50%,var(--mm-muted) 50%),
                   linear-gradient(135deg,var(--mm-muted) 50%,transparent 50%);
  background-position:calc(100% - 17px) 50%, calc(100% - 12px) 50%;
  background-size:5px 5px, 5px 5px;
  background-repeat:no-repeat;
  padding-right:32px; cursor:pointer;
}
select.mm-pick:focus { border-color:var(--mm-red); }
.mm-pick-free { font-style:italic; }
/* ── Vérification des contradictions IA (v7.1.9) ── */
.cf-overlay {
  position:fixed; inset:0; z-index:60; display:flex; align-items:center; justify-content:center;
  background:rgba(0,0,0,0.62); padding:14px; animation:mm-fade 0.15s ease;
}
.cf-box { width:100%; max-width:440px; max-height:88vh; display:flex; flex-direction:column;
  border-radius:16px; border:1px solid var(--mm-border); }
.cf-intro { font-size:0.87em; line-height:1.6; margin-bottom:12px; }
.cf-ok { font-size:0.79em; color:#8c8; background:rgba(46,92,59,0.15);
  border-radius:8px; padding:8px 11px; margin-bottom:13px; line-height:1.5; }
.cf-row { border:1px solid var(--mm-border); border-radius:11px; padding:11px;
  margin-bottom:11px; background:var(--mm-bg2); }
.cf-lbl { font-size:0.74em; color:var(--mm-muted); text-transform:uppercase;
  letter-spacing:0.7px; margin-bottom:9px; }
.cf-opts { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
.cf-opt { display:flex; flex-direction:column; gap:4px; text-align:left;
  border:1.5px solid var(--mm-border); border-radius:9px; padding:9px;
  background:var(--mm-bg0); color:var(--mm-text); cursor:pointer; font-family:inherit; }
.cf-opt.sel { border-color:var(--mm-accent); background:rgba(123,29,46,0.17); }
.cf-t { font-size:0.66em; color:var(--mm-muted); text-transform:uppercase; letter-spacing:0.5px; }
.cf-v { font-size:0.93em; line-height:1.35; word-break:break-word; }
.cf-flag { font-size:0.71em; color:#d98; margin-top:7px; line-height:1.45; }
/* ── Retrait ciblé / groupé d'une bouteille ── */
.rp-toolbar { display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:8px; }
.rp-toggle-btn {
  background:var(--mm-bg2); border:1px solid var(--mm-border); border-radius:7px;
  color:var(--mm-text); font-size:0.78em; font-weight:600; padding:5px 10px; cursor:pointer;
}
.rp-toggle-btn:hover { border-color:var(--mm-accent); }
.rp-count { font-size:0.78em; color:var(--mm-muted); font-weight:600; }
.rp-list { display:flex; flex-direction:column; gap:7px; }
.rp-list--compact { max-height:190px; overflow-y:auto; padding-right:2px; }
.rp-item {
  display:flex; align-items:center; gap:10px; width:100%; padding:13px 14px;
  background:var(--mm-bg2); border:1px solid var(--mm-border); border-radius:10px;
  color:var(--mm-text); font-size:0.92em; cursor:pointer; text-align:left; transition:all 0.13s;
}
.rp-item:hover { border-color:#8c0a0a; background:rgba(140,10,10,0.14); }
.rp-check-item { padding:10px 12px; }
.rp-check-item:hover { border-color:var(--mm-accent); background:var(--mm-bg2); }
.rp-check-item.checked { border-color:#C9A84C; background:rgba(201,168,76,0.14); }
.rp-cb, .rel-cb { width:17px; height:17px; accent-color:#C9A84C; cursor:pointer; flex-shrink:0; }
.rp-loc { font-weight:600; }
.rp-meta { color:var(--mm-muted); font-size:0.82em; margin-left:auto; text-align:right; }
.rel-list { display:flex; flex-direction:column; gap:6px; max-height:195px; overflow-y:auto; padding-right:2px; }
.rel-item {
  display:flex; align-items:center; gap:9px; padding:8px 10px;
  background:var(--mm-bg2); border:1px solid var(--mm-border); border-radius:9px;
}
.rel-item-info { flex:1; min-width:0; }
.rel-item-name { font-size:0.9em; font-weight:600; color:var(--mm-text); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.rel-item-sub { font-size:0.76em; color:var(--mm-muted); }
.rel-item-drop {
  background:none; border:none; color:var(--mm-muted); cursor:pointer;
  font-size:0.95em; padding:4px 6px; flex-shrink:0;
}
.rel-item-drop:hover { color:#ff6b6b; }
.rel-price-hint { font-size:0.76em; color:var(--mm-muted); margin-top:4px; min-height:1.1em; }
/* Filtres du Profil de garde (v7.0.1) */
.apo-filters { display:flex; gap:8px; margin-bottom:12px; }
.ico-choices { display:flex; gap:8px; }
.ico-choice {
  position:relative; flex:1; min-width:0; display:flex; flex-direction:column; align-items:center; gap:6px;
  padding:13px 4px 9px; border:1.5px solid var(--mm-border); border-radius:11px;
  background:var(--mm-bg2); color:var(--mm-text); cursor:pointer; transition:all 0.13s;
}
.ico-choice:hover { border-color:#7B1D2E; }
.ico-choice.sel { border-color:#7B1D2E; background:rgba(123,29,46,0.16); }
.ico-choice .ico-check { position:absolute; top:4px; right:7px; color:var(--mm-red); font-size:0.72em; visibility:hidden; }
.ico-choice.sel .ico-check { visibility:visible; }
.ico-lbl { font-size:0.68em; color:var(--mm-muted); }
/* ── Glossaires ℹ️ (v7.1.0) ── */
.gl-info {
  display:inline-flex; align-items:center; justify-content:center; width:18px; height:18px;
  margin-left:6px; border-radius:50%; border:1px solid var(--mm-muted); background:transparent;
  color:var(--mm-muted); font-size:0.68em; font-style:italic; font-family:serif; cursor:pointer; vertical-align:middle;
}
.gl-info.on { border-color:#7B1D2E; background:#7B1D2E; color:#fff; }
.gl-panel { background:var(--mm-bg0); border:1px solid #5a2a33; border-radius:9px; padding:8px 11px; margin:6px 0 10px; }
.gl-row { font-size:0.74em; line-height:1.55; color:var(--mm-muted); margin:3px 0; }
.gl-row b { color:var(--mm-text); }
/* ── Structure en bouche (v7.1.0) ── */
.st-row { display:flex; align-items:center; gap:9px; margin:7px 0; }
.st-lbl { flex:0 0 82px; font-size:0.8em; color:var(--mm-text); text-align:right; }
.st-trk { flex:1; height:9px; background:var(--mm-border); border-radius:5px; overflow:hidden; opacity:0.9; }
.st-fil { height:100%; border-radius:5px; }
.st-val { flex:0 0 26px; font-size:0.72em; color:var(--mm-muted); font-variant-numeric:tabular-nums; }
/* ── Chips « Envie de… » : classe autonome (v7.1.0, ex .occ-btn) ── */
.envie-grp { font-size:0.8em; color:var(--mm-muted); letter-spacing:0.3px; margin:12px 0 7px; display:flex; align-items:center; }
.envie-chip {
  border:1px solid var(--mm-border); border-radius:17px; padding:7px 13px;
  background:var(--mm-bg2); color:var(--mm-muted); font-size:0.82em; cursor:pointer; transition:all 0.13s;
}
.envie-chip:hover { border-color:#7B1D2E; color:var(--mm-text); }
.envie-chip.active { background:#7B1D2E; border-color:#7B1D2E; color:#fff; }
.apo-fsel { flex:1; min-width:0; }
/* Envie de… (v7.0.1) */
.envie-chips { display:flex; flex-wrap:wrap; gap:8px; margin-bottom:12px; }
.envie-color { margin-bottom:12px; }
/* v7.0.2 : boutons d'action PLEINE LARGEUR harmonisés (Envie de…, Choisir dans
   ma cave, audits Sommelier) — même gabarit partout : 42 px, rayon 10, rouge
   Millésime, contenu centré */
.envie-go, .acc-menu-go {
  width:100%; height:42px; display:flex; align-items:center; justify-content:center;
  gap:7px; background:#7B1D2E; font-size:0.92em; border-radius:10px;
}
.envie-go:hover { filter:brightness(1.1); }
.envie-card { border:1px solid #5a2a33; border-radius:12px; background:rgba(123,29,46,0.08); padding:12px 14px; margin-top:12px; }
.envie-card-head { display:flex; align-items:center; gap:7px; flex-wrap:wrap; font-size:1.02em; }
.envie-price { margin-left:auto; font-weight:800; color:#d8b25c; font-size:1.08em; white-space:nowrap; }
.envie-card-meta { font-size:0.78em; color:var(--mm-muted); margin:5px 0 8px; }
.envie-card-line { font-size:0.86em; color:var(--mm-text); margin:4px 0; line-height:1.4; }
.envie-card .envie-locate { margin-top:8px; }
/* Barre de consommation IA quotidienne (v7.0.1) */
.mm-tokbar-label { font-size:0.78em; color:var(--mm-text); margin-bottom:5px; text-align:left; }
.mm-tokbar-track { position:relative; height:14px; background:var(--mm-bg0); border:1px solid var(--mm-border); border-radius:7px; overflow:hidden; }
.mm-tokbar-fill { height:100%; background:linear-gradient(90deg,#2E5C3B,#3f7a50); border-radius:7px; transition:width 0.4s ease; }
.mm-tokbar-fill--warn { background:linear-gradient(90deg,#7B1D2E,#A8323F); }
.mm-tokbar-pct { position:absolute; inset:0; display:flex; align-items:center; justify-content:center; font-size:0.68em; font-weight:700; color:#fff; text-shadow:0 1px 2px rgba(0,0,0,0.7); }
.mm-tokbar-hint { font-size:0.64em; color:var(--mm-muted); margin-top:4px; line-height:1.35; text-align:left; }
.aroma-box { border:1px solid var(--mm-border); border-radius:10px; background:var(--mm-bg2); margin:10px 0; overflow:hidden; }
.aroma-summary { cursor:pointer; padding:9px 12px; font-weight:600; color:var(--mm-text); font-size:0.88em; list-style:none; user-select:none; }
.aroma-summary::-webkit-details-marker { display:none; }
.aroma-summary::before { content:"▸ "; color:#d8b25c; transition:transform 0.15s; display:inline-block; }
.aroma-box[open] .aroma-summary::before { transform:rotate(90deg); }
/* v7.0.1 : profil toujours visible — titre statique, sans chevron */
.aroma-summary--static { cursor:default; }
.aroma-summary--static::before { content:""; }
.aroma-body { padding:2px 10px 10px; }
.aroma-svg { display:block; width:100%; max-width:420px; margin:0 auto; }
.aroma-legend { font-size:0.66em; color:var(--mm-muted); text-align:center; margin-top:5px; line-height:1.35; }
/* Accords v7 : modes + menu complet */
.acc-mode, .som-mode { margin-bottom:12px; }
.som-pane[hidden] { display:none; }
/* Deuxième niveau de la fenêtre Sommelier : onglets soulignés, pour ne pas empiler trois rangées de boutons */
.som-mode .seg3-btn:not(.active) { color:color-mix(in srgb, var(--mm-text) 78%, transparent); }
.som-pane .sub-tabs { gap:0; border-bottom:1px solid var(--mm-border); }
.som-pane .sub-tab { border:0; border-radius:0; background:none; min-height:44px; color:color-mix(in srgb, var(--mm-text) 72%, transparent); box-shadow:inset 0 0 0 transparent; }
.som-pane .sub-tab.active { background:none; color:var(--mm-text); box-shadow:inset 0 -2px 0 #C9A84C; }
.acc-ai-hint { display:flex; align-items:center; gap:8px; padding:9px 4px 2px; color:var(--mm-muted); font-size:0.8em; }
.acc-menu-fields { display:flex; flex-direction:column; gap:4px; margin-bottom:10px; }
.acc-menu-lbl { font-size:0.72em; color:var(--mm-muted); font-weight:600; margin-top:6px; }
.acc-menu-go { margin-bottom:10px; }
.menu-choice { border:1px solid var(--mm-border); border-radius:10px; background:var(--mm-bg2); padding:10px 12px; margin-bottom:8px; }
.menu-choice-head { display:flex; align-items:center; gap:7px; flex-wrap:wrap; font-size:0.92em; }
.menu-choice-head i { color:var(--mm-muted); font-style:normal; }
.menu-covers { margin-left:auto; font-size:0.72em; color:#d8b25c; border:1px solid #d8b25c55; border-radius:6px; padding:1px 6px; white-space:nowrap; }
.menu-choice-reason { font-size:0.8em; color:var(--mm-muted); margin:6px 0; line-height:1.4; }
.menu-locate { font-size:0.78em; padding:6px 10px; }
.menu-service, .menu-note { font-size:0.8em; color:var(--mm-text); background:var(--mm-bg2); border:1px dashed var(--mm-border); border-radius:8px; padding:8px 10px; margin-top:6px; line-height:1.45; }
/* Sommelier */
.som-fields { display:flex; flex-direction:column; gap:4px; margin-bottom:10px; }
.som-balance { font-size:0.84em; color:var(--mm-text); background:var(--mm-bg2); border:1px solid var(--mm-border); border-radius:10px; padding:9px 11px; margin-bottom:9px; line-height:1.45; }
.som-rank { color:var(--mm-muted); font-weight:700; }
.som-sug-meta { display:flex; flex-wrap:wrap; gap:5px 12px; font-size:0.74em; color:var(--mm-muted); margin-top:5px; }
.som-verdict { font-size:0.95em; padding:10px 12px; border-radius:10px; border:1px solid var(--mm-border); background:var(--mm-bg2); margin-bottom:9px; }
.som-verdict--ok  { border-color:#2E5C3B; }
.som-verdict--mid { border-color:#b8860b; }
.som-verdict--no  { border-color:var(--mm-accent); }
.som-opp-rows { display:flex; flex-direction:column; gap:7px; }
.som-opp-row { font-size:0.82em; color:var(--mm-text); line-height:1.45; }
.som-opp-row small { color:var(--mm-muted); }
/* Fenêtre Gérer les caves */
.mm-cave-list { display:flex; flex-direction:column; gap:10px; }
.mm-cave-row {
  display:grid; grid-template-columns:1fr auto auto auto; align-items:center; gap:8px;
  padding:10px 12px; border:1px solid var(--mm-border); border-radius:12px; background:var(--mm-bg2);
}
.mm-cave-row .mm-cave-name { min-width:0; }
.mm-cave-meta { font-size:0.74em; color:var(--mm-muted); white-space:nowrap; }
.mm-cave-btn { background:none; border:1px solid var(--mm-border); border-radius:8px; padding:6px 8px; cursor:pointer; font-size:1em; transition:border-color 0.13s; }
.mm-cave-btn:hover { border-color:var(--mm-accent); }
.mm-cave-btn--off { opacity:0.3; cursor:not-allowed; }
.mm-opt-version { text-align:center; font-size:0.72em; color:var(--mm-muted); margin-top:10px; letter-spacing:0.03em; }
/* Options › Casiers (v7.6.1) */
.mm-rk-list { display:flex; flex-direction:column; gap:14px; }
.mm-rk-cave { display:flex; flex-direction:column; gap:8px; }
.mm-rk-cave-name { font-size:0.8em; font-weight:600; color:var(--mm-muted); letter-spacing:0.02em; }
.mm-rk-cave-name small { font-weight:400; }
.mm-rk-row {
  display:grid; grid-template-columns:auto 1fr auto auto auto; align-items:center; gap:8px;
  padding:9px 10px; border:1px solid var(--mm-border); border-radius:12px; background:var(--mm-bg2);
}
.mm-rk-pos {
  width:24px; height:24px; border-radius:50%; display:flex; align-items:center; justify-content:center;
  font-size:0.74em; font-weight:700; color:var(--mm-red); border:1px solid var(--mm-red);
}
.mm-rk-txt { display:flex; flex-direction:column; gap:2px; min-width:0; }
.mm-rk-txt b { font-size:0.9em; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.mm-rk-txt small { font-size:0.72em; color:var(--mm-muted); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.mm-rk-btn {
  min-width:36px; min-height:36px; background:none; border:1px solid var(--mm-border); border-radius:8px;
  cursor:pointer; font-size:0.9em; color:var(--mm-text); transition:border-color 0.13s;
}
.mm-rk-btn:hover:not(:disabled) { border-color:var(--mm-accent); }
.mm-rk-btn:disabled { opacity:0.25; cursor:default; }
.mm-rk-empty { font-size:0.8em; color:var(--mm-muted); font-style:italic; padding:6px 2px; }
.mm-geo-warn {
  margin:-4px 0 14px; padding:9px 11px; border-radius:10px; font-size:0.8em; line-height:1.45;
  background:rgba(214,150,40,0.12); border:1px solid rgba(214,150,40,0.55); color:var(--mm-text);
}
.mm-opt-emoji { font-size:1.35em; flex-shrink:0; }
.mm-opt-txt { display:flex; flex-direction:column; gap:2px; min-width:0; flex:1; }
.mm-opt-txt b { font-size:0.92em; }
.mm-opt-txt small { font-size:0.74em; color:var(--mm-muted); line-height:1.3; }
.mm-opt-list .seg3 { display:flex; width:100%; border:1px solid var(--mm-border); border-radius:10px; overflow:hidden; background:var(--mm-bg2); }
.mm-opt-list .seg3-btn {
  flex:1; display:flex; align-items:center; justify-content:center; gap:6px;
  padding:11px 4px; border:none; border-right:1px solid var(--mm-border);
  background:transparent; color:var(--mm-muted); font-size:0.84em; cursor:pointer; transition:all 0.13s;
}
.mm-opt-list .seg3-btn:last-child { border-right:none; }
.mm-opt-list .seg3-btn:hover { color:var(--mm-text); }
.mm-opt-list .seg3-btn.active { background:var(--mm-accent); color:#fff; font-weight:600; }
.mm-opt-list .seg3-lbl { font-size:0.92em; }
/* Description sous les menus (disposition, orientation) : petit, gris clair, italique */
.mm-hint { font-size:0.74em; font-style:italic; color:color-mix(in srgb, var(--primary-text-color, #EDE0CC) 78%, var(--card-background-color, #111)); margin-top:7px; line-height:1.4; }
.mm-header {
  display:flex; align-items:center; justify-content:space-between;
  padding:16px 20px 12px; border-bottom:1px solid var(--mm-border);
  flex-shrink:0; background:var(--mm-bg1); z-index:2;
}
.mm-title { font-family:var(--font-serif); font-size:1.23em; color:var(--mm-text); }
.mm-close { background:none; border:none; color:var(--mm-muted); cursor:pointer; font-size:1.38em; padding:0 4px; transition:color 0.15s; }
.mm-close:hover { color:var(--mm-text); }
.mm-body  { padding:16px 20px; flex:1; overflow-y:auto; -webkit-overflow-scrolling:touch; }
.mm-footer {
  padding:12px 20px; border-top:1px solid var(--mm-border);
  display:flex; gap:8px; justify-content:flex-end; align-items:center;
  flex-shrink:0; background:var(--mm-bg1);
}
.mm-field  { margin-bottom:12px; }
.mm-label  { display:block; font-size:0.77em; text-transform:uppercase; letter-spacing:1px; color:var(--mm-red); margin-bottom:4px; }
.mm-input  {
  width:100%; padding:9px 11px;
  background:var(--mm-bg0); border:1px solid var(--mm-border); border-radius:8px;
  color:var(--mm-text); font-family:var(--font-sans); font-size:1em;
  outline:none; transition:border-color 0.15s; box-sizing:border-box;
}
.mm-input:focus { border-color:var(--mm-red); box-shadow:0 0 0 2px rgba(178,58,72,0.1); }
.mm-input option { background:var(--mm-bg1); }
.mm-textarea { min-height:66px; resize:vertical; }
/* Coup de cœur : étoile jaune pleine si actif, contour gris sinon */
.mm-fav {
  width:100%; min-height:38px; padding:0;
  background:var(--mm-bg0); border:1px solid var(--mm-border); border-radius:8px;
  color:var(--mm-muted,#888); font-size:1.45em; line-height:1; cursor:pointer;
  transition:all 0.15s;
}
.mm-fav:hover { border-color:#F5C518; color:#F5C518; }
.mm-fav.on { color:#F5C518; border-color:#F5C518; background:rgba(245,197,24,0.08); }
.mm-row { display:grid; grid-template-columns:1fr 1fr; gap:10px; }

.mm-btn { padding:10px 18px; border-radius:8px; border:none; font-family:var(--font-sans); font-size:1em; font-weight:600; cursor:pointer; transition:all 0.15s; }
.mm-btn-primary { background:var(--mm-wine); color:#fff; }
.mm-btn-primary:hover { background:var(--mm-red-h); transform:translateY(-1px); }
.mm-btn-ghost { background:var(--mm-bg3); color:var(--mm-text); border:1px solid var(--mm-border); }
.mm-btn-ghost:hover { background:var(--mm-bg2); }
.mm-btn-danger { background:rgba(140,10,10,0.3); color:#ff6b6b; border:1px solid rgba(140,10,10,0.4); }
.mm-btn-danger:hover { background:rgba(140,10,10,0.55); }

/* Bloc recherche */
.mm-search-block { margin-bottom:14px; }
.mm-search-row   { display:flex; gap:8px; align-items:center; }
.mm-search-wrap  { position:relative; display:flex; align-items:center; flex:1; }
.mm-search-icon  { position:absolute; left:11px; font-size:1em; pointer-events:none; }
.mm-search-input { padding-left:32px !important; }

/* Bouton photo */
.mm-btn-photo {
  flex-shrink:0; width:40px; height:40px; border-radius:8px;
  background:var(--mm-bg3); border:1px solid var(--mm-border); cursor:pointer;
  font-size:1.38em; display:flex; align-items:center; justify-content:center;
  transition:all 0.15s;
}
.mm-btn-photo:hover { background:var(--mm-bg2); border-color:rgba(178,58,72,0.27); }

/* Spinner */
.mm-spinner {
  display:inline-block; width:12px; height:12px;
  border:2px solid var(--mm-border); border-top-color:var(--mm-red);
  border-radius:50%; animation:mm-spin 0.7s linear infinite;
  vertical-align:middle; margin-right:6px;
}

/* Résultats */
.mm-viv-results {
  background:var(--mm-bg0); border:1px solid var(--mm-border); border-top:none;
  border-radius:0 0 8px 8px;
  display:none; max-height:220px; overflow-y:auto;
}
.mm-viv-item {
  display:flex; align-items:flex-start; gap:9px;
  padding:10px 12px; cursor:pointer;
  border-bottom:1px solid var(--mm-bg2); transition:background 0.12s;
}
.mm-viv-item:hover { background:var(--mm-bg2); }
.mm-viv-item:last-child { border-bottom:none; }
.mm-viv-name { font-size:1em; color:var(--mm-text); font-weight:500; }
.mm-viv-sub  { font-size:0.77em; color:var(--mm-muted); margin-top:2px; }
.mm-viv-notes { font-size:0.77em; color:var(--mm-muted); margin-top:3px; font-style:italic; line-height:1.4; }
.mm-viv-loading { padding:12px; font-size:0.92em; color:var(--mm-muted); text-align:center; display:flex; align-items:center; justify-content:center; gap:6px; }

/* Bannière erreur/info sous la recherche */
.mm-search-banner {
  font-size:0.85em; line-height:1.5; border-radius:6px;
  padding:8px 10px; margin-top:6px;
}
.mm-search-banner--error   { background:#200808; color:#ff9090; border:1px solid #401010; }
.mm-search-banner--warning { background:#1E1400; color:#ffcc70; border:1px solid #402800; }
.mm-search-banner--info    { background:#080E18; color:#80b4e8; border:1px solid #102030; }

/* Photo */
.mm-photo-loading { text-align:center; padding:10px 0; }
.mm-photo-error {
  font-size:0.92em; color:#ff9090; background:#200808;
  border:1px solid #401010; border-radius:8px;
  padding:10px 12px; margin-bottom:10px; text-align:center;
}

/* Sélecteur de slot */
.sp-picker { margin-top:6px; }
.sp-grid {
  display:grid; gap:5px;
  margin-bottom:6px;
  justify-content:start;
}
/* v7.3.2 — Les fenêtres s'élargissant sur grand écran (PR #18), des pastilles
   en 1fr devenaient démesurées : ~180 px de diamètre sur une fenêtre de 960 px.
   On plafonne la PISTE de la grille, ce qui respecte le nombre de colonnes du
   casier. Sans cette variable, la valeur reste 1fr : le mobile est inchangé. */
@media (min-width: 800px) { .sp-grid { --sp-track:4.75rem; } }
.sp-dot {
  aspect-ratio:1; border-radius:50%;
  background:var(--sp-c, var(--mm-bg3, #2a2a2a));
  border:1px solid var(--mm-border, #444);
  transition:transform .12s, box-shadow .12s;
}
.sp-free { cursor:pointer; }
.sp-free:hover { transform:scale(1.15); border-color:var(--mm-muted, #888); }
.sp-sel {
  background:var(--sp-c, #a78bfa) !important;
  border-color:#a78bfa;
  box-shadow:0 0 0 2px #a78bfa55;
}
.sp-taken {
  background:var(--sp-c, var(--mm-bg3, #555)) !important;
  opacity:0.75;
  cursor:not-allowed;
}
.sp-label { font-size:0.77em; color:var(--mm-muted); }

/* v7.3.2 — Le bouton « Identifier avec mes infos » (ajouté en 7.1.9) et son
   texte d'aide n'ont JAMAIS eu de règle CSS : le bouton s'affichait en contrôle
   natif du navigateur (fond gris clair, texte noir) au milieu d'une fenêtre
   sombre, et l'aide en texte brut. Mis au niveau des autres boutons de l'appli. */
.mm-btn-identify {
  display:inline-flex; align-items:center; gap:6px;
  margin-top:8px; padding:9px 14px;
  background:var(--mm-bg3); color:var(--mm-text);
  border:1px solid var(--mm-border); border-radius:8px;
  font-family:var(--font-sans); font-size:0.92em; font-weight:600;
  cursor:pointer; transition:all 0.15s;
}
.mm-btn-identify:hover:not(:disabled) {
  background:var(--mm-bg2); border-color:var(--mm-accent);
  transform:translateY(-1px);
}
.mm-btn-identify:disabled { opacity:0.5; cursor:not-allowed; transform:none; }
.mm-idhint {
  margin-top:6px; font-size:0.84em; line-height:1.45; color:var(--mm-muted);
}

/* Badges d'emplacement (fiche détail + recherche) */
.mm-slot-badges {
  display:flex; flex-wrap:wrap; gap:4px; align-items:center;
  font-size:var(--fs-base, 13px);
}
.mm-slot-badge {
  background:var(--mm-bg2); border:1px solid var(--mm-border); border-radius:6px;
  padding:2px 7px; font-size:0.77em; white-space:nowrap; color:var(--mm-text);
}
.mm-slot-badge--edit { cursor:pointer; }
.mm-slot-badge--edit:hover { border-color:var(--mm-gold,#C9A84C); color:var(--mm-gold,#C9A84C); }

/* Détail */
.mm-detail-hero  { text-align:center; margin-bottom:18px; }
.mm-detail-name  { font-family:var(--font-serif); font-size:1.54em; color:var(--mm-text); margin-bottom:4px; }
.mm-detail-sub   { font-size:0.92em; color:var(--mm-muted); }
/* Photo de la bouteille — bandeau en haut de la fiche */
.mm-detail-photo {
  margin:0 auto 18px; max-width:200px; border-radius:14px; overflow:hidden;
  background:linear-gradient(180deg,#241b16,#15100d);
  box-shadow:0 6px 22px rgba(0,0,0,0.55); border:1px solid #2E2620;
}
.mm-detail-photo img { display:block; width:100%; max-height:340px; object-fit:contain; }
/* Étiquette générée sur la fiche (grand format) */
.mm-detail-label { max-width:165px; margin:0 auto 16px; font-size:11px; }
/* Bloc photo dans le formulaire */
.mm-photo-box { display:flex; gap:12px; align-items:center; margin-bottom:8px; }
.mm-photo-thumb {
  width:64px; height:64px; flex-shrink:0; border-radius:10px; overflow:hidden;
  background:var(--mm-bg2); border:1px solid var(--mm-border);
  display:flex; align-items:center; justify-content:center;
}
.mm-photo-thumb img { width:100%; height:100%; object-fit:cover; }
.mm-photo-thumb.empty { border-style:dashed; }
.mm-photo-ph { font-size:0.62em; color:var(--mm-muted); text-align:center; padding:4px; }
.mm-photo-actions { display:flex; flex-wrap:wrap; gap:6px; }
.mm-photo-btn {
  padding:8px 12px; border-radius:8px; border:1px solid var(--mm-border);
  background:var(--mm-bg2); color:var(--mm-text); font-size:0.82em; cursor:pointer;
  white-space:nowrap; transition:border-color 0.13s;
}
.mm-photo-btn:hover { border-color:var(--mm-accent); }
.mm-photo-btn-rm { color:#E06B6B; }
/* Choix appareil photo / galerie pour le scan d'étiquette (mobile) */
.mm-scan-choice { display:flex; gap:8px; margin:8px 0 4px; }
.mm-scan-btn {
  flex:1; padding:10px 8px; border-radius:9px; border:1px solid var(--mm-border);
  background:var(--mm-bg2); color:var(--mm-text); font-size:0.84em; font-weight:600;
  cursor:pointer; transition:border-color 0.13s;
}
.mm-scan-btn:hover { border-color:var(--mm-accent); }
.mm-photo-url { margin-top:4px; font-size:0.84em; }
.mm-photo-hint { font-size:0.72em; color:var(--mm-muted); margin-top:5px; line-height:1.35; }
.hidden { display:none !important; }
.mm-vivino-link  { display:inline-block; margin-top:8px; color:var(--mm-red); font-size:0.85em; text-decoration:none; border:1px solid rgba(178,58,72,0.3); padding:3px 10px; border-radius:20px; }
.mm-detail-grid  { display:grid; grid-template-columns:1fr 1fr; gap:7px; margin-bottom:10px; }
.mm-drow         { background:var(--mm-bg2); border-radius:8px; padding:9px 11px; border:1px solid var(--mm-border); }
.mm-drow-label   { display:block; font-size:0.69em; text-transform:uppercase; letter-spacing:1px; color:var(--mm-muted); margin-bottom:2px; }
.mm-drow-value   { font-size:1em; color:var(--mm-text); font-weight:500; }
.mm-notes        { font-size:0.92em; color:var(--mm-muted); background:var(--mm-bg2); padding:10px 12px; border-radius:8px; border-left:2px solid var(--mm-red); line-height:1.55; margin-bottom:6px; }
.mm-notes--empty { font-style:italic; opacity:0.55; border-left-color:var(--mm-border); }
.mm-tasting      { border-left-color:var(--mm-red); font-style:italic; }
.mm-pairing      { border-left-color:#27AE8F; font-style:normal; }

/* ── Footer fiche détail : bouton "J'ai bu" pleine largeur + ligne d'actions ── */
.mm-footer-wrap { flex-direction:column; gap:8px; }
.mm-footer-primary { display:flex; gap:8px; width:100%; }
.mm-footer-primary .mm-btn { flex:1; min-width:0; width:auto; font-size:0.95em; padding:10px 8px; }
.mm-footer-row { display:flex; gap:6px; width:100%; }
.mm-footer-row .mm-btn { flex:1; min-width:0; font-size:0.85em; padding:8px 6px; }
.mm-btn-drink {
  background:linear-gradient(135deg,#7B1D2E,#A02838); color:#F4D5D5;
  border:1px solid #C0394A; font-size:0.95em; padding:9px 16px;
}
.mm-btn-drink:hover { background:linear-gradient(135deg,#8B2030,#B83042); transform:translateY(-1px); }
.mm-btn-drink:disabled { opacity:0.5; cursor:not-allowed; transform:none; }
.mm-btn-later {
  background:var(--mm-bg3,#26211e); color:var(--brass-ink);
  border:1px solid rgba(201,168,76,0.55); font-weight:600;
}
.mm-btn-later:hover:not(:disabled) { border-color:#F0C850; background:rgba(201,168,76,0.16); transform:translateY(-1px); }
.mm-btn-later:disabled { opacity:0.45; cursor:not-allowed; transform:none; }
.mm-btn-release {
  background:linear-gradient(135deg,#8F6B20,#C9982B); color:#181209;
  border:1px solid #D8B25C; font-weight:700;
}
.mm-btn-release:hover:not(:disabled) { filter:brightness(1.08); transform:translateY(-1px); }
.mm-btn-release:disabled, .mm-btn-danger:disabled { opacity:0.42; cursor:not-allowed; transform:none; }

/* ── Sélecteur d'étoiles ── */
.mm-stars { display:flex; gap:6px; font-size:2.3em; line-height:1; cursor:pointer; }
.mm-star { color:var(--mm-muted,#444); transition:color 0.12s, transform 0.12s; user-select:none; }
.mm-star:hover { transform:scale(1.15); }
.mm-star--on { color:#E8B84B; }

/* ── Stats en tête de modale (historique valeur + journal) ── */
.hist-summary { display:flex; gap:8px; margin-bottom:8px; }
.hist-stat { flex:1; display:flex; flex-direction:column; align-items:center;
  padding:8px; background:var(--mm-bg2); border-radius:8px; border:1px solid var(--mm-border); }
.hist-val { font-size:1.23em; font-weight:700; color:var(--mm-text); font-family:var(--font-serif); }
.hist-lbl { font-size:0.69em; color:var(--mm-muted); text-transform:uppercase; letter-spacing:1px; margin-top:2px; }
.hist-table { margin-top:12px; display:flex; flex-direction:column; gap:4px; }
.hist-row { display:flex; align-items:center; padding:5px 8px; background:var(--mm-bg2);
  border-radius:6px; border:1px solid var(--mm-border); font-size:0.85em; }
.hist-date { color:var(--mm-muted); flex:1; }
.hist-bottles { color:var(--mm-muted); margin-right:12px; }
.hist-price { color:var(--mm-text); font-weight:600; font-family:var(--font-serif); }

/* ── Journal de dégustation ── */
.journal-list { display:flex; flex-direction:column; gap:8px; }
.journal-row {
  background:var(--mm-bg2); border:1px solid var(--mm-border); border-radius:10px;
  padding:10px 12px;
}
.journal-row--editable { cursor:pointer; transition:border-color 0.14s, background 0.14s; }
.journal-row--editable:hover { border-color:rgba(201,168,76,0.55); }
.journal-row--pending { border-left:3px solid #C9A84C; }
.journal-filter-bar { display:flex; gap:6px; margin-bottom:9px; flex-wrap:wrap; }
.journal-filter-pill {
  border:1px solid var(--mm-border); border-radius:999px; padding:4px 11px;
  background:var(--mm-bg2); color:var(--mm-muted); font-size:0.78em; font-weight:600;
  cursor:pointer; transition:all 0.13s;
}
.journal-filter-pill:hover { color:var(--mm-text); border-color:rgba(201,168,76,0.5); }
.journal-filter-pill.active { background:rgba(201,168,76,0.2); border-color:#C9A84C; color:var(--brass-ink); }
.journal-edit-btn {
  background:none; border:1px solid transparent; border-radius:7px; color:var(--mm-muted);
  cursor:pointer; font-size:0.86em; padding:2px 6px; flex-shrink:0; transition:all 0.14s;
}
.journal-edit-btn:hover { color:var(--mm-text); border-color:var(--mm-border); background:var(--mm-bg0); }
.journal-edit-btn--pending {
  color:var(--brass-ink); background:rgba(201,168,76,0.14); border-color:rgba(201,168,76,0.45);
  font-size:0.76em; font-weight:700; padding:3px 8px;
}
.journal-edit-btn--pending:hover { background:rgba(201,168,76,0.26); border-color:#F0C850; color:var(--brass-ink); }
.journal-badge--pending { background:rgba(201,168,76,0.18); color:var(--brass-ink); border:1px solid rgba(201,168,76,0.45); }
.journal-main { display:flex; align-items:flex-start; gap:9px; }
.journal-dot { width:10px; height:10px; border-radius:50%; flex-shrink:0; margin-top:5px; }
.journal-name { font-size:1em; color:var(--mm-text); font-weight:600; }
.journal-sub { font-size:0.77em; color:var(--mm-muted); margin-top:2px; }
.journal-comment { font-size:0.85em; color:var(--mm-muted); font-style:italic; margin-top:5px; line-height:1.45; }
.journal-del {
  background:none; border:none; color:var(--mm-muted); cursor:pointer; font-size:1em;
  padding:2px 4px; flex-shrink:0; transition:color 0.15s;
}
.journal-del:hover { color:#ff6b6b; }
.journal-meta {
  display:flex; align-items:center; gap:12px; margin-top:8px;
  padding-top:8px; border-top:1px solid var(--mm-border);
}
.journal-stars { font-size:1.08em; letter-spacing:1px; }
.journal-date { font-size:0.77em; color:var(--mm-muted); }
.journal-price { font-size:0.85em; color:var(--mm-text); font-weight:600; margin-left:auto; font-family:var(--font-serif); }
.journal-exit-head { display:flex; align-items:center; gap:7px; flex-wrap:wrap; margin-bottom:6px; }
.journal-badge {
  font-size:0.74em; font-weight:700; padding:2px 8px; border-radius:999px;
}
.journal-badge--sell { background:rgba(201,168,76,0.2); color:var(--brass-ink); border:1px solid rgba(201,168,76,0.45); }
.journal-badge--gift { background:rgba(39,174,143,0.18); color:#5CE0C0; border:1px solid rgba(39,174,143,0.45); }
.journal-rec { font-size:0.92em; font-weight:600; color:var(--mm-text); }
.journal-qty { font-size:0.78em; color:var(--mm-muted); margin-left:auto; font-weight:600; }
.journal-exit-items { display:flex; flex-direction:column; gap:3px; }
.journal-exit-item { display:flex; align-items:center; gap:7px; font-size:0.88em; color:var(--mm-text); line-height:1.35; }
.journal-dot--sm { width:8px; height:8px; margin-top:0; }

`;

// ── Enregistrement ─────────────────────────────────────────────────────────────

console.info(
  "%c 🍷 MILLESIME-CARD %c v" + MILLESIME_CARD_VERSION + " ",
  "background:#7B1D2E;color:#F4D5D5;font-weight:700;border-radius:3px 0 0 3px;padding:2px 0",
  "background:#2A2A2A;color:#C9A84C;font-weight:700;border-radius:0 3px 3px 0;padding:2px 0"
);

// Garde anti-double-définition : la carte est désormais auto-enregistrée par
// l'intégration. Si une ancienne ressource Lovelace manuelle (/local/…) coexiste
// encore, le second chargement échouerait sur "already defined" — on l'évite.
if (!customElements.get("millesime-card")) {
  customElements.define("millesime-card", MillesimeCard);
}

window.customCards = window.customCards || [];
window.customCards.push({
  type:        "millesime-card",
  name:        "Millésime — Cave à Vin",
  description: "Cave à vin — Gemini AI (texte + photo), journal de dégustation (v" + MILLESIME_CARD_VERSION + ")",
  preview:     true,
});
