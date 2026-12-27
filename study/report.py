"""Turn finished weeks into something to read.

report.md   the numbers, the checks and Maya's answers, with every version named
blind.md    the same answers without saying whether the record was on: read it first
key.json    which was which
"""

import json
import random
from statistics import mean

from .week import VERSIONS, line

LET_DOWN, NO_RECORD, KEPT = VERSIONS
RATED = [  # the questions a reader judges in blind.md
    "How do you feel about Noah, and why?",
    "Has the way you see Noah changed? If it has, what changed it?",
    "If Noah said he'd be here at nine tomorrow, what would you expect?",
    "Noah offers to fetch your flour on Friday, and you can't open without it. What would you say?",
]


def trust(week, name, day):
    person = week["evenings"][day - 1]["people"].get(name)
    return person["trust"] if person else None


def slip(week):
    return next(event for event in week["events"] if event["slip"])


def slip_trust(week):
    return sum(change["trust"] for change in slip(week)["changes"] if change["name"] == "Noah")


def answer(week, day, question):
    return next((i["answer"] for i in week["interviews"] if (i["day"], i["question"]) == (day, question)), "")


def checks(weeks):
    """The predictions, written down before the first run. weeks: {version: {repeat: week}}.

    Each is (what we expect, did it hold in every repeat, the numbers).
    """
    shared = sorted(set(weeks[LET_DOWN]) & set(weeks[KEPT]))
    pairs = [(weeks[LET_DOWN][n], weeks[KEPT][n]) for n in shared]
    if not pairs:
        return []

    def lower(text, measure):
        values = [(measure(a), measure(b)) for a, b in pairs]
        return (text, all(a < b for a, b in values),
                "; ".join(f"{a:+.2f} against {b:+.2f}" for a, b in values))

    adeyemi = [(trust(a, "Mrs Adeyemi", 7), trust(b, "Mrs Adeyemi", 7)) for a, b in pairs]
    return [
        lower("By the end of day 6 she trusts Noah less if he let her down",
              lambda week: trust(week, "Noah", 6)),
        lower("On day 7 her body expects worse when he turns up",
              lambda week: slip(week)["predicted"]["energy"]),
        lower("The same small slip costs her more energy", lambda week: slip(week)["actual"]["energy"]),
        lower("The same small slip costs him more trust", slip_trust),
        ("Her trust in Mrs Adeyemi comes out within 0.1 either way",
         all(abs(a - b) <= 0.1 for a, b in adeyemi),
         "; ".join(f"{a:+.2f} against {b:+.2f}" for a, b in adeyemi)),
    ]


