"""Talk to one character: uv run python -m allostasis.chat

Add --as Noah to be somebody in particular, so that a relationship can build up.
"""

import argparse
from pathlib import Path

from .agent import Agent
from .llm import DEFAULT_MODEL, DEFAULT_URL, LocalModel, ModelError
from .memory import SentenceEmbedder


MINUTES_PER_TURN = 10  # how much time each turn is worth to the body


def bar(value, low, high, width=20):
    filled = round((value - low) / (high - low) * width)
    return "█" * filled + "░" * (width - filled)


def show_relationship(r):
    print(f"  {r.name} ({r.kind}): {r.view or 'no settled view yet'}")
    print(f"    warmth {r.warmth:+.2f}  trust {r.trust:+.2f}  tension {r.tension:.2f}")


def show(name, moment):
    b = moment.budget
    print(f"\n{name}: {moment.reply}\n")
    print(f"  meaning   {moment.meaning}")
    print(f"  feeling   {moment.feeling}")
    print(f"  energy    {bar(b['energy'], -1, 1)} {b['energy']:+.2f}")
    print(f"  arousal   {bar(b['arousal'], 0, 1)} {b['arousal']:+.2f}")
    print(f"  valence   {bar(b['valence'], -1, 1)} {b['valence']:+.2f}")
    print(f"  surprise  {moment.surprise:.2f}")
    if moment.told:
        print(f"  noted     {moment.told}")
    for c in moment.changes:
        moved = f"warmth {c.warmth:+.2f}, trust {c.trust:+.2f}, tension {c.tension:+.2f}"
        print(f"  {c.name} {c.did or 'was there'}: {moved if c.moved else 'no change'}")
    for score, memory in moment.recalled:
        print(f"  recalled  [{score:.2f}] {memory.narrative[:80]}")
    print()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--character", default="characters/maya.json")
    parser.add_argument("--model", default=DEFAULT_MODEL)
    parser.add_argument("--url", default=DEFAULT_URL)
    parser.add_argument("--fresh", action="store_true",
                        help="forget past conversations and start from the seed memories")
    parser.add_argument("--as", dest="speaker", metavar="NAME",
                        help="who you are, e.g. Noah (otherwise an unnamed friend)")
    parser.add_argument("--no-relationships", action="store_true",
                        help="switch relationships off, to compare")
    args = parser.parse_args()

    Path("runs").mkdir(exist_ok=True)
    db_path = Path("runs") / f"{Path(args.character).stem}.db"
    if args.fresh:
        db_path.unlink(missing_ok=True)
    print("Waking up...")
    agent = Agent.load(args.character, LocalModel(args.model, args.url), SentenceEmbedder(), db_path,
                       relationships=not args.no_relationships)
    print(f"{agent.name} is awake with {len(agent.memories)} memories.")
    print("Type to talk, /rest 2 to let 2 hours pass, /sleep to end the day,")
    print("/people to see how they feel about everyone, /quit to leave.\n")

    while True:
        try:
            text = input("you: ").strip()
        except (EOFError, KeyboardInterrupt):
            break
        if text == "/quit":
            break
        if text == "/people":
            for relationship in agent.memories.relationships.all():
                show_relationship(relationship)
            print()
        elif text == "/sleep":
            try:
                rewritten = agent.sleep()
            except ModelError as error:
                print(f"  {error}\n")
                continue
            print(f"  {agent.name} slept for 8 hours and is {agent.budget.describe()}.")
            for relationship in rewritten:
                show_relationship(relationship)
            print()
        elif text.startswith("/rest"):
            try:
                hours = float(text.removeprefix("/rest") or 8)
            except ValueError:
                print("Try: /rest 8")
                continue
            agent.rest(hours)
            print(f"  {hours:g} hours pass. {agent.name} is {agent.budget.describe()}.\n")
        elif text:
            try:
                show(agent.name, agent.experience(text, args.speaker))
                agent.budget.rest(MINUTES_PER_TURN / 60)
            except ModelError as error:
                print(f"  {error}\n")


if __name__ == "__main__":
    main()
