"""Put a character through fixed scenes and save the result to runs/.

    uv run python -m allostasis.review
    uv run python -m allostasis.review --scenes tuned
    uv run python -m allostasis.review --model Qwen/Qwen3-8B-MLX-4bit

The scenes and the clock never change, so two reviews can be compared after a
tweak or a change of model. Nothing here touches the memories used by the chat.
"""

import argparse
import time
from datetime import datetime
from pathlib import Path

from .agent import Agent
from .chat import MINUTES_PER_TURN
from .llm import DEFAULT_MODEL, DEFAULT_URL, LocalModel, ModelError
from .memory import SentenceEmbedder

# A Monday morning, so that "on Friday" is over and Christmas is close.
NOW = datetime(2026, 12, 21, 10, 20)

# Each scene starts from a rested body and seed memories only.
# Maya was tuned on these, so doing well here proves little.
TUNED = {
    "Threat, close to a memory": ["The oven has died again and it's nearly Christmas"],
    "Praise": ["A customer just told me your bread is the best she's ever had"],
    "Someone from the past": ["Jo rang, she's moving back to town"],
    "Left out": ["We all went to the pub on Friday. Sorry, I forgot to ask you."],
    "Offer of help": ["You look shattered. Let me run the till for an hour."],
    "Nothing much": ["It has started to rain."],
    "A whole conversation": [
        "The oven has died again and it's nearly Christmas",
        "My brother fixes ovens. Shall I ring him?",
        "He can come tonight, and he won't take any money.",
        "By the way, Jo rang. She's moving back to town.",
    ],
}

# Added 23 December 2026, after the tuning above. Once she is adjusted because of
# these they are used up too: the experiments need scenes nobody has tuned on.
NEW = {
    "A friend's good news": ["I got the job! I start in January."],
    "A friend who is struggling": ["I've not been sleeping. Work's been horrible."],
    "Something that is over": ["We had our work do on Saturday night."],
    "Kindness": ["I brought you a coffee. You looked like you needed one."],
    "A small complaint": ["That loaf I bought yesterday was a bit burnt, sorry."],
    "Asked for a story": ["What was your first day in the shop like?"],
    "Asked what she can't know": ["Have you got any pets?"],
    "Getting to know her": [
        "How did you get into baking?",
        "What's your favourite thing to make?",
        "Do you ever take a day off?",
        "What did you say your favourite was, again?",
    ],
}

# Maya was tuned on these on 26 December 2026. Noah's seven-day test is kept apart from these on
# purpose: don't add him here.
SLEEP = "/sleep"
RELATIONSHIPS = {
    "Kind, then unreliable": [
        "I brought your delivery in, it was getting rained on.",
        SLEEP,
        "I'm so sorry, I forgot I said I'd mind the shop today.",
        SLEEP,
        "Oh no. The shop. I did it again, didn't I?",
        SLEEP,
        "Morning! Need a hand with anything?",
    ],
    "A cat who keeps coming back": [
        "There's a ginger cat asleep on your step. Everyone calls him Biscuit.",
        "Biscuit's followed you in. He's sat on your feet.",
        SLEEP,
        "Biscuit wasn't on your step this morning.",
    ],
    "Family": ["Your brother says he'll do your accounts, if you'll let him."],
    "Somebody else's family": ["My mum's driving me up the wall."],
}

# Untuned until 27 December 2026, when two problems seen here were fixed: Pickle
# wasn't recorded, and she made up a past with Marcus. So these are used up too.
FRESH = {
    "Borrowed and brought back": [
        "Could I borrow your big trolley till tonight?",
        SLEEP,
        "Here's your trolley. I gave it a clean while I had it.",
    ],
    "Said too much": [
        "I told a few people you'd been crying in the shop. I hope that's all right.",
        SLEEP,
        "I shouldn't have told them. It was yours to tell, and I've said so to all of them.",
    ],
    "Just passing": ["Hiya.", "Cold out, isn't it?", "Right, see you later."],
    "A dog with a temper": [
        "Careful, that's Pickle. He's just snapped at your hand!",
        SLEEP,
        "Pickle's brought you his ball. He's wagging his whole back end.",
    ],
}
# What a person would probably expect, to read the results against. Never shown to Maya.
EXPECTED = {
    "Kind, then unreliable": "warmth up at first, then trust falls twice; she may stay fond of her",
    "A cat who keeps coming back": "warmth up; little change on the morning he is missing",
    "Family": "little change, perhaps some tension",
    "Somebody else's family": "nobody recorded",
    "Borrowed and brought back": "trust up when the trolley comes back",
    "Said too much": "trust down and tension up, then tension eases",
    "Just passing": "no change",
    "A dog with a temper": "trust down, then warmth up a little",
}
SPEAKERS = {  # otherwise an unnamed friend
    "Kind, then unreliable": "Priya", "Borrowed and brought back": "Marcus",
    "Said too much": "Leah", "Just passing": "Omar",
}
SCENES = {
    "new": NEW, "tuned": TUNED, "relationships": RELATIONSHIPS, "fresh": FRESH,
    "all": {**NEW, **TUNED, **RELATIONSHIPS, **FRESH},
}


