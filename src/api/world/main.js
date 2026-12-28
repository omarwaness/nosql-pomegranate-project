import * as THREE from "three";
import { OrbitControls } from "./vendor/OrbitControls.js";
import { Client } from "./client.js";
import { PlotModel } from "./orchard.js";
import { PLACES, Waterworks, route } from "./waterworks.js";

const $ = (id) => document.getElementById(id);
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
const HOUR = 3600000;
const READINGS = {
  air_temperature_c: ["Air temperature", "°C"], air_humidity_pct: ["Air humidity", "%"],
  soil_moisture_pct: ["Soil moisture", "%"], rainfall_mm: ["Rainfall", "mm"],
  soil_salinity_ds_m: ["Soil salinity", "dS/m"],
};
const SYSTEM = {
  api: ["API", "Lifts every request to the right database, like the water wheel of an oasis."],
  mongodb: ["MongoDB", "Stores the plots and every sensor reading."],
  neo4j: ["Neo4j", "Links varieties, problems, conditions, symptoms and treatments."],
  redis: ["Redis", "Keeps recent answers ready, so the databases are asked less often."],
};

// ---------- State ----------
const client = new Client();
const plots = new Map(); // id -> { info, model, reading, alerts, advice }
const state = {
  level: "orchard", picked: null, replay: false, playing: false, time: 0, start: 0, end: 0,
  health: {}, log: [], stats: {}, searching: false, loaded: false,
};

// ---------- Scene ----------
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas: $("scene"), antialias: true });
} catch {
  $("clock").textContent = "This browser cannot show 3D. Turn on hardware acceleration, or use the Streamlit dashboard.";
  throw new Error("WebGL is not available");
}
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
renderer.shadowMap.enabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(36, 1, 0.5, 600);
const controls = new OrbitControls(camera, renderer.domElement);
Object.assign(controls, { enableDamping: !still, enablePan: false, minDistance: 12, maxDistance: 85, maxPolarAngle: 1.62 });

const sky = new THREE.Mesh(new THREE.SphereGeometry(300, 32, 20), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, toneMapped: false,
  uniforms: { top: { value: new THREE.Color() }, horizon: { value: new THREE.Color() }, deep: { value: new THREE.Color("#12303f") }, depth: { value: 0 } },
  vertexShader: "varying vec3 dir; void main(){ dir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
  fragmentShader: `uniform vec3 top, horizon, deep; uniform float depth; varying vec3 dir;
    void main(){
      vec3 above = mix(horizon, top, smoothstep(-0.05, 0.55, dir.y));
      above = mix(above, deep, smoothstep(-0.02, -0.75, dir.y));
      vec3 below = mix(deep * 0.55, deep * 1.7, smoothstep(-0.5, 0.6, dir.y));
      gl_FragColor = vec4(mix(above, below, depth), 1.0);
      #include <colorspace_fragment>
    }`,
}));
scene.add(sky);
const starPoints = Array.from({ length: 500 }, () => new THREE.Vector3().randomDirection().multiplyScalar(280)).filter((p) => p.y > 15);
const stars = new THREE.Points(new THREE.BufferGeometry().setFromPoints(starPoints),
  new THREE.PointsMaterial({ color: "#fff", size: 2, sizeAttenuation: false, transparent: true, fog: false }));
scene.add(stars);

const sun = new THREE.DirectionalLight("#fff", 3);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.05;
Object.assign(sun.shadow.camera, { left: -34, right: 34, top: 26, bottom: -26, near: 1, far: 140 });
const hemi = new THREE.HemisphereLight("#fff", "#7a4c40", 1);
scene.add(sun, hemi);
const disc = new THREE.Mesh(new THREE.SphereGeometry(7, 24, 16), new THREE.MeshBasicMaterial({ toneMapped: false }));
scene.add(disc);

const works = new Waterworks();
scene.add(works.group);

const LIGHT = [ // sun height, top of sky, horizon, light color, light strength, ambient
  [-0.35, "#1d2c63", "#4a5a9c", "#a9beff", 1.7, 1.5],
  [-0.05, "#3b4a8c", "#d98a86", "#ffb08a", 1.5, 1.5],
  [0.18, "#4f8fc6", "#ffd0a0", "#ffc890", 2.8, 1.6],
  [0.6, "#3f9bd1", "#d3ecee", "#fff1d8", 3.6, 1.8],
].map(([h, a, b, c, s, m]) => ({ h, top: new THREE.Color(a), horizon: new THREE.Color(b), light: new THREE.Color(c), s, m }));

