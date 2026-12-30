"""Package the checked build, with stable paths, timestamps and checksums."""

import hashlib
import json
from pathlib import Path
from shutil import copyfile
from zipfile import ZipFile, ZipInfo

root = Path(__file__).resolve().parents[1]
dist = root / "dist"
manifest = json.loads((dist / "manifest.json").read_text(encoding="utf-8"))
target = root / "releases" / manifest["version"]
target.mkdir(parents=True, exist_ok=True)
assets = ["main.js", "manifest.json", "styles.css"]
archive = "plain-search.zip"
with ZipFile(target / archive, "w") as package:
    for name in assets:
        path = target / name
        copyfile(dist / name, path)
        info = ZipInfo(f"plain-search/{name}", (1980, 1, 1, 0, 0, 0))
        info.external_attr = 0o100644 << 16
        package.writestr(info, path.read_bytes())

with (target / "SHA256SUMS").open("wb") as checksums:
    for name in [*assets, archive]:
        digest = hashlib.sha256((target / name).read_bytes()).hexdigest()
        checksums.write(f"{digest}  {name}\n".encode("ascii"))
