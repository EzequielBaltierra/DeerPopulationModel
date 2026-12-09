"""Build a GitHub Pages preview with real station images and saved predictions.

AI assistance: OpenAI Codex implemented the static export for GitHub Pages.
"""

import argparse
import json
from pathlib import Path
import re
import shutil
from urllib.request import Request, urlopen

WEB = Path(__file__).resolve().parents[1]
SERVER = "http://127.0.0.1:4173"
STATIONS = ("MA0399", "MA0404", "MA0414")


def fetch(route, example=None, *, server=SERVER):
    if not route.startswith("./api/"):
        raise ValueError(f"Unexpected route: {route}")
    request = Request(server + route[1:])
    if example:
        boundary = "wendell-pages-export"
        request.add_header("Content-Type", f"multipart/form-data; boundary={boundary}")
        request.data = (f'--{boundary}\r\nContent-Disposition: form-data; name="example"\r\n\r\n'
                        f'{example}\r\n--{boundary}--\r\n').encode()
    with urlopen(request, timeout=20) as response:
        return response.read()


def export_captures(target, server):
    demo = target / "demo"
    (demo / "stations").mkdir(parents=True)
    previews = {}

    def save_previews(entry):
        for index, route in enumerate(entry["previews"]):
            if route not in previews:
                capture = entry["id"]
                if capture in {"deer", "empty", "other"}:
                    capture += "-" + entry["sequenceId"].rsplit("_", 1)[-1]
                image = demo / "frames" / capture / f"{index}.jpg"
                image.parent.mkdir(parents=True, exist_ok=True)
                content = fetch(route, server=server)
                if not content.startswith(b"\xff\xd8"):
                    raise ValueError(f"Unexpected preview response: {route}")
                image.write_bytes(content)
                previews[route] = "./" + image.relative_to(target).as_posix()
        entry["previews"] = [previews[route] for route in entry["previews"]]

    data = json.loads(fetch("./api/examples", server=server))
    if len(data["examples"]) != 3:
        raise ValueError("Expected three app replay examples")
    for entry in data["examples"]:
        save_previews(entry)
        entry["savedResult"] = json.loads(fetch("./api/evaluate", entry["id"], server=server))
    (demo / "examples.json").write_text(json.dumps(data), encoding="utf-8")
    for station in STATIONS:
        data = json.loads(fetch("./api/stations/" + station, server=server))
        if len(data["history"]) != 30:
            raise ValueError(f"Expected 30 timeline captures for {station}")
        for entry in data["history"]:
            save_previews(entry)
        data["reserved"] = []
        (demo / "stations" / f"{station}.json").write_text(json.dumps(data), encoding="utf-8")
    print(f"Exported three station timelines and three recorded bursts with {len(previews)} previews.")


