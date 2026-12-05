"""Rebuild the local search index from Natural Earth v5.1.2 populated places."""
import json
import re
import sys
from pathlib import Path


KZ_CITY_NAMES = {"Astana": ("Астана", ["Нур-Султан", "Nur-Sultan"]),
                 "Almaty": ("Алматы", ["Алма-Ата", "Alma-Ata"])}


def build(features):
    rows = []
    for feature in sorted(features, key=lambda item: -item["properties"]["POP_MAX"]):
        props = feature["properties"]
        name = props["NAME_RU"] or props["NAME"]
        alternate = props["NAMEASCII"] or props["NAME_EN"] or ""
        country = props["ISO_A2"]
        aliases = []
        if country == "KZ" and alternate in KZ_CITY_NAMES:
            name, aliases = KZ_CITY_NAMES[alternate]
        lon, lat = feature["geometry"]["coordinates"]
        if not name or not (-180 <= lon <= 180 and -90 <= lat <= 90):
            continue
        rows.append([name, alternate if alternate != name else "",
                     country if re.fullmatch(r"[A-Z]{2}", country or "") else "",
                     round(lat, 3), round(lon, 3)] + ([aliases] if aliases else []))
    return rows


if __name__ == "__main__":
    source, target = map(Path, sys.argv[1:])
    rows = build(json.loads(source.read_text())["features"])
    target.write_text("[\n" + ",\n".join(json.dumps(row, ensure_ascii=False, separators=(",", ":"))
                                          for row in rows) + "\n]\n")
