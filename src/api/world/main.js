import * as THREE from "three";
import { OrbitControls } from "./vendor/OrbitControls.js";
import { Client } from "./client.js";
import { FRONT, PlotModel, land } from "./plots.js";
import { HEIGHTS, KINDS, NEW_READING, NO_ANSWER, Network, PLACES, route } from "./network.js";

const $ = (id) => document.getElementById(id);
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
const HOUR = 3600000;
const READINGS = {
  air_temperature_c: ["Air temperature", "°C"], air_humidity_pct: ["Air humidity", "%"],
  soil_moisture_pct: ["Soil moisture", "%"], rainfall_mm: ["Rainfall", "mm"],
  soil_salinity_ds_m: ["Soil salinity", "dS/m"],
};
const SYSTEM = {
  api: ["API", "FastAPI. The only part that talks to the databases."],
  mongodb: ["MongoDB", "Plots, sensor readings, and descriptions of problems and treatments."],
  redis: ["Redis", "Cache of recent answers. The system works without it, only slower."],
  neo4j: ["Neo4j", "Knowledge graph: varieties, problems, conditions, symptoms, treatments."],
};
const CLIENTS = { browser: "This page", sensors: "Sensors" };

// ---------- State ----------
const client = new Client();
const plots = new Map(); // id -> { info, model, reading, alerts, advice }
const state = {
  level: "plots", picked: null, replay: false, playing: false, time: 0, start: 0, end: 0,
  health: {}, known: {}, cluster: null, layout: "", log: [], stats: {}, events: [], graph: null, searching: false, loaded: false,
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
Object.assign(controls, { enableDamping: !still, enablePan: false, minDistance: 12, maxDistance: 85 });

const sky = new THREE.Mesh(new THREE.SphereGeometry(300, 32, 20), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, toneMapped: false,
  uniforms: { top: { value: new THREE.Color() }, horizon: { value: new THREE.Color() } },
  vertexShader: "varying vec3 dir; void main(){ dir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
  fragmentShader: `uniform vec3 top, horizon; varying vec3 dir;
    void main(){
      vec3 above = mix(horizon, top, smoothstep(-0.05, 0.55, dir.y));
      gl_FragColor = vec4(above, 1.0);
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
Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 24, bottom: -24, near: 1, far: 140 });
const hemi = new THREE.HemisphereLight("#fff", "#8d7a5c", 1);
scene.add(sun, hemi);
const disc = new THREE.Mesh(new THREE.SphereGeometry(7, 24, 16), new THREE.MeshBasicMaterial({ toneMapped: false }));
scene.add(disc);

scene.add(land());
scene.fog = new THREE.Fog("#fff", 60, 230);
const network = new Network();

const LIGHT = [ // sun height, top of sky, horizon, light color, light strength, ambient
  [-0.35, "#1d2c63", "#4a5a9c", "#a9beff", 1.4, 1.1],
  [-0.05, "#3b4a8c", "#d98a86", "#ffb08a", 1.5, 1.5],
  [0.18, "#4f8fc6", "#ffd0a0", "#ffc890", 2.8, 1.6],
  [0.6, "#3f9bd1", "#d3ecee", "#fff1d8", 3.6, 1.8],
].map(([h, a, b, c, s, m]) => ({ h, top: new THREE.Color(a), horizon: new THREE.Color(b), light: new THREE.Color(c), s, m }));

const OVERCAST = new THREE.Color("#8c97a3");
function setDaylight(time, rain) {
  const hour = (time / HOUR + 1) % 24; // Tunisia is one hour ahead of UTC
  const angle = (hour - 6) / 12 * Math.PI, height = Math.sin(angle);
  let i = LIGHT.findIndex((l) => height < l.h);
  i = i === -1 ? LIGHT.length - 1 : Math.max(1, i);
  const a = LIGHT[i - 1], b = LIGHT[i], t = THREE.MathUtils.clamp((height - a.h) / (b.h - a.h), 0, 1);
  sky.material.uniforms.top.value.lerpColors(a.top, b.top, t);
  sky.material.uniforms.horizon.value.lerpColors(a.horizon, b.horizon, t);
  // Rain covers the sky and softens the light.
  const gray = OVERCAST.clone().multiplyScalar(THREE.MathUtils.clamp(height + 0.55, 0.12, 1));
  sky.material.uniforms.top.value.lerp(gray, rain * 0.75);
  sky.material.uniforms.horizon.value.lerp(gray, rain * 0.6);
  scene.fog.color.copy(sky.material.uniforms.horizon.value);
  sun.color.lerpColors(a.light, b.light, t);
  sun.intensity = THREE.MathUtils.lerp(a.s, b.s, t) * (1 - rain * 0.6);
  hemi.intensity = THREE.MathUtils.lerp(a.m, b.m, t);
  // At night the same light becomes the moon, on the other side of the sky.
  const night = height < -0.05, side = night ? -1 : 1;
  sun.position.set(Math.cos(angle) * -45 * side, 14 + Math.abs(height) * 45, 28);
  disc.position.set(Math.cos(angle) * -150 * side, 12 + Math.abs(height) * 75, -190);
  disc.material.color.set(night ? "#eef2ff" : "#fff0c4");
  disc.scale.setScalar(night ? 0.65 : 1);
  stars.material.opacity = THREE.MathUtils.clamp(-height * 3, 0, 0.9) * (1 - rain);
  disc.visible = rain < 0.3;
}

// ---------- Camera ----------
let flight = null;
const hasSidePanel = () => innerWidth > 1000;
const freeAspect = () => (hasSidePanel() ? innerWidth - 372 : innerWidth) / innerHeight;
const room = () => Math.max(1, 1.55 / freeAspect());
function setReach() {
  const plotsView = state.level === "plots", spread = plotsView ? Math.max(1, plots.size / 3) : 1;
  controls.maxDistance = 75 * spread * room();
  // Stay above the ground, and in front of the hills.
  controls.maxPolarAngle = 1.46;
  controls.minAzimuthAngle = plotsView ? -1.1 : -Infinity;
  controls.maxAzimuthAngle = plotsView ? 1.1 : Infinity;
  scene.fog.near = 60 * spread * room();
  scene.fog.far = 230 * spread * room();
  Object.assign(network.scene.fog, { near: 75 * room(), far: 170 * room() });
}
function view(level, picked) {
  // The panel covers part of the window, so fit the scene in what is left.
  const wide = room(), V = (x, y, z) => new THREE.Vector3(x, y, z);
  if (level === "plots") {
    const plot = plots.get(picked);
    if (plot) {
      const { x } = plot.model.group.position;
      return [V(x * 1.05, 7, FRONT + 18 * wide), V(x, 1.8, FRONT - 4)];
    }
    const spread = Math.max(1, plots.size / 3);
    return [V(0, 11.5 * spread * Math.sqrt(wide), 43 * wide * spread), V(0, 3.6, 0)];
  }
  const p = SYSTEM[picked] && PLACES[picked];
  if (p && !(picked === "mongodb" && state.cluster)) return [V(p.x - 4, 10, p.z + 17 * wide), V(p.x, 2.8, p.z)];
  if (picked === "mongodb" && state.cluster) return [V(3.5, 18 * Math.sqrt(wide), -15 + 30 * wide), V(5.5, 1.5, -15.5)];
  if (state.cluster) return [V(-5 * wide, 33 * wide, 33 * wide), V(0.4, 0, -4.4)];
  return [V(-5 * wide, 25 * wide, 31 * wide), V(0.2, 1.2, 0.2)];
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
function addLabel(level, id, point, target = id) {
  const element = document.createElement("button");
  element.className = "label";
  element.addEventListener("click", () => pick(target));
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
const projected = new THREE.Vector3(), tagElements = [];
function moveTo(element, point, up) {
  projected.copy(point).project(camera);
  const x = (projected.x + 1) / 2 * innerWidth, y = (1 - projected.y) / 2 * innerHeight;
  element.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, ${up})`;
  return projected.z;
}
function placeLabels() {
  const tags = state.level === "system" ? network.tags : [];
  while (tagElements.length < tags.length) {
    const element = document.createElement("span");
    $("labels").append(element);
    tagElements.push(element);
  }
  tagElements.forEach((element, i) => {
    const tag = tags[i];
    element.className = tag ? `tag${tag.failed ? " failed" : ""}${tag.minor ? " minor" : ""}` : "tag away";
    if (!tag) return;
    if (element.textContent !== tag.text) element.textContent = tag.text;
    moveTo(element, tag.at, tag.below ? "26px" : "calc(-100% - 14px)");
  });
  for (const { level, id, point, element } of labels) {
    const replaced = id === "mongodb" && state.cluster; // the cluster has its own labels
    const away = level !== state.level || replaced || moveTo(element, point, "-50%") > 1;
    element.classList.toggle("away", away);
    element.tabIndex = away ? -1 : 0;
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
  const silent = (state.health.cluster?.shards ?? []).filter((s) => !s.answers).map((s) => s.name);
  const start = `Run: docker compose ${state.cluster ? "--profile cluster " : ""}up -d --wait`;
  if (api === "down") return "The API is not answering. Start it, and this page reconnects by itself.";
  if (!api) return "Checking the system…";
  if (silent.length && neo4j === "up") {
    const lost = state.health.cluster.shards.filter((s) => s.members.every((m) => m.role === "down")).map((s) => s.name);
    if (lost.length) return `Every copy of ${lost.join(" and ")} is down, so part of the data is missing. ${start}`;
    return `${silent.join(" and ")} ${silent.length > 1 ? "are" : "is"} not answering. If only the primary crashed, a new one takes over in about 10 seconds.`;
  }
  if (mongodb === "down" && neo4j === "up" && state.health.cluster?.config?.members.every((m) => m.role === "down")) {
    return `The config server is down, so the router cannot find the data. ${start}`;
  }
  const down = [mongodb === "down" && "MongoDB", neo4j === "down" && "Neo4j"].filter(Boolean);
  if (down.length) return `${down.join(" and ")} ${down.length > 1 ? "are" : "is"} down, so some answers are missing. ${start}`;
  if (redis === "down") return "Redis is down. Everything still works, but answers are slower.";
  const stopped = stoppedMembers();
  if (stopped.length) return `${stopped.join(" and ")} ${stopped.length > 1 ? "are" : "is"} down. No data is missing: the other copies answer.`;
  return "Everything is running.";
}

// After a crash the router still lists the old primary for a while, although it does not answer.
const memberRole = (set, member) => (member?.role === "primary" && !set.answers ? "no answer" : member?.role);
const stoppedMembers = () => (state.health.cluster?.shards ?? []).flatMap((s) => s.members).filter((m) => m.role === "down").map((m) => m.name);
const clock = (time) => new Date(time).toLocaleTimeString("en-GB");
function systemPanel() {
  const failing = Object.values(state.health).includes("down");
  const parts = [h("h2", {}, "System"), h("p", { className: failing ? "alarm" : stoppedMembers().length ? "caution" : "" }, systemHeadline())];
  parts.push(h("ul", {}, ...Object.entries(SYSTEM).map(([id, [name, role]]) => {
    const now = state.health[id];
    return h("li", {}, h("b", { className: `state ${now ?? ""}` }, `${name}: ${now ?? "unknown"}`),
      state.picked === id ? h("div", { className: "small" }, role) : null);
  })));

  if (state.cluster) {
    const now = state.health.cluster;
    parts.push(h("h3", {}, "MongoDB cluster"), h("table", {}, ...state.cluster.shards.map((shard, i) => h("tr", {},
      h("td", {}, shard.name),
      ...shard.members.map(({ name }, k) => {
        const role = memberRole(now?.shards[i], now?.shards[i]?.members[k]) ?? "unknown";
        return h("td", { className: `member ${role === "no answer" ? "down" : role}`, title: name }, `${name.replace(shard.name, "")} ${role}`);
      })))));
  }
  if (state.picked === "redis") {
    const keys = network.cachedKeys();
    parts.push(h("h3", {}, "Cached keys this page has seen"), keys.length
      ? h("table", {}, ...keys.map(([key, left]) => h("tr", {}, h("td", {}, key), h("td", {}, left === null ? "time unknown" : `${left} s left`))))
      : h("p", { className: "small" }, "None right now."));
  }
  if (state.picked === "neo4j" && state.graph) {
    parts.push(h("h3", {}, "Used by these plots"), h("table", {}, ...Object.entries(state.graph).map(([name, count]) =>
      h("tr", {}, h("td", {}, name), h("td", {}, String(count))))));
  }
  if (state.events.length) {
    parts.push(h("h3", {}, "Status changes"), h("table", {}, ...state.events.map((e) =>
      h("tr", {}, h("td", {}, e.text), h("td", {}, clock(e.time))))));
  }

  parts.push(h("h3", {}, "Latest requests"), h("table", {}, ...state.log.map((r) =>
    h("tr", { className: r.failed ? "failed" : "" }, h("td", {}, r.text), h("td", {}, r.result), h("td", {}, r.ms)))));
  const rows = ["HIT", "MISS", "BYPASS", "Not cached"].filter((k) => state.stats[k]).map((k) =>
    h("tr", {}, h("td", {}, k), h("td", {}, String(state.stats[k].count)), h("td", {}, `${middleOf(state.stats[k].ms).toFixed(0)} ms`)));
  if (rows.length) {
    parts.push(h("h3", {}, "Response time by cache result"), h("table", {},
      h("tr", {}, h("th", {}, "Cache"), h("th", {}, "Count"), h("th", { title: "Half of the answers were faster than this" }, "Median")), ...rows));
  }
  parts.push(h("ul", { className: "key" }, ...[["read", "Page request"], ["write", "New reading"], ["health", "Health check"], ["error", "Failed"]].map(([kind, name]) => {
    const swatch = h("i");
    swatch.style.background = KINDS[kind];
    return h("li", {}, swatch, name);
  })));
  return parts;
}

const middleOf = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

let panelTimer = null;
function drawPanel() {
  // Many requests can finish together, so redraw once for all of them.
  panelTimer ??= setTimeout(() => {
    panelTimer = null;
    const panel = $("panel"), scroll = panel.scrollTop;
    if (state.level === "system") panel.replaceChildren(...systemPanel());
    else {
      const plot = plots.get(state.picked);
      panel.replaceChildren(...(plot ? plotPanel(plot) : overviewPanel()));
    }
    panel.scrollTop = scroll;
  }, 60);
}
function overviewPanel() {
  if (state.health.api === "down") return [h("h2", {}, "No connection"), h("p", {}, systemHeadline())];
  if (!state.loaded) return [h("h2", {}, "Plots"), h("p", {}, state.health.mongodb === "down" ? systemHeadline() : "Loading the plots…")];
  if (!plots.size) return [h("h2", {}, "No plots yet"), h("p", {}, "Run import_data.py, and they appear here.")];
  return [h("h2", {}, "Plots"),
    h("p", {}, "Weather, light, soil and trees follow the sensor readings of each plot. Click a plot for details."),
    h("ul", {}, ...[...plots.values()].map((p) => {
      const button = h("button", {}, `${p.info.id}: ${statusWord[p.alerts?.status] ?? (p.reading === null ? "No data" : state.searching ? "Searching" : "Loading")}`);
      button.addEventListener("click", () => pick(p.info.id));
      return h("li", {}, button);
    })),
    h("h3", {}, "How to read a plot"),
    h("ul", {},
      h("li", {}, "Blue band in the cut soil: moisture"),
      h("li", {}, "White patches: salt"),
      h("li", {}, "Mist: humidity above 82%"),
      h("li", {}, "Blue drip lines: irrigation"),
      h("li", {}, "Amber border: a watch is active"))];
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
  // The two views are separate places, so jump there and settle in.
  const [position, target] = view(level, null);
  setReach();
  controls.target.copy(target);
  camera.position.copy(position).sub(target).multiplyScalar(still ? 1 : 1.2).add(target);
  fly(1.2);
  drawPanel();
}

// ---------- Requests ----------
const KEYS = { latest: (id) => `plot:${id}:latest`, status: (id) => `plot:${id}:status`, alerts: (id) => `alert:${id}`, recommendation: (id) => `recommendation:${id}` };
function cacheKey(path) {
  const [, group, id, what] = path.split("/");
  if (group === "varieties") return [`knowledge:${id}`, 86400];
  return KEYS[what] ? [KEYS[what](id), 300] : null;
}
function addLog(text, result, ms, failed = false) {
  state.log.unshift({ text, result, ms, failed });
  state.log.length = Math.min(state.log.length, 9);
  if (state.level === "system") drawPanel();
}
client.addEventListener("request", ({ detail: r }) => {
  const reached = r.status !== 0;
  if (reached !== (state.health.api === "up")) setHealth(reached ? { ...state.health, api: "up" } : { api: "down" });
  if (r.path === "/health" && r.ok) setHealth({ api: "up", ...r.data.databases, cluster: r.data.cluster ?? null });
  if (r.silent) return;

  const kind = r.path === "/health" ? "health" : "read";
  network.send(reached ? route(r, network.state.mongos === "down" ? [] : network.shards) : NO_ANSWER(r.path), kind);
  const result = !reached ? "no answer" : `${r.status}${r.cache ? ` ${r.cache}` : ""}`;
  addLog(`GET ${r.path}`, result, reached ? `${r.ms.toFixed(0)} ms` : "", !reached || r.status >= 500);
  if (!r.ok || r.path === "/health") return;
  const key = cacheKey(r.path);
  if (key && r.cache === "MISS") network.remember(key[0], key[1]);
  if (key && r.cache === "HIT") network.remember(key[0], null);
  const stat = state.stats[r.cache ?? "Not cached"] ??= { count: 0, ms: [] };
  stat.count++;
  stat.ms = [...stat.ms.slice(-99), r.ms];
});

// Keeps the drawing of the MongoDB cluster in step with what the API reports.
function followCluster(health) {
  const { cluster } = health;
  // Without an answer from the router, keep the last drawing instead of guessing.
  if (cluster || health.mongodb === "up") {
    const parts = cluster ? [cluster.config, ...cluster.shards].filter(Boolean) : [];
    const layout = parts.map((s) => `${s.name}:${s.members.map((m) => m.name)}`).join(";");
    if (layout !== state.layout) {
      const was = Boolean(state.cluster);
      state.layout = layout;
      state.cluster = cluster ?? null;
      for (let i = labels.length - 1; i >= 0; i--) if (labels[i].part) labels.splice(i, 1)[0].element.remove();
      for (const [name, point] of network.drawCluster(state.cluster)) {
        addLabel("system", name, point, "mongodb");
        Object.assign(labels.at(-1), { part: true }).element.classList.add("part");
        if (state.cluster.shards.some((s) => s.members.some((m) => m.name === name))) labels.at(-1).element.classList.add("copy");
      }
      if (was !== Boolean(cluster) && state.level === "system") fly();
    }
  }
  const all = { ...health }, secondaries = new Set();
  delete all.cluster;
  if (state.cluster) {
    all.mongos = cluster ? "up" : health.api === "up" ? health.mongodb : undefined;
    labelText("mongos", "mongos", all.mongos ?? "unknown", all.mongos === "down" ? "down" : "");
    for (const set of [state.cluster.config, ...state.cluster.shards].filter(Boolean)) {
      const isConfig = set === state.cluster.config;
      const seen = isConfig ? cluster?.config : cluster?.shards.find((s) => s.name === set.name);
      const works = seen?.answers;
      if (!isConfig) {
        all[set.name] = seen && (works ? "up" : "down");
        labelText(set.name, set.name, !seen ? "unknown" : works ? "" : "not answering", seen && !works ? "down" : "");
      }
      for (const { name } of set.members) {
        const role = memberRole(seen, seen?.members.find((m) => m.name === name)), before = state.known[name];
        const failed = role === "down" || role === "no answer";
        all[name] = failed ? "down" : role && role !== "starting" ? "up" : undefined;
        if (role === "secondary") secondaries.add(name);
        // Short names, so the labels of a shard fit next to each other.
        if (isConfig) labelText(name, name, role === "primary" ? "up" : role ?? "unknown", failed ? "down" : "");
        else labelText(name, name.replace(set.name, ""), role === "secondary" ? "" : role ?? "", failed ? "down" : "");
        if (!role || role === before) continue;
        const text = role === "no answer" ? "does not answer" : role === "down" ? (before === "no answer" ? null : "went down")
          : role === "primary" ? (before === "no answer" ? "answers again" : isConfig ? "is back" : "is the new primary") : before === "down" || before === "no answer" ? "is back" : null;
        if (before && text) state.events.unshift({ text: `${name} ${text}`, time: Date.now() });
        state.known[name] = role;
      }
    }
  }
  network.setState(all, secondaries);
}

function setHealth(health) {
  const before = state.health;
  if (JSON.stringify(health) === JSON.stringify(before)) return;
  state.health = health;
  for (const [id, [name]] of Object.entries(SYSTEM)) {
    const now = health[id];
    if (now && now !== state.known[id]) {
      if (state.known[id] || now === "down") state.events.unshift({ text: `${name} ${now === "down" ? "went down" : "is up again"}`, time: Date.now() });
      state.known[id] = now;
    }
  }
  followCluster(health);
  state.events.length = Math.min(state.events.length, 6);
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
function showAlerts(plot, alerts) {
  plot.alerts = alerts;
  plot.model.setWatch(alerts.status === "watch");
  drawPlotLabel(plot);
  drawPanel();
}
function clearAlerts(plot) {
  plot.alerts = plot.advice = null;
  plot.model.setWatch(false);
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
    network.send(NEW_READING, "write");
    network.forget((key) => key.split(":").includes(id));
    plot.model.received();
    addLog(`POST /measurements, ${id}`, "stored", "");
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
    await pause(state.health.api === "up" && !state.cluster ? 5000 : 3000);
  }
}

async function loadPlots() {
  const { ok, data } = await client.get("/plots");
  if (!ok) return;
  state.loaded = true;
  if (!data.length) return drawPanel();
  // Side by side, with the same gap between them, centered.
  const models = data.map((info, i) => new PlotModel(info, i)), GAP = 3;
  let x = -(models.reduce((sum, m) => sum + m.size, 0) + GAP * (models.length - 1)) / 2;
  data.forEach((info, i) => {
    const model = models[i];
    model.group.position.x = x + model.size / 2;
    x += model.size + GAP;
    scene.add(model.group);
    plots.set(info.id, { info, model });
    addLabel("plots", info.id, model.group.position.clone().setY(4.6));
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
    const count = (pick) => new Set(known.flatMap((k) => k.problems.flatMap(pick))).size;
    state.graph = {
      Varieties: known.length, Problems: count((p) => [p.id]), Conditions: count((p) => p.conditions.map((c) => c.name)),
      Symptoms: count((p) => p.symptoms), Treatments: count((p) => p.treatments.map((t) => t.name)),
    };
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
    // Move the plots along, so the search looks like the year passing by.
    ids.forEach((id, i) => { if (answers.at(-1)[i].data.status === "ok") clearAlerts(plots.get(id)); });
    goTo(times.at(-1), false, false);
    $("notice").textContent = "Searching for the next watch…";
  }
  const stopped = !state.searching;
  state.searching = false;
  $("next").textContent = "Find next watch";
  if (!state.replay) return;
  if (found === "error") $("notice").textContent = "The API stopped answering, so the search ended. Look at the System view.";
  else if (found) {
    goTo(found);
    $("notice").textContent = `Found a watch on ${when(found)}, checking every 3 hours.`;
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
  const cold = new THREE.Color("#5f93c4"), hot = new THREE.Color("#d9582f"), c = new THREE.Color();
  for (const [day, d] of days) {
    const x = (day * 86400000 - state.start) / span * width;
    ctx.fillStyle = c.lerpColors(cold, hot, THREE.MathUtils.clamp((d.high - 12) / 26, 0, 1)).getStyle();
    ctx.fillRect(x, y(d.high), w, Math.max(2, y(d.low) - y(d.high)));
    if (d.rain >= 1) {
      ctx.fillStyle = "#2467d6";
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
  const groups = state.level === "plots" ? [...plots.values()].map((p) => p.model.group) : Object.values(network.nodes).map((n) => n.group);
  let object = ray.intersectObjects(groups, true).find((hit) => !hit.object.isSprite && !hit.object.isLineSegments)?.object;
  while (object && !object.userData.pick) object = object.parent;
  const id = object?.userData.pick.id;
  return id in CLIENTS ? null : id;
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
let lastHour = 0, rain = 0;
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
  const levels = [...plots.values()].map((p) => p.model.rainLevel > 0 ? 0.5 + p.model.rainLevel / 2 : 0);
  rain += ((levels.reduce((a, b) => a + b, 0) / (levels.length || 1)) - rain) * (1 - Math.exp(-dt * 2));
  setDaylight(state.replay && state.time ? state.time : live || 9 * HOUR, rain);

  if (flight) {
    flight.t = flight.seconds ? Math.min(1, flight.t + dt / flight.seconds) : 1;
    const ease = flight.t * flight.t * (3 - 2 * flight.t);
    camera.position.lerpVectors(flight.from, flight.position, ease);
    controls.target.lerpVectors(flight.look, flight.target, ease);
    if (flight.t === 1) flight = null;
  }
  controls.update();
  sky.position.copy(camera.position);
  const plotsView = state.level === "plots";
  // Dark title on a bright background, light title at night.
  document.body.classList.toggle("bright", !plotsView || sky.material.uniforms.horizon.value.g > 0.3);
  if (plotsView) for (const { model } of plots.values()) model.update(dt, time, still);
  network.update(dt, time, still);
  placeLabels();
  renderer.render(plotsView ? scene : network.scene, camera);
});

for (const id of [...Object.keys(SYSTEM), ...Object.keys(CLIENTS)]) {
  addLabel("system", id, PLACES[id].clone().setY(HEIGHTS[id]));
  labelText(id, SYSTEM[id]?.[0] ?? CLIENTS[id], SYSTEM[id] ? "checking" : "");
  labels.at(-1).element.disabled = id in CLIENTS;
}
resize();
camera.position.set(0, 26, 72);
controls.target.set(0, 1, 0);
drawPanel();
healthLoop();
liveLoop();
