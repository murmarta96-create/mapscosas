"""Cruza los registros oficiales y reconstruye el JSON de alojamientos."""
import argparse
import csv
import json
import math
import re
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent.parent
INPUT = ROOT / "entrada"
OUTPUT = ROOT / "data/alojamientos-mallorca"
PREVIOUS_RESTAURANTS = ROOT / "data/restaurantes-mallorca/restaurantes-mallorca.json"
CSV_URL = ("https://intranet.caib.es/opendatacataleg/files/dataset/"
           "allotjaments_turistics_mallorca/allotjaments_turistics_mallorca.csv")
PROVISIONAL_URL = "https://drive.google.com/file/d/1_8Coo84tbyq2wRR82y2smkk4CpWAVXM2/view"
RESTAURATION = "https://intranet.caib.es/opendatacataleg/es/dataset/empreses-restauracio-entreteniment-mallorca"
MEALS = ("desayuno", "comida", "cena")
NAME_STOP = set("hotel hotela hostel hostal apartaments apartamentos apart hotel aparthotel restaurant restaurante cafetería cafeteria bar agroturisme agroturismo resort spa suites".split())
STREET_STOP = set("carrer calle ctra carretera placa plaza avda av avinguda avenida passeig paseo via de del la l d els es des s n".split())


def load(filename):
    return json.loads(filename.read_text(encoding="utf-8-sig"))


def normalized(value):
    value = unicodedata.normalize("NFKD", (value or "").lower())
    return " ".join(re.findall(r"[a-z0-9]+", "".join(c for c in value if not unicodedata.combining(c))))


def name_tokens(value):
    return [word for word in normalized(value).split() if word not in NAME_STOP]


def address(value):
    cp = re.search(r"\b07\d{3}\b", value)
    segment = value[:cp.start()].strip(" ,.") if cp else value.split(". ", 1)[0].strip(" ,.")
    street, _, after = segment.partition(",")
    numbered = re.match(r"\s*(\d{1,4}[a-z]?(?:\s*-\s*\d{1,4}[a-z]?)?)(?=$|[.\s,])", after, re.I)
    rural = re.search(r"\b(?:km|pol[ií]gon\w*|parcel\w*)\b", street + " " + after, re.I)
    if rural:
        street = re.sub(r",?\s*(?:s\s*/?\s*n|[-.])(?:[,\s.]+(?:s\s*/?\s*n|[-.]))*$", "", segment, flags=re.I)
    street = " ".join(word for word in normalized(street).split() if word not in STREET_STOP)
    number = normalized(numbered[1]) if numbered and not rural else None
    return cp[0] if cp else None, street, number


def points(lodging, restaurant):
    lat, lon = lodging["latitude"], lodging["longitude"]
    if not lat or not lon or not restaurant:
        return None
    return math.hypot((float(lat) - restaurant[1]) * 111_000, (float(lon) - restaurant[0]) * 85_000)


def operators(row):
    return set(re.findall(r"\b[ABCDEFGHJNPQRSUVW]\d{7}[0-9A-J]\b", row.get("Explotador/s") or ""))


def overlaps(lodging, candidates, names):
    postcode, street, number = address(lodging["Direcció"])
    lodging_operators = operators(lodging)
    matches = []
    for restaurant, coords, parts, tokens, dining_operators in candidates:
        post, road, portal = parts
        distance = points(lodging, coords)
        same_address = (len(street) > 2 and street == road and postcode and postcode == post and
                        ((number and number == portal) or (not number and not portal and len(street) >= 10)))
        nearby = distance is not None and distance <= 120
        same_name = bool(tokens) and tokens in names
        similar_name = any(len(set(name) & set(tokens)) >= 2 and (
            " ".join(name) in " ".join(tokens) or " ".join(tokens) in " ".join(name)
        ) for name in names)
        same_site = bool(lodging_operators & dining_operators) and (same_address or (nearby and distance <= 50))
        if same_name or same_address or same_site or (similar_name and nearby):
            reasons = []
            if same_name or similar_name:
                reasons.append("nombre")
            if same_address:
                reasons.append("direccion")
            if nearby:
                reasons.append("coordenadas")
            if same_site:
                reasons.append("titular")
            matches.append({
                **restaurant,
                "motivos": reasons,
            })
    return sorted(matches, key=lambda item: (-len(item["motivos"]), item["id_catalogo"]))


