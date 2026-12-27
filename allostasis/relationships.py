"""How a character sees the people and animals in their life.

One record each: warmth, trust, tension and a sentence in the character's own
words. Moments move the numbers in small steps; the sentence is only rewritten
by reflection, at the end of a day. Every change is logged with the memory that
caused it. Records are one-way: this is how Maya sees Noah, not how he sees her.
"""

import json
import re
from dataclasses import dataclass, field

from .body_budget import clamp

# The most one moment can move warmth, trust or tension.
# A starting guess: tune it before the experiments, then freeze it.
MAX_STEP = 0.2

NOT_NAMES = {"my", "your", "our", "his", "her", "their", "the", "a", "an", "some", "somebody", "someone"}

SCHEMA = """
CREATE TABLE IF NOT EXISTS relationships (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    kind TEXT NOT NULL CHECK (kind IN ('person', 'animal')),
    called TEXT NOT NULL,
    warmth REAL NOT NULL,
    trust REAL NOT NULL,
    tension REAL NOT NULL,
    view TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS relationship_changes (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL COLLATE NOCASE,
    memory_id INTEGER,
    warmth REAL NOT NULL,
    trust REAL NOT NULL,
    tension REAL NOT NULL,
    view TEXT,
    did TEXT NOT NULL DEFAULT '',
    happened_at TEXT NOT NULL
);
"""


@dataclass
class Relationship:
    name: str
    kind: str = "person"
    warmth: float = 0.0  # -1 cold to 1 close
    trust: float = 0.0  # -1 to 1: can they be relied on, do they feel safe
    tension: float = 0.0  # 0 to 1: friction that hasn't been settled
    view: str = ""  # "how I see them", in the character's own words
    called: list[str] = field(default_factory=list)  # what others call them, if not the name

    def describe(self):
        """In words, because models read words better than decimals."""
        warmth = _pick(self.warmth, (
            (-0.6, "you feel cold towards them"), (-0.2, "you feel cool towards them"),
            (0.2, "you feel neither warm nor cool towards them"),
            (0.6, "you are fond of them"), (1, "you are very close to them")))
        trust = _pick(self.trust, (
            (-0.6, "you don't trust them at all"), (-0.2, "you don't rely on them"),
            (0.2, "you're not sure yet how far to trust them"),
            (0.6, "you mostly trust them"), (1, "you trust them completely")))
        tension = _pick(self.tension, (
            (0.1, "nothing is unsettled between you"), (0.3, "something small is unsettled"),
            (0.6, "there is real tension between you"), (1, "there is a lot of tension between you")))
        words = f"{warmth}, {trust}, {tension}"
        return f"{self.name} ({self.kind}): {self.view + ' ' if self.view else ''}Right now {words}."

    def is_named_in(self, text):
        return any(_mentions(text, name) for name in self.called or [self.name])


@dataclass
class Change:
    """What one moment did to one relationship."""

    name: str
    kind: str = "person"
    warmth: float = 0.0
    trust: float = 0.0
    tension: float = 0.0
    did: str = ""  # what they did, as a plain fact

    @property
    def moved(self):
        return any((self.warmth, self.trust, self.tension))


