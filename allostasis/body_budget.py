"""The body budget: a stand-in for the body the model does not have.

Two values are stored:
  energy   -1 (deep in debt) to 1 (well in credit)
  arousal   0 (calm) to 1 (highly activated)
Valence (feels bad / feels good) is always worked out from those two.

Changes are added on an unlimited hidden scale and squashed into those ranges, so
each extra jolt counts for less and nothing gets stuck at its maximum.

Every constant here is a starting guess, not a finding. Expect to tune them.
"""

import math
from dataclasses import dataclass


def clamp(value, low, high):
    return max(low, min(high, value))


@dataclass(frozen=True)
class Impact:
    """What an event does to the body. Both values run from -1 to 1."""

    energy: float = 0.0
    arousal: float = 0.0

    def scaled(self, factor):
        return Impact(self.energy * factor, self.arousal * factor)

    def minus(self, other):
        return Impact(self.energy - other.energy, self.arousal - other.arousal)


class BodyBudget:
    BASE_ENERGY = 0.2
    BASE_AROUSAL = 0.3
    AROUSAL_GAIN = 3.0  # how strongly impacts move arousal on the hidden scale
    ANTICIPATION = 0.5  # share of an expected impact that is felt in advance
    SURPRISE_AROUSAL = 0.3  # extra arousal when a prediction is badly wrong
    ENERGY_HALF_LIFE_HOURS = 3.0  # time to drift halfway back to baseline
    AROUSAL_HALF_LIFE_HOURS = 0.5  # a racing heart settles sooner than exhaustion

    def __init__(self, energy=BASE_ENERGY, arousal=BASE_AROUSAL):
        self._energy = math.atanh(energy)
        self._arousal = math.log(arousal / (1 - arousal))
        self._expected = None
        self._prepared = Impact()

    @property
    def energy(self):
        return math.tanh(self._energy)

    @property
    def arousal(self):
        return 1 / (1 + math.exp(-self._arousal))

    @property
    def valence(self):
        """Credit feels good and debt feels bad; arousal turns up the volume."""
        return self.energy * (0.5 + 0.5 * self.arousal)

    def expect(self, impact):
        """Allostasis: start adjusting before the event arrives."""
        if self._expected is not None:
            self.cancel_expectation()
        self._expected = impact
        self._prepared = impact.scaled(self.ANTICIPATION)
        self._change(self._prepared)

    def feel(self, actual):
        """The event arrives. Returns surprise, from 0 to 1."""
        surprise = 0.0
        if self._expected is not None:
            error = actual.minus(self._expected)
            surprise = clamp((abs(error.energy) + abs(error.arousal)) / 2, 0, 1)
        self._change(actual.minus(self._prepared))
        self._change(Impact(arousal=surprise * self.SURPRISE_AROUSAL))
        self._expected, self._prepared = None, Impact()
        return surprise

    def cancel_expectation(self):
        """The expected event never came.

        Energy banked on good news is taken back (disappointment). Energy
        spent on worry is not refunded. Arousal fades by itself.
        """
        if self._prepared.energy > 0:
            self._change(Impact(energy=-self._prepared.energy))
        self._expected, self._prepared = None, Impact()

    def rest(self, hours):
        """Drift back towards baseline as time passes."""
        base = BodyBudget()
        keep_energy = 0.5 ** (hours / self.ENERGY_HALF_LIFE_HOURS)
        keep_arousal = 0.5 ** (hours / self.AROUSAL_HALF_LIFE_HOURS)
        self._energy = base._energy + (self._energy - base._energy) * keep_energy
        self._arousal = base._arousal + (self._arousal - base._arousal) * keep_arousal

    def snapshot(self):
        return {
            "energy": round(self.energy, 3),
            "arousal": round(self.arousal, 3),
            "valence": round(self.valence, 3),
        }

    def describe(self):
        """Bodily sensations for the prompt, never feelings.

        Naming the feeling is the model's job. If a feeling word appears here,
        a small model just copies it.
        """
        energy = (
            "heavy limbs, everything takes effort" if self.energy < -0.3
            else "slightly heavy" if self.energy < 0
            else "neither heavy nor light" if self.energy < 0.4
            else "light on your feet"
        )
        arousal = (
            "slow, even heartbeat" if self.arousal < 0.35
            else "heartbeat a little quick" if self.arousal < 0.6
            else "heart beating fast, hard to keep still"
        )
        valence = (
            "unpleasant" if self.valence < -0.1 else "pleasant" if self.valence > 0.2
            else "neither pleasant nor unpleasant"
        )
        return f"{energy}; {arousal}; the overall sensation is {valence}"

    def _change(self, impact):
        self._energy += impact.energy
        self._arousal += impact.arousal * self.AROUSAL_GAIN