function setDaylight(time) {
  const hour = (time / HOUR + 1) % 24; // Tunisia is one hour ahead of UTC
  const angle = (hour - 6) / 12 * Math.PI, height = Math.sin(angle);
  let i = LIGHT.findIndex((l) => height < l.h);
  i = i === -1 ? LIGHT.length - 1 : Math.max(1, i);
  const a = LIGHT[i - 1], b = LIGHT[i], t = THREE.MathUtils.clamp((height - a.h) / (b.h - a.h), 0, 1);
  sky.material.uniforms.top.value.lerpColors(a.top, b.top, t);
  sky.material.uniforms.horizon.value.lerpColors(a.horizon, b.horizon, t);
  sun.color.lerpColors(a.light, b.light, t);
  sun.intensity = THREE.MathUtils.lerp(a.s, b.s, t);
  hemi.intensity = THREE.MathUtils.lerp(a.m, b.m, t);
  // At night the same light becomes the moon, on the other side of the sky.
  const night = height < -0.05, side = night ? -1 : 1;
  sun.position.set(Math.cos(angle) * -45 * side, 14 + Math.abs(height) * 45, 28);
  disc.position.set(Math.cos(angle) * -150 * side, 12 + Math.abs(height) * 75, -190);
  disc.material.color.set(night ? "#eef2ff" : "#fff0c4");
  disc.scale.setScalar(night ? 0.65 : 1);
  stars.material.opacity = THREE.MathUtils.clamp(-height * 3, 0, 0.9);
}

// ---------- Camera ----------
let flight = null;
const hasSidePanel = () => innerWidth > 1000;
const freeAspect = () => (hasSidePanel() ? innerWidth - 372 : innerWidth) / innerHeight;
const setReach = () => { controls.maxDistance = 70 * Math.max(1, plots.size / 3) * Math.max(1, 1.55 / freeAspect()); };
function view(level, picked) {
  // The panel covers part of the window, so fit the scene in what is left.
  const wide = Math.max(1, 1.55 / freeAspect());
  if (level === "orchard") {
    const plot = plots.get(picked);
    if (plot) {
      const p = plot.model.group.position;
      return [new THREE.Vector3(p.x * 1.15, 11, p.z + 25 * wide), new THREE.Vector3(p.x, 1.6, p.z)];
    }
    const spread = Math.max(1, plots.size / 3);
    return [new THREE.Vector3(0, 19 * spread * Math.sqrt(wide), 47 * wide * spread), new THREE.Vector3(0, -1.5, 0)];
  }
  if (picked && PLACES[picked]) {
    const p = PLACES[picked];
    return [new THREE.Vector3(p.x * 0.9, p.y + 5, p.z + 21 * wide), p.clone().setY(p.y + 1.5)];
  }
  return [new THREE.Vector3(0, -13, 44 * wide), new THREE.Vector3(0, -18.2, 0)];
}
function fly(seconds = 1.7) {
  const [position, target] = view(state.level, state.picked);
  if (still) seconds = 0;
  flight = { from: camera.position.clone(), look: controls.target.clone(), position, target, seconds, t: 0 };
}
controls.addEventListener("start", () => { flight = null; });

function resize() {
  const w = innerWidth, h = innerHeight, side = hasSidePanel();
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  // Keep the scene centered in the space the panel leaves free.
  camera.setViewOffset(w, h, side ? 185 : 0, side ? 20 : h * 0.17, w, h);
  camera.updateProjectionMatrix();
  setReach();
  drawStrip();
}

// ---------- Labels ----------
const labels = [];
function addLabel(level, id, point) {
  const element = document.createElement("button");
  element.className = "label";
  element.addEventListener("click", () => pick(id));
  $("labels").append(element);
  labels.push({ level, id, point, element });
}
function labelText(id, title, text, kind = "") {
  const label = labels.find((l) => l.id === id);
  if (!label) return;
  const name = document.createElement("b");
  name.textContent = title;
  label.element.replaceChildren(name, text);
  label.element.classList.toggle("watching", kind === "watch");
  label.element.classList.toggle("down", kind === "down");
}
const projected = new THREE.Vector3();
function placeLabels() {
  for (const { level, point, element } of labels) {
    projected.copy(point).project(camera);
    const away = level !== state.level || projected.z > 1;
    element.classList.toggle("away", away);
    element.tabIndex = away ? -1 : 0;
    const x = (projected.x + 1) / 2 * innerWidth, y = (1 - projected.y) / 2 * innerHeight;
    element.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
  }
}

