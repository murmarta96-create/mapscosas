"""Localiza y comprueba fuentes candidatas de los alojamientos del registro."""
import argparse
import csv
import html
import json
import re
import time
import unicodedata
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date
from difflib import SequenceMatcher
from functools import lru_cache
from pathlib import Path
from threading import Lock
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urljoin, urlsplit
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent.parent
CSV = ROOT / "entrada/allotjaments_turistics_mallorca.csv"
PROVISIONAL = ROOT / "entrada/alojamientos-provisional.json"
DATE = date.today().isoformat()
UA = "Mozilla/5.0 (compatible; MallorcaDiningResearch/1.0)"
DIRECTORIES = (
    "booking.", "tripadvisor.", "expedia.", "hotels.com", "trivago.", "agoda.", "kayak.", "trip.com",
    "google.", "googleusercontent.", "facebook.", "instagram.", "menumallorca.", "menudeldiamallorca.",
    "guide.michelin.", "groupon.", "qrcarta.", "tastemallorca.", "opentable.", "adictaalacarta.",
    "travel", "holiday", "bedsonline", "hotels-of-mallorca", "hotelsinmallorca", "alltur.", "tui.",
    "mallorca.com", "vacalia.", "hotelscheck-in.", "escapadarural.", "airbnb.",
)
MEALS = {
    "desayuno": r"desayun\w*|breakfast\w*|esmorzar\w*|berenar\w*|fruhstuck\w*|petit dejeuner\w*",
    "comida": r"almuerz\w*|comida\w*|lunch\w*|dinar\w*|mittagessen\w*|dejeuner\w*",
    "cena": r"cena\w*|dinner\w*|sopar\w*|abendessen\w*|diner\w*",
}
BUFFET = r"\b(?:buffets?|bufets?|buffetrestaurant)\b"
RESTAURANT = r"\b(?:restaurants?|restaurantes?|ristorant[ei])\b"
EXTERNAL = re.compile(
    r"\b(?:nearby|in der nahe|restaurants around|a proximite|cercan\w*|cerca del hotel|"
    r"next door|proxim\w*|a (?:pocos|\d+) metros|a short walk|sister hotel|hotel hermano|"
    r"partners? restaurant|restaurant partner|restaurante externo|in the area)\b"
)
NEGATION = re.compile(
    r"\b(?:no (?:hay|tenemos|ofrece\w*|cuenta con|dispone\w*|incluye\w*)|"
    r"does not (?:have|offer|include)|no on site|without (?:a |an |its own )?|kein\w*|sin)\s+(?:\w+\s+){0,3}"
    r"(?:restaurant\w*|buf+ets?)\b"
)
DINING_LINK = re.compile(r"restaurant|restauracio|gastronom|dining|cuisine|kulinar|breakfast|desayun|esmorz|buffet")
LOCK = Lock()
SEARCH_AT = 0.0
HOST_AT = defaultdict(float)


def normalize(value):
    folded = unicodedata.normalize("NFKD", (value or "").lower())
    return " ".join(re.findall(r"[a-z0-9]+", "".join(c for c in folded if not unicodedata.combining(c))))


def keywords(name):
    return [word for word in normalize(name).split() if word not in {
        "hotel", "hoteles", "hostal", "hostel", "apartamentos", "apartaments", "aparthotel", "turisme",
        "interior", "agroturismo", "agroturisme", "mallorca", "spa", "resort", "suites", "boutique",
        "de", "d", "la", "el", "les", "i", "and", "n", "s",
    }]


def urls(href, base):
    try:
        target = urljoin(base, html.unescape(href))
        parts = urlsplit(target)
        if parts.hostname in {"duckduckgo.com", "lite.duckduckgo.com"}:
            target = parse_qs(parts.query).get("uddg", [""])[0]
            parts = urlsplit(target)
        if parts.scheme in {"https", "http"} and parts.hostname and not parts.username and not parts.password:
            return target.split("#", 1)[0]
    except ValueError:
        pass
    return None


