import json
import os
from datetime import datetime, timezone

ROOT = os.path.join(os.path.dirname(__file__), "..")
EXT_DIR = os.path.join(ROOT, "extensions")
OUT = os.path.join(ROOT, "repo.json")

plugins = []
for type_name in sorted(os.listdir(EXT_DIR), key=str.lower) if os.path.isdir(EXT_DIR) else []:
    type_dir = os.path.join(EXT_DIR, type_name)
    if not os.path.isdir(type_dir):
        continue
    for pid in sorted(os.listdir(type_dir), key=str.lower):
        pdir = os.path.join(type_dir, pid)
        manifest_path = os.path.join(pdir, "manifest.json")
        if not os.path.isfile(manifest_path):
            continue
        with open(manifest_path, "r", encoding="utf-8") as f:
            m = json.load(f)
        plugins.append({
            "id": m.get("id", pid),
            "type": m.get("type", type_name),
            "name": m.get("name", pid),
            "lang": m.get("lang", "en"),
            "version": m.get("version", "1.0.0"),
            "baseUrl": m.get("baseUrl", ""),
            "capabilities": m.get("capabilities", []),
            "entry": f"extensions/{type_name}/{pid}/{m.get('entry', 'plugin.js')}",
            "icon": f"extensions/{type_name}/{pid}/{m.get('icon', 'icon.webp')}",
            "manifest": f"extensions/{type_name}/{pid}/manifest.json",
        })

# Alphabetic order by (type, id) — sort final entries, not just
# directory names, so a manifest id differing from its folder
# still lands in the right spot.
plugins.sort(key=lambda p: (p["type"].lower(), p["id"].lower()))

repo = {
    "updatedAt": datetime.now(timezone.utc).isoformat(),
    "count": len(plugins),
    "plugins": plugins,
}

with open(OUT, "w", encoding="utf-8") as f:
    json.dump(repo, f, indent=2, ensure_ascii=False)

print(f"Wrote {OUT} with {len(plugins)} plugins")