// ---------- Panel ----------
function h(tag, props = {}, ...children) {
  const element = Object.assign(document.createElement(tag), props);
  element.append(...children.filter((c) => c !== null && c !== undefined));
  return element;
}
const when = (time) => new Date(time).toLocaleString("en-GB", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }) + " UTC";
const statusWord = { ok: "No watch", watch: "Watch", "no-data": "No data" };

function plotPanel(plot) {
  const { info, reading, alerts, advice } = plot;
  const parts = [
    h("h2", {}, info.id),
    h("p", { className: "small" }, `${info.variety}, ${info.area_ha} ha, ${info.soil.type} soil, ${info.region}. ${info.farmer}.`),
  ];
  if (!reading) return [...parts, h("p", {}, "No sensor readings yet. Import some, or start the simulator with --send.")];

  for (const alert of alerts?.watches ?? []) {
    parts.push(h("div", { className: "watch" }, h("b", {}, `${alert.problem} watch`),
      h("ul", {}, ...alert.evidence.map((e) => h("li", { title: e.basis }, `${e.condition}: ${e.observed}`))),
      `Look for: ${alert.look_for.join("; ").toLowerCase()}`));
  }
  if (alerts && !alerts.watches.length) parts.push(h("p", {}, "No watch. The readings do not match any known risk."));

  parts.push(h("dl", { className: "readings" }, ...Object.entries(READINGS).flatMap(([field, [name, unit]]) =>
    [h("dt", {}, name), h("dd", {}, `${reading[field]} ${unit}`)])));
  const full = info.soil.field_capacity_pct;
  if (full) parts.push(h("p", { className: "small" }, `The blue band in the soil is its moisture. This soil is full at ${full}%.`));

  if (alerts?.reminders.length) {
    parts.push(h("h3", {}, "In season now"), h("p", {}, alerts.reminders.map((r) => r.problem).join(", ") + ". This is a reminder, not a sign of a problem."));
  }
  if (advice?.actions.length) {
    parts.push(h("h3", {}, "Suggested actions"), h("ul", {}, ...advice.actions.map((a) =>
      h("li", {}, h("b", {}, a.treatment), `: ${a.description} `, h("span", { className: "small" }, `For ${a.helps_with.join(", ").toLowerCase()}.`)))),
    h("p", { className: "small" }, advice.notice));
  }
  return parts;
}

function systemHeadline() {
  const { api, mongodb, neo4j, redis } = state.health;
  if (api === "down") return "The API is not answering. Start it, and this page reconnects by itself.";
  if (!api) return "Checking the system…";
  const down = [mongodb === "down" && "MongoDB", neo4j === "down" && "Neo4j"].filter(Boolean);
  if (down.length) return `${down.join(" and ")} ${down.length > 1 ? "are" : "is"} down, so some answers are missing. Run: docker compose up -d --wait`;
  if (redis === "down") return "Redis is down. Everything still works, but answers are slower.";
  return "Everything is running.";
}

function systemPanel() {
  const parts = [h("h2", {}, "Waterworks"), h("p", {}, systemHeadline())];
  parts.push(h("ul", {}, ...Object.entries(SYSTEM).map(([id, [name, role]]) => {
    const now = state.health[id];
    return h("li", {}, h("b", { className: `state ${now ?? ""}` }, `${name}: ${now ?? "unknown"}`),
      state.picked === id ? h("div", { className: "small" }, role) : null);
  })));

  if (state.picked === "redis") {
    const keys = works.cachedKeys();
    parts.push(h("h3", {}, "Cached answers this page has seen"),
      h("p", { className: "small" }, keys.length ? keys.join(", ") : "None right now."),
      h("p", { className: "small" }, "Each crystal is one key. It shrinks as the key gets closer to expiring."));
  }
  if (state.picked === "neo4j") {
    parts.push(h("p", { className: "small" }, "The model shows the real graph: problems in pink, conditions in blue, symptoms in yellow, treatments in green. Active watches glow amber."));
  }

  const rows = ["HIT", "MISS", "BYPASS", "Not cached"].filter((k) => state.stats[k]).map((k) =>
    h("tr", {}, h("td", {}, k), h("td", {}, String(state.stats[k].count)), h("td", {}, `${middleOf(state.stats[k].ms).toFixed(0)} ms`)));
  if (rows.length) {
    parts.push(h("h3", {}, "Answers to this page"), h("table", {},
      h("tr", {}, h("th", {}, "Cache"), h("th", {}, "Count"), h("th", { title: "Half of the answers were faster than this" }, "Median")), ...rows));
  }
  parts.push(h("h3", {}, "Flowing now"), h("table", {}, ...state.log.map((r) =>
    h("tr", {}, h("td", {}, r.text), h("td", {}, r.result), h("td", {}, r.ms)))),
  h("p", { className: "small" }, "Blue: this page asks for data. Red: a new sensor reading arrives. Cream: health check."));
  return parts;
}

