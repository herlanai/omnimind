"""Write the Finder layout, then check the read-only image against the same geometry."""

import json
import sys
from pathlib import Path

from dmgbuild import build_dmg
from ds_store import DSStore
from mac_alias import Alias

stage = Path(sys.argv[1])
layout = json.loads((stage / "layout.json").read_text())
locations = {name: tuple(pos) for name, pos in layout["icons"].items()}
window = ((210, 140), tuple(layout["window"]))


def build(app):
    build_dmg(str(stage / "omnimind.dmg"), "omnimind", settings={
        "files": [str(app)],
        "symlinks": {"Applications": "/Applications"},
        "icon": str(app / "Contents/Resources/AppIcon.icns"),
        "background": str(stage / "installer.png"),
        "format": "UDZO",
        "window_rect": window,
        "icon_locations": locations,
        "icon_size": layout["iconSize"],
        "text_size": layout["textSize"],
    })


def verify(mount):
    with DSStore.open(str(mount / ".DS_Store"), "r") as store:
        bounds = store["."]["bwsp"]["WindowBounds"]
        view = store["."]["icvp"]
        if bounds != str(window).replace("(", "{").replace(")", "}"):
            raise ValueError(f"Unexpected Finder window bounds: {bounds}")
        if view["iconSize"] != layout["iconSize"] or view["arrangeBy"] != "none":
            raise ValueError("Finder icon view does not match the installer")
        background = Alias.from_bytes(view["backgroundImageAlias"]).target.filename
        if background != ".background.tiff" or not (mount / background).is_file():
            raise ValueError("Finder background is missing")
        for name, position in locations.items():
            if store[name]["Iloc"] != position:
                raise ValueError(f"Wrong Finder position for {name}")
        print(f"Verified Finder layout {bounds}, {locations}")


if len(sys.argv) == 3:
    verify(Path(sys.argv[2]))
else:
    build(stage.parent / "omnimind.app")
