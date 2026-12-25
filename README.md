# Allostasis

Characters that build their feelings the way Lisa Feldman Barrett describes:
from past memories plus the state of a (simulated) body budget. Everything runs
locally. This is Phase 1: one character, in the terminal. Every townsperson will
be a copy of it.

## Run it

You need an Apple silicon Mac and [uv](https://docs.astral.sh/uv/).

Terminal 1, the model (about 20 GB, downloaded the first time; needs a 32 GB Mac):

```sh
uv tool install mlx-lm
mlx_lm.server --model lmstudio-community/Qwen3.6-35B-A3B-MLX-4bit
```

Terminal 2, from this folder:

```sh
uv sync
uv run pytest                              # no model needed
uv run python -m allostasis.speed_test     # how fast is this Mac?
uv run python -m allostasis.chat           # talk to Maya
uv run python -m allostasis.review         # fixed scenes, saved to runs/
```

The review runs the newest scenes. Add `--scenes tuned` for the ones Maya was
tuned on, `--scenes relationships` for people and a cat, or `--scenes all`.

To be somebody in particular, so that a relationship builds up over days:

```sh
uv run python -m allostasis.chat --as Noah
```

Type `/sleep` to end the day and `/people` to see how she feels about everyone.
Add `--no-relationships` to the chat or the review to switch all this off and compare.

To try another model, such as the much smaller 8B, add
`--model Qwen/Qwen3-8B-MLX-4bit` to any of these. The
server downloads and switches to it by itself; no restart needed.

Maya's memories live in `runs/maya.db`. Add `--fresh` to the chat command
to start again from her seed memories.

## How one moment works

1. **Recall** the most similar memories (`memory.py`)
2. **Predict** what this will do to the body, from those memories alone, and start
   adjusting before knowing the answer (`body_budget.py`)
3. **Appraise** what it actually does (first model call) and measure the surprise
4. **Construct**: what does this mean to me, what feeling is that, what do I say
   (second model call)
5. **Remember** the moment and its meaning, so it shapes the next one. If the
   reply gave away a new fact about them, keep that too, so the answer stays the same

`agent.py` runs the loop.

## How relationships work

Maya keeps one record for each person or animal (`relationships.py`): warmth,
trust, tension, and a sentence on how she sees them. Her starting records are in
`characters/maya.json`.

- When someone she knows is involved, she also recalls memories of them, so they
  shape what her body expects.
- After each moment a third model call says what changed. The code caps each step
  at 0.2 and logs it with the memory that caused it.
- At `/sleep` she rewrites the sentence for anyone something happened with. This
  stands in for the full nightly cycle.
- Records are one-way: how Maya sees Noah, not how he sees her.

## What is a guess

The constants at the top of `BodyBudget` and `MIN_SIMILARITY` in `memory.py` are
starting points, not findings. So are `MAX_STEP` in `relationships.py` and
`LINKED_LIMIT` in `memory.py`. Tune them before the experiments, then freeze them.
Recall also slightly favours heavier memories, as set by each memory's `weight`.