def canonical_url(value):
    parsed = urlsplit(value)
    return ((parsed.hostname or "").removeprefix("www."), parsed.path.rstrip("/"), parsed.query)


def inherited_source(source):
    return {key: source[key] for key in ("url", "pagina_leida",
            "coincidencia_geografica_automatica", "coincidencia_nombre_automatica", "fecha_consulta") if key in source} | {
        "metodo": "automatico_provisional"
    }


def manual_sources(review, date):
    return [{
        "url": url, "tipo": kind, "resumen_indicio": note, "fecha_consulta": date,
        "estado_consulta": status[0] if status else "leida", "metodo": "revision_directa",
    } for url, kind, note, *status in review["fuentes"]]


def live_sources(evidence, date):
    return [{
        "url": result["url"],
        "fecha_consulta": result.get("fecha_consulta", date),
        "metodo": "relectura_automatica",
        "estado_consulta": result["estado"],
        "contraste_identidad": result.get("identidad"),
        **({"localizador_web": result["localizador_web"]} if result.get("localizador_web") else {}),
        **({"web_oficial_candidata": True} if result.get("candidata_oficial") else {}),
        **({"indicios_automaticos": {
            "restaurante": True if result.get("restaurante") else None,
            "buffet": True if result.get("buffet") else None,
            "servicios_buffet": result.get("servicios") or None,
        }} if result.get("identidad") and (result.get("restaurante") or result.get("buffet")) else {}),
    } for result in evidence]


def record(row):
    return {
        "registro": row["Signatura"],
        "nombre": row["Denominació comercial"] or None,
        "municipio": row["Municipi"] or None,
        "localidad": row["Localitat"] or None,
        "direccion": row["Direcció"] or None,
        "tipo_alojamiento": row["Grup"] or None,
        "estado_registro": row["Estat"] or None,
        "coordenadas": {"latitud": float(row["latitude"]) if row["latitude"] else None,
                        "longitud": float(row["longitude"]) if row["longitude"] else None},
        "estado_verificacion": "pendiente",
        "restaurante_detectado": None,
        "restaurantes": None,
        "buffet_detectado": None,
        "buffet_servicios_documentados": dict.fromkeys(MEALS),
    }


def apply_sources(item, prior, automatic, reviewed, manual_date, repeated):
    if reviewed:
        item["fuentes"] = manual_sources(reviewed, reviewed.get("fecha_consulta", manual_date))
        if alias := reviewed.get("mismo_establecimiento_que"):
            item["estado_verificacion"] = "registro_del_mismo_establecimiento"
            item["id_alojamiento_canonico"] = alias
            return
        if alias := reviewed.get("restauracion_compartida_con"):
            item["estado_verificacion"] = "restauracion_compartida"
            item["id_alojamiento_canonico"] = alias
            return
        if exclusion := reviewed.get("motivo_descarte"):
            item["estado_verificacion"] = "descartado_revision"
            item["motivo_descarte"] = exclusion
            return
        item["estado_verificacion"] = "revisado_fuente"
        if name := reviewed.get("nombre_comercial"):
            item["nombre_comercial"] = name
        restaurants = reviewed.get("restaurantes", [])
        item["restaurante_detectado"] = True if restaurants or reviewed.get("restaurante_sin_nombre") else None
        item["restaurantes"] = restaurants or None
        if "buffet" in reviewed:
            item["buffet_detectado"] = True
            item["buffet_servicios_documentados"] = {meal: True if meal in reviewed["buffet"] else None for meal in MEALS}
        if note := reviewed.get("nota"):
            item["nota_verificacion"] = note
        if aliases := reviewed.get("registros_mismo_establecimiento"):
            item["registros_mismo_establecimiento"] = aliases
        if shared := reviewed.get("registros_con_restauracion_compartida"):
            item["registros_con_restauracion_compartida"] = shared
        return

    item["fuentes"] = [inherited_source(s) for s in prior.get("fuentes", [])]
    item["fuentes"] += live_sources(automatic.get("paginas", []), automatic.get("fecha_consulta"))
    if repeated:
        item["motivo_pendiente"] = "La fuente de restauración también se atribuyó a otro número de registro. Falta determinar a qué licencia pertenece el servicio."
        return

    has_candidate = any(p.get("identidad") and (p.get("restaurante") or p.get("buffet"))
                        for p in automatic.get("paginas", []))
    if prior.get("estado_verificacion") == "evidencia_web_con_coincidencia_automatica" or has_candidate:
        item["estado_verificacion"] = "pendiente_revisar_indicio"
        item["motivo_pendiente"] = "Indicio automático pendiente de confirmar en una fuente que identifique el alojamiento y su servicio."
    else:
        item["motivo_pendiente"] = prior.get("motivo_pendiente") or "Falta una fuente que documente restauración propia."


