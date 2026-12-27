"""Millésime v7.1.12 — Cave à Vin pour Home Assistant.

Modèles Gemini  : découverts dynamiquement au démarrage (GET /models sur la clé
                  de l'utilisateur), avec repli sur les modèles stables 2.5 flash.
                  Évite les 404 quand un nom « de pointe » n'existe pas sur la clé.
Sans clé        : Open Food Facts (illimité)

Modèle de données : cellars[] (multi-caves) + wines[] + slots[] + racks[].
Le journal de dégustation (tasting_log) est global ; l'historique de valeur
(value_history) et les capteurs T°/hygro sont propres à chaque cave.
Fonctions issues d'une contribution communautaire (fork v5.5.1) fusionnées.
"""
from __future__ import annotations

import asyncio
import base64
import csv
import copy
import gzip
import hashlib
import json
import logging
import math
import os
import re
import shutil
import threading
import time
import unicodedata
import uuid
from datetime import datetime

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import ConfigEntryNotReady, HomeAssistantError
from homeassistant.helpers.aiohttp_client import async_get_clientsession

_LOGGER = logging.getLogger(__name__)

DOMAIN    = "millesime"
PLATFORMS = ["sensor"]
DATA_FILE = "millesime_data.json"
VERSION   = "8.0.2"
_SAVE_LOCK = threading.Lock()

OFF_UA       = f"Millesime-HA/{VERSION} (github.com/Redsklns/ha-millesime)"
# Deux modèles séparés = deux pools de quota indépendants (free tier)
# Priorité : gemini-3.5-flash-lite (rapide, multimodal, optimisé extraction JSON)
# → gemini-3.6-flash / 3.8-flash → repli 2.5-flash
GEMINI_TEXT_MODEL      = "gemini-3.5-flash-lite"  # repli texte rapide (dispo free tier)
GEMINI_VISION_MODEL    = "gemini-3.5-flash-lite"  # repli vision rapide (multimodal)
GEMINI_TEXT_FALLBACK   = "gemini-2.5-flash"       # repli stable
GEMINI_VISION_FALLBACK = "gemini-2.5-flash"
GEMINI_BASE_URL    = "https://generativelanguage.googleapis.com/v1beta/models/"

# Ordre de PRÉFÉRENCE : à la découverte, on retient les modèles réellement
# disponibles pour la clé API, du meilleur ratio vitesse/coût au repli stable.
_PREF_TEXT = [
    "gemini-3.5-flash-lite", "gemini-3.6-flash", "gemini-3.8-flash",
    "gemini-2.5-flash", "gemini-3.1-flash-lite", "gemini-2.5-flash-lite",
]
_PREF_VISION = [   # modèles multimodaux (lecture d'étiquette)
    "gemini-3.5-flash-lite", "gemini-3.6-flash", "gemini-3.8-flash",
    "gemini-2.5-flash", "gemini-2.5-flash-lite",
]
# Résultat de la découverte, rempli au démarrage (None = pas encore fait)
# Chaîne unique de résolution utilisée par tous les appels.
_GEMINI_MODELS: dict = {"text": None, "vision": None, "discovered": False}
# Quarantaine temporaire par modèle sur 503 / timeout / 429
_MODEL_COOLDOWN: dict[str, float] = {}
_COOLDOWN_SEC = 600.0


async def _discover_gemini_models(hass: HomeAssistant, api_key: str) -> None:
    """Interroge GET /models pour la clé donnée et sélectionne les meilleurs
    modèles texte et vision RÉELLEMENT disponibles. Silencieux et non bloquant :
    en cas d'échec, les listes de repli stables (2.5) restent en vigueur."""
    if not api_key:
        return
    session = async_get_clientsession(hass)
    try:
        async with session.get(
            "https://generativelanguage.googleapis.com/v1beta/models",
            # v7.6.2 : la clé en en-tête, pas dans l'URL — une URL peut finir
            # dans un journal d'erreur, un en-tête non.
            params={"pageSize": "200"},
            headers={"x-goog-api-key": api_key},
            timeout=15,
        ) as resp:
            if resp.status != 200:
                _LOGGER.warning("Millésime — découverte modèles Gemini : HTTP %s, repli sur modèles stables", resp.status)
                return
            data = await resp.json(content_type=None)
    except Exception as exc:
        _LOGGER.warning("Millésime — découverte modèles Gemini impossible (%s), repli stable", exc)
        return

    # Modèles supportant generateContent (on ignore embeddings, imagen, veo…)
    available: set[str] = set()
    for m in data.get("models", []):
        name = (m.get("name") or "").split("/")[-1]
        methods = m.get("supportedGenerationMethods") or m.get("supportedActions") or []
        if name and (not methods or "generateContent" in methods):
            available.add(name)
    if not available:
        _LOGGER.warning("Millésime — découverte modèles : liste vide, repli stable")
        return

    def _pick(prefs: list[str], fallback: str) -> list[str]:
        # Modèles préférés réellement présents, dans l'ordre ; + repli garanti
        chosen = [m for m in prefs if m in available]
        if fallback in available and fallback not in chosen:
            chosen.append(fallback)
        # Filet ultime : au moins un flash 2.5 quelconque présent
        if not chosen:
            chosen = [m for m in sorted(available) if "flash" in m][:2] or sorted(available)[:1]
        return chosen

    _GEMINI_MODELS["text"] = _pick(_PREF_TEXT, GEMINI_TEXT_FALLBACK)
    _GEMINI_MODELS["vision"] = _pick(_PREF_VISION, GEMINI_VISION_FALLBACK)
    _GEMINI_MODELS["discovered"] = True
    _LOGGER.info(
        "Millésime — modèles Gemini découverts : texte=%s | vision=%s",
        _GEMINI_MODELS["text"], _GEMINI_MODELS["vision"],
    )


