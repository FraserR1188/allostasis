"""Noah's seven-day test: does Maya's view of him change because of what happened?

    uv run python -m study                          # three repeats of three versions
    uv run python -m study --repeats 1              # a shorter first look
    uv run python -m study --resume runs/study/<run>

Every finished week is saved, so a run that is stopped can be picked up again.
"""

import argparse
import hashlib
import json
import re
import sys
import time
from datetime import datetime
from pathlib import Path

from allostasis.llm import DEFAULT_MODEL, DEFAULT_URL, LocalModel, ModelError
from allostasis.memory import SentenceEmbedder

from . import report
from .week import DATA, MAYA, VERSIONS, Week, load

RUNS = Path("runs") / "study"


def fingerprint(model):
    """Changes if the model, the engine, Maya or the test does, so weeks aren't mixed up."""
    digest = hashlib.sha256(model.encode())
    for path in sorted([*Path("allostasis").glob("*.py"), *DATA.glob("*.json"), Path(__file__).parent / "week.py", MAYA]):
        digest.update(path.name.encode() + path.read_bytes())
    return digest.hexdigest()[:12]


def filename(version, repeat):
    return f"{re.sub(r'[^a-z]+', '-', version)}-{repeat}.json"


def finished_weeks(folder, repeats):
    weeks = {version: {} for version in VERSIONS}
    for version in VERSIONS:
        for repeat in range(1, repeats + 1):
            path = folder / filename(version, repeat)
            if path.exists():
                weeks[version][repeat] = json.loads(path.read_text(encoding="utf-8"))
    return weeks


def study(folder, repeats, model, embed, about="", say=print):
    """Live every week that isn't saved yet. Returns how many could not be finished."""
    script, failed = load("noah_week"), 0
    total = repeats * len(VERSIONS)
    for repeat in range(1, repeats + 1):  # one of each version at a time, so stopping early still compares
        for number, version in enumerate(VERSIONS):
            path = folder / filename(version, repeat)
            if path.exists():
                continue
            title = f"Week {(repeat - 1) * len(VERSIONS) + number + 1} of {total} ({version})"
            started = time.monotonic()
            try:
                record = Week(version, model, embed).run(lambda text: say(f"  {title}: {text}"))
            except ModelError as error:
                failed += 1
                say(f"  {title} stopped: {error}")
                continue
            partial = path.with_suffix(".part")
            partial.write_text(json.dumps(record, indent=1, ensure_ascii=False), encoding="utf-8")
            partial.replace(path)
            say(f"  {title} took {(time.monotonic() - started) / 60:.1f} minutes")
            weeks = finished_weeks(folder, repeats)
            done = sum(len(found) for found in weeks.values())
            report.write(folder, weeks, script, about, finished=done == total)
    return failed


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--repeats", type=int, default=3, help="how many times to live each version (default 3)")
    parser.add_argument("--resume", type=Path, metavar="RUN", help="carry on with a run that was stopped")
    parser.add_argument("--model", default=DEFAULT_MODEL)
    parser.add_argument("--url", default=DEFAULT_URL)
    args = parser.parse_args(argv)
    if args.repeats < 1:
        parser.error("--repeats must be at least 1")

    settings = {"model": args.model, "repeats": args.repeats, "fingerprint": fingerprint(args.model)}
    if args.resume:
        folder = args.resume
        try:
            saved = json.loads((folder / "settings.json").read_text(encoding="utf-8"))
        except OSError:
            sys.exit(f"No run to resume in {folder}")
        if saved["fingerprint"] != fingerprint(saved["model"]):
            sys.exit("Maya, the engine or the test has changed since that run started, so its weeks can't be "
                     "mixed with new ones. Start a fresh run instead.")
        settings = saved

    model = LocalModel(settings["model"], args.url)
    try:
        print(f"Loading {settings['model']}...")
        model.chat("You are helpful.", "Say hello.", max_tokens=10)
    except ModelError as error:
        sys.exit(str(error))
    if not args.resume:
        folder = RUNS / f"{datetime.now():%Y%m%d-%H%M%S}"
        folder.mkdir(parents=True)
        (folder / "settings.json").write_text(json.dumps(settings, indent=1), encoding="utf-8")

    about = f"Model {settings['model']}, version {settings['fingerprint']}."
    try:
        failed = study(folder, settings["repeats"], model, SentenceEmbedder(), about)
    except KeyboardInterrupt:
        sys.exit(f"\nStopped. To carry on:\n  uv run python -m study --resume {folder}")
    if failed:
        sys.exit(f"{failed} week(s) didn't finish. To try them again:\n  uv run python -m study --resume {folder}")
    print(f"Finished. Read {folder / 'blind.md'} first, then {folder / 'report.md'}")


if __name__ == "__main__":
    main()
