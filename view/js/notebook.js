// The panels: the clock, the conversation box, the timeline and the notebook.
// Names, lines and memories come from the log and are only ever set as text.

import { clock, latest } from './playback.js';
import { paintPortrait } from './sprites.js';
import { paintWeather } from './textures.js';

const $ = (id) => document.getElementById(id);

/** make('p.soft', 'text', child, ...) */
export function make(what, ...inside) {
  const [tag, ...classes] = what.split('.');
  const element = document.createElement(tag);
  element.className = classes.join(' ');
  element.append(...inside.filter((part) => part !== null && part !== undefined));
  return element;
}

const signed = (n) => `${n < 0 ? '−' : n > 0 ? '+' : ''}${Math.abs(n).toFixed(2)}`;

export class Notebook {
  constructor(playback, crowd, actions) {
    Object.assign(this, { playback, crowd, actions });
    this.page = 'person';
    this.subject = null;
    this.shown = ''; // what is on the page now, so it is only redrawn when it changes
    this.portraits = new Map();
    for (const name of ['person', 'talk', 'town']) {
      $(`tab-${name}`).onclick = () => this.turnTo(name);
    }
  }

  get isOpen() {
    return !$('notebook').hidden;
  }

  toggle(open = !this.isOpen) {
    $('notebook').hidden = !open;
    $('notes').setAttribute('aria-pressed', open);
    document.body.classList.toggle('reading', open);
    this.shown = '';
  }

  turnTo(page, subject = this.subject) {
    this.page = page;
    this.subject = subject;
    this.shown = '';
    $('page').scrollTop = 0;
  }

  portrait(name) {
    if (!this.portraits.has(name)) {
      const person = this.crowd.people.get(name);
      this.portraits.set(name, paintPortrait(person.sheet, person.look));
    }
    return this.portraits.get(name);
  }

  _portraitCopy(name) {
    const copy = document.createElement('canvas');
    copy.width = copy.height = 20;
    copy.getContext('2d').drawImage(this.portrait(name), 0, 0);
    return copy;
  }

  // The clock, top left

  plaque(t, status) {
    const day = this.playback.dayAt(t);
    if (!day) return;
    const minute = Math.floor(t) % 1440, rain = day.weather === 'rain';
    const dark = minute < 330 || minute > 1200;
    // Touch the page only when something reads differently.
    const reads = [minute, day.day, status].join();
    if (reads === this.plaqueReads) return;
    this.plaqueReads = reads;
    $('time').textContent = clock(t);
    $('date').textContent = `${longDate(day)}, day ${day.day}`;
    $('state').textContent = status ?? (rain ? 'Rain' : dark ? 'Clear night' : 'Dry');
    const picture = rain ? 'rain' : dark ? 'moon' : 'sun';
    if (picture === this.weather) return;
    this.weather = picture;
    const pen = $('weather').getContext('2d');
    pen.clearRect(0, 0, 16, 16);
    pen.drawImage(paintWeather(picture), 0, 0);
  }

  /** The day's name across the screen, for a moment. */
  title(t) {
    const day = this.playback.dayAt(t);
    if (!day) return;
    const card = $('day');
    card.replaceChildren(make('b', `Day ${day.day}`), make('span', longDate(day)));
    card.hidden = true;
    void card.offsetWidth; // start its animation again
    card.hidden = false;
  }

  // The conversation box

  say(record, share) {
    const box = $('talk');
    box.hidden = !record;
    if (!record) return;
    if (this.saying !== record) {
      this.saying = record;
      $('speaker').textContent = record.who;
      $('mood').textContent = record.feeling ? `feeling ${record.feeling}` : `to ${record.to}`;
      const pen = $('portrait').getContext('2d');
      pen.clearRect(0, 0, 20, 20);
      pen.drawImage(this.portrait(record.who), 0, 0);
    }
    const letters = Math.ceil(record.text.length * share);
    if (letters === this.letters && this.lettersOf === record) return;
    this.letters = letters;
    this.lettersOf = record;
    // The rest is there but unseen, so words don't jump to the next line half typed.
    $('line').replaceChildren(record.text.slice(0, letters), make('i', record.text.slice(letters)));
    box.classList.toggle('typed', share >= 1);
  }