@lru_cache(maxsize=2048)
def download(url):
    host = urlsplit(url).hostname
    if host in {"duckduckgo.com", "www.bing.com"} or not host or "." not in host:
        return None, "url_no_apta"
    with LOCK:
        wait_until = max(time.monotonic(), HOST_AT[host])
        HOST_AT[host] = wait_until + 0.45
    time.sleep(max(0, wait_until - time.monotonic()))
    try:
        with urlopen(Request(url, headers={"User-Agent": UA, "Accept-Language": "es,en;q=0.8"}), timeout=9) as response:
            if response.status != 200 or response.headers.get_content_type() not in {"text/html", "application/xhtml+xml"}:
                return None, f"respuesta_{response.status}"
            resource = response.read(1_800_000).decode(response.headers.get_content_charset() or "utf-8", "replace")
            if re.search(r"<title[^>]*>\s*(?:access denied|just a moment|captcha|attention required)", resource, re.I):
                return None, "acceso_restringido"
            return (response.url, resource), None
    except HTTPError as error:
        return None, f"http_{error.code}"
    except (URLError, OSError, LookupError, ValueError):
        return None, "sin_acceso"


def html_text(markup):
    return " ".join(html.unescape(re.sub(r"<[^>]*>", " ", markup)).split())


def links(markup, base):
    for match in re.finditer(r"""<a\b([^>]*?)\bhref\s*=\s*(['"])(.*?)\2([^>]*)>(.*?)</a>""", markup, re.I | re.S):
        before, _, href, after, content = match.groups()
        target = urls(href, base)
        if target:
            yield target, html_text(content), before + after


def search(query):
    global SEARCH_AT
    url = "https://lite.duckduckgo.com/lite/?" + urlencode({"q": query, "kl": "es-es"})
    with LOCK:
        start = max(time.monotonic(), SEARCH_AT)
        SEARCH_AT = start + 0.65
    time.sleep(max(0, start - time.monotonic()))
    try:
        with urlopen(Request(url, headers={"User-Agent": UA, "Accept-Language": "es,en;q=0.8"}), timeout=10) as response:
            page = response.read(380_000).decode("utf-8", "replace")
            if response.status != 200:
                return [], f"http_{response.status}"
    except HTTPError as error:
        return [], f"http_{error.code}"
    except (URLError, OSError, ValueError):
        return [], "sin_acceso"
    results = [(u, title) for u, title, attrs in links(page, url)
               if "result-link" in attrs and "duckduckgo.com" not in urlsplit(u).netloc]
    return results, "consultada" if results else "sin_resultados_accesibles"


def identity(row, title, text):
    if not row["Denominació comercial"]:
        return None
    name_words = keywords(row["Denominació comercial"])
    hits = set(name_words) & set(normalize(title).split())
    name = bool(name_words) and len(hits) / len(set(name_words)) >= 0.8
    registry = re.search(r"(?<![A-Z0-9])" + re.escape(row["Signatura"]) + r"(?!\d)", text, re.I)
    if registry and name:
        return "registro"

    street = normalize(row["Direcció"].split(",")[0])
    street = re.sub(r"^(?:carrer|calle|avinguda|avenida|carretera|placa|passeig|paseo)\b(?: (?:de|del))? ", "", street)
    address = normalize(text)
    postcode = re.search(r"\b\d{5}\b", row["Direcció"])
    number = re.search(r",\s*(\d{1,4}[a-z]?)\b", row["Direcció"], re.I)
    for match in re.finditer(r"\b" + re.escape(street) + r"\b", address) if len(street) >= 4 else ():
        nearby = address[max(0, match.start() - 15):match.end() + 110]
        if postcode and re.search(r"\b" + postcode[0] + r"\b", nearby):
            if number:
                portal = normalize(number[1])
                after = address[match.end():]
                before = address[max(0, match.start() - 12):match.start()]
                if not (re.match(r"\s+(?:n\s+|numero\s+)?" + portal + r"\b", after) or
                        re.search(r"\b" + portal + r"\s+$", before)):
                    continue
            if name:
                return "nombre_y_direccion"
    return None


