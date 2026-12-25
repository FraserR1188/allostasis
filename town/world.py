"""The map: what is where, and how to walk from one place to another.

The map is a grid of cells about a metre and a half wide. x runs left to right,
z runs from the hill at the back to the park at the front. Everything here is
worked out from data/map.json, which the view draws from too.
"""

import heapq
import json
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

MAP = Path(__file__).parent / "data" / "map.json"

# You can walk onto these; everything else fills its cell.
WALKABLE_PROPS = {"bench", "chair", "stairs"}
ROADS = {"slabs", "cobbles", "plaza", "path"}


@dataclass(frozen=True)
class Spot:
    """Somewhere a person can stand or sit."""

    cell: tuple[int, int]
    facing: str = "s"
    sitting: bool = False


@dataclass
class Place:
    id: str
    name: str
    work: list[Spot]
    visit: list[Spot]
    home: tuple[int, int] | None = None  # the stairs up to the bedrooms


class World:
    def __init__(self, path=MAP):
        self.data = json.loads(Path(path).read_text(encoding="utf-8"))
        self.width, self.depth = self.data["width"], self.data["depth"]
        self._inside = {}  # cell -> building id
        self._doors = {}  # the cell just inside a door -> the cell just outside
        self._blocked = set()
        self._road = set()
        self.places = {}
        self._read_ground()
        self._read_buildings()
        for place in self.data["places"]:
            self.places[place["id"]] = Place(
                place["id"], place["name"],
                [_spot(s) for s in place.get("work", ())], [_spot(s) for s in place["visit"]])
        for kind, x, z, *size in self.data["props"]:
            self._block(kind, x, z, *size)
        # Which way you walk never changes, so remember every route.
        self.route = lru_cache(maxsize=None)(self._route)

    def _read_ground(self):
        for area in self.data["ground"]:
            if area["kind"] in ROADS:
                self._road.update(_cells(area))
        canal, pond = self.data["canal"], self.data["pond"]
        bridges = {x for b in canal["bridges"] for x in range(b["x"], b["x"] + b["w"])}
        self._blocked.update(
            (x, z) for x in range(self.width) if x not in bridges
            for z in range(canal["z"], canal["z"] + canal["d"]))
        self._blocked.update(_cells(pond))
        self._stairs = {cell: stair for stair in self.data["terrace"]["stairs"] for cell in _cells(stair)}

    def _read_buildings(self):
        for building in self.data["buildings"]:
            x0, z0 = building["x"], building["z"]
            for cell in _cells(building):
                self._inside[cell] = building["id"]
            front = z0 + building["d"] - 1
            self._doors[x0 + building["door"], front] = (x0 + building["door"], front + 1)
            for kind, x, z in building["furniture"]:
                self._block(kind, x0 + x, z0 + z)
            home = building.get("home")
            self.places[building["id"]] = Place(
                building["id"], building["name"],
                [_spot(s, x0, z0) for s in building.get("work", ())],
                [_spot(s, x0, z0) for s in building["visit"]],
                (x0 + home[0], z0 + home[1]) if home else None)

    def _block(self, kind, x, z, w=1, d=1):
        if kind not in WALKABLE_PROPS:
            self._blocked.update(_cells({"x": x, "z": z, "w": w, "d": d}))

    def height(self, cell):
        """How high the middle of a cell is: the back of the town is on a hill."""
        terrace = self.data["terrace"]
        stair = self._stairs.get(cell)
        if stair:
            return terrace["rise"] * (stair["z"] + stair["d"] - cell[1] - 0.5) / stair["d"]
        return terrace["rise"] if cell[1] < terrace["z"] else 0

    def walkable(self, cell):
        x, z = cell
        return 0 <= x < self.width and 0 <= z < self.depth and cell not in self._blocked

    def building_at(self, cell):
        return self._inside.get(cell)

    def neighbours(self, cell):
        x, z = cell
        for near in ((x + 1, z), (x - 1, z), (x, z + 1), (x, z - 1)):
            if self.walkable(near) and self._can_step(cell, near):
                yield near

    def _can_step(self, a, b):
        if self._inside.get(a) != self._inside.get(b):  # only through a door
            return self._doors.get(a) == b or self._doors.get(b) == a
        if a[1] == b[1]:  # no stepping sideways off the stairs
            return self.height(a) == self.height(b)
        return abs(self.height(a) - self.height(b)) < 1

    def _route(self, start, goal):
        """The easiest walk as a list of cells, both ends included.

        People keep to the paths: a step on grass counts as three.
        """
        queue, came_from, cost = [(0, start)], {start: None}, {start: 0}
        while queue:
            _, cell = heapq.heappop(queue)
            if cell == goal:
                break
            for near in self.neighbours(cell):
                easy = near in self._road or near in self._inside or near in self._stairs
                new = cost[cell] + (1 if easy or near[1] in self._bridge_rows else 3)
                if new < cost.get(near, float("inf")):
                    cost[near], came_from[near] = new, cell
                    guess = abs(near[0] - goal[0]) + abs(near[1] - goal[1])
                    heapq.heappush(queue, (new + guess, near))
        if goal not in came_from:
            raise ValueError(f"No way to walk from {start} to {goal}")
        cells = [goal]
        while cells[-1] != start:
            cells.append(came_from[cells[-1]])
        return tuple(reversed(cells))

    @property
    def _bridge_rows(self):
        canal = self.data["canal"]
        return range(canal["z"], canal["z"] + canal["d"])

    def nearest_free(self, cell, taken):
        """The closest cell in the same room, or outdoors, that nobody is using.

        Outdoors there is space, so people leave a gap around each other.
        """
        doorways = set(self._doors) | set(self._doors.values())
        seen, queue = {cell}, [cell]
        for here in queue:  # grows as it goes: a plain breadth-first search
            x, z = here
            crowded = here not in self._inside and taken & {
                (x + 1, z), (x - 1, z), (x, z + 1), (x, z - 1)}
            if here not in taken and here not in doorways and not crowded:
                return here
            for near in self.neighbours(here):
                if near not in seen and self._inside.get(near) == self._inside.get(cell):
                    seen.add(near)
                    queue.append(near)
        return cell  # packed solid: share


def corners(cells):
    """Only the cells where a walk turns, which is all the view needs."""
    kept = [cells[0]]
    for before, here, after in zip(cells, cells[1:], cells[2:]):
        if (here[0] - before[0], here[1] - before[1]) != (after[0] - here[0], after[1] - here[1]):
            kept.append(here)
    if len(cells) > 1:
        kept.append(cells[-1])
    return [list(cell) for cell in kept]


def _cells(area):
    return [(x, z) for x in range(area["x"], area["x"] + area["w"])
            for z in range(area["z"], area["z"] + area["d"])]


def _spot(entry, x0=0, z0=0):
    x, z, facing, *pose = entry
    return Spot((x0 + x, z0 + z), facing, pose == ["sit"])
