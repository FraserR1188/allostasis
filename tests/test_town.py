import json
import random
import re
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from allostasis.agent import Agent
from town.log import Log
from town.minds import AllostasisMind, MindError
from town.people import OUTDOORS, load_cast, plan_day
from town.server import make_server
from town.simulation import DAY, Simulation
from town.world import World, corners

from test_allostasis import MAYA, FakeModel, embed

ROOT = Path(__file__).parent.parent
WORLD = World()


def run(people=25, days=1, mind=None, **options):
    log = Log()
    simulation = Simulation(log, people, world=WORLD, **options)
    if mind:
        simulation.add_mind("Maya", mind)
    simulation.run(days, "test" if mind else "none")
    return log.records()


class ScriptedMind:
    """Stands in for a mind, and notes what the town asked of it."""

    def __init__(self, fails=False):
        self.heard, self.rested, self.nights, self.fails = [], 0, 0, fails

    def hear(self, event, speaker):
        if self.fails:
            raise MindError("no answer")
        self.heard.append((speaker, event))
        return {"reply": "Right.", "feeling": "calm", "meaning": "I am here", "surprise": 0.1,
                "body": self.body(), "recalled": [], "changes": [], "people": []}

    def pass_time(self, minutes):
        self.rested += minutes

    def body(self):
        return {"energy": 0.2, "arousal": 0.3, "valence": 0.1}

    def people(self):
        return []

    def sleep(self):
        self.nights += 1
        return []


# The engine stands alone

def test_the_engine_never_uses_the_town():
    for path in (ROOT / "allostasis").glob("*.py"):
        assert not re.search(r"^\s*(from|import)\s+(town|view|study)\b", path.read_text(), re.M), path


# The map

def test_every_spot_can_be_reached_from_every_other():
    start = WORLD.places["square"].visit[0].cell
    reached, queue = {start}, [start]
    for cell in queue:
        for near in WORLD.neighbours(cell):
            if near not in reached:
                reached.add(near)
                queue.append(near)
    for place in WORLD.places.values():
        cells = [spot.cell for spot in place.work + place.visit] + ([place.home] if place.home else [])
        for cell in cells:
            assert WORLD.walkable(cell), (place.id, cell)
            assert cell in reached, (place.id, cell)


def test_no_two_spots_share_a_cell():
    cells = [s.cell for p in WORLD.places.values() for s in p.work + p.visit]
    assert len(cells) == len(set(cells))


def test_props_and_furniture_do_not_overlap():
    seen = {}
    for kind, x, z, *size in WORLD.data["props"]:
        w, d = size or (1, 1)
        for cell in [(x + i, z + j) for i in range(w) for j in range(d)]:
            assert cell not in seen, (kind, seen[cell], cell)
            assert not WORLD.building_at(cell), (kind, cell)
            seen[cell] = kind


def test_walls_are_solid_and_doors_are_not():
    bakery = next(b for b in WORLD.data["buildings"] if b["id"] == "bakery")
    front = bakery["z"] + bakery["d"] - 1
    door = (bakery["x"] + bakery["door"], front)
    assert (door[0], front + 1) in WORLD.neighbours(door)
    beside = (door[0] - 1, front)
    assert (beside[0], front + 1) not in WORLD.neighbours(beside)


def test_the_hill_is_only_climbed_by_the_stairs():
    for x in range(WORLD.width):
        on_stairs = any(s["x"] <= x < s["x"] + s["w"] for s in WORLD.data["terrace"]["stairs"])
        if WORLD.walkable((x, 11)):
            assert ((x, 12) in WORLD.neighbours((x, 11))) == on_stairs


def test_corners_keep_the_ends_and_the_turns():
    assert corners([(0, 0), (1, 0), (2, 0), (2, 1)]) == [[0, 0], [2, 0], [2, 1]]
    assert corners([(4, 4)]) == [[4, 4]]


# The people

def test_a_hundred_people_each_have_a_name_and_a_day():
    people = load_cast(100, random.Random(1))
    assert len({p.name for p in people}) == 100
    for person in people:
        for weekday in range(7):
            plans = plan_day(person, weekday, random.Random(3))
            assert [p.minute for p in plans] == sorted(p.minute for p in plans), person.name
            assert plans[-1].role == "home" and plans[-1].minute < DAY
            assert all(p.place in WORLD.places for p in plans)


def test_the_cast_is_the_same_however_many_walk_ons_there_are():
    assert [p.name for p in load_cast(5, random.Random(1))] == ["Maya", "Noah", "Mrs Adeyemi", "Priya", "Biscuit"]


def test_noah_has_no_lines():
    """He is kept for the seven-day test."""
    days = json.loads((ROOT / "town/data/scenes.json").read_text())["days"]
    assert all("Noah" not in scene for day in days for scene in day["scenes"])


# The simulation

def test_the_same_seed_gives_the_same_run():
    assert run(days=2, seed=4) == run(days=2, seed=4)
    assert run(seed=4) != run(seed=5)


def test_every_walk_starts_where_the_last_one_ended():
    where, free_at = {}, {}
    for r in run(people=60, days=3):
        if r["type"] == "move":
            if r["who"] in where:
                assert r["path"][0] == where[r["who"]], r
                assert r["t"] >= free_at[r["who"]], r
            steps = sum(abs(a[0] - b[0]) + abs(a[1] - b[1]) for a, b in zip(r["path"], r["path"][1:]))
            where[r["who"]], free_at[r["who"]] = r["path"][-1], r["t"] + steps * 0.25


