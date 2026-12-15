"""App Parole: analisi delle descrizioni (motore JS eseguito con node) e aggiornamento di public/parole.json."""
import csv
import gzip
import io
import json
import random
import shutil
import subprocess
from datetime import date

import pytest

from bnb import insideairbnb, parole
from bnb.config import load_settings
from bnb.store import Store

pytestmark = pytest.mark.skipif(not shutil.which("node"), reason="node non disponibile")

BASE = ("appartamento accogliente centro storico cucina attrezzata bagno doccia camera letto matrimoniale soggiorno "
        "divano finestra vista via stazione autobus negozi ristoranti piazza maggiore torri portici università").split()


def fake_listings(n=700, seed=5) -> bytes:
    """Elenco come quello di Inside Airbnb: i migliori parlano di terrazza e self check-in, gli altri di rumore."""
    rnd = random.Random(seed)
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["id", "name", "description", "review_scores_rating", "number_of_reviews", "room_type", "amenities", "host_id"])
    for i in range(n):
        hi = i % 2 == 0
        words = [rnd.choice(BASE) for _ in range(35)]
        extra = []
        if hi and rnd.random() < 0.4:
            extra.append("Terrazza panoramica sui tetti.")
        if hi and rnd.random() < 0.3:
            extra.append("Self check-in con cassetta di sicurezza.")
        if not hi and rnd.random() < 0.35:
            extra.append("La zona è un po' rumorosa la sera.")
        desc = " ".join(words) + ". " + " ".join(extra) + "<br />Il bagno è privato e la cucina ha il forno."
        am = ["Wifi", "Kitchen"] + (["Self check-in"] if rnd.random() < (0.7 if hi else 0.3) else [])
        w.writerow([1000 + i, f"Casa {i}", desc, f"{(4.85 + rnd.random() * 0.15) if hi else (4.2 + rnd.random() * 0.55):.2f}",
                    rnd.randint(3, 200), "Entire home/apt" if rnd.random() < 0.8 else "Private room", json.dumps(am), 5000 + i])
    return gzip.compress(buf.getvalue().encode())


def test_documents_and_report():
    docs = parole.documents(fake_listings())
    assert len(docs) == 700 and docs[0]["testo"].startswith("Casa 0.") and docs[0]["voci"][0] == "Wifi"
    rep = parole.analyze(docs)
    assert set(rep["insiemi"]) == {"interi", "tutti"}
    tutte = rep["insiemi"]["interi"]["lingue"]["tutte"]
    assert tutte["migliori"] > 200 and tutte["altri"] > 200
    top = [x["testo"] for x in tutte["piu"][:4]]
    assert any("terrazza" in t for t in top) and any("self" in t or "check" in t for t in top), top
    assert any("rumorosa" in " ".join([x["testo"]] + x["simili"]) for x in tutte["meno"][:3]), tutte["meno"][:3]
    x = tutte["piu"][0]
    assert 0 < x["quota_migliori"] <= 1 and x["z"] >= 3 and x["esempi"] and x["netta"] is True
    assert all(not y["netta"] or y["z"] >= 3 for y in tutte["piu"])
    flags = [y["netta"] for y in tutte["piu"]]
    assert flags == sorted(flags, reverse=True)          # prima le differenze nette, poi le tendenze
    assert all(len(e.replace("…", "").split()) <= 12 for e in x["esempi"])
    assert "<br" not in json.dumps(rep)
    serv = rep["insiemi"]["interi"]["servizi"]["piu"]
    assert serv and serv[0]["testo"] == "Self check-in"
    # nessuna frase a cavallo di due frasi ("cassetta di sicurezza. il bagno")
    assert not any("sicurezza bagno" in x["testo"] for x in tutte["piu"])


def fake_scan_listings(n=400, seed=9, generated="2026-12-15") -> dict:
    """public/listings.json dello scan: titoli brevi; un'agenzia con 40 annunci dal nome uguale e voti bassi."""
    rnd = random.Random(seed)
    rows = []
    for i in range(n):
        hi = i % 2 == 0
        name = ("Loft con terrazza " if hi and rnd.random() < 0.5 else "Appartamento ") + rnd.choice(["centro", "Santo Stefano", "Bolognina", "Saragozza"])
        rows.append([str(1000 + i), 1, 1, 1.0, 2, 0, 90, 4.9 if hi else 4.6, 30, 0, 44.49, 11.34, name, 0, None])
    for i in range(40):
        rows.append([str(1000 + n + i), 1, 1, 1.0, 2, 0, 90, 4.5, 30, 0, 44.49, 11.34, f"Agenzia Portico Suite {i}", 0, None])
    return {"generated": generated, "fields": ["id", "zone", "bedrooms", "baths", "guests", "guests_est", "price", "rating", "reviews", "fav",
                                               "lat", "lon", "name", "booked", "booked_price"], "rows": rows}


