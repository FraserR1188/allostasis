// Opens the town: fetches the log, keeps time, moves the camera, listens to you.

import * as THREE from 'three';
import { Lens } from './lens.js';
import { drawTicks, make, Notebook } from './notebook.js';
import { Crowd } from './people.js';
import { Pigeons } from './pigeons.js';
import { clock, Playback } from './playback.js';
import { Sky } from './sky.js';
import { Town } from './town.js';

const SPEEDS = [['1×', 0.5], ['3×', 1.5], ['10×', 5], ['60×', 30]]; // minutes a second
const NIGHT_SPEED = 60; // when everyone is asleep there is nothing to see
const OPENING = 8 * 60 + 6; // start just before the first customers
const ZOOM = [11, 62];
const READING = 42; // letters a second
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const $ = (id) => document.getElementById(id);

const playback = new Playback();
const view = {
  t: OPENING, playing: true, speed: 0, follow: null, openAll: false, opened: new Set(),
  focus: new THREE.Vector3(26, 3, 14), goal: new THREE.Vector3(24, 0.8, 18.5), distance: 58, zoom: 27,
  speeds: { focus: new THREE.Vector3(), distance: 0, raise: 0 }, raise: 0,
  opening: calm ? 0 : 6, // seconds of the slow first look at the town
  line: null, lineAge: 0, queue: [], waiting: false, blur: true, wander: 0,
};

// The log -------------------------------------------------------------------------

let nextLine = 0;
let source = 'log'; // the town's own server, or a saved log beside the page

async function fetchLog() {
  if (source === 'log') {
    const answer = await fetch(`log?from=${nextLine}`, { cache: 'no-store' }).catch(() => null);
    if (answer?.ok && answer.headers.get('Content-Type')?.includes('json')) {
      const { next, records } = await answer.json();
      nextLine = next;
      playback.add(records);
      return records.length;
    }
    if (playback.start) return 0; // the server was closed: keep what we have
    source = 'file';
  }
  if (nextLine) return 0;
  const answer = await fetch('log.json');
  if (!answer.ok) throw new Error('There is no run to show');
  const records = await answer.json();
  nextLine = records.length;
  playback.add(records);
  return records.length;
}

async function keepFetching() {
  while (!playback.ended && source === 'log') {
    const got = await fetchLog();
    if (got) refreshTimeline();
    if (got < 1000) await new Promise((done) => setTimeout(done, 700));
  }
}

// The stage -----------------------------------------------------------------------

let renderer, scene, camera, town, crowd, pigeons, sky, light, lens, notebook;

const breath = () => new Promise((done) => setTimeout(done)); // lets the browser draw the cover