def test_nobody_stands_in_the_same_place():
    last = {}
    for r in run(people=60):
        if r["type"] == "clock" and r["t"] == 13 * 60:
            break
        if r["type"] == "move":
            last[r["who"]] = r
    cells = [tuple(r["path"][-1]) for r in last.values() if not r.get("hidden")]
    assert len(cells) > 40 and len(cells) == len(set(cells))


def test_everyone_is_in_bed_at_three_in_the_morning():
    records = run(people=100, days=2)
    last = {r["who"]: r for r in records if r["type"] == "move" and r["t"] <= DAY + 180}
    assert all(r.get("hidden") for r in last.values())


def test_nobody_sits_outside_in_the_rain():
    records = run(people=60, days=3)
    assert [r["weather"] for r in records if r["type"] == "day"] == ["clear", "clear", "rain"]
    wet = [r for r in records if r["type"] == "move" and r["t"] >= 2 * DAY and "to" in r]
    out = {r["who"] for r in wet if r["to"] in OUTDOORS and r["doing"] != "weeding"}
    assert wet and not out


def test_every_scripted_line_is_said_near_its_time():
    records = run(days=7)
    script = json.loads((ROOT / "town/data/scenes.json").read_text())["days"]
    said = [r for r in records if r["type"] == "say"]
    assert [r for r in records if r["type"] == "missed"] == []
    assert len(said) == sum(len(day["scenes"]) for day in script)


def test_maya_hears_each_line_once_and_thinks_the_day_over():
    mind = ScriptedMind()
    records = run(days=2, mind=mind)
    assert len(mind.heard) == 6 and len(set(mind.heard)) == 6
    assert mind.nights == 2
    assert mind.rested == 2 * DAY
    replies = [r for r in records if r["type"] == "say" and r["who"] == "Maya"]
    assert len(replies) == 6 and replies[0]["feeling"] == "calm"


def test_a_mind_that_fails_is_written_down_and_the_day_goes_on():
    records = run(mind=ScriptedMind(fails=True))
    assert sum(r["type"] == "problem" for r in records) == 3
    assert records[-1]["type"] == "end"


def test_without_a_mind_nobody_pretends_to_feel():
    records = run()
    assert not any(r["type"] in ("feel", "body", "night") for r in records)
    assert not any(r["type"] == "say" and r["who"] == "Maya" for r in records)


def test_the_real_engine_runs_in_the_town():
    """The real agent, with only the language model scripted."""
    body = '{"energy": 0.2, "arousal": 0.1}'
    reply = '{"meaning": "I matter to her", "feeling": "touched", "reply": "Go on then."}'
    model = FakeModel(*[body, reply] * 3, '{"view": "She notices things."}', '{"view": "She asks good questions."}')
    model.relating = [json.dumps({"changes": [{"who": "Mrs Adeyemi", "kind": "person", "warmth": 0.1, "trust": 0, "tension": 0}]})]
    log = Log()
    simulation = Simulation(log, 25, world=WORLD)
    mind = AllostasisMind.load(MAYA, model, embed, ":memory:", simulation.now)
    simulation.add_mind("Maya", mind)
    simulation.run(1, "test")
    records = log.records()
    assert not [r for r in records if r["type"] == "problem"]
    felt = [r for r in records if r["type"] == "feel"]
    assert [r["about"] for r in felt] == ["Mrs Adeyemi", "Priya", "Mrs Adeyemi"]
    assert felt[0]["changes"][0]["warmth"] == pytest.approx(0.1)
    assert "Monday 20 April, 8:" in model.prompts[1][1]  # the town's clock, not the Mac's
    (night,) = [r for r in records if r["type"] == "night"]
    assert {v["who"] for v in night["views"]} == {"Mrs Adeyemi", "Priya"}
    assert isinstance(mind.agent, Agent)


# The log and the server

def test_the_log_only_goes_forwards():
    log = Log()
    log.write(5, "clock")
    with pytest.raises(ValueError):
        log.write(4, "clock")


def test_a_run_can_be_read_back_even_if_it_was_cut_short(tmp_path):
    path = tmp_path / "log.jsonl"
    log = Log(path)
    Simulation(log, 6, world=WORLD).run(1)
    log.close()
    whole = Log.read(path).records()
    assert whole == log.records()
    path.write_text(path.read_text() + '{"t": 1441, "ty')
    assert Log.read(path).records() == whole


def test_the_server_gives_out_the_view_and_the_log_only():
    log = Log()
    log.write(0, "start", name="é")
    server = make_server(log, 0)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    address = f"http://127.0.0.1:{server.server_port}"
    try:
        answer = json.load(urllib.request.urlopen(f"{address}/log?from=0"))
        assert answer == {"next": 1, "records": [{"t": 0, "type": "start", "name": "é"}]}
        assert json.load(urllib.request.urlopen(f"{address}/log?from=1")) == {"next": 1, "records": []}
        for path in ("/../README.md", "/%2e%2e/README.md", "/log?from=x"):
            with pytest.raises(urllib.error.HTTPError):
                urllib.request.urlopen(address + path)
    finally:
        server.shutdown()
        server.server_close()