def test_update_descriptions_per_snapshot_titles_daily(tmp_path, monkeypatch):
    cfg = load_settings()
    store = Store(str(tmp_path))
    n = 400
    data = fake_listings(n + 40, seed=9)
    # nell'istantanea gli annunci dell'agenzia (id 1400-1439) hanno tutti lo stesso host
    rows = list(csv.reader(io.StringIO(gzip.decompress(data).decode())))
    for r in rows[1:]:
        if int(r[0]) >= 1000 + n:
            r[-1] = "77"
    buf = io.StringIO()
    csv.writer(buf).writerows(rows)
    data = gzip.compress(buf.getvalue().encode())
    store.write_json("public/listings.json", fake_scan_listings(n))
    calls = []
    monkeypatch.setattr(insideairbnb, "LAST_LISTINGS", {})
    monkeypatch.setattr(insideairbnb, "latest_snapshot", lambda log=print: calls.append("indice") or {"date": "2025-09-27", "listings": "x"})

    def fetch(snap):
        calls.append("elenco")
        insideairbnb.LAST_LISTINGS.update({"date": snap["date"], "bytes": data})
        return data
    monkeypatch.setattr(insideairbnb, "fetch_listings", fetch)
    quiet = lambda *a: None
    today = date(2026, 12, 15)
    assert parole.update(store, cfg, today, log=quiet) is True
    out = store.read_json("public/parole.json")
    assert out["istantanea"] == "2025-09-27" and out["versione"] == parole.VERSION and out["fonte"] == "Inside Airbnb"
    assert out["con_voto"] > 0 and out["insiemi"]["tutti"]["lingue"]["tutte"]["piu"] and out["soglia"] == 4.8
    tit = out["titoli"]
    assert tit["generato"] == "2026-12-15" and tit["con_host"] == n + 40
    assert any("terrazza" in x["testo"] or "loft" in x["testo"] for x in tit["piu"][:2]), tit["piu"][:2]
    assert not any("agenzia" in x["testo"] or "portico" in x["testo"] for x in tit["meno"]), tit["meno"]   # 40 annunci, un host
    assert tit["host_altri"] < tit["altri"]
    hosts = store.read_json(parole.HOSTS)
    assert hosts["istantanea"] == "2025-09-27" and hosts["host"]["1400"] == "77"
    # stessa istantanea e stessi annunci dello scan: niente da rifare
    assert parole.update(store, cfg, today, log=quiet) is False
    # il giorno dopo, senza elenco scaricato: niente indice entro una settimana, ma i titoli nuovi sì
    insideairbnb.LAST_LISTINGS.clear()
    k = len(calls)
    store.write_json("public/listings.json", fake_scan_listings(n, seed=4, generated="2026-12-16"))
    assert parole.update(store, cfg, date(2026, 12, 16), log=quiet) is True and len(calls) == k
    out2 = store.read_json("public/parole.json")
    assert out2["titoli"]["generato"] == "2026-12-16" and out2["istantanea"] == "2025-09-27" and out2["generato"] == "2026-12-16"
    assert parole.update(store, cfg, date(2026, 12, 17), log=quiet) is False and len(calls) == k
    # versione nuova dell'analisi: rifà subito tutto
    monkeypatch.setattr(parole, "VERSION", parole.VERSION + 1)
    assert parole.update(store, cfg, date(2026, 12, 18), log=quiet) is True and "elenco" in calls[k:]


def test_index_unreachable_is_retried_next_run(tmp_path, monkeypatch):
    cfg = load_settings()
    store = Store(str(tmp_path))
    monkeypatch.setattr(insideairbnb, "LAST_LISTINGS", {})
    monkeypatch.setattr(insideairbnb, "latest_snapshot", lambda log=print: None)
    assert parole.update(store, cfg, date(2026, 12, 15), log=lambda *a: None) is False
    assert "parole" not in store.load_state()          # nessun controllo segnato: domani si riprova


def run_js(tmp_path, js):
    f = tmp_path / "t.js"
    f.write_text("const P = require(process.argv[2]);\n" + js)
    return json.loads(subprocess.run(["node", str(f), str(parole.ENGINE)], capture_output=True, text=True, check=True).stdout)