const middleOf = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

let panelTimer = null;
function drawPanel() {
  // Many requests can finish together, so redraw once for all of them.
  panelTimer ??= setTimeout(() => {
    panelTimer = null;
    const panel = $("panel"), scroll = panel.scrollTop;
    if (state.level === "waterworks") panel.replaceChildren(...systemPanel());
    else {
      const plot = plots.get(state.picked);
      panel.replaceChildren(...(plot ? plotPanel(plot) : overviewPanel()));
    }
    panel.scrollTop = scroll;
  }, 60);
}
function overviewPanel() {
  if (state.health.api === "down") return [h("h2", {}, "No connection"), h("p", {}, systemHeadline())];
  if (!state.loaded) return [h("h2", {}, "The orchard"), h("p", {}, state.health.mongodb === "down" ? systemHeadline() : "Loading the plots…")];
  if (!plots.size) return [h("h2", {}, "No plots yet"), h("p", {}, "Run import_data.py, and they appear here.")];
  return [h("h2", {}, "The orchard"),
    h("p", {}, "Each island is a plot. Its weather, light, soil and trees follow the sensor readings."),
    h("ul", {}, ...[...plots.values()].map((p) => {
      const button = h("button", {}, `${p.info.id}: ${statusWord[p.alerts?.status] ?? (p.reading === null ? "No data" : state.searching ? "Searching" : "Loading")}`);
      button.addEventListener("click", () => pick(p.info.id));
      return h("li", {}, button);
    })),
    h("h3", {}, "How to read a plot"),
    h("ul", {},
      h("li", {}, "Blue band in the soil: moisture"),
      h("li", {}, "White patches: salt"),
      h("li", {}, "Mist: humidity above 82%"),
      h("li", {}, "Blue channels: rain or irrigation"),
      h("li", {}, "Amber frame: a watch is active"))];
}

function drawPlotLabel(plot) {
  const { reading, alerts } = plot;
  const watch = alerts?.status === "watch";
  labelText(plot.info.id, plot.info.id, reading ? `${reading.air_temperature_c} °C${watch ? `, ${alerts.watches.map((w) => w.problem.toLowerCase()).join(", ")}` : ""}` : "no data", watch ? "watch" : "");
}

function pick(id) {
  state.picked = state.picked === id ? null : id;
  fly();
  drawPanel();
  if (plots.has(state.picked)) loadAdvice(plots.get(state.picked));
}
function setLevel(level) {
  state.level = level;
  state.picked = null;
  for (const button of document.querySelectorAll("nav button")) button.setAttribute("aria-pressed", button.dataset.level === level);
  fly(2.4);
  drawPanel();
}

