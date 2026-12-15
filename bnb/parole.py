"""Parole degli annunci più votati, per l'app Parole, con lo stesso motore dell'app (parole/web/analisi.js, con node).

- Descrizioni e servizi: dai dati aperti di Inside Airbnb; si rifanno quando esce un'istantanea nuova (si controlla
  al massimo una volta alla settimana) o quando cambia VERSION.
- Titoli: dagli annunci dello scan di ogni giorno (public/listings.json), con l'host preso dall'ultima istantanea,
  così anche lì chi ha molti annunci conta una volta sola.

Risultato: public/parole.json. La corrispondenza annuncio -> host resta in data/parole_host.json.
"""
from __future__ import annotations

import gzip
import io
import json
import os
import shutil
import subprocess
from datetime import date

import pandas as pd

from . import insideairbnb
from .store import Store

VERSION = 3
SOGLIA = 4.8            # "voto superiore a 4,8"
MIN_REV = 10            # un 5,0 su due recensioni dice poco
ENGINE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "parole", "web", "analisi.js")
OPT = {"soglia": SOGLIA, "minRecensioni": MIN_REV, "voci": True, "interi": True, "max": 50, "maxMeno": 30, "minZ": 3, "fdr": 0.05, "esempi": 2}
OPT_TITOLI = {"modo": "confronto", "soglia": SOGLIA, "minRecensioni": MIN_REV, "max": 40, "maxMeno": 25, "minZ": 3, "fdr": 0.1, "esempi": 3}
HOSTS = "data/parole_host.json"


def documents(csv_bytes: bytes) -> list[dict]:
    """Annunci dell'elenco completo di Inside Airbnb: titolo e descrizione, voto (0-5), recensioni, tipo, servizi, host."""
    raw = gzip.decompress(csv_bytes) if csv_bytes[:2] == b"\x1f\x8b" else csv_bytes
    df = pd.read_csv(io.BytesIO(raw), dtype=str, keep_default_na=False)
    col = lambda name: df[name] if name in df.columns else pd.Series([""] * len(df))
    rating = pd.to_numeric(col("review_scores_rating"), errors="coerce")
    reviews = pd.to_numeric(col("number_of_reviews"), errors="coerce").fillna(0).astype(int)
    docs = []
    for lid, name, desc, r, n, kind, am, host in zip(col("id"), col("name"), col("description"), rating, reviews, col("room_type"),
                                                      col("amenities"), col("host_id")):
        try:
            voci = json.loads(am) if am else []
        except ValueError:
            voci = []
        docs.append({"id": lid, "testo": f"{name}. {desc}".strip(), "voto": None if pd.isna(r) else float(r), "recensioni": int(n),
                     "tipo": kind, "voci": [str(v) for v in voci if isinstance(v, str)], "host": host or None})
    return docs


def analyze(docs: list[dict], log=print, opt: dict | None = None) -> dict | None:
    if not shutil.which("node"):
        log("parole: node non disponibile, analisi saltata")
        return None
    p = subprocess.run(["node", ENGINE], input=json.dumps({"docs": docs, "opt": opt or OPT}), capture_output=True,
                       text=True, timeout=900)
    if p.returncode:
        log("parole: analisi non riuscita: " + p.stderr[-400:])
        return None
    return json.loads(p.stdout)


def _checked(store: Store, today: date) -> None:
    state = store.load_state()
    state["parole"] = {"checked": today.isoformat()}
    store.save_state(state)


def _descriptions(store: Store, out: dict, today: date, log) -> dict | None:
    """Analisi delle descrizioni se c'è un'istantanea nuova (o manca), altrimenti None."""
    have = bool(out.get("insiemi"))
    got = dict(insideairbnb.LAST_LISTINGS)
    if got and have and out.get("istantanea") == got["date"]:
        return None
    if not got:
        ps = store.load_state().get("parole") or {}
        if have and ps.get("checked") and (today - date.fromisoformat(ps["checked"])).days < 7:
            return None
        snap = insideairbnb.latest_snapshot(log)
        if not snap:
            return None                      # indice non raggiungibile: si riprova alla prossima scansione
        if have and out.get("istantanea") == snap["date"]:
            _checked(store, today)
            return None
        try:
            got = {"date": snap["date"], "bytes": insideairbnb.fetch_listings(snap)}
        except Exception as e:  # noqa: BLE001
            log(f"parole: elenco di Inside Airbnb non scaricato: {e!r}"[:300])
            return None
    docs = documents(got["bytes"])
    rep = analyze(docs, log)
    if not rep:
        return None
    _checked(store, today)
    store.write_json(HOSTS, {"istantanea": got["date"], "host": {str(d["id"]): d["host"] for d in docs if d["id"] and d["host"]}},
                     compact=True)
    t = rep["insiemi"]["interi"]["lingue"]["tutte"]
    nette = lambda xs: sum(1 for x in xs if x.get("netta"))
    log(f"parole: istantanea {got['date']}, {t['migliori']} interi appartamenti oltre {SOGLIA} e {t['altri']} sotto; "
        f"su {t.get('provate', 0)} parole provate, differenze nette {nette(t['piu'])} per i migliori e {nette(t['meno'])} per gli altri")
    return {"fonte": "Inside Airbnb", "licenza": "CC BY 4.0", "istantanea": got["date"], "annunci": len(docs),
            "con_voto": sum(1 for d in docs if d["voto"] is not None and d["recensioni"] >= MIN_REV), **rep}


def _titles(listings: dict, store: Store, log) -> dict | None:
    """Titoli degli annunci dello scan, con l'host dell'ultima istantanea di Inside Airbnb quando c'è."""
    hosts = (store.read_json(HOSTS, {}) or {}).get("host") or {}
    f = listings.get("fields") or []
    if not all(c in f for c in ("id", "name", "rating", "reviews")):
        return None
    iI, iN, iR, iV = f.index("id"), f.index("name"), f.index("rating"), f.index("reviews")
    docs = [{"testo": str(r[iN]), "voto": float(r[iR]), "recensioni": int(r[iV] or 0), "host": hosts.get(str(r[iI]))}
            for r in listings.get("rows") or [] if r[iN] and isinstance(r[iR], (int, float))]
    res = analyze(docs, log, OPT_TITOLI)
    if not res:
        return None
    return {"generato": listings.get("generated"), "annunci": len(listings.get("rows") or []),
            "con_host": sum(1 for d in docs if d["host"]), **res}


def update(store: Store, cfg: dict, today: date, log=print) -> bool:
    """Aggiorna public/parole.json: descrizioni se c'è un'istantanea nuova, titoli se lo scan ne ha di nuovi."""
    if not cfg["sources"].get("inside_airbnb"):
        return False
    prev = store.read_json("public/parole.json", {}) or {}
    out = dict(prev) if prev.get("versione") == VERSION else {}
    desc = _descriptions(store, out, today, log)
    if desc:
        out.update(desc)
    listings = store.read_json("public/listings.json")
    tit = None
    if listings and (desc or (out.get("titoli") or {}).get("generato") != listings.get("generated")):
        tit = _titles(listings, store, log)
        if tit:
            out["titoli"] = tit
    if not desc and not tit:
        return False
    out.update({"versione": VERSION, "citta": "Bologna", "soglia": SOGLIA, "min_recensioni": MIN_REV, "generato": today.isoformat()})
    store.write_json("public/parole.json", out, compact=True)
    return True
