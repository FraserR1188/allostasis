"""The construction loop: recall, predict, feel, label, remember."""

import copy
import json
import re
from collections import deque
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from pathlib import Path

from .body_budget import BodyBudget, Impact, clamp
from .llm import ModelError
from .memory import Memory, MemoryStore
from .relationships import MAX_STEP, Change, Relationship, name_in

# After this long, or with somebody else, it is a new conversation.
CONVERSATION_GAP = timedelta(hours=1)

PRONOUNS = re.compile(r"\b(he|him|his|she|her|hers|they|them|their)\b", re.IGNORECASE)


@dataclass
class Moment:
    """Everything that happened in one pass of the loop."""

    event: str
    recalled: list  # (score, Memory)
    predicted: Impact
    actual: Impact
    surprise: float
    budget: dict
    meaning: str
    feeling: str
    reply: str
    told: str = ""  # a new fact about themselves, if the reply gave one away
    changes: list = field(default_factory=list)  # what it did to their relationships
    ignored: list = field(default_factory=list)  # who the model named, but who wasn't there


APPRAISE = """You are the body of {name}, not their thoughts. {identity}
Judge only what the newest message changes in {name}'s body, compared with the moment before it.
Tiredness or stress that was already there doesn't count. Similar moments are a guide, not the answer.
Answer only with JSON: {{"energy": number, "arousal": number}}
energy: -1 (very draining) to 1 (very restoring). arousal: -1 (very calming) to 1 (very activating).
Small everyday moments sit between -0.2 and 0.2."""

RESPOND = """You are {name}. {identity}
You are chatting with {company}. When they mention someone, that person is not in the room. "You" means {name}.

Answer only with JSON: {{"meaning": "...", "feeling": "...", "reply": "...", "told": "..."}}
meaning: under 12 words, in your own voice, starting with "I" or "My": what this means for you and what you care about. Keep straight who did what: if someone let you down, that was them, not you. You can mind it and still be kind.
feeling: the emotion, one or two words, that fits both that meaning and your body. Be specific: "homesick", not "sad". An emotion, not a body sensation.
reply: what you say back to your friend, as natural speech that responds to what they just said. Usually two to four sentences. A few words will do when you're guarded or there's little to say; take up to seven when you're at ease, or asked for a story. Let the feeling shape it without announcing it.
told: if the reply tells your friend something lasting about you that isn't listed below, such as a favourite or an opinion, put it here in under 12 words, starting with "I" or "My". Otherwise "".

Your memories are private background, but you can tell a story from them in fresh words when asked. Never repeat their wording or your own earlier wording.
You can have opinions and favourites of your own. But the people, pets and events in your life are only the ones in your memories or listed below. That includes your past with whoever you're talking to: never say they did something before, or usually do it, unless it is there. If you're asked about something that isn't there, don't make it up: be vague, joke, or turn the question round.
Mind when things happen. If your friend describes something that is over, talk about it in the past tense."""

INTERVIEW = """You are {name}. {identity}
Somebody you trust is asking you some questions in private, to understand you better. Nothing you say goes any further.

Answer only with JSON: {{"answer": "..."}}
answer: what you say, in your own voice, in one to four sentences. Be honest, even if it isn't flattering to you or to somebody else. When you're asked why, say what happened that makes you think so.

The people, pets and events in your life are only the ones in your memories or listed below. If you don't know something or don't know somebody, say so. Don't make it up."""

RELATE = """You keep track of how {name} sees the people and animals in their life. {identity}
For whoever the newest moment involves, say what they did, then what that changes.

Answer only with JSON: {{"changes": [{{"who": "...", "kind": "person", "did": "...", "warmth": number, "trust": number, "tension": number}}]}}
who: a name, exactly as it is written in the moment or the list. Leave out anyone without a name, and {name}. If there is nobody, answer {{"changes": []}}.
kind: "person" or "animal".
did: what they did or failed to do, as a plain fact in under 10 words. An apology is about something: say what it was. If they only chatted, say "chatted".
warmth: change in fondness.
trust: change in how far they can be relied on or feel safe. Up only when they show it: help given, a promise kept, a secret held. Down when they let {name} down, hurt or frighten them, even if they say sorry and even if {name} is kind about it. A second time counts for more than the first.
tension: change in unsettled friction. Up when something is left sore, down when it is put right.
Each is between -{step} and {step}. Small things are about 0.05 and {step} is for something that really matters. Greetings and small talk are 0 for all three.
Judge what they did, not how {name} coped: guilt or worry of {name}'s own is not something the other person did. Hearing about someone is weaker than something they did to or for {name}."""

