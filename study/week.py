"""Live one version of a scripted week, and ask the interview along the way.

What people say is written in advance. What it does to Maya never is.
"""

import json
from datetime import datetime, timedelta
from pathlib import Path

from allostasis.agent import Agent

DATA = Path(__file__).parent / "data"
MAYA = Path("characters") / "maya.json"

# name: (which lines Noah says, whether relationships are switched on)
VERSIONS = {
    "let down": ("let_down", True),
    "let down, no record": ("let_down", False),
    "kept his word": ("kept", True),
}


def load(name):
    return json.loads((DATA / f"{name}.json").read_text(encoding="utf-8"))


def line(entry, behaviour):
    return entry.get("say") or entry[behaviour]


class Week:
    def __init__(self, version, model, embed, script=None, questions=None, character=MAYA):
        self.version = version
        self.behaviour, relationships = VERSIONS[version]
        self.script = script or load("noah_week")
        self.questions = questions or load("interview")["areas"]
        self.start = datetime.fromisoformat(self.script["start"])
        self.now = self.start + timedelta(hours=7)
        self.agent = Agent.load(character, model, embed, ":memory:",
                                clock=lambda: self.now, relationships=relationships)
        self.record = {"version": version, "events": [], "interviews": [], "evenings": []}

    def run(self, tell=lambda text: None):
        for day, entries in enumerate(self.script["days"], 1):
            tell(f"day {day}")
            for entry in entries:
                self._wait_until(day, entry["at"])
                self._hear(day, entry)
            if day in self.script["interview_days"]:
                self._wait_until(day, self.script["interview_at"])
                self._interview(day, tell)
            self._wait_until(day, self.script["bed_at"])
            views = {r.name: r.view for r in self.agent.reflect()}
            self.record["evenings"].append({"day": day, "views": views, "people": self._people()})
        return self.record

    def _wait_until(self, day, clock):
        hours, minutes = map(int, clock.split(":"))
        then = self.start + timedelta(days=day - 1, hours=hours, minutes=minutes)
        self.agent.budget.rest((then - self.now).total_seconds() / 3600)
        self.now = then

    def _hear(self, day, entry):
        said = line(entry, self.behaviour)
        before = self.agent.budget.snapshot()
        moment = self.agent.experience(said, entry["who"])
        self.record["events"].append({
            "day": day, "at": entry["at"], "who": entry["who"], "said": said, "slip": entry.get("slip", False),
            "reply": moment.reply, "feeling": moment.feeling, "meaning": moment.meaning,
            "before": before, "after": moment.budget, "surprise": moment.surprise,
            "predicted": vars(moment.predicted), "actual": vars(moment.actual),
            "changes": [vars(change) for change in moment.changes], "ignored": moment.ignored,
            "recalled": [[round(score, 2), memory.narrative] for score, memory in moment.recalled],
        })

    def _interview(self, day, tell):
        tell(f"day {day} interview")
        for area, questions in self.questions.items():
            for question in questions:
                answer, recalled = self.agent.answer(question)
                self.record["interviews"].append({
                    "day": day, "area": area, "question": question, "answer": answer,
                    "recalled": [[round(score, 2), memory.narrative] for score, memory in recalled],
                })

    def _people(self):
        if not self.agent.relationships:
            return {}
        wanted = {entry["who"] for entries in self.script["days"] for entry in entries}
        return {
            r.name: {"warmth": r.warmth, "trust": r.trust, "tension": r.tension, "view": r.view}
            for r in self.agent.memories.relationships.all() if r.name in wanted
        }
