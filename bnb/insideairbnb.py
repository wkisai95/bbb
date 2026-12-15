"""Inside Airbnb: dati aperti trimestrali (CC BY 4.0), https://insideairbnb.com/get-the-data/

Servono a partire con un catalogo già completo: capienza (ospiti), camere, bagni, soggiorno
minimo e quartiere di ogni annuncio, senza doverli leggere uno per uno da Airbnb.
"""
from __future__ import annotations

import gzip
import io
import math
import re

import numpy as np
import pandas as pd

INDEX_URL = "https://insideairbnb.com/get-the-data/"
UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"}
PATH = "italy/emilia-romagna/bologna"
PROFILE_LEADS = [0, 1, 2, 3, 5, 7, 10, 14, 21, 30, 45, 60, 75, 90, 105, 120, 150, 180, 210, 240, 270, 300, 330, 360]


def find_snapshot(index_html: str, path: str = PATH) -> dict | None:
    """{'date': '2026-09-19', 'listings': url, 'calendar': url} dell'ultima istantanea."""
    urls = set(re.findall(rf"https://data\.insideairbnb\.com/{re.escape(path)}/(\d{{4}}-\d{{2}}-\d{{2}})/data/listings\.csv\.gz", index_html))
    if not urls:
        return None
    d = max(urls)
    base = f"https://data.insideairbnb.com/{path}/{d}"
    return {"date": d, "listings": f"{base}/data/listings.csv.gz", "calendar": f"{base}/data/calendar.csv.gz"}


def parse_baths(text) -> float | None:
    """'1.5 baths' -> 1.5 · 'Shared half-bath' -> 0.5 · '1 private bath' -> 1.0"""
    if not isinstance(text, str) or not text.strip():
        return None
    m = re.search(r"\d+(?:\.\d+)?", text)
    if m:
        return float(m.group())
    return 0.5 if "half" in text.lower() else None


def parse_listings(csv_bytes: bytes) -> pd.DataFrame:
    raw = gzip.decompress(csv_bytes) if csv_bytes[:2] == b"\x1f\x8b" else csv_bytes
    df = pd.read_csv(io.BytesIO(raw), dtype=str, keep_default_na=False)
    out = pd.DataFrame({"id": pd.to_numeric(df["id"], errors="coerce")})
    out["name"] = df.get("name", "")
    out["lat"] = pd.to_numeric(df.get("latitude"), errors="coerce")
    out["lon"] = pd.to_numeric(df.get("longitude"), errors="coerce")
    out["room_type"] = df.get("room_type", "")
    out["guests"] = pd.to_numeric(df.get("accommodates"), errors="coerce")
    out["bedrooms"] = pd.to_numeric(df.get("bedrooms"), errors="coerce")
    out["beds"] = pd.to_numeric(df.get("beds"), errors="coerce")
    out["baths"] = df.get("bathrooms_text", pd.Series([""] * len(df))).map(parse_baths)
    out["min_nights"] = pd.to_numeric(df.get("minimum_nights"), errors="coerce")
    out["rating"] = pd.to_numeric(df.get("review_scores_rating"), errors="coerce")
    out["reviews"] = pd.to_numeric(df.get("number_of_reviews"), errors="coerce").fillna(0)
    out["district"] = df.get("neighbourhood_cleansed", "")
    out["has_availability"] = df.get("has_availability", "") == "t"
    out["kind"] = df.get("property_type", "")
    out = out.dropna(subset=["id"])
    out["id"] = out["id"].astype("int64")
    return out.drop_duplicates("id").reset_index(drop=True)


LAST_LISTINGS: dict = {}      # {"date", "bytes"}: l'ultimo elenco scaricato in questa esecuzione (lo riusa l'analisi delle parole)


def latest_snapshot(log=print) -> dict | None:
    """L'ultima istantanea di Bologna elencata nella pagina dei dati, o None."""
    import requests

    try:
        idx = requests.get(INDEX_URL, headers=UA, timeout=60)
        snap = find_snapshot(idx.text)
        if not snap:
            log("Inside Airbnb: nessuna istantanea di Bologna trovata nella pagina dei dati")
        return snap
    except Exception as e:  # noqa: BLE001
        log(f"Inside Airbnb non raggiungibile: {e!r}"[:300])
        return None


def fetch_listings(snap: dict) -> bytes:
    """Il file completo degli annunci dell'istantanea (compresso), ricordato in LAST_LISTINGS."""
    import requests

    r = requests.get(snap["listings"], headers=UA, timeout=180)
    r.raise_for_status()
    LAST_LISTINGS.clear()
    LAST_LISTINGS.update({"date": snap["date"], "bytes": r.content})
    return r.content