  // The notebook

  update(t, seconds) {
    this.waited = (this.waited ?? 1) + seconds;
    if (!this.isOpen || (this.shown && this.waited < 0.2)) return;
    this.waited = 0;
    for (const name of ['person', 'talk', 'town']) $(`tab-${name}`).setAttribute('aria-selected', this.page === name);
    // Redraw only when something on the page has really changed.
    const key = this[`_${this.page}Key`](t);
    if (key === this.shown) return;
    this.shown = key;
    $('page').replaceChildren(...this[`_${this.page}Page`](t).filter(Boolean));
  }

  _personKey(t) {
    const { playback, subject } = this;
    if (!subject) return 'nobody';
    const now = playback.personAt(subject, t);
    return JSON.stringify([
      subject, now?.doing, now?.arrived, now?.hidden, playback.bodyAt(subject, t),
      playback.feelingOf(subject, t)?.t, playback.peopleSeenBy(subject, t), Math.floor(t / 10)]);
  }

  _personPage(t) {
    const { playback, subject } = this;
    if (!subject) return [make('p', 'Click somebody in the town to read about them.')];
    const person = this.crowd.people.get(subject);
    const now = playback.personAt(subject, t);
    const place = this._placeName(person);
    const doing = now?.hidden ? 'asleep upstairs' : now?.arrived ? now.doing : `on the way: ${now?.doing}`;
    const page = [
      make('div.who', this._portraitCopy(subject), make('div', make('h2', subject), make('p.soft', person.job))),
      make('p', `${doing[0].toUpperCase()}${doing.slice(1)}${place && now.arrived ? `, ${place}` : ''}`),
      button(this.actions.following() === subject ? 'Stop following' : 'Follow', () => {
        this.actions.follow(this.actions.following() === subject ? null : subject);
        this.shown = '';
      }),
    ];
    const body = playback.bodyAt(subject, t);
    if (!person.mind) {
      return [...page, make('p.soft', person.kind === 'animal'
        ? 'A cat with a routine. Nobody has given him a mind.'
        : 'A walk-on with a routine. They have no mind yet, so they feel nothing.')];
    }
    if (!body) {
      return [...page, make('p', `${subject} has a mind, but this run was made without it. People still talk to ${subject}, and nothing is felt or answered.`),
        make('p', 'To switch it on, run the town with ', make('code', '--mind qwen'), '.')];
    }
    return [...page, ...this._feeling(subject, t), ...this._body(subject, body, t), ...this._memories(subject, t),
      ...this._relationships(subject, t), ...this._night(subject, t)];
  }

  _placeName(person) {
    return person.indoors?.data.name ?? null;
  }

  _feeling(name, t) {
    const felt = this.playback.feelingOf(name, t);
    if (!felt) return [make('h3', 'Feeling'), make('p.soft', 'Nothing yet. Feelings appear when something happens.')];
    return [make('h3', 'Feeling'), make('div.feeling', felt.feeling),
      make('p.quote', `“${felt.meaning}”`),
      make('p.soft', `At ${clock(felt.t)}, talking with ${felt.about}. Surprise ${felt.surprise.toFixed(2)} out of 1.`)];
  }

  _body(name, body, t) {
    const records = this.playback.bodies.get(name);
    const midnight = Math.floor(t / 1440) * 1440;
    const today = records.filter((r) => r.t >= midnight && r.t <= t);
    const before = latest(records, midnight);
    const points = [...(before ? [{ t: midnight, v: before.body.valence }] : []),
      ...today.map((r) => ({ t: r.t, v: r.body.valence })), { t, v: body.valence }];
    return [make('h3', 'Body budget'),
      meter('Energy', body.energy, -1, 1), meter('Arousal', body.arousal, 0, 1), meter('Valence', body.valence, -1, 1),
      make('p.soft', 'Valence today, from unpleasant (bottom) to pleasant (top)'), spark(points, midnight)];
  }

