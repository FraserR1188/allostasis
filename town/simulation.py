"""The town, minute by minute.

Each minute everyone checks their plan, sets off, arrives, or talks. What happens
depends only on the map, the cast, the scenes, the seed and the minds, never on
the view. With the same seed and no minds, two runs are identical.
"""

import json
import math
import random
from datetime import date, datetime, time, timedelta
from pathlib import Path

from .minds import MindError
from .people import LEISURE, OUTDOORS, keep_dry, load_cast, minutes, plan_day
from .world import Spot, World, corners

SCENES = Path(__file__).parent / "data" / "scenes.json"

DAY = 24 * 60
PACE = 0.25  # minutes to cross one cell, a relaxed walk
TALK_MINUTES = 3  # how long one exchange keeps both people busy
PATIENCE = 45  # how long somebody waits for a chance to say their line
BODY_EVERY = 10  # how often a mind's body is moved on and logged
START = date(2026, 4, 20)  # a Monday in spring


class Walker:
    """Where one person is and what they are up to."""

    def __init__(self, person):
        self.person = person
        self.cell = None
        self.place = None  # the id of where they are, None while walking
        self.going_to = person.home
        self.current_role = "home"
        self.facing, self.sitting = "s", False
        self.arrives = None
        self.doing = "asleep"
        self.asleep = True
        self.busy_until = 0
        self.plans = []
        self.current = None  # the plan they are following
        self.errand = None  # the scene they have gone to say


class Scene:
    def __init__(self, minute, speaker, listener, line):
        self.minute, self.speaker, self.listener, self.line = minute, speaker, listener, line


