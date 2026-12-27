# Allostasis

Characters that build their feelings the way Lisa Feldman Barrett describes:
from past memories plus the state of a (simulated) body budget. Everything runs
locally.

| Folder | What it is |
| --- | --- |
| `allostasis/` | The engine: one character's memories, body budget and relationships. It never uses the other folders, so you can lift it out for your own project. |
| `town/` | The simulation: the map, the clock, the people and their days. |
| `view/` | Heronbridge, the HD-2D town, in your browser. It only draws what the simulation wrote down. |
| `characters/` | Characters with minds. So far, Maya. |
| `study/` | The experiments: the interview and Noah's seven-day test. |

## Run the town

Nothing extra to install, and no model needed:

```sh
uv run python -m town
```

Your browser opens the town at http://127.0.0.1:8765. Everyone except Maya is a
walk-on: they have a job and a routine but no feelings. To give Maya her mind,
start the model in one terminal (see below) and run this in another:

```sh
uv run python -m town --mind qwen
```

| Option | What it does |
| --- | --- |
| `--people 100` | How many characters, 40 if you don't say |
| `--days 14` | How many days, 1 if you don't say |
| `--seed 2` | A different set of walk-ons and routines. The same seed always gives the same ones. |
| `--no-view` | Run and save without the browser |
| `--replay runs/town/<run>` | Watch a saved run again |
| `--no-relationships` | Switch Maya's relationships off, to compare |

In the town: drag or use the arrow keys to look around, scroll to zoom, click a
person to follow them, click a house to look inside. Space pauses, `O` opens every
house, `N` opens the notebook, `H` hides the panels, `B` turns the blur off.

The view sharpens or softens its picture to keep the movement smooth. The Town
page of the notebook shows how many pictures a second your computer is drawing.

### How the town works

The simulation writes everything to `runs/town/<run>/log.jsonl`:
who went where, who said what, what Maya felt and which memories came back. The
view reads that log and nothing else, so graphics can't affect a result, and any
run can be replayed. The kinds of record are listed at the top of `town/log.py`.

- `town/data/map.json` is the map. The simulation walks on it and the view draws it.
- `town/data/cast.json` has the named people. Walk-ons are made up from the seed.
- `town/data/scenes.json` has the lines people say to Maya. She hasn't been tuned
  on them, so if you change her because of one, stop using it as a test.
- `town/minds.py` is the only file that touches the engine.

Each run gives Maya a fresh memory in its own folder. `runs/maya.db`, the one the
chat uses, is never touched. Two walk-ons don't talk to each other yet: only
someone with a mind can answer.

Three.js, which draws the town, is in `view/vendor/` under its own MIT licence.

## Talk to Maya in the terminal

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
tuned on, `--scenes relationships` for the people and the cat she was tuned on,
`--scenes fresh` for relationships she has not been tuned on, or `--scenes all`.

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

## Run Noah's seven-day test

It asks whether Maya's view of somebody changes because of what happened, and
whether the relationship record is what makes the difference. With the model
running in Terminal 1, in Terminal 2:

```sh
caffeinate -i uv run python -m study
```

`caffeinate -i` keeps the Mac awake. She lives the same week in three versions:
Noah lets her down twice, the same with the record switched off, and Noah keeps his
word. Each is repeated three times. Add `--repeats 1` for a shorter first look.
Finished weeks are saved, so Ctrl+C is safe: it prints the command to carry on.

In `runs/study/<run>/`:

- `blind.md`: day 7 answers, without saying which had the record switched on. Read and
  score this first.
- `report.md`: whether the predictions held, the numbers, and every interview.
- `key.json`: which answers were which.

The week is in `study/data/noah_week.json` and the 35 questions are in
`study/data/interview.json`. Both were frozen before the first run. Changing Maya
because of what they show uses them up as a test, so write new ones after that.
Being interviewed changes nothing: no memory is saved and her body doesn't move.

## How one moment works

1. **Recall** the most similar memories (`memory.py`). The search compares wording,
   so each seed memory has `about` lines in the character file saying what it is
   really about. They only help to find it; the model never sees them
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
- After each moment a third model call says what the person did and what that
  changes. The code caps each step at 0.2 and logs it with the memory that caused it.
- The prompt says that being let down lowers trust, even when Maya is kind about
  it, and that small talk changes nothing. That is an assumption built in, not
  something she works out, so say so in any write-up.
- At `/sleep` she rewrites the sentence for anyone something happened with. This
  stands in for the full nightly cycle.
- A new conversation starts when somebody else speaks or an hour has passed. Before
  that, what was said lately stays in view, whatever she remembers.
- Records are one-way: how Maya sees Noah, not how he sees her.

## What is a guess

The constants at the top of `BodyBudget` and the two similarity limits in `memory.py` are
starting points, not findings. So are `MAX_STEP` in `relationships.py` and
`LINKED_LIMIT` in `memory.py`. Tune them before the experiments, then freeze them.
Recall also slightly favours heavier memories, as set by each memory's `weight`.
The `about` lines are written by hand, so they are a choice too: declare them, and
don't write them from the scenes used in the experiments.