  _memories(name, t) {
    const felt = this.playback.feelingOf(name, t);
    if (!felt?.recalled.length) return [];
    const list = make('ul');
    for (const memory of felt.recalled) {
      const when = memory.source === 'lived' ? 'recently' : `age ${memory.age}`;
      list.append(make('li', memory.narrative, make('p.soft', `${when}, felt ${memory.felt.join(', ')}. Match ${memory.score.toFixed(2)}`)));
    }
    return [make('h3', 'What it brought back'), list];
  }

  _relationships(name, t) {
    const people = this.playback.peopleSeenBy(name, t);
    if (!people.length) return [];
    // Whoever changed most recently comes first.
    const recent = this.playback.feels.filter((f) => f.who === name && f.t <= t).flatMap((f) => f.changes.map((c) => c.who));
    const order = [...people].sort((a, b) => recent.lastIndexOf(b.who) - recent.lastIndexOf(a.who));
    const list = make('ul');
    for (const seen of order) {
      const known = this.crowd.people.has(seen.who);
      list.append(make('li', known ? link(seen.who, () => this.actions.pick(seen.who)) : make('b', seen.who),
        make('p.quote', seen.view ? `“${seen.view}”` : 'No settled view yet.'),
        meter('Warmth', seen.warmth, -1, 1), meter('Trust', seen.trust, -1, 1), meter('Tension', seen.tension, 0, 1)));
    }
    return [make('h3', `How ${name} sees people`), list];
  }

  _night(name, t) {
    const night = latest(this.playback.nights.filter((n) => n.who === name), t);
    if (!night?.views.length) return [];
    const list = make('ul');
    for (const { who, view } of night.views) list.append(make('li', make('b', who), make('p.quote', `“${view}”`)));
    return [make('h3', 'What changed last night'), list];
  }

  _talkKey(t) {
    return `talk${this.playback.exchanges(t).length}/${this.playback.troubles.filter((r) => r.t <= t).length}`;
  }

  _talkPage(t) {
    const pairs = this.playback.exchanges(t).reverse();
    const troubles = this.playback.troubles.filter((r) => r.t <= t).reverse();
    if (!pairs.length && !troubles.length) return [make('p', 'Nobody has said anything yet.')];
    const list = make('ul');
    for (const { line, answer, felt } of pairs) {
      list.append(make('li',
        make('p.soft', `Day ${Math.floor(line.t / 1440) + 1}, `, link(clock(line.t), () => this.actions.jump(line.t - 1))),
        make('p', make('b', `${line.who}: `), line.text),
        answer ? make('p', make('b', `${answer.who}: `), answer.text) : make('p.soft', `${line.to} has no mind switched on, so there was no answer.`),
        felt ? make('p.soft', `${answer.who} felt ${felt.feeling}: “${felt.meaning}”`) : null));
    }
    const problems = make('ul');
    for (const r of troubles) {
      problems.append(make('li', make('p.soft', `Day ${Math.floor(r.t / 1440) + 1}, ${clock(r.t)}`),
        r.type === 'missed' ? `${r.who} meant to talk to ${r.to}, but ${r.why}.` : `${r.who} could not answer: ${r.text}`));
    }
    return [list, troubles.length ? make('h3', 'What went wrong') : null, troubles.length ? problems : null];
  }

  _townKey(t) {
    return `town${Math.floor(t / 5)}${this.actions.pace()}`;
  }

  _townPage(t) {
    const list = make('div.people');
    let out = 0;
    for (const person of this.crowd.people.values()) {
      const now = this.playback.personAt(person.name, t);
      if (now && !now.hidden) out += 1;
      const entry = button('', () => this.actions.pick(person.name));
      entry.append(person.name, make('small', now?.hidden ? 'asleep' : now?.doing ?? ''));
      list.append(entry);
    }
    const { start } = this.playback;
    return [make('h2', `${this.crowd.people.size} characters`), make('p.soft', `${out} up and about. Seed ${start.seed}, ${start.days} day${start.days > 1 ? 's' : ''}.`), list,
      make('p.soft', this.actions.pace())];
  }
}

const longDate = (day) => new Date(`${day.date}T12:00:00`)
  .toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