def index_websites(rows, osm):
    candidates = defaultdict(list)
    for place in osm:
        if "tags" not in place:
            continue
        tags = place["tags"]
        name = tags.get("name")
        website = tags.get("website") or tags.get("contact:website") or tags.get("url")
        if not name or not website:
            continue
        center = place.get("center", place)
        lat, lon = center.get("lat"), center.get("lon")
        if lat is not None and lon is not None and 39.19 <= lat <= 40 and 2.26 <= lon <= 3.53:
            website = website.split(";", 1)[0].strip()
            if website.startswith("www."):
                website = "https://" + website
            if not urlsplit(website).hostname:
                continue
            candidates[normalize(name)].append((tags, lat, lon, website, f"https://www.openstreetmap.org/{place['type']}/{place['id']}"))

    named = [(set(keywords(name)), entries) for name, entries in candidates.items()]
    matched = {}
    for row in rows:
        tokens = set(keywords(row["Denominació comercial"]))
        if not tokens:
            continue
        ranked = []
        for other_tokens, entries in named:
            intersect = tokens & other_tokens
            if not intersect or len(intersect) < min(len(tokens), len(other_tokens), 2):
                continue
            ratio = SequenceMatcher(None, " ".join(sorted(tokens)), " ".join(sorted(other_tokens))).ratio()
            if ratio < 0.63:
                continue
            for tags, lat, lon, website, source in entries:
                same_id = row["Signatura"] in {tags.get("ref"), tags.get("ref:tourism")}
                has_point = bool(row.get("latitude") and row.get("longitude"))
                delta = (((float(row["latitude"]) - lat) * 111) ** 2 +
                         ((float(row["longitude"]) - lon) * 85) ** 2) ** 0.5 if has_point else None
                postcode = re.search(r"\b\d{5}\b", row["Direcció"])
                street = normalize(tags.get("addr:street"))
                if street:
                    street = re.sub(r"^(?:carrer|calle|avinguda|avenida|passeig|paseo)(?: de| del)? ", "", street)
                row_address = normalize(row["Direcció"])
                confirmed = same_id or (delta is not None and delta <= 0.18 and ratio >= 0.70) or (
                    ratio >= 0.90 and len(street) >= 4 and f" {street} " in f" {row_address} " and
                    postcode and postcode[0] == tags.get("addr:postcode")
                )
                if confirmed:
                    ranked.append((int(same_id), ratio, -(delta or 0), website, source))
        if ranked:
            _, _, _, website, source = max(ranked)
            matched[row["Signatura"]] = (website, source)
    return matched


def services(text, official):
    restaurant = False
    buffet = False
    meals = set()
    for sentence in re.split(r"[\n.!?;]+", text):
        normalized = normalize(sentence)
        if EXTERNAL.search(normalized) or NEGATION.search(normalized):
            continue
        if re.search(RESTAURANT, normalized):
            own = re.search(
                r"\b(?:nuestros?|our|unser\w*|nostr\w*|notre|propi\w*)\s+(?:\w+\s+){0,2}" + RESTAURANT
                + "|" + RESTAURANT + r" (?:del hotel|of the hotel|on site|in house|del nostre hotel)"
                + r"|\b(?:cuenta con|dispone de|features|has)\s+(?:\w+\s+){0,4}" + RESTAURANT
                + "|" + RESTAURANT + r" (?:tipo |de tipo |style )?buffet\b",
                normalized,
            )
            restaurant |= bool(own)
        if not re.search(BUFFET, normalized):
            continue
        explicit = {
            meal for meal, variants in MEALS.items()
            if re.search(BUFFET + r"(?:\s+\w+){0,6}\s+\b(?:" + variants + r")\b|\b(?:" + variants
                         + r")\b(?:\s+\w+){0,6}\s+" + BUFFET, normalized)
        }
        buffet |= bool(explicit) or bool(official and re.search(RESTAURANT, normalized))
        meals.update(explicit)
    return restaurant, buffet, sorted(meals)


def inspect(row, url, candidate_official=False):
    response, error = download(url)
    if not response:
        return {"url": url, "estado": error}, []
    final, markup = response
    stripped = re.sub(r"<(script|style|noscript|svg)\b[^>]*>.*?</\1>", " ", markup, flags=re.I | re.S)
    title = re.search(r"<title[^>]*>(.*?)</title>", stripped, re.I | re.S)
    title = html_text(title[1]) if title else ""
    location = identity(row, title or urlsplit(final).path, html_text(stripped))
    main = re.sub(r"<(nav|footer|header)\b[^>]*>.*?</\1>", " ", stripped, flags=re.I | re.S)
    main = re.sub(r"</(?:p|li|h[1-6]|td|section|article)>|<br\s*/?>", "\n", main, flags=re.I)
    body = "\n".join(html_text(line) for line in main.splitlines())
    official = candidate_official and not any(domain in urlsplit(final).netloc.lower() for domain in DIRECTORIES)
    restaurant, buffet, meals = services(body, official)
    source = {"url": final, "estado": "leida", "identidad": location, "candidata_oficial": official,
              "restaurante": restaurant, "buffet": buffet, "servicios": meals}
    host = urlsplit(final).netloc
    more = list(dict.fromkeys(
        target for target, label, _ in links(markup, final)
        if urlsplit(target).netloc == host and target != final and DINING_LINK.search(normalize(label))
    ))[:2]
    return source, more