def read_scans(paths):
    scanned = {}
    for path in paths:
        with path.open(encoding="utf-8") as source:
            for line in source:
                if not line.strip():
                    continue
                item = json.loads(line)
                record = scanned.setdefault(item["registro"], {"fechas": set(), "paginas": {}})
                if item["paginas"]:
                    record["fechas"].add(item["fecha_consulta"])
                for p in item["paginas"]:
                    key = canonical_url(p["url"])
                    existing = record["paginas"].get(key)
                    if existing and ((existing.get("candidata_oficial") and not p.get("candidata_oficial")) or
                                     (existing["estado"] == "leida" and p["estado"] != "leida")):
                        continue
                    record["paginas"][key] = p | {"fecha_consulta": item["fecha_consulta"]}
    return {reg: {"fecha_consulta": max(r["fechas"], default=None), "paginas": list(r["paginas"].values())}
            for reg, r in scanned.items()}


def previous_dining():
    by_town = defaultdict(list)
    by_id = {}

    def index(item, town, coords, owners):
        by_id[item["id_catalogo"]] = item
        by_town[normalized(town)].append((item, coords, address(item["direccion"] or ""),
                                         name_tokens(item["nombre"]), owners))

    for feature in load(INPUT / "caib.geojson")["features"]:
        p = feature["properties"]
        index({"id_catalogo": f"caib:{p['Signatura']}", "registro": p["Signatura"],
               "nombre": p["Denominació comercial"], "direccion": p["Direcció"]}, p["Municipi"],
              (feature.get("geometry") or {}).get("coordinates"), operators(p))

    for entry in load(PREVIOUS_RESTAURANTS)["establecimientos"]:
        if entry["id"].startswith("caib:"):
            continue
        location = entry["ubicacion"]
        lat, lon = location.get("latitud"), location.get("longitud")
        coords = [lon, lat] if lat is not None and lon is not None else None
        index({"id_catalogo": entry["id"], "registro": None, "nombre": entry["nombre"],
               "direccion": location.get("direccion")}, location.get("municipio"), coords, set())
    return by_id, by_town