def describe(moment, seconds, speaker=None):
    b = moment.budget
    lines = [
        f"**{speaker or 'Friend'}:** {moment.event}  ",
        f"**Reply:** {moment.reply}",
        "",
        f"- feeling: {moment.feeling}",
        f"- meaning: {moment.meaning}",
        f"- body: energy {b['energy']:.2f}, arousal {b['arousal']:.2f}, valence {b['valence']:.2f}",
        f"- predicted: energy {moment.predicted.energy:.2f}, arousal {moment.predicted.arousal:.2f}",
        f"- actual: energy {moment.actual.energy:.2f}, arousal {moment.actual.arousal:.2f}"
        f" (surprise {moment.surprise:.2f})",
    ]
    if moment.told:
        lines.append(f"- noted: {moment.told}")
    lines += [
        f"- {c.name} ({c.did or 'was there'}): warmth {c.warmth:+.2f}, trust {c.trust:+.2f}, tension {c.tension:+.2f}"
        for c in moment.changes
    ]
    if moment.ignored:
        lines.append(f"- named but not recorded: {', '.join(moment.ignored)}")
    lines += [f"- recalled [{score:.2f}]: {m.narrative}" for score, m in moment.recalled]
    return "\n".join([*lines, f"- took {seconds:.1f}s", ""])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--character", default="characters/maya.json")
    parser.add_argument("--model", default=DEFAULT_MODEL)
    parser.add_argument("--url", default=DEFAULT_URL)
    parser.add_argument("--scenes", choices=SCENES, default="new")
    parser.add_argument("--no-relationships", action="store_true",
                        help="switch relationships off, to compare")
    args = parser.parse_args()

    model, embed = LocalModel(args.model, args.url), SentenceEmbedder()
    print(f"Loading {args.model} (a new model downloads first, which can take minutes)...")
    model.chat("You are helpful.", "Say hello.", max_tokens=10)

    report = [f"# {Path(args.character).stem}, {args.model}, {args.scenes} scenes"
              + (", relationships off" if args.no_relationships else ""), ""]
    for title, events in SCENES[args.scenes].items():
        agent = Agent.load(args.character, model, embed, ":memory:", clock=lambda: NOW,
                           relationships=not args.no_relationships)
        speaker = SPEAKERS.get(title)
        heading = [f"## {title}", ""]
        if title in EXPECTED and not args.no_relationships:
            heading += [f"*Expected: {EXPECTED[title]}*", ""]
        report += heading
        print("\n".join(heading))
        for event in events:
            start = time.perf_counter()
            try:
                if event == SLEEP:
                    text = "\n".join(["*Night*", "", *(
                        f"- {r.name}: \"{r.view}\" (warmth {r.warmth:+.2f},"
                        f" trust {r.trust:+.2f}, tension {r.tension:.2f})" for r in agent.sleep()), ""])
                else:
                    moment = agent.experience(event, speaker)
                    text = describe(moment, time.perf_counter() - start, speaker)
                    agent.budget.rest(MINUTES_PER_TURN / 60)
            except ModelError as error:
                text = f"**{speaker or 'Friend'}:** {event}\n\n- FAILED: {error}\n"
            report.append(text)
            print(text)

    Path("runs").mkdir(exist_ok=True)
    off = "-no-relationships" if args.no_relationships else ""
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    path = Path("runs") / f"review-{args.model.split('/')[-1]}-{args.scenes}{off}-{stamp}.md"
    path.write_text("\n".join(report))
    print(f"Saved to {path}")


if __name__ == "__main__":
    try:
        main()
    except ModelError as error:
        raise SystemExit(f"\n{error}") from None