async function build() {
  const step = async (text, share) => {
    $('cover-text').textContent = text;
    $('cover-bar').style.transform = `scaleX(${share})`;
    await breath();
  };
  await step('Laying the streets...', 0.1);
  renderer = new THREE.WebGLRenderer({ canvas: $('stage'), antialias: false, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(26, 1, 1, 260);
  town = new Town(playback.start.map);
  scene.add(town.group);
  await step('Waking everybody up...', 0.4);
  crowd = new Crowd(playback.start.cast, town, scene);
  pigeons = new Pigeons(town, scene);
  sky = new Sky(scene, town, handheld ? { shadowSize: 2048, lampLights: 5 } : {});
  lens = new Lens(renderer, scene, camera, handheld ? 2 : 4);
  notebook = new Notebook(playback, crowd, {
    follow, following: () => view.follow, jump, pick: (name) => pick(name),
    pace: () => (pace.rate ? `Drawing ${Math.round(pace.rate)} pictures a second at ${Math.round(SHARPNESS[pace.level] * 100)}% sharpness.` : ''),
  });
  addEventListener('resize', () => {
    resize();
    refreshTimeline();
  });
  resize();
  refreshTimeline();
  await step('Lighting the lamps...', 0.6);
  await rehearse();
  await step('Opening the shutters...', 1);
}

/** Draw everything once behind the cover, with the lamps on and off, rain and
 * the houses ajar, so that nothing has to be prepared while you are watching. */
async function rehearse() {
  const { t, playing } = view;
  view.playing = false;
  for (const [moment, lift, rain] of [[23 * 60, 0.4, 1], [12 * 60, 0.4, 0], [18.8 * 60, 0, 0], [12 * 60, 0, 0]]) {
    view.t = moment;
    sky.rain = rain;
    for (const house of town.houses) {
      house.lift = lift;
      house.show();
    }
    sky.update(0, moment, false, view.focus, view.distance, camera);
    renderer.setRenderTarget(lens.sharp);
    await renderer.compileAsync(scene, camera);
    const culled = [];
    town.group.traverse((object) => {
      if (object.isMesh && object.frustumCulled) culled.push(object);
      object.frustumCulled = false;
    });
    frame(0);
    for (const object of culled) object.frustumCulled = true;
    await breath();
  }
  Object.assign(view, { t, playing });
}

// Phones and tablets get a slightly smaller picture and fewer lamps.
const handheld = matchMedia('(pointer: coarse)').matches;
const SHARPNESS = [1, 0.85, 0.7, 0.58, 0.48];
const pace = { rest: 2, level: 0, time: 0, frames: 0, rate: 0, good: 0, failed: new Map() };

/** If the device can't keep up (a language model may be busy on the same chip),
 * draw fewer pixels rather than fewer frames, and sharpen again when it can. */
function keepUp(seconds) {
  // The first moments are always bumpy, so they don't count.
  if (pace.rest > 0) {
    pace.rest -= seconds;
    return;
  }
  pace.time += seconds;
  pace.frames += 1;
  if (pace.time < 1.5) return;
  pace.rate = pace.frames / pace.time;
  pace.time = pace.frames = 0;
  pace.good = pace.rate > 55 ? pace.good + 1 : 0;
  const now = performance.now();
  if (pace.rate < 45 && pace.level < SHARPNESS.length - 1) {
    pace.failed.set(pace.level, now);
    setLevel(pace.level + 1);
  } else if (pace.good >= 4 && pace.level > 0 && now - (pace.failed.get(pace.level - 1) ?? -1e9) > 60000) {
    setLevel(pace.level - 1);
  }
}

function setLevel(level) {
  pace.level = level;
  pace.good = 0;
  resize();
}

function resize() {
  const ratio = Math.min(devicePixelRatio, handheld ? 1.6 : 2) * SHARPNESS[pace.level];
  renderer.setPixelRatio(ratio);
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  lens.setSize($('stage').width, $('stage').height);
}

// Time ----------------------------------------------------------------------------

function passTime(seconds) {
  if (view.line) {
    view.lineAge += seconds;
    // Time to read it, then the next line or back to the town
    if (view.playing && view.lineAge > 1.8 + view.line.text.length * 0.055) nextInQueue();
    return;
  }
  if (!view.playing) return;
  const [, rate] = SPEEDS[view.speed];
  const before = view.t;
  view.t = Math.min(playback.frontier, before + seconds * (crowd.anyoneUp ? rate : Math.max(rate, NIGHT_SPEED)));
  view.waiting = !playback.ended && view.t >= playback.frontier - 0.01;
  if (playback.ended && view.t >= playback.frontier) setPlaying(false);
  // Stop to listen, unless time is flying
  if (rate <= SPEEDS[1][1]) {
    view.queue.push(...playback.saidBetween(before, view.t));
    if (view.queue.length) nextInQueue();
  }
}

/** Show the whole line at once, or go on to the next one. */
function hurry() {
  const whole = view.line.text.length / READING;
  if (view.lineAge < whole) view.lineAge = whole;
  else nextInQueue();
}

function nextInQueue() {
  view.line = view.queue.shift() ?? null;
  view.lineAge = 0;
  if (!view.line) return;
  const { position, indoors } = crowd.people.get(view.line.who);
  if (!view.follow && view.wander <= 0) {
    view.goal.copy(position).add(new THREE.Vector3(0, 0.8, 0));
    view.zoom = Math.min(view.zoom, 21);
  }
  view.talkingIn = indoors;
}

function jump(t) {
  view.t = Math.max(0, Math.min(playback.frontier, t));
  view.line = null;
  view.queue = [];
  view.wander = 0;
  setPlaying(true);
}

function setPlaying(playing) {
  view.playing = playing;
  if (!playing) view.opening = 0;
  $('play').textContent = playing ? '❚❚' : '▶';
  $('play').setAttribute('aria-label', playing ? 'Pause' : 'Play');
}

function setSpeed(index) {
  view.speed = index;
  [...$('speeds').children].forEach((button, i) => button.setAttribute('aria-pressed', i === index));
}

let shownDay = -1;
function refreshTimeline() {
  if (playback.start) drawTicks(playback, Math.max(0, shownDay));
}

// The camera ------------------------------------------------------------------------

function follow(name) {
  view.follow = name;
  view.opening = 0;
  if (name) view.zoom = Math.min(view.zoom, 22);
}

function pick(name) {
  follow(name);
  notebook.turnTo('person', name);
  notebook.toggle(true);
}

function pan(x, z) {
  view.follow = null;
  view.opening = 0;
  view.wander = 12; // seconds before conversations may move the camera again
  view.goal.x = THREE.MathUtils.clamp(view.goal.x + x, 2, playback.start.map.width - 2);
  view.goal.z = THREE.MathUtils.clamp(view.goal.z + z, 4, playback.start.map.depth - 3);
  view.goal.y = town.heightAt(view.goal.x, view.goal.z) + 0.8;
}

function moveCamera(seconds) {
  const { focus, goal } = view;
  view.wander -= seconds;
  if (keys.size) {
    const speed = view.distance * 0.75 * seconds;
    const x = (keys.has('ArrowRight') || keys.has('d')) - (keys.has('ArrowLeft') || keys.has('a'));
    const z = (keys.has('ArrowDown') || keys.has('s')) - (keys.has('ArrowUp') || keys.has('w'));
    if (x || z) pan(x * speed, z * speed);
  }
  const followed = view.follow && crowd.people.get(view.follow);
  if (followed) goal.copy(followed.position).setY(followed.position.y + 0.8);
  if (coast.lengthSq() > 0.01) {
    pan(coast.x * seconds, coast.y * seconds);
    coast.multiplyScalar(Math.exp(-seconds * 5));
  }
  view.opening = Math.max(0, view.opening - seconds);
  // Close behind a finger, unhurried otherwise
  const { speeds } = view;
  const lag = view.opening > 0 ? 1.5 : dragging ? 0.06 : 0.34;
  for (const axis of ['x', 'y', 'z']) focus[axis] = settle(focus[axis], goal[axis], speeds.focus, axis, lag, seconds);
  view.distance = settle(view.distance, view.zoom, speeds, 'distance', view.opening > 0 ? 1.5 : 0.24, seconds);

  // Low and close, or high and wide
  const wide = (view.distance - ZOOM[0]) / (ZOOM[1] - ZOOM[0]);
  const pitch = THREE.MathUtils.degToRad(29 + Math.min(1, wide * 1.15) * 17);
  // An upright phone sees a narrow strip, so it stands further back.
  view.reach = view.distance * (1 + Math.max(0, 1 - camera.aspect) * 0.75);
  camera.position.set(focus.x, focus.y + Math.sin(pitch) * view.reach, focus.z + Math.cos(pitch) * view.reach);
  camera.lookAt(focus);
  // With the notebook open, keep the middle of the picture clear of it.
  const narrow = innerWidth <= 860;
  const covered = notebook.isOpen && !narrow ? 392 : 0;
  // The notebook on a phone, and the conversation box, cover the bottom instead.
  const raise = notebook.isOpen && narrow ? 0.22 : view.line ? 0.1 : 0;
  view.raise = settle(view.raise, raise, speeds, 'raise', 0.2, seconds);
  camera.setViewOffset(innerWidth, innerHeight, covered / 2, view.raise * innerHeight, innerWidth, innerHeight);
}

/** Move a value to its goal the way a good door closes: no jerk at the start,
 * no bounce at the end. `speeds[key]` remembers how fast it is going. */
function settle(value, goal, speeds, key, lag, seconds) {
  if (seconds <= 0) return value;
  const rate = 2 / lag, fade = Math.exp(-rate * seconds), gap = value - goal;
  const push = (speeds[key] + rate * gap) * seconds;
  speeds[key] = (speeds[key] - rate * push) * fade;
  return goal + (gap + push) * fade;
}

function openHouses() {
  const watched = view.follow && crowd.people.get(view.follow);
  for (const house of town.houses) {
    house.open = view.openAll || view.opened.has(house) || (watched && watched.indoors === house && !watched.now.hidden)
      || Boolean(view.line && view.talkingIn === house);
  }
}

// Name tags -------------------------------------------------------------------------

const tags = new Map();
let hovered = null;

function updateTags() {
  const wanted = new Map();
  if (hovered) wanted.set(hovered, 'hover');
  if (view.follow) wanted.set(view.follow, 'follow');
  if (view.line) {
    wanted.set(view.line.to, 'listening');
    wanted.set(view.line.who, 'speaking');
  }
  for (const [name, tag] of tags) {
    if (!wanted.has(name)) {
      tag.remove();
      tags.delete(name);
    }
  }
  const spot = new THREE.Vector3();
  for (const [name, why] of wanted) {
    const person = crowd.people.get(name);
    if (!tags.has(name)) {
      tags.set(name, make('div.tag'));
      $('tags').append(tags.get(name));
    }
    const tag = tags.get(name);
    tag.hidden = !person?.visible;
    if (tag.hidden) continue;
    const felt = person.awake ? playback.feelingOf(name, view.t) : null;
    const recent = felt && view.t - felt.t < 90;
    const text = `${name}|${recent ? felt.feeling : ''}`;
    if (tag.dataset.text !== text) {
      tag.dataset.text = text;
      tag.replaceChildren(name, ...(recent ? [' ', make('em', felt.feeling)] : []));
    }
    tag.classList.toggle('speaking', why === 'speaking');
    const tall = person.kind === 'animal' ? 1.3 : person.child ? 2 : 2.45;
    spot.copy(person.position).setY(person.position.y + tall).project(camera);
    const x = Math.round(((spot.x + 1) / 2) * innerWidth), y = Math.round(((1 - spot.y) / 2) * innerHeight);
    tag.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
  }
}

// Your hands ------------------------------------------------------------------------

const keys = new Set();
const coast = new THREE.Vector2(); // the camera keeps sliding a little when you let go
let dragging = false;

function listen() {
  const stage = $('stage');
  const pointer = new THREE.Vector2(), raycaster = new THREE.Raycaster();
  const touches = new Map();
  let moved = 0, pinch = 0, lastMove = 0;
  const aim = (event) => {
    pointer.set((event.clientX / innerWidth) * 2 - 1, 1 - (event.clientY / innerHeight) * 2);
    raycaster.setFromCamera(pointer, camera);
  };
  const houseUnder = () => {
    for (const { object } of raycaster.intersectObject(town.group, true)) {
      const house = town.houses.find(({ group }) => {
        let up = object;
        while (up && up !== group) up = up.parent;
        return up === group;
      });
      return house ?? null;
    }
    return null;
  };

  stage.addEventListener('pointerdown', (event) => {
    stage.setPointerCapture(event.pointerId);
    touches.set(event.pointerId, [event.clientX, event.clientY]);
    if (touches.size === 1) moved = 0;
    pinch = 0;
    coast.set(0, 0);
  });
  stage.addEventListener('pointermove', (event) => {
    const last = touches.get(event.pointerId);
    if (!last) {
      aim(event);
      hovered = event.pointerType === 'touch' ? null : crowd.at(raycaster, camera);
      stage.classList.toggle('pointing', Boolean(hovered));
      return;
    }
    const dx = event.clientX - last[0], dy = event.clientY - last[1];
    touches.set(event.pointerId, [event.clientX, event.clientY]);
    moved += Math.abs(dx) + Math.abs(dy);
    if (touches.size === 2) {
      const [a, b] = [...touches.values()];
      const apart = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pinch) zoomBy(pinch / apart);
      moved += 6; // two fingers never mean a tap
      pinch = apart;
    } else if (moved > 5) {
      dragging = true;
      stage.classList.add('dragging');
      const scale = (2 * view.reach * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / innerHeight;
      const x = -dx * scale, z = -dy * scale * 1.6;
      pan(x, z);
      const passed = Math.max(0.004, (event.timeStamp - lastMove) / 1000);
      coast.lerp(new THREE.Vector2(x, z).divideScalar(passed).clampLength(0, view.distance * 1.5), 0.4);
      lastMove = event.timeStamp;
    }
  });
  const release = (event) => {
    if (!touches.delete(event.pointerId)) return;
    pinch = 0;
    if (touches.size) return;
    // Let go in the middle of a swipe and it slides on; stop first and it stays.
    if (!dragging || event.timeStamp - lastMove > 100) coast.set(0, 0);
    dragging = false;
    stage.classList.remove('dragging');
    if (event.type !== 'pointerup' || moved > 5) return;
    aim(event);
    const name = crowd.at(raycaster, camera, event.pointerType === 'touch' ? 24 : 0);
    if (name) return pick(name);
    const house = houseUnder();
    if (!house) return;
    if (view.opened.has(house)) view.opened.delete(house);
    else view.opened.add(house);
  };
  stage.addEventListener('pointerup', release);
  stage.addEventListener('pointercancel', release);
  stage.addEventListener('pointerleave', () => { hovered = null; });
  stage.addEventListener('wheel', (event) => {
    event.preventDefault();
    zoomBy(Math.exp(event.deltaY * (event.ctrlKey ? 0.01 : 0.0014)));
  }, { passive: false });

  addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.target.matches('input') && event.key.startsWith('Arrow')) return;
    const onButton = event.target.matches('button');
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (key === ' ' && !onButton) $('play').click();
    else if (key === 'o') $('open').click();
    else if (key === 'n') $('notes').click();
    else if (key === 'h') document.body.classList.toggle('bare');
    else if (key === 'b') view.blur = !view.blur;
    else if (key === '+' || key === '=') zoomBy(0.85);
    else if (key === '-') zoomBy(1.18);
    else if (key === 'Escape') follow(null);
    else if (key === 'Enter' && view.line && !onButton) hurry();
    else if (/^(Arrow|[wasd]$)/.test(key)) keys.add(key);
    else return;
    if (!onButton) event.preventDefault();
  });
  addEventListener('keyup', (event) => keys.delete(event.key.length === 1 ? event.key.toLowerCase() : event.key));
  addEventListener('blur', () => keys.clear());

  $('talk').addEventListener('click', () => view.line && hurry());
  $('play').onclick = () => {
    if (!view.playing && playback.ended && view.t >= playback.frontier) jump(OPENING);
    else setPlaying(!view.playing);
  };
  $('open').onclick = () => {
    view.openAll = !view.openAll;
    view.opened.clear();
    $('open').setAttribute('aria-pressed', view.openAll);
  };
  $('notes').onclick = () => {
    if (!notebook.subject) notebook.turnTo('person', playback.start.cast[0].name);
    notebook.toggle();
  };
  $('scrub').addEventListener('input', (event) => {
    const day = Math.floor(view.t / 1440);
    const playing = view.playing;
    jump(day * 1440 + Number(event.target.value));
    setPlaying(playing);
  });
  SPEEDS.forEach(([name], index) => {
    const button = make('button', name);
    button.type = 'button';
    button.onclick = () => setSpeed(index);
    $('speeds').append(button);
  });
  setSpeed(0);
}