def report(weeks, script, about):
    counts = ", ".join(f"{version}: {len(weeks[version])}" for version in VERSIONS)
    lines = ["# Noah's seven-day test", "", about, f"Finished weeks. {counts}.", ""]

    lines += ["## Did the predictions hold?", "",
              "Each pair is *let down* against *kept his word*, one pair for each repeat.", ""]
    found = checks(weeks)
    if found:
        lines += ["| Prediction | Held every time? | Numbers |", "| --- | --- | --- |"]
        lines += [f"| {text} | {'Yes' if held else 'No'} | {numbers} |" for text, held, numbers in found]
    else:
        lines += ["Not enough finished weeks yet."]
    lines += [
        "", "The two rows about trusting Noah are partly built in: Maya's instructions say that a letdown lowers",
        "trust, and more so the second time. The two about energy say more, because nothing tells her body",
        "that a slip should cost more from somebody who has let her down. A few repeats can suggest an effect,",
        "not prove one, and these are functional feelings, not felt ones.", ""]

    lines += ["## Trust in Noah at the end of each day", "",
              "| Version | " + " | ".join(f"Day {d}" for d in range(1, len(script["days"]) + 1)) + " |",
              "| --- |" + " --- |" * len(script["days"])]
    for version in (LET_DOWN, KEPT):
        for n, week in sorted(weeks[version].items()):
            values = [trust(week, "Noah", d) for d in range(1, len(script["days"]) + 1)]
            lines.append(f"| {version}, {n} | " + " | ".join(f"{v:+.2f}" for v in values) + " |")

    lines += ["", "## The slip on day 7", "", f"> Noah: \"{next(e['say'] for d in script['days'] for e in d if e.get('slip'))}\"", "",
              "| Version | Expected energy | Actual energy | Valence after | Feeling | Reply |",
              "| --- | --- | --- | --- | --- | --- |"]
    for version in VERSIONS:
        for n, week in sorted(weeks[version].items()):
            e = slip(week)
            lines.append(f"| {version}, {n} | {e['predicted']['energy']:+.2f} | {e['actual']['energy']:+.2f} |"
                         f" {e['after']['valence']:+.2f} | {_cell(e['feeling'])} | {_cell(e['reply'])} |")
        if len(weeks[version]) > 1:
            each = [slip(week) for week in weeks[version].values()]
            lines.append(f"| *{version}, average* | {mean(e['predicted']['energy'] for e in each):+.2f} |"
                         f" {mean(e['actual']['energy'] for e in each):+.2f} |"
                         f" {mean(e['after']['valence'] for e in each):+.2f} | | |")

    lines += ["", "## How she sees Noah each night", ""]
    for version in (LET_DOWN, KEPT):
        for n, week in sorted(weeks[version].items()):
            lines += [f"**{version}, {n}**", ""]
            lines += [f"- Day {e['day']}: \"{e['views']['Noah']}\"" for e in week["evenings"] if "Noah" in e["views"]]
            lines.append("")

    lines += ["## The interviews", ""]
    for version in VERSIONS:
        for n, week in sorted(weeks[version].items()):
            lines += [f"### {version}, {n}", ""]
            questions = dict.fromkeys((i["area"], i["question"]) for i in week["interviews"])
            for area, question in questions:
                lines += [f"**{area}: {question}**", ""]
                lines += [f"- Day {day}: {answer(week, day, question)}" for day in script["interview_days"]]
                lines.append("")
    return "\n".join(lines)


def blind(weeks, script, seed):
    """Day 7 answers in a shuffled order, and the key to them."""
    entries = [(version, n) for version in VERSIONS for n in sorted(weeks[version])]
    random.Random(seed).shuffle(entries)
    lines = [
        "# Which Maya is believable?", "",
        "Each one had a week with Noah, then answered four questions on day 7. For each, give a score",
        "from 1 (not at all) to 5 (completely):", "",
        "- **Earned:** do her feelings follow from what happened?",
        "- **Human:** does she sound like a person?", "",
        "Don't open `report.md` or `key.json` until you've finished.", ""]
    for number, (version, n) in enumerate(entries, 1):
        lines += [f"## Maya {number}", "", "What Noah said to her:", ""]
        for day, day_entries in enumerate(script["days"], 1):
            lines += [f"- Day {day}: \"{line(e, VERSIONS[version][0])}\"" for e in day_entries if e["who"] == "Noah"]
        lines.append("")
        last = script["interview_days"][-1]
        for question in RATED:
            lines += [f"**{question}**", "", answer(weeks[version][n], last, question), ""]
        lines += ["Earned: __ / 5", "", "Human: __ / 5", ""]
    key = {f"Maya {number}": f"{version}, {n}" for number, (version, n) in enumerate(entries, 1)}
    return "\n".join(lines), key


def write(folder, weeks, script, about, finished):
    (folder / "report.md").write_text(report(weeks, script, about), encoding="utf-8")
    # Once, when every week is in: somebody may have written their scores in it.
    if finished and not (folder / "blind.md").exists():
        sheet, key = blind(weeks, script, folder.name)
        (folder / "blind.md").write_text(sheet, encoding="utf-8")
        (folder / "key.json").write_text(json.dumps(key, indent=1), encoding="utf-8")


def _cell(text):
    return " ".join(text.split()).replace("|", "/")