def download(log=print) -> tuple[pd.DataFrame, str] | None:
    """Scarica l'ultima istantanea di Bologna. None se non raggiungibile."""
    try:
        snap = latest_snapshot(log)
        if not snap:
            return None
        df = parse_listings(fetch_listings(snap))
        log(f"Inside Airbnb: istantanea del {snap['date']}, {len(df)} annunci")
        return df, snap["date"]
    except Exception as e:  # noqa: BLE001
        log(f"Inside Airbnb non raggiungibile: {e!r}"[:300])
        return None


def window_factor(calendar_bytes: bytes, listing_ids, nights: int = 2) -> dict | None:
    """Quante "notti indipendenti" pesa una finestra di più notti (nu), dai calendari di Inside Airbnb.

    La ricerca di Airbnb dice se un alloggio è libero per l'intera finestra (es. 2 notti); a chi affitta
    interessa la singola notte. Se le prenotazioni coprissero sempre entrambe le notti, finestra e notte
    si riempirebbero allo stesso ritmo (nu = 1); se le notti fossero indipendenti, la finestra si
    riempirebbe al doppio (nu = 2). Qui lo si misura sui calendari reali, annuncio per annuncio.
    """
    raw = gzip.decompress(calendar_bytes) if calendar_bytes[:2] == b"\x1f\x8b" else calendar_bytes
    df = pd.read_csv(io.BytesIO(raw), usecols=["listing_id", "date", "available"],
                     dtype={"listing_id": "int64", "date": "string", "available": "string"})
    df = df[df["listing_id"].isin(set(int(x) for x in listing_ids))]
    if df.empty:
        return None
    df["a"] = (df["available"] == "t").astype("int8")
    M = df.pivot_table(index="listing_id", columns="date", values="a", aggfunc="max").sort_index(axis=1)
    M = M.fillna(0).to_numpy(dtype=bool)
    M = M[M[:, :180].any(axis=1)]                      # via gli annunci mai disponibili (chiusi)
    if M.shape[0] < 100 or M.shape[1] < 150:
        return None
    night = M[:, :-nights + 1 if nights > 1 else None].mean(axis=0)
    win = np.ones_like(M[:, : M.shape[1] - nights + 1])
    for j in range(nights):
        win = win & M[:, j: M.shape[1] - nights + 1 + j]
    win = win.mean(axis=0)
    upto = min(240, len(night))
    xn, xw = night[:upto] / night[:upto].max(), win[:upto] / win[:upto].max()
    ok = (xn < 0.92) & (xn > 0.05) & (xw > 0.02)
    # solo il tratto in cui la disponibilità cala perché si prenota: più lontano del suo massimo cala per i
    # calendari non ancora aperti, che chiudono la notte e la finestra allo stesso modo e falserebbero il rapporto
    sm = np.convolve(np.pad(win, 3, mode="edge"), np.ones(7) / 7, mode="valid")
    peak = int(np.argmax(sm[:241]))
    near = ok.copy()
    near[min(150, peak):] = False
    if near.sum() >= 10:
        ok = near
    else:
        ok[150:] = False
    if ok.sum() < 10:
        return None
    nu = float(np.median(np.log(xw[ok]) / np.log(xn[ok])))
    return {"nu": round(float(np.clip(nu, 1.0, float(nights))), 3), "raw": round(nu, 3), "listings": int(M.shape[0]),
            "leads": int(ok.sum()), "profile": availability_profile(win)}


def availability_profile(win: np.ndarray) -> list:
    """Disponibilità tipica per anticipo, in log e riferita al suo massimo (0 = il momento più "aperto").

    Vicino alla data cala perché gli alloggi vengono prenotati; molto lontano cala di nuovo perché tanti
    calendari non sono ancora aperti. Media sulla settimana e mediana su una fascia di giorni, per non farsi
    trascinare da un fine settimana o da una fiera.
    """
    sm = np.convolve(np.pad(np.asarray(win, dtype=float), 3, mode="edge"), np.ones(7) / 7, mode="valid")
    pts = []
    for L in PROFILE_LEADS:
        if L >= len(sm):
            break
        half = 0 if L <= 3 else 2 if L <= 10 else 5 if L <= 30 else 10
        pts.append((L, float(np.median(sm[max(0, L - half): L + half + 1]))))
    top = max(v for L, v in pts if L <= 240)
    return [[int(L), round(math.log(max(v, 1e-4) / max(top, 1e-4)), 4)] for L, v in pts]


def download_calendar_factor(snapshot_date: str, listing_ids, nights: int, log=print, path: str = PATH) -> dict | None:
    import requests

    url = f"https://data.insideairbnb.com/{path}/{snapshot_date}/data/calendar.csv.gz"
    try:
        r = requests.get(url, headers=UA, timeout=240)
        r.raise_for_status()
        res = window_factor(r.content, listing_ids, nights)
        log(f"Inside Airbnb, calendari: {res}")
        return res
    except Exception as e:  # noqa: BLE001
        log(f"Inside Airbnb, calendari non utilizzabili: {e!r}"[:300])
        return None
