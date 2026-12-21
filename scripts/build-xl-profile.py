"""Build the two-page Orca Workspace profile for the Stream Deck XL."""
from argparse import ArgumentParser
import json
from pathlib import Path
from uuid import uuid4
from zipfile import ZIP_DEFLATED, ZipFile


def action(uuid, name, plugin, settings=None):
    return {
        "ActionID": str(uuid4()),
        "LinkedTitle": True,
        "Name": name,
        "Plugin": plugin,
        "Settings": settings or {},
        "State": 0,
        "States": [{}],
        "UUID": uuid,
    }


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="Path ending in .streamDeckProfile")
    args = parser.parse_args()

    plugin_dir = Path(__file__).resolve().parents[1] / "packages/streamdeck-plugin"
    manifest = json.loads((plugin_dir / "pl.1am.orca-agent-deck.sdPlugin/manifest.json").read_text())
    plugin = {field: manifest[field] for field in ("UUID", "Name", "Version")}
    definitions = {spec["UUID"].rsplit(".", 1)[1]: spec for spec in manifest["Actions"]}

    def plugin_key(kind, settings=None):
        definition = definitions[kind]
        return action(definition["UUID"], definition["Name"], plugin, settings)

    def turn_page(direction, title):
        uuid = "com.elgato.streamdeck.page"
        key = action(f"{uuid}.{direction}", title, {"UUID": uuid, "Name": "Pages", "Version": "1.0"})
        key["States"] = [{"Title": title, "ShowTitle": True}]
        return key

    recent = {f"{col},{row}": plugin_key("pane", {"autoAssign": "recent"})
              for row in range(3) for col in range(5, 8)}
    recent.update({f"{col},0": plugin_key("recent-bot", {"slot": col}) for col in range(3)})
    recent["0,3"] = turn_page("next", "Controls")
    controls = {
        "0,0": plugin_key("needs-me"),
        "1,0": plugin_key("chat-switch"),
        "2,0": plugin_key("review"),
        "3,0": plugin_key("hf-panel"),
        **{f"{col},1": plugin_key("pane") for col in range(4)},
        "0,3": turn_page("previous", "Recent"),
    }

    empty, recent_id, controls_id = (str(uuid4()) for _ in range(3))
    profile = {
        "Device": {"Model": "20GAT9901", "UUID": ""},
        "Name": "Orca Workspace XL",
        "Pages": {"Current": recent_id, "Default": empty, "Pages": [recent_id, controls_id]},
        "Version": "3.0",
    }
    root = f"{str(uuid4()).upper()}.sdProfile"
    with ZipFile(args.output, "x", ZIP_DEFLATED) as archive:
        archive.writestr(f"{root}/manifest.json", json.dumps(profile))
        for page_id, name, keys in ((empty, "", {}), (recent_id, "Recent", recent), (controls_id, "Controls", controls)):
            page = {"Controllers": [{"Type": "Keypad", "Actions": keys}], "Icon": "", "Name": name}
            archive.writestr(f"{root}/Profiles/{page_id.upper()}/manifest.json", json.dumps(page))


if __name__ == "__main__":
    main()
