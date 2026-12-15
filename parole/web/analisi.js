/* Parole degli alloggi più votati: quali parole e frasi compaiono più spesso negli annunci con voto alto che in
   quelli con voto più basso. Lo usano l'app Parole (titoli dello scanner, file importati da Booking) e lo scan
   (node, descrizioni di Inside Airbnb): lo stesso codice, così i risultati si confrontano.

   Metodo: per ogni parola o frase di 2-3 parole si contano gli annunci che la contengono nei due gruppi, e si
   misura la differenza con il logaritmo del rapporto delle probabilità, con un'informazione a priori di
   Dirichlet (Monroe, Colaresi e Quinn, 2008). Il punteggio z dice quanto la differenza è oltre il caso. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Parole = factory();
})(this, function () {
  "use strict";

  function set(words) { var o = {}; words.split(/\s+/).forEach(function (w) { if (w) o[w] = 1; }); return o; }
  var STOP = {
    it: set("a ad al allo ai agli all alla alle con col coi da dal dallo dai dagli dall dalla dalle di del dello dei degli dell " +
      "della delle in nel nello nei negli nell nella nelle su sul sullo sui sugli sull sulla sulle per tra fra il lo la i gli le " +
      "un uno una un l e ed o od ma se che chi cui non più piu anche come dove quando quanto quanta quanti quante quale quali " +
      "questo questa questi queste quello quella quelli quelle ci vi ne si mi ti li è sono sei siamo siete era erano sarà " +
      "sara essere stato stata stati state ha hanno ho hai abbiamo avete avere aver molto molta molti molte tutto tutta tutti " +
      "tutte ogni altro altra altri altre suo sua suoi sue loro nostro nostra nostri nostre vostro vostra mio mia tuo tua può " +
      "puo possono potete potrete c' tipo così cosi già gia ancora poi qui qua lì li là la dopo prima sempre mai circa ecc " +
      "etc oppure inoltre presso dentro fuori sotto sopra senza verso fino sia nè ne né"),
    en: set("a an the and or but if of in on at to for from by with without about as into over under is are was were be been " +
      "being am do does did have has had having this that these those it its i me my we our ours you your yours he she they " +
      "them their theirs there here which who whom what when where why how all any both each few more most other some such " +
      "no nor not only own same so than too very can will just should now also may might must would could shall s t don etc " +
      "us his her him up out off again further then once one get got also")
  };
  var LETTERS = /[a-zàáâäçèéêëìíîïñòóôöùúûü]+/g;

  /* testo -> parole minuscole: tolti tag HTML, entità, indirizzi web ed email; apostrofi e trattini separano */
  function clean(t) {
    return String(t || "").replace(/<[^>]*>/g, " ").replace(/&[a-z]+;|&#\d+;/gi, " ").replace(/https?:\/\/\S+|www\.\S+|\S+@\S+/gi, " ")
      .toLowerCase().replace(/['’`´]/g, " ").replace(/[-_/]/g, " ");
  }
  /* parole composte che il trattino spezzerebbe: check-in, check-out, wi-fi contano come una parola sola */
  var JOIN = { check: { "in": "checkin", out: "checkout" }, wi: { fi: "wifi" } };
  function merge(tok) {
    var out = [];
    for (var i = 0; i < tok.length; i++) {
      var j = JOIN[tok[i]] && i + 1 < tok.length && JOIN[tok[i]][tok[i + 1]];
      if (j) { out.push(j); i++; } else out.push(tok[i]);
    }
    return out;
  }
  function pretty(f) { return f.replace(/\bcheckin\b/g, "check-in").replace(/\bcheckout\b/g, "check-out").replace(/\bwifi\b/g, "wi-fi"); }
  function tokens(t) { return merge(clean(t).match(LETTERS) || []); }
  /* frasi: le parole di una frase non si legano a quelle della frase dopo (punteggiatura, a capo, tag HTML) */
  function segments(t) {
    return clean(String(t || "").replace(/<[^>]*>/g, " . ")).split(/[.!?;:,()\[\]{}"«»\n\r•·|…+*#=~]+/)
      .map(function (x) { return merge(x.match(LETTERS) || []); }).filter(function (x) { return x.length; });
  }
  /* lingua di un testo: quante parole vuote italiane e inglesi contiene */
  function language(tok) {
    var it = 0, en = 0;
    for (var i = 0; i < tok.length; i++) { if (STOP.it[tok[i]]) it++; if (STOP.en[tok[i]]) en++; }
    if (it + en < 3) return "altro";
    return it >= en ? "it" : "en";
  }
  /* radice leggera, perché luminoso/luminosa/luminosi, camera/camere, apartment/apartments contino insieme */
  function stem(w, lang) {
    if (lang === "altro") w = stem(w, "en");
    if (lang === "en") {
      if (w.length >= 5 && /ies$/.test(w)) return w.slice(0, -3) + "y";
      if (w.length >= 4 && /s$/.test(w) && !/(ss|us|is)$/.test(w)) return w.slice(0, -1);
      return w;
    }
    if (w.length < 4) return w;
    if (/(che|chi)$/.test(w)) return w.slice(0, -3) + "c";
    if (/(ghe|ghi)$/.test(w)) return w.slice(0, -3) + "g";
    var s = w.replace(/[aeiouàèéìòù]+$/, "");
    return s.length >= 3 ? s : w;
  }
  function isStop(w) { return !!(STOP.it[w] || STOP.en[w]); }

  /* chiavi (parole e frasi di 2-3 parole, dentro la stessa frase) di un testo, con la forma con cui compaiono */
  function features(segs, lang, maxN, forms) {
    var keys = {};
    segs.forEach(function (tok) { addFeatures(keys, tok, lang, maxN, forms); });
    return keys;
  }
  function addFeatures(keys, tok, lang, maxN, forms) {
    var st = tok.map(function (w) { return stem(w, lang); });
    for (var i = 0; i < tok.length; i++) {
      for (var n = 1; n <= maxN && i + n <= tok.length; n++) {
        var first = tok[i], last = tok[i + n - 1];
        if (isStop(first) || isStop(last)) continue;
        if (n === 1 && first.length < 3) continue;
        if (n > 1 && (first.length < 2 || last.length < 2)) continue;
        if (n > 1 && tok.slice(i, i + n).every(function (w) { return w === first; })) continue;   // "molto molto"
        var k = st.slice(i, i + n).join(" ");
        if (keys[k]) continue;
        keys[k] = 1;
        if (forms) { var f = tok.slice(i, i + n).join(" "), F = forms[k] || (forms[k] = {}); F[f] = (F[f] || 0) + 1; }
      }
    }
  }

  /* p-valore a due code di z (erfc di Numerical Recipes, errore relativo sotto 1,2e-7) */
  function erfc(x) {
    var z = Math.abs(x), t = 1 / (1 + 0.5 * z);
    var r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 +
      t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
    return x >= 0 ? r : 2 - r;
  }
  function pvalue(z) { return erfc(Math.abs(z) / Math.SQRT2); }

  /* log-odds con prior di Dirichlet sulle frequenze per annuncio: delta e punteggio z */
  function score(a, nA, b, nB, alpha0) {
    var pi = (a + b) / (nA + nB), aw = alpha0 * pi;
    var d = Math.log((a + aw) / (nA - a + alpha0 - aw)) - Math.log((b + aw) / (nB - b + alpha0 - aw));
    var v = 1 / (a + aw) + 1 / (nA - a + alpha0 - aw) + 1 / (b + aw) + 1 / (nB - b + alpha0 - aw);
    return { delta: d, z: d / Math.sqrt(v) };
  }

  /* brevi esempi (la frase e qualche parola intorno, al massimo 12 parole) presi dagli annunci del gruppo indicato */
  function plain(t) {
    return String(t || "").replace(/<[^>]*>/g, " ").replace(/&[a-z]+;|&#\d+;/gi, " ").replace(/https?:\/\/\S+|www\.\S+|\S+@\S+/gi, " ").replace(/\s+/g, " ").trim();
  }
  function examples(docs, form, max) {
    var out = [], words = form.split(" "), seen = {}, hosts = {}, W = words.length;
    for (var i = 0; i < docs.length && out.length < max; i++) {
      var h = docs[i].host;
      if (h != null && h !== "" && hosts[h]) continue;
      var raw = plain(docs[i].testo), low = raw.toLowerCase().replace(/['’`´\-_/]/g, " "), t0 = [], tok = [], m, re = new RegExp(LETTERS.source, "g");
      while ((m = re.exec(low))) t0.push([m[0], m.index, m.index + m[0].length]);
      for (var q = 0; q < t0.length; q++) {
        var jn = JOIN[t0[q][0]] && q + 1 < t0.length && JOIN[t0[q][0]][t0[q + 1][0]];
        if (jn) { tok.push([jn, t0[q][1], t0[q + 1][2]]); q++; } else tok.push(t0[q]);
      }
      var before = out.length;
      for (var j = 0; j + W <= tok.length; j++) {
        var ok = true;
        for (var k = 0; k < W; k++) if (tok[j + k][0] !== words[k]) { ok = false; break; }
        if (!ok) continue;
        var a = Math.max(0, j - 4), b = Math.min(tok.length - 1, j + W - 1 + 4);
        var snip = (a > 0 ? "… " : "") + raw.slice(tok[a][1], tok[b][2]) + (b < tok.length - 1 ? " …" : "");
        if (!seen[snip]) { seen[snip] = 1; out.push(snip); }
        break;
      }
      if (out.length > before && h != null && h !== "") hosts[h] = 1;
    }
    return out;
  }

  /* confronto tra due gruppi di annunci: docs [{testo, voto, recensioni?, host?}]. Chi pubblica molti annunci
     conta come un host solo (ogni suo annuncio pesa 1/n): così un testo copiato su 40 appartamenti della stessa
     agenzia non diventa la "parola dei migliori". Le quote sono quindi quote di host. */
  function compare(docs, opt) {
    opt = opt || {};
    var soglia = opt.soglia, maxN = opt.maxN || 3, alpha0 = opt.alpha0 || 50, minRev = opt.minRecensioni || 0;
    var use = docs.filter(function (d) {
      return typeof d.voto === "number" && isFinite(d.voto) && (d.recensioni == null || !isFinite(d.recensioni) || d.recensioni >= minRev);
    });
    var hasHost = function (d) { return d.host != null && d.host !== ""; }, hosts = {};
    use.forEach(function (d) { if (hasHost(d)) hosts[d.host] = (hosts[d.host] || 0) + 1; });
    /* chiavi già pronte (prepare) solo insieme alle loro forme: senza, le parole uscirebbero come radici */
    var nA = 0, nB = 0, rawA = 0, rawB = 0, uA = {}, uB = {}, hA = 0, hB = 0, cnt = {}, forms = opt._forms || {}, ready = !!opt._forms, K = [];
    var hi = use.map(function (d, i) {
      var keys = ready && d._keys;
      if (!keys) { var segs = segments(d.testo); keys = features(segs, language([].concat.apply([], segs)), maxN, forms); }
      K[i] = keys;
      var top = d.voto > soglia, w = hasHost(d) ? 1 / hosts[d.host] : 1;
      if (top) { nA += w; rawA++; } else { nB += w; rawB++; }
      var u = top ? uA : uB, id = hasHost(d) ? "h" + d.host : "d" + i;
      if (!u[id]) { u[id] = 1; if (top) hA++; else hB++; }
      for (var k in keys) { var c = cnt[k] || (cnt[k] = [0, 0]); c[top ? 0 : 1] += w; }
      return top;
    });
    var res = { migliori: rawA, altri: rawB, host_migliori: hA, host_altri: hB, soglia: soglia, provate: 0, piu: [], meno: [] };
    if (rawA < 5 || rawB < 5 || nA < 3 || nB < 3) return res;
    var minDf = Math.max(opt.minDf || 8, Math.round((opt.minQuota || 0.01) * (nA + nB)));
    /* migliaia di parole provate insieme: alcune passerebbero z = 3 per caso. Una differenza è "netta" se ha z almeno
       opt.minZ e supera il controllo della quota di falsi positivi (Benjamini-Hochberg, opt.fdr, 5% se non indicato);
       le altre con z almeno opt.minTendenza (1,5) restano come tendenze, che possono essere caso */
    var rows = [], tested = 0, fdr = opt.fdr == null ? 0.05 : opt.fdr, minZ = opt.minZ || 3, minT = opt.minTendenza || 1.5;
    for (var k in cnt) {
      var c = cnt[k];
      if (c[0] + c[1] < minDf - 1e-9) continue;
      tested++;
      var s = score(c[0], nA, c[1], nB, alpha0);
      if (Math.abs(s.z) < Math.min(minZ, minT)) continue;
      rows.push({ k: k, a: c[0], b: c[1], z: s.z, d: s.delta, p: pvalue(s.z), netta: false });
    }
    rows.sort(function (x, y) { return x.p - y.p; });
    var cut = fdr > 0 ? -1 : rows.length - 1;
    if (fdr > 0) for (var q = 0; q < rows.length; q++) if (rows[q].p <= (q + 1) / tested * fdr) cut = q;
    rows.forEach(function (r, q) { r.netta = q <= cut && Math.abs(r.z) >= minZ; });
    res.provate = tested;
    /* annunci di ogni candidato: due parole che stanno quasi sempre negli stessi annunci dicono la stessa cosa */
    var cand = {};
    rows.forEach(function (r) { cand[r.k] = []; });
    K.forEach(function (keys, i) { for (var k in keys) if (cand[k]) cand[k].push(i); });
    function overlap(x, y) {
      var X = cand[x], Y = cand[y], i = 0, j = 0, both = 0;
      while (i < X.length && j < Y.length) { if (X[i] === Y[j]) { both++; i++; j++; } else if (X[i] < Y[j]) i++; else j++; }
      return both / (X.length + Y.length - both);
    }
    function form(k) {
      var F = forms[k], best = k, bn = -1;
      if (F) for (var f in F) if (F[f] > bn) { bn = F[f]; best = f; }
      return best;
    }
    function item(r, top, raw, simili) {
      var la = 0, lb = 0, ha = {}, hb = {}, nha = 0, nhb = 0, mine = [];
      cand[r.k].forEach(function (i) {
        var d = use[i], id = hasHost(d) ? "h" + d.host : "d" + i;
        if (hi[i]) { la++; if (!ha[id]) { ha[id] = 1; nha++; } } else { lb++; if (!hb[id]) { hb[id] = 1; nhb++; } }
        if (hi[i] === top) mine.push(d);
      });
      return { k: r.k, testo: pretty(raw), netta: r.netta, migliori: la, altri: lb, host_migliori: nha, host_altri: nhb,
        quota_migliori: Math.round(r.a / nA * 1000) / 1000, quota_altri: Math.round(r.b / nB * 1000) / 1000, z: Math.round(r.z * 100) / 100,
        esempi: opt.esempi === false ? [] : examples(mine, raw, opt.esempi || 2), simili: simili };
    }
    /* una frase che dice la stessa cosa di una già in lista (contenuta o contenitrice con quasi gli stessi annunci, o
       quasi sempre negli stessi annunci) non si ripete: finisce tra le "simili"; tra parola e frase che la contiene
       quasi negli stessi annunci si tiene la frase, che si legge meglio ("self check-in" invece di "self") */
    function pick(list, max, maxT, top) {
      var chosen = [], nS = 0, nT = 0;
      for (var i = 0; i < list.length && (nS < max || nT < maxT); i++) {
        var r = list[i], nr = r.a + r.b, at = -1, contained = false;
        if (r.netta ? nS >= max : nT >= maxT) continue;
        for (var j = 0; j < chosen.length && at < 0; j++) {
          var c = chosen[j].r, nc = c.a + c.b;
          var contains = (" " + r.k + " ").indexOf(" " + c.k + " ") >= 0 || (" " + c.k + " ").indexOf(" " + r.k + " ") >= 0;
          if (contains && Math.abs(nr - nc) <= 0.35 * Math.max(nr, nc)) { at = j; contained = true; }
          else if (overlap(r.k, c.k) >= 0.7) at = j;
        }
        var raw = form(r.k), f = pretty(raw);
        if (at < 0) {
          chosen.push({ r: r, raw: raw, testo: f, simili: [] });
          if (r.netta) nS++; else nT++;
          continue;
        }
        var c0 = chosen[at];
        if (contained && r.netta === c0.r.netta && r.k.split(" ").length > c0.r.k.split(" ").length && nr >= 0.8 * (c0.r.a + c0.r.b)) {
          chosen[at] = { r: r, raw: raw, testo: f, simili: [c0.testo].concat(c0.simili).slice(0, 4) };
        } else if (c0.simili.length < 4 && f !== c0.testo && c0.simili.indexOf(f) < 0) c0.simili.push(f);
      }
      return chosen.map(function (c) { return item(c.r, top, c.raw, c.simili); });
    }
    var maxT = opt.maxTendenze == null ? 20 : opt.maxTendenze;
    rows.sort(function (x, y) { return y.z - x.z; });
    res.piu = pick(rows.filter(function (r) { return r.z > 0; }), opt.max || 50, maxT, true);
    rows.sort(function (x, y) { return x.z - y.z; });
    res.meno = pick(rows.filter(function (r) { return r.z < 0; }), opt.maxMeno || 30, maxT, false);
    return res;
  }

  /* stesso confronto su elenchi di voci già pronte (per esempio i servizi di Airbnb) */
  function compareItems(docs, opt) {
    var d2 = docs.map(function (d) {
      var keys = {};
      (d.voci || []).forEach(function (v) { var k = String(v).trim().toLowerCase(); if (k) keys[k] = 1; });
      return { testo: "", voto: d.voto, recensioni: d.recensioni, host: d.host, _lang: "altro", _keys: keys };
    });
    var r = compare(d2, Object.assign({}, opt, { esempi: false, _forms: opt._forms || {} }));
    var display = {};
    docs.forEach(function (d) { (d.voci || []).forEach(function (v) { var k = String(v).trim().toLowerCase(); if (k && !display[k]) display[k] = String(v).trim(); }); });
    r.piu.concat(r.meno).forEach(function (x) { x.testo = display[x.k] || x.testo; });
    return r;
  }

  /* rapporto completo: per insiemi di annunci (es. interi appartamenti / tutti) e per lingua */
  /* prepara una volta sola chiavi e lingua di ogni annuncio; le forme vanno poi passate a compare come _forms */
  function prepare(docs, maxN) {
    var forms = {};
    docs.forEach(function (d) { var sg = segments(d.testo); d._lang = language([].concat.apply([], sg)); d._keys = features(sg, d._lang, maxN || 3, forms); });
    return forms;
  }
  function report(docs, opt) {
    opt = opt || {};
    opt = Object.assign({}, opt, { _forms: prepare(docs, opt.maxN) });
    var out = { soglia: opt.soglia, min_recensioni: opt.minRecensioni || 0, insiemi: {} };
    (opt.insiemi || [{ id: "tutti", nome: "Tutti", test: null }]).forEach(function (s) {
      var sub = s.test ? docs.filter(s.test) : docs, langs = {};
      langs.tutte = compare(sub, opt);
      ["it", "en"].forEach(function (l) {
        var part = sub.filter(function (d) { return d._lang === l; });
        if (part.length >= 40) langs[l] = compare(part, opt);
      });
      var o = { nome: s.nome, lingue: langs };
      if (opt.voci) o.servizi = compareItems(sub, opt);
      out.insiemi[s.id] = o;
    });
    docs.forEach(function (d) { delete d._lang; delete d._keys; });
    return out;
  }

  /* CSV o TSV (separatore riconosciuto dalla prima riga), campi tra virgolette anche su più righe */
  function parseCSV(text) {
    text = String(text || "").replace(/^﻿/, "");
    var first = text.split(/\r?\n/, 1)[0], best = ",", bn = -1;
    [",", ";", "\t"].forEach(function (s) { var n = first.split(s).length; if (n > bn) { bn = n; best = s; } });
    var rows = [], row = [], cell = "", q = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += ch;
      } else if (ch === '"') q = true;
      else if (ch === best) { row.push(cell); cell = ""; }
      else if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && text[i + 1] === "\n") i++;
        row.push(cell); cell = "";
        if (row.length > 1 || row[0] !== "") rows.push(row);
        row = [];
      } else cell += ch;
    }
    if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }
  /* colonne riconosciute dal nome (la prima che corrisponde, in ordine di preferenza); -1 se manca */
  function columns(header) {
    var low = header.map(function (h) { return String(h).toLowerCase().trim(); }), taken = {};
    function find(list) {
      for (var r = 0; r < list.length; r++) for (var i = 0; i < low.length; i++) if (!taken[i] && list[r].test(low[i])) { taken[i] = 1; return i; }
      return -1;
    }
    var voto = find([/^(voto|punteggio|score|rating|valutazione)$/, /punteggio|voto|score|rating|valutaz|giudizio/]);
    var recensioni = find([/recension|reviews?\b|n\.? ?giudizi|numero/]);
    var testo = find([/descri/, /^(testo|text|annuncio|body)$/, /testo|text|annuncio/]);
    var titolo = find([/titolo|title|^nome|^name|struttura|property|hotel/]);
    if (testo < 0) { testo = titolo; titolo = -1; }
    return { titolo: titolo, testo: testo, voto: voto, recensioni: recensioni };
  }
  /* voto: il primo numero ("8,7", "Punteggio 8.7", "8,7/10"); recensioni: le cifre ("1.234 recensioni") */
  function toNumber(s) { var m = String(s == null ? "" : s).match(/\d+(?:[.,]\d+)?/); return m ? parseFloat(m[0].replace(",", ".")) : NaN; }
  function toCount(s) { var m = String(s == null ? "" : s).replace(/[.,\s'’]/g, "").match(/\d+/); return m ? parseInt(m[0], 10) : NaN; }

  return { tokens: tokens, segments: segments, language: language, stem: stem, features: features, score: score, compare: compare,
    compareItems: compareItems, report: report, prepare: prepare, parseCSV: parseCSV, columns: columns, toNumber: toNumber, toCount: toCount,
    examples: examples, pretty: pretty };
});

/* da riga di comando (lo scan): node analisi.js < {"docs": [...], "opt": {...}} > rapporto (o confronto, con opt.modo) */
if (typeof module === "object" && module.exports && typeof require === "function" && require.main === module) {
  var chunks = [];
  process.stdin.on("data", function (c) { chunks.push(c); });
  process.stdin.on("end", function () {
    var inp = JSON.parse(Buffer.concat(chunks).toString("utf8")), P = module.exports, o = inp.opt || {};
    if (o.interi) o.insiemi = [{ id: "interi", nome: "Interi appartamenti", test: function (d) { return d.tipo === "Entire home/apt"; } },
                               { id: "tutti", nome: "Tutti gli annunci", test: null }];
    process.stdout.write(JSON.stringify(o.modo === "confronto" ? P.compare(inp.docs, o) : P.report(inp.docs, o)));
  });
}
