// Opens the town: fetches the log, keeps time, moves the camera, listens to you.

import * as THREE from 'three';
import { Lens } from './lens.js';
import { drawTicks, make, Notebook } from './notebook.js';
import { Crowd } from './people.js';
import { clock, Playback } from './playback.js';
import { Sky } from './sky.js';
import { Town } from './town.js';

const SPEEDS = [['1×', 0.5], ['3×', 1.5], ['10×', 5], ['60×', 30]]; // minutes a second
const NIGHT_SPEED = 60; // when everyone is asleep there is nothing to see
const OPENING = 8 * 60 + 6; // start just before the first customers
const ZOOM = [11, 62];
const $ = (id) => document.getElementById(id);

const playback = new Playback();
const view = {
  t: OPENING, playing: true, speed: 0, follow: null, openAll: false, opened: new Set(),
  focus: new THREE.Vector3(24, 0.8, 18.5), goal: new THREE.Vector3(24, 0.8, 18.5), distance: 34, zoom: 27,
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

let renderer, scene, camera, town, crowd, sky, lens, notebook;

function build() {
  renderer = new THREE.WebGLRenderer({ canvas: $('stage'), antialias: false, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(26, 1, 1, 260);
  town = new Town(playback.start.map);
  scene.add(town.group);
  crowd = new Crowd(playback.start.cast, town, scene);
  sky = new Sky(scene, town);
  lens = new Lens(renderer, scene, camera);
  notebook = new Notebook(playback, crowd, {
    follow, following: () => view.follow, jump, pick: (name) => pick(name),
  });
  addEventListener('resize', resize);
  resize();
}

// If this computer can't keep up (a language model may be busy on the same chip),
// draw fewer pixels rather than fewer frames.
let sharpness = 1;
const pace = { time: 0, frames: 0 };
function keepUp(seconds) {
  pace.time += seconds;
  pace.frames += 1;
  if (pace.time < 3) return;
  const rate = pace.frames / pace.time;
  pace.time = pace.frames = 0;
  if (rate < 38 && sharpness * Math.min(devicePixelRatio, 2) > 0.8) {
    sharpness *= 0.8;
    resize();
  }
}

function resize() {
  const ratio = Math.min(devicePixelRatio, 2) * sharpness;
  renderer.setPixelRatio(ratio);
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  lens.setSize(innerWidth, innerHeight, ratio);
  refreshTimeline();
}

// Time ----------------------------------------------------------------------------

function passTime(seconds) {
  if (view.line) {
    view.lineAge += seconds;
    // Time to read it, then the next line or back to the town
    if (view.playing && view.lineAge > 1.6 + view.line.text.length * 0.055) nextInQueue();
    return;
  }
  if (!view.playing) return;
  const [, rate] = SPEEDS[view.speed];
  const everyoneAsleep = [...crowd.people.values()].every((person) => person.now?.hidden);
  const before = view.t;
  view.t = Math.min(playback.frontier, before + seconds * (everyoneAsleep ? Math.max(rate, NIGHT_SPEED) : rate));
  view.waiting = !playback.ended && view.t >= playback.frontier - 0.01;
  if (playback.ended && view.t >= playback.frontier) setPlaying(false);
  // Stop to listen, unless time is flying
  if (rate <= SPEEDS[1][1]) {
    view.queue.push(...playback.saidBetween(before, view.t));
    if (view.queue.length) nextInQueue();
  }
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
  if (name) view.zoom = Math.min(view.zoom, 22);
}

function pick(name) {
  follow(name);
  notebook.turnTo('person', name);
  notebook.toggle(true);
}

function pan(x, z) {
  view.follow = null;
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
  if (followed) goal.copy(followed.position).add(new THREE.Vector3(0, 0.8, 0));
  const glide = 1 - Math.exp(-seconds * 3.2);
  focus.lerp(goal, glide);
  view.distance += (view.zoom - view.distance) * glide;

  // Low and close, or high and wide
  const wide = (view.distance - ZOOM[0]) / (ZOOM[1] - ZOOM[0]);
  const pitch = THREE.MathUtils.degToRad(29 + Math.min(1, wide * 1.15) * 17);
  camera.position.set(focus.x, focus.y + Math.sin(pitch) * view.distance, focus.z + Math.cos(pitch) * view.distance);
  camera.lookAt(focus);
  // With the notebook open, keep the middle of the picture clear of it.
  const covered = notebook.isOpen && innerWidth > 860 ? 392 : 0;
  // The conversation box covers the bottom, so the speakers move up a little.
  view.raise = (view.raise ?? 0) + ((view.line ? innerHeight * 0.1 : 0) - (view.raise ?? 0)) * glide;
  camera.setViewOffset(innerWidth, innerHeight, covered / 2, view.raise, innerWidth, innerHeight);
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

function listen() {
  const stage = $('stage');
  const pointer = new THREE.Vector2(), raycaster = new THREE.Raycaster();
  const touches = new Map();
  let moved = 0, pinch = 0;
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
    moved = 0;
    pinch = 0;
  });
  stage.addEventListener('pointermove', (event) => {
    const last = touches.get(event.pointerId);
    if (!last) {
      aim(event);
      hovered = crowd.at(raycaster);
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
      pinch = apart;
    } else if (moved > 5) {
      stage.classList.add('dragging');
      const scale = (2 * view.distance * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / innerHeight;
      pan(-dx * scale, -dy * scale * 1.6);
    }
  });
  const release = (event) => {
    if (!touches.delete(event.pointerId)) return;
    stage.classList.remove('dragging');
    if (event.type !== 'pointerup' || moved > 5) return;
    aim(event);
    const name = crowd.at(raycaster);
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
    else if (key === 'Enter' && view.line && !onButton) nextInQueue();
    else if (/^(Arrow|[wasd]$)/.test(key)) keys.add(key);
    else return;
    if (!onButton) event.preventDefault();
  });
  addEventListener('keyup', (event) => keys.delete(event.key.length === 1 ? event.key.toLowerCase() : event.key));
  addEventListener('blur', () => keys.clear());

  $('talk').addEventListener('click', nextInQueue);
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
  view.zoom = THREE.MathUtils.clamp(view.zoom * factor, ...ZOOM);
}

// The days of a long run --------------------------------------------------------------

function showDay() {
  const day = Math.min(Math.floor(view.t / 1440), playback.start.days - 1);
  if (day !== shownDay) {
    shownDay = day;
    refreshTimeline();
  }
  const scrub = $('scrub');
  scrub.value = view.t - day * 1440;
  scrub.setAttribute('aria-valuetext', clock(view.t));
}

// One frame ---------------------------------------------------------------------------

function frame(seconds) {
  passTime(seconds);
  crowd.update(playback, view.t, seconds);
  openHouses();
  town.update(seconds, view.t);
  moveCamera(seconds);
  const raining = playback.dayAt(view.t)?.weather === 'rain';
  const light = sky.update(seconds, view.t, raining, view.focus, view.distance, camera);
  camera.updateMatrixWorld();
  updateTags();
  notebook.say(view.line, Math.min(1, (view.lineAge * 42) / (view.line?.text.length ?? 1)));
  notebook.plaque(view.t, view.waiting ? 'Waiting for the town to think...' : null);
  notebook.update(view.t);
  showDay();
  lens.render(view.distance, light, view.blur);
}

async function open() {
  try {
    await fetchLog();
    while (!playback.start || !playback.days.length) {
      $('cover-text').textContent = 'Waiting for the town to wake up...';
      await new Promise((done) => setTimeout(done, 500));
      await fetchLog();
    }
    build();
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
  $('cover').classList.add('gone');
  $('stage').focus({ preventScroll: true });
  // For tests and screenshots: hold the picture still and draw one moment.
  window.town = {
    view, playback, crowd, camera, renderer, houses: town.houses,
    still() { renderer.setAnimationLoop(null); },
    draw(seconds = 0) { frame(seconds); },
  };
}

open();