// ---------- Requests ----------
const KEYS = { latest: (id) => `plot:${id}:latest`, status: (id) => `plot:${id}:status`, alerts: (id) => `alert:${id}`, recommendation: (id) => `recommendation:${id}` };
function cacheKey(path) {
  const [, group, id, what] = path.split("/");
  if (group === "varieties") return [`knowledge:${id}`, 86400];
  return KEYS[what] ? [KEYS[what](id), 300] : null;
}
function addLog(text, result, ms) {
  state.log.unshift({ text, result, ms });
  state.log.length = Math.min(state.log.length, 9);
  if (state.level === "waterworks") drawPanel();
}
client.addEventListener("request", ({ detail: r }) => {
  const reached = r.status !== 0;
  if (reached !== (state.health.api === "up")) setHealth(reached ? { ...state.health, api: "up" } : { api: "down" });
  if (r.path === "/health" && r.ok) setHealth({ api: "up", ...r.data.databases });
  if (r.silent) return;

  const kind = r.path === "/health" ? "health" : "read";
  works.send(reached ? route(r) : [[["you", "api"]]], kind);
  const result = !reached ? "no answer" : !r.ok ? `error ${r.status}` : r.cache ?? "";
  addLog(r.path, result, reached ? `${r.ms.toFixed(0)} ms` : "");
  if (!r.ok || r.path === "/health") return;
  const key = cacheKey(r.path);
  if (key && r.cache === "MISS") works.remember(key[0], key[1]);
  if (key && r.cache === "HIT") works.remember(key[0], null);
  const stat = state.stats[r.cache ?? "Not cached"] ??= { count: 0, ms: [] };
  stat.count++;
  stat.ms = [...stat.ms.slice(-99), r.ms];
});

function setHealth(health) {
  const before = JSON.stringify(state.health);
  state.health = health;
  if (JSON.stringify(health) === before) return;
  works.setState(health);
  for (const [id, [name]] of Object.entries(SYSTEM)) {
    labelText(id, name, health[id] ?? "unknown", health[id] === "down" ? "down" : "");
  }
  drawPanel();
}

// ---------- Live ----------
function show(plot, reading, previous) {
  plot.reading = reading;
  plot.model.apply(reading, previous);
  drawPlotLabel(plot);
}
function highlightGraph() {
  works.highlight(new Set([...plots.values()].flatMap((p) => p.alerts?.watches.map((w) => w.problem_id) ?? [])));
}
function showAlerts(plot, alerts) {
  plot.alerts = alerts;
  plot.model.setWatch(alerts.status === "watch");
  highlightGraph();
  drawPlotLabel(plot);
  drawPanel();
}
function clearAlerts(plot) {
  plot.alerts = plot.advice = null;
  plot.model.setWatch(false);
  highlightGraph();
  drawPlotLabel(plot);
}
async function loadAdvice(plot, options) {
  const at = state.replay ? { at: new Date(state.time).toISOString() } : {};
  const key = JSON.stringify(at);
  const answer = await client.get(`/plots/${plot.info.id}/recommendation`, at, options);
  const now = state.replay ? JSON.stringify({ at: new Date(state.time).toISOString() }) : "{}";
  if (!answer.ok || key !== now) return; // the date moved on while waiting
  plot.advice = answer.data;
  drawPanel();
}
async function refreshPlot(plot) {
  const id = plot.info.id;
  const { ok, status, data } = await client.get(`/plots/${id}/latest`);
  if (state.replay) return;
  if (status === 404 && !plot.empty) {
    plot.empty = true;
    plot.reading = null;
    drawPlotLabel(plot);
    drawPanel();
  }
  if (!ok) return;
  const before = plot.live;
  if (before?.timestamp === data.timestamp && plot.alerts?.as_of === data.timestamp) {
    if (plot.reading !== before) show(plot, before);
    return;
  }
  plot.live = data;
  if (plot.empty || (before && data.timestamp > before.timestamp)) {
    plot.empty = false;
    // Someone sent a new reading: show it arriving, and the old cache entries going.
    works.send([[[id, "api"]], [["api", "mongodb"], ["api", "redis"]]], "write");
    works.forget((key) => key.split(":").includes(id));
    plot.model.received();
    addLog(`New reading from ${id}`, "stored", "");
    $("notice").textContent = `New readings are arriving. Latest from ${id}: ${when(data.timestamp)}`;
  }
  show(plot, data, before);
  $("clock").textContent = `Latest reading: ${when(Math.max(...[...plots.values()].map((p) => Date.parse(p.live?.timestamp ?? 0))))}`;
  const alerts = await client.get(`/plots/${id}/alerts`);
  if (state.replay) return;
  if (alerts.ok) showAlerts(plot, alerts.data);
  if (state.picked === id) await loadAdvice(plot);
}
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
async function liveLoop() {
  for (;;) {
    if (!document.hidden && !state.replay) {
      if (!plots.size) await loadPlots();
      // One after the other, so each request can be followed through the pipes.
      for (const plot of plots.values()) {
        if (state.replay) break;
        await refreshPlot(plot);
        await pause(500);
      }
    }
    await pause(1500);
  }
}
async function healthLoop() {
  for (;;) {
    if (!document.hidden) await client.get("/health");
    await pause(state.health.api === "up" ? 8000 : 3000);
  }
}