def generate(scan_paths):
    with (INPUT / "allotjaments_turistics_mallorca.csv").open(encoding="utf-8-sig", newline="") as source:
        rows = list(csv.DictReader(source, delimiter=";"))
    provisional = load(INPUT / "alojamientos-provisional.json")
    original = {r["registro"]: r for key in ("establecimientos_con_evidencia", "pendientes") for r in provisional[key]}
    manual = load(OUTPUT / "revisiones.json")
    scanned = read_scans(scan_paths)

    official_ids = [row["Signatura"] for row in rows]
    if len(official_ids) != len(set(official_ids)) or "" in official_ids:
        raise ValueError("La Signatura del registro oficial debe ser única y no vacía.")
    if set(original) != set(official_ids):
        raise ValueError("El JSON provisional y el CSV no contienen las mismas Signaturas.")
    if not (set(manual["revisiones"]) | set(scanned)).issubset(official_ids):
        raise ValueError("Hay consultas o revisiones de alojamientos ausentes del CSV.")

    dining_by_id, dining_by_town = previous_dining()

    old_sources = Counter(canonical_url(s["url"]) for row in provisional["establecimientos_con_evidencia"]
                          for s in row.get("fuentes", []) if s.get("url"))
    same_site = defaultdict(list)
    for row in rows:
        key = (normalized(row["Municipi"]), tuple(name_tokens(row["Denominació comercial"])))
        same_site[key].append(row["Signatura"])

    evidence, pending, excluded, aliases = [], [], [], []
    confirmed_ids = set()
    for row in rows:
        item = record(row)
        id_caib = item["registro"]
        prior = original.get(id_caib, {})
        aligned = all(prior.get(key) == (row[field] or None) for key, field in (
            ("nombre", "Denominació comercial"), ("municipio", "Municipi"), ("direccion", "Direcció"),
        ))
        if not aligned:
            prior = {}
        checked = scanned.get(id_caib, {})
        review = manual["revisiones"].get(id_caib)
        reused_source = any(old_sources[canonical_url(s["url"])] > 1 for s in prior.get("fuentes", []) if s.get("url"))
        apply_sources(item, prior, checked, review, manual["fecha_consulta"], reused_source)

        linked = [f"caib:{reg}" for reg in (review or {}).get("ids_restauracion", [])]
        linked_external = (review or {}).get("ids_externos_restauracion", [])
        linked += linked_external
        for identifier in linked:
            if identifier in confirmed_ids or identifier not in dining_by_id:
                raise ValueError(f"Relación de restauración duplicada o inexistente: {identifier}")
        confirmed_ids.update(linked)
        item["registros_restauracion"] = [dining_by_id[identifier] for identifier in linked if identifier not in linked_external]
        item["fichas_externas_restauracion"] = [dining_by_id[identifier] for identifier in linked_external]
        town = normalized(row["Municipi"])
        names = [name_tokens(name) for name in [item["nombre"], *(item["restaurantes"] or [])]]
        possible = overlaps(row, dining_by_town[town], names)
        item["posibles_solapamientos_restauracion"] = [candidate for candidate in possible if candidate["id_catalogo"] not in linked]
        key = (town, tuple(name_tokens(item["nombre"])))
        item["alojamientos_homonimos"] = [other for other in same_site[key] if other != id_caib] if key[1] else []
        item["consulta_automatica"] = {
            "fecha": checked.get("fecha_consulta"),
            "fuentes_intentadas": len(checked.get("paginas", [])),
            "fuentes_leidas": sum(source["estado"] == "leida" for source in checked.get("paginas", [])),
        }
        if item["estado_verificacion"] in {"registro_del_mismo_establecimiento", "restauracion_compartida"}:
            aliases.append(item)
        elif item["estado_verificacion"] == "descartado_revision":
            excluded.append(item)
        elif item["restaurante_detectado"] or item["buffet_detectado"]:
            evidence.append(item)
        else:
            pending.append(item)

    all_items = evidence + pending + excluded + aliases
    if {item["registro"] for item in all_items} != set(official_ids) or len(all_items) != len(official_ids):
        raise ValueError("El JSON debe conservar una sola fila por Signatura del CSV.")
    canonical = {item["registro"]: item for item in evidence + pending}
    for alias in aliases:
        if alias["id_alojamiento_canonico"] not in canonical:
            raise ValueError(f"La ficha principal del alojamiento no existe: {alias['registro']}")
        owner = canonical[alias["id_alojamiento_canonico"]]
        key = "registros_mismo_establecimiento" if alias["estado_verificacion"] == "registro_del_mismo_establecimiento" else "registros_con_restauracion_compartida"
        if alias["registro"] not in owner.get(key, []):
            raise ValueError(f"El vínculo entre licencias de alojamiento debe figurar en ambas fichas: {alias['registro']}")
    for group in (evidence, pending, excluded, aliases):
        group.sort(key=lambda r: (normalized(r["municipio"]), normalized(r["nombre"]), r["registro"]))
    summary = {
        "total_registros": len(rows),
        "con_evidencia": len(evidence),
        "pendientes": len(pending),
        "descartados": len(excluded),
        "registros_vinculados": len(aliases),
        "por_estado_verificacion": dict(Counter(r["estado_verificacion"] for r in all_items)),
        "alojamientos_con_fuente_intentada": sum(r["consulta_automatica"]["fuentes_intentadas"] > 0 for r in all_items),
        "alojamientos_con_fuente_releida": sum(r["consulta_automatica"]["fuentes_leidas"] > 0 for r in all_items),
        "alojamientos_sin_fuente_intentada_en_relectura": sum(r["consulta_automatica"]["fuentes_intentadas"] == 0 for r in all_items),
        "revisados_fuente": len(manual["revisiones"]),
        "enlaces_confirmados_restauracion": sum(i.startswith("caib:") for i in confirmed_ids),
        "enlaces_confirmados_fichas_externas": sum(not i.startswith("caib:") for i in confirmed_ids),
        "alojamientos_con_posibles_solapamientos": sum(bool(r["posibles_solapamientos_restauracion"]) for r in all_items),
        "registros_de_restauracion_cruzados": sum(i.startswith("caib:") for i in dining_by_id),
        "fichas_externas_de_restauracion_cruzadas": sum(not i.startswith("caib:") for i in dining_by_id),
        "restaurante_detectado": sum(r["restaurante_detectado"] is True for r in evidence),
        "buffet_detectado": sum(r["buffet_detectado"] is True for r in evidence),
        "buffet_servicios_documentados": {
            meal: sum(r["buffet_servicios_documentados"][meal] is True for r in evidence) for meal in MEALS
        },
    }
    return {
        "metadatos": {
            "fecha_revision": manual["fecha_consulta"],
            "fuente_registro": CSV_URL,
            "fuente_provisional": PROVISIONAL_URL,
            "fuente_comparacion_restauracion": RESTAURATION,
            "catalogo_previo_comparado": "data/restaurantes-mallorca/restaurantes-mallorca.json",
            "resumen": summary,
            "metodo": {
                "automatico": "Cruce de todas las Signaturas con el CSV, consulta de enlaces disponibles y contraste de nombre y dirección o licencia en webs candidatas. Los resultados automáticos, incluidos los heredados, solo sirven para localizar fuentes a revisar.",
                "directo": "Revisión individual de documentos con el nombre, ubicación y servicio del alojamiento. Solo esas revisiones alimentan establecimientos_con_evidencia. Cada ficha indica sus fuentes y fechas.",
                "duplicados": "Una fila por Signatura. Los restaurantes con relación documentada se enlazan por su ID oficial o su ID del catálogo previo. Una ficha externa y un registro oficial pueden describir el mismo restaurante dentro de un alojamiento. Las licencias de un mismo alojamiento o con restauración compartida apuntan a una ficha principal. Nombre, dirección, titular y proximidad generan candidatos para revisión.",
                "valor_null": "Sin servicio documentado con la evidencia disponible.",
            },
            "plataformas_consultadas": {
                "cobertura": "Las consultas se registran por ficha. La cobertura de fuentes varía según los resultados localizados y el acceso a cada plataforma.",
                "webs_oficiales": "Fuente prioritaria para documentar la relación entre el alojamiento y su servicio.",
                "fuentes_complementarias": ["Google Maps", "Tripadvisor", "MenuMallorca", "Guía Michelin", "Groupon",
                                            "QR Carta", "Taste Mallorca", "OpenTable", "Adicta a la Carta"],
                "menu_del_dia_mallorca": {
                    "url": "https://menudeldiamallorca.es/mejorando-la-plataforma/",
                    "nota": "Se consultó el directorio público. No se obtuvo una ficha de alojamiento que sirviera de evidencia.",
                },
            },
            "alcance": "La lista comercial recoge las confirmaciones documentadas. Los descartes revisados conservan su motivo y fuentes. Pendientes reúne los registros que aún requieren comprobación.",
        },
        "establecimientos_con_evidencia": evidence,
        "pendientes": pending,
        "descartados": excluded,
        "registros_vinculados": aliases,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("consultas", nargs="+", type=Path, help="Resultados JSONL de la consulta automática")
    args = parser.parse_args()
    result = generate(args.consultas)
    summary = result["metadatos"]["resumen"]
    review = [row for row in result["establecimientos_con_evidencia"]
              if row["buffet_detectado"] is True or True in row["buffet_servicios_documentados"].values()]
    confirmed = {
        "metadatos": {
            "fecha_revision": result["metadatos"]["fecha_revision"],
            "fuente_registro": CSV_URL,
            "total": len(review),
            "restaurante_detectado": sum(row["restaurante_detectado"] is True for row in review),
            "buffet_detectado": summary["buffet_detectado"],
            "buffet_servicios_documentados": summary["buffet_servicios_documentados"],
        },
        "establecimientos": [
            {key: value for key, value in row.items() if key not in {
                "posibles_solapamientos_restauracion", "alojamientos_homonimos", "consulta_automatica",
            }} for row in review
        ],
    }
    if any(row["estado_verificacion"] != "revisado_fuente" or
           not any(source["estado_consulta"] == "leida" for source in row["fuentes"]) for row in review):
        raise ValueError("Toda ficha comercial debe tener una revisión directa con fuentes.")
    for name, data in (("alojamientos", result), ("alojamientos-confirmados", confirmed)):
        target = OUTPUT / (name + ".json")
        temporary = target.with_suffix(".tmp")
        temporary.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        temporary.replace(target)
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
