import json

import pytest

from allostasis.agent import Agent
from allostasis.body_budget import Impact
from allostasis.llm import ModelError
from allostasis.memory import Memory, MemoryStore
from allostasis.relationships import MAX_STEP, Change, Relationship

from test_allostasis import MAYA, FakeModel, embed

BODY = '{"energy": -0.2, "arousal": 0.2}'
REPLY = '{"meaning": "it matters", "feeling": "wary", "reply": "Right."}'
WHEN = "2026-12-21T10:20"


def change(who, kind="person", warmth=0, trust=0, tension=0):
    return json.dumps({"changes": [
        {"who": who, "kind": kind, "warmth": warmth, "trust": trust, "tension": tension}]})


def make_agent(turns=1, relating=(), path=":memory:", after=(), **options):
    model = FakeModel(*[BODY, REPLY] * turns, *after)
    model.relating = list(relating)
    return Agent.load(MAYA, model, embed, path, **options)


def record(agent, name):
    return agent.memories.relationships.get(name)


# The record

def test_one_moment_can_only_move_a_record_so_far():
    records = MemoryStore(":memory:", embed).relationships
    made = records.apply(Change("Noah", trust=-5, tension=5), None, WHEN)
    assert (made.trust, made.tension) == (-MAX_STEP, MAX_STEP)
    for _ in range(20):
        records.apply(Change("Noah", trust=-5, tension=5), None, WHEN)
    noah = records.get("noah")
    assert (noah.trust, noah.tension) == (-1, 1)


def test_every_value_can_be_described():
    for value in (-1, -0.6, -0.2, 0, 0.2, 0.6, 1):
        assert "Right now" in Relationship("Noah", warmth=value, trust=value, tension=abs(value)).describe()


def test_every_change_is_logged_with_its_moment():
    agent = make_agent(relating=[change("Noah", warmth=0.1)])
    moment = agent.experience("I carried your delivery in", "Noah")
    (row,) = agent.memories.relationships.history("Noah")
    assert row["warmth"] == pytest.approx(0.1)
    (memory,) = agent.memories.get([row["memory_id"]])
    assert memory.narrative.startswith("Noah told me") and memory.who == ["Noah"]
    assert moment.changes[0].name == "Noah"


# Who is involved

def test_her_own_family_is_recognised_but_not_a_friends():
    agent = make_agent(turns=2, relating=[change("Danny", warmth=0.1), change("Mum", tension=0.2)])
    agent.experience("Your brother rang")
    assert "Danny (person): He'd do anything" in agent.model.prompts[1][1]
    before = record(agent, "Mum")
    agent.experience("My mum is driving me mad")
    assert record(agent, "Mum") == before
    assert "sees them" not in agent.model.prompts[3][1]


def test_he_means_whoever_was_just_mentioned():
    agent = make_agent(turns=2, relating=[change("Danny"), change("Danny", warmth=0.1)])
    agent.experience("Danny rang")
    assert agent.experience("He can come tonight").changes[0].name == "Danny"


def test_nobody_is_invented():
    agent = make_agent(relating=[change("Becky", warmth=0.2)])
    count = len(agent.memories.relationships)
    assert agent.experience("It has started to rain").changes == []
    assert len(agent.memories.relationships) == count


def test_an_animal_can_be_known():
    agent = make_agent(relating=[change("Biscuit", "animal", warmth=0.1)])
    agent.experience("A cat called Biscuit is on your step")
    assert record(agent, "Biscuit").kind == "animal"


def test_someone_new_who_speaks_gets_a_record_even_if_nothing_moves():
    agent = make_agent(turns=2, relating=['{"changes": []}', change("noah", trust=0.1)])
    agent.experience("Hello", "Noah")
    assert record(agent, "Noah").warmth == 0
    agent.experience("Hello again", "noah")
    assert record(agent, "Noah").trust == pytest.approx(0.1)


# What it does to the loop

def test_someone_walking_in_brings_back_what_they_did():
    agent = make_agent(turns=2, relating=[change("Zed", trust=-0.2)])
    agent.experience("I forgot my promise", "Zed")
    moment = agent.experience("Morning!", "Zed")
    assert any("forgot my promise" in m.narrative for _, m in moment.recalled)
    assert moment.predicted.energy < 0  # the body prepares because of who it is


def test_linked_memories_are_extra_and_limited():
    store = MemoryStore(":memory:", embed)
    for number in range(5):
        store.add(Memory(f"Unrelated words {number}", ["fine"], Impact(), who=["Noah"]))
    store.add(Memory("The oven broke", ["stressed"], Impact()))
    assert len(store.recall("oven broke")) == 1
    found = store.recall("oven broke", who=["Noah"])
    assert found[0][1].narrative == "The oven broke"
    assert [m.narrative for _, m in found[1:]] == ["Unrelated words 4", "Unrelated words 3"]


def test_a_failure_about_relationships_leaves_no_trace():
    agent = make_agent(relating=["no", "no", "no"])
    before, count = agent.budget.snapshot(), len(agent.memories)
    with pytest.raises(ModelError):
        agent.experience("I forgot", "Noah")
    assert agent.budget.snapshot() == before
    assert len(agent.memories) == count and record(agent, "Noah") is None


def test_switched_off_it_is_not_used_at_all():
    agent = make_agent(relationships=False)
    moment = agent.experience("Danny rang", "Noah")
    assert moment.changes == [] and agent.model.relate_prompts == []
    assert "sees them" not in agent.model.prompts[1][1]
    assert record(agent, "Noah") is None and agent.sleep() == []


# Reflection