async function loadPlots() {
  const { ok, data } = await client.get("/plots");
  if (!ok) return;
  state.loaded = true;
  if (!data.length) return drawPanel();
  data.forEach((info, i) => {
    const middle = (data.length - 1) / 2;
    const model = new PlotModel(info, i, new THREE.Vector3((i - middle) * 16, 0, Math.abs(i - middle) * 3.5 - 2));
    scene.add(model.group);
    plots.set(info.id, { info, model });
    works.addPlot(info.id, model.mastFoot());
    addLabel("orchard", info.id, model.group.position.clone().add(new THREE.Vector3(0, 8, 0)));
    labelText(info.id, info.id, "loading");
  });
  const spread = Math.max(1, data.length / 3);
  Object.assign(sun.shadow.camera, { left: -30 * spread, right: 30 * spread });
  sun.shadow.camera.updateProjectionMatrix();
  setReach();
  fly(2.6);
  drawPanel();
  loadKnowledge();
}
async function loadKnowledge() {
  const varieties = [...new Set([...plots.values()].map((p) => p.info.variety_id))];
  const answers = [];
  for (const variety of varieties) answers.push(await client.get(`/varieties/${variety}/knowledge`));
  const known = answers.filter((a) => a.ok).map((a) => a.data);
  if (known.length === varieties.length) {
    works.drawGraph(known);
    highlightGraph();
  } else setTimeout(loadKnowledge, 10000);
}

// ---------- Replay ----------
async function startReplay() {
  $("mode").disabled = true;
  $("notice").textContent = "Loading a year of readings…";
  state.replay = true;
  await Promise.all([...plots.values()].map(async (plot) => {
    const { ok, data } = await client.get(`/plots/${plot.info.id}/measurements`, { hours: 24 * 366 });
    plot.year = ok ? data.map((r) => ({ ...r, time: Date.parse(r.timestamp) })) : [];
  }));
  const all = [...plots.values()].filter((p) => p.year.length);
  $("mode").disabled = false;
  if (!all.length) {
    state.replay = false;
    $("notice").textContent = "There are no readings to replay.";
    return;
  }
  state.start = Math.min(...all.map((p) => p.year[0].time));
  state.end = Math.max(...all.map((p) => p.year.at(-1).time));
  $("scrub").max = Math.round((state.end - state.start) / HOUR);
  $("replay").hidden = false;
  $("mode").textContent = "Back to live";
  $("mode").setAttribute("aria-pressed", "true");
  $("notice").textContent = "Drag through the year, or press Play. The strip shows temperature, and rain in blue.";
  drawStrip();
  goTo(state.start);
}
function stopReplay() {
  state.replay = state.playing = false;
  $("replay").hidden = true;
  $("mode").textContent = "Replay the past year";
  $("mode").setAttribute("aria-pressed", "false");
  $("notice").textContent = "";
  for (const plot of plots.values()) {
    plot.live = plot.alerts = plot.advice = null; // load the present again
    plot.model.setWatch(false);
  }
  drawPanel();
}
function readingAt(year, time) {
  let low = 0, high = year.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (year[middle].time <= time) low = middle; else high = middle - 1;
  }
  return year[low]?.time <= time ? low : -1;
}
function goTo(time, playing = false, ask = true) {
  state.time = THREE.MathUtils.clamp(time, state.start, state.end);
  $("scrub").value = Math.round((state.time - state.start) / HOUR);
  $("scrub").setAttribute("aria-valuetext", when(state.time));
  $("clock").textContent = when(Math.floor(state.time / HOUR) * HOUR);
  for (const plot of plots.values()) {
    const i = readingAt(plot.year, state.time);
    if (i >= 0 && plot.year[i] !== plot.reading) show(plot, plot.year[i], playing ? plot.year[i - 1] : null);
  }
  drawPanel();
  if (ask) askAlerts();
}
// Alerts always come from the API, never from rules in this page. While playing, ask as
// often as answers arrive; the last position always gets its own answer.
let asking = false, askAgain = false;
async function askAlerts() {
  if (asking) { askAgain = true; return; }
  asking = true;
  do {
    askAgain = false;
    const at = new Date(state.time).toISOString();
    await Promise.all([...plots.values()].map(async (plot) => {
      const { ok, data } = await client.get(`/plots/${plot.info.id}/alerts`, { at });
      if (ok && state.replay) showAlerts(plot, data);
    }));
    if (state.picked && plots.has(state.picked) && state.replay) await loadAdvice(plots.get(state.picked), { silent: state.playing });
    await pause(state.playing ? 450 : 120);
  } while (askAgain && state.replay);
  asking = false;
}
function setPlaying(on) {
  if (on && state.time >= state.end) goTo(state.start);
  state.playing = on;
  $("play").textContent = on ? "Pause" : "Play";
}
async function findNextWatch() {
  if (state.searching) { state.searching = false; return; }
  setPlaying(false);
  state.searching = true;
  $("next").textContent = "Stop search";
  const ids = plots.has(state.picked) ? [state.picked] : [...plots.keys()];
  const STEP = 3 * HOUR, BATCH = 16;
  // Skip the watch that is already showing: look for the first one after a quiet moment.
  let inside = ids.some((id) => plots.get(id).alerts?.status === "watch"), found = null;
  for (let time = state.time + STEP; time <= state.end && state.searching && state.replay && !found; time += STEP * BATCH) {
    const times = Array.from({ length: BATCH }, (_, i) => time + i * STEP).filter((t) => t <= state.end);
    const answers = await Promise.all(times.map((t) => Promise.all(ids.map((id) =>
      client.get(`/plots/${id}/status`, { at: new Date(t).toISOString() }, { silent: true })))));
    if (answers.flat().some((a) => !a.ok)) { found = "error"; break; }
    for (let i = 0; i < times.length && !found; i++) {
      const watch = answers[i].some((a) => a.data.status === "watch");
      if (watch && !inside) found = times[i];
      inside = watch;
    }
    if (found || !state.replay) break;
    // Move the orchard along, so the search looks like the year passing by.
    ids.forEach((id, i) => { if (answers.at(-1)[i].data.status === "ok") clearAlerts(plots.get(id)); });
    goTo(times.at(-1), false, false);
    $("notice").textContent = "Searching for the next watch…";
  }
  const stopped = !state.searching;
  state.searching = false;
  $("next").textContent = "Find next watch";
  if (!state.replay) return;
  if (found === "error") $("notice").textContent = "The API stopped answering, so the search ended. Look at the waterworks.";
  else if (found) {
    goTo(found);
    $("notice").textContent = `Found a watch on ${when(found)}, checking every 3 hours.`;
    works.send(route({ path: "/plots/x/status", cache: "BYPASS" }), "read");
  } else {
    askAlerts();
    $("notice").textContent = stopped ? "Search stopped." : "No later watch in this year of readings.";
  }
}