def test_csv_import_in_the_app_engine(tmp_path):
    r = run_js(tmp_path, """const rows = P.parseCSV('Nome;Descrizione;Punteggio\\n"Casa A";"Bella, ""luminosa""\\nterrazza";8,7\\nCasa B;rumorosa;7,2\\n');
    console.log(JSON.stringify({rows, col: P.columns(rows[0]), n: [P.toNumber("8,7"), P.toNumber("Punteggio 8.7"), P.toNumber("8,7/10")],
      c: [P.toCount("1.234 recensioni"), P.toCount("85")], tab: P.parseCSV("a\\tb\\n1\\t2\\n"),
      col2: P.columns(["Hotel", "Reviews", "Score"]), col3: P.columns(["Titolo", "Testo", "Voto", "Numero recensioni"])}));""")
    assert r["rows"][1] == ["Casa A", 'Bella, "luminosa"\nterrazza', "8,7"] and len(r["rows"]) == 3
    assert r["col"] == {"titolo": 0, "testo": 1, "voto": 2, "recensioni": -1}
    assert r["col2"] == {"titolo": -1, "testo": 0, "voto": 2, "recensioni": 1}
    assert r["col3"] == {"titolo": 0, "testo": 1, "voto": 2, "recensioni": 3}
    assert r["n"] == [8.7, 8.7, 8.7] and r["c"] == [1234, 85]
    assert r["tab"] == [["a", "b"], ["1", "2"]]


def test_one_host_with_many_copies_does_not_make_a_keyword(tmp_path):
    """Un'agenzia con 60 annunci tutti uguali e tutti sopra 4,8 non deve far sembrare la sua frase una parola dei migliori."""
    r = run_js(tmp_path, """
    let seed = 3; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const base = "appartamento accogliente centro cucina bagno camera letto soggiorno divano finestra via stazione negozi".split(" ");
    const docs = [];
    for (let i = 0; i < 400; i++) {
      const hi = i % 2 === 0, w = Array.from({length: 25}, () => base[Math.floor(rnd() * base.length)]).join(" ");
      docs.push({testo: w + (hi && rnd() < 0.4 ? ". Terrazza sui tetti." : "") + (rnd() < 0.5 ? " Self check-in." : ""), voto: hi ? 4.9 : 4.6, recensioni: 20, host: "h" + i});
    }
    for (let i = 0; i < 60; i++) docs.push({testo: "Gestito da Agenzia Portico con portineria digitale. " + base.join(" "), voto: 4.95, recensioni: 30, host: "agenzia"});
    const forms = P.prepare(docs);
    const a = P.compare(docs, {soglia: 4.8, minRecensioni: 10, _forms: forms});
    const noHost = docs.map(d => Object.assign({}, d, {host: null}));
    const b = P.compare(noHost, {soglia: 4.8, minRecensioni: 10});
    const again = P.compare(noHost, {soglia: 4.85, minRecensioni: 10});
    console.log(JSON.stringify({a: a.piu.map(x => x.testo), ha: a.host_migliori, ma: a.migliori, b: b.piu.map(x => x.testo),
      again: again.piu.map(x => x.testo), ex: a.piu[0].esempi, checkin: a.piu.concat(a.meno).concat(b.piu).map(x => x.testo).filter(t => t.includes("check"))}));""")
    copied = ("portineria", "agenzia", "gestito", "appartamento accogliente centro")
    assert r["a"] and r["a"][0].startswith("terrazza") and not any(c in t for t in r["a"] for c in copied), r["a"]
    assert any(c in t for t in r["b"][:3] for c in copied), r["b"]          # senza host il testo copiato sale in cima
    assert r["ma"] == 260 and r["ha"] == 201
    assert r["again"] and not any(t.endswith("zz") or t == "terrazz" for t in r["again"])   # forme, non radici
    assert all("Agenzia" not in e for e in r["ex"])
    assert not any(t in ("check", "self check") for t in r["checkin"])


def test_no_difference_means_no_clear_words(tmp_path):
    """Due gruppi scritti allo stesso modo: nessuna differenza netta, al più qualche tendenza segnata come tale."""
    r = run_js(tmp_path, """
    let seed = 99; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const base = "appartamento accogliente centro storico cucina bagno doccia camera letto soggiorno divano finestra vista stazione negozi piazza portici".split(" ");
    const docs = Array.from({length: 800}, () => ({testo: Array.from({length: 30}, () => base[Math.floor(rnd() * base.length)]).join(" "),
      voto: rnd() < 0.5 ? 4.9 : 4.6, recensioni: 20}));
    const r = P.compare(docs, {soglia: 4.8, minRecensioni: 10, esempi: false});
    console.log(JSON.stringify({nette: r.piu.concat(r.meno).filter(x => x.netta).length, tendenze: r.piu.concat(r.meno).filter(x => !x.netta).length,
      zmax: Math.max(0, ...r.piu.concat(r.meno).map(x => Math.abs(x.z)))}));""")
    assert r["nette"] == 0 and r["zmax"] < 4