def review(row, inherited, websites, use_search):
    name = row["Denominació comercial"]
    query = f'{name} {row["Localitat"]} {row["Municipi"]} Mallorca alojamiento web oficial'
    results, search_state = search(query) if use_search else ([], None)
    seeds = inherited.get(row["Signatura"], {})
    prior = [source["url"] for source in seeds.get("fuentes", []) if source.get("url")]

    def rank(item):
        url, title = item
        official_words = bool(re.search(r"\b(?:oficial|official|offizielle)\b", title, re.I))
        directory = any(domain in urlsplit(url).netloc.lower() for domain in DIRECTORIES)
        return (not directory and official_words, not directory)
    ordered = sorted(results[:8], key=rank, reverse=True)
    seed = websites.get(row["Signatura"])
    candidates = ([(seed[0], "web oficial")] if seed else []) + ordered[:3] + [(url, "") for url in prior[:2]]
    checked = {}
    for url, title in candidates:
        if url in checked:
            continue
        candidate = rank((url, title))[0]
        item, more = inspect(row, url, candidate)
        if seed and url == seed[0]:
            item["localizador_web"] = seed[1]
        checked[url] = item
        if candidate:
            for linked in more[:1]:
                if linked not in checked:
                    checked[linked] = inspect(row, linked, True)[0]
        if any(p.get("identidad") and p.get("candidata_oficial") and (p["restaurante"] or p["buffet"]) for p in checked.values()):
            break
    return {"registro": row["Signatura"], "busqueda": search_state, "fecha_consulta": DATE, "paginas": list(checked.values())}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--salida", type=Path, required=True)
    parser.add_argument("--limite", type=int)
    origins = parser.add_mutually_exclusive_group()
    origins.add_argument("--osm", type=Path)
    origins.add_argument("--semillas", type=Path, help="JSONL con registro, url y directorio para una segunda consulta")
    parser.add_argument("--buscar", action="store_true")
    args = parser.parse_args()
    with CSV.open(encoding="utf-8-sig", newline="") as source:
        rows = list(csv.DictReader(source, delimiter=";"))
    previous = json.loads(PROVISIONAL.read_text(encoding="utf-8-sig"))
    inherited = {r["registro"]: r for key in ("establecimientos_con_evidencia", "pendientes") for r in previous[key]}
    websites = {}
    if args.osm:
        websites = index_websites(rows, json.loads(args.osm.read_text(encoding="utf-8"))["elements"])
    elif args.semillas:
        with args.semillas.open(encoding="utf-8") as source:
            for line in source:
                seed = json.loads(line)
                websites[seed["registro"]] = (seed["url"], seed["directorio"])
        rows = [row for row in rows if row["Signatura"] in websites]
    print(f"{len(websites)} webs candidatas localizadas por nombre y ubicación", flush=True)
    done = set()
    if args.salida.is_file():
        done = {json.loads(line)["registro"] for line in args.salida.read_text(encoding="utf-8").splitlines() if line}
    pending = [row for row in rows if row["Signatura"] not in done][:args.limite]
    counts = Counter()
    print(f"{len(pending)} alojamientos para consultar", flush=True)
    with args.salida.open("a", encoding="utf-8", buffering=1) as out, ThreadPoolExecutor(16) as pool:
        futures = [pool.submit(review, row, inherited, websites, args.buscar) for row in pending]
        for index, future in enumerate(as_completed(futures), 1):
            item = future.result()
            out.write(json.dumps(item, ensure_ascii=False) + "\n")
            out.flush()
            counts[item["busqueda"]] += 1
            if index % 50 == 0:
                print(f"{index}/{len(pending)} {dict(counts)}", flush=True)
    print(dict(counts), flush=True)


if __name__ == "__main__":
    main()