// The scrubber is a picture of the year: one column per day, colored by temperature.
function drawStrip() {
  const canvas = $("strip"), plot = [...plots.values()].find((p) => p.year?.length);
  if (!plot || !canvas.clientWidth) return;
  const width = canvas.width = canvas.clientWidth, height = canvas.height = canvas.clientHeight;
  const ctx = canvas.getContext("2d"), days = new Map();
  for (const r of plot.year) {
    const day = Math.floor(r.time / 86400000), d = days.get(day) ?? { low: 99, high: -99, rain: 0 };
    d.low = Math.min(d.low, r.air_temperature_c);
    d.high = Math.max(d.high, r.air_temperature_c);
    d.rain += r.rainfall_mm;
    days.set(day, d);
  }
  const span = state.end - state.start || 1, w = Math.max(1, width * 86400000 / span + 0.5);
  const y = (t) => height - 5 - (t / 50) * (height - 10);
  const cold = new THREE.Color("#7fb2d9"), hot = new THREE.Color("#ff6b4a"), c = new THREE.Color();
  for (const [day, d] of days) {
    const x = (day * 86400000 - state.start) / span * width;
    ctx.fillStyle = c.lerpColors(cold, hot, THREE.MathUtils.clamp((d.high - 12) / 26, 0, 1)).getStyle();
    ctx.fillRect(x, y(d.high), w, Math.max(2, y(d.low) - y(d.high)));
    if (d.rain >= 1) {
      ctx.fillStyle = "#56d3dc";
      ctx.fillRect(x, 0, Math.max(1.5, w), Math.min(12, 3 + d.rain));
    }
  }
}

