"""Who lives in the town, what they look like and how they spend their days.

Only a character with a mind has feelings. Everyone else is a walk-on: a name, a
job and a routine, so that the streets are busy and the simulation can be tested
at full size before a hundred minds are written.
"""

import json
from dataclasses import dataclass, field
from pathlib import Path

CAST = Path(__file__).parent / "data" / "cast.json"

SKIN = ["#f1cfae", "#e2b48c", "#d09a6c", "#a9713f", "#7d4f33", "#5e3a28"]
HAIR = ["#1f1a22", "#3a2420", "#6b4128", "#8a5a33", "#c08a45", "#a3492c", "#5a5a60"]
GREY = ["#d9d6cf", "#b4b0aa", "#8f8c88"]
CLOTH = ["#b5533c", "#4f7d6b", "#3f6a8c", "#8a4f8f", "#c08f3a", "#5b7a3f", "#9c4a5d", "#3d4f7a", "#c9a27a", "#6a6f78", "#2f7f86", "#a8683c"]
BOTTOM = ["#3d3f55", "#5b4a3c", "#4a4a4f", "#2f4250", "#6b5a48"]
STYLES = ["short", "bob", "long", "bun", "curly", "ponytail", "cap", "bald"]
OUTFITS = ["shirt", "coat", "dress", "dungarees", "jumper"]
HOMES = ["flats", "house1", "house2", "house3", "pub"]

# job, where, hours, what they are doing, how many to start with, works weekends
JOBS = [
    ("baker's assistant", "bakery", "06:10", "14:30", "serving", 1, True),
    ("barista", "cafe", "06:50", "15:30", "making coffee", 2, True),
    ("landlady", "pub", "11:00", "22:50", "behind the bar", 1, True),
    ("bar staff", "pub", "16:40", "22:50", "behind the bar", 1, True),
    ("shopkeeper", "shop", "07:30", "18:00", "minding the shop", 2, True),
    ("teacher", "school", "08:10", "15:50", "teaching", 1, False),
    ("pupil", "school", "08:30", "15:20", "in class", 4, False),
    ("clerk", "townhall", "08:50", "17:00", "at a desk", 2, False),
    ("librarian", "library", "08:50", "17:30", "shelving books", 1, True),
    ("doctor", "surgery", "08:20", "17:40", "seeing patients", 1, False),
    ("nurse", "surgery", "08:00", "17:00", "seeing patients", 1, False),
    ("gardener", "allotment", "07:40", "16:00", "weeding", 1, False),
    ("apprentice mechanic", "workshop", "08:20", "16:50", "patching a tyre", 1, False),
]
# Everyone without one of those jobs.
FREE = ["retired", "student", "writer", "boat owner", "painter", "parent"]
LEISURE = [
    ("square", "in the square"), ("terrace", "at the café tables"), ("canalside", "by the canal"),
    ("park", "in the park"), ("pond", "by the pond"), ("hilltop", "looking at the view"),
    ("shop", "shopping"), ("library", "reading"), ("cafe", "having a coffee"),
    ("bakery", "buying bread"), ("allotment", "at the allotments"),
]
OUTDOORS = {"square", "terrace", "canalside", "park", "pond", "hilltop", "allotment"}


@dataclass
class Person:
    name: str
    job: str
    home: str
    look: dict
    kind: str = "person"
    mind: str | None = None  # the character file, if they have a mind
    child: bool = False
    routine: dict = field(default_factory=dict)  # fixed days, for the named cast

    def public(self):
        """What the log says about them, for the view."""
        return {"name": self.name, "job": self.job, "home": self.home, "kind": self.kind,
                "child": self.child, "look": self.look, "mind": bool(self.mind)}


@dataclass(frozen=True)
class Plan:
    """Go here at this minute of the day, and do this."""

    minute: int
    place: str
    role: str  # "work", "visit" or "home"
    doing: str


def load_cast(total, rng, path=CAST):
    """The named cast, then walk-ons until there are `total` in all."""
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    people = [
        Person(p["name"], p["job"], p["home"], p["look"], p.get("kind", "person"), p.get("mind"),
               routine={"weekday": p["weekday"], "weekend": p["weekend"]})
        for p in data["people"]
    ]
    names = data["walk_on_names"]
    if total > len(people) + len(names):
        raise ValueError(f"There are only names for {len(people) + len(names)} people")
    names = rng.sample(names, len(names))
    # One of each job first, then the rest of the posts, then people without one.
    posts = [job for turn in range(max(j[5] for j in JOBS)) for job in JOBS if job[5] > turn]
    for index in range(max(0, total - len(people))):
        job = posts[index][0] if index < len(posts) else rng.choice(FREE)
        child = job == "pupil"
        people.append(Person(names[index], job, rng.choice(HOMES), _look(rng, job, child), child=child))
    return people[:total]


