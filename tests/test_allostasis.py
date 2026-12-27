import json
import re
import zlib
from datetime import datetime
from pathlib import Path

import numpy as np
import pytest

from allostasis.agent import Agent
from allostasis.body_budget import BodyBudget, Impact
from allostasis.llm import LocalModel, ModelError
from allostasis.memory import Memory, MemoryStore

MAYA = Path(__file__).parent.parent / "characters" / "maya.json"
GOOD = Impact(energy=0.6, arousal=0.4)
BAD = Impact(energy=-0.6, arousal=0.4)


def embed(text):
    """Word-overlap vectors: enough to test recall without downloading a model."""
    vector = np.zeros(4096)
    for word in re.findall(r"[a-z]+", text.lower()):
        if len(word) > 3:
            vector[zlib.crc32(word.encode()) % 4096] += 1
    return vector / (np.linalg.norm(vector) or 1)


class FakeModel(LocalModel):
    """Plays back scripted replies through the real JSON handling."""

    def __init__(self, *replies):
        super().__init__()
        self.replies = list(replies)
        self.prompts = []
        self.relating = []  # scripted answers about relationships; none = no change
        self.relate_prompts = []

    def chat(self, system, user, **options):
        if system.startswith("You keep track of how"):
            self.relate_prompts.append((system, user))
            return self.relating.pop(0) if self.relating else '{"changes": []}'
        self.prompts.append((system, user))
        return self.replies.pop(0)


# Body budget

def test_good_and_bad_events_feel_different():
    good, bad = BodyBudget(), BodyBudget()
    good.feel(GOOD)
    bad.feel(BAD)
    assert good.valence > BodyBudget().valence > bad.valence


def test_body_moves_before_an_expected_event():
    budget = BodyBudget()
    budget.expect(BAD)
    assert budget.arousal > BodyBudget.BASE_AROUSAL
    assert budget.energy < BodyBudget.BASE_ENERGY


def test_a_correct_prediction_is_not_counted_twice():
    expected, unexpected = BodyBudget(), BodyBudget()
    expected.expect(BAD)
    assert expected.feel(BAD) == 0
    unexpected.feel(BAD)
    assert expected.energy == pytest.approx(unexpected.energy)
    assert expected.arousal == pytest.approx(unexpected.arousal)


def test_a_wrong_prediction_adds_arousal():
    expected, wrong = BodyBudget(), BodyBudget()
    expected.expect(GOOD)
    expected.feel(GOOD)
    wrong.expect(BAD)
    assert wrong.feel(GOOD) > 0.5
    assert wrong.arousal > expected.arousal
    assert wrong.energy == pytest.approx(expected.energy)


def test_worry_costs_energy_even_if_nothing_happens():
    budget = BodyBudget()
    budget.expect(BAD)
    budget.cancel_expectation()
    assert budget.energy < BodyBudget.BASE_ENERGY


def test_good_news_that_never_comes_is_taken_back():
    budget = BodyBudget()
    budget.expect(GOOD)
    budget.cancel_expectation()
    assert budget.energy == pytest.approx(BodyBudget.BASE_ENERGY)


def test_repeated_jolts_never_max_out():
    budget = BodyBudget()
    for _ in range(4):
        budget.feel(GOOD)
    assert budget.energy < 1 and budget.arousal < 1 and budget.valence < 1


def test_rest_settles_the_heart_before_the_energy():
    budget = BodyBudget(energy=-0.8, arousal=0.9)
    budget.rest(1)
    assert budget.arousal < 0.6
    assert budget.energy < -0.5
    budget.rest(24)
    assert budget.energy == pytest.approx(BodyBudget.BASE_ENERGY, abs=0.02)


def test_the_body_description_uses_no_feeling_words():
    for energy in (-0.8, -0.1, 0.2, 0.8):
        for arousal in (0.1, 0.5, 0.9):
            text = BodyBudget(energy, arousal).describe()
            for word in ("wound up", "drained", "tired", "calm", "alert", "anxious", "steady"):
                assert word not in text


# Memory

def test_recall_finds_the_similar_memory_and_keeps_its_fields(tmp_path):
    path = tmp_path / "m.db"
    store = MemoryStore(path, embed)
    store.add(Memory("The oven broke at the bakery", ["stressed"], BAD, age=29, perspective="observer"))
    store.add(Memory("A quiet walk beside the river", ["calm"], GOOD, age=8))
    reopened = MemoryStore(path, embed)
    recalled = reopened.recall("The bakery oven stopped working")
    assert len(recalled) == 1
    memory = recalled[0][1]
    assert (memory.age, memory.emotions, memory.impact, memory.perspective) == (
        29, ["stressed"], BAD, "observer")