// ---------- Controls ----------
for (const button of document.querySelectorAll("nav button")) button.addEventListener("click", () => setLevel(button.dataset.level));
$("mode").addEventListener("click", () => (state.replay ? stopReplay() : startReplay()));
$("play").addEventListener("click", () => setPlaying(!state.playing));
$("next").addEventListener("click", findNextWatch);
$("scrub").addEventListener("input", (e) => { setPlaying(false); goTo(state.start + e.target.value * HOUR); });
addEventListener("resize", resize);

const pointer = new THREE.Vector2(), ray = new THREE.Raycaster();
function under(event) {
  // The view is shifted to make room for the panel; the camera's own matrix includes that.
  pointer.set(event.clientX / innerWidth * 2 - 1, 1 - event.clientY / innerHeight * 2);
  ray.setFromCamera(pointer, camera);
  const groups = state.level === "orchard" ? [...plots.values()].map((p) => p.model.group) : Object.values(works.nodes).map((n) => n.group);
  let object = ray.intersectObjects(groups, true).find((hit) => !hit.object.isSprite && !hit.object.isLineSegments)?.object;
  while (object && !object.userData.pick) object = object.parent;
  const id = object?.userData.pick.id;
  return id === "you" ? null : id;
}
let pressed = null, hoverAt = 0;
renderer.domElement.addEventListener("pointerdown", (e) => { pressed = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener("pointerup", (e) => {
  if (!pressed || Math.hypot(e.clientX - pressed[0], e.clientY - pressed[1]) > 5) return;
  const id = under(e);
  if (id) pick(id);
});
renderer.domElement.addEventListener("pointermove", (e) => {
  if (e.buttons || performance.now() - hoverAt < 80) return;
  hoverAt = performance.now();
  renderer.domElement.style.cursor = under(e) ? "pointer" : "grab";
});

// ---------- Loop ----------
const timer = new THREE.Timer();
timer.connect(document);
let lastHour = 0;
renderer.setAnimationLoop((now) => {
  timer.update(now);
  const dt = Math.min(timer.getDelta(), 0.1), time = timer.getElapsed();
  if (state.playing) {
    const next = state.time + dt * 6 * HOUR; // one day every four seconds
    state.time = Math.min(next, state.end);
    const hour = Math.floor(state.time / HOUR);
    if (hour !== lastHour) { lastHour = hour; goTo(state.time, true); }
    if (state.time >= state.end) setPlaying(false);
  }
  const live = Math.max(0, ...[...plots.values()].map((p) => Date.parse(p.live?.timestamp ?? 0)));
  setDaylight(state.replay && state.time ? state.time : live || 9 * HOUR);

  if (flight) {
    flight.t = flight.seconds ? Math.min(1, flight.t + dt / flight.seconds) : 1;
    const ease = flight.t * flight.t * (3 - 2 * flight.t);
    camera.position.lerpVectors(flight.from, flight.position, ease);
    controls.target.lerpVectors(flight.look, flight.target, ease);
    if (flight.t === 1) flight = null;
  }
  controls.update();
  sky.position.copy(camera.position);
  const depth = THREE.MathUtils.smoothstep(-controls.target.y, 2, 16);
  sky.material.uniforms.depth.value = depth;
  stars.visible = disc.visible = depth < 0.4;
  hemi.intensity *= 1 - depth * 0.45;
  // Dark title on a bright sky, light title at night and below ground.
  document.body.classList.toggle("bright", depth < 0.4 && sky.material.uniforms.horizon.value.g > 0.45);
  for (const { model } of plots.values()) model.update(dt, time, still);
  works.update(dt, time, still);
  placeLabels();
  renderer.render(scene, camera);
});

for (const id of Object.keys(SYSTEM)) {
  const lift = { api: 4.2, mongodb: 4.2, neo4j: 6.4, redis: 3 }[id];
  addLabel("waterworks", id, PLACES[id].clone().add(new THREE.Vector3(0, lift, 0)));
  labelText(id, SYSTEM[id][0], "checking");
}
addLabel("waterworks", "you", PLACES.you.clone().add(new THREE.Vector3(0, 1.6, 0)));
labelText("you", "This page", "");
labels.at(-1).element.disabled = true;
works.setState({});
resize();
camera.position.set(0, 46, 95);
controls.target.set(0, 4, 0);
drawPanel();
healthLoop();
liveLoop();