def _look(rng, job, child):
    old = job == "retired"
    look = {
        "skin": rng.choice(SKIN), "hair": rng.choice(GREY if old else HAIR),
        "style": rng.choice(STYLES[:6] if child else STYLES),
        "top": rng.choice(CLOTH), "bottom": rng.choice(BOTTOM), "outfit": rng.choice(OUTFITS),
    }
    if job in ("baker's assistant", "barista", "landlady", "bar staff", "shopkeeper"):
        look |= {"outfit": "apron", "apron": rng.choice(["#f3ead6", "#4b5d52", "#7a3f38"])}
    if job in ("doctor", "nurse"):
        look |= {"outfit": "coat", "top": "#e9eeec"}
    if not child and rng.random() < 0.2:
        look["glasses"] = True
    if not child and look["style"] in ("short", "cap", "bald") and rng.random() < 0.4:
        look["beard"] = look["hair"]
    return look


def plan_day(person, weekday, rng):
    """One person's day, in order. The same seed always gives the same day."""
    if person.routine:
        fixed = person.routine["weekday" if weekday < 5 else "weekend"]
        first, *middle, last = [
            Plan(minutes(at), place, role, doing) for at, place, role, doing in fixed]
        # A few minutes early or late, as people are.
        middle = [Plan(p.minute + rng.randint(-6, 6), p.place, p.role, p.doing) for p in middle]
        return [first, *middle, last]
    return _walk_on_day(person, weekday, rng)


def _walk_on_day(person, weekday, rng):
    job = next((j for j in JOBS if j[0] == person.job), None)
    working = job and (weekday < 5 or job[6])
    wake = rng.randint(390, 480)
    bed = rng.randint(1180, 1215) if person.child else rng.randint(1270, 1370)
    plans = []
    if working:
        _, place, start, end, doing, _, _ = job
        begin, finish = minutes(start) + rng.randint(-10, 5), minutes(end) + rng.randint(0, 15)
        wake = min(wake, begin - rng.randint(35, 60))
        plans.append(Plan(begin, place, "work" if not person.child else "visit", doing))
        # A lunch break for anyone there all day, but not everyone at once.
        if finish - begin > 420:
            lunch = rng.randint(705, 800)
            where, what = rng.choice(LEISURE[:4])
            plans += [Plan(lunch, where, "visit", what),
                      Plan(lunch + rng.randint(35, 50), place, plans[0].role, doing)]
        bed = max(bed, finish + 15)
        free_from = finish
    else:
        free_from = wake + rng.randint(40, 90)
    plans.insert(0, Plan(wake, person.home, "visit", "having breakfast"))
    evening = bed - rng.randint(60, 120)
    now = free_from
    while now < evening:
        where, what = rng.choice(LEISURE)
        if now > minutes("18:00") and not person.child:
            where, what = rng.choice([("pub", "at the pub"), ("park", "in the park"), ("canalside", "by the canal")])
        if where in ("shop", "library", "bakery", "cafe") and now > minutes("17:00"):
            where, what = "square", "in the square"
        plans.append(Plan(now, where, "visit", what))
        now += rng.randint(35, 110)
    if plans[-1].minute < evening < bed:
        plans.append(Plan(evening, person.home, "visit", "at home"))
    plans.append(Plan(bed, person.home, "home", "asleep"))
    return plans


def keep_dry(plan, person, rng):
    """The same plan on a wet day: nobody sits outside in the rain."""
    if plan.role != "visit" or plan.place not in OUTDOORS:
        return plan
    if person.kind == "animal" or person.mind or rng.random() < 0.4:
        return Plan(plan.minute, person.home, "visit", "keeping dry")
    late = plan.minute >= minutes("17:00") and not person.child
    return Plan(plan.minute, "pub" if late else rng.choice(["cafe", "library"]), "visit", "keeping dry")


def minutes(clock):
    """"08:30" as minutes after midnight."""
    hours, mins = clock.split(":")
    return int(hours) * 60 + int(mins)