class Simulation:
    def __init__(self, log, people=25, seed=1, start=START, world=None, scenes=SCENES):
        self.log = log
        self.seed = seed
        self.start = start
        self.world = world or World()
        self.minds = {}
        self.minute = 0
        rng = random.Random(f"{seed}/cast")
        self.walkers = {p.name: Walker(p) for p in load_cast(people, rng)}
        self._scene_days = json.loads(Path(scenes).read_text(encoding="utf-8"))["days"] if scenes else []
        self._scenes = []
        self._taken = {}  # cell -> name
        self._weather = "clear"

    def now(self):
        """The date and time in the town. Minds use this as their clock."""
        return datetime.combine(self.start, time()) + timedelta(minutes=self.minute)

    def add_mind(self, name, mind):
        self.minds[name] = mind

    def run(self, days=1, mind_kind="none"):
        self.log.write(
            0, "start", version=1, seed=self.seed, days=days, start=self.start.isoformat(),
            mind=mind_kind, map=self.world.data, pace=PACE,
            cast=[{**w.person.public(), "awake": w.person.name in self.minds} for w in self.walkers.values()],
        )
        for walker in self.walkers.values():
            walker.cell = self.world.places[walker.person.home].home
            self._log_move(walker, [walker.cell], walker.cell, "s", False, hidden=True)
        for name, mind in self.minds.items():
            self.log.write(0, "body", who=name, body=mind.body(), people=mind.people())
        for self.minute in range(days * DAY):
            if self.minute % DAY == 0:
                self._new_day(self.minute // DAY)
            self._step()
        self.minute = days * DAY
        self.log.write(self.minute, "end")

    # One day

    def _new_day(self, day):
        today = self.now()
        script = self._scene_days[day] if day < len(self._scene_days) else {}
        weather = script.get("weather") or random.Random(f"{self.seed}/weather/{day}").choice(
            ["clear", "clear", "clear", "rain"])
        self._weather = weather
        self.log.write(self.minute, "day", day=day + 1, date=today.date().isoformat(), weather=weather)
        for walker in self.walkers.values():
            rng = random.Random(f"{self.seed}/{walker.person.name}/{day}")
            # Keep what is left of last night, so a late one still gets to bed.
            plans = plan_day(walker.person, today.weekday(), rng)
            if weather == "rain":
                plans = [keep_dry(plan, walker.person, rng) for plan in plans]
            walker.plans += [(self.minute + plan.minute, plan) for plan in plans]
        for at, speaker, listener, line in script.get("scenes", ()):
            if speaker in self.walkers and listener in self.walkers:
                self._scenes.append(Scene(self.minute + minutes(at), speaker, listener, line))

    def _step(self):
        for walker in self.walkers.values():
            if walker.arrives is not None and self.minute >= walker.arrives:
                self._arrive(walker)
        if self.minute % BODY_EVERY == 0:
            self._pass_time()
        self._start_scenes()
        for walker in self.walkers.values():
            self._follow_plan(walker)
        if self.minute % BODY_EVERY == 0:
            self.log.write(self.minute, "clock")

    def _pass_time(self):
        for name, mind in self.minds.items():
            before = mind.body()
            mind.pass_time(BODY_EVERY)
            after = mind.body()
            if after != before:
                self.log.write(self.minute, "body", who=name, body=after)

    def _follow_plan(self, walker):
        if walker.arrives is not None or walker.errand or self.minute < walker.busy_until:
            return
        due = [plan for at, plan in walker.plans if at <= self.minute]
        if due:
            # If they are behind, skip to what they should be doing by now.
            walker.plans = walker.plans[len(due):]
            walker.current = due[-1]
        elif walker.current is None or walker.place is not None:
            return
        self._go(walker, walker.current.place, walker.current.role, walker.current.doing)

    # Walking

    def _go(self, walker, place_id, role, doing):
        place_id, doing = self._somewhere_quieter(walker, place_id, role, doing)
        place = self.world.places[place_id]
        if role == "home":
            spot = Spot(place.home)
        elif walker.place == place_id and walker.current_role == role and not walker.asleep:
            walker.doing = doing  # already there: just carry on
            self._log_move(walker, [walker.cell], walker.cell, walker.facing, walker.sitting)
            return
        else:
            spot = self._choose_spot(walker, place.work if role == "work" and place.work else place.visit)
        self._set_off(walker, place_id, role, spot, doing)

    def _somewhere_quieter(self, walker, place_id, role, doing):
        """Walk-ons don't squeeze into a full café. They try somewhere else."""
        options = dict(LEISURE)
        if role != "visit" or walker.person.routine or place_id not in options or walker.place == place_id:
            return place_id, doing

        def full(place):
            return all(spot.cell in self._taken for spot in self.world.places[place].visit)

        if not full(place_id):
            return place_id, doing
        indoors = place_id not in OUTDOORS and self._weather == "rain"
        free = [p for p in options if not full(p) and (p not in OUTDOORS if indoors else p in OUTDOORS)]
        if not free:
            return place_id, doing
        choice = random.Random(f"{self.seed}/{walker.person.name}/{self.minute}").choice(free)
        return choice, options[choice]

    def _choose_spot(self, walker, spots):
        """A free spot, or somewhere to stand nearby if they are all taken."""
        rng = random.Random(f"{self.seed}/{walker.person.name}/{self.minute}")
        order = spots if walker.person.mind else rng.sample(spots, len(spots))
        mine = {cell for cell, name in self._taken.items() if name == walker.person.name}
        taken = set(self._taken) - mine
        for spot in order:
            if spot.cell not in taken and not (spot.sitting and walker.person.kind == "animal"):
                return spot
        cell = self.world.nearest_free(order[0].cell, taken | {spot.cell for spot in spots})
        return Spot(cell, rng.choice("sew"))

    def _set_off(self, walker, place_id, role, spot, doing):
        self._taken = {c: n for c, n in self._taken.items() if n != walker.person.name}
        if role != "home":  # upstairs there is room for everybody
            self._taken[spot.cell] = walker.person.name
        route = self.world.route(walker.cell, spot.cell)
        walker.place, walker.going_to = None, place_id
        walker.current_role = role
        walker.facing, walker.sitting = spot.facing, spot.sitting
        walker.doing, walker.asleep = doing, False
        self._log_move(walker, corners(route), spot.cell, spot.facing, spot.sitting,
                       hidden=role == "home", to=place_id)
        walker.cell = spot.cell
        walker.arrives = self.minute + max(1, math.ceil((len(route) - 1) * PACE))

    def _log_move(self, walker, path, cell, facing, sitting, hidden=False, to=None):
        record = {"who": walker.person.name, "path": [list(c) for c in path], "face": facing, "doing": walker.doing}
        if sitting:
            record["sit"] = True
        if hidden:  # upstairs, out of sight, once they get there
            record["hidden"] = True
        if to:
            record["to"] = to
        self.log.write(self.minute, "move", **record)

    def _arrive(self, walker):
        walker.arrives = None
        walker.place = walker.going_to
        name = walker.person.name
        if walker.current_role == "home":
            walker.asleep = True
            if name in self.minds:
                self._reflect(name)
        if walker.errand:
            self._try_to_talk(walker)

    # Talking

    def _start_scenes(self):
        for scene in list(self._scenes):
            if self.minute < scene.minute:
                continue
            speaker, listener = self.walkers[scene.speaker], self.walkers[scene.listener]
            if self.minute > scene.minute + PATIENCE:
                self._give_up(scene, "they never had the chance")
            elif (listener.place is None or listener.errand or listener.asleep or speaker.asleep
                    or speaker.arrives is not None or speaker.errand
                    or self.minute < max(speaker.busy_until, listener.busy_until)):
                continue  # try again next minute
            else:
                self._scenes.remove(scene)
                speaker.errand = scene
                place = self.world.places[listener.place]
                spot = self._choose_spot(speaker, sorted(
                    (s for s in place.visit if s.cell != listener.cell),
                    key=lambda s: math.dist(s.cell, listener.cell))[:3])
                self._set_off(speaker, listener.place, "visit", spot, f"looking for {scene.listener}")
                # Nobody walks off when they can see somebody coming over.
                listener.busy_until = speaker.arrives + 1

    def _give_up(self, scene, why):
        self._scenes.remove(scene)
        self.log.write(self.minute, "missed", who=scene.speaker, to=scene.listener, text=scene.line, why=why)

    def _try_to_talk(self, speaker):
        scene, speaker.errand = speaker.errand, None
        listener = self.walkers[scene.listener]
        # Whatever happens, afterwards they go back to their own day.
        speaker.place = None
        if listener.place != speaker.going_to or listener.asleep:
            self.log.write(self.minute, "missed", who=scene.speaker, to=scene.listener,
                           text=scene.line, why=f"{scene.listener} had gone")
            return
        speaker.busy_until = listener.busy_until = self.minute + TALK_MINUTES
        self.log.write(self.minute, "say", who=scene.speaker, to=scene.listener, text=scene.line)
        mind = self.minds.get(scene.listener)
        if not mind:
            return
        try:
            felt = mind.hear(scene.line, scene.speaker)
        except MindError as error:
            self.log.write(self.minute, "problem", who=scene.listener, text=str(error))
            return
        reply = felt.pop("reply")
        self.log.write(self.minute, "feel", who=scene.listener, about=scene.speaker, **felt)
        self.log.write(self.minute, "say", who=scene.listener, to=scene.speaker, text=reply, feeling=felt["feeling"])

    def _reflect(self, name):
        mind = self.minds[name]
        try:
            views = mind.sleep()
        except MindError as error:
            self.log.write(self.minute, "problem", who=name, text=str(error))
            return
        self.log.write(self.minute, "night", who=name, views=views, people=mind.people())