class Relationships:
    """The records and their history, kept in the same database as the memories."""

    def __init__(self, db):
        self._db = db
        db.executescript(SCHEMA)
        columns = [row["name"] for row in db.execute("PRAGMA table_info(relationship_changes)")]
        if "did" not in columns:  # a database from before 26 December 2026
            with db:
                db.execute("ALTER TABLE relationship_changes ADD COLUMN did TEXT NOT NULL DEFAULT ''")

    def __len__(self):
        return self._db.execute("SELECT COUNT(*) FROM relationships").fetchone()[0]

    def all(self):
        return [_to_relationship(row) for row in self._db.execute("SELECT * FROM relationships ORDER BY id")]

    def get(self, name):
        row = self._db.execute("SELECT * FROM relationships WHERE name = ?", (name,)).fetchone()
        return _to_relationship(row) if row else None

    def named_in(self, text):
        return [r.name for r in self.all() if r.is_named_in(text)]

    def add(self, relationship):
        r = relationship
        with self._db:
            self._db.execute(
                "INSERT INTO relationships (name, kind, called, warmth, trust, tension, view)"
                " VALUES (?, ?, ?, ?, ?, ?, ?)",
                (r.name, r.kind, json.dumps(r.called), r.warmth, r.trust, r.tension, r.view),
            )

    def apply(self, change, memory_id, when):
        """Move a record by at most MAX_STEP, starting one if they are new.

        Returns the change that was really made, after the cap and the limits.
        """
        before = self.get(change.name)
        if before is None:
            before = Relationship(change.name, change.kind)
            self.add(before)
        after = {
            "warmth": clamp(before.warmth + _step(change.warmth), -1, 1),
            "trust": clamp(before.trust + _step(change.trust), -1, 1),
            "tension": clamp(before.tension + _step(change.tension), 0, 1),
        }
        made = Change(before.name, before.kind, did=change.did, **{
            key: value - getattr(before, key) for key, value in after.items()})
        with self._db:
            self._db.execute(
                "UPDATE relationships SET warmth = ?, trust = ?, tension = ? WHERE name = ?",
                (*after.values(), before.name),
            )
            self._db.execute(
                "INSERT INTO relationship_changes (name, memory_id, warmth, trust, tension, did, happened_at)"
                " VALUES (?, ?, ?, ?, ?, ?, ?)",
                (before.name, memory_id, made.warmth, made.trust, made.tension, made.did, when),
            )
        return made

    def rewrite_view(self, name, view, when):
        with self._db:
            self._db.execute("UPDATE relationships SET view = ? WHERE name = ?", (view, name))
            self._db.execute(
                "INSERT INTO relationship_changes (name, warmth, trust, tension, view, happened_at)"
                " VALUES (?, 0, 0, 0, ?, ?)", (name, view, when),
            )

    def history(self, name):
        """Every change, oldest first. A row with a view is a reflection."""
        return [dict(row) for row in self._db.execute(
            "SELECT * FROM relationship_changes WHERE name = ? ORDER BY id", (name,))]

    def waiting(self):
        """(record, changes) for everyone who has moved since the character last
        reflected on them, and for anyone they have no view of yet."""
        result = []
        for relationship in self.all():
            fresh = []
            for row in self.history(relationship.name):
                fresh = [] if row["view"] is not None else [*fresh, row]
            moved = any(row["warmth"] or row["trust"] or row["tension"] for row in fresh)
            if fresh and (moved or not relationship.view):
                result.append((relationship, fresh))
        return result


def is_named_in(name, text):
    """Is this a real name, and is it in the text? "My mum" isn't one."""
    words = name.split()
    if not words or words[0].lower() in NOT_NAMES or not all(word[0].isupper() for word in words):
        return False
    return re.search(rf"(?<!\w){re.escape(name)}(?!\w)", text) is not None


def name_in(answer, text):
    """The name the model meant, if it is really in the text, else None.

    Asked for "Pickle" it may write "Pickle the dog" or "the terrier, Pickle".
    """
    for run in re.findall(r"[^\W\d_][\w'\u2019.-]*(?:\s+[^\W\d_][\w'\u2019.-]*)*", answer):
        words = run.split()
        while words:
            size = next((n for n in range(len(words), 0, -1) if is_named_in(" ".join(words[:n]), text)), 0)
            if size:
                return " ".join(words[:size])
            words = words[1:]
    return None


def _mentions(text, name):
    return re.search(rf"(?<!\w){re.escape(name)}(?!\w)", text, re.IGNORECASE) is not None


def _step(value):
    return clamp(value, -MAX_STEP, MAX_STEP)


def _pick(value, steps):
    return next(words for limit, words in steps if value <= limit)


def _to_relationship(row):
    return Relationship(
        name=row["name"], kind=row["kind"], called=json.loads(row["called"]),
        warmth=row["warmth"], trust=row["trust"], tension=row["tension"], view=row["view"],
    )
