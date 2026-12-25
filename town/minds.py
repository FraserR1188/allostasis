"""The one place where the town and the AlloStasis engine meet.

The town tells a mind what somebody said and that time has passed. The mind
answers with what it felt, what it says back and how its body is. Anything with
these four methods can be a character's mind.
"""

from allostasis.agent import Agent
from allostasis.llm import ModelError


class MindError(RuntimeError):
    """The mind could not answer. The town carries on and writes it down."""


class AllostasisMind:
    def __init__(self, agent):
        self.agent = agent

    @classmethod
    def load(cls, path, model, embed, db_path, clock, relationships=True):
        return cls(Agent.load(path, model, embed, db_path, clock=clock, relationships=relationships))

    def hear(self, event, speaker):
        try:
            moment = self.agent.experience(event, speaker)
        except ModelError as error:
            raise MindError(str(error)) from error
        return {
            "reply": moment.reply, "feeling": moment.feeling, "meaning": moment.meaning,
            "surprise": round(moment.surprise, 3), "body": moment.budget,
            "recalled": [{"score": round(score, 2), "narrative": memory.narrative,
                          "felt": memory.emotions, "age": memory.age, "source": memory.source}
                         for score, memory in moment.recalled],
            "changes": [{"who": c.name, "warmth": round(c.warmth, 3), "trust": round(c.trust, 3),
                         "tension": round(c.tension, 3)} for c in moment.changes],
            "people": self.people(),
        }

    def pass_time(self, minutes):
        # Not agent.rest(): that also moves the agent's clock, and the town's
        # own clock has already moved.
        self.agent.budget.rest(minutes / 60)

    def body(self):
        return self.agent.budget.snapshot()

    def sleep(self):
        """Think the day over. The rest itself comes from pass_time()."""
        try:
            rewritten = self.agent.reflect()
        except ModelError as error:
            raise MindError(str(error)) from error
        return [{"who": r.name, "view": r.view} for r in rewritten]

    def people(self):
        if not self.agent.relationships:
            return []
        return [{"who": r.name, "kind": r.kind, "warmth": round(r.warmth, 3), "trust": round(r.trust, 3),
                 "tension": round(r.tension, 3), "view": r.view}
                for r in self.agent.memories.relationships.all()]
