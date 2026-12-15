/* Parole: le parole che accomunano gli alloggi più votati di Bologna.
   Airbnb: descrizioni e servizi dai dati aperti di Inside Airbnb e titoli dello scan di ogni giorno, analizzati
   dallo scan di bbb (public/parole.json). Booking: file importati, analizzati qui sul telefono.
   Il motore è analisi.js (window.Parole), lo stesso che usa lo scan. */
(function () {
  "use strict";
  var P = window.Parole, A = window.Android;
  var OWNER = "wkisai95", REPO = "bbb";
  var RAW = "https://raw.githubusercontent.com/" + OWNER + "/" + REPO + "/data/public/";
  var RELEASES = "https://api.github.com/repos/" + OWNER + "/" + REPO + "/releases?per_page=40";
  var APK = "https://github.com/" + OWNER + "/" + REPO + "/raw/apk-parole/parole.apk";
  var KEY = "parole.v1", SHOW = 12, AIR_SOGLIA = 4.8, AIR_MIN_REV = 10;
  var LANG = { tutte: "Tutte le lingue", it: "Annunci in italiano", en: "Annunci in inglese" };

  // ------------------------------------------------------------------ piccoli attrezzi
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function read(k, d) { try { var v = JSON.parse(localStorage.getItem(k) || "null"); return v == null ? d : v; } catch (e) { return d; } }
  function write(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  function num(n) { return Number(n || 0).toLocaleString("it-IT"); }
  function dec(n) { return String(Math.round(n * 10) / 10).replace(".", ","); }
  function pct(q) { var v = (q || 0) * 100; return (v > 0 && v < 1 ? "meno dell'1" : String(Math.round(v))) + "%"; }
  function pctShort(q) { var v = (q || 0) * 100; return (v > 0 && v < 1 ? "<1" : String(Math.round(v))) + "%"; }
  /* "136 annunci oltre 4,8 di 120 host", "nessuno fino a 4,8" */
  function count(n, hosts, label, first) {
    if (!n) return (first ? "Nessun annuncio " : "nessuno ") + label;
    return num(n) + (first ? " annunci " : " ") + label + (hosts != null ? (hosts === 1 ? " di un host" : " di " + num(hosts) + " host") : "");
  }
  function day(iso) {
    if (!iso) return "";
    try { return new Date(iso + "T12:00:00").toLocaleDateString("it-IT", { day: "numeric", month: "long", year: "numeric" }); } catch (e) { return iso; }
  }
  function today() { var d = new Date(); return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2); }
  var toastTimer;
  function toast(msg) {
    var t = $("toast");
    t.textContent = msg; t.classList.add("show");
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove("show"); }, 3400);
  }
  function button(cls, text, fn) { var b = el("button", cls, text); b.type = "button"; b.addEventListener("click", fn); return b; }

  // ------------------------------------------------------------------ stato
  var prefs = Object.assign({ src: "airbnb", kind: "desc", set: "interi", lang: "tutte", sort: "z", soglia: 8, minRev: 10 }, read(KEY, {}));
  function savePrefs() { write(KEY, prefs); }
  var data = { airbnb: read(KEY + ".airbnb", null), loading: false, err: "" };
  var booking = read(KEY + ".booking", null);
  if (!booking || !Array.isArray(booking.docs)) booking = { docs: [], files: [] };
  var ui = { pending: null, paste: false, all: {}, armed: 0, prepared: null, bres: null, update: null };

  function saveBooking() {
    return write(KEY + ".booking", { docs: booking.docs.map(function (d) { return { testo: d.testo, voto: d.voto, recensioni: d.recensioni }; }), files: booking.files });
  }

  // ------------------------------------------------------------------ dati da GitHub
  function getJSON(file) {
    return fetch(RAW + file + "?t=" + Math.floor(Date.now() / 300000), { cache: "no-store" }).then(function (r) {
      if (r.status === 404) throw new Error("manca");
      if (!r.ok) throw new Error("GitHub ha risposto " + r.status);
      return r.json();
    });
  }
  function load() {
    if (data.loading) return;
    data.loading = true; spin(true); render();
    getJSON("parole.json").then(function (j) {
      if (!j || !(j.insiemi || j.titoli)) throw new Error("manca");
      data.airbnb = j; data.err = "";
      write(KEY + ".airbnb", j);
    }).catch(function (e) { data.err = e.message || "errore"; }).then(function () { data.loading = false; spin(false); render(); });
  }
  function spin(on) { $("refresh").classList.toggle("spin", on); }

  /* aggiornamenti dell'app: release parole-v1.0.N più recente di quella installata */
  function checkUpdate() {
    if (!A || !A.version) return;
    var mine = parseInt(String(A.version()).split(".").pop(), 10);
    if (!isFinite(mine)) return;
    fetch(RELEASES, { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : []; }).then(function (list) {
      var best = 0;
      (list || []).forEach(function (r) {
        var m = !r.draft && /^parole-v1\.0\.(\d+)$/.exec(r.tag_name || "");
        if (m) best = Math.max(best, parseInt(m[1], 10));
      });
      if (best > mine) { ui.update = "1.0." + best; renderBanner(); }
    }).catch(function () { /* senza rete: si riprova al prossimo avvio */ });
  }
  function renderBanner() {
    var b = $("banner");
    b.textContent = "";
    if (!ui.update) return;
    var box = el("div", "banner");
    box.appendChild(el("span", null, "È disponibile Parole " + ui.update + "."));
    box.appendChild(button("btn", "Scarica", function () { if (A && A.openExternal) A.openExternal(APK); else window.open(APK, "_blank"); }));
    b.appendChild(box);
  }

  // ------------------------------------------------------------------ servizi di Airbnb in italiano
  var AM = {
    "wifi": "Wi-Fi", "kitchen": "Cucina", "air conditioning": "Aria condizionata", "central air conditioning": "Aria condizionata centralizzata",
    "ac - split type ductless system": "Climatizzatore split", "split type ductless system": "Climatizzatore split", "portable air conditioning": "Condizionatore portatile",
    "heating": "Riscaldamento", "central heating": "Riscaldamento centralizzato", "radiant heating": "Riscaldamento a pavimento", "heating - split type ductless system": "Riscaldamento con split",
    "washer": "Lavatrice", "dryer": "Asciugatrice", "hair dryer": "Asciugacapelli", "iron": "Ferro da stiro", "hangers": "Grucce",
    "essentials": "Beni essenziali", "hot water": "Acqua calda", "dishes and silverware": "Piatti e posate", "cooking basics": "Utensili da cucina",
    "refrigerator": "Frigorifero", "microwave": "Microonde", "coffee maker": "Macchina del caffè", "coffee": "Caffè", "dishwasher": "Lavastoviglie",
    "oven": "Forno", "stove": "Piano cottura", "freezer": "Congelatore", "wine glasses": "Bicchieri da vino", "toaster": "Tostapane",
    "dining table": "Tavolo da pranzo", "bed linens": "Biancheria da letto", "extra pillows and blankets": "Cuscini e coperte in più",
    "room-darkening shades": "Tende oscuranti", "smoke alarm": "Rilevatore di fumo", "carbon monoxide alarm": "Rilevatore di monossido",
    "fire extinguisher": "Estintore", "first aid kit": "Kit di primo soccorso", "self check-in": "Self check-in", "lockbox": "Cassetta per le chiavi",
    "keypad": "Tastierino per l'ingresso", "smart lock": "Serratura smart", "building staff": "Personale nell'edificio", "host greets you": "L'host ti accoglie",
    "long term stays allowed": "Soggiorni lunghi consentiti", "luggage dropoff allowed": "Deposito bagagli", "elevator": "Ascensore",
    "free street parking": "Parcheggio gratuito in strada", "paid street parking off premises": "Parcheggio a pagamento in strada",
    "paid parking off premises": "Parcheggio a pagamento fuori struttura", "paid parking on premises": "Parcheggio a pagamento nella struttura",
    "free parking on premises": "Parcheggio gratuito nella struttura", "paid parking garage off premises": "Garage a pagamento fuori struttura",
    "free parking garage on premises": "Garage gratuito nella struttura", "dedicated workspace": "Spazio di lavoro", "tv": "TV", "hdtv": "TV HD",
    "tv with standard cable": "TV via cavo", "shampoo": "Shampoo", "body soap": "Sapone per il corpo", "conditioner": "Balsamo",
    "shower gel": "Bagnoschiuma", "bathtub": "Vasca da bagno", "bidet": "Bidet", "cleaning products": "Prodotti per la pulizia",
    "private entrance": "Ingresso privato", "patio or balcony": "Patio o balcone", "private patio or balcony": "Patio o balcone privato",
    "shared patio or balcony": "Patio o balcone condiviso", "balcony": "Balcone", "backyard": "Cortile", "private backyard": "Cortile privato",
    "outdoor furniture": "Mobili da esterno", "outdoor dining area": "Zona pranzo all'aperto", "pets allowed": "Animali ammessi", "crib": "Culla",
    "high chair": "Seggiolone", "children’s books and toys": "Libri e giochi per bambini", "children's books and toys": "Libri e giochi per bambini",
    "baby bath": "Vaschetta per il bagnetto", "pack ’n play/travel crib": "Culla da viaggio", "pack 'n play/travel crib": "Culla da viaggio",
    "laundromat nearby": "Lavanderia vicina", "clothing storage": "Spazio per i vestiti", "drying rack for clothing": "Stendibiancheria",
    "safe": "Cassaforte", "ceiling fan": "Ventilatore a soffitto", "portable fans": "Ventilatori portatili", "window guards": "Protezioni alle finestre",
    "mini fridge": "Frigobar", "hot water kettle": "Bollitore", "kettle": "Bollitore", "bread maker": "Macchina del pane",
    "barbecue utensils": "Utensili per il barbecue", "bbq grill": "Barbecue", "smoking allowed": "Si può fumare", "ethernet connection": "Connessione Ethernet",
    "pocket wifi": "Wi-Fi portatile", "books and reading material": "Libri da leggere", "sound system": "Impianto audio", "board games": "Giochi da tavolo",
    "exercise equipment": "Attrezzi per l'allenamento", "gym": "Palestra", "pool": "Piscina", "hot tub": "Vasca idromassaggio", "sauna": "Sauna",
    "breakfast": "Colazione", "cleaning available during stay": "Pulizie durante il soggiorno", "single level home": "Casa su un solo piano",
    "ev charger": "Ricarica per auto elettriche", "free washer – in unit": "Lavatrice nell'alloggio", "free dryer – in unit": "Asciugatrice nell'alloggio",
    "paid washer – in building": "Lavatrice a pagamento nell'edificio", "paid dryer – in building": "Asciugatrice a pagamento nell'edificio",
    "blender": "Frullatore", "rice maker": "Cuociriso", "baking sheet": "Teglia da forno", "trash compactor": "Compattatore di rifiuti",
    "nespresso machine": "Macchina Nespresso", "espresso machine": "Macchina per espresso", "drip coffee maker": "Macchina per caffè americano",
    "french press": "Caffettiera a pistone", "pour-over coffee": "Caffè filtrato", "keurig coffee machine": "Macchina Keurig", "moka pot": "Moka",
    "lake access": "Accesso al lago", "waterfront": "Fronte acqua", "beach essentials": "Accessori per la spiaggia", "resort access": "Accesso al resort",
    "fire pit": "Braciere", "indoor fireplace": "Camino", "piano": "Pianoforte", "record player": "Giradischi", "game console": "Console per videogiochi",
    "bikes": "Biciclette", "babysitter recommendations": "Babysitter consigliate", "baby safety gates": "Cancelletti di sicurezza",
    "outlet covers": "Copriprese", "table corner guards": "Paraspigoli", "fireplace guards": "Protezione per il camino", "changing table": "Fasciatoio",
    "children’s dinnerware": "Stoviglie per bambini", "children's dinnerware": "Stoviglie per bambini", "baby monitor": "Baby monitor",
    "security cameras on property": "Telecamere di sorveglianza", "noise decibel monitors on property": "Misuratori di rumore",
    "private living room": "Soggiorno privato", "shared hot tub": "Vasca idromassaggio condivisa", "private hot tub": "Vasca idromassaggio privata",
    "hammock": "Amaca", "sun loungers": "Lettini", "garden": "Giardino", "terrace": "Terrazza", "courtyard view": "Vista sul cortile",
    "city skyline view": "Vista sulla città", "garden view": "Vista sul giardino", "mountain view": "Vista sui monti", "park view": "Vista sul parco",
    "exterior security cameras on property": "Telecamere esterne", "outdoor playground": "Parco giochi all'aperto", "mosquito net": "Zanzariere",
    "single oven": "Forno", "double oven": "Doppio forno", "convection oven": "Forno ventilato", "standalone high chair": "Seggiolone",
    "portable heater": "Stufetta", "air fryer": "Friggitrice ad aria", "induction stove": "Piano cottura a induzione", "gas stove": "Piano cottura a gas",
    "electric stove": "Piano cottura elettrico", "stainless steel oven": "Forno in acciaio", "stainless steel stove": "Piano cottura in acciaio",
    "boat slip": "Posto barca", "bathroom": "Bagno", "housekeeping": "Pulizie"
  };
  /* parole delle liste dopo i due punti ("Coffee maker: espresso machine, Nespresso") */
  var AM_WORDS = {
    "closet": "armadio a muro", "wardrobe": "guardaroba", "dresser": "cassettiera", "walk-in closet": "cabina armadio", "hangers": "grucce",
    "espresso machine": "macchina per espresso", "drip coffee maker": "macchina per caffè americano", "french press": "caffettiera a pistone",
    "pour-over coffee": "caffè filtrato", "keurig coffee machine": "Keurig", "moka pot": "moka", "pod coffee maker": "macchina a capsule"
  };
  function amList(t) {
    var parts = t.split(/\s*,\s*(?:and\s+)?|\s+and\s+/).filter(Boolean).map(function (w) { return AM_WORDS[w.toLowerCase()] || w; });
    return parts.length > 1 ? parts.slice(0, -1).join(", ") + " e " + parts[parts.length - 1] : parts.join("");
  }
  var AM_RULES = [
    [/^fast wifi – (\d+) mbps$/i, "Wi-Fi veloce, $1 Mbps"], [/^wifi – (\d+) mbps$/i, "Wi-Fi, $1 Mbps"],
    [/^(\d+) inch hdtv with (.+)$/i, "TV HD da $1 pollici con $2"], [/^(\d+) inch hdtv$/i, "TV HD da $1 pollici"],
    [/^(\d+) inch tv with (.+)$/i, "TV da $1 pollici con $2"], [/^(\d+) inch tv$/i, "TV da $1 pollici"],
    [/^hdtv with (.+)$/i, "TV HD con $1"], [/^tv with (.+)$/i, "TV con $1"],
    [/^(.+) refrigerator$/i, "Frigorifero $1"], [/^(.+) shampoo$/i, "Shampoo $1"], [/^(.+) body soap$/i, "Sapone $1"],
    [/^(.+) conditioner$/i, "Balsamo $1"], [/^(.+) shower gel$/i, "Bagnoschiuma $1"], [/^(.+) oven$/i, "Forno $1"],
    [/^(.+) stove$/i, "Piano cottura $1"], [/^(.+) sound system(.*)$/i, "Impianto audio $1$2"],
    [/^shared (.+)$/i, null], [/^private (.+)$/i, null]
  ];
  function amenity(t) {
    var k = String(t || "").trim().toLowerCase();
    if (AM[k]) return AM[k];
    var req = /^(.+?)\s*[-\u2013]\s*(available upon request|always at the listing)$/i.exec(String(t || "").trim());
    if (req) return amenity(req[1]) + (/request/i.test(req[2]) ? " su richiesta" : " sempre disponibile");
    var kit = /^(stainless steel )?(gas|induction|electric) (stove|oven)$/i.exec(k);
    if (kit) return (kit[3] === "stove" ? "Piano cottura " : "Forno ") + { gas: "a gas", induction: "a induzione", electric: "elettrico" }[kit[2]] +
      (kit[1] ? " in acciaio" : "");
    var lst = /^(coffee maker|clothing storage): (.+)$/i.exec(String(t || "").trim());
    if (lst) return (/coffee/i.test(lst[1]) ? "Macchina del caffè: " : "Spazio per i vestiti: ") + amList(lst[2]);
    for (var i = 0; i < AM_RULES.length; i++) {
      var r = AM_RULES[i];
      if (!r[0].test(k)) continue;
      if (r[1] === null) {   // "shared ..." / "private ...": traduco il resto, se lo conosco
        var rest = k.replace(r[0], "$1");
        if (AM[rest]) return AM[rest] + (/^shared/.test(k) ? " condiviso" : " privato");
        continue;
      }
      return String(t).trim().replace(r[0], r[1]).replace(/standard cable/gi, "via cavo").replace(/premium cable/gi, "pay TV");
    }
    return String(t);
  }

  /* le descrizioni di Inside Airbnb sono quasi tutte in inglese: sotto la parola, il significato in italiano */
  var GLOSS = {
    "quiet": "tranquillo", "peaceful": "tranquillo", "silent": "silenzioso", "renovated": "ristrutturato", "newly renovated": "appena ristrutturato",
    "historic building": "palazzo storico", "historical building": "palazzo storico", "historic": "storico", "historical": "storico",
    "historic center": "centro storico", "historical center": "centro storico", "historic centre": "centro storico", "old town": "centro storico",
    "stay": "soggiorno", "meters": "metri", "metres": "metri", "minutes": "minuti", "minute walk": "minuti a piedi", "walk": "a piedi",
    "walking distance": "a pochi passi", "road": "strada", "ring road": "viali di circonvallazione", "fiber": "fibra", "fibre": "fibra",
    "luxury": "lusso", "important": "importante", "train station": "stazione ferroviaria", "station": "stazione", "train": "treno",
    "ground floor": "piano terra", "first floor": "primo piano", "second floor": "secondo piano", "third floor": "terzo piano", "floor": "piano",
    "rooftops": "tetti", "rooftop": "tetti", "roofs": "tetti", "terrace": "terrazza", "balcony": "balcone", "courtyard": "cortile",
    "private courtyard": "cortile privato", "garden": "giardino", "authentic": "autentico", "neighborhood": "quartiere", "neighbourhood": "quartiere",
    "area": "zona", "exploring": "esplorare", "explore": "esplorare", "visit": "visitare", "visiting": "visitare", "carefully": "con cura",
    "unlimited wi-fi": "wi-fi illimitato", "unlimited": "illimitato", "kitchen": "cucina", "fully equipped kitchen": "cucina completamente attrezzata",
    "fully equipped": "completamente attrezzato", "equipped kitchen": "cucina attrezzata", "equipped": "attrezzato", "kitchenette": "angolo cottura",
    "double": "matrimoniale", "double bed": "letto matrimoniale", "double sofa bed": "divano letto matrimoniale", "double sofa": "divano letto matrimoniale",
    "single bed": "letto singolo", "single beds": "letti singoli", "queen bed": "letto queen", "king bed": "letto king",
    "main city attractions": "principali attrazioni della città", "main city": "principali luoghi della città", "city attractions": "attrazioni della città",
    "attractions": "attrazioni", "sofa bed": "divano letto", "sofa": "divano", "shower": "doccia", "large shower": "doccia grande", "bathtub": "vasca",
    "accommodate": "ospitare", "accommodates": "ospita", "easy": "facile", "easily": "facilmente", "fully": "completamente", "consists": "è composto",
    "bed": "letto", "beds": "letti", "bedroom": "camera da letto", "bedrooms": "camere da letto", "apartment located": "appartamento situato",
    "located": "situato", "apartment": "appartamento", "flat": "appartamento", "room apartment": "appartamento di più locali", "machine": "macchina",
    "washing machine": "lavatrice", "sleeping area": "zona notte", "sleeping": "dormire", "living area": "zona giorno", "living room": "soggiorno",
    "table": "tavolo", "dining table": "tavolo da pranzo", "bathroom": "bagno", "bathrooms": "bagni", "private bathroom": "bagno privato",
    "solution": "soluzione", "allows": "permette", "large wardrobe": "armadio grande", "wardrobe": "armadio", "outside": "fuori", "outdoor": "all'aperto",
    "market": "mercato", "parking": "parcheggio", "free parking": "parcheggio gratuito", "private": "privato", "bright": "luminoso",
    "spacious": "spazioso", "cozy": "accogliente", "cosy": "accogliente", "comfortable": "confortevole", "charming": "incantevole",
    "elegant": "elegante", "elegance": "eleganza", "modern": "moderno", "stylish": "di stile", "lovely": "delizioso", "beautiful": "bello",
    "wonderful": "meraviglioso", "perfect": "perfetto", "clean": "pulito", "brand new": "nuovo", "new": "nuovo", "air conditioning": "aria condizionata",
    "heating": "riscaldamento", "dishwasher": "lavastoviglie", "coffee": "caffè", "breakfast": "colazione", "elevator": "ascensore", "lift": "ascensore",
    "stairs": "scale", "view": "vista", "views": "vista", "studio": "monolocale", "house": "casa", "home": "casa", "central": "centrale",
    "center": "centro", "centre": "centro", "city center": "centro città", "city centre": "centro città", "downtown": "centro",
    "university": "università", "hospital": "ospedale", "airport": "aeroporto", "bus": "autobus", "bus stop": "fermata dell'autobus",
    "shops": "negozi", "restaurants": "ristoranti", "supermarket": "supermercato", "two towers": "due torri", "porticoes": "portici",
    "arcades": "portici", "guests": "ospiti", "families": "famiglie", "couples": "coppie", "business": "lavoro", "workspace": "spazio di lavoro",
    "desk": "scrivania", "used": "usato", "access": "accesso", "independent": "indipendente", "private entrance": "ingresso privato",
    "free": "gratuito", "included": "incluso", "towels": "asciugamani", "linen": "biancheria", "sheets": "lenzuola", "available": "disponibile",
    "garage": "garage", "loft": "loft", "suite": "suite", "attic": "mansarda", "penthouse": "attico", "building": "palazzo", "street": "via",
    "square": "piazza", "near": "vicino", "close": "vicino", "heart": "cuore", "city": "città", "large": "grande", "small": "piccolo",
    "family": "famiglia", "friends": "amici", "relax": "relax", "silence": "silenzio", "light": "luce", "natural light": "luce naturale"
  };
  function gloss(t) { var g = GLOSS[String(t || "").toLowerCase()]; return g && g !== String(t).toLowerCase() ? g : ""; }

  // ------------------------------------------------------------------ elenchi di parole
  function scaleOf(r) {
    var m = 0;
    r.piu.concat(r.meno).forEach(function (x) { m = Math.max(m, x.quota_migliori, x.quota_altri); });
    return Math.max(0.2, Math.min(1, Math.ceil(m * 10 - 1e-9) / 10));
  }
  function sorted(list, side) {
    if (prefs.sort !== "quota") return list;
    var f = side === "piu" ? "quota_migliori" : "quota_altri";
    return list.slice().sort(function (a, b) { return b[f] - a[f]; });
  }
  function row(x, scale, o, side) {
    var d = el("details", x.netta === false ? "w trend" : "w"), s = el("summary"), name = o.tr ? o.tr(x.testo) : x.testo;
    var g = o.gloss ? gloss(x.testo) : "", w = el("span", "word", name);
    s.setAttribute("aria-label", name + (g ? " (" + g + ")" : "") + ": " + pct(x.quota_migliori) + " dei migliori, " + pct(x.quota_altri) + " degli altri");
    if (g) w.appendChild(el("small", "gloss", g));
    s.appendChild(w);
    var nums = el("span", "nums");
    nums.appendChild(el("i", "mk d")); nums.appendChild(el("b", null, pctShort(x.quota_migliori)));
    nums.appendChild(el("i", "mk o")); nums.appendChild(el("span", null, pctShort(x.quota_altri)));
    s.appendChild(nums);
    var db = el("span", "db"), a = Math.min(1, x.quota_migliori / scale) * 100, b = Math.min(1, x.quota_altri / scale) * 100;
    db.setAttribute("aria-hidden", "true");
    var ln = el("i", "ln"); ln.style.left = Math.min(a, b) + "%"; ln.style.width = Math.abs(a - b) + "%";
    var dot = el("i", "d"); dot.style.left = a + "%";
    var ring = el("i", "o"); ring.style.left = b + "%";
    db.appendChild(ln); db.appendChild(ring); db.appendChild(dot);
    s.appendChild(db);
    d.appendChild(s);
    d.addEventListener("toggle", function () {
      if (!d.open || d.dataset.filled) return;
      d.dataset.filled = "1";
      var m = el("div", "more");
      m.appendChild(el("p", null, "Compare nel " + pct(x.quota_migliori) + " degli annunci " + o.best + " e nel " + pct(x.quota_altri) +
        " di quelli " + o.rest + (o.hosts ? ", contando ogni host una volta sola." : ".") +
        (x.netta === false ? " È una tendenza: la differenza è piccola e può essere caso." : " La differenza è netta: difficilmente è caso.")));
      m.appendChild(el("p", "sim", count(x.migliori, o.hosts ? x.host_migliori : null, o.best, true) + "; " +
        count(x.altri, o.hosts ? x.host_altri : null, o.rest, false) + "."));
      if (x.simili && x.simili.length) m.appendChild(el("p", "sim", "Di solito insieme a: " + x.simili.map(o.tr || String).join(", ")));
      (x.esempi || []).forEach(function (e) { m.appendChild(el("blockquote", null, e)); });
      d.appendChild(m);
    });
    return d;
  }
  /* righe con "Mostra tutte" oltre le prime n */
  function rows(sec, items, n, id, scale, o, side) {
    var all = !!ui.all[id], shown = all ? items : items.slice(0, n);
    shown.forEach(function (x) { sec.appendChild(row(x, scale, o, side)); });
    if (items.length > n) {
      sec.appendChild(button("all", all ? "Mostra solo le prime " + n : "Mostra tutte e " + items.length, function () { ui.all[id] = !all; render(); }));
    }
  }
  function list(box, title, lead, items, scale, o, side) {
    var sec = el("section", "list"), noun = o.noun || "parola", group = side === "piu" ? "i migliori" : "gli altri";
    sec.appendChild(el("h2", null, title));
    sec.appendChild(el("p", "lead", lead));
    var clear = items.filter(function (x) { return x.netta !== false; }), trend = items.filter(function (x) { return x.netta === false; });
    if (clear.length) rows(sec, clear, SHOW, o.id + "." + side, scale, o, side);
    else sec.appendChild(el("p", "none", "Nessuna " + noun + " è nettamente più frequente tra " + group + "."));
    if (trend.length) {
      sec.appendChild(el("h3", null, "Tendenze"));
      sec.appendChild(el("p", "lead", "Differenze più piccole, che possono essere caso."));
      rows(sec, trend, clear.length ? 5 : 10, o.id + "." + side + ".t", scale, o, side);
    }
    box.appendChild(sec);
  }
  function results(box, r, o) {
    if (!r || (!r.piu.length && !r.meno.length)) {
      box.appendChild(el("p", "none", r && (r.migliori < 5 || r.altri < 5) ? "Servono almeno cinque annunci in ciascun gruppo per il confronto." :
        "Nessuna parola con una differenza netta tra i due gruppi."));
      return;
    }
    var scale = scaleOf(r), lg = el("div", "legend");
    var k1 = el("span", "k"); k1.appendChild(el("i", "mk d")); k1.appendChild(document.createTextNode(o.best)); lg.appendChild(k1);
    var k2 = el("span", "k"); k2.appendChild(el("i", "mk o")); k2.appendChild(document.createTextNode(o.rest)); lg.appendChild(k2);
    var sort = el("span", "sort");
    [["z", "Distacco"], ["quota", "Diffusione"]].forEach(function (s) {
      var b = button("", s[1], function () { prefs.sort = s[0]; savePrefs(); render(); });
      b.setAttribute("aria-pressed", String(prefs.sort === s[0]));
      sort.appendChild(b);
    });
    lg.appendChild(sort);
    box.appendChild(lg);
    box.appendChild(el("p", "hint", (prefs.sort === "quota" ? "In ordine di diffusione nel gruppo. " : "Prima quelle con lo scarto più netto. ") +
      "Scala da 0 a " + Math.round(scale * 100) + "%. Tocca una " + (o.noun || "parola") + " per i dettagli" + (o.examples ? " e gli esempi." : ".")));
    list(box, "Più frequenti tra i migliori", "Compaiono più spesso negli annunci " + o.best + ".", sorted(r.piu, "piu"), scale, o, "piu");
    list(box, "Più frequenti tra gli altri", "Compaiono più spesso negli annunci " + o.rest + ".", sorted(r.meno, "meno"), scale, o, "meno");
    var share = el("div", "actions");
    share.style.marginTop = "14px";
    share.appendChild(button("btn soft", "Condividi l'elenco", function () { shareList(r, o); }));
    box.appendChild(share);
  }
  function shareList(r, o) {
    var tr = o.tr || String, lines = [o.title];
    function part(head, list, side, n) {
      var clear = list.filter(function (x) { return x.netta !== false; }), trend = list.filter(function (x) { return x.netta === false; });
      var line = function (x) {
        var g = o.gloss ? gloss(x.testo) : "";
        return "- " + tr(x.testo) + (g ? " (" + g + ")" : "") + ": " + (side === "piu" ? pct(x.quota_migliori) + " contro " + pct(x.quota_altri) : pct(x.quota_altri) + " contro " + pct(x.quota_migliori));
      };
      lines.push("", head + (clear.length ? ":" : ": nessuna differenza netta."));
      clear.slice(0, n).forEach(function (x) { lines.push(line(x)); });
      if (trend.length) { lines.push("Tendenze, che possono essere caso:"); trend.slice(0, 8).forEach(function (x) { lines.push(line(x)); }); }
    }
    part("Più frequenti tra i migliori (" + o.best + ", contro " + o.rest + ")", sorted(r.piu, "piu"), "piu", 25);
    part("Più frequenti tra gli altri (" + o.rest + ", contro " + o.best + ")", sorted(r.meno, "meno"), "meno", 15);
    var text = lines.join("\n");
    if (A && A.shareText) { A.shareText(text); return; }
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(function () { toast("Elenco copiato"); }, function () { toast("Non riesco a copiare l'elenco"); });
  }
  function seg(box, items, current, fn) {
    var s = el("div", "seg");
    s.setAttribute("role", "tablist");
    items.forEach(function (it) {
      var b = button("", it[1], function () { fn(it[0]); });
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(it[0] === current));
      s.appendChild(b);
    });
    box.appendChild(s);
  }
  function select(items, current, label, fn) {
    var s = el("select");
    s.setAttribute("aria-label", label);
    items.forEach(function (it) { var o = el("option", null, it[1]); o.value = it[0]; o.selected = it[0] === current; s.appendChild(o); });
    s.addEventListener("change", function () { fn(s.value); });
    return s;
  }
  function message(box, text) { box.appendChild(el("p", "none", text)); }
  function summary(box, html) { var p = el("p", "summary"); html.forEach(function (part) { p.appendChild(typeof part === "string" ? document.createTextNode(part) : el("b", null, part.b)); }); box.appendChild(p); }

  // ------------------------------------------------------------------ Airbnb
  function renderAirbnb(v) {
    seg(v, [["desc", "Descrizioni"], ["tit", "Titoli"], ["serv", "Servizi"]], prefs.kind, function (k) { prefs.kind = k; savePrefs(); render(); });
    if (prefs.kind === "tit") return renderTitles(v);
    var J = data.airbnb;
    if (!J || !J.insiemi) {
      message(v, data.loading ? "Carico l'analisi…" : !data.err || data.err === "manca" ?
        "L'analisi delle descrizioni non c'è ancora: arriva con la prossima scansione notturna di bbb." :
        "Non riesco a scaricare l'analisi (" + data.err + "). Controlla la connessione e tocca Aggiorna.");
      return;
    }
    var sets = Object.keys(J.insiemi);
    if (sets.indexOf(prefs.set) < 0) prefs.set = sets[0];
    var S = J.insiemi[prefs.set], f = el("div", "filters");
    f.appendChild(select(sets.map(function (k) { return [k, J.insiemi[k].nome]; }), prefs.set, "Annunci", function (val) { prefs.set = val; savePrefs(); render(); }));
    if (prefs.kind === "desc") {
      var langs = ["tutte", "it", "en"].filter(function (l) { return S.lingue[l]; });
      if (langs.indexOf(prefs.lang) < 0 || langs.length < 3) prefs.lang = "tutte";
      if (langs.length === 3) f.appendChild(select(langs.map(function (l) { return [l, LANG[l]]; }), prefs.lang, "Lingua", function (val) { prefs.lang = val; savePrefs(); render(); }));
    }
    v.appendChild(f);
    var r = prefs.kind === "desc" ? S.lingue[prefs.lang] : S.servizi, s = dec(J.soglia || AIR_SOGLIA);
    if (!r) { message(v, "Questa parte dell'analisi manca nel file: arriva con la prossima scansione."); return; }
    summary(v, [{ b: num(r.migliori) }, " annunci con voto oltre " + s + " (" + num(r.host_migliori) + " host) e ", { b: num(r.altri) },
      " fino a " + s + " (" + num(r.host_altri) + " host), tutti con almeno " + (J.min_recensioni || AIR_MIN_REV) + " recensioni. " +
      (prefs.kind === "desc" ? "Titoli e descrizioni" : "Servizi elencati negli annunci") + " da Inside Airbnb, istantanea del " + day(J.istantanea) + "."]);
    results(v, r, { best: "oltre " + s, rest: "fino a " + s, hosts: true, examples: prefs.kind === "desc", tr: prefs.kind === "serv" ? amenity : null,
      gloss: prefs.kind === "desc",
      noun: prefs.kind === "serv" ? "voce" : "parola", id: "air." + prefs.kind + "." + prefs.set + "." + prefs.lang,
      title: "Airbnb Bologna, " + (prefs.kind === "desc" ? "descrizioni" : "servizi") + " degli annunci con voto oltre " + s + " (" + S.nome.toLowerCase() +
        ", Inside Airbnb " + day(J.istantanea) + ")" });
  }
  function renderTitles(v) {
    var J = data.airbnb, T = J && J.titoli;
    if (!T) {
      message(v, data.loading ? "Carico l'analisi…" : !data.err || data.err === "manca" ?
        "L'analisi dei titoli non c'è ancora: arriva con la prossima scansione notturna di bbb." :
        "Non riesco a scaricare l'analisi (" + data.err + "). Controlla la connessione e tocca Aggiorna.");
      return;
    }
    var s = dec(J.soglia || AIR_SOGLIA), hosts = T.con_host > 0;
    summary(v, ["Titoli di ", { b: num(T.migliori + T.altri) }, " annunci con almeno " + (J.min_recensioni || AIR_MIN_REV) + " recensioni trovati dallo scan del " +
      day(T.generato) + ": " + num(T.migliori) + " con voto oltre " + s + " e " + num(T.altri) + " fino a " + s + "." +
      (hosts ? " L'host viene dall'istantanea di Inside Airbnb, per chi c'era." : "")]);
    results(v, T, { best: "oltre " + s, rest: "fino a " + s, hosts: hosts, examples: true, id: "air.tit", gloss: true,
      title: "Airbnb Bologna, titoli degli annunci con voto oltre " + s + " (scan del " + day(T.generato) + ")" });
  }

  // ------------------------------------------------------------------ Booking
  function bookingResult() {
    var docs = booking.docs, key = prefs.soglia + "|" + prefs.minRev + "|" + docs.length;
    if (ui.bres && ui.bres.key === key) return ui.bres.res;
    if (!ui.prepared || ui.prepared.n !== docs.length) ui.prepared = { n: docs.length, forms: P.prepare(docs) };
    var small = docs.length < 150;
    var res = P.compare(docs, { soglia: prefs.soglia, minRecensioni: prefs.minRev, _forms: ui.prepared.forms, max: 40, maxMeno: 25,
      minZ: small ? 2 : 3, minDf: small ? 4 : 8, fdr: small ? 0.2 : 0.1, esempi: 2 });
    ui.bres = { key: key, res: res };
    return res;
  }
  function hasReviews() { return booking.docs.some(function (d) { return d.recensioni != null; }); }
  function renderBooking(v) {
    if (ui.pending) return renderMapping(v);
    if (ui.paste) return renderPaste(v);
    if (!booking.docs.length) return renderIntro(v);
    var docs = booking.docs, c = el("div", "card"), s = dec(prefs.soglia);
    c.appendChild(el("h2", null, num(docs.length) + " annunci di Booking"));
    var last = booking.files[booking.files.length - 1];
    c.appendChild(el("p", null, booking.files.length === 1 ? "Da " + last.nome + ", importato il " + day(last.data) + "." :
      "Da " + booking.files.length + " importazioni, l'ultima il " + day(last.data) + " (" + last.nome + ")."));
    stepper(c, "Soglia dei migliori", "Punteggio oltre questo valore; Booking va da 1 a 10", s, function (dir) {
      prefs.soglia = Math.max(1, Math.min(9.5, Math.round((prefs.soglia + dir * 0.5) * 10) / 10)); savePrefs(); render();
    });
    if (hasReviews()) {
      var STEPS = [0, 5, 10, 20, 50];
      stepper(c, "Recensioni minime", "Gli annunci con meno recensioni restano fuori", String(prefs.minRev), function (dir) {
        var i = STEPS.indexOf(prefs.minRev); if (i < 0) i = 2;
        prefs.minRev = STEPS[Math.max(0, Math.min(STEPS.length - 1, i + dir))]; savePrefs(); render();
      });
    }
    var act = el("div", "actions");
    act.style.marginTop = "12px";
    act.appendChild(button("btn soft", "Aggiungi annunci", function () { ui.paste = false; pickOrPaste(); }));
    var del = button("btn danger", Date.now() - ui.armed < 4000 ? "Tocca di nuovo per eliminare" : "Elimina tutto", function () {
      if (Date.now() - ui.armed < 4000) {
        booking = { docs: [], files: [] }; ui.prepared = null; ui.bres = null; ui.armed = 0; saveBooking(); toast("Annunci di Booking eliminati"); render(); return;
      }
      ui.armed = Date.now(); render();
      setTimeout(function () { if (ui.armed && Date.now() - ui.armed >= 4000) { ui.armed = 0; render(); } }, 4100);
    });
    act.appendChild(del);
    c.appendChild(act);
    v.appendChild(c);
    var maxVoto = docs.reduce(function (m, d) { return Math.max(m, d.voto); }, 0);
    if (maxVoto <= 5) v.appendChild(el("div", "alert", "I punteggi arrivano al massimo a " + dec(maxVoto) +
      ": Booking usa la scala da 1 a 10. Controlla la colonna del punteggio, o abbassa la soglia se il file usa un'altra scala."));
    var r = bookingResult();
    if (docs.length < 150) v.appendChild(el("div", "alert", "Con meno di 150 annunci i risultati sono indicativi: le soglie del test sono più basse, quindi qualche parola può essere caso."));
    summary(v, [{ b: num(r.migliori) }, " annunci con punteggio oltre " + s + " e ", { b: num(r.altri) }, " fino a " + s +
      (prefs.minRev && hasReviews() ? ", con almeno " + prefs.minRev + " recensioni." : ".")]);
    results(v, r, { best: "oltre " + s, rest: "fino a " + s, hosts: false, examples: true, id: "bk",
      title: "Booking, parole degli annunci con punteggio oltre " + s + " (" + num(docs.length) + " annunci importati)" });
  }
  function stepper(box, label, sub, value, fn) {
    var row = el("div", "stepper"), t = el("span", null, label);
    t.appendChild(el("small", null, sub));
    row.appendChild(t);
    var ctl = el("div", "ctl"), minus = button("", "−", function () { fn(-1); }), plus = button("", "+", function () { fn(1); });
    minus.setAttribute("aria-label", "Diminuisci"); plus.setAttribute("aria-label", "Aumenta");
    ctl.appendChild(minus); ctl.appendChild(el("b", null, value)); ctl.appendChild(plus);
    row.appendChild(ctl);
    box.appendChild(row);
  }
  function renderIntro(v) {
    var c = el("div", "card");
    c.appendChild(el("h2", null, "Importa gli annunci di Booking"));
    c.appendChild(el("p", null, "Booking non permette di leggere annunci e punteggi in automatico, quindi i dati li porti tu: un file CSV, oppure le righe copiate da un foglio di calcolo insieme alla riga con i nomi delle colonne."));
    c.appendChild(el("p", null, "Servono la descrizione e il punteggio, da 1 a 10. Titolo e numero di recensioni sono facoltativi."));
    var t = el("table", "sample c4"), head = el("tr");
    ["Titolo", "Descrizione", "Voto", "Recensioni"].forEach(function (h) { head.appendChild(el("th", null, h)); });
    t.appendChild(head);
    [["Casa sotto le Torri", "Bilocale luminoso con terrazza e self check-in…", "9,1", "212"], ["Loft Bolognina", "Monolocale vicino alla stazione…", "7,8", "64"]].forEach(function (r) {
      var tr = el("tr"); r.forEach(function (x) { tr.appendChild(el("td", null, x)); }); t.appendChild(tr);
    });
    c.appendChild(t);
    c.appendChild(el("p", null, "Più annunci importi, più il confronto regge: 150 sono un buon inizio. I dati restano solo su questo telefono."));
    var act = el("div", "actions");
    act.appendChild(button("btn", "Scegli un file CSV", function () { $("file").click(); }));
    act.appendChild(button("btn soft", "Incolla dal foglio", function () { ui.paste = true; render(); }));
    c.appendChild(act);
    v.appendChild(c);
  }
  function pickOrPaste() {
    var c = $("view");
    c.textContent = "";
    renderIntro(c);
    var back = el("div", "actions");
    back.appendChild(button("btn plain", "Annulla", function () { render(); }));
    c.appendChild(back);
  }
  function renderPaste(v) {
    var c = el("div", "card");
    c.appendChild(el("h2", null, "Incolla dal foglio"));
    c.appendChild(el("p", null, "Nel foglio di calcolo seleziona le colonne con la riga dei nomi, copia e incolla qui."));
    var f = el("label", "field"), ta = el("textarea");
    ta.setAttribute("aria-label", "Righe copiate dal foglio");
    f.appendChild(ta);
    c.appendChild(f);
    var act = el("div", "actions");
    act.appendChild(button("btn", "Continua", function () {
      if (!ta.value.trim()) { toast("Incolla prima le righe del foglio"); return; }
      startImport("dati incollati", ta.value);
    }));
    act.appendChild(button("btn plain", "Annulla", function () { ui.paste = false; render(); }));
    c.appendChild(act);
    v.appendChild(c);
    setTimeout(function () { ta.focus(); }, 50);
  }
  function startImport(name, text) {
    if (/\u0000/.test(text.slice(0, 2000)) || /^PK\u0003\u0004/.test(text)) {
      toast("Questo non è un file CSV: dal foglio di calcolo salvalo come CSV, oppure copia e incolla le righe");
      return;
    }
    var rows = P.parseCSV(text);
    if (rows.length < 2) { toast("Non trovo righe di dati: serve la riga con i nomi delle colonne e almeno un annuncio"); return; }
    var header = rows[0].map(function (h, i) { h = String(h).trim(); return h || "Colonna " + (i + 1); });
    ui.pending = { name: name || "file", header: header, rows: rows.slice(1), col: P.columns(header) };
    ui.paste = false;
    prefs.src = "booking"; savePrefs();
    render();
    window.scrollTo(0, 0);
  }
  function mapped(p) {
    var c = p.col, out = [];
    p.rows.forEach(function (r) {
      var testo = c.testo >= 0 ? String(r[c.testo] == null ? "" : r[c.testo]).trim() : "";
      var titolo = c.titolo >= 0 ? String(r[c.titolo] == null ? "" : r[c.titolo]).trim() : "";
      var voto = c.voto >= 0 ? P.toNumber(r[c.voto]) : NaN, rec = c.recensioni >= 0 ? P.toCount(r[c.recensioni]) : NaN;
      if (!(testo || titolo) || !isFinite(voto)) return;
      out.push({ testo: titolo && testo ? titolo + ". " + testo : titolo || testo, voto: voto, recensioni: isFinite(rec) ? rec : null });
    });
    return out;
  }
  function renderMapping(v) {
    var p = ui.pending, c = el("div", "card"), docs = mapped(p);
    c.appendChild(el("h2", null, "Controlla le colonne"));
    c.appendChild(el("p", null, p.name + ": " + num(p.rows.length) + " righe. Ho riconosciuto le colonne dal nome: cambiale se non sono giuste."));
    var opts = [["-1", "Nessuna"]].concat(p.header.map(function (h, i) { return [String(i), h]; }));
    function pick(label, key) {
      var f = el("label", "field");
      f.appendChild(el("span", null, label));
      f.appendChild(select(opts, String(p.col[key]), label, function (val) { p.col[key] = parseInt(val, 10); render(); }));
      return f;
    }
    var g1 = el("div", "pair"), g2 = el("div", "pair");
    g1.appendChild(pick("Descrizione", "testo")); g1.appendChild(pick("Titolo (facoltativo)", "titolo"));
    g2.appendChild(pick("Punteggio", "voto")); g2.appendChild(pick("Recensioni (facoltativo)", "recensioni"));
    c.appendChild(g1); c.appendChild(g2);
    if (docs.length) {
      var t = el("table", "sample c3"), head = el("tr");
      ["Testo", "Voto", "Recensioni"].forEach(function (h) { head.appendChild(el("th", null, h)); });
      t.appendChild(head);
      docs.slice(0, 3).forEach(function (d) {
        var tr = el("tr");
        tr.appendChild(el("td", null, d.testo.slice(0, 80)));
        tr.appendChild(el("td", null, dec(d.voto)));
        tr.appendChild(el("td", null, d.recensioni == null ? "" : num(d.recensioni)));
        t.appendChild(tr);
      });
      c.appendChild(t);
    } else {
      c.appendChild(el("div", "alert", "Nessuna riga ha insieme un testo e un punteggio: scegli le colonne giuste."));
    }
    var act = el("div", "actions"), go = button("btn", "Importa " + num(docs.length) + " annunci", function () { confirmImport(docs); });
    go.disabled = !docs.length;
    act.appendChild(go);
    act.appendChild(button("btn plain", "Annulla", function () { ui.pending = null; render(); }));
    c.appendChild(act);
    v.appendChild(c);
  }
  function confirmImport(docs) {
    var seen = {}, added = 0, key = function (t) { return t.toLowerCase().replace(/\s+/g, " ").trim(); };
    booking.docs.forEach(function (d) { seen[key(d.testo)] = 1; });
    docs.forEach(function (d) { var k = key(d.testo); if (seen[k]) return; seen[k] = 1; booking.docs.push(d); added++; });
    booking.files.push({ nome: ui.pending.name, data: today(), n: added });
    ui.pending = null; ui.prepared = null; ui.bres = null;
    var ok = saveBooking();
    toast(added === docs.length ? num(added) + " annunci importati" : num(added) + " annunci importati, " + num(docs.length - added) + " erano già presenti");
    if (!ok) setTimeout(function () { toast("Memoria del telefono piena: gli annunci restano solo finché l'app è aperta"); }, 3600);
    render();
  }
  $("file").addEventListener("change", function () {
    var file = this.files && this.files[0];
    this.value = "";
    if (!file) return;
    var rd = new FileReader();
    rd.onload = function () {
      var text = String(rd.result || "");
      if (text.indexOf("�") < 0) { startImport(file.name, text); return; }
      var r2 = new FileReader();                     // CSV salvato da Excel: spesso non è UTF-8
      r2.onload = function () { startImport(file.name, String(r2.result || "")); };
      r2.readAsText(file, "windows-1252");
    };
    rd.onerror = function () { toast("Non riesco a leggere il file"); };
    rd.readAsText(file);
  });

  // ------------------------------------------------------------------ pagina
  function render() {
    var tabs = document.querySelectorAll(".src button");
    for (var i = 0; i < tabs.length; i++) tabs[i].setAttribute("aria-selected", String(tabs[i].dataset.src === prefs.src));
    var v = $("view");
    v.textContent = "";
    if (prefs.src === "booking") renderBooking(v); else renderAirbnb(v);
  }
  Array.prototype.forEach.call(document.querySelectorAll(".src button"), function (b) {
    b.addEventListener("click", function () { prefs.src = b.dataset.src; savePrefs(); render(); });
  });
  $("refresh").addEventListener("click", function () { load(); checkUpdate(); });
  $("iaLink").addEventListener("click", function (e) { if (A && A.openExternal) { e.preventDefault(); A.openExternal(this.href); } });
  if (A && A.version) { var ver = el("p", "muted", "Parole " + A.version()); $("method").appendChild(ver); }

  /* indietro di Android: chiude prima l'importazione o la parola aperta */
  window.paroleBack = function () {
    if (ui.pending) { ui.pending = null; render(); return true; }
    if (ui.paste) { ui.paste = false; render(); return true; }
    var open = document.querySelector("details.w[open]");
    if (open) { open.open = false; return true; }
    if ($("method").open) { $("method").open = false; return true; }
    return false;
  };
  /* file CSV condiviso o aperto con Parole da un'altra app */
  window.paroleImport = function (name, text) { startImport(name, String(text || "")); };

  render();
  load();
  checkUpdate();
  if (A && A.ready) A.ready();
})();
