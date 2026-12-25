"""What a character remembers.

Memories are events: SQLite rows plus an embedding, searched by similarity.
Facts are things the character has said about themselves in conversation. They
are few and always in view, so an answer given once stays the same.
How they see other people and animals is in relationships.py.
"""

import json
import sqlite3
from dataclasses import dataclass, field

import numpy as np

from .body_budget import Impact
from .relationships import Relationships

# Below this, two texts are unrelated and the memory should not shape a prediction.
# A starting guess for all-MiniLM-L6-v2: check it against real conversations.
MIN_SIMILARITY = 0.3

# Extra memories recalled because they are about whoever is involved.
LINKED_LIMIT = 2

SCHEMA = """
CREATE TABLE IF NOT EXISTS memories (
    id INTEGER PRIMARY KEY,
    narrative TEXT NOT NULL,
    age REAL,
    emotions TEXT NOT NULL,
    impact_energy REAL NOT NULL,
    impact_arousal REAL NOT NULL,
    snapshot TEXT NOT NULL,
    perspective TEXT NOT NULL CHECK (perspective IN ('field', 'observer')),
    weight REAL NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('seed', 'lived')),
    who TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    embedding BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS facts (
    id INTEGER PRIMARY KEY,
    text TEXT NOT NULL UNIQUE COLLATE NOCASE
);
"""


@dataclass
class Memory:
    narrative: str
    emotions: list[str]
    impact: Impact  # what the event did to the body
    age: float | None = None
    snapshot: dict = field(default_factory=dict)  # the budget just afterwards
    perspective: str = "field"  # own eyes, or "observer": seen from outside
    weight: float = 0.5  # 0 to 1: how strongly it pulls when recalled
    source: str = "lived"
    who: list[str] = field(default_factory=list)  # people and animals involved
    id: int | None = None


class SentenceEmbedder:
    def __init__(self, name="sentence-transformers/all-MiniLM-L6-v2"):
        from sentence_transformers import SentenceTransformer

        self._model = SentenceTransformer(name)

    def __call__(self, text):
        return self._model.encode(text, normalize_embeddings=True)


class MemoryStore:
    def __init__(self, path, embed):
        self._embed = embed
        self._db = sqlite3.connect(path)
        self._db.row_factory = sqlite3.Row
        self._db.executescript(SCHEMA)
        columns = [row["name"] for row in self._db.execute("PRAGMA table_info(memories)")]
        if "who" not in columns:  # a database from before relationships
            with self._db:
                self._db.execute("ALTER TABLE memories ADD COLUMN who TEXT NOT NULL DEFAULT '[]'")
        self.relationships = Relationships(self._db)

    def __len__(self):
        return self._db.execute("SELECT COUNT(*) FROM memories").fetchone()[0]

    def add(self, memory):
        vector = np.asarray(self._embed(memory.narrative), dtype=np.float32)
        with self._db:
            cursor = self._db.execute(
                "INSERT INTO memories (narrative, age, emotions, impact_energy,"
                " impact_arousal, snapshot, perspective, weight, source, who, embedding)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    memory.narrative, memory.age, json.dumps(memory.emotions),
                    memory.impact.energy, memory.impact.arousal,
                    json.dumps(memory.snapshot), memory.perspective,
                    memory.weight, memory.source, json.dumps(memory.who), vector.tobytes(),
                ),
            )
        memory.id = cursor.lastrowid
        return memory

    def tag_seed(self, narrative, who):
        """Say who a seed memory involves, for one saved before that was recorded."""
        with self._db:
            self._db.execute(
                "UPDATE memories SET who = ? WHERE source = 'seed' AND narrative = ?",
                (json.dumps(who), narrative),
            )

    def get(self, ids):
        marks = ",".join("?" * len(ids))
        rows = self._db.execute(f"SELECT * FROM memories WHERE id IN ({marks}) ORDER BY id", ids)
        return [_to_memory(row) for row in rows]

    def add_fact(self, text):
        with self._db:
            self._db.execute("INSERT OR IGNORE INTO facts (text) VALUES (?)", (text,))

    def facts(self, limit=20):
        """The most recent facts, oldest first."""
        rows = self._db.execute("SELECT text FROM facts ORDER BY id DESC LIMIT ?", (limit,))
        return [row["text"] for row in rows][::-1]

    def recall(self, text, limit=3, who=()):
        """The memories most like this moment, as (score, memory), best first.

        Similarity decides; weight nudges, so a formative memory beats a
        trivial one that is about equally similar.

        If someone is involved, up to LINKED_LIMIT more memories of them come
        too, however little the wording matches. Those count as only just
        similar, and the newest wins a tie.
        """
        query = np.asarray(self._embed(text), dtype=np.float32)
        scored, linked = [], []
        for row in self._db.execute("SELECT * FROM memories"):
            similarity = float(query @ np.frombuffer(row["embedding"], dtype=np.float32))
            pull = 0.5 + 0.5 * row["weight"]
            if similarity >= MIN_SIMILARITY:
                scored.append((similarity * pull, _to_memory(row)))
            if set(who) & set(json.loads(row["who"])):
                linked.append((max(similarity, MIN_SIMILARITY) * pull, _to_memory(row)))
        best = sorted(scored, key=lambda pair: pair[0], reverse=True)[:limit]
        taken = {memory.id for _, memory in best}
        linked = [pair for pair in linked if pair[1].id not in taken]
        linked.sort(key=lambda pair: (pair[0], pair[1].id), reverse=True)
        return sorted(best + linked[:LINKED_LIMIT], key=lambda pair: pair[0], reverse=True)


def _to_memory(row):
    return Memory(
        id=row["id"], narrative=row["narrative"], age=row["age"],
        emotions=json.loads(row["emotions"]),
        impact=Impact(row["impact_energy"], row["impact_arousal"]),
        snapshot=json.loads(row["snapshot"]), perspective=row["perspective"],
        weight=row["weight"], source=row["source"], who=json.loads(row["who"]),
    )