def test_weight_decides_between_equally_similar_memories():
    store = MemoryStore(":memory:", embed)
    store.add(Memory("Birthday cake", ["fine"], GOOD, weight=0.1))
    store.add(Memory("Birthday cake", ["proud"], GOOD, weight=0.9))
    assert store.recall("birthday cake")[0][1].emotions == ["proud"]


# The loop

def make_agent(*replies):
    return Agent.load(MAYA, FakeModel(*replies), embed, ":memory:")


def test_one_pass_recalls_feels_and_remembers():
    agent = make_agent(
        '{"energy": -0.6, "arousal": 0.7}',
        'Sure! {"meaning": "it matters", "feeling": "stubborn", "reply": "I\'ll sort it myself."}',
    )
    before = len(agent.memories)
    moment = agent.experience("The oven died again and it's Christmas")
    assert "oven died" in moment.recalled[0][1].narrative
    assert moment.predicted.energy < 0
    assert moment.feeling == "stubborn"
    assert moment.budget["valence"] < 0
    assert len(agent.memories) == before + 1
    assert "heart beating fast" in agent.model.prompts[1][1]
    assert "age 33" in agent.model.prompts[1][1]


def test_a_lived_moment_shapes_the_next_one():
    agent = make_agent(
        '{"energy": -0.8, "arousal": 0.6}', '{"meaning": "it matters", "feeling": "hurt", "reply": "Oh."}',
        '{"energy": -0.4, "arousal": 0.3}', '{"meaning": "it matters", "feeling": "wary", "reply": "Right."}',
    )
    first = agent.experience("Zebediah insulted my crumpets")
    second = agent.experience("Zebediah wants more crumpets")
    assert first.predicted == Impact()
    assert first.surprise == 0  # nothing recalled, so nothing was predicted
    assert second.predicted.energy == pytest.approx(-0.8)


def test_bad_json_is_retried_then_reported():
    agent = make_agent("no", '{"energy": "lots"}', '{"energy": 0, "arousal": 0}',
                       '{"meaning": "it matters", "feeling": "fine", "reply": "Hello."}')
    assert agent.experience("Hello").feeling == "fine"
    with pytest.raises(ModelError):
        make_agent("no", "no", "no").experience("Hello")


def test_a_plus_sign_in_a_number_is_accepted():
    """Qwen3-4B really wrote this, three times running."""
    agent = make_agent('{"energy": -0.8, "arousal": +0.7}',
                       '{"meaning": "m", "feeling": "f", "reply": "r"}')
    assert agent.experience("The oven died").actual == Impact(-0.8, 0.7)


def test_a_misspelt_key_is_accepted():
    """Qwen3-8B really wrote this, three times running."""
    agent = make_agent('{"energy": -0.8, "arosal": 0.5}',
                       '{"meaning": "m", "feeling": "f", "reply": "r"}')
    assert agent.experience("The oven died").actual == Impact(-0.8, 0.5)


def test_the_body_hears_the_conversation_too():
    replies = ['{"energy": 0, "arousal": 0}', '{"meaning": "m", "feeling": "f", "reply": "r"}'] * 2
    agent = make_agent(*replies)
    agent.experience("My brother fixes ovens")
    agent.experience("He can come tonight")
    assert "My brother fixes ovens" in agent.model.prompts[2][1]


def test_a_failed_turn_leaves_no_trace():
    agent = make_agent('{"energy": -0.8, "arousal": 0.7}', "no", "no", "no")
    before, count = agent.budget.snapshot(), len(agent.memories)
    with pytest.raises(ModelError):
        agent.experience("The oven died")
    assert agent.budget.snapshot() == before
    assert len(agent.memories) == count
    assert not agent.conversation


def test_replies_stay_in_the_conversation_but_out_of_memory():
    agent = make_agent(
        '{"energy": 0, "arousal": 0}', '{"meaning": "small talk", "feeling": "fine", "reply": "Xylophones."}',
        '{"energy": 0, "arousal": 0}', '{"meaning": "small talk", "feeling": "fine", "reply": "Bye."}',
    )
    agent.experience("Zebediah says hello")
    recalled = agent.experience("Zebediah says goodbye").recalled
    assert "Xylophones" in agent.model.prompts[3][1]
    assert recalled and all("Xylophones" not in m.narrative for _, m in recalled)


def test_seeds_load_only_once(tmp_path):
    path = tmp_path / "maya.db"
    seeds = len(json.loads(MAYA.read_text())["memories"])
    for _ in range(2):
        assert len(Agent.load(MAYA, FakeModel(), embed, path).memories) == seeds