def _thinking_cfg(model: str) -> dict:
    """Réglage minimal du « raisonnement » (thinking) selon la famille de modèle."""
    m = (model or "").lower()
    if "2.5" in m:
        return {"thinkingConfig": {"thinkingBudget": 0}}
    if m.startswith(("gemini-3.6", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3-flash")):
        return {"thinkingConfig": {"thinkingLevel": "minimal"}}
    if m.startswith(("gemini-4", "gemini-3")):
        return {"thinkingConfig": {"thinkingLevel": "low"}}
    return {}


def _gen_cfg(model: str, base: dict) -> dict:
    """generationConfig complet pour un modèle donné (base + réglage thinking).
    Retire temperature/topP/topK sur Gemini 3.6+ et Gemini 4 (dépréciés par l'API).
    """
    m = (model or "").lower()
    cleaned = dict(base)
    if m.startswith(("gemini-4", "gemini-3.6", "gemini-3.7", "gemini-3.8")):
        for k in ("temperature", "topP", "topK", "top_p", "top_k"):
            cleaned.pop(k, None)
    return {**cleaned, **_thinking_cfg(model)}


def _text_models() -> list[str]:
    """Chaîne de modèles texte à essayer (découverte si dispo, sinon repli stable)."""
    return _GEMINI_MODELS["text"] or [GEMINI_TEXT_MODEL, GEMINI_TEXT_FALLBACK]


def _vision_models() -> list[str]:
    """Chaîne de modèles vision à essayer (découverte si dispo, sinon repli stable)."""
    return _GEMINI_MODELS["vision"] or [GEMINI_VISION_MODEL, GEMINI_VISION_FALLBACK]

# ── Cache ─────────────────────────────────────────────────────────────────────
# Clé texte : évite de refrapper Gemini sur chaque frappe clavier
# Clé photo : une image = une requête, pas de cache utile
_SEARCH_CACHE: dict[str, tuple[float, list]] = {}
_CACHE_TTL = 300  # 5 minutes

# ── Codes d'erreur retournés au frontend ─────────────────────────────────────
# Le frontend affiche un message adapté à chaque code.
ERR_QUOTA_EXCEEDED = "quota_exceeded"   # HTTP 429
ERR_INVALID_KEY    = "invalid_key"      # HTTP 400/401/403
ERR_UNAVAILABLE    = "service_unavailable"  # HTTP 5xx
ERR_PARSE_ERROR    = "parse_error"      # JSON invalide dans la réponse
# v7.1.5 : « service_unavailable » masquait trois pannes très différentes
# (aucun modèle utilisable, délai dépassé, panne serveur) — impossible à
# diagnostiquer pour l'utilisateur comme pour le support. On les sépare.
ERR_NO_MODEL       = "no_model"         # tous les modèles ont répondu 404
ERR_TIMEOUT        = "timeout"          # délai dépassé sur tous les modèles
ERR_TRUNCATED      = "truncated"        # réponse coupée (budget de sortie atteint)

DEFAULT_DATA: dict = {
    "cellars": [{"id": "main", "name": "Millésime", "racks": []}],
    "wines": [],
    "tasting_log": [],
    "exit_log": [],
    # v7.5.0 : coordonnées géocodées par Gemini, partagées par tous les vins
    # qui tombent sur la même clé (un château, une appellation, une région).
    "geo_library": {},
    # v7.6.2 : niveaux d'une superposition comptés depuis la clayette. Une cave
    # neuve naît dans la nouvelle convention : rien à renuméroter.
    "levels_from_bottom": True,
}


# ── Stockage JSON ─────────────────────────────────────────────────────────────

def _path(hass: HomeAssistant) -> str:
    return hass.config.path(DATA_FILE)


def _migrate(data: dict) -> dict:
    """Migre l'ancien format bottles[] vers wines[]+slots[]."""
    if "bottles" not in data or "wines" in data:
        return data
    seen: dict = {}  # (name, vintage, type) -> index dans wines
    wines: list = []
    for b in data.get("bottles", []):
        key = (b.get("name", ""), b.get("vintage", ""), b.get("type", "red"))
        # L'ancien format bottles[] utilisait la clé floor_id
        sl  = {"rack_id": b.get("floor_id", b.get("rack_id", "")), "slot": b.get("slot", 0)}
        if key in seen:
            wines[seen[key]]["slots"].append(sl)
        else:
            seen[key] = len(wines)
            wines.append({
                "id":           b.get("id", _uid()),
                "name":         b.get("name", ""),
                "vintage":      b.get("vintage", ""),
                "type":         b.get("type", "red"),
                "producer":     b.get("producer", ""),
                "appellation":  b.get("appellation", ""),
                "region":       b.get("region", ""),
                "country":      b.get("country", ""),
                "price":        float(b.get("price", 0)),
                "drink_from":   b.get("drink_from", ""),
                "drink_until":  b.get("drink_until", ""),
                "notes":        b.get("notes", ""),
                "tasting_notes":b.get("tasting_notes", ""),
                "food_pairing": b.get("food_pairing", ""),
                "vivino_rating":float(b.get("vivino_rating", 0)),
                "image_url":    b.get("image_url", ""),
                "vivino_url":   b.get("vivino_url", ""),
                "event":        b.get("event", ""),
                "added_date":   b.get("added_date", datetime.now().strftime("%Y-%m-%d")),
                "slots":        [sl],
            })
    data["wines"] = wines
    del data["bottles"]
    _LOGGER.info("Millésime — migration bottles→wines : %d références", len(wines))
    return data


def _migrate_cellars(data: dict) -> bool:
    """Migre le format mono-cave (cellar: {...}) vers le multi-caves (cellars: [...]).

    - L'ancienne cave devient cellars[0] (id « main » conservé pour les capteurs).
    - Le journal de dégustation, global par nature, remonte à la racine.
    Retourne True si les données ont été modifiées."""
    changed = False
    if "cellars" not in data:
        old = data.pop("cellar", None) or {}
        old.setdefault("id", "main")
        old.setdefault("name", "Millésime")
        old.setdefault("racks", [])
        data["cellars"] = [old]
        changed = True
        _LOGGER.info("Millésime — migration mono-cave → multi-caves effectuée")
    for c in data["cellars"]:
        if "id" not in c:
            c["id"] = _uid()
            changed = True
        c.setdefault("name", "Cave")
        c.setdefault("racks", [])
    # Journal de dégustation : global (les dégustations ne dépendent pas d'une cave)
    if "tasting_log" not in data:
        log: list = []
        for c in data["cellars"]:
            log.extend(c.pop("tasting_log", []))
        data["tasting_log"] = sorted(log, key=lambda t: t.get("drunk_date", ""))[-1000:]
        changed = True
    if "exit_log" not in data:
        data["exit_log"] = []
        changed = True
    return changed


def _migrate_racks(data: dict) -> bool:
    """Migre la nomenclature héritée floors/rows/floor_id vers racks/shelves/rack_id.

    Retourne True si les données ont été modifiées."""
    changed = False
    for cellar in data.get("cellars", []):
        if "floors" in cellar:
            cellar["racks"] = cellar.pop("floors")
            changed = True
        for r in cellar.get("racks", []):
            if "rows" in r:
                r["shelves"] = r.pop("rows")
                changed = True
    for w in data.get("wines", []):
        for s in w.get("slots", []):
            if "floor_id" in s:
                s["rack_id"] = s.pop("floor_id")
                changed = True
    if changed:
        _LOGGER.info("Millésime — migration nomenclature floors→racks effectuée")
    return changed


def _migrate_levels(data: dict) -> bool:
    """v7.6.2 — niveaux d'une superposition comptés depuis la clayette.

    Jusqu'en 7.6.1, le premier niveau d'une pile était celui du HAUT : en
    remplissant dans l'ordre, la première bouteille se retrouvait en haut de la
    pile, au-dessus d'une clayette vide (signalé par fafane84). Désormais le
    niveau 1 est celui qui repose sur la clayette.

    Changer la convention sans rien toucher ferait sauter chaque bouteille
    d'une superposition du haut vers le bas. On renumérote donc une seule fois
    les emplacements de ces casiers, pour que chacune reste exactement à la
    place où on la voit. Les autres dispositions ne sont pas concernées (un seul
    niveau), et un emplacement hors du casier n'est pas touché.
    """
    if data.get("levels_from_bottom"):
        return False
    # Elle tourne au CHARGEMENT : une erreur ici ferait retomber _load sur une
    # cave vide, que la sauvegarde suivante écrirait par-dessus la vraie. Une
    # donnée anormale (colonnes vides, texte…) fait donc seulement sauter le
    # casier concerné, et toute erreur imprévue laisse les données intactes,
    # sans drapeau : la migration sera retentée au chargement suivant.
    try:
        work = copy.deepcopy(data)
        racks = {}
        for c in work.get("cellars", []) or []:
            for r in c.get("racks", []) or []:
                if isinstance(r, dict) and r.get("layout") == "stacked":
                    try:
                        levels = max(1, min(4, int(r.get("levels", 1) or 1)))
                        cols = int(r.get("columns", 8) or 8)
                        shelves = int(r.get("shelves", 2) or 2)
                        depth = _rack_depth(r)
                    except (TypeError, ValueError):
                        continue
                    if levels >= 2 and cols >= 1 and shelves >= 1:
                        racks[r.get("id")] = (cols, levels, depth, cols * shelves * levels * depth)
        moved = 0
        for w in work.get("wines", []) or []:
            for s in w.get("slots", []) or []:
                geo = racks.get(s.get("rack_id")) if isinstance(s, dict) else None
                if not geo:
                    continue
                cols, levels, depth, cap = geo
                try:
                    slot = int(s.get("slot", 0))
                except (TypeError, ValueError):
                    continue
                if slot < 0 or slot >= cap:
                    continue
                col, vr = slot % cols, slot // cols
                rank, rest = vr % depth, vr // depth
                level, shelf = rest % levels, rest // levels
                new = ((shelf * levels + (levels - 1 - level)) * depth + rank) * cols + col
                if new != slot:
                    s["slot"] = new
                    moved += 1
    except Exception as exc:  # noqa: BLE001 — jamais au prix du chargement
        _LOGGER.warning("Millésime — renumérotation des superpositions reportée : %s", exc)
        return False
    data.clear()
    data.update(work)
    data["levels_from_bottom"] = True
    _LOGGER.info("Millésime — niveaux de superposition comptés depuis la clayette "
                 "(%d emplacement(s) renuméroté(s), aucune bouteille déplacée)", moved)
    return True


class MillesimeLoadError(Exception):
    """Fichier de données présent mais illisible, sans copie de secours valable."""


def _read_json(path: str) -> dict:
    with open(path, "r", encoding="utf-8") as f:
        data = json.load(f)
    if not isinstance(data, dict):
        raise ValueError("le fichier ne contient pas un objet JSON")
    return data


def _load(hass: HomeAssistant) -> dict:
    """Charge la cave.

    v7.6.2 — Jusqu'ici, toute erreur de lecture renvoyait une cave VIDE, que la
    sauvegarde suivante écrivait par-dessus la vraie. Désormais :
      - fichier absent : cave neuve, ou copie de secours (.bak) si elle existe
        (interruption entre les deux renommages d'une sauvegarde) ;
      - fichier illisible : on le garde de côté (.illisible-<date>) et on repart
        de la copie de secours ; sans copie valable, MillesimeLoadError — rien
        n'est chargé, donc rien ne pourra être écrit par-dessus.
    """
    p = _path(hass)
    bak = p + ".bak"
    restored = False
    if os.path.exists(p):
        try:
            data = _read_json(p)
        except Exception as exc:  # noqa: BLE001 — tout échec de lecture se traite ici
            _LOGGER.error("Millésime — fichier de données illisible (%s) : %s", p, exc)
            try:
                shutil.copy2(p, f"{p}.illisible-{datetime.now():%Y%m%d-%H%M%S}")
            except OSError:
                pass
            if not os.path.exists(bak):
                raise MillesimeLoadError(f"{p} illisible et aucune copie de secours") from exc
            try:
                data = _read_json(bak)
            except Exception as exc2:  # noqa: BLE001
                raise MillesimeLoadError(f"{p} et sa copie de secours sont illisibles") from exc2
            restored = True
            _LOGGER.error("Millésime — cave restaurée depuis la copie de secours %s", bak)
    elif os.path.exists(bak):
        try:
            data = _read_json(bak)
        except Exception as exc:  # noqa: BLE001
            raise MillesimeLoadError(f"copie de secours {bak} illisible") from exc
        restored = True
        _LOGGER.warning("Millésime — fichier principal absent, reprise de %s", bak)
    else:
        return json.loads(json.dumps(DEFAULT_DATA))

    try:
        changed = restored
        if "bottles" in data:
            data = _migrate(data)
            changed = True
        if _migrate_cellars(data):
            changed = True
        if _migrate_racks(data):
            changed = True
        if _migrate_levels(data):
            changed = True
    except Exception as exc:  # noqa: BLE001 — une migration ne doit pas vider la cave
        raise MillesimeLoadError(f"migration des données impossible : {exc}") from exc
    if changed:
        try:
            _save(hass, data)
        except Exception as exc:  # noqa: BLE001 — les données restent en mémoire
            _LOGGER.error("Millésime — données migrées mais pas encore enregistrées : %s", exc)
    return data


def _dump(data: dict) -> str:
    """Instantané JSON compact. À faire sur la boucle : les services modifient
    les données sur la boucle, l'écriture se fait ensuite dans un thread."""
    return json.dumps(data, ensure_ascii=False, separators=(",", ":"))


def _save(hass: HomeAssistant, data) -> None:
    """Écrit la cave (dict, ou texte déjà sérialisé par _dump).

    Écriture atomique : fichier temporaire, fsync, puis la version précédente
    devient la copie de secours (.bak) et le temporaire prend sa place. Une
    erreur REMONTE (v7.6.2) : avant, elle n'était que journalisée, et
    l'utilisateur voyait « ✓ » sur une modification jamais enregistrée.
    """
    text = data if isinstance(data, str) else _dump(data)
    p = _path(hass)
    tmp = f"{p}.tmp.{os.getpid()}.{threading.get_ident()}"
    with _SAVE_LOCK:
        try:
            with open(tmp, "w", encoding="utf-8") as f:
                f.write(text)
                f.flush()
                os.fsync(f.fileno())
            if os.path.exists(p):
                os.replace(p, p + ".bak")
            os.replace(tmp, p)
        except Exception:
            try:
                os.remove(tmp)
            except OSError:
                pass
            raise


def _save_quiet(hass: HomeAssistant, text: str) -> None:
    """Sauvegarde d'arrière-plan (compteur IA) : un échec est journalisé."""
    try:
        _save(hass, text)
    except Exception as exc:  # noqa: BLE001
        _LOGGER.error("Millésime — sauvegarde impossible : %s", exc)


# ── Photos des bouteilles (v7.6.2) ────────────────────────────────────────────
# Jusqu'ici, chaque photo était stockée en base64 DANS le fichier de données :
# 40 à 60 Ko par bouteille, recopiés dans le journal de dégustation, renvoyés à
# chaque écran à chaque rafraîchissement et réécrits à chaque modification.
# Elles deviennent des fichiers, nommés par leur empreinte (une photo identique
# n'est stockée qu'une fois, et son adresse ne change jamais : cache illimité).
PHOTO_DIR = "millesime_photos"
PHOTO_URL = "/millesime/photo"
_PHOTO_NAME = re.compile(r"^[0-9a-f]{32}\.(jpg|png|webp)$")
_PHOTO_DATAURL = re.compile(r"^data:image/(jpeg|jpg|png|webp);base64,", re.I)
PHOTO_MAX_BYTES = 4 * 1024 * 1024


def _photo_dir(hass: HomeAssistant) -> str:
    return hass.config.path(PHOTO_DIR)


def _ensure_dir(path: str) -> None:
    os.makedirs(path, exist_ok=True)


def _store_photo(hass: HomeAssistant, data_url: str) -> str | None:
    """Écrit une photo data:image/...;base64 en fichier, renvoie son adresse.
    None si la donnée est invalide ou trop lourde : l'appelant la garde telle quelle."""
    m = _PHOTO_DATAURL.match(data_url or "")
    if not m:
        return None
    try:
        raw = base64.b64decode(data_url[m.end():], validate=False)
    except (ValueError, TypeError):
        return None
    if not raw or len(raw) > PHOTO_MAX_BYTES:
        return None
    ext = {"jpeg": "jpg", "jpg": "jpg", "png": "png", "webp": "webp"}[m.group(1).lower()]
    name = f"{hashlib.sha256(raw).hexdigest()[:32]}.{ext}"
    folder = _photo_dir(hass)
    path = os.path.join(folder, name)
    if not os.path.exists(path):
        os.makedirs(folder, exist_ok=True)
        tmp = f"{path}.tmp.{os.getpid()}.{threading.get_ident()}"
        with open(tmp, "wb") as f:
            f.write(raw)
        os.replace(tmp, path)
    return f"{PHOTO_URL}/{name}"


def _photo_holders(data: dict):
    """Toutes les fiches qui portent une photo : vins, dégustations, sorties, liste d'achats."""
    for key in ("wines", "tasting_log", "exit_log", "rebuy"):
        for item in data.get(key) or []:
            if isinstance(item, dict):
                yield item


def _pending_photos(data: dict) -> list[tuple[dict, str]]:
    """(fiche, data URL) encore en base64. Rapide : à faire sur la boucle."""
    out = []
    for item in _photo_holders(data):
        v = item.get("image_url")
        if isinstance(v, str) and v.startswith("data:"):
            out.append((item, v))
    return out


def _store_photos(hass: HomeAssistant, urls: list[str]) -> dict[str, str]:
    """Écrit un lot de photos (dans un thread). Renvoie data URL → adresse."""
    done: dict[str, str] = {}
    for u in urls:
        if u in done:
            continue
        try:
            path = _store_photo(hass, u)
        except OSError as exc:
            _LOGGER.warning("Millésime — photo non externalisée : %s", exc)
            path = None
        if path:
            done[u] = path
    return done


def _clean_photos(hass: HomeAssistant, data: dict) -> int:
    """Supprime les fichiers photo qui ne sont plus référencés (au démarrage)."""
    folder = _photo_dir(hass)
    if not os.path.isdir(folder):
        return 0
    used = set()
    for item in _photo_holders(data):
        v = item.get("image_url")
        if isinstance(v, str) and v.startswith(PHOTO_URL + "/"):
            used.add(v.rsplit("/", 1)[-1])
    n = 0
    for name in os.listdir(folder):
        if _PHOTO_NAME.match(name) and name not in used:
            try:
                os.remove(os.path.join(folder, name))
                n += 1
            except OSError:
                pass
    return n


def _uid() -> str:
    return str(uuid.uuid4())[:8]


# ── Helpers multi-caves ───────────────────────────────────────────────────────

def _cellars(d: dict) -> list[dict]:
    """Liste des caves ; garantit qu'il en existe toujours au moins une."""
    cs = d.setdefault("cellars", [])
    if not cs:
        cs.append({"id": "main", "name": "Millésime", "racks": []})
    return cs


def _cellar(d: dict, cellar_id: str | None = None) -> dict:
    """Cave d'identifiant donné, ou la première cave à défaut."""
    cs = _cellars(d)
    if cellar_id:
        for c in cs:
            if c.get("id") == cellar_id:
                return c
    return cs[0]


def _reorder_racks(racks: list[dict], rack_ids) -> list[dict]:
    """Casiers d'une cave dans l'ordre demandé, du haut vers le bas (v7.6.1).

    Tolérant par construction, parce que la liste vient d'un écran qui a pu
    vieillir : un identifiant inconnu ou répété est ignoré, et un casier que la
    liste ne cite pas (ajouté entre-temps depuis un autre appareil) n'est jamais
    perdu — il garde son ordre relatif, à la suite. Aucun casier n'est créé ni
    supprimé : le résultat est toujours une permutation de l'entrée.
    """
    if isinstance(rack_ids, str):
        rack_ids = [p.strip() for p in rack_ids.split(",")]
    by_id = {r.get("id"): r for r in racks}
    out, seen = [], set()
    for rid in rack_ids or []:
        if rid in by_id and rid not in seen:
            out.append(by_id[rid])
            seen.add(rid)
    out.extend(r for r in racks if r.get("id") not in seen)
    return out


def _rack_depth(rk: dict) -> int:
    """Rangées en profondeur : 1, ou 2 pour une clayette profonde (v7.6.0)."""
    try:
        return max(1, min(2, int(rk.get("depth", 1) or 1)))
    except (TypeError, ValueError):
        return 1


X_ROWS_MIN, X_ROWS_MAX = 1, 6


def _x_per(rows: int) -> int:
    """Bouteilles d'un compartiment : une pile de `rows` rangs."""
    return rows * (rows + 1) // 2


def _rack_xrows(rk: dict) -> int:
    """Taille d'un casier en X : le nombre de rangs d'un compartiment (v7.6.0).

    Un cube barré d'une croix n'a qu'une taille. Ses quatre compartiments sont
    le même triangle tourné d'un quart de tour : ils tiennent tous autant de
    bouteilles, et ce nombre découle du diamètre d'une 75 cl rapporté au côté du
    cube. D'où les tailles du commerce : 4, 12, 24, 40, 60, 84.
    """
    raw = rk.get("xrows")
    if raw is not None:
        try:
            return max(X_ROWS_MIN, min(X_ROWS_MAX, int(raw)))
        except (TypeError, ValueError):
            return 3
    # Casiers créés avec la saisie des quatre capacités (7.6.0 de développement)
    caps = rk.get("xcaps")
    if not caps:
        return 3                      # le cube de 24, le plus répandu
    biggest = 0
    for v in caps[:4]:
        try:
            biggest = max(biggest, int(v))
        except (TypeError, ValueError):
            pass
    for k in range(X_ROWS_MIN, X_ROWS_MAX + 1):
        if _x_per(k) >= biggest:
            return k
    return X_ROWS_MAX


X_SIZE_MIN, X_SIZE_MAX = 1, 4


def _rack_xsize(rk: dict) -> int:
    """Taille d'un cube en X à losange (v7.6.2) : bouteilles par côté d'un des
    quatre petits carrés du centre. Absente ou illisible : 2, le cube de 24."""
    try:
        return max(X_SIZE_MIN, min(X_SIZE_MAX, int(rk.get("xsize", 2))))
    except (TypeError, ValueError):
        return 2


def _diamond_total(k: int) -> int:
    """Cube à losange : 4 carrés de k × k, 8 triangles de k−1 rangs."""
    return 4 * k * k + 8 * _x_per(k - 1)


def _rack_capacity(rk: dict) -> int:
    """Capacité d'un casier.

    Casier en X : quatre compartiments identiques, il n'a ni colonne ni étagère.
    Sinon : colonnes × étagères × niveaux (superposition) × profondeur.
    """
    if rk.get("layout") == "x_rack":
        return 4 * _x_per(_rack_xrows(rk))
    if rk.get("layout") == "x_diamond":
        return _diamond_total(_rack_xsize(rk))
    levels = max(1, min(4, int(rk.get("levels", 1) or 1)))
    return rk.get("columns", 8) * rk.get("shelves", 2) * levels * _rack_depth(rk)


def _slot_taken(d: dict, rack_id: str, slot: int,
                exclude_wine_id: str | None = None,
                exclude_slot_idx: int | None = None) -> bool:
    """Retourne True si l'emplacement est déjà occupé dans ce casier."""
    for w in d.get("wines", []):
        for i, s in enumerate(w.get("slots", [])):
            if s["rack_id"] == rack_id and s["slot"] == slot:
                if w["id"] == exclude_wine_id and exclude_slot_idx is not None and i == exclude_slot_idx:
                    continue
                return True
    return False


def _call_rack_id(call: "ServiceCall", default: str = "") -> str:
    """rack_id depuis l'appel de service ; floor_id accepté en alias déprécié."""
    v = call.data.get("rack_id", call.data.get("floor_id"))
    return default if v is None else v


def _mk_slot(rack_id: str, slot: int, comment=None, size=None) -> dict:
    """Construit un emplacement ; commentaire et format optionnels, propres à la bouteille."""
    s = {"rack_id": rack_id, "slot": slot}
    if comment:
        s["comment"] = str(comment)
    if size:
        s["size"] = str(size)
    return s


# ── Import Vinotag (fichier millesime_import.csv) ─────────────────────────────

VINOTAG_TYPES = {
    "wine_red": "red", "wine_white": "white", "wine_rose": "rose",
    "wine_white_sweet": "dessert", "wine_red_sweet": "dessert",
    "wine_sparkling": "sparkling", "champagne": "sparkling",
}
VINOTAG_COUNTRIES = {
    "fr": "France", "it": "Italie", "es": "Espagne", "pt": "Portugal",
    "de": "Allemagne", "ch": "Suisse", "us": "États-Unis", "ar": "Argentine",
    "cl": "Chili", "au": "Australie", "za": "Afrique du Sud", "nz": "Nouvelle-Zélande",
}
VINOTAG_REGIONS = {
    "vallee_du_rhone": "Vallée du Rhône", "sud_ouest": "Sud-Ouest",
    "val_de_loire": "Val de Loire", "bourgogne": "Bourgogne", "bordeaux": "Bordeaux",
    "provence": "Provence", "alsace": "Alsace", "champagne": "Champagne",
    "languedoc_roussillon": "Languedoc-Roussillon", "beaujolais": "Beaujolais",
    "jura": "Jura", "savoie": "Savoie", "corse": "Corse",
}
_VT_MONTHS = {"jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6,
              "jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12}


def _vt_year(value) -> str:
    """Extrait l'année d'une date Vinotag (« Mon Mar 03 2031 » → « 2031 »)."""
    m = re.findall(r"\d{4}", str(value or ""))
    return m[-1] if m else ""


def _vt_date(value) -> str:
    """« Fri Jan 12 2024 » → « 2024-01-12 » (sans dépendre de la locale)."""
    m = re.match(r"^\w{3}\s+(\w{3})\s+(\d{1,2})\s+(\d{4})$", str(value or "").strip())
    if not m:
        return ""
    mo = _VT_MONTHS.get(m.group(1).lower())
    return f"{m.group(3)}-{mo:02d}-{int(m.group(2)):02d}" if mo else ""


def _vt_num(*values) -> float:
    """Premier nombre valable parmi les valeurs (virgule décimale acceptée)."""
    for v in values:
        try:
            f = float(str(v).replace(",", ".").strip())
            if f > 0:
                return f
        except (TypeError, ValueError):
            continue
    return 0.0


def _normalize(text: str) -> str:
    t = "".join(
        c for c in unicodedata.normalize("NFD", text.lower())
        if unicodedata.category(c) != "Mn"
    )
    t = re.sub(r"\b(19|20)\d{2}\b", "", t)
    return re.sub(r"\s+", " ", t).strip()


# ── Prompt Gemini (partagé texte + photo) ────────────────────────────────────

_GEMINI_SYSTEM = """\
Tu es un expert mondial en vins et sommelière.
Retourne UNIQUEMENT un tableau JSON valide [], sans markdown ni backticks.
Chaque objet doit avoir exactement ces champs (string, jamais null) :
  name, vintage, type, shape, appellation, region, country, producer,
  tasting_notes, food_pairing, drink_from, drink_until, vivino_rating, price,
  grapes,
  aroma_profile, structure_profile
Règles :
- type : "red" | "white" | "rose" | "sparkling" | "dessert" uniquement
- shape : forme de la bouteille, "bordeaux" | "bourgogne" | "champagne" | "flute" | "rose" | "loire" | "" (vide si incertain). Bordeaux=épaules marquées ; bourgogne=épaules tombantes ; champagne=épaisse à base large ; flute=fine et haute (Alsace) ; rose=type Provence ; loire=ligérienne
- vintage / drink_from / drink_until : "YYYY" ou ""
- drink_from / drink_until : fenêtre d'apogée RESSERRÉE et réaliste, calculée depuis
  le millésime selon le potentiel de garde réel (appellation, classement, millésime).
  Largeur typique 3 à 6 ans (vins courants), 6 à 10 ans (grands vins de garde),
  1 à 3 ans (primeurs, rosés, blancs vifs). JAMAIS plus de 12 ans d'écart.
  Exemples : Beaujolais 2023 → 2024-2026 ; Chablis 1er cru 2020 → 2023-2028 ;
  Margaux grand cru 2015 → 2025-2035. Éviter les fenêtres vagues type 2025-2045.
- vivino_rating : décimal 0.0–5.0 (0 si inconnu)
- price : prix moyen constaté en euros, UNIQUEMENT le nombre décimal (ex: 18.5). 0.0 si inconnu. Jamais de texte.
- tasting_notes : 1–2 phrases en français (arômes, texture, finale)
- food_pairing : 2–3 accords en français séparés par des virgules
- aroma_profile : répartition aromatique du vin sur EXACTEMENT ces 11 séries
  aromatiques œnologiques (dans cet ordre, séparées par |, total = 100, familles à 0 omises) :
  Fruité, Floral, Végétal, Minéral, Épicé, Boisé, Empyreumatique, Animal, Fermentaire, Sous-bois, Évolution.
  Format STRICT "Famille:NN" — exemple : "Fruité:45|Boisé:20|Épicé:15|Minéral:10|Évolution:10".
  Estimation typique du profil au stade actuel du vin ; "" si vraiment inconnu.
- structure_profile : profil de STRUCTURE en bouche sur EXACTEMENT ces 6 axes
  de dégustation, chacun noté de 0 à 100 indépendamment (PAS un total de 100),
  séparés par |, dans cet ordre : Tanins, Corps, Acidité, Gras, Alcool, Persistance.
  Format STRICT "Axe:NN" — exemple : "Tanins:70|Corps:65|Acidité:48|Gras:40|Alcool:60|Persistance:55".
  Tanins ≤ 15 pour les blancs/effervescents. Estimation au stade actuel ; "" si inconnu.
- Couvrir différents millésimes si possible
- Priorité : vins français > européens > mondiaux\
"""

# ── Prompt ALLÉGÉ pour la recherche interactive (v7.1.8) ─────────────────────
# POURQUOI DEUX PROMPTS : le schéma complet ci-dessus (16 champs, dont un profil
# aromatique sur 11 séries et une structure sur 6 axes) coûte 300 à 400 tokens
# PAR VIN. Multiplié par 6 résultats, la réponse dépassait le budget de sortie
# et revenait COUPÉE EN PLEIN MILIEU — d'où les « parse_error » signalés en
# 7.1.7 alors que Gemini répondait parfaitement.
# La recherche interactive (ajout d'un vin) n'a pas besoin de ces deux profils :
# ils ne servent qu'une fois le vin retenu, et « ♻️ Compléter les fiches » les
# remplit ensuite. On les retire donc ICI SEULEMENT — le prompt complet reste
# utilisé par le rattrapage, qui ne traite qu'un vin à la fois.
_GEMINI_SYSTEM_LIGHT = """\
Tu es un expert mondial en vins et sommelière.
Retourne UNIQUEMENT un tableau JSON valide [], sans markdown ni backticks.
Chaque objet doit avoir exactement ces champs (string, jamais null) :
  name, vintage, type, shape, appellation, region, country, producer,
  tasting_notes, food_pairing, drink_from, drink_until, vivino_rating, price,
  grapes, alcohol
Règles :
- type : "red" | "white" | "rose" | "sparkling" | "dessert" uniquement
- shape : forme de la bouteille, "bordeaux" | "bourgogne" | "champagne" | "flute" | "rose" | "loire" | "" (vide si incertain). Bordeaux=épaules marquées ; bourgogne=épaules tombantes ; champagne=épaisse à base large ; flute=fine et haute (Alsace) ; rose=type Provence ; loire=ligérienne
- vintage / drink_from / drink_until : "YYYY" ou ""
- drink_from / drink_until : fenêtre d'apogée RESSERRÉE et réaliste, calculée depuis
  le millésime selon le potentiel de garde réel. Largeur typique 3 à 6 ans (vins
  courants), 6 à 10 ans (grands vins de garde), 1 à 3 ans (primeurs, rosés,
  blancs vifs). JAMAIS plus de 12 ans d'écart.
- vivino_rating : décimal 0.0–5.0 (0 si inconnu)
- price : prix moyen constaté en euros, UNIQUEMENT le nombre décimal (ex: 18.5). 0.0 si inconnu.
- grapes : cépages de l'assemblage, séparés par des virgules (ex: "Merlot, Cabernet Sauvignon").
  Chaîne vide si inconnu. Nom du cépage seul, sans pourcentage.
- alcohol : degré d'alcool en % vol, nombre décimal (ex: 13.5). Sur une PHOTO : uniquement
  le degré imprimé et lisible sur l'étiquette. Recherche par NOM : uniquement si tu connais
  avec certitude celui de CE millésime précis. Sinon 0. N'estime et n'invente JAMAIS ce chiffre.
- tasting_notes : 1 phrase courte en français
- food_pairing : 2 accords en français séparés par une virgule
- Couvrir différents millésimes si possible
- Priorité : vins français > européens > mondiaux\
"""


def _safe_float(value, default: float = 0.0) -> float:
    try:
        return float(str(value).replace(",", ".")) if value else default
    except (ValueError, TypeError):
        return default


def _alcohol(value) -> float:
    """Degré d'alcool en % vol, au dixième (« 13,5 % vol. » → 13.5). 0 = non renseigné."""
    m = re.search(r"\d+(?:[.,]\d+)?", str(value if value is not None else ""))
    deg = _safe_float(m.group(0)) if m else 0.0
    return round(deg, 1) if 0 < deg <= 25 else 0.0


# Champs d'un vin qu'un service peut modifier (update_wine et update_bottle)
_WINE_FIELDS = (
    "name", "vintage", "type", "appellation", "region", "producer",
    "country", "price", "drink_from", "drink_until", "notes",
    "tasting_notes", "food_pairing", "event", "vivino_rating",
    "image_url", "vivino_url", "size", "favorite", "shape", "gifted_by",
    "grapes",                          # v7.1.9 : cépages (liste séparée par virgules)
    "provenance_type", "provenance",   # v7.5.0 : d'où vient la bouteille
    "alcohol",                         # v8.0.0 : degré d'alcool (% vol)
    "price_paid",                      # v8.0.2 : prix payé par bouteille, distinct de la valeur
)


def _paid(value) -> float:
    """Prix d'achat en euros, au centime ; 0 = non renseigné."""
    p = _safe_float(value)
    return round(p, 2) if 0 < p < 1_000_000 else 0.0


# Liste « À racheter » (v8.0.2) : ce qu'il faut garder d'un vin sorti de la cave
# pour le reconnaître chez le caviste et le remettre en cave sans rien ressaisir
_REBUY_FIELDS = (
    "wine_id", "name", "vintage", "type", "shape", "producer", "appellation",
    "region", "country", "grapes", "size", "price", "price_paid", "alcohol",
    "provenance_type", "provenance", "food_pairing", "tasting_notes",
    "vivino_rating", "image_url",
)
_WINE_TYPE_KEYS = ("red", "white", "rose", "sparkling", "dessert")
IMPORT_RACK = "À ranger"


def _qty(value, default: int = 1, top: int = 999) -> int:
    try:
        return max(1, min(top, int(float(value))))
    except (TypeError, ValueError, OverflowError):
        return default


def _update_wine_fields(d: dict, w: dict, values: dict) -> None:
    """Reporte sur le vin les champs connus présents dans l'appel de service."""
    for k in _WINE_FIELDS:
        if k not in values:
            continue
        v = values[k]
        if k == "region":
            # v7.1.8 : graphie majoritaire de la cave (« Vallée de la Loire » /
            # « Vallée De La Loire » ne font qu'une région)
            v = _canonical_region(d, v)
        elif k == "alcohol":
            v = _alcohol(v)
        elif k == "price_paid":
            v = _paid(v)
        w[k] = v


def _snapshot_values(d: dict, *, force: bool = False) -> bool:
    """Relève la valeur de chaque cave dans son historique (un point par jour).

    Appelé à chaque modification enregistrée (v8.0.0) : le point du jour est mis à
    jour, et rien n'est ajouté tant que la valeur et le nombre de bouteilles n'ont
    pas bougé. force=True (bouton « Enregistrer la valeur ») écrit le point du jour
    dans tous les cas. Retourne True si un historique a changé.
    """
    today = datetime.now().strftime("%Y-%m-%d")
    changed = False
    for cellar in _cellars(d):
        rack_ids = {r.get("id") for r in cellar.get("racks", [])}
        value, cost, paid, bottles = 0.0, 0.0, False, 0
        for w in d.get("wines", []):
            n = sum(1 for sl in w.get("slots", []) if sl.get("rack_id") in rack_ids)
            bottles += n
            price = _safe_float(w.get("price"))
            value += price * n
            # Prix d'achat inconnu : compté à la valeur actuelle, sans effet sur la plus-value
            bought = _paid(w.get("price_paid"))
            paid = paid or bool(bought and n)
            cost += (bought or price) * n
        value = round(value, 2)
        # Tant qu'aucun prix d'achat n'est saisi, il n'y a pas de seconde courbe
        point = {"value": value, "bottles": bottles, **({"cost": round(cost, 2)} if paid else {})}
        history = cellar.get("value_history") or []
        last = max(history, key=lambda h: str(h.get("date", "")), default=None)
        if not force:
            if last is None and not bottles:
                continue                       # cave encore vide : rien à relever
            if last and all(last.get(k) == point.get(k) for k in ("value", "bottles", "cost")):
                continue
        history = [h for h in history if h.get("date") != today]
        history.append({"date": today, **point})
        # Garder les 365 derniers points
        cellar["value_history"] = sorted(history, key=lambda h: str(h.get("date", "")))[-365:]
        changed = True
    return changed


def _json_salvage(txt: str):
    """Récupère ce qui est exploitable dans un JSON incomplet (v7.1.8).

    POURQUOI : quand la réponse est coupée par la limite de tokens, elle
    s'arrête en plein milieu d'un champ. `json.loads` refuse alors TOUT, et
    l'utilisateur ne voit rien — alors que les premiers vins de la liste sont
    parfaitement complets. On récupère donc les objets entiers et on abandonne
    seulement le dernier, tronqué.

    Retourne l'objet/tableau récupéré, ou None si rien n'est exploitable.
    """
    if not txt:
        return None
    s = txt.strip()

    # Cas 1 — tableau : on extrait les objets de premier niveau complets
    if s.startswith("["):
        objs, depth, start, in_str, esc = [], 0, None, False, False
        for i, ch in enumerate(s):
            if in_str:
                if esc:
                    esc = False
                elif ch == "\\":
                    esc = True
                elif ch == '"':
                    in_str = False
                continue
            if ch == '"':
                in_str = True
            elif ch == "{":
                if depth == 0:
                    start = i
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0 and start is not None:
                    frag = s[start:i + 1]
                    try:
                        objs.append(json.loads(frag))
                    except Exception:
                        pass                     # objet malformé → ignoré
                    start = None
        return objs or None

    # Cas 2 — objet unique : on tente de le refermer proprement
    if s.startswith("{"):
        for cut in range(len(s), 0, -1):
            frag = s[:cut].rstrip().rstrip(",")
            for suffix in ("", "}", '"}', "]}", '"]}'):
                try:
                    return json.loads(frag + suffix)
                except Exception:
                    continue
            if len(s) - cut > 4000:              # garde-fou : on n'insiste pas
                break
    return None


def _gemini_text(data: dict) -> tuple[str, str]:
    """Texte utile d'une réponse Gemini + finishReason (v7.1.6).

    POURQUOI : le code lisait `parts[0].text`, ce qui est faux dès que le modèle
    raisonne. L'API peut placer en première position une partie de RÉFLEXION
    (marquée `thought: true`) ou une partie au texte VIDE portant la signature
    de raisonnement — on récupérait alors une chaîne vide et tout finissait en
    « parse_error ». On parcourt donc TOUTES les parties, on écarte celles de
    réflexion, et on concatène le reste.
    """
    cand = (data.get("candidates") or [{}])[0] or {}
    finish = cand.get("finishReason") or ""
    parts = (cand.get("content") or {}).get("parts") or []
    chunks = []
    for p in parts:
        if not isinstance(p, dict) or p.get("thought"):
            continue                       # partie de raisonnement → jamais la réponse
        t = p.get("text")
        if isinstance(t, str) and t.strip():
            chunks.append(t)
    return "".join(chunks), finish


def _gemini_payload(data: dict):
    """JSON d'une réponse Gemini, tolérant aux enrobages (v7.1.6).

    Gère les cas réels observés : blocs ```json, préfixe « THOUGHT: » laissé
    dans le texte par certains modèles, et texte parasite avant/après l'objet.
    Lève ValueError avec un motif exploitable dans les logs.
    """
    raw, finish = _gemini_text(data)
    if not raw.strip():
        raise ValueError(f"réponse vide (finishReason={finish or '?'})")
    txt = re.sub(r"^```(?:json)?\s*", "", raw.strip())
    txt = re.sub(r"\s*```$", "", txt).strip()
    if "THOUGHT:" in txt:                  # raisonnement laissé en clair
        txt = txt.split("THOUGHT:")[-1].strip()
    try:
        return json.loads(txt)
    except Exception:
        pass
    # Recours 1 : isoler le plus grand bloc { … } ou [ … ]
    for op, cl in (("{", "}"), ("[", "]")):
        i, j = txt.find(op), txt.rfind(cl)
        if i != -1 and j > i:
            try:
                return json.loads(txt[i:j + 1])
            except Exception:
                continue
    # Recours 2 (v7.1.8) : réponse coupée par la limite de tokens → on sauve
    # ce qui est complet plutôt que de tout perdre
    salvaged = _json_salvage(txt)
    if salvaged:
        _LOGGER.warning(
            "Gemini — réponse coupée (finishReason=%s), contenu partiel récupéré", finish or "?")
        return salvaged
    raise ValueError(f"JSON introuvable (finishReason={finish or '?'}, {len(raw)} car.)")


def _parse_gemini_response(raw: str, source: str, finish: str = "") -> tuple[list[dict], str | None]:
    """Parse la réponse JSON de Gemini.

    v7.1.8 : en cas de réponse COUPÉE (limite de tokens), on récupère les vins
    complets au lieu de tout rejeter, et on journalise le finishReason — sans
    lui, ce chemin était aveugle et une troncature ressemblait à un bug de
    format (cause des « parse_error » de la 7.1.7).

    Retourne (résultats, code_erreur_ou_None).
    """
    if not raw:
        _LOGGER.warning("Gemini — réponse vide (%s, finishReason=%s)", source, finish or "?")
        return [], ERR_TRUNCATED if finish == "MAX_TOKENS" else ERR_PARSE_ERROR

    # Nettoyer les backticks résiduels
    raw = re.sub(r"^```(?:json)?\s*", "", raw.strip())
    raw = re.sub(r"\s*```$", "", raw)

    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        # Réponse probablement tronquée : on sauve les objets entiers
        parsed = _json_salvage(raw)
        if parsed:
            _LOGGER.warning(
                "Gemini — réponse coupée (%s, finishReason=%s) : %d résultat(s) récupéré(s)",
                source, finish or "?", len(parsed) if isinstance(parsed, list) else 1,
            )
        else:
            _LOGGER.warning(
                "Gemini — JSON illisible (%s, finishReason=%s, %d car.) : %.200s",
                source, finish or "?", len(raw), raw,
            )
            return [], ERR_TRUNCATED if finish == "MAX_TOKENS" else ERR_PARSE_ERROR

    if not isinstance(parsed, list):
        parsed = [parsed]

    results = []
    valid_types = {"red", "white", "rose", "sparkling", "dessert"}
    for w in parsed:
        if not isinstance(w, dict) or not str(w.get("name", "")).strip():
            continue
        results.append({
            "name":          str(w.get("name", "")).strip(),
            "vintage":       str(w.get("vintage", "") or ""),
            "type":          w.get("type") if w.get("type") in valid_types else "red",
            "shape":         (w.get("shape") if w.get("shape") in ("bordeaux","bourgogne","champagne","flute","rose","loire") else ""),
            "appellation":   str(w.get("appellation", "") or ""),
            "region":        str(w.get("region", "") or ""),
            "country":       str(w.get("country", "") or ""),
            "producer":      str(w.get("producer", "") or ""),
            "tasting_notes": str(w.get("tasting_notes", "") or ""),
            "food_pairing":  str(w.get("food_pairing", "") or ""),
            "drink_from":    str(w.get("drink_from", "") or ""),
            "drink_until":   str(w.get("drink_until", "") or ""),
            "grapes":        str(w.get("grapes", "") or ""),      # v7.1.9
            "aroma_profile": str(w.get("aroma_profile", "") or ""),
            "structure_profile": str(w.get("structure_profile", "") or ""),
            "vivino_rating": round(_safe_float(w.get("vivino_rating")), 1),
            "price":         round(_safe_float(w.get("price")), 2),
            "alcohol":       _alcohol(w.get("alcohol")),
            "image_url":     "",
            "vivino_url":    "",
        })
    return results, None


def _bump_ai_usage(hass: HomeAssistant, api_data: dict | None) -> dict:
    """Cumule la consommation de tokens Gemini du jour (usageMetadata) dans le
    fichier de données, SANS émettre d'événement (pas de re-rendu de la carte).
    Remise à zéro automatique au changement de date. Retourne le cumul du jour
    et l'usage de l'appel courant, pour affichage dans la fenêtre de progression."""
    meta = (api_data or {}).get("usageMetadata", {}) or {}
    call_usage = {
        "prompt": int(meta.get("promptTokenCount", 0) or 0),
        "output": int(meta.get("candidatesTokenCount", 0) or 0)
                  + int(meta.get("thoughtsTokenCount", 0) or 0),
    }
    today = datetime.now().strftime("%Y-%m-%d")
    day = {"date": today, "prompt": 0, "output": 0, "calls": 0}
    try:
        for v in (hass.data.get(DOMAIN) or {}).values():
            if isinstance(v, dict) and "data" in v:
                d = v["data"]
                au = d.setdefault("ai_usage", {})
                if au.get("date") != today:
                    au.clear()
                    au.update({"date": today, "prompt": 0, "output": 0, "calls": 0})
                au["prompt"] += call_usage["prompt"]
                au["output"] += call_usage["output"]
                au["calls"]  += 1
                day = dict(au)
                # Persistance silencieuse : instantané pris ici, sur la boucle,
                # puis écriture dans un thread (un échec est journalisé).
                hass.async_add_executor_job(_save_quiet, hass, _dump(d))
                break
    except Exception as exc:  # le compteur ne doit jamais casser un appel IA
        _LOGGER.debug("Millésime — compteur tokens: %s", exc)
    return {"call": call_usage, "day": day}


def _gemini_error_code(status: int) -> str:
    """Convertit un code HTTP Gemini en code d'erreur Millésime."""
    if status == 429:
        return ERR_QUOTA_EXCEEDED
    if status in (400, 401, 403):
        return ERR_INVALID_KEY
    return ERR_UNAVAILABLE


async def _gemini_call(
    hass: HomeAssistant, api_key: str, models: list[str], body_base: dict,
    gen_cfg: dict, timeout: int, label: str, session=None,
) -> tuple[dict | None, str | None]:
    """Appel Gemini UNIFIÉ pour toutes les fonctions IA (v7.1.5).

    Auparavant, chaque fonction dupliquait sa propre boucle de repli, avec des
    comportements divergents et un « service_unavailable » fourre-tout. Cette
    fonction centralise :
      • le réglage du thinking adapté au modèle (voir _thinking_cfg) ;
      • le repli de modèle en modèle sur 404 (modèle absent) et sur 5xx ;
      • le réessai SANS thinking si un modèle refuse ce réglage (HTTP 400) —
        sans quoi l'utilisateur verrait à tort « clé invalide » ;
      • l'arrêt immédiat sur 429 / clé invalide (insister est inutile) ;
      • un code d'erreur PRÉCIS : no_model, timeout, quota, clé, ou 5xx.

    Ne comptabilise PAS les tokens : chaque appelant garde son _bump_ai_usage
    (certains ont besoin de la valeur retournée).
    Retourne (data_json | None, code_erreur | None).
    """
    session = session or async_get_clientsession(hass)
    saw_404 = saw_timeout = saw_429 = saw_other = False

    now = time.time()
    active = [m for m in models if now >= _MODEL_COOLDOWN.get(m, 0.0)]
    ordered = active + [m for m in models if m not in active]

    for idx, model in enumerate(ordered):
        has_next = idx < (len(ordered) - 1)
        req_timeout = min(timeout, 12) if has_next else min(timeout, 25)
        # tentative 0 = avec le réglage thinking ; tentative 1 = sans (si 400/500 champ refusé)
        for attempt in (0, 1):
            cfg = _gen_cfg(model, gen_cfg) if attempt == 0 else {
                k: v for k, v in gen_cfg.items()
                if k not in ("temperature", "topP", "topK", "top_p", "top_k")
            }
            body = {**body_base, "generationConfig": cfg}
            try:
                async with session.post(
                    f"{GEMINI_BASE_URL}{model}:generateContent",
                    json=body,
                    headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
                    timeout=req_timeout,
                ) as resp:
                    status = resp.status
                    if status == 200:
                        _MODEL_COOLDOWN.pop(model, None)
                        data = await resp.json(content_type=None)
                        _LOGGER.debug("%s : réponse de %s", label, model)
                        return data, None
                    if status in (400, 500) and attempt == 0 and _thinking_cfg(model):
                        _LOGGER.warning(
                            "%s : HTTP %s avec thinkingConfig (%s) → réessai sans ce réglage",
                            label, status, model)
                        continue
                    if status == 404:
                        saw_404 = True
                        _MODEL_COOLDOWN[model] = time.time() + 3600.0
                        _LOGGER.warning("%s : modèle %s indisponible (404), repli", label, model)
                        break                      # → modèle suivant
                    if status == 429:
                        saw_429 = True
                        _MODEL_COOLDOWN[model] = time.time() + _COOLDOWN_SEC
                        _LOGGER.warning("%s : quota atteint (429) sur %s, repli modèle suivant", label, model)
                        break                      # → chaque modèle a son propre quota
                    if status in (400, 401, 403):
                        saw_other = True
                        _LOGGER.warning("%s : HTTP %s sur %s", label, status, model)
                        return None, _gemini_error_code(status)
                    saw_other = True               # 5xx (ex: 503 forte demande) → repli immédiat
                    _MODEL_COOLDOWN[model] = time.time() + _COOLDOWN_SEC
                    _LOGGER.warning("%s : HTTP %s sur %s, mise en quarantaine %ds et repli",
                                    label, status, model, int(_COOLDOWN_SEC))
                    break                          # → modèle suivant
            except asyncio.TimeoutError:
                saw_timeout = True
                _MODEL_COOLDOWN[model] = time.time() + _COOLDOWN_SEC
                _LOGGER.warning("%s : délai dépassé (%s, %ss) → quarantaine %ds et repli",
                                label, model, req_timeout, int(_COOLDOWN_SEC))
                break
            except Exception as exc:
                saw_other = True
                _LOGGER.warning("%s : erreur (%s) %s", label, model, exc)
                break

    if saw_404 and not saw_other and not saw_timeout and not saw_429:
        _LOGGER.error(
            "%s : AUCUN modèle utilisable (%s). Vérifiez l'accès de votre clé "
            "Gemini aux modèles sur aistudio.google.com.", label, ", ".join(models))
        if not _GEMINI_MODELS["discovered"] and api_key:
            _LOGGER.info("%s : redécouverte des modèles Gemini programmée", label)
            hass.async_create_task(_discover_gemini_models(hass, api_key))
        return None, ERR_NO_MODEL
    if saw_429 and not saw_other and not saw_timeout:
        return None, ERR_QUOTA_EXCEEDED
    if saw_timeout and not saw_other:
        return None, ERR_TIMEOUT
    return None, ERR_UNAVAILABLE


# ── Recherche Gemini par texte ────────────────────────────────────────────────

async def _gemini_search_text(
    hass: HomeAssistant, query: str, api_key: str, full: bool = False,
    context: dict | None = None,
) -> tuple[list[dict], str | None]:
    """Recherche Gemini via texte.

    v7.1.8 — DEUX MODES, car cette fonction sert à deux usages très différents :
      • full=False (défaut) : recherche interactive à l'ajout d'un vin. Schéma
        ALLÉGÉ et 5 résultats — c'est la combinaison « 6 vins × 16 champs » qui
        dépassait le budget de sortie et renvoyait un JSON coupé (« parse_error »).
      • full=True : « ♻️ Compléter les fiches ». Schéma COMPLET (profil
        aromatique + structure), mais 3 résultats seulement puisqu'un seul est
        retenu — le volume reste donc maîtrisé.

    Retourne (résultats, code_erreur_ou_None).
    """
    nb = 3 if full else 5
    # v7.1.9 : CONTEXTE UTILISATEUR. Les champs déjà saisis (appellation,
    # producteur, millésime, région…) sont transmis à l'IA pour qu'elle
    # identifie LE bon vin au lieu de deviner à partir du seul texte libre.
    # Coût mesuré : moins de 100 tokens, négligeable face au budget de réponse.
    ctx_lines = []
    for label, key in (("Producteur", "producer"), ("Millésime", "vintage"),
                       ("Appellation", "appellation"), ("Région", "region"),
                       ("Pays", "country"), ("Couleur", "type"), ("Cépages", "grapes")):
        val = str((context or {}).get(key, "") or "").strip()
        if val:
            ctx_lines.append(f"- {label} : {val[:80]}")
    ctx_txt = ("\nInformations déjà connues, à respecter pour identifier le bon vin :\n"
               + "\n".join(ctx_lines[:8])) if ctx_lines else ""
    body_base = {
        "system_instruction": {"parts": [{"text": _GEMINI_SYSTEM if full else _GEMINI_SYSTEM_LIGHT}]},
        "contents": [{"parts": [{"text": (
            f'Recherche de vin : "{query}"{ctx_txt}\n'
            f"Retourne jusqu'à {nb} vins correspondants."
        )}]}],
    }
    # Budget de sortie LARGE : ce plafond n'est pas facturé (seuls les tokens
    # réellement produits le sont), c'est donc une assurance gratuite contre la
    # troncature. Le mode complet est plus verbeux par vin, d'où sa marge.
    data, code = await _gemini_call(
        hass, api_key, _text_models(), body_base,
        {"temperature": 0.2, "maxOutputTokens": 8192 if full else 4096,
         "responseMimeType": "application/json"},
        45, f"Gemini texte '{query}'",
    )
    if data is None:
        return [], code or ERR_UNAVAILABLE
    _bump_ai_usage(hass, data)
    try:
        raw, finish = _gemini_text(data)           # v7.1.6 : toutes les parties
        results, err = _parse_gemini_response(raw, f"texte:'{query}'", finish)
        _LOGGER.info("Gemini texte: %d résultat(s) pour '%s'", len(results), query)
        return results, err

    except asyncio.TimeoutError:
        _LOGGER.warning("Gemini texte timeout pour '%s'", query)
        return [], ERR_UNAVAILABLE
    except Exception as exc:
        _LOGGER.warning("Gemini texte erreur pour '%s': %s", query, exc)
        return [], ERR_UNAVAILABLE


# ── Sommelier IA : helper générique + accord menu, audit, opportunité (v7.0.0),
#    « Envie de… » (v7.0.1) ──────────────────────────────────────────────────
# Concepts inspirés du projet ha-cellier-ia d'aldoushx (prompts réécrits) ;
# aucune consultation de site externe : connaissance du modèle uniquement,
# les prix sont donc INDICATIFS et présentés comme tels côté carte.

async def _gemini_json(
    hass: HomeAssistant, api_key: str, system: str, user_text: str,
    *, temperature: float = 0.3, max_tokens: int = 2048, timeout: int = 40,
) -> tuple[dict | None, dict, str | None]:
    """Appel Gemini générique en JSON strict, avec repli de modèle 3 → 2.5 et
    comptage de tokens. Retourne (objet_json | None, usage, code_erreur | None)."""
    body_base = {
        "system_instruction": {"parts": [{"text": system}]},
        "contents": [{"parts": [{"text": user_text}]}],
    }
    # v7.1.5 : appel unifié. Le thinking est désactivé — il était décompté de
    # maxOutputTokens (512 à 1536 ici), ce qui tronquait les réponses sommelier.
    data, code = await _gemini_call(
        hass, api_key, _text_models(), body_base,
        {"temperature": temperature, "maxOutputTokens": max_tokens,
         "responseMimeType": "application/json"},
        timeout, "Gemini sommelier",
    )
    if data is None:
        return None, {}, code or ERR_UNAVAILABLE
    usage = _bump_ai_usage(hass, data)
    try:
        return _gemini_payload(data), usage, None   # v7.1.6 : lecture robuste
    except Exception as exc:
        _, finish = _gemini_text(data)
        _LOGGER.warning("Gemini sommelier : réponse illisible (%s)", exc)
        if finish == "MAX_TOKENS":
            return None, usage, ERR_TRUNCATED
        return None, usage, ERR_PARSE_ERROR


# ── Géolocalisation : la bibliothèque de coordonnées (v7.5.0) ────────────────
# Toute l'application repose sur la clé Gemini : c'est donc lui qui fournit les
# coordonnées. Mais on ne géocode PAS un vin à la fois — ce serait un appel par
# bouteille, répété à chaque nouvelle. On géocode des CLÉS (un château, une
# appellation, une région, un pays), on les range dans une bibliothèque locale,
# et tous les vins qui partagent une clé la réutilisent sans rien recoûter.
# Trente Pauillac dans la cave = une seule entrée d'appellation.

_GEO_SYSTEM = """\
Tu es un géographe spécialiste du vignoble mondial.
Retourne UNIQUEMENT un tableau JSON valide [], sans markdown ni backticks.
Pour chaque entrée reçue, renvoie un objet :
  {"key": "<la clé reçue, copiée à l'identique>", "lat": <décimal>, "lon": <décimal>}
Règles :
- lat et lon en degrés décimaux WGS84, point décimal, 4 décimales maximum
- "estate"      : les coordonnées du domaine ou du château lui-même
- "appellation" : le centre de la zone d'appellation
- "region"      : le centre de la région viticole
- "country"     : le centre du pays
- Si tu n'es pas raisonnablement sûr d'une entrée, OMETS-LA du tableau.
  Une entrée absente vaut infiniment mieux qu'une coordonnée inventée : elle
  sera affichée sur une carte, où une erreur de département se voit tout de suite.
- Ne renvoie jamais 0,0.\
"""

_GEO_BATCH = 25            # clés par appel Gemini
_GEO_MAX_DRIFT_KM = 900.0  # écart maximal toléré avec le point du pays


def _geo_norm(value) -> str:
    return _normalize(str(value or "")).strip()


def _geo_key(kind: str, *parts) -> str:
    """Clé stable d'une entrée. La première partie est obligatoire : sans
    appellation, pas de clé d'appellation — on retombera sur la région."""
    vals = [_geo_norm(p) for p in parts]
    if not vals or not vals[0]:
        return ""
    return kind + "|" + "|".join(v for v in vals if v)


def _geo_candidates(w: dict) -> list[tuple[str, str]]:
    """Clés possibles pour un vin, de la plus précise à la plus grossière,
    avec le libellé lisible envoyé à Gemini."""
    prod = (w.get("producer") or "").strip()
    app  = (w.get("appellation") or "").strip()
    reg  = (w.get("region") or "").strip()
    cty  = (w.get("country") or "").strip()
    out: list[tuple[str, str]] = []
    k = _geo_key("estate", prod, app or reg, cty)
    if k:
        out.append((k, "estate : " + ", ".join(filter(None, [prod, app or reg, cty]))))
    k = _geo_key("appellation", app, cty)
    if k:
        out.append((k, "appellation : " + ", ".join(filter(None, [app, cty]))))
    k = _geo_key("region", reg, cty)
    if k:
        out.append((k, "region : " + ", ".join(filter(None, [reg, cty]))))
    k = _geo_key("country", cty)
    if k:
        out.append((k, "country : " + cty))
    return out


def _geo_distance_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Distance orthodromique, pour le garde-fou anti-hallucination."""
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = math.radians(lat2 - lat1), math.radians(lon2 - lon1)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(min(1.0, math.sqrt(h)))


def _geo_plausible(lib: dict, key: str, lat: float, lon: float) -> bool:
    """Rejette ce qui ne peut pas être vrai. Une coordonnée fausse ne se voit pas
    dans une fiche ; sur une carte, elle saute aux yeux. Deux filtres :
    les bornes du globe, et la cohérence avec le pays quand on le connaît déjà."""
    if not (-90.0 <= lat <= 90.0) or not (-180.0 <= lon <= 180.0):
        return False
    if abs(lat) < 0.01 and abs(lon) < 0.01:     # le fameux 0,0 du golfe de Guinée
        return False
    kind, _, rest = key.partition("|")
    if kind == "country":
        return True
    country = rest.rsplit("|", 1)[-1] if rest else ""
    anchor = (lib or {}).get(_geo_key("country", country))
    if isinstance(anchor, dict) and isinstance(anchor.get("lat"), (int, float)):
        if _geo_distance_km(lat, lon, float(anchor["lat"]), float(anchor["lon"])) > _GEO_MAX_DRIFT_KM:
            return False
    return True


async def _gemini_geocode(
    hass: HomeAssistant, api_key: str, items: list[tuple[str, str]]
) -> tuple[dict, str | None]:
    """Géocode un paquet de clés. Retourne ({clé: {lat, lon}}, code_erreur)."""
    if not items:
        return {}, None
    lines = "\n".join(f'{key} -> {label}' for key, label in items)
    payload, _usage, err = await _gemini_json(
        hass, api_key, _GEO_SYSTEM,
        "Géocode ces entrées. La clé est à gauche de la flèche, "
        "le lieu à droite :\n" + lines,
        temperature=0.0, max_tokens=2048, timeout=45,
    )
    if err or payload is None:
        return {}, err or ERR_PARSE_ERROR
    rows = payload if isinstance(payload, list) else payload.get("results") or []
    wanted = {k for k, _ in items}
    out: dict = {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        key = str(row.get("key") or "").strip()
        if key not in wanted:
            continue
        try:
            lat, lon = float(row["lat"]), float(row["lon"])
        except (KeyError, TypeError, ValueError):
            continue
        out[key] = {"lat": round(lat, 4), "lon": round(lon, 4)}
    return out, None


def _cellar_ai_summary(wines: list[dict]) -> list[dict]:
    """Résumé compact de la cave pour les prompts sommelier : une entrée par vin,
    uniquement les champs utiles au raisonnement (limite la taille des requêtes)."""
    out = []
    for w in wines:
        qty = len(w.get("slots", []))
        if qty <= 0:
            continue
        out.append({
            "id":          w.get("id"),
            "name":        w.get("name", ""),
            "vintage":     w.get("vintage", ""),
            "type":        w.get("type", ""),
            "appellation": w.get("appellation", ""),
            "region":      w.get("region", ""),
            "price":       w.get("price", 0),
            "qty":         qty,
            "apogee":      f"{w.get('drink_from','?')}-{w.get('drink_until','?')}",
            "aromas":      w.get("aroma_profile", ""),
            "structure":   w.get("structure_profile", ""),
        })
    return out


async def _gemini_country_advice(
    hass: HomeAssistant, api_key: str, country: str, wines: list[dict]
) -> tuple[dict | None, dict, str | None]:
    """Conseille sur les vins d'UN pays présents dans la cave, en s'appuyant sur
    la spécialité de ce pays. On n'envoie que les vins du pays concerné : la cave
    entière coûterait des tokens pour un conseil qui n'en a pas besoin."""
    sys_prompt = (
        "Tu es un sommelier. Retourne UNIQUEMENT un objet JSON valide, sans "
        "markdown ni backticks, avec exactement ces champs :\n"
        '  specialty : 1 phrase en français sur LA spécialité viticole du pays '
        "(cépages emblématiques, style, ce qui fait sa signature)\n"
        "  picks : tableau de 2 à 3 objets {name, vintage, why, pairing}, "
        "choisis EXCLUSIVEMENT parmi les vins fournis\n"
        "    - name : le nom du vin, copié à l'identique depuis la liste reçue\n"
        "    - vintage : son millésime, ou \"\" s'il n'y en a pas\n"
        "    - why : 1 à 2 phrases, pourquoi celui-ci maintenant (apogée, "
        "style, ce qu'il illustre de la spécialité du pays)\n"
        "    - pairing : un accord mets-vin court, en français\n"
        "  note : 1 phrase de conseil général sur ces vins, ou \"\"\n"
        "N'invente aucun vin : si la liste est courte, propose-en moins."
    )
    payload = {"pays": country, "vins": _cellar_ai_summary(wines)}
    return await _gemini_json(
        hass, api_key, sys_prompt, json.dumps(payload, ensure_ascii=False),
        temperature=0.5, max_tokens=1400, timeout=45,
    )


async def _gemini_pair_menu(
    hass: HomeAssistant, api_key: str, menu: dict, wines: list[dict]
) -> tuple[dict | None, dict, str | None]:
    """Accord sur un REPAS complet : choisit 1 à 2 bouteilles DE LA CAVE qui
    couvrent au mieux l'ensemble du menu, avec conseils de service."""
    sys = (
        "Tu es sommelier de la maison : tu composes avec la cave EXISTANTE, pour un repas complet. "
        "On te donne un menu (certains services peuvent être vides) et la liste des vins disponibles avec leur id. "
        "OBJECTIF PRIORITAIRE : ouvrir le MOINS de bouteilles possible. Vise UNE seule bouteille polyvalente "
        "couvrant tout le menu. N'en propose une DEUXIÈME que si un service est vraiment inconciliable avec la "
        "première. JAMAIS plus de 2 bouteilles au total, quel que soit le nombre de services — une seule bouteille "
        "peut parfaitement couvrir deux ou trois services. "
        "NE RENONCE JAMAIS : si aucun vin de la cave n'est en accord idéal avec un service, propose quand même "
        "celui qui s'en approche le plus parmi les vins disponibles, et signale la réserve dans 'note'. Un accord "
        "imparfait est toujours préférable à une absence de proposition. "
        "Privilégie, à accord équivalent, les vins DANS leur fenêtre d'apogée, surtout ceux proches de la fin de "
        "fenêtre. N'invente aucun vin : uniquement les id fournis. "
        "Réponds STRICTEMENT en JSON : "
        '{"choices":[{"id":"...","covers":"entrée + plat","reason":"une phrase"}],'
        '"service":"ordre de service, carafage et températures en 1-2 phrases",'
        '"note":"1 phrase si un service reste mal couvert, sinon \"\""}'
    )
    user = (
        f"Menu :\n- Entrée : {menu.get('starter') or '(aucune)'}\n"
        f"- Plat : {menu.get('main') or '(aucun)'}\n"
        f"- Dessert : {menu.get('dessert') or '(aucun)'}\n\n"
        f"Vins disponibles (JSON) :\n{json.dumps(_cellar_ai_summary(wines), ensure_ascii=False)}"
    )
    return await _gemini_json(hass, api_key, sys, user, temperature=0.3, max_tokens=4096)


async def _gemini_craving(
    hass: HomeAssistant, api_key: str, wants: list[str], wants_structure: list[str],
    color: str, wines: list[dict]
) -> tuple[dict | None, dict, str | None]:
    """« Envie de… » (v7.0.1, enrichie v7.1.0) : l'utilisateur veut simplement
    boire un bon vin. Il donne le profil aromatique et/ou la structure
    recherchés (+ couleur éventuelle) ; l'IA choisit UNE bouteille de la cave
    au bon profil ET à la bonne apogée."""
    sys = (
        "Tu es sommelier de la maison. L'utilisateur veut simplement boire un BON vin de sa cave, "
        "sans occasion ni plat particulier : il indique le profil aromatique recherché "
        "(séries : Fruité, Floral, Végétal, Minéral, Épicé, Boisé, Empyreumatique, Animal, Fermentaire, "
        "Sous-bois, Évolution) et/ou la structure souhaitée en bouche (tannique, souple, corsé, léger, "
        "vif, rond, puissant, long en bouche), et éventuellement une couleur. "
        "Choisis UNE SEULE bouteille parmi les vins fournis (id obligatoire, n'invente rien) : "
        "le meilleur compromis entre le profil demandé (champs aromas et structure de chaque vin) et la "
        "fenêtre d'apogée — privilégie ABSOLUMENT un vin à boire maintenant, surtout proche de la fin de sa "
        "fenêtre ; jamais un vin trop jeune si une alternative prête existe. "
        "Réponds STRICTEMENT en JSON : "
        '{"id":"...","match":"en quoi le profil correspond à l\'envie, 1 phrase",'
        '"apogee":"pourquoi c\'est le bon moment pour l\'ouvrir, 1 phrase",'
        '"serve":"température de service et carafage éventuel, 1 phrase"}'
    )
    color_lbl = {"red": "rouge", "white": "blanc", "rose": "rosé",
                 "sparkling": "effervescent", "dessert": "liquoreux"}.get(color or "", "")
    user = (
        f"Profil aromatique recherché : {', '.join(wants) or 'indifférent'}\n"
        f"Structure recherchée : {', '.join(wants_structure) or 'indifférente'}\n"
        f"Couleur souhaitée : {color_lbl or 'indifférent'}\n\n"
        f"Vins disponibles (JSON) :\n{json.dumps(_cellar_ai_summary(wines), ensure_ascii=False)}"
    )
    return await _gemini_json(hass, api_key, sys, user, temperature=0.3, max_tokens=2048)


async def _gemini_audit_cellar(
    hass: HomeAssistant, api_key: str, wines: list[dict],
    budget: float, region: str,
) -> tuple[dict | None, dict, str | None]:
    """Audit stratégique : équilibre de la cave + 5 suggestions d'achat pour
    combler les trous d'apogée et de style, sous contrainte de budget/région."""
    sys = (
        "Tu es sommelier-conseil : tu audites une cave et tu recommandes des ACHATS pour l'équilibrer. "
        "Analyse la répartition (couleurs, styles, régions) et surtout l'ÉCHELONNEMENT DES APOGÉES : "
        "repère les années sans rien à boire (trous) et les années surchargées (embouteillages). "
        "Propose exactement 5 achats précis et achetables en France, chacun comblant un manque identifié. "
        "Les prix sont des estimations de ta connaissance générale, PAS des cotations : reste prudent et arrondi. "
        "Réponds STRICTEMENT en JSON : "
        '{"balance":"bilan de la cave en 2-3 phrases (équilibre, trous d\'apogée, styles manquants)",'
        '"suggestions":[{"name":"...","appellation":"...","color":"red|white|rose|sparkling|dessert",'
        '"price":"prix indicatif €","vintages":"millésimes à viser","qty":2,"reason":"le manque comblé, 1 phrase"}]}'
    )
    user = (
        f"Budget maximum par bouteille : {budget:.0f} €\n"
        f"Région prioritaire : {region or 'toutes régions'}\n\n"
        f"Cave actuelle (JSON) :\n{json.dumps(_cellar_ai_summary(wines), ensure_ascii=False)}"
    )
    return await _gemini_json(hass, api_key, sys, user, temperature=0.4, max_tokens=4096)


async def _gemini_opportunity(
    hass: HomeAssistant, api_key: str, wine_text: str, wines: list[dict]
) -> tuple[dict | None, dict, str | None]:
    """Analyse d'opportunité en magasin : le vin repéré est-il un doublon, un
    vrai manque, un risque d'embouteillage d'apogée ? Verdict et quantité."""
    sys = (
        "Tu es sommelier-conseil : l'utilisateur est EN MAGASIN devant un vin et hésite à l'acheter. "
        "Confronte ce vin à sa cave : ressemblances de style, redondance, échelonnement des apogées "
        "(si plusieurs vins de la cave culminent les mêmes années, oriente vers un millésime décalé). "
        "Le prix indiqué est une estimation de ta connaissance générale, PAS une cotation en direct. "
        "Réponds STRICTEMENT en JSON : "
        '{"closest":"le vin de la cave le plus proche et en quoi (1 phrase, \"aucun\" si rien de proche)",'
        '"redundant":true,'
        '"verdict":"achat conseillé|achat possible|achat déconseillé",'
        '"price_hint":"prix indicatif raisonnable en €",'
        '"vintage_advice":"millésime(s) à viser compte tenu des apogées de la cave",'
        '"qty":2,'
        '"reason":"justification en 2 phrases maximum"}'
    )
    user = (
        f'Vin repéré en magasin : "{wine_text}"\n\n'
        f"Cave actuelle (JSON) :\n{json.dumps(_cellar_ai_summary(wines), ensure_ascii=False)}"
    )
    return await _gemini_json(hass, api_key, sys, user, temperature=0.3, max_tokens=3072)


# ── Lecture d'étiquette par photo ─────────────────────────────────────────────

async def _gemini_analyze_photo(
    hass: HomeAssistant, image_b64: str, mime_type: str, api_key: str
) -> tuple[list[dict], str | None]:
    """Analyse une photo d'étiquette via Gemini Vision.

    image_b64 : image encodée en base64
    mime_type : "image/jpeg" | "image/png" | "image/webp"
    Retourne (résultats, code_erreur_ou_None).
    """
    photo_prompt = (
        "Analyse cette étiquette de bouteille de vin. "
        "Identifie le vin et retourne UN objet JSON avec les informations du vin. "
        "Relève le degré d'alcool (% vol) s'il est lisible sur l'étiquette, sinon 0. "
        "Si l'image n'est pas une étiquette de vin, retourne []."
    )

    body = {
        # v7.1.8 : schéma ALLÉGÉ ici aussi. Vérifié de bout en bout : ni la carte
        # ni le service add_wine/update_wine ne transportent aroma_profile ni
        # structure_profile — ces deux champs étaient donc générés puis JETÉS à
        # chaque scan. Les demander coûtait des tokens, du temps et du risque de
        # troncature, pour rien. Seul « ♻️ Compléter les fiches » les enregistre
        # réellement (il écrit directement dans les données), et il conserve le
        # schéma complet.
        "system_instruction": {"parts": [{"text": _GEMINI_SYSTEM_LIGHT}]},
        "contents": [{
            "parts": [
                {"text": photo_prompt},
                {"inline_data": {"mime_type": mime_type, "data": image_b64}},
            ]
        }],
    }
    # v7.1.5 : appel unifié sur les modèles VISION (thinking désactivé : il
    # consommait le budget de sortie et allongeait la lecture d'étiquette).
    # Le réessai temporisé sur panne passagère est conservé, mais on ne réessaie
    # QUE ce qui a une chance d'aboutir (5xx / délai), pas un quota ni un 404.
    # v7.1.8 : la photo ne renvoie QU'UN vin → le schéma complet (profils
    # aromatique et structure) est conservé, c'est tout l'intérêt du scan.
    # Budget doublé par sécurité : plafond non facturé.
    gen = {"temperature": 0.1, "maxOutputTokens": 4096, "responseMimeType": "application/json"}
    data, last_code = await _gemini_call(
        hass, api_key, _vision_models(), body, gen, 25, "Gemini photo",
    )

    if data is None:
        _LOGGER.warning("Gemini photo : échec sur tous les modèles (%s)", last_code)
        return [], last_code or ERR_UNAVAILABLE
    _bump_ai_usage(hass, data)

    # Parsing (v7.1.8 : le finishReason est transmis, et la récupération d'une
    # réponse coupée est désormais centralisée dans _parse_gemini_response —
    # l'ancien rafistolage maison ajoutait parfois des accolades en trop)
    raw, finish = _gemini_text(data)
    try:
        results, err = _parse_gemini_response(raw, "photo", finish)
    except Exception as exc:
        _LOGGER.warning("Gemini photo : erreur de lecture (%s)", exc)
        return [], ERR_TRUNCATED if finish == "MAX_TOKENS" else ERR_PARSE_ERROR
    _LOGGER.info("Gemini photo: %d vin(s) identifie(s)", len(results))
    return results, err


# ── Accords mets/vin par IA : Gemini choisit parmi les vins de la cave ────────

async def _gemini_pair_food(
    hass: HomeAssistant, dish: str, wines: list[dict], api_key: str
) -> tuple[list[dict], str | None]:
    """Demande à Gemini de choisir, PARMI les vins fournis, les meilleurs accords
    pour un plat donné. Retourne ([{id, reason, rank}], code_erreur_ou_None)."""
    # On envoie une liste compacte des vins de la cave (id + infos utiles)
    catalogue = []
    for w in wines:
        catalogue.append({
            "id":          w.get("id"),
            "name":        w.get("name", ""),
            "type":        w.get("type", ""),
            "vintage":     w.get("vintage", ""),
            "region":      w.get("region", ""),
            "appellation": w.get("appellation", ""),
            "food_pairing":w.get("food_pairing", ""),
        })
    sys = (
        "Tu es sommelier. On te donne un plat et une liste de vins disponibles (avec leur id). "
        "Choisis UNIQUEMENT parmi ces vins ceux qui s'accordent le mieux avec le plat. "
        "Classe-les du meilleur au moins bon (max 8). Pour chacun, donne une raison courte (une phrase). "
        "Réponds STRICTEMENT en JSON : "
        '{"results":[{"id":"...","reason":"...","rank":1}]} '
        "N'invente aucun vin : n'utilise que les id fournis. Si rien ne convient vraiment, "
        "propose quand même les moins mauvais."
    )
    body = {
        "system_instruction": {"parts": [{"text": sys}]},
        "contents": [{"parts": [{"text": (
            f'Plat : "{dish}"\n\n'
            f"Vins disponibles (JSON) :\n{json.dumps(catalogue, ensure_ascii=False)}"
        )}]}],
    }
    # v7.1.5 : appel unifié. C'est LA fonction qui échouait en « service
    # indisponible » : le thinking de gemini-2.5-flash allongeait la réponse
    # au-delà des 20 s de délai. Thinking désactivé + délai porté à 45 s
    # (l'accord sur un menu complet envoie tout le catalogue de la cave).
    data, code = await _gemini_call(
        hass, api_key, _text_models(), body,
        {"temperature": 0.3, "maxOutputTokens": 4096, "responseMimeType": "application/json"},
        45, f"Gemini accords '{dish}'",
    )
    if data is None:
        return [], code or ERR_UNAVAILABLE
    _bump_ai_usage(hass, data)
    try:
        parsed = _gemini_payload(data)              # v7.1.6 : lecture robuste
        results = parsed.get("results", []) if isinstance(parsed, dict) else []
        # garde uniquement les id réellement présents dans la cave
        valid_ids = {w.get("id") for w in wines}
        clean = [r for r in results if isinstance(r, dict) and r.get("id") in valid_ids]
        _LOGGER.info("Gemini accords : %d vin(s) pour '%s'", len(clean), dish)
        return clean, None
    except Exception as exc:
        _LOGGER.warning("Gemini accords parse erreur pour '%s': %s", dish, exc)
        return [], ERR_PARSE_ERROR



# ── Open Food Facts (fallback texte) ─────────────────────────────────────────

_WINE_TYPE_MAP: dict[str, str] = {
    "en:red-wines": "red",       "fr:vins-rouges": "red",
    "en:white-wines": "white",   "fr:vins-blancs": "white",
    "en:rose-wines": "rose",     "fr:vins-roses": "rose",
    "en:sparkling-wines": "sparkling", "en:champagnes": "sparkling",
    "fr:champagnes": "sparkling",      "fr:cremants": "sparkling",
    "en:dessert-wines": "dessert",     "fr:vins-liquoreux": "dessert",
}
_APPELLATION_MAP: dict[str, str] = {
    "bordeaux": "Bordeaux",       "bourgogne": "Bourgogne",
    "burgundy": "Bourgogne",      "champagne": "Champagne",
    "alsace": "Alsace",           "loire": "Vallée de la Loire",
    "rhone": "Vallée du Rhône",   "cotes-du-rhone": "Côtes du Rhône",
    "provence": "Provence",       "languedoc": "Languedoc",
    "beaujolais": "Beaujolais",   "saint-emilion": "Saint-Émilion",
    "pomerol": "Pomerol",         "medoc": "Médoc",
    "pauillac": "Pauillac",       "sauternes": "Sauternes",
    "chablis": "Chablis",         "roussillon": "Roussillon",
    "minervois": "Minervois",     "corbieres": "Corbières",
    "fitou": "Fitou",             "bergerac": "Bergerac",
    "cahors": "Cahors",           "madiran": "Madiran",
    "bandol": "Bandol",           "banyuls": "Banyuls",
    "gigondas": "Gigondas",       "chateauneuf": "Châteauneuf-du-Pape",
    "chinon": "Chinon",           "sancerre": "Sancerre",
    "vouvray": "Vouvray",         "muscadet": "Muscadet",
    "pouilly": "Pouilly-Fumé",
}
_COUNTRY_MAP: dict[str, str] = {
    "france": "France",       "fr": "France",
    "italy": "Italie",        "it": "Italie",
    "spain": "Espagne",       "es": "Espagne",
    "portugal": "Portugal",   "pt": "Portugal",
    "germany": "Allemagne",   "de": "Allemagne",
    "austria": "Autriche",    "argentina": "Argentine",
    "chile": "Chili",         "australia": "Australie",
    "united-states": "États-Unis", "us": "États-Unis",
    "south-africa": "Afrique du Sud", "new-zealand": "Nouvelle-Zélande",
}


def _parse_off_product(p: dict) -> dict | None:
    raw = (p.get("product_name") or "").strip()
    if not raw or len(raw) < 3:
        return None
    m = re.search(r"\b((19|20)\d{2})\b", raw)
    vintage = m.group(1) if m else ""
    name    = re.sub(r"\s*\b" + vintage + r"\b\s*", " ", raw).strip() if vintage else raw

    brands   = (p.get("brands") or "").split(",")
    producer = brands[0].strip() if brands else ""
    cats     = p.get("categories_tags") or []
    labels   = p.get("labels_tags") or []
    countries = p.get("countries_tags") or []
    origins  = (p.get("origins") or "").strip()
    image    = p.get("image_url") or p.get("image_front_url") or ""

    wine_type   = "red"
    appellation = ""
    for cat in cats:
        for k, v in _WINE_TYPE_MAP.items():
            if k in cat.lower():
                wine_type = v; break
    for src in labels + cats:
        s = src.lower()
        for k, v in _APPELLATION_MAP.items():
            if k in s and not appellation:
                appellation = v; break

    country = ""
    txt = " ".join(countries).lower() + " " + origins.lower()
    for k, v in _COUNTRY_MAP.items():
        if k in txt:
            country = v; break

    if producer.lower() == name.lower():
        producer = ""

    return {
        "name": name, "vintage": vintage, "type": wine_type,
        "appellation": appellation, "region": appellation,
        "country": country, "producer": producer,
        "tasting_notes": "", "food_pairing": "",
        "drink_from": "", "drink_until": "",
        "vivino_rating": 0, "image_url": image, "vivino_url": "",
    }


async def _off_get(session, params: dict) -> dict | None:
    for attempt in range(3):
        try:
            async with session.get(
                "https://world.openfoodfacts.org/cgi/search.pl",
                params=params,
                headers={"User-Agent": OFF_UA},
                timeout=14,
            ) as resp:
                if resp.status == 200:
                    return await resp.json(content_type=None)
                if resp.status == 503 and attempt < 2:
                    await asyncio.sleep(1.5 * (attempt + 1))
                    continue
                return None
        except asyncio.TimeoutError:
            if attempt < 2:
                await asyncio.sleep(1.0)
        except Exception:
            return None
    return None


async def _off_search(hass: HomeAssistant, query: str) -> list[dict]:
    session = async_get_clientsession(hass)
    results: list[dict] = []
    seen: set[str] = set()
    plain = "".join(
        c for c in unicodedata.normalize("NFD", query)
        if unicodedata.category(c) != "Mn"
    )
    fields = (
        "product_name,brands,categories_tags,labels_tags,"
        "image_url,image_front_url,origins,countries_tags"
    )
    for q in list(dict.fromkeys([query, plain])):
        if len(results) >= 8:
            break
        data = await _off_get(session, {
            "search_terms": q, "search_simple": "1",
            "action": "process", "json": "1",
            "tagtype_0": "categories", "tag_contains_0": "contains",
            "tag_0": "wines", "sort_by": "unique_scans_n",
            "fields": fields, "page_size": "20", "lc": "fr,en",
        })
        if not data:
            continue
        for p in (data.get("products") or []):
            item = _parse_off_product(p)
            if not item:
                continue
            key = _normalize(item["name"])
            if key not in seen:
                seen.add(key)
                results.append(item)
                if len(results) >= 8:
                    break
    _LOGGER.info("OFF: %d résultat(s) pour '%s'", len(results), query)
    return results


# ── Orchestrateur principal ───────────────────────────────────────────────────

def _canonical_region(d: dict, region: str) -> str:
    """Aligne une région sur la graphie déjà utilisée en cave (v7.1.8).

    « Vallée de la Loire » et « Vallée De La Loire » désignent la même région :
    à l'ajout ou l'édition d'un vin, si la région saisie correspond (casse et
    accents ignorés) à une région existante, on réutilise la graphie MAJORITAIRE
    de la cave. Empêche la création de nouveaux doublons sans jamais modifier
    les fiches existantes.
    """
    key = _normalize(region or "")
    if not key:
        return region or ""
    counts: dict[str, int] = {}
    for w in d.get("wines", []):
        r = (w.get("region") or "").strip()
        if r and _normalize(r) == key:
            counts[r] = counts.get(r, 0) + 1
    if not counts:
        return (region or "").strip()
    return max(counts.items(), key=lambda kv: kv[1])[0]



async def _search_wines(
    hass: HomeAssistant, query: str, gemini_key: str = "", full: bool = False,
    context: dict | None = None,
) -> dict:
    """Orchestrer la recherche texte.

    v7.1.8 : `full` distingue la recherche interactive (schéma allégé) du
    rattrapage « Compléter les fiches » (schéma complet). Le mode fait PARTIE
    DE LA CLÉ DE CACHE : sans cela, une recherche interactive allégée servirait
    de réponse au rattrapage, qui n'obtiendrait jamais les profils manquants.

    Retourne {"results": [...], "error": null|code, "source": "gemini"|"off"}.
    """
    # v7.1.9 : le contexte fait partie de la clé — deux recherches identiques
    # avec des contextes différents ne doivent pas se répondre l'une l'autre
    ctx_sig = "|".join(f"{k}={str(v)[:40]}" for k, v in sorted((context or {}).items()) if v)
    cache_key = (_normalize(query) + ("_g" if gemini_key else "_o")
                 + ("_f" if full else "") + ("_" + _normalize(ctx_sig) if ctx_sig else ""))
    if cache_key in _SEARCH_CACHE:
        ts, cached = _SEARCH_CACHE[cache_key]
        if time.time() - ts < _CACHE_TTL:
            _LOGGER.debug("Cache hit pour '%s'", query)
            return cached

    if gemini_key:
        results, err = await _gemini_search_text(hass, query, gemini_key, full=full, context=context)
        if err == ERR_QUOTA_EXCEEDED:
            # Quota dépassé → fallback OFF + signaler l'erreur
            _LOGGER.warning("Quota Gemini dépassé, fallback OFF")
            off_results = await _off_search(hass, query)
            response = {"results": off_results, "error": ERR_QUOTA_EXCEEDED, "source": "off"}
        elif err:
            # Autre erreur Gemini → fallback OFF silencieux
            off_results = await _off_search(hass, query)
            response = {"results": off_results, "error": err, "source": "off"}
        elif not results:
            # Gemini OK mais aucun résultat → fallback OFF
            off_results = await _off_search(hass, query)
            response = {"results": off_results, "error": None, "source": "off"}
        else:
            response = {"results": results, "error": None, "source": "gemini"}
    else:
        results = await _off_search(hass, query)
        response = {"results": results, "error": None, "source": "off"}

    _SEARCH_CACHE[cache_key] = (time.time(), response)
    if len(_SEARCH_CACHE) > 200:
        oldest = min(_SEARCH_CACHE, key=lambda k: _SEARCH_CACHE[k][0])
        del _SEARCH_CACHE[oldest]

    return response


# ── Setup ─────────────────────────────────────────────────────────────────────

_CARD_URL_PATH = "/millesime/millesime-card.js"
# v7.5.0 : contours des pays (TopoJSON Natural Earth 1:50m). Servi à part et
# NON embarqué dans la carte : 560 Ko qu'il serait absurde de charger pour
# quelqu'un qui n'ouvre jamais la carte du monde. Le navigateur le met en
# cache, la version dans l'URL force le renouvellement à chaque mise à jour.
_GEO_URL_PATH  = "/millesime/millesime-geo.json"


async def _async_register_card(hass: HomeAssistant) -> None:
    """Sert millesime-card.js depuis l'intégration et l'ajoute aux ressources Lovelace.

    Robuste multi-versions HA : vue HTTP dédiée (fiable même sous Python 3.14),
    repli sur les chemins statiques ; ressource Lovelace en mode storage ou YAML.
    """
    card_path = os.path.join(os.path.dirname(__file__), "millesime-card.js")
    if not await hass.async_add_executor_job(os.path.exists, card_path):
        _LOGGER.error("Millésime : millesime-card.js INTROUVABLE (%s)", card_path)
        return
    geo_path = os.path.join(os.path.dirname(__file__), "millesime-geo.json")
    # Présence vérifiée UNE fois, hors de la boucle d'événements. Le faire dans
    # le gestionnaire HTTP serait un accès disque bloquant à chaque requête —
    # exactement ce que le détecteur strict de Home Assistant signale.
    geo_exists = await hass.async_add_executor_job(os.path.exists, geo_path)
    if not geo_exists:
        _LOGGER.warning(
            "Millésime : millesime-geo.json absent (%s) — la carte du monde "
            "affichera « contours indisponibles »", geo_path,
        )

    url = f"{_CARD_URL_PATH}?v={VERSION}"

    # ── 1. Servir le fichier en HTTP ──────────────────────────────────────────
    served = hass.data[DOMAIN].get("_card_http_done")
    if not served:
        ok = False
        # 1a. Vue HTTP dédiée (méthode la plus fiable, toutes versions)
        try:
            from homeassistant.components.http import HomeAssistantView
            from aiohttp import web

            # v7.6.2 — carte et contours servis COMPRESSÉS (gzip) : 719 → ~205 Ko
            # pour la carte, 565 → ~130 Ko pour les contours. Lus et compressés
            # une seule fois, dans un thread ; le contenu servi reste donc celui
            # de la version qui tourne, même si HACS remplace les fichiers avant
            # le redémarrage. ETag : un écran à jour reçoit un simple 304.
            _cache: dict[str, dict] = {}

            def _pack(path: str) -> dict:
                with open(path, "rb") as f:
                    raw = f.read()
                return {"raw": raw, "gz": gzip.compress(raw, 9),
                        "etag": '"' + hashlib.sha1(raw).hexdigest()[:20] + '"'}

            async def _serve(request, path: str, ctype: str, cache_ctl: str):
                if path not in _cache:
                    _cache[path] = await hass.async_add_executor_job(_pack, path)
                c = _cache[path]
                hdr = {"Cache-Control": cache_ctl, "ETag": c["etag"], "Vary": "Accept-Encoding"}
                if request.headers.get("If-None-Match") == c["etag"]:
                    return web.Response(status=304, headers=hdr)
                if "gzip" in (request.headers.get("Accept-Encoding") or "").lower():
                    hdr["Content-Encoding"] = "gzip"
                    return web.Response(body=c["gz"], content_type=ctype, charset="utf-8", headers=hdr)
                return web.Response(body=c["raw"], content_type=ctype, charset="utf-8", headers=hdr)

            class _MillesimeCardView(HomeAssistantView):
                url = _CARD_URL_PATH
                name = "millesime:card"
                requires_auth = False

                async def get(self, request):
                    return await _serve(request, card_path, "application/javascript", "no-cache")

            class _MillesimeGeoView(HomeAssistantView):
                url = _GEO_URL_PATH
                name = "millesime:geo"
                requires_auth = False

                async def get(self, request):
                    if not geo_exists:
                        return web.Response(status=404, text="millesime-geo.json absent")
                    # Contours figés pour une version donnée : un cache long est
                    # justifié, l'URL porte déjà le numéro de version.
                    return await _serve(request, geo_path, "application/json",
                                        "public, max-age=31536000")

            class _MillesimePhotoView(HomeAssistantView):
                """Photos des bouteilles (v7.6.2). Comme /local : sans
                authentification (une balise <img> ne transmet pas le jeton),
                mais chaque nom est l'empreinte de la photo — impossible à deviner."""
                url = PHOTO_URL + "/{name}"
                name = "millesime:photo"
                requires_auth = False

                async def get(self, request, name):
                    if not _PHOTO_NAME.match(name or ""):
                        return web.Response(status=404)
                    path = os.path.join(_photo_dir(hass), name)
                    if not await hass.async_add_executor_job(os.path.isfile, path):
                        return web.Response(status=404)
                    # Le nom EST le contenu : il ne changera jamais.
                    return web.FileResponse(
                        path, headers={"Cache-Control": "public, max-age=31536000, immutable"})

            hass.http.register_view(_MillesimeCardView())
            hass.http.register_view(_MillesimeGeoView())
            hass.http.register_view(_MillesimePhotoView())
            ok = True
            _LOGGER.warning("Millésime : carte servie via vue HTTP sur %s", _CARD_URL_PATH)
        except Exception as exc:
            _LOGGER.warning("Millésime : vue HTTP impossible (%s), essai chemin statique", exc)
            # 1b. Repli : chemins statiques (API récente)
            try:
                from homeassistant.components.http import StaticPathConfig
                await hass.async_add_executor_job(_ensure_dir, _photo_dir(hass))
                await hass.http.async_register_static_paths(
                    [StaticPathConfig(_CARD_URL_PATH, card_path, False),
                     StaticPathConfig(PHOTO_URL, _photo_dir(hass), True)]
                    + ([StaticPathConfig(_GEO_URL_PATH, geo_path, True)] if geo_exists else [])
                )
                ok = True
                _LOGGER.warning("Millésime : carte servie via chemin statique")
            except Exception as exc2:
                _LOGGER.error("Millésime : impossible de servir la carte (%s)", exc2)

        if ok:
            hass.data[DOMAIN]["_card_http_done"] = True

    # ── 2. Inscrire la ressource Lovelace ─────────────────────────────────────
    try:
        lovelace = hass.data.get("lovelace")
        resources = getattr(lovelace, "resources", None) if lovelace else None

        if resources is None:
            from homeassistant.components.frontend import add_extra_js_url
            add_extra_js_url(hass, url)
            _LOGGER.warning("Millésime : carte injectée (Lovelace mode YAML) → %s", url)
            return

        if not resources.loaded:
            await resources.async_load()

        existing = [r for r in resources.async_items() if _CARD_URL_PATH in (r.get("url") or "")]
        if existing:
            for r in existing:
                if r.get("url") != url:
                    await resources.async_update_item(r["id"], {"res_type": "module", "url": url})
                    _LOGGER.warning("Millésime : ressource mise à jour → %s", url)
        else:
            await resources.async_create_item({"res_type": "module", "url": url})
            _LOGGER.warning("Millésime : ressource créée → %s", url)
    except Exception as exc:
        _LOGGER.error("Millésime : ressource Lovelace impossible (%s) — ajoutez %s à la main",
                      exc, url)


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Initialise Millésime."""
    hass.data.setdefault(DOMAIN, {})
    try:
        data = await hass.async_add_executor_job(_load, hass)
    except MillesimeLoadError as exc:
        # Rien n'est chargé, donc rien ne sera écrit : le fichier reste tel
        # quel, Home Assistant retentera le démarrage de l'intégration.
        raise ConfigEntryNotReady(f"Millésime : données illisibles ({exc})") from exc

    # Photos encore en base64 (versions ≤ 7.6.1) : en fichiers, une fois.
    pending = _pending_photos(data)
    if pending:
        done = await hass.async_add_executor_job(_store_photos, hass, [u for _, u in pending])
        for item, u in pending:
            if u in done:
                item["image_url"] = done[u]
        if done:
            try:
                await hass.async_add_executor_job(_save, hass, _dump(data))
                _LOGGER.info("Millésime — %d photo(s) sorties du fichier de données", len(done))
            except Exception as exc:  # noqa: BLE001 — elles restent valables en mémoire
                _LOGGER.error("Millésime — photos externalisées mais cave non enregistrée : %s", exc)
    else:
        try:
            removed = await hass.async_add_executor_job(_clean_photos, hass, data)
            if removed:
                _LOGGER.info("Millésime — %d photo(s) orpheline(s) supprimée(s)", removed)
        except Exception as exc:  # noqa: BLE001
            _LOGGER.debug("Millésime — nettoyage des photos : %s", exc)

    gemini_key = (
        entry.options.get("gemini_api_key")
        or entry.data.get("gemini_api_key")
        or ""
    ).strip()

    # v8.0.0 : premier relevé de la valeur dès le démarrage (écrit sur le disque avec
    # la prochaine modification : démarrer ne doit pas réécrire le fichier)
    _snapshot_values(data)

    hass.data[DOMAIN][entry.entry_id] = {
        "data":       data,
        "gemini_key": gemini_key,
    }

    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    entry.async_on_unload(entry.add_update_listener(_async_options_updated))

    # ── Découverte dynamique des modèles Gemini (v7.1.3) ──────────────────────
    # En tâche de fond pour ne pas retarder le démarrage : tant qu'elle n'a pas
    # répondu, les appels utilisent le repli stable (2.5). Corrige le 404 en
    # cascade quand les noms de modèles codés en dur n'existent pas sur la clé.
    if gemini_key:
        hass.async_create_task(_discover_gemini_models(hass, gemini_key))

    # ── Auto-service de la carte Lovelace ─────────────────────────────────────
    # La carte est servie depuis le dossier de l'intégration (mis à jour par HACS)
    # et enregistrée comme ressource avec un cache-buster = version → mise à jour
    # automatique à chaque nouvelle version, sans copie manuelle dans www/.
    await _async_register_card(hass)

    # ── WebSocket : get_data ──────────────────────────────────────────────────

    @websocket_api.websocket_command({vol.Required("type"): "millesime/get_data"})
    @websocket_api.async_response
    async def ws_get_data(hass: HomeAssistant, connection, msg: dict) -> None:
        # v7.6.2 — les données vivantes, pas une relecture du disque à chaque
        # rafraîchissement d'écran. Lecture seule : rien n'est modifié ici.
        result = _get()
        # Copie superficielle : alias « cellar » (1re cave) pour une carte en cache
        # d'une version antérieure — jamais persisté dans le fichier de données.
        payload = dict(result)
        payload["cellar"] = _cellar(result)
        # v7.6.2 : la carte compare cette version à la sienne. Un écart veut
        # dire une carte restée en cache (à recharger) ou un Home Assistant pas
        # encore redémarré après la mise à jour.
        payload["version"] = VERSION
        connection.send_result(msg["id"], payload)

    websocket_api.async_register_command(hass, ws_get_data)

    # ── WebSocket : lister les capteurs température / humidité disponibles ─────
    @websocket_api.websocket_command({vol.Required("type"): "millesime/list_sensors"})
    @websocket_api.async_response
    async def ws_list_sensors(hass: HomeAssistant, connection, msg: dict) -> None:
        temp, humid, other = [], [], []
        for state in hass.states.async_all("sensor"):
            dc = state.attributes.get("device_class")
            unit = state.attributes.get("unit_of_measurement", "") or ""
            entry = {
                "entity_id": state.entity_id,
                "name": state.attributes.get("friendly_name", state.entity_id),
                "unit": unit,
                "state": state.state,
            }
            if dc == "temperature" or "°" in unit:
                temp.append(entry)
            elif dc == "humidity" or unit == "%":
                humid.append(entry)
            else:
                other.append(entry)
        temp.sort(key=lambda e: e["name"].lower())
        humid.sort(key=lambda e: e["name"].lower())
        other.sort(key=lambda e: e["name"].lower())
        connection.send_result(msg["id"], {"temperature": temp, "humidity": humid, "other": other})

    websocket_api.async_register_command(hass, ws_list_sensors)

    # ── WebSocket : enregistrer les entités capteurs choisies ─────────────────
    @websocket_api.websocket_command({
        vol.Required("type"): "millesime/set_sensors",
        vol.Optional("cellar_id"): vol.Any(str, None),
        vol.Optional("temp_entity"): vol.Any(str, None),
        vol.Optional("humid_entity"): vol.Any(str, None),
    })
    @websocket_api.async_response
    async def ws_set_sensors(hass: HomeAssistant, connection, msg: dict) -> None:
        # v7.6.2 — en mémoire, comme les services. Relire le disque ici
        # remplaçait les données vivantes par celles du fichier : un chargement
        # raté à ce moment-là effaçait toute la cave.
        data = _get()
        cellar = _cellar(data, msg.get("cellar_id"))
        if "temp_entity" in msg:
            cellar["temp_entity"] = msg["temp_entity"] or ""
        if "humid_entity" in msg:
            cellar["humid_entity"] = msg["humid_entity"] or ""
        try:
            await _persist(data)
        except HomeAssistantError as exc:
            connection.send_error(msg["id"], "save_failed", str(exc))
            return
        connection.send_result(msg["id"], {"ok": True})

    websocket_api.async_register_command(hass, ws_set_sensors)

    # ── WebSocket : historique d'une entité (recorder) ────────────────────────
    @websocket_api.websocket_command({
        vol.Required("type"): "millesime/entity_history",
        vol.Required("entity_id"): str,
        vol.Optional("hours", default=168): int,
    })
    @websocket_api.async_response
    async def ws_entity_history(hass: HomeAssistant, connection, msg: dict) -> None:
        from datetime import timedelta
        from homeassistant.util import dt as dt_util
        try:
            from homeassistant.components.recorder import history, get_instance
            end = dt_util.utcnow()
            start = end - timedelta(hours=msg["hours"])
            ent = msg["entity_id"]

            def _fetch():
                return history.state_changes_during_period(
                    hass, start, end, ent, include_start_time_state=True, no_attributes=True
                )

            states = await get_instance(hass).async_add_executor_job(_fetch)
            points = []
            for st in states.get(ent, []):
                try:
                    val = float(st.state)
                except (ValueError, TypeError):
                    continue
                ts = st.last_changed or st.last_updated
                points.append({"t": ts.isoformat(), "v": val})
            connection.send_result(msg["id"], {"entity_id": ent, "points": points})
        except Exception as exc:
            _LOGGER.warning("Millésime — historique %s impossible : %s", msg.get("entity_id"), exc)
            connection.send_result(msg["id"], {"entity_id": msg.get("entity_id"), "points": []})

    websocket_api.async_register_command(hass, ws_entity_history)

    # ── WebSocket : search_wine (texte) ───────────────────────────────────────

    @websocket_api.websocket_command({
        vol.Required("type"):  "millesime/search_wine",
        vol.Required("query"): str,
        # v7.1.9 : contexte facultatif (champs déjà saisis par l'utilisateur).
        # Facultatif → les clients antérieurs continuent de fonctionner.
        vol.Optional("context"): dict,
    })
    @websocket_api.async_response
    async def ws_search_wine(hass: HomeAssistant, connection, msg: dict) -> None:
        gkey = hass.data[DOMAIN][entry.entry_id]["gemini_key"]
        ctx = msg.get("context") or {}
        # Garde-fou : on ne transmet que des chaînes courtes et connues, pour
        # éviter qu'un client malformé n'allonge démesurément la requête.
        safe = {k: str(v)[:80] for k, v in ctx.items()
                if k in ("producer", "vintage", "appellation", "region",
                         "country", "type", "grapes") and v}
        response = await _search_wines(hass, msg["query"], gkey, context=safe)
        connection.send_result(msg["id"], response)

    websocket_api.async_register_command(hass, ws_search_wine)

    # ── WebSocket : analyze_photo ─────────────────────────────────────────────

    @websocket_api.websocket_command({
        vol.Required("type"):      "millesime/analyze_photo",
        vol.Required("image_b64"): str,
        vol.Required("mime_type"): str,
    })
    @websocket_api.async_response
    async def ws_analyze_photo(hass: HomeAssistant, connection, msg: dict) -> None:
        gkey = hass.data[DOMAIN][entry.entry_id]["gemini_key"]
        if not gkey:
            connection.send_result(msg["id"], {
                "results": [],
                "error":   ERR_INVALID_KEY,
                "source":  "gemini",
            })
            return
        results, err = await _gemini_analyze_photo(
            hass, msg["image_b64"], msg["mime_type"], gkey
        )
        connection.send_result(msg["id"], {
            "results": results,
            "error":   err,
            "source":  "gemini",
        })

    websocket_api.async_register_command(hass, ws_analyze_photo)

    # ── WebSocket : accords mets/vin par IA ───────────────────────────────────

    @websocket_api.websocket_command({
        vol.Required("type"): "millesime/pair_food",
        vol.Required("dish"): str,
    })
    @websocket_api.async_response
    async def ws_pair_food(hass: HomeAssistant, connection, msg: dict) -> None:
        gkey = hass.data[DOMAIN][entry.entry_id]["gemini_key"]
        if not gkey:
            connection.send_result(msg["id"], {"results": [], "error": ERR_INVALID_KEY})
            return
        d = copy.deepcopy(_get())
        wines = d.get("wines", [])
        results, err = await _gemini_pair_food(hass, msg["dish"], wines, gkey)
        connection.send_result(msg["id"], {"results": results, "error": err})

    websocket_api.async_register_command(hass, ws_pair_food)

    # ── WebSockets sommelier IA : accord menu, audit, opportunité (v7.0.0),
    #    envie du moment (v7.0.1) ────────────────────────────────────────────
    def _wines_of_cellar(d: dict, cellar_id: str | None) -> list[dict]:
        """Vins de la cave donnée (mêmes règles que la projection de la carte :
        slots dans les casiers de la cave, ou vins jamais placés)."""
        cellar = _cellar(d, cellar_id)
        rack_ids = {r["id"] for r in cellar.get("racks", [])}
        out = []
        for w in d.get("wines", []):
            slots = w.get("slots", [])
            if not slots or any(s.get("rack_id") in rack_ids for s in slots):
                out.append(w)
        return out

    def _gemini_key() -> str:
        return hass.data[DOMAIN][entry.entry_id].get("gemini_key", "")

    @websocket_api.websocket_command({
        vol.Required("type"): "millesime/pair_menu",
        vol.Optional("starter"): vol.Any(str, None),
        vol.Optional("main"): vol.Any(str, None),
        vol.Optional("dessert"): vol.Any(str, None),
        vol.Optional("cellar_id"): vol.Any(str, None),
    })
    @websocket_api.async_response
    async def ws_pair_menu(hass: HomeAssistant, connection, msg: dict) -> None:
        gkey = _gemini_key()
        if not gkey:
            connection.send_result(msg["id"], {"error": "no_key"})
            return
        d = copy.deepcopy(_get())
        wines = _wines_of_cellar(d, msg.get("cellar_id"))
        menu = {"starter": (msg.get("starter") or "").strip(),
                "main":    (msg.get("main") or "").strip(),
                "dessert": (msg.get("dessert") or "").strip()}
        if not any(menu.values()):
            connection.send_result(msg["id"], {"error": "empty_menu"})
            return
        if not wines:
            connection.send_result(msg["id"], {"error": "empty_cellar"})
            return
        result, usage, err = await _gemini_pair_menu(hass, gkey, menu, wines)
        connection.send_result(msg["id"],
            {"error": err} if err else {"result": result, "usage": usage})

    @websocket_api.websocket_command({
        vol.Required("type"): "millesime/audit_cellar",
        vol.Optional("budget"): vol.Any(int, float, str, None),
        vol.Optional("region"): vol.Any(str, None),
        vol.Optional("cellar_id"): vol.Any(str, None),
    })
    @websocket_api.async_response
    async def ws_audit_cellar(hass: HomeAssistant, connection, msg: dict) -> None:
        gkey = _gemini_key()
        if not gkey:
            connection.send_result(msg["id"], {"error": "no_key"})
            return
        d = copy.deepcopy(_get())
        wines = _wines_of_cellar(d, msg.get("cellar_id"))
        if not wines:
            connection.send_result(msg["id"], {"error": "empty_cellar"})
            return
        try:
            budget = max(1.0, float(msg.get("budget") or 30))
        except (TypeError, ValueError):
            budget = 30.0
        result, usage, err = await _gemini_audit_cellar(
            hass, gkey, wines, budget, (msg.get("region") or "").strip())
        connection.send_result(msg["id"],
            {"error": err} if err else {"result": result, "usage": usage})

    @websocket_api.websocket_command({
        vol.Required("type"): "millesime/country_advice",
        vol.Required("country"): str,
        vol.Optional("cellar_id"): vol.Any(str, None),
    })
    @websocket_api.async_response
    async def ws_country_advice(hass: HomeAssistant, connection, msg: dict) -> None:
        """Conseils du sommelier sur les vins d'un pays donné (v7.5.0)."""
        gkey = _gemini_key()
        if not gkey:
            connection.send_result(msg["id"], {"error": "no_key"})
            return
        country = (msg.get("country") or "").strip()
        if not country:
            connection.send_result(msg["id"], {"error": "empty_query"})
            return
        d = copy.deepcopy(_get())
        wines = [
            w for w in _wines_of_cellar(d, msg.get("cellar_id"))
            if _normalize(w.get("country", "")) == _normalize(country)
        ]
        if not wines:
            connection.send_result(msg["id"], {"error": "empty_cellar"})
            return
        result, usage, err = await _gemini_country_advice(hass, gkey, country, wines)
        connection.send_result(msg["id"],
            {"error": err} if err else {"result": result, "usage": usage})

    @websocket_api.websocket_command({
        vol.Required("type"): "millesime/opportunity",
        vol.Required("wine_text"): str,
        vol.Optional("cellar_id"): vol.Any(str, None),
    })
    @websocket_api.async_response
    async def ws_opportunity(hass: HomeAssistant, connection, msg: dict) -> None:
        gkey = _gemini_key()
        if not gkey:
            connection.send_result(msg["id"], {"error": "no_key"})
            return
        wine_text = (msg.get("wine_text") or "").strip()
        if len(wine_text) < 3:
            connection.send_result(msg["id"], {"error": "empty_query"})
            return
        d = copy.deepcopy(_get())
        wines = _wines_of_cellar(d, msg.get("cellar_id"))
        result, usage, err = await _gemini_opportunity(hass, gkey, wine_text, wines)
        connection.send_result(msg["id"],
            {"error": err} if err else {"result": result, "usage": usage})

    @websocket_api.websocket_command({
        vol.Required("type"): "millesime/craving",
        vol.Required("wants"): [str],
        vol.Optional("wants_structure"): [str],
        vol.Optional("color"): vol.Any(str, None),
        vol.Optional("cellar_id"): vol.Any(str, None),
    })
    @websocket_api.async_response
    async def ws_craving(hass: HomeAssistant, connection, msg: dict) -> None:
        """« Envie de… » (v7.0.1, structure v7.1.0) : une bouteille au profil voulu."""
        gkey = _gemini_key()
        if not gkey:
            connection.send_result(msg["id"], {"error": "no_key"})
            return
        wants = [w for w in (msg.get("wants") or []) if isinstance(w, str) and w.strip()]
        wants_s = [w for w in (msg.get("wants_structure") or []) if isinstance(w, str) and w.strip()]
        if not wants and not wants_s:
            connection.send_result(msg["id"], {"error": "empty_query"})
            return
        d = copy.deepcopy(_get())
        wines = _wines_of_cellar(d, msg.get("cellar_id"))
        if not wines:
            connection.send_result(msg["id"], {"error": "empty_cellar"})
            return
        result, usage, err = await _gemini_craving(
            hass, gkey, wants, wants_s, (msg.get("color") or "").strip(), wines)
        connection.send_result(msg["id"],
            {"error": err} if err else {"result": result, "usage": usage})

    @websocket_api.websocket_command({vol.Required("type"): "millesime/ai_usage"})
    @websocket_api.async_response
    async def ws_ai_usage(hass: HomeAssistant, connection, msg: dict) -> None:
        d = copy.deepcopy(_get())
        today = datetime.now().strftime("%Y-%m-%d")
        au = d.get("ai_usage", {})
        if au.get("date") != today:
            au = {"date": today, "prompt": 0, "output": 0, "calls": 0}
        connection.send_result(msg["id"], {"usage": au})

    websocket_api.async_register_command(hass, ws_pair_menu)
    websocket_api.async_register_command(hass, ws_audit_cellar)
    websocket_api.async_register_command(hass, ws_opportunity)
    websocket_api.async_register_command(hass, ws_country_advice)
    websocket_api.async_register_command(hass, ws_craving)
    websocket_api.async_register_command(hass, ws_ai_usage)

    # ── WebSocket : estimate_price ────────────────────────────────────────────
    @websocket_api.websocket_command({
        vol.Required("type"):  "millesime/estimate_price",
        vol.Required("query"): str,
    })
    @websocket_api.async_response
    async def ws_estimate_price(hass: HomeAssistant, connection, msg: dict) -> None:
        gkey = hass.data[DOMAIN][entry.entry_id]["gemini_key"]
        if not gkey:
            connection.send_result(msg["id"], {"price": 0, "error": ERR_INVALID_KEY})
            return
        # Recherche Gemini ciblée prix uniquement
        price_prompt = (
            f"Quel est le prix moyen constate en euros pour ce vin : {msg['query']} ? "
            "Reponds UNIQUEMENT avec un nombre decimal (ex: 18.5). Rien d'autre."
        )
        body = {"contents": [{"parts": [{"text": price_prompt}]}]}
        # v7.1.5 : appel unifié. CAS LE PLUS CRITIQUE : la sortie était limitée à
        # 32 tokens — avec le thinking actif (défaut de gemini-2.5-flash), la
        # réflexion consommait ce budget avant même d'écrire le prix, et la
        # réponse revenait vide. Thinking désactivé + marge portée à 256 tokens.
        data_r, code = await _gemini_call(
            hass, gkey, _text_models(), body,
            {"temperature": 0.1, "maxOutputTokens": 512}, 30, "estimate_price",
        )
        if data_r is None:
            connection.send_result(msg["id"], {"price": 0, "error": code or ERR_UNAVAILABLE})
            return
        _bump_ai_usage(hass, data_r)
        try:
            raw, _f = _gemini_text(data_r)          # v7.1.6 : toutes les parties
            raw = re.sub(r"[^0-9.,]", "", raw.strip()).replace(",", ".")
            price = round(float(raw), 2) if raw else 0
            connection.send_result(msg["id"], {"price": price, "error": None})
        except Exception as exc:
            _LOGGER.warning("estimate_price : réponse illisible (%s)", exc)
            connection.send_result(msg["id"], {"price": 0, "error": ERR_PARSE_ERROR})

    websocket_api.async_register_command(hass, ws_estimate_price)

    # ── Services ──────────────────────────────────────────────────────────────

    def _get() -> dict:
        return hass.data[DOMAIN][entry.entry_id]["data"]

    async def _persist(d: dict) -> None:
        hass.data[DOMAIN][entry.entry_id]["data"] = d
        _snapshot_values(d)        # v8.0.0 : la valeur se relève toute seule
        # v7.6.2 — une photo arrive de la carte en base64 : elle devient un
        # fichier ici, quel que soit le service qui l'a posée (ajout, modif,
        # dégustation…). Écriture dans un thread, réécriture sur la boucle.
        pending = _pending_photos(d)
        if pending:
            done = await hass.async_add_executor_job(_store_photos, hass, [u for _, u in pending])
            for item, u in pending:
                if done.get(u) and item.get("image_url") == u:
                    item["image_url"] = done[u]
        # Instantané pris sur la boucle : aucun autre service ne peut modifier
        # les données pendant que le thread les écrit.
        text = _dump(d)
        try:
            await hass.async_add_executor_job(_save, hass, text)
        except Exception as exc:  # noqa: BLE001
            _LOGGER.error("Millésime — sauvegarde impossible : %s", exc)
            hass.bus.async_fire(f"{DOMAIN}_updated", {})
            raise HomeAssistantError(
                f"Modification faite mais NON enregistrée sur le disque : {exc}") from exc
        hass.bus.async_fire(f"{DOMAIN}_updated", {})

    # Apparence du casier (rendu par la carte) : seules les clés connues sont
    # stockées ; un objet vide ou invalide signifie « retour au style automatique »
    _STYLE_KEYS = ("material", "posts", "feet", "cross_braces", "roof", "accent")

    def _rack_style(call: ServiceCall) -> dict | None:
        v = call.data.get("style")
        return {k: v[k] for k in _STYLE_KEYS if k in v} if isinstance(v, dict) else None

    def _call_xrows(call: ServiceCall) -> int:
        """Taille du cube : 1 à 6 rangs par compartiment."""
        return _rack_xrows({"xrows": call.data.get("xrows")})

    def _call_xsize(call: ServiceCall) -> int:
        """Taille du cube à losange : 1 à 4 bouteilles par côté de carré."""
        return _rack_xsize({"xsize": call.data.get("xsize", 2)})

    def _call_depth(call: ServiceCall) -> int:
        """Profondeur demandée : 1 ou 2. Au-delà, une clayette ne tient plus."""
        try:
            return max(1, min(2, int(call.data.get("depth", 1))))
        except (TypeError, ValueError):
            return 1

    def _call_levels(call: ServiceCall, layout: str) -> int:
        """Niveaux de superposition : 1 à 4, uniquement pour la disposition « stacked »."""
        if layout != "stacked":
            return 1
        try:
            return max(1, min(4, int(call.data.get("levels", 2))))
        except (TypeError, ValueError):
            return 2

    async def svc_add_rack(call: ServiceCall) -> None:
        d = _get()
        cellar = _cellar(d, call.data.get("cellar_id"))
        cols = int(call.data.get("columns", 8))
        shelves = int(call.data.get("shelves", call.data.get("rows", 2)))
        layout = call.data.get("layout", "side_by_side")
        levels = _call_levels(call, layout)
        depth = _call_depth(call)
        rack = {
            "id":      _uid(),
            "name":    call.data.get("name", f"Casier {len(cellar['racks']) + 1}"),
            "columns": cols, "shelves": shelves, "levels": levels, "depth": depth,
            "layout":  layout,
            "orientation": call.data.get("orientation", "punt"),
        }
        if layout == "x_rack":
            rack["xrows"] = _call_xrows(call)
        if layout == "x_diamond":
            rack["xsize"] = _call_xsize(call)
        rack["slots"] = _rack_capacity(rack)
        style = _rack_style(call)
        if style:
            rack["style"] = style
        cellar["racks"].append(rack)
        await _persist(d)

    async def svc_update_rack(call: ServiceCall) -> None:
        d = _get()
        fid = _call_rack_id(call)
        target_cid = call.data.get("cellar_id")
        src_cellar = None
        f = None
        for c in _cellars(d):
            for r in c.get("racks", []):
                if r.get("id") == fid:
                    src_cellar = c
                    f = r
                    break
            if f is not None:
                break
        if f is not None:
            for k in ["name", "columns", "shelves", "layout", "orientation"]:
                if k in call.data:
                    f[k] = call.data[k]
            if "rows" in call.data and "shelves" not in call.data:  # alias déprécié
                f["shelves"] = call.data["rows"]
            if "levels" in call.data or "layout" in call.data:
                if f.get("layout") != "stacked":
                    f["levels"] = 1
                else:
                    try:
                        f["levels"] = max(1, min(4, int(call.data.get("levels", f.get("levels", 2)))))
                    except (TypeError, ValueError):
                        f["levels"] = max(1, min(4, int(f.get("levels", 2) or 2)))
            if "depth" in call.data:
                f["depth"] = _call_depth(call)
            if "xrows" in call.data or f.get("layout") == "x_rack":
                if f.get("layout") == "x_rack":
                    f["xrows"] = _call_xrows(call) if "xrows" in call.data else _rack_xrows(f)
                    f.pop("xcaps", None)
                else:
                    f.pop("xrows", None)
                    f.pop("xcaps", None)
            if "xsize" in call.data or f.get("layout") == "x_diamond":
                if f.get("layout") == "x_diamond":
                    f["xsize"] = _call_xsize(call) if "xsize" in call.data else _rack_xsize(f)
                else:
                    f.pop("xsize", None)
            if "style" in call.data:
                style = _rack_style(call)
                if style:
                    f["style"] = style
                else:
                    f.pop("style", None)
            f["slots"] = _rack_capacity(f)
            if target_cid:
                dst_cellar = next((c for c in _cellars(d) if c.get("id") == target_cid), None)
                if dst_cellar is not None and dst_cellar is not src_cellar:
                    src_cellar["racks"] = [r for r in src_cellar.get("racks", []) if r.get("id") != fid]
                    dst_cellar.setdefault("racks", []).append(f)
        await _persist(d)

    async def svc_reorder_racks(call: ServiceCall) -> None:
        """Ordre des casiers d'une cave, du haut vers le bas (v7.6.1).

        Demandé par gerardsamara : un casier ajouté se range en bas, et rien ne
        permettait de le remonter. La cave visée est `cellar_id`, ou à défaut
        celle du premier casier cité.
        """
        d = _get()
        ids = call.data.get("rack_ids") or []
        if isinstance(ids, str):
            ids = [p.strip() for p in ids.split(",") if p.strip()]
        cid = call.data.get("cellar_id")
        cellar = next((c for c in _cellars(d) if c.get("id") == cid), None) if cid else None
        if cellar is None and not cid:
            cellar = next((c for c in _cellars(d)
                           if any(r.get("id") in ids for r in c.get("racks", []))), None)
        if cellar is None:
            raise HomeAssistantError("Cave introuvable pour réordonner ses casiers")
        cellar["racks"] = _reorder_racks(cellar.get("racks", []), ids)
        await _persist(d)

    async def svc_remove_rack(call: ServiceCall) -> None:
        d = _get()
        fid = _call_rack_id(call)
        for c in _cellars(d):
            c["racks"] = [f for f in c["racks"] if f["id"] != fid]
        for w in d["wines"]:
            w["slots"] = [s for s in w["slots"] if s["rack_id"] != fid]
        d["wines"] = [w for w in d["wines"] if w["slots"]]
        await _persist(d)

    async def svc_add_wine(call: ServiceCall) -> None:
        """Crée un nouveau vin avec un premier emplacement."""
        d = _get()
        rack_id = _call_rack_id(call)
        slot     = int(call.data.get("slot", 0))
        if _slot_taken(d, rack_id, slot):
            raise HomeAssistantError(f"L'emplacement n°{slot + 1} est déjà occupé dans ce casier.")
        d["wines"].append({
            "id":           _uid(),
            "name":         call.data.get("name", ""),
            "vintage":      call.data.get("vintage", ""),
            "type":         call.data.get("type", "red"),
            "shape":        call.data.get("shape", ""),
            "appellation":  call.data.get("appellation", ""),
            "region":       _canonical_region(d, call.data.get("region", "")),   # v7.1.8 : anti-doublon de graphie
            "grapes":       call.data.get("grapes", ""),      # v7.1.9
            "producer":     call.data.get("producer", ""),
            "country":      call.data.get("country", ""),
            "price":        float(call.data.get("price", 0)),
            "price_paid":   _paid(call.data.get("price_paid")),   # v8.0.2
            "drink_from":   call.data.get("drink_from", ""),
            "drink_until":  call.data.get("drink_until", ""),
            "notes":        call.data.get("notes", ""),
            "tasting_notes":call.data.get("tasting_notes", ""),
            "food_pairing": call.data.get("food_pairing", ""),
            "vivino_rating":float(call.data.get("vivino_rating", 0)),
            "alcohol":      _alcohol(call.data.get("alcohol")),
            "image_url":    call.data.get("image_url", ""),
            "vivino_url":   call.data.get("vivino_url", ""),
            "event":        call.data.get("event", ""),
            "gifted_by":    call.data.get("gifted_by", ""),
            # v7.5.0 : provenance. Pour un cadeau, le détail reste dans
            # gifted_by ; provenance ne porte que les achats.
            "provenance_type": call.data.get("provenance_type", ""),
            "provenance":      call.data.get("provenance", ""),
            "size":         call.data.get("size") or "75cl",
            "favorite":     bool(call.data.get("favorite", False)),
            "added_date":   call.data.get("added_date") or datetime.now().strftime("%Y-%m-%d"),
            "slots":        [_mk_slot(rack_id, slot, call.data.get("slot_comment"))],
        })
        await _persist(d)

    async def svc_update_wine(call: ServiceCall) -> None:
        """Met à jour les métadonnées d'un vin (s'applique à tous ses emplacements)."""
        d = _get()
        for w in d["wines"]:
            if w["id"] == call.data["wine_id"]:
                _update_wine_fields(d, w, call.data)
                break
        await _persist(d)

    async def svc_add_slot(call: ServiceCall) -> None:
        """Ajoute un emplacement à un vin existant."""
        d = _get()
        wine_id  = call.data["wine_id"]
        rack_id = _call_rack_id(call)
        slot     = int(call.data.get("slot", 0))
        if _slot_taken(d, rack_id, slot):
            raise HomeAssistantError(f"L'emplacement n°{slot + 1} est déjà occupé dans ce casier.")
        for w in d["wines"]:
            if w["id"] == wine_id:
                w["slots"].append(_mk_slot(rack_id, slot, call.data.get("comment"), call.data.get("size")))
                break
        await _persist(d)

    async def svc_update_slot(call: ServiceCall) -> None:
        """Met à jour les attributs d'une bouteille (format, commentaire) sans la déplacer."""
        d = _get()
        wine_id  = call.data["wine_id"]
        slot_idx = int(call.data.get("slot_idx", 0))
        for w in d["wines"]:
            if w["id"] == wine_id:
                if slot_idx >= len(w["slots"]):
                    raise HomeAssistantError(f"Index d'emplacement {slot_idx} invalide pour ce vin.")
                s = w["slots"][slot_idx]
                for k in ("size", "comment"):
                    if k in call.data:
                        v = str(call.data[k]).strip()
                        if v:
                            s[k] = v
                        else:
                            s.pop(k, None)   # champ vidé → retour à la valeur du vin
                break
        await _persist(d)

    async def svc_move_slot(call: ServiceCall) -> None:
        """Déplace un emplacement d'un vin vers une nouvelle position."""
        d = _get()
        wine_id   = call.data["wine_id"]
        slot_idx  = int(call.data.get("slot_idx", 0))
        new_rack = _call_rack_id(call)
        new_slot  = int(call.data.get("slot", 0))
        if _slot_taken(d, new_rack, new_slot, exclude_wine_id=wine_id, exclude_slot_idx=slot_idx):
            raise HomeAssistantError(f"L'emplacement n°{new_slot + 1} est déjà occupé dans ce casier.")
        for w in d["wines"]:
            if w["id"] == wine_id:
                if slot_idx >= len(w["slots"]):
                    raise HomeAssistantError(f"Index d'emplacement {slot_idx} invalide pour ce vin.")
                # Préserve les clés annexes (commentaire de bouteille…) lors du déplacement
                w["slots"][slot_idx] = {**w["slots"][slot_idx], "rack_id": new_rack, "slot": new_slot}
                break
        await _persist(d)

    async def svc_swap_slots(call: ServiceCall) -> None:
        """Permute DEUX emplacements occupés (échange de position). Atomique : ne
        nécessite AUCUN emplacement libre → fonctionne même cave pleine.
        Porté de la PR #6 (contribution Pulpyyyy)."""
        d = _get()
        wa = call.data["wine_id_a"]; ia = int(call.data.get("slot_idx_a", 0))
        wb = call.data["wine_id_b"]; ib = int(call.data.get("slot_idx_b", 0))
        sa = sb = None
        for w in d["wines"]:
            if w["id"] == wa and ia < len(w.get("slots", [])):
                sa = w["slots"][ia]
            if w["id"] == wb and ib < len(w.get("slots", [])):
                sb = w["slots"][ib]
        if sa is None or sb is None:
            raise HomeAssistantError("Emplacement introuvable pour la permutation.")
        if sa is sb:
            return  # même emplacement : rien à faire
        # Échange uniquement la POSITION (casier + numéro) ; le format/commentaire
        # propres à chaque bouteille restent sur leur bouteille.
        sa["rack_id"], sb["rack_id"] = sb["rack_id"], sa["rack_id"]
        sa["slot"], sb["slot"] = sb["slot"], sa["slot"]
        await _persist(d)

    async def svc_remove_slot(call: ServiceCall) -> None:
        """Supprime un emplacement. Supprime le vin si c'était le dernier."""
        d = _get()
        wine_id  = call.data["wine_id"]
        slot_idx = int(call.data.get("slot_idx", 0))
        for w in d["wines"]:
            if w["id"] == wine_id:
                if slot_idx >= len(w["slots"]):
                    raise HomeAssistantError(f"Index d'emplacement {slot_idx} invalide pour ce vin.")
                if len(w["slots"]) <= 1:
                    d["wines"].remove(w)
                else:
                    w["slots"].pop(slot_idx)
                break
        await _persist(d)

    async def svc_remove_wine(call: ServiceCall) -> None:
        """Supprime un vin et tous ses emplacements."""
        d = _get()
        d["wines"] = [w for w in d["wines"] if w["id"] != call.data["wine_id"]]
        await _persist(d)

    # ── Services de compatibilité (ancien format bottle_id) ───────────────────

    async def svc_add_bottle(call: ServiceCall) -> None:
        """Alias de add_wine pour compatibilité."""
        await svc_add_wine(call)

    async def svc_update_bottle(call: ServiceCall) -> None:
        """Met à jour les métadonnées et/ou déplace une bouteille (bottle_id = wine_id)."""
        d = _get()
        bottle_id = call.data["bottle_id"]
        new_rack = call.data.get("rack_id", call.data.get("floor_id"))
        new_slot  = call.data.get("slot")
        for w in d["wines"]:
            if w["id"] == bottle_id:
                _update_wine_fields(d, w, call.data)
                if new_rack is not None and new_slot is not None:
                    new_slot_int = int(new_slot)
                    if _slot_taken(d, new_rack, new_slot_int, exclude_wine_id=bottle_id, exclude_slot_idx=0):
                        raise HomeAssistantError(f"L'emplacement n°{new_slot_int + 1} est déjà occupé dans ce casier.")
                    if w["slots"]:
                        # Le format et le commentaire restent sur leur bouteille
                        w["slots"][0] = {**w["slots"][0], "rack_id": new_rack, "slot": new_slot_int}
                break
        await _persist(d)

    async def svc_remove_bottle(call: ServiceCall) -> None:
        """Supprime une bouteille par bottle_id (= wine_id). Alias de remove_wine."""
        d = _get()
        d["wines"] = [w for w in d["wines"] if w["id"] != call.data["bottle_id"]]
        await _persist(d)

    async def svc_duplicate_bottle(call: ServiceCall) -> None:
        """Duplique une bouteille vers un autre emplacement."""
        d = _get()
        bottle_id = call.data["bottle_id"]
        rack_id  = _call_rack_id(call)
        slot      = int(call.data.get("slot", 0))
        if _slot_taken(d, rack_id, slot):
            raise HomeAssistantError(f"L'emplacement n°{slot + 1} est déjà occupé dans ce casier.")
        for w in d["wines"]:
            if w["id"] == bottle_id:
                w["slots"].append({"rack_id": rack_id, "slot": slot})
                break
        await _persist(d)

    async def svc_rename_cellar(call: ServiceCall) -> None:
        d = _get()
        cellar = _cellar(d, call.data.get("cellar_id"))
        cellar["name"] = call.data.get("name", "Millésime")
        await _persist(d)

    async def svc_add_cellar(call: ServiceCall) -> None:
        """Crée une nouvelle cave (vide) dans l'instance."""
        d = _get()
        cs = _cellars(d)
        cs.append({
            "id":    _uid(),
            "name":  call.data.get("name", f"Cave {len(cs) + 1}"),
            "racks": [],
        })
        await _persist(d)

    async def svc_remove_cellar(call: ServiceCall) -> None:
        """Supprime une cave. Refusé si c'est la dernière ou si elle contient des casiers."""
        d = _get()
        cid = call.data.get("cellar_id")
        cs = _cellars(d)
        target = next((c for c in cs if c.get("id") == cid), None)
        if not target:
            raise HomeAssistantError(f"Cave introuvable : {cid}")
        if len(cs) <= 1:
            raise HomeAssistantError("Impossible de supprimer la dernière cave.")
        if target.get("racks"):
            raise HomeAssistantError(
                "Cette cave contient encore des casiers : déplacez ou supprimez-les d'abord."
            )
        d["cellars"] = [c for c in cs if c.get("id") != cid]
        await _persist(d)

    async def svc_value_snapshot(call: ServiceCall) -> None:
        """Enregistre la valeur actuelle de CHAQUE cave dans son historique."""
        d = _get()
        _snapshot_values(d, force=True)
        await _persist(d)

    async def svc_drink_bottle(call: ServiceCall) -> None:
        """Marque une bouteille comme bue : retire un emplacement, archive au journal.

        wine_id (ou bottle_id) identifie le vin ; (rack_id, slot) ou slot_idx l'emplacement bu.
        pending_review=True conserve la bouteille « à noter » dans le journal de dégustation.
        Si c'était le dernier emplacement, le vin est supprimé de la cave.
        """
        d = _get()
        wine_id = call.data.get("wine_id") or call.data.get("bottle_id")
        src = next((w for w in d["wines"] if w["id"] == wine_id), None)
        if not src:
            return
        slots = src.get("slots", [])
        slot_idx = None
        rack_id = call.data.get("rack_id")
        raw_slot = call.data.get("slot")
        if rack_id is not None and raw_slot is not None:
            try:
                slot_num = int(raw_slot)
            except (TypeError, ValueError):
                slot_num = None
            if slot_num is not None:
                for i, sl in enumerate(slots):
                    try:
                        sl_num = int(sl.get("slot", -1))
                    except (TypeError, ValueError):
                        sl_num = -1
                    if sl.get("rack_id") == rack_id and sl_num == slot_num:
                        slot_idx = i
                        break
        if slot_idx is None:
            slot_idx = int(call.data.get("slot_idx", 0))
        if slot_idx < 0 or slot_idx >= len(slots):
            raise HomeAssistantError(f"Index d'emplacement {slot_idx} invalide pour ce vin.")
        rating = call.data.get("rating", 0)
        try:
            rating = round(float(str(rating).replace(",", ".")), 1)
        except (TypeError, ValueError):
            rating = 0
        rating = max(0.0, min(5.0, float(rating)))
        comment  = str(call.data.get("comment", "") or "")
        drunk_on = call.data.get("drunk_date") or datetime.now().strftime("%Y-%m-%d")
        pending_review = bool(call.data.get("pending_review", False))

        drunk_slot = slots[slot_idx]
        log = d.setdefault("tasting_log", [])
        entry_rec = {
            "id":            _uid(),
            "name":          src.get("name", ""),
            "size":          drunk_slot.get("size") or src.get("size", ""),
            "bottle_comment": drunk_slot.get("comment", ""),
            "favorite":      bool(src.get("favorite", False)),
            "vintage":       src.get("vintage", ""),
            "type":          src.get("type", "red"),
            "appellation":   src.get("appellation", ""),
            "region":        src.get("region", ""),
            "country":       src.get("country", ""),
            "producer":      src.get("producer", ""),
            "price":         src.get("price", 0),
            "price_paid":    _paid(src.get("price_paid")),
            "tasting_notes": src.get("tasting_notes", ""),
            "food_pairing":  src.get("food_pairing", ""),
            "vivino_rating": src.get("vivino_rating", 0),
            "alcohol":       src.get("alcohol", 0),
            "image_url":     src.get("image_url", ""),
            "added_date":    src.get("added_date", ""),
            "drunk_date":    drunk_on,
            "my_rating":     rating,
            "my_comment":    comment,
        }
        if pending_review:
            entry_rec["pending_review"] = True
        log.append(entry_rec)
        # Garder les 1000 dernières dégustations
        d["tasting_log"] = log[-1000:]
        # Retirer l'emplacement bu ; supprimer le vin si c'était le dernier
        if len(src["slots"]) <= 1:
            d["wines"].remove(src)
        else:
            src["slots"].pop(slot_idx)
        await _persist(d)

    async def svc_release_bottles(call: ServiceCall) -> None:
        """Retire un ou plusieurs emplacements atomiquement (retrait simple, vente ou cadeau)."""
        d = _get()
        reason = str(call.data.get("reason") or "remove").strip().lower()
        if reason not in ("remove", "sell", "gift"):
            raise HomeAssistantError(f"Motif de sortie invalide : {reason}")

        raw_items = call.data.get("items")
        if raw_items is None and call.data.get("wine_id"):
            raw_items = [{
                "wine_id": call.data.get("wine_id"),
                "rack_id": call.data.get("rack_id"),
                "slot": call.data.get("slot"),
                "slot_idx": call.data.get("slot_idx"),
            }]
        if not isinstance(raw_items, list) or not raw_items:
            raise HomeAssistantError("Aucune bouteille spécifiée.")

        wines_by_id = {w.get("id"): w for w in d.get("wines", []) if w.get("id")}
        seen: set[tuple[str, int]] = set()
        resolved: list[tuple[dict, int, dict]] = []

        for item in raw_items:
            if not isinstance(item, dict):
                continue
            wid = item.get("wine_id") or item.get("bottle_id")
            candidates = [wines_by_id[wid]] if wid and wid in wines_by_id else ([] if wid else d.get("wines", []))
            rack_id = item.get("rack_id")
            raw_slot = item.get("slot")
            raw_sidx = item.get("slot_idx")

            matched = None
            if rack_id is not None and raw_slot is not None:
                try:
                    slot_num = int(raw_slot)
                except (TypeError, ValueError):
                    slot_num = None
                if slot_num is not None:
                    for w in candidates:
                        for idx, sl in enumerate(w.get("slots", [])):
                            try:
                                sl_num = int(sl.get("slot", -1))
                            except (TypeError, ValueError):
                                sl_num = -1
                            if sl.get("rack_id") == rack_id and sl_num == slot_num:
                                matched = (w, idx, sl)
                                break
                        if matched is not None:
                            break
            elif wid and wid in wines_by_id and raw_sidx is not None:
                w = wines_by_id[wid]
                try:
                    idx = int(raw_sidx)
                except (TypeError, ValueError):
                    idx = -1
                if 0 <= idx < len(w.get("slots", [])):
                    matched = (w, idx, w["slots"][idx])

            if matched is not None:
                w, idx, sl = matched
                key = (w["id"], idx)
                if key not in seen:
                    seen.add(key)
                    resolved.append((w, idx, sl))

        if not resolved:
            raise HomeAssistantError("Aucune bouteille valide à retirer.")

        recipient = str(call.data.get("recipient") or "").strip()[:120]
        comment = str(call.data.get("comment") or "").strip()[:500]
        exit_date = str(call.data.get("date") or "").strip() or datetime.now().strftime("%Y-%m-%d")
        sale_price = None
        if reason == "sell":
            raw_price = call.data.get("sale_price")
            if raw_price not in (None, ""):
                try:
                    sale_price = round(float(str(raw_price).replace(",", ".")), 2)
                except (TypeError, ValueError) as exc:
                    raise HomeAssistantError(f"Prix de vente invalide : {raw_price}") from exc
                if sale_price < 0:
                    raise HomeAssistantError("Le prix de vente ne peut pas être négatif.")

        if reason in ("sell", "gift"):
            grouped: dict[tuple[str, str], dict] = {}
            for w, _idx, sl in resolved:
                sz = sl.get("size") or w.get("size", "")
                gkey = (w["id"], sz)
                if gkey not in grouped:
                    grouped[gkey] = {
                        "wine_id":     w.get("id", ""),
                        "name":        w.get("name", ""),
                        "vintage":     w.get("vintage", ""),
                        "type":        w.get("type", "red"),
                        "producer":    w.get("producer", ""),
                        "appellation": w.get("appellation", ""),
                        "region":      w.get("region", ""),
                        "country":     w.get("country", ""),
                        "size":        sz,
                        "price":       float(w.get("price", 0) or 0),
                        "quantity":    0,
                    }
                grouped[gkey]["quantity"] += 1
            grouped_items = list(grouped.values())
            total_bottles = sum(it["quantity"] for it in grouped_items)
            estimated_value = round(sum(it["price"] * it["quantity"] for it in grouped_items), 2)
            elog = d.setdefault("exit_log", [])
            elog.append({
                "id":              _uid(),
                "reason":          reason,
                "date":            exit_date,
                "recipient":       recipient,
                "sale_price":      sale_price,
                "estimated_value": estimated_value,
                "comment":         comment,
                "total_bottles":   total_bottles,
                "items":           grouped_items,
            })
            d["exit_log"] = elog[-1000:]

        by_wine: dict[str, tuple[dict, list[int]]] = {}
        for w, idx, _sl in resolved:
            by_wine.setdefault(w["id"], (w, []))[1].append(idx)
        empty_ids: set[str] = set()
        for wid, (w, idxs) in by_wine.items():
            for idx in sorted(set(idxs), reverse=True):
                if 0 <= idx < len(w.get("slots", [])):
                    w["slots"].pop(idx)
            if not w.get("slots"):
                empty_ids.add(wid)
        if empty_ids:
            d["wines"] = [w for w in d.get("wines", []) if w.get("id") not in empty_ids]
        await _persist(d)

    # ── « À racheter » (v8.0.2) ───────────────────────────────────────────────

    async def svc_rebuy_add(call: ServiceCall) -> None:
        """Ajoute un vin à la liste « À racheter ». Déjà présent : la quantité s'ajoute."""
        d = _get()
        item = {k: call.data[k] for k in _REBUY_FIELDS if call.data.get(k) not in (None, "")}
        item["name"] = str(item.get("name") or "").strip()[:200]
        if not item["name"]:
            raise HomeAssistantError("Le nom du vin est requis.")
        if item.get("type") not in _WINE_TYPE_KEYS:
            item["type"] = "red"
        for k in ("price", "price_paid"):
            if k in item:
                item[k] = _paid(item[k])
        qty = _qty(call.data.get("qty"), top=99)
        rebuy = d.setdefault("rebuy", [])
        key = (_normalize(item["name"]), str(item.get("vintage", "")), item["type"])
        for r in rebuy:
            if key == (_normalize(r.get("name", "")), str(r.get("vintage", "")), r.get("type")):
                r["qty"] = min(99, _qty(r.get("qty")) + qty)
                break
        else:
            rebuy.append({**item, "id": _uid(), "qty": qty,
                          "added_date": datetime.now().strftime("%Y-%m-%d")})
            d["rebuy"] = rebuy[-300:]
        await _persist(d)

    def _rebuy_item(d: dict, rid) -> dict:
        item = next((r for r in d.get("rebuy", []) if r.get("id") == rid), None)
        if item is None:
            raise HomeAssistantError("Ce vin n'est plus dans la liste « À racheter ».")
        return item

    async def svc_rebuy_update(call: ServiceCall) -> None:
        d = _get()
        _rebuy_item(d, call.data.get("id"))["qty"] = _qty(call.data.get("qty"), top=99)
        await _persist(d)

    async def svc_rebuy_remove(call: ServiceCall) -> None:
        d = _get()
        d["rebuy"].remove(_rebuy_item(d, call.data.get("id")))
        await _persist(d)

    async def svc_fill_purchase_prices(call: ServiceCall) -> None:
        """Recopie la valeur actuelle comme prix d'achat, là où il manque seulement."""
        d = _get()
        racks = {r["id"] for r in _cellar(d, call.data["cellar_id"])["racks"]} if call.data.get("cellar_id") else None
        for w in d["wines"]:
            here = racks is None or any(s.get("rack_id") in racks for s in w.get("slots", []))
            if here and not _paid(w.get("price_paid")) and _paid(w.get("price")):
                w["price_paid"] = _paid(w["price"])
        await _persist(d)

    # ── Import d'un fichier lu par la carte (v8.0.2) ──────────────────────────
    # CellarTracker, Vivino, Excel, CSV, Vinotag : la carte lit le fichier et montre
    # la liste ; le serveur ne reçoit que les vins choisis et les range d'un bloc.

    async def svc_import_wines(call: ServiceCall) -> None:
        d = _get()
        rows = [r for r in (call.data.get("wines") or []) if isinstance(r, dict) and str(r.get("name") or "").strip()]
        if not rows:
            raise HomeAssistantError("Aucun vin à importer.")
        need = sum(_qty(r.get("qty")) for r in rows)
        if need > 5000:
            raise HomeAssistantError(f"{need} bouteilles : importez au plus 5 000 bouteilles à la fois.")
        cellar = _cellar(d, call.data.get("cellar_id"))
        occ = {(s.get("rack_id"), s.get("slot")) for w in d["wines"] for s in w.get("slots", [])}

        def _free(rk: dict) -> list[tuple[str, int]]:
            return [(rk["id"], i) for i in range(rk.get("slots") or _rack_capacity(rk)) if (rk["id"], i) not in occ]

        def _is_import(rk: dict) -> bool:
            return str(rk.get("name", "")).startswith(IMPORT_RACK)

        # Places existantes : toute la cave si demandé, puis les casiers « À ranger »
        racks = cellar["racks"]
        spots: list[tuple[str, int]] = []
        if call.data.get("place") == "free":
            for rk in racks:
                if not _is_import(rk):
                    spots += _free(rk)
        for rk in racks:
            if _is_import(rk):
                spots += _free(rk)
        # Puis de nouveaux casiers « À ranger », de dix étagères au plus
        made: list[str] = []
        while len(spots) < need:
            n = sum(1 for rk in racks if _is_import(rk))
            shelves = min(10, -(-(need - len(spots)) // 8))
            rk = {"id": _uid(), "name": IMPORT_RACK if not n else f"{IMPORT_RACK} {n + 1}",
                  "columns": 8, "shelves": shelves, "levels": 1, "depth": 1,
                  "slots": 8 * shelves, "layout": "side_by_side", "orientation": "punt"}
            racks.append(rk)
            made.append(rk["id"])
            spots += _free(rk)

        today = datetime.now().strftime("%Y-%m-%d")
        by_id = {w.get("id"): w for w in d["wines"]}
        new_ids: list[str] = []
        added: list[tuple[str, str, int]] = []

        def _s(r: dict, k: str, top: int = 200) -> str:
            v = r.get(k)
            return "" if v is None else str(v).strip()[:top]

        def _year(r: dict, k: str) -> str:
            v = _s(r, k, 10)
            return v if re.fullmatch(r"(1[89]|20)\d\d", v) else ""

        cursor = 0
        for r in rows:
            size = _s(r, "size", 10) or "75cl"
            slots = []
            for _ in range(_qty(r.get("qty"))):
                rid, sl = spots[cursor]
                cursor += 1
                # Le format suit la bouteille : il survit à une fusion de fiches
                slots.append(_mk_slot(rid, sl, _s(r, "comment"), size if size != "75cl" else None))
            old = by_id.get(r.get("wine_id")) if r.get("wine_id") else None
            if old is not None:
                old.setdefault("slots", []).extend(slots)
                added += [(old["id"], s["rack_id"], s["slot"]) for s in slots]
                continue
            paid = _paid(r.get("price_paid"))
            store = _s(r, "provenance")
            wine = {
                "id": _uid(), "name": _s(r, "name"), "vintage": _year(r, "vintage"),
                "type": r.get("type") if r.get("type") in _WINE_TYPE_KEYS else "red",
                "shape": "", "appellation": _s(r, "appellation"),
                "region": _canonical_region(d, _s(r, "region")), "grapes": _s(r, "grapes"),
                "producer": _s(r, "producer"), "country": _s(r, "country"),
                "price": _paid(r.get("price")) or paid, "price_paid": paid,
                "drink_from": _year(r, "drink_from"), "drink_until": _year(r, "drink_until"),
                "notes": _s(r, "notes", 2000), "tasting_notes": "", "food_pairing": "",
                "vivino_rating": 0.0, "alcohol": _alcohol(r.get("alcohol")),
                "image_url": "", "vivino_url": "", "event": "", "gifted_by": "",
                "provenance_type": "other" if store else "", "provenance": store,
                "size": size, "favorite": False,
                "added_date": _s(r, "added_date", 10) if re.fullmatch(r"\d{4}-\d\d-\d\d", _s(r, "added_date", 10)) else today,
                "slots": slots,
            }
            d["wines"].append(wine)
            new_ids.append(wine["id"])
        # De quoi revenir en arrière, jusqu'au prochain redémarrage
        hass.data[DOMAIN][entry.entry_id]["last_import"] = {
            "wines": new_ids, "slots": added, "racks": made, "cellar": cellar["id"]}
        await _persist(d)
        _LOGGER.info("Millésime — import %s : %d vins (%d bouteilles)",
                     call.data.get("source") or "fichier", len(rows), need)

    async def svc_import_undo(call: ServiceCall) -> None:
        """Annule le dernier import, sans toucher à ce qui a été fait depuis."""
        last = hass.data[DOMAIN][entry.entry_id].pop("last_import", None)
        if not last:
            raise HomeAssistantError("Cet import ne peut plus être annulé.")
        d = _get()
        gone, spots = set(last["wines"]), set(last["slots"])
        d["wines"] = [w for w in d["wines"] if w.get("id") not in gone]
        for w in d["wines"]:
            if any(s[0] == w.get("id") for s in spots):
                w["slots"] = [s for s in w["slots"] if (w["id"], s.get("rack_id"), s.get("slot")) not in spots]
        used = {s.get("rack_id") for w in d["wines"] for s in w.get("slots", [])}
        cellar = next((c for c in _cellars(d) if c.get("id") == last["cellar"]), None)
        if cellar:
            cellar["racks"] = [r for r in cellar["racks"] if r["id"] not in last["racks"] or r["id"] in used]
        await _persist(d)

    async def _import_vinotag_run(cellar_id: str | None = None) -> None:
        """Importe <config>/millesime_import_vinotag.csv puis efface le fichier."""
        path = hass.config.path("millesime_import_vinotag.csv")
        if not await hass.async_add_executor_job(os.path.exists, path):
            raise HomeAssistantError(
                "Fichier millesime_import_vinotag.csv introuvable dans le dossier de configuration de Home Assistant."
            )

        def _read() -> list[dict]:
            with open(path, encoding="utf-8-sig", newline="") as f:
                return list(csv.DictReader(f))

        rows = await hass.async_add_executor_job(_read)
        rows = [r for r in rows if (r.get("wine_name") or "").strip()]
        if not rows:
            raise HomeAssistantError("millesime_import_vinotag.csv : aucune ligne de vin valide (export Vinotag attendu).")

        d = _get()
        # Auto-placement : emplacements libres dans l'ordre des casiers de la cave cible
        cellar = _cellar(d, cellar_id)
        occ = {(s["rack_id"], s["slot"]) for w in d["wines"] for s in w.get("slots", [])}
        free: list[tuple[str, int]] = []
        for rk in cellar["racks"]:
            total = rk.get("slots") or _rack_capacity(rk)
            free.extend((rk["id"], i) for i in range(total) if (rk["id"], i) not in occ)
        need = sum(max(1, int(_vt_num(r.get("bottle_quantity")) or 1)) for r in rows)
        if len(free) < need:
            # Capacité insuffisante : casier « Import » créé à la volée
            cols = 8
            shelves = max(1, -(-(need - len(free)) // cols))
            rack = {"id": _uid(), "name": "Import", "columns": cols,
                    "shelves": shelves, "levels": 1,
                    "slots": cols * shelves, "layout": "side_by_side"}
            cellar["racks"].append(rack)
            free.extend((rack["id"], i) for i in range(cols * shelves))

        cursor = 0
        for r in rows:
            qty = max(1, int(_vt_num(r.get("bottle_quantity")) or 1))
            comment = (r.get("bottle_comment") or "").strip()
            slots = []
            for _ in range(qty):
                rid, sl = free[cursor]
                cursor += 1
                slots.append(_mk_slot(rid, sl, comment))
            region = (r.get("wine_region") or "").strip().lower()
            country = (r.get("wine_country") or "").strip().lower()
            d["wines"].append({
                "id":           _uid(),
                "name":         (r.get("wine_name") or "").strip(),
                "vintage":      (r.get("millesime_year") or "").strip(),
                "type":         VINOTAG_TYPES.get((r.get("wine_type") or "").strip(), "red"),
                "appellation":  "",
                "region":       VINOTAG_REGIONS.get(region, region.replace("_", " ").title()),
                "producer":     (r.get("wine_domain") or "").strip(),
                "country":      VINOTAG_COUNTRIES.get(country, country.upper()),
                # Prix retenu : valeur actuelle (bottle_real_price), sinon prix d'achat
                "price":        _vt_num(r.get("bottle_real_price"), r.get("bottle_buying_price")),
                "drink_from":   _vt_year(r.get("wine_apogee_start")),
                "drink_until":  _vt_year(r.get("wine_apogee_end")),
                "notes":        (r.get("wine_comment") or "").strip(),
                "tasting_notes": "",
                "food_pairing": "",
                "vivino_rating": _vt_num(r.get("rating")),
                # Degré : le nom de la colonne varie selon les exports, 0 si absente
                "alcohol":      _alcohol(next((v for k, v in r.items() if v and k and re.search(
                    r"alcohol|alcool|degre|abv", k.lower())), 0)),
                "image_url":    "",
                "vivino_url":   "",
                "event":        "",
                "size":         (r.get("bottle_size") or "").strip() or "75cl",
                "favorite":     (r.get("favorite") or "").strip().lower() == "true",
                "added_date":   _vt_date(r.get("last_bottle_added")) or datetime.now().strftime("%Y-%m-%d"),
                "slots":        slots,
            })
        await _persist(d)
        # Effacé uniquement si l'import a réussi
        await hass.async_add_executor_job(os.remove, path)
        _LOGGER.info("Millésime — import Vinotag : %d vins (%d bouteilles), fichier effacé", len(rows), need)

    async def svc_import_vinotag(call: ServiceCall) -> None:
        await _import_vinotag_run(call.data.get("cellar_id"))

    async def _geo_run(d: dict, *, scope: str = "missing", limit: int = 400) -> dict:
        """Complète la bibliothèque de coordonnées via Gemini.

        scope="missing" : seulement les clés absentes (le cas courant, gratuit
        pour tout ce qui est déjà connu). scope="all" : tout est re-géocodé, pour
        corriger une bibliothèque douteuse.
        Les pays passent EN PREMIER : ils servent ensuite de point d'ancrage au
        garde-fou de plausibilité des appellations et des châteaux.
        """
        api_key = hass.data[DOMAIN][entry.entry_id].get("gemini_key", "")
        if not api_key:
            raise HomeAssistantError(
                "Aucune clé Gemini : les coordonnées des châteaux viennent de l'IA."
            )
        lib = d.setdefault("geo_library", {})
        wanted: dict = {}
        for w in d.get("wines", []):
            for key, label in _geo_candidates(w):
                if key not in wanted:
                    wanted[key] = label
        todo = [(k, l) for k, l in wanted.items() if scope == "all" or k not in lib]
        # pays d'abord, puis régions, appellations, châteaux
        order = {"country": 0, "region": 1, "appellation": 2, "estate": 3}
        todo.sort(key=lambda it: order.get(it[0].split("|", 1)[0], 9))
        todo = todo[:limit]

        total = len(todo)
        added = rejected = 0
        hass.bus.async_fire(f"{DOMAIN}_geo_progress", {"done": 0, "total": total})
        for i in range(0, total, _GEO_BATCH):
            chunk = todo[i:i + _GEO_BATCH]
            try:
                found, err = await _gemini_geocode(hass, api_key, chunk)
            except Exception as exc:            # quota, réseau : on garde l'acquis
                _LOGGER.warning("Millésime — géocodage interrompu : %s", exc)
                break
            if err:
                _LOGGER.warning("Millésime — géocodage : %s", err)
                break
            now = datetime.now().strftime("%Y-%m-%d")
            for key, pos in found.items():
                if not _geo_plausible(lib, key, pos["lat"], pos["lon"]):
                    rejected += 1
                    continue
                lib[key] = {"lat": pos["lat"], "lon": pos["lon"],
                            "label": wanted.get(key, ""), "updated": now}
                added += 1
            hass.bus.async_fire(
                f"{DOMAIN}_geo_progress",
                {"done": min(i + _GEO_BATCH, total), "total": total},
            )
        hass.bus.async_fire(f"{DOMAIN}_geo_progress", {"done": total, "total": total})
        if rejected:
            _LOGGER.info(
                "Millésime — %d coordonnée(s) écartée(s) : hors bornes ou trop "
                "loin du pays annoncé", rejected,
            )
        return {"demandees": total, "ajoutees": added, "ecartees": rejected,
                "bibliotheque": len(lib)}

    async def svc_update_geo_library(call: ServiceCall) -> None:
        """Met à jour la bibliothèque de coordonnées via Gemini."""
        d = _get()
        scope = "all" if call.data.get("refresh_all") else "missing"
        limit = int(call.data.get("limit") or 400)
        stats = await _geo_run(d, scope=scope, limit=limit)
        await _persist(d)
        _LOGGER.info("Millésime — bibliothèque géo : %s", stats)

    async def svc_refresh_wines(call: ServiceCall) -> None:
        """Dédoublonne la cave puis complète les fiches via Gemini.

        1. Les vins identiques (nom normalisé + millésime + type) sont fusionnés :
           le premier conserve ses données, récupère les emplacements des doublons
           et leurs champs non vides manquants.
        2. Chaque vin est recherché via Gemini (fallback Open Food Facts) ; seuls
           ses CHAMPS VIDES sont complétés — aucune donnée saisie n'est écrasée.
        """
        d = _get()

        # 1) Fusion des doublons
        merged = 0
        seen: dict = {}
        keep: list = []
        for w in d["wines"]:
            key = (_normalize(w.get("name", "")), str(w.get("vintage", "")), w.get("type", "red"))
            if key in seen:
                tgt = seen[key]
                tgt.setdefault("slots", []).extend(w.get("slots", []))
                for k2, v in w.items():
                    if k2 in ("id", "slots"):
                        continue
                    if v and not tgt.get(k2):
                        tgt[k2] = v
                merged += 1
            else:
                seen[key] = w
                keep.append(w)
        d["wines"] = keep

        # 2) Enrichissement Gemini (champs vides uniquement)
        gemini_key = hass.data[DOMAIN][entry.entry_id].get("gemini_key", "")
        FIELDS = [
            "appellation", "region", "producer", "country", "tasting_notes",
            "food_pairing", "drink_from", "drink_until", "aroma_profile", "structure_profile",
            "image_url", "vivino_url", "vivino_rating",
        ]
        # Options opt-in de la popup ♻️ : ces deux réglages ÉCRASENT une donnée déjà
        # saisie (par défaut, seuls les champs VIDES sont complétés) — cochés
        # explicitement par l'utilisateur, comme convenu.
        update_prices   = bool(call.data.get("update_prices", False))
        tighten_apogee  = bool(call.data.get("tighten_apogee", False))
        # v7.5.0 : le géocodage tourne APRÈS l'enrichissement, pour profiter
        # des appellations et des pays que Gemini vient justement de remplir.
        update_geo      = bool(call.data.get("update_geo", False))
        # v7.6.3 : les vins DÉJÀ BUS (journal de dégustation) peuvent aussi être
        # complétés — pays d'origine manquant, accords, profil… Toujours champs
        # VIDES uniquement, et jamais le prix : c'est celui payé à l'époque, et
        # la note, le commentaire et la date de dégustation restent intouchés.
        include_tasting = bool(call.data.get("include_tasting", False))
        # Fenêtre d'apogée « trop large » : > 12 ans, la limite que notre PROMPT
        # impose lui-même à l'IA ("JAMAIS plus de 12 ans d'écart"). Une fenêtre
        # existante plus large que ça vient forcément d'avant ce garde-fou de
        # prompt (ou d'une saisie manuelle très vague) → candidate au resserrement.
        MAX_SANE_SPAN = 12

        def _apogee_too_wide(wine: dict) -> bool:
            try:
                f, u = int(wine.get("drink_from") or 0), int(wine.get("drink_until") or 0)
            except (TypeError, ValueError):
                return False
            return bool(f and u and (u - f) > MAX_SANE_SPAN)

        updated = 0
        tasting_todo = [t for t in d.get("tasting_log", [])
                        if include_tasting and isinstance(t, dict)
                        and any(not t.get(f) for f in FIELDS)]
        total = len(d["wines"]) + len(tasting_todo)
        done = 0
        # Une même requête (nom + millésime) ne coûte qu'un appel Gemini, même
        # si le vin est en cave ET au journal, ou bu plusieurs fois.
        cache: dict = {}

        async def _lookup(query: str):
            if query not in cache:
                try:
                    res = await _search_wines(hass, query, gemini_key, full=True)
                    cache[query] = (res.get("results") or [None])[0]
                except Exception as exc:        # quota, réseau… on continue
                    _LOGGER.warning("Millésime — refresh '%s' ignoré : %s", query, exc)
                    return None                 # pas mis en cache : réessayable
            return cache[query]

        hass.bus.async_fire(f"{DOMAIN}_refresh_progress", {"done": 0, "total": total})
        for w in d["wines"]:
            done += 1
            hass.bus.async_fire(f"{DOMAIN}_refresh_progress", {"done": done, "total": total})
            needs_tighten = tighten_apogee and _apogee_too_wide(w)
            if not update_prices and not needs_tighten and not any(not w.get(f) for f in FIELDS):
                continue                        # fiche déjà complète, rien à resserrer
            query = " ".join(filter(None, [w.get("name", ""), str(w.get("vintage", ""))]))
            if len(query) < 3:
                continue
            # v7.1.8 : schéma COMPLET ici — c'est ce passage qui remplit
            # le profil aromatique et la structure des fiches existantes
            best = await _lookup(query)
            if not best:
                continue
            changed = False
            for f in FIELDS:
                if f in ("drink_from", "drink_until"):
                    continue                    # traité séparément ci-dessous
                if not w.get(f) and best.get(f):
                    w[f] = best[f]
                    changed = True
            # Fenêtre d'apogée : complétée si vide, RESSERRÉE si l'option est cochée
            # et l'ancienne fenêtre dépasse la limite — sinon jamais écrasée.
            if best.get("drink_from") and best.get("drink_until"):
                if not w.get("drink_from") or not w.get("drink_until"):
                    w["drink_from"], w["drink_until"] = best["drink_from"], best["drink_until"]
                    changed = True
                elif needs_tighten and not _apogee_too_wide({
                        "drink_from": best["drink_from"], "drink_until": best["drink_until"]}):
                    # Ne remplace que si le NOUVEAU résultat est lui-même raisonnable
                    # (évite d'échanger une fenêtre large contre une autre fenêtre large)
                    w["drink_from"], w["drink_until"] = best["drink_from"], best["drink_until"]
                    changed = True
            if update_prices:
                new_price = round(float(best.get("price") or 0), 2)
                if new_price > 0 and new_price != float(w.get("price") or 0):
                    w["price"] = new_price
                    changed = True
            if changed:
                updated += 1

        # v7.6.3 — vins déjà bus : mêmes champs, vides uniquement, jamais le prix.
        tasted = 0
        for t in tasting_todo:
            done += 1
            hass.bus.async_fire(f"{DOMAIN}_refresh_progress", {"done": done, "total": total})
            query = " ".join(filter(None, [t.get("name", ""), str(t.get("vintage", "") or "")]))
            if len(query) < 3:
                continue
            best = await _lookup(query)
            if not best:
                continue
            changed = False
            # FIELDS est la liste commune avec les vins en cave : un champ ajouté
            # demain aux fiches sera aussi complété ici, sans autre changement.
            # Copie profonde : le même résultat peut servir à plusieurs entrées.
            for f in FIELDS:
                if not t.get(f) and best.get(f):
                    t[f] = copy.deepcopy(best[f])
                    changed = True
            if changed:
                tasted += 1

        if update_geo:
            try:
                await _geo_run(d, scope="missing")
            except Exception as exc:    # le rafraîchissement reste acquis
                _LOGGER.warning("Millésime — géocodage non effectué : %s", exc)
            await asyncio.sleep(0.3)            # ménage le quota Gemini
        hass.bus.async_fire(f"{DOMAIN}_refresh_progress", {"done": total, "total": total, "finished": True})
        await _persist(d)
        _LOGGER.info("Millésime — refresh : %d doublon(s) fusionné(s), %d fiche(s) "
                     "complétée(s), %d vin(s) déjà bu(s) complété(s)", merged, updated, tasted)

    async def svc_delete_tasting(call: ServiceCall) -> None:
        """Supprime une entrée du journal de dégustation."""
        d = _get()
        tid = call.data["tasting_id"]
        log = d.get("tasting_log", [])
        d["tasting_log"] = [t for t in log if t.get("id") != tid]
        await _persist(d)

    async def svc_update_tasting(call: ServiceCall) -> None:
        """Met à jour la note, le commentaire ou la date d'une entrée du journal de dégustation."""
        d = _get()
        tid = call.data["tasting_id"]
        log = d.get("tasting_log", [])
        target = next((t for t in log if t.get("id") == tid), None)
        if target is None:
            raise HomeAssistantError(f"Dégustation introuvable : {tid}")
        if "rating" in call.data:
            raw_r = call.data["rating"]
            if raw_r in (None, ""):
                target["my_rating"] = 0
            else:
                try:
                    val = round(float(str(raw_r).replace(",", ".")), 1)
                except (TypeError, ValueError):
                    val = 0
                target["my_rating"] = max(0.0, min(5.0, float(val)))
        if "comment" in call.data:
            target["my_comment"] = str(call.data["comment"] or "").strip()[:1000]
        if "drunk_date" in call.data:
            dt = str(call.data["drunk_date"] or "").strip()
            if dt:
                target["drunk_date"] = dt
        if "pending_review" in call.data:
            if bool(call.data["pending_review"]):
                target["pending_review"] = True
            else:
                target.pop("pending_review", None)
        else:
            target.pop("pending_review", None)
        await _persist(d)

    async def svc_delete_exit(call: ServiceCall) -> None:
        """Supprime une entrée du journal des ventes et cadeaux."""
        d = _get()
        eid = call.data["exit_id"]
        elog = d.get("exit_log", [])
        d["exit_log"] = [e for e in elog if e.get("id") != eid]
        await _persist(d)

    hass.services.async_register(DOMAIN, "add_rack",         svc_add_rack)
    hass.services.async_register(DOMAIN, "update_rack",      svc_update_rack)
    hass.services.async_register(DOMAIN, "remove_rack",      svc_remove_rack)
    hass.services.async_register(DOMAIN, "reorder_racks",    svc_reorder_racks)
    hass.services.async_register(DOMAIN, "add_wine",         svc_add_wine)
    hass.services.async_register(DOMAIN, "update_wine",       svc_update_wine)
    hass.services.async_register(DOMAIN, "add_slot",          svc_add_slot)
    hass.services.async_register(DOMAIN, "move_slot",         svc_move_slot)
    hass.services.async_register(DOMAIN, "swap_slots",        svc_swap_slots)
    hass.services.async_register(DOMAIN, "remove_slot",       svc_remove_slot)
    hass.services.async_register(DOMAIN, "update_slot",       svc_update_slot)
    hass.services.async_register(DOMAIN, "remove_wine",       svc_remove_wine)
    hass.services.async_register(DOMAIN, "rename_cellar",     svc_rename_cellar)
    hass.services.async_register(DOMAIN, "add_cellar",        svc_add_cellar)
    hass.services.async_register(DOMAIN, "remove_cellar",     svc_remove_cellar)
    hass.services.async_register(DOMAIN, "value_snapshot",    svc_value_snapshot)
    hass.services.async_register(DOMAIN, "drink_bottle",      svc_drink_bottle)
    hass.services.async_register(DOMAIN, "update_tasting",    svc_update_tasting)
    hass.services.async_register(DOMAIN, "delete_tasting",    svc_delete_tasting)
    hass.services.async_register(DOMAIN, "release_bottles",   svc_release_bottles)
    hass.services.async_register(DOMAIN, "delete_exit",       svc_delete_exit)
    hass.services.async_register(DOMAIN, "import_vinotag",    svc_import_vinotag)
    hass.services.async_register(DOMAIN, "import_wines",      svc_import_wines)
    hass.services.async_register(DOMAIN, "import_undo",       svc_import_undo)
    hass.services.async_register(DOMAIN, "rebuy_add",         svc_rebuy_add)
    hass.services.async_register(DOMAIN, "rebuy_update",      svc_rebuy_update)
    hass.services.async_register(DOMAIN, "rebuy_remove",      svc_rebuy_remove)
    hass.services.async_register(DOMAIN, "fill_purchase_prices", svc_fill_purchase_prices)
    hass.services.async_register(DOMAIN, "refresh_wines",     svc_refresh_wines)
    hass.services.async_register(DOMAIN, "update_geo_library", svc_update_geo_library)

    # Import Vinotag AUTOMATIQUE au lancement si le fichier est présent
    if await hass.async_add_executor_job(
        os.path.exists, hass.config.path("millesime_import_vinotag.csv")
    ):
        try:
            await _import_vinotag_run()
        except HomeAssistantError as exc:
            _LOGGER.warning("Millésime — import Vinotag au démarrage ignoré : %s", exc)
    # Compatibilité ancien format
    hass.services.async_register(DOMAIN, "add_bottle",        svc_add_bottle)
    hass.services.async_register(DOMAIN, "update_bottle",     svc_update_bottle)
    hass.services.async_register(DOMAIN, "remove_bottle",     svc_remove_bottle)
    hass.services.async_register(DOMAIN, "duplicate_bottle",  svc_duplicate_bottle)

    # Alias dépréciés (ancienne nomenclature « étage ») — automatisations existantes
    hass.services.async_register(DOMAIN, "add_floor",          svc_add_rack)
    hass.services.async_register(DOMAIN, "update_floor",       svc_update_rack)
    hass.services.async_register(DOMAIN, "remove_floor",       svc_remove_rack)

    mode = "Gemini (modèles auto-découverts) + photo" if gemini_key else "Open Food Facts"
    _LOGGER.info("Millésime v%s démarré — %s", VERSION, mode)
    return True


async def _async_options_updated(hass: HomeAssistant, entry: ConfigEntry) -> None:
    new_key = (entry.options.get("gemini_api_key") or "").strip()
    hass.data[DOMAIN][entry.entry_id]["gemini_key"] = new_key
    _SEARCH_CACHE.clear()
    # v7.1.3 : la clé a changé → re-découvrir les modèles disponibles pour elle
    # (réinitialise la sélection ; repli stable tant que la découverte n'a pas répondu)
    _GEMINI_MODELS["text"] = _GEMINI_MODELS["vision"] = None
    _GEMINI_MODELS["discovered"] = False
    if new_key:
        hass.async_create_task(_discover_gemini_models(hass, new_key))
    _LOGGER.info("Millésime — clé Gemini mise à jour, cache vidé, modèles à redécouvrir")


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    ok = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if ok:
        hass.data[DOMAIN].pop(entry.entry_id)
    return ok
