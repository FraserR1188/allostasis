"""The run log: one JSON record per line, in the order things happened.

It is the only thing the view, the dashboard and any later analysis read, so a
run can be watched live, watched again, or measured, from the same file. `t` is
minutes since midnight at the start of day 1.

    start    the cast, the map, the seed and the settings
    day      a new day: its date and weather
    move     who walks where, by which corners, and what they do there
    say      who said what to whom
    feel     what it did to a mind: feeling, body, memories, relationships
    body     a mind's body budget, as it changes over time
    night    how a mind sees people after thinking the day over
    missed   a planned conversation that did not happen, and why
    problem  a mind that could not answer
    clock    nothing new, but the run has got this far
    end      the run finished
"""

import json
import threading
from pathlib import Path


class Log:
    def __init__(self, path=None):
        self.lines = []
        self._file = None
        self._lock = threading.Lock()
        self._last = 0
        if path:
            Path(path).parent.mkdir(parents=True, exist_ok=True)
            self._file = open(path, "w", encoding="utf-8")

    def write(self, t, kind, **record):
        if t < self._last:
            raise ValueError(f"The log can't go back in time: {t} after {self._last}")
        self._last = t
        line = json.dumps({"t": t, "type": kind, **record}, ensure_ascii=False)
        with self._lock:
            self.lines.append(line)
            if self._file:
                self._file.write(line + "\n")
                self._file.flush()

    def since(self, index):
        with self._lock:
            return self.lines[index:]

    def records(self):
        return [json.loads(line) for line in self.since(0)]

    def close(self):
        if self._file:
            self._file.close()
            self._file = None

    @classmethod
    def read(cls, path):
        """An old run, to watch again. Nothing is written to it."""
        log = cls()
        text = Path(path).read_text(encoding="utf-8")
        whole = text[: text.rfind("\n") + 1]  # a run that was stopped may end mid-line
        log.lines = [line for line in whole.split("\n") if line]
        if not log.lines or json.loads(log.lines[0]).get("type") != "start":
            raise ValueError(f"{path} is not a town log")
        return log