function button(text, act) {
  const element = make('button', text);
  element.type = 'button';
  element.onclick = act;
  return element;
}

function link(text, act) {
  const element = button(text, act);
  element.className = 'link';
  return element;
}

/** A bar that grows from the middle if the scale goes below zero. */
function meter(label, value, low, high) {
  const bar = document.createElement('i');
  const at = ((value - low) / (high - low)) * 100, from = low < 0 ? 50 : 0;
  bar.style.left = `${Math.min(at, from)}%`;
  bar.style.width = `${Math.abs(at - from)}%`;
  if (value < 0) bar.className = 'minus';
  const track = make(low < 0 ? 'div.track.middle' : 'div.track', bar);
  return make('div.meter', make('span', label), track, make('output', low < 0 ? signed(value) : value.toFixed(2)));
}

/** One line over one day, with the time and value under the pointer. */
function spark(points, midnight) {
  const space = 'http://www.w3.org/2000/svg';
  const draw = (tag, attributes) => {
    const element = document.createElementNS(space, tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    return element;
  };
  const x = (t) => ((t - midnight) / 1440) * 320, y = (v) => 28 - v * 25;
  const svg = draw('svg', { viewBox: '0 0 320 58', class: 'spark', role: 'img', 'aria-label': `Valence today, now ${signed(points.at(-1).v)}` });
  svg.append(draw('line', { x1: 0, x2: 320, y1: 28, y2: 28, stroke: 'rgba(185,176,196,.35)' }));
  let path = '';
  points.forEach((p, i) => { path += `${i ? 'L' : 'M'}${x(p.t).toFixed(1)} ${y(p.v).toFixed(1)}`; });
  svg.append(draw('path', { d: path, fill: 'none', stroke: 'var(--mark)', 'stroke-width': 2, 'stroke-linejoin': 'round' }));
  const last = points.at(-1);
  const dot = draw('circle', { cx: x(last.t), cy: y(last.v), r: 4, fill: 'var(--mark)', stroke: 'var(--night)', 'stroke-width': 2 });
  svg.append(dot);
  const read = make('p.soft', `${clock(last.t)}: ${signed(last.v)}`);
  svg.onpointermove = (event) => {
    const box = svg.getBoundingClientRect();
    const t = midnight + ((event.clientX - box.left) / box.width) * 1440;
    const near = points.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));
    dot.setAttribute('cx', x(near.t));
    dot.setAttribute('cy', y(near.v));
    read.textContent = `${clock(near.t)}: ${signed(near.v)}`;
  };
  return make('div', svg, read);
}

/** Marks on the timeline for every conversation. */
export function drawTicks(playback, day) {
  const canvas = $('ticks');
  const ratio = devicePixelRatio, width = canvas.clientWidth * ratio, height = canvas.clientHeight * ratio;
  if (!width) return;
  canvas.width = width;
  canvas.height = height;
  const pen = canvas.getContext('2d');
  // The slider's handle stops half its width from each end; so do the marks.
  const edge = 6 * ratio, x = (t) => edge + ((t - day * 1440) / 1440) * (width - edge * 2);
  pen.fillStyle = 'rgba(185, 176, 196, 0.25)';
  pen.fillRect(edge, height / 2 - ratio, width - edge * 2, ratio * 2);
  pen.fillStyle = 'rgba(240, 201, 106, 0.55)';
  const reached = Math.min((day + 1) * 1440, playback.frontier);
  if (reached > day * 1440) pen.fillRect(edge, height / 2 - ratio, x(reached) - edge, ratio * 2);
  pen.fillStyle = 'rgba(185, 176, 196, 0.55)';
  for (let hour = 0; hour <= 24; hour += 6) pen.fillRect(x(day * 1440 + hour * 60) - ratio / 2, height / 2 - 5 * ratio, ratio, 10 * ratio);
  pen.fillStyle = '#6fb7a8';
  for (const say of playback.says) {
    if (say.t < day * 1440 || say.t >= (day + 1) * 1440) continue;
    pen.beginPath();
    pen.arc(x(say.t), height / 2, 4 * ratio, 0, Math.PI * 2);
    pen.fill();
  }
}
