// Turns the run log into "where is everybody at time t?". No drawing here, and
// no guessing: if the log doesn't say it, the view doesn't show it.

export class Playback {
  constructor() {
    this.start = null; // the log's first record
    this.moves = new Map(); // name -> their moves, in order
    this.says = [];
    this.feels = [];
    this.feelings = new Map(); // the same, by name
    this.bodies = new Map(); // name -> body budget records, in order
    this.nights = [];
    this.troubles = []; // missed conversations and minds that could not answer
    this.days = [];
    this.seen = new Map(); // name -> how they see people, as it changes
    this.frontier = 0; // how far the run has got
    this.ended = false;
  }

  add(records) {
    for (const record of records) {
      this.frontier = Math.max(this.frontier, record.t);
      switch (record.type) {
        case 'start': this.start = record; break;
        case 'day': this.days.push(record); break;
        case 'move': push(this.moves, record.who, record); break;
        case 'say': this.says.push(record); break;
        case 'feel':
          this.feels.push(record);
          push(this.feelings, record.who, record);
          push(this.bodies, record.who, record);
          push(this.seen, record.who, record);
          break;
        case 'body':
          push(this.bodies, record.who, record);
          if (record.people) push(this.seen, record.who, record);
          break;
        case 'night':
          this.nights.push(record);
          push(this.seen, record.who, record);
          break;
        case 'missed':
        case 'problem': this.troubles.push(record); break;
        case 'end': this.ended = true; break;
        default: // "clock" only moves the frontier
      }
    }
  }

  /** Where someone is, which way they face and what they are doing. */
  personAt(name, t) {
    const move = latest(this.moves.get(name) ?? [], t);
    if (!move) return null;
    const steps = Math.max(0, (t - move.t) / this.start.pace);
    const { x, z, facing, arrived } = along(move.path, steps);
    return {
      x, z, arrived, steps, doing: move.doing, to: move.to,
      facing: arrived ? move.face : facing,
      sitting: arrived && Boolean(move.sit),
      hidden: arrived && Boolean(move.hidden),
    };
  }

  dayAt(t) {
    return latest(this.days, t);
  }

  bodyAt(name, t) {
    return latest(this.bodies.get(name) ?? [], t)?.body ?? null;
  }

  peopleSeenBy(name, t) {
    return latest(this.seen.get(name) ?? [], t)?.people ?? [];
  }

  feelingOf(name, t) {
    return latest(this.feelings.get(name) ?? [], t);
  }

  /** Conversations as pairs: what was said, and the answer if there was one. */
  exchanges(t) {
    const pairs = [];
    for (const say of this.says) {
      if (say.t > t) break;
      const last = pairs.at(-1);
      if (last && !last.answer && last.line.t === say.t && last.line.to === say.who && last.line.who === say.to) {
        last.answer = say;
        last.felt = this.feels.find((feel) => feel.t === say.t && feel.who === say.who);
      } else pairs.push({ line: say, answer: null, felt: null });
    }
    return pairs;
  }

  /** Everything said after one moment and up to another. */
  saidBetween(from, to) {
    return this.says.slice(after(this.says, from), after(this.says, to));
  }
}

function push(map, key, record) {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(record);
}

/** How many records happened at or before t. They are always in order. */
export function after(records, t) {
  let low = 0, high = records.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (records[middle].t <= t) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function latest(records, t) {
  return records[after(records, t) - 1] ?? null;
}

/** The point some number of cells along a path with corners. */
export function along(path, steps) {
  let left = steps;
  let facing = 's';
  for (let i = 1; i < path.length; i++) {
    const [x0, z0] = path[i - 1], [x1, z1] = path[i];
    const length = Math.abs(x1 - x0) + Math.abs(z1 - z0);
    facing = x1 > x0 ? 'e' : x1 < x0 ? 'w' : z1 > z0 ? 's' : 'n';
    if (left < length) {
      const part = left / length;
      return { x: x0 + (x1 - x0) * part, z: z0 + (z1 - z0) * part, facing, arrived: false };
    }
    left -= length;
  }
  const [x, z] = path.at(-1);
  return { x, z, facing, arrived: true };
}

/** 505 as "08:25". */
export function clock(t) {
  const minute = Math.floor(t) % 1440;
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}