function zoomBy(factor) {
  view.opening = 0;
  view.zoom = THREE.MathUtils.clamp(view.zoom * factor, ...ZOOM);
}

// The days of a long run --------------------------------------------------------------

function showDay() {
  const day = Math.min(Math.floor(view.t / 1440), playback.start.days - 1);
  if (day !== shownDay) {
    shownDay = day;
    refreshTimeline();
    notebook.title(view.t);
  }
  const scrub = $('scrub');
  const minute = Math.floor(view.t - day * 1440);
  if (Number(scrub.value) === minute) return;
  scrub.value = minute;
  scrub.setAttribute('aria-valuetext', clock(view.t));
}

// One frame ---------------------------------------------------------------------------

function frame(seconds) {
  passTime(seconds);
  crowd.update(playback, view.t, seconds, light);
  openHouses();
  town.update(seconds, view.t);
  moveCamera(seconds);
  const raining = playback.dayAt(view.t)?.weather === 'rain';
  light = sky.update(seconds, view.t, raining, view.focus, view.distance, camera);
  sky.refreshShadows(renderer, seconds);
  pigeons.update(seconds, crowd.shown, light);
  camera.updateMatrixWorld();
  updateTags();
  notebook.say(view.line, Math.min(1, (view.lineAge * READING) / (view.line?.text.length ?? 1)));
  notebook.plaque(view.t, view.waiting ? 'Waiting for the town to think...' : null);
  notebook.update(view.t, seconds);
  showDay();
  lens.render(view.reach, light, view.blur, seconds);
}

async function open() {
  try {
    await fetchLog();
    while (!playback.start || !playback.days.length) {
      $('cover-text').textContent = 'Waiting for the town to wake up...';
      await new Promise((done) => setTimeout(done, 500));
      await fetchLog();
    }
    await build();
    listen();
  } catch (error) {
    $('cover-text').textContent = `The town couldn't open: ${error.message}`;
    throw error;
  }
  keepFetching();
  let last = performance.now();
  renderer.setAnimationLoop((now) => {
    const seconds = (now - last) / 1000;
    if (seconds < 0.5) keepUp(seconds); // longer than that and the tab was hidden
    frame(Math.min(0.1, seconds));
    last = now;
  });
  frame(0);
  shownDay = -1; // so that the first day gets its title
  $('cover').classList.add('gone');
  $('stage').focus({ preventScroll: true });
  // For tests and screenshots: hold the picture still and draw one moment.
  window.town = {
    view, playback, crowd, camera, renderer, pace, pigeons, sky, houses: town.houses,
    still() { renderer.setAnimationLoop(null); },
    draw(seconds = 0) { frame(seconds); },
  };
}

open();