def test_a_fact_she_gives_away_is_kept_and_shown_next_time(tmp_path):
    path = tmp_path / "maya.db"
    body = '{"energy": 0, "arousal": 0}'
    first = Agent.load(MAYA, FakeModel(
        body, '{"meaning": "m", "feeling": "f", "reply": "Rye.", "told": "My favourite is rye."}'), embed, path)
    assert first.experience("What do you like making?").told == "My favourite is rye."
    later = Agent.load(MAYA, FakeModel(
        body, '{"meaning": "m", "feeling": "f", "reply": "Rye!", "told": "none"}'), embed, path)
    assert later.experience("Which one was it?").told == ""
    prompt = later.model.prompts[1][1]
    assert "- My favourite is rye." in prompt
    assert "It wasn't a family business" in prompt
    assert later.memories.facts() == ["My favourite is rye."]


def test_a_fact_is_not_stored_twice():
    store = MemoryStore(":memory:", embed)
    for text in ("I like rye", "i like rye", "I like jazz"):
        store.add_fact(text)
    assert store.facts() == ["I like rye", "I like jazz"]


def test_she_knows_the_day_and_time_and_rest_moves_it_on():
    replies = ['{"energy": 0, "arousal": 0}', '{"meaning": "m", "feeling": "f", "reply": "r"}'] * 2
    agent = Agent.load(MAYA, FakeModel(*replies), embed, ":memory:",
                       clock=lambda: datetime(2026, 12, 21, 10, 5))
    agent.experience("Hello")
    assert "It is Monday 21 December, 10:05 in the morning." in agent.model.prompts[1][1]
    agent.rest(14)
    agent.experience("Hello again")
    assert "It is Tuesday 22 December, 12:05 at night." in agent.model.prompts[3][1]


def test_an_older_database_gains_the_facts_table(tmp_path):
    path = tmp_path / "old.db"
    old = MemoryStore(path, embed)
    old.add(Memory("Birthday cake", ["proud"], GOOD))
    old._db.execute("DROP TABLE facts")
    old._db.commit()
    reopened = MemoryStore(path, embed)
    reopened.add_fact("I like rye")
    assert len(reopened) == 1 and reopened.facts() == ["I like rye"]


def test_a_line_break_inside_a_reply_is_accepted():
    agent = make_agent('{"energy": 0, "arousal": 0}',
                       '{"meaning": "m", "feeling": "f", "reply": "Well.\nSit down.", "told": ""}')
    assert agent.experience("Tell me a story").reply == "Well.\nSit down."


def test_a_memory_is_found_by_what_it_is_about():
    store = MemoryStore(":memory:", embed)
    store.add(Memory("We took forty pounds", ["loved"], GOOD, about=["Opening the shop, the first day"]))
    store.add(Memory("A quiet walk beside the river", ["calm"], GOOD))
    (score, memory), = store.recall("What was your first day in the shop like?")
    assert memory.narrative == "We took forty pounds"
    assert store.recall("Quiet river walk")[0][1].emotions == ["calm"]


def test_new_about_lines_reach_a_character_already_in_use(tmp_path):
    path, character = tmp_path / "maya.db", tmp_path / "maya.json"
    spec = json.loads(MAYA.read_text())
    for memory in spec["memories"]:
        memory.pop("about")
    character.write_text(json.dumps(spec))
    agent = Agent.load(character, FakeModel(), embed, path)
    agent.memories.add(Memory("Something that happened since", ["glad"], GOOD))
    before = len(agent.memories)

    spec["memories"][0]["about"] = ["Zebediah and his xylophone"]
    character.write_text(json.dumps(spec))
    for _ in range(2):  # loading again must not add them twice
        store = Agent.load(character, FakeModel(), embed, path).memories
    assert len(store) == before
    assert store.recall("Zebediah xylophone")[0][1].narrative == spec["memories"][0]["narrative"]
    assert store._db.execute("SELECT COUNT(*) FROM about").fetchone()[0] == 1


def test_about_lines_stay_out_of_the_prompts():
    agent = make_agent('{"energy": 0, "arousal": 0}', '{"meaning": "m", "feeling": "f", "reply": "r"}',
                       '{"changes": []}')
    agent.experience("What was your first day in the shop like?")
    about = [line for m in json.loads(MAYA.read_text())["memories"] for line in m["about"]]
    prompts = "\n".join(text for prompt in agent.model.prompts for text in prompt)
    assert about and not any(line in prompts for line in about)