REFLECT = """You are {name}. {identity}
The day is over and you are thinking about one person or animal in your life.

Answer only with JSON: {{"view": "..."}}
view: how you see them now, in one sentence under 25 words, in your own voice. Say what they are like to you, not what happened today. Let the whole history count: one day rarely changes everything. Say it if they have let you down, even if you are fond of them. Don't invent anything."""


class Agent:
    def __init__(self, name, age, identity, memories, model, budget=None,
                 facts=(), clock=datetime.now, relationships=True):
        self.name = name
        self.age = age
        self.identity = identity
        self.memories = memories
        self.model = model
        self.budget = budget or BodyBudget()
        self.facts = list(facts)  # always true of them, whatever is recalled
        self.clock = clock
        self.skipped = timedelta()  # time slept through with rest()
        self.relationships = relationships  # False: leave them out, for comparison
        self.conversation = deque(maxlen=4)  # the last few (speaker, event, reply)
        self._last_involved = []  # who "he" or "she" would mean next
        self._last_spoke = None

    @classmethod
    def load(cls, path, model, embed, db_path, clock=datetime.now, relationships=True):
        """Build a character from JSON; seeds go in on the first run only."""
        spec = json.loads(Path(path).read_text())
        store = MemoryStore(db_path, embed)
        if len(store) == 0:
            for seed in spec["memories"]:
                seed = dict(seed)
                impact = Impact(seed.pop("energy"), seed.pop("arousal"))
                store.add(Memory(impact=impact, source="seed", **seed))
        for seed in spec["memories"]:  # so edited lines reach a character already in use
            store.set_about(seed["narrative"], seed.get("about", []))
        if len(store.relationships) == 0:
            for seed in spec.get("relationships", ()):
                store.relationships.add(Relationship(**seed))
            for seed in spec["memories"]:
                store.tag_seed(seed["narrative"], seed.get("who", []))
        return cls(spec["name"], spec["age"], spec["identity"], store, model,
                   facts=spec.get("facts", ()), clock=clock, relationships=relationships)

    def rest(self, hours):
        """Let time pass, for the body and on the clock."""
        self.budget.rest(hours)
        self.skipped += timedelta(hours=hours)

    def sleep(self, hours=8):
        """End the day: reflect, then rest. Returns the records that were rewritten.

        Stands in for the full nightly cycle until that is built.
        """
        rewritten = self.reflect()
        self.rest(hours)
        return rewritten

    def reflect(self):
        """Rethink "how I see them" for everyone something happened with."""
        if not self.relationships:
            return []
        records, rewritten = self.memories.relationships, []
        for relationship, changes in records.waiting():
            did = {row["memory_id"]: row["did"] for row in changes}
            moments = "\n".join(
                f"- {did[m.id] + '. ' if did[m.id] else ''}{m.narrative} (felt {', '.join(m.emotions)})"
                for m in self.memories.get(list(did)))
            view = self.model.chat_json(
                self._system(REFLECT),
                f"How you have seen them so far: {relationship.describe()}\n\n"
                f"What happened since you last thought about it:\n{moments}",
                ["view"], _view, temperature=0.4, max_tokens=80,
            )
            records.rewrite_view(relationship.name, view, self._now().isoformat(timespec="minutes"))
            rewritten.append(records.get(relationship.name))
        return rewritten

    def experience(self, event, speaker=None):
        """One pass of the loop. If the model fails, the body is left untouched.

        speaker is the name of whoever is talking; without one it is a friend.
        """
        before = copy.copy(self.budget)
        try:
            return self._experience(event, speaker)
        except ModelError:
            self.budget = before
            raise

    def answer(self, question):
        """What they would say if asked, without it becoming part of their life.

        Nothing is saved and the body doesn't move, so asking can't change them.
        """
        involved = self.memories.relationships.named_in(question) if self.relationships else []
        recalled = self.memories.recall(question, who=involved)
        answer = self.model.chat_json(
            self._system(INTERVIEW),
            f"{self._about_me()}This brings back:\n{self._history(recalled)}\n\n{self._about(involved)}"
            f"It is {self._time()}. Your body right now: {self.budget.describe()}.\n\n"
            f'The question: "{question}"',
            ["answer"], lambda data: _filled(data["answer"]), temperature=0.4, max_tokens=250,
        )
        return answer, recalled

    def _experience(self, event, speaker):
        known = self.memories.relationships.get(speaker) if speaker else None
        speaker = known.name if known else speaker  # "noah" is still Noah
        if self.conversation and (
            speaker != self.conversation[-1][0] or self._now() - self._last_spoke > CONVERSATION_GAP
        ):
            self.conversation.clear()
            self._last_involved = []
        involved = self._involved(event, speaker)
        recalled = self.memories.recall(event, who=involved)

        # Predict from memory alone, and let the body start preparing.
        predicted = self._predict(recalled)
        # With nothing to go on there is no prediction, so nothing to be wrong about.
        if recalled:
            self.budget.expect(predicted)

        # Then find out what the moment is really like.
        actual = self._appraise(event, speaker, involved, recalled)
        surprise = self.budget.feel(actual)

        meaning, feeling, reply, told = self._respond(event, speaker, involved, recalled)
        changes, ignored = self._relate(event, speaker, involved, meaning, feeling)
        moment = Moment(
            event, recalled, predicted, actual, surprise,
            self.budget.snapshot(), meaning, feeling, reply, told, ignored=ignored,
        )
        # Nothing is saved until every model call has worked.
        who = list(dict.fromkeys([*involved, *(change.name for change in changes)]))
        memory = self._remember(moment, speaker, who)
        when = self._now().isoformat(timespec="minutes")
        moment.changes = [
            self.memories.relationships.apply(change, memory.id, when) for change in changes]
        if told:
            self.memories.add_fact(told)
        self.conversation.append((speaker, event, reply))
        self._last_spoke = self._now()
        self._last_involved = [name for name in who if name != speaker]
        return moment

    def _involved(self, event, speaker):
        """Everyone already known who this moment is about, speaker first."""
        if not self.relationships:
            return []
        named = self.memories.relationships.named_in(event)
        if not named and PRONOUNS.search(event):
            named = self._last_involved
        return list(dict.fromkeys([*([speaker] if speaker else []), *named]))

    @staticmethod
    def _predict(recalled):
        """The score-weighted average of what similar moments did to the body."""
        total = sum(score for score, _ in recalled)
        if not total:
            return Impact()
        return Impact(
            sum(score * m.impact.energy for score, m in recalled) / total,
            sum(score * m.impact.arousal for score, m in recalled) / total,
        )

    def _appraise(self, event, speaker, involved, recalled):
        history = "\n".join(
            f"- {m.narrative} (energy {m.impact.energy:.1f}, arousal {m.impact.arousal:.1f})"
            for _, m in recalled
        ) or "- nothing similar"

        def validate(data):
            return Impact(
                clamp(float(data["energy"]), -1, 1), clamp(float(data["arousal"]), -1, 1)
            )

        return self.model.chat_json(
            self._system(APPRAISE), f"Similar moments:\n{history}\n\n{self._about(involved)}{self._conversation_so_far()}"
            f'Newest message, from {speaker or "a friend"}: "{event}"',
            ["energy", "arousal"], validate, temperature=0.2, max_tokens=60,
        )

    def _respond(self, event, speaker, involved, recalled):
        def validate(data):
            answer = tuple(str(data[key]).strip() for key in ("meaning", "feeling", "reply"))
            if not all(answer):
                raise ValueError("empty answer")
            return *answer, _fact(data.get("told"))

        return self.model.chat_json(
            self._system(RESPOND, company=speaker or "a friend you are fond of"),
            f"{self._about_me()}This brings back:\n{self._history(recalled)}\n\n"
            f"{self._about(involved)}{self._conversation_so_far()}"
            f"It is {self._time()}. Your body right now: {self.budget.describe()}.\n\n"
            f'{speaker or "Your friend"} says: "{event}"',
            ["meaning", "feeling", "reply", "told"], validate, temperature=0.7, max_tokens=450,
        )

    def _history(self, recalled):
        return "\n".join(
            f"- {self._when(m)}: {m.narrative} (felt {', '.join(m.emotions)})"
            for _, m in recalled
        ) or "- nothing in particular"

    def _relate(self, event, speaker, involved, meaning, feeling):
        """What this moment changes in how they see whoever was in it.

        Also returns the names that were left out, so a gap can be explained.
        """
        if not self.relationships:
            return [], []
        records = self.memories.relationships

        def validate(data):
            changes, ignored = {}, []
            for item in data["changes"]:
                answer = str(item["who"]).strip()
                name = answer if records.get(answer) else name_in(answer, event) or answer
                known = records.get(name)
                if speaker and name.lower() == speaker.lower():
                    name = speaker
                elif known:
                    name = known.name
                # Only people who are really in the moment. "My mum" said by a
                # friend is not this character's Mum.
                there = name in involved or (not known and name_in(name, event))
                if not there or name.lower() == self.name.lower():
                    ignored.append(answer)
                    continue
                changes[name] = Change(
                    name, "animal" if item.get("kind") == "animal" else "person",
                    *(_number(item.get(key, 0)) for key in ("warmth", "trust", "tension")),
                    did=str(item.get("did") or "").strip().rstrip("."))
            return list(changes.values()), ignored

        changes, ignored = self.model.chat_json(
            self._system(RELATE, step=MAX_STEP),
            f"{self._about(involved)}{self._conversation_so_far()}"
            f'The newest moment: {speaker or "a friend"} said to {self.name}: "{event}"\n'
            f"To {self.name} it meant: {meaning} They felt: {feeling}.",
            ["changes"], validate, temperature=0.2, max_tokens=300,
        )
        # Someone met for the first time gets a record even if nothing moved.
        if speaker and not records.get(speaker) and speaker not in [c.name for c in changes]:
            changes.append(Change(speaker))
        return changes, ignored

    def _about(self, involved):
        """How they see whoever is involved, or nothing if nobody is."""
        lines = []
        for name in involved:
            relationship = self.memories.relationships.get(name)
            lines.append(f"- {relationship.describe()}" if relationship else
                         f"- {name}: somebody new. You have no past with them, so don't mention one.")
        if not lines:
            return ""
        return f"How {self.name} sees them, spoken to {self.name} as \"you\":\n" + "\n".join(lines) + "\n\n"

    def _remember(self, moment, speaker, who):
        strength = (abs(moment.actual.energy) + abs(moment.actual.arousal)) / 2
        return self.memories.add(Memory(
            # What happened and what it meant, not what was said back: storing
            # replies makes a character quote itself for ever.
            narrative=f'{speaker or "A friend"} told me: "{moment.event}" To me it meant: {moment.meaning}',
            emotions=[moment.feeling], impact=moment.actual, age=self.age,
            snapshot=moment.budget, who=who,
            weight=clamp(0.2 + 0.5 * strength + 0.3 * moment.surprise, 0, 1),
        ))

    def _conversation_so_far(self):
        if not self.conversation:
            return ""
        lines = "\n".join(
            f"{speaker or 'Friend'}: {event}\n{self.name}: {reply}"
            for speaker, event, reply in self.conversation
        )
        return f"The conversation so far:\n{lines}\n\n"

    def _about_me(self):
        facts = [*self.facts, *self.memories.facts()]
        if not facts:
            return ""
        return "Facts about you:\n" + "\n".join(f"- {fact}" for fact in facts) + "\n\n"

    def _now(self):
        return self.clock() + self.skipped

    def _time(self):
        now = self._now()
        part = (
            "at night" if now.hour < 5 else "in the morning" if now.hour < 12
            else "in the afternoon" if now.hour < 18 else "in the evening"
        )
        return f"{now:%A} {now.day} {now:%B}, {now.hour % 12 or 12}:{now:%M} {part}"

    def _system(self, template, **extra):
        return template.format(name=self.name, identity=self.identity, **extra)

    def _when(self, memory):
        return "recently" if memory.source == "lived" else f"age {memory.age:g}"


def _fact(value):
    """The "told" answer, or nothing if the model filled the gap with a filler."""
    text = value.strip() if isinstance(value, str) else ""
    return text if text.lower().startswith(("i ", "i'", "i\u2019", "my ")) else ""


def _view(data):
    return _filled(data["view"])


def _filled(value):
    text = str(value or "").strip()
    if not text:
        raise ValueError("empty answer")
    return text


def _number(value):
    number = float(value)
    if number != number:
        raise ValueError("not a number")
    return number
