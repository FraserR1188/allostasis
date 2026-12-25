"""Run the town: uv run python -m town

    uv run python -m town                              # walk-ons only, no model
    uv run python -m town --mind qwen                  # Maya's mind, on the local model
    uv run python -m town --people 100 --days 14 --no-view
    uv run python -m town --replay runs/town/<run>     # watch an old run again
"""

import argparse
import sys
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from datetime import date, datetime
from pathlib import Path

from .log import Log
from .server import make_server
from .simulation import START, Simulation

RUNS = Path("runs") / "town"


def parse(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--people", type=int, default=40, help="how many live in the town (default 40)")
    parser.add_argument("--days", type=int, default=1, help="how many days to run (default 1)")
    parser.add_argument("--seed", type=int, default=1, help="same seed, same town and routines")
    parser.add_argument("--start", type=date.fromisoformat, default=START, help="first day, e.g. 2026-04-20")
    parser.add_argument("--mind", choices=["none", "qwen"], default="none",
                        help="qwen gives Maya her AlloStasis mind through the local model")
    parser.add_argument("--model", help="another local model for the mind")
    parser.add_argument("--url", help="where the model server is")
    parser.add_argument("--no-relationships", action="store_true", help="switch relationships off, to compare")
    parser.add_argument("--replay", type=Path, metavar="RUN", help="watch a saved run instead of making one")
    parser.add_argument("--no-view", action="store_true", help="just run and save, without the browser")
    parser.add_argument("--no-browser", action="store_true", help="serve the view but don't open it")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args(argv)
    if args.days < 1 or args.people < 1:
        parser.error("--days and --people must be at least 1")
    if args.replay and args.no_view:
        parser.error("--replay is for watching, so it can't go with --no-view")
    return args


def add_minds(simulation, args, folder):
    """Load the engine for everyone in the cast who has a mind."""
    from allostasis.llm import DEFAULT_MODEL, DEFAULT_URL, LocalModel
    from allostasis.memory import SentenceEmbedder

    from .minds import AllostasisMind

    model = LocalModel(args.model or DEFAULT_MODEL, args.url or DEFAULT_URL)
    embed = SentenceEmbedder()
    for name, walker in simulation.walkers.items():
        if walker.person.mind:
            # A fresh memory for every run, so the memories used by the chat are
            # never touched and runs can be compared.
            simulation.add_mind(name, AllostasisMind.load(
                walker.person.mind, model, embed, folder / f"{name.lower()}.db",
                simulation.now, relationships=not args.no_relationships))


def check_model(url):
    try:
        urllib.request.urlopen(f"{url}/v1/models", timeout=5).close()
    except urllib.error.HTTPError:
        pass  # it answered, so it is there
    except OSError:
        from allostasis.llm import DEFAULT_MODEL
        sys.exit(f"No model server at {url}. Start it in another terminal and leave it open:\n"
                 f"  mlx_lm.server --model {DEFAULT_MODEL}")


def simulate(args, log, folder, failure):
    try:
        simulation = Simulation(log, args.people, args.seed, args.start)
        if args.mind == "qwen":
            print("Waking Maya up...")
            add_minds(simulation, args, folder)
        started = time.monotonic()
        simulation.run(args.days, args.mind)
        print(f"{args.days} day(s) with {len(simulation.walkers)} characters took "
              f"{time.monotonic() - started:.1f} seconds. Saved in {folder}")
        problems = sum(1 for r in log.records() if r["type"] == "problem")
        if problems:
            print(f"{problems} time(s) the mind could not answer: look for \"problem\" in log.jsonl")
    except Exception as error:
        failure.append(error)
        if not args.no_view:
            print(f"The run stopped: {type(error).__name__}: {error}")
    finally:
        log.close()


def main(argv=None):
    args = parse(argv)
    failure = []
    if args.replay:
        path = args.replay / "log.jsonl" if args.replay.is_dir() else args.replay
        try:
            log = Log.read(path)
        except (OSError, ValueError) as error:
            sys.exit(f"Can't replay that: {error}")
        worker = None
    else:
        if args.mind == "qwen":
            from allostasis.llm import DEFAULT_URL
            check_model(args.url or DEFAULT_URL)
        folder = RUNS / f"{datetime.now():%Y%m%d-%H%M%S}-{args.mind}"
        log = Log(folder / "log.jsonl")
        worker = threading.Thread(target=simulate, args=(args, log, folder, failure), daemon=True)

    if args.no_view:
        worker.start()
        worker.join()
        if failure:
            raise failure[0]
        return

    try:
        server = make_server(log, args.port)
    except OSError:
        sys.exit(f"Port {args.port} is busy. Is the town already open? If not, add --port {args.port + 1}")
    if worker:
        worker.start()
    address = f"http://127.0.0.1:{args.port}"
    print(f"The town is at {address}\nPress Ctrl+C here to close it.")
    if not args.no_browser:
        webbrowser.open(address)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nClosed.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
