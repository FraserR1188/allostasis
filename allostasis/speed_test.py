"""Time the model on this Mac: uv run python -m allostasis.speed_test

One moment in a character's life costs two model calls. This measures them,
then works out what a town would take, so the town size is a decision, not a hope.
"""

import argparse
import statistics
import time

from .agent import Agent
from .body_budget import BodyBudget
from .llm import DEFAULT_MODEL, DEFAULT_URL, LocalModel, ModelError
from .memory import SentenceEmbedder

EVENTS = [
    "Your sister rang, she wants you home for Christmas.",
    "The boiler has broken again.",
    "You got the promotion!",
    "It has started to rain.",
    "Sam walked straight past you without saying hello.",
    "The neighbour's cat has been missing since Tuesday.",
]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--character", default="characters/maya.json")
    parser.add_argument("--model", default=DEFAULT_MODEL)
    parser.add_argument("--url", default=DEFAULT_URL)
    parser.add_argument("--moments-per-day", type=int, default=40,
                        help="assumed moments needing the full loop, per character per day")
    args = parser.parse_args()

    agent = Agent.load(args.character, LocalModel(args.model, args.url), SentenceEmbedder(), ":memory:")
    print("Warming up...")
    agent.model.chat("You are helpful.", "Say hello.", max_tokens=10)

    times = []
    for event in EVENTS:
        agent.budget = BodyBudget()  # so one event's mood doesn't colour the next
        agent.conversation.clear()
        start = time.perf_counter()
        moment = agent.experience(event)
        times.append(time.perf_counter() - start)
        print(f"{times[-1]:5.1f}s  {moment.feeling:<20} {event}")

    typical = statistics.median(times)
    print(f"\nTypical moment: {typical:.1f}s with {args.model}")
    print(f"Assuming {args.moments_per_day} moments per character per day, one at a time:")
    for people, days in [(3, 1), (10, 1), (25, 2), (100, 14)]:
        hours = typical * args.moments_per_day * people * days / 3600
        print(f"  {people:>3} characters x {days:>2} days: {hours:8.1f} hours")


if __name__ == "__main__":
    try:
        main()
    except ModelError as error:
        raise SystemExit(f"\n{error}") from None