def adapt(source):
    model = source / "model-panels.jsx"
    text = model.read_text(encoding="utf-8")
    text = text.replace("fetch('./api/examples'", "fetch('./demo/examples.json'")
    text = text.replace("    if (!example) return", """    if (!example) return
    if (example.savedResult) {
      setScored({ id: example.id, result: example.savedResult })
      return
    }""", 1)
    text = re.sub(r'    <details className="live-upload">.*?</details>\n'
                  r'    <button className="bulk-open".*?</button>\n', '', text, flags=re.DOTALL)
    text = text.replace('aria-label="Live evaluation"', 'aria-label="Recorded evaluation"')
    text = text.replace('Exit live evaluation', 'Exit recorded evaluation')
    text = text.replace('Start the local inference server to load recorded sequences.', 'Unable to load recorded sequences.')
    text = text.replace('No recorded sequences are available in the local image cache.', 'No recorded sequences are available.')
    text = text.replace('${result.seconds} s', 'Saved prediction')
    text = text.replace("{projectUrl + '/blob/main/docs/MODEL_TRAINING.md'}", '"./demo/evaluation.json"')
    text = text.replace("Training notes and metrics", "Evaluation data")
    text = text.replace("{projectUrl + '/blob/main/docs/DATA_VERIFICATION.md'}", '"./credits.txt"')
    text = text.replace("Dataset verification", "Source credits")
    model.write_text(text, encoding="utf-8")

    captures = source / "station-captures.jsx"
    text = captures.read_text(encoding="utf-8").replace(
        "'./api/stations/' + encodeURIComponent(sourceId)",
        "'./demo/stations/' + encodeURIComponent(sourceId) + '.json'",
    )
    captures.write_text(text, encoding="utf-8")

    attributions = source / "attributions.jsx"
    text = attributions.read_text(encoding="utf-8").replace(
        "{projectUrl + '/blob/main/ATTRIBUTION.md'}", '"./credits.txt"',
    ).replace(
        "{projectUrl + '/blob/main/web/README.md#terrain-inputs'}",
        '"./terrain/wendell/manifest.json"',
    )
    attributions.write_text(text, encoding="utf-8")

    intro = source / "intro.jsx"
    text = intro.read_text(encoding="utf-8")
    text = re.sub(r"^import .*?(?:OBJLoader|intro-assets).*?\n", "", text, flags=re.MULTILINE)
    text = text.replace("Box3, Group, RepeatWrapping, SRGBColorSpace, TextureLoader, Vector3",
                        "Box3, Group, Vector3")
    text = text.replace("'Live evaluation', 'Test deer detection'", "'Recorded evaluation', 'Review saved deer predictions'")
    start = text.index("function Pine()")
    end = text.index("function AssetsReady", start)
    text = text[:start] + """function Pine() {
  return <mesh position={[0.016, 1.55, -0.06]}>
    <cylinderGeometry args={[0.14, 0.21, 3.1, 13]} />
    <meshStandardMaterial color="#43372b" roughness={0.96} flatShading />
  </mesh>
}

""" + text[end:]
    intro.write_text(text, encoding="utf-8")
    (source / "deer.jsx").write_text(
        "export function DeerHerd() { return null }\nexport function StationDeer() { return null }\n",
        encoding="utf-8",
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", type=Path)
    parser.add_argument("--port", type=int, default=4173, help="local inference server port")
    args = parser.parse_args()
    stage = args.target.resolve()
    stage.mkdir(parents=True)
    web = stage / "web"
    web.mkdir()
    for name in ("package.json", "package-lock.json", "index.html", "trail_cam.glb"):
        shutil.copy2(WEB / name, web / name)
    (web / "terrain").mkdir()
    shutil.copy2(WEB / "terrain/wendell-forest-dem-0.5m.json", web / "terrain")
    shutil.copytree(WEB / "src", web / "src", ignore=shutil.ignore_patterns("intro-assets"))
    shutil.copytree(WEB / "public", web / "public", ignore=shutil.ignore_patterns("deer.glb"))
    for name in ("docs/web-contract/v1/evaluation.json", "data/join_summary.json"):
        path = stage / name
        path.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(WEB.parent / name, path)
    export_captures(web / "public", f"http://127.0.0.1:{args.port}")
    shutil.copy2(WEB.parent / "docs/web-contract/v1/evaluation.json", web / "public/demo")
    adapt(web / "src")
    (web / "public" / ".nojekyll").touch()
    (web / "public" / "credits.txt").write_text(
        "Wendell Cam static demo. Model decisions are saved predictions.\n"
        "Camera-trap images: LILA AMMonitor and the Massachusetts Wildlife Monitoring Project. "
        "https://doi.org/10.5066/P13UNTFB\n"
        "Trail Cam: ionizedgames, Creative Commons Attribution 4.0, rescaled and reoriented. "
        "https://sketchfab.com/3d-models/trail-cam-a2e59d4bfbe0421682bebc4215b28b06 "
        "| https://creativecommons.org/licenses/by/4.0/\n"
        "Terrain: USGS 3DEP; land cover: MassGIS; hydrography: MassDEP.\n"
        "Project: https://github.com/EzequielBaltierra/DeerPopulationModel\n",
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
