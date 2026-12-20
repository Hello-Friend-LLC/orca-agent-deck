from argparse import ArgumentParser
import json
from pathlib import Path
from uuid import uuid4
from zipfile import ZIP_DEFLATED, ZipFile


def main():
    parser = ArgumentParser(description="Build the Orca Agents profile for Stream Deck XL.")
    parser.add_argument("output", type=Path, help="Path ending in .streamDeckProfile")
    args = parser.parse_args()

    plugin_dir = Path(__file__).resolve().parents[1] / "packages/streamdeck-plugin"
    manifest = plugin_dir / "pl.1am.orca-agent-deck.sdPlugin/manifest.json"
    definitions = json.loads(manifest.read_text(encoding="utf-8"))["Actions"]

    # A single-page profile can use Stream Deck's flat import format.
    actions = {}
    for row in range(4):
        for column in range(8):
            kind = {0: "status", 1: "attention"}.get(row * 8 + column, "pane")
            definition = next(spec for spec in definitions if spec["UUID"].endswith(f".{kind}"))
            actions[f"{column},{row}"] = {
                "ActionID": str(uuid4()),
                "LinkedTitle": True,
                "Name": definition["Name"],
                "Settings": {"autoAssign": True} if kind == "pane" else {},
                "State": 0,
                "States": [{}],
                "UUID": definition["UUID"],
            }

    profile = {
        "Actions": actions,
        "DeviceModel": "20GAT9901",
        "Name": "Orca Agents",
        "Version": "1.0",
    }
    with ZipFile(args.output, "x", ZIP_DEFLATED) as archive:
        archive.writestr(f"{str(uuid4()).upper()}.sdProfile/manifest.json", json.dumps(profile))


if __name__ == "__main__":
    main()