def test_sleep_rewrites_the_view_once_and_only_for_those_involved():
    agent = make_agent(relating=[change("Noah", trust=-0.2)],
                       after=['{"view": "He means well, but I can\'t rely on him."}'])
    agent.experience("I forgot my promise", "Noah")
    assert record(agent, "Noah").view == ""
    assert [r.name for r in agent.sleep()] == ["Noah"]
    assert record(agent, "Noah").view.startswith("He means well")
    assert "forgot my promise" in agent.model.prompts[-1][1]
    assert agent.sleep() == []  # nothing new, so no model call


# Saving

def test_an_older_database_gains_relationships_and_keeps_its_memories(tmp_path):
    path = tmp_path / "old.db"
    old = MemoryStore(path, embed)
    for seed in json.loads(MAYA.read_text())["memories"][:3]:
        old.add(Memory(seed["narrative"], seed["emotions"], Impact(), source="seed"))
    old.add(Memory("A friend told me something", ["fine"], Impact()))
    old._db.executescript("ALTER TABLE memories DROP COLUMN who;"
                          "DROP TABLE relationships; DROP TABLE relationship_changes;")
    agent = make_agent(path=path)
    assert len(agent.memories) == 4
    assert agent.memories.get([1])[0].who == ["Dad"]
    assert record(agent, "Gran").warmth == 1


def test_what_was_built_up_survives_a_restart(tmp_path):
    path = tmp_path / "maya.db"
    make_agent(relating=[change("Noah", warmth=0.1)], path=path).experience("Hello", "Noah")
    again = make_agent(path=path)
    assert record(again, "Noah").warmth == pytest.approx(0.1)
    assert len(again.memories.relationships) == len(json.loads(MAYA.read_text())["relationships"]) + 1


def test_everyone_tagged_in_a_seed_memory_has_a_starting_record():
    spec = json.loads(MAYA.read_text())
    tagged = {name for memory in spec["memories"] for name in memory.get("who", [])}
    assert tagged == {r["name"] for r in spec["relationships"]}


# Found by the first run on the real model, 26 December 2026

def test_a_friends_mum_is_not_a_name():
    """Qwen really answered "My mum"."""
    agent = make_agent(relating=[change("My mum", tension=0.05)])
    assert agent.experience("My mum's driving me up the wall.").changes == []


def test_small_talk_is_only_thought_over_the_first_time():
    agent = make_agent(turns=2, relating=[change("Priya"), change("Priya")],
                       after=['{"view": "Easy company."}'])
    agent.experience("Hi", "Priya")
    agent.model.replies.insert(0, agent.model.replies.pop())  # the view comes first, then the second turn
    assert [r.view for r in agent.sleep()] == ["Easy company."]
    agent.experience("Hi again", "Priya")
    assert agent.sleep() == []


def test_what_they_did_is_logged_and_thought_over():
    broke = json.dumps({"changes": [{"who": "Priya", "kind": "person", "did": "Forgot to mind the shop.",
                                     "warmth": 0, "trust": -0.1, "tension": 0.1}]})
    agent = make_agent(relating=[broke], after=['{"view": "Kind, but not to be relied on."}'])
    assert agent.experience("I forgot the shop", "Priya").changes[0].did == "Forgot to mind the shop"
    assert agent.memories.relationships.history("Priya")[0]["did"] == "Forgot to mind the shop"
    agent.sleep()
    assert "- Forgot to mind the shop. Priya told me" in agent.model.prompts[-1][1]


def test_a_database_from_the_day_before_is_upgraded(tmp_path):
    path = tmp_path / "maya.db"
    agent = make_agent(relating=[change("Priya", warmth=0.05)], path=path)
    agent.experience("Hi", "Priya")
    agent.memories._db.executescript("ALTER TABLE relationship_changes DROP COLUMN did")
    again = make_agent(path=path, relating=[change("Priya", trust=0.1)])
    again.experience("Hi", "Priya")
    assert len(again.memories.relationships.history("Priya")) == 2


# Found by the second run on the real model, 27 December 2026

def test_a_name_with_something_added_is_still_that_name():
    """Pickle bit, and no record was made. The answer wasn't kept, but this is the likely reason."""
    for answer in ("Pickle the dog", "Pickle (dog)", "the terrier, Pickle", "Pickle"):
        agent = make_agent(relating=[change(answer, "animal", trust=-0.1)])
        (made,) = agent.experience("Careful, that's Pickle. He's just snapped at your hand!").changes
        assert (made.name, made.kind) == ("Pickle", "animal")


def test_somebody_left_out_is_noted():
    agent = make_agent(relating=[change("the dog", "animal", trust=-0.1)])
    moment = agent.experience("Careful, that's Pickle.")
    assert moment.changes == [] and moment.ignored == ["the dog"]


def test_she_is_told_when_somebody_is_new():
    agent = make_agent(turns=2)
    agent.experience("Could I borrow your trolley?", "Marcus")
    assert "Marcus: somebody new" in agent.model.prompts[1][1]
    agent.experience("Here it is back", "Marcus")
    assert "somebody new" not in agent.model.prompts[3][1]


def test_somebody_else_or_a_long_gap_starts_a_new_conversation():
    agent = make_agent(turns=4)
    agent.experience("Lovely marrows", "Priya")
    agent.experience("Hello", "Priya")
    assert "Lovely marrows" in agent.model.prompts[3][1].split("The conversation so far")[1]
    agent.experience("Hello", "Omar")
    assert "The conversation so far" not in agent.model.prompts[5][1]
    agent.rest(8)
    agent.experience("Hello", "Omar")
    assert "The conversation so far" not in agent.model.prompts[7][1]
