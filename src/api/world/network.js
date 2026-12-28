// The system as developers know it: clients, one API server, three databases, and the
// requests between them. Gray means healthy or unknown; only a failure is red.
import * as THREE from "three";

const V = (x, y, z) => new THREE.Vector3(x, y, z);
export const PLACES = {
  browser: V(-15, 0, -4.5), sensors: V(-15, 0, 6), api: V(-1, 0, 0),
  mongodb: V(9.5, 0, -10), redis: V(16, 0, -0.5), neo4j: V(9.5, 0, 10),
};
export const HEIGHTS = { browser: 4.7, sensors: 3.6, api: 7.6, mongodb: 6.6, redis: 6.6, neo4j: 6.6 };
export const KINDS = { read: "#2467d6", write: "#7b3fc4", health: "#77838f", error: "#d92d20" };
const BODY = "#3a4653", RED = "#d92d20", OK = "#22a05a", IDLE = "#97a2ad", CABLE = "#a9b3bd";
const LEG_SECONDS = 0.95;

const paint = (hex, extra = {}) => new THREE.MeshStandardMaterial({ color: hex, roughness: 0.5, metalness: 0.15, ...extra });

function roundedBox(width, height, depth, radius = 0.15) {
  const w = width / 2 - 0.04, h = height / 2 - 0.04, r = radius;
  const shape = new THREE.Shape();
  shape.moveTo(-w + r, -h);
  shape.lineTo(w - r, -h).quadraticCurveTo(w, -h, w, -h + r).lineTo(w, h - r).quadraticCurveTo(w, h, w - r, h);
  shape.lineTo(-w + r, h).quadraticCurveTo(-w, h, -w, h - r).lineTo(-w, -h + r).quadraticCurveTo(-w, -h, -w + r, -h);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: depth - 0.08, bevelSize: 0.04, bevelThickness: 0.04, bevelSegments: 3, curveSegments: 6 });
  return geometry.translate(0, 0, -(depth - 0.08) / 2);
}

// A cable made of straight runs with rounded corners.
class Route extends THREE.Curve {
  constructor(corners) {
    super();
    this.points = [corners[0]];
    for (let i = 1; i < corners.length - 1; i++) {
      const at = corners[i], before = at.clone().add(corners[i - 1].clone().sub(at).setLength(1)), after = at.clone().add(corners[i + 1].clone().sub(at).setLength(1));
      this.points.push(...new THREE.QuadraticBezierCurve3(before, at, after).getPoints(8));
    }
    this.points.push(corners.at(-1));
    this.sums = [0];
    for (let i = 1; i < this.points.length; i++) this.sums.push(this.sums[i - 1] + this.points[i].distanceTo(this.points[i - 1]));
  }
  getPoint(t, target = new THREE.Vector3()) {
    const want = THREE.MathUtils.clamp(t, 0, 1) * this.sums.at(-1);
    let i = 1;
    while (i < this.sums.length - 1 && this.sums[i] < want) i++;
    return target.lerpVectors(this.points[i - 1], this.points[i], (want - this.sums[i - 1]) / (this.sums[i] - this.sums[i - 1] || 1));
  }
}

// The steps a request takes, inferred from its X-Cache answer. The API does not say which
// shard answered, so requests stop at the router. Only the health check asks every shard.
export function route({ path, cache, status, ms }, shards = []) {
  const step = (from, to, text) => ({ from, to, text });
  const start = [step("browser", "api", `GET ${path}`)];
  const back = [step("api", "browser", `${status}, ${ms.toFixed(0)} ms`)];
  if (path === "/health") {
    const names = ["mongodb", "redis", "neo4j"];
    const [ask, answer] = [names.map((n) => step("api", n, "ping")), names.map((n) => step(n, "api", "ok"))];
    if (!shards.length) return [start, ask, answer, back];
    return [start, ask, [...shards.map((s) => step("mongos", s, "ping")), ...answer.slice(1)],
      shards.map((s) => step(s, "mongos", "ok")), answer.slice(0, 1), back];
  }
  const ask = [step("api", "redis", "Look up key")];
  const mongo = [[step("api", "mongodb", "Query")], [step("mongodb", "api", "Documents")]];
  if (cache === "HIT") return [start, ask, [step("redis", "api", "HIT")], back];
  if (cache === "MISS") {
    const graph = path.startsWith("/varieties") ? [[step("api", "neo4j", "Cypher query")], [step("neo4j", "api", "Records")]] : [];
    return [start, ask, [step("redis", "api", "MISS")], ...graph, ...mongo, [step("api", "redis", "Store answer")], back];
  }
  return [start, ...mongo, back]; // never cached, or the cache was skipped
}
export const NO_ANSWER = (path) => [[{ from: "browser", to: "api", text: `GET ${path}` }]];
export const NEW_READING = [
  [{ from: "sensors", to: "api", text: "POST /measurements" }],
  [{ from: "api", to: "mongodb", text: "Insert" }, { from: "api", to: "redis", text: "Delete old keys" }],
];

export class Network {
  constructor() {
    this.scene = new THREE.Scene();
    this.nodes = {};
    this.cables = new Map();
    this.flows = [];
    this.waiting = [];
    this.gap = 0;
    this.state = {};
    this.keys = new Map(); // cached answers this page has seen -> time they expire
    this.shards = []; // names, only with a MongoDB cluster
    this.tags = []; // what each packet carries, placed on screen by main.js
    this.busy = 0;
    this.#room();
    this.#browser();
    this.#sensors();
    this.#server();
    this.#database("mongodb", this.#documentSign());
    this.#database("redis", this.#boltSign());
    this.#database("neo4j", this.#graphSign());
    const y = 0.14;
    this.#cable("browser", "api", [V(-12.4, y, -4.5), V(-8, y, -4.5), V(-8, y, -0.9), V(-3.6, y, -0.9)]);
    this.#cable("sensors", "api", [V(-13, y, 6), V(-8, y, 6), V(-8, y, 0.9), V(-3.6, y, 0.9)]);
    this.#cable("api", "mongodb", [V(1.6, y, -1), V(4, y, -1), V(4, y, -10), V(6.7, y, -10)]);
    this.#cable("api", "redis", [V(1.6, y, 0.2), V(13.2, y, 0.2)]);
    this.#cable("api", "neo4j", [V(1.6, y, 1.4), V(4, y, 1.4), V(4, y, 10), V(6.7, y, 10)]);
    this.packets = new THREE.InstancedMesh(roundedBox(0.95, 0.6, 0.6, 0.1), new THREE.MeshStandardMaterial({ roughness: 0.4 }), 200);
    this.packets.frustumCulled = false;
    this.packets.castShadow = true;
    this.packets.count = 0;
    this.packets.setColorAt(0, new THREE.Color()); // creates the color buffer
    this.scene.add(this.packets);
    this.setState({});
  }

  #room() {
    const air = "#e6eaee";
    this.scene.background = new THREE.Color(air);
    this.scene.fog = new THREE.Fog(air, 75, 170);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(500, 500), new THREE.MeshStandardMaterial({ color: "#dfe4e9", roughness: 0.9 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    const grid = new THREE.GridHelper(240, 120, "#c6cdd5", "#c6cdd5");
    grid.position.y = 0.01;
    grid.material.transparent = true;
    grid.material.opacity = 0.55;
    const key = new THREE.DirectionalLight("#fff", 2.6);
    key.position.set(-14, 30, 18);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = 0.04;
    key.shadow.radius = 5;
    Object.assign(key.shadow.camera, { left: -30, right: 32, top: 30, bottom: -24, near: 1, far: 100 });
    this.scene.add(floor, grid, key, new THREE.HemisphereLight("#fff", "#c3cbd4", 2.2));
  }

  #node(name, width, depth, place = PLACES[name], pick = name) {
    const group = new THREE.Group();
    group.position.copy(place);
    group.userData.pick = { kind: "system", id: pick };
    const plate = paint("#f7f9fa", { roughness: 0.8, metalness: 0 });
    const base = new THREE.Mesh(roundedBox(width, depth, 0.2, 0.5), plate);
    base.rotation.x = -Math.PI / 2;
    base.position.y = 0.1;
    base.receiveShadow = true;
    group.add(base);
    this.scene.add(group);
    this.nodes[name] = { group, plate, bodies: [], lamps: [] };
    return group;
  }
  #body(name, hex, extra) {
    const material = paint(hex, extra);
    this.nodes[name].bodies.push({ material, color: material.color.clone() });
    return material;
  }
  #lamp(name) {
    const material = new THREE.MeshStandardMaterial({ color: IDLE, emissive: IDLE, emissiveIntensity: 0.4, roughness: 0.4 });
    this.nodes[name].lamps.push(material);
    return material;
  }
  #put(group, geometry, material, x, y, z) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  }

  #browser() {
    const group = this.#node("browser", 5.2, 3.6), dark = paint("#2b343e"), metal = paint("#b4bcc5", { metalness: 0.4 });
    this.#put(group, roundedBox(1.9, 1.2, 0.12), metal, 0, 0.27, 0).rotation.x = -Math.PI / 2;
    this.#put(group, roundedBox(0.4, 1.3, 0.15), metal, 0, 0.9, -0.2);
    this.#put(group, roundedBox(4.2, 2.6, 0.2), dark, 0, 2.6, 0);
    // The page itself, drawn small.
    const canvas = document.createElement("canvas");
    canvas.width = 400;
    canvas.height = 240;
    const ctx = canvas.getContext("2d");
    const box = (hex, x, y, w, h) => { ctx.fillStyle = hex; ctx.fillRect(x, y, w, h); };
    box("#fff", 0, 0, 400, 240);
    box("#1f6f54", 0, 0, 400, 30);
    box("#e9edf1", 16, 46, 240, 178);
    [0.3, 0.55, 0.42, 0.75, 0.6, 0.9].forEach((v, i) => box("#2467d6", 34 + i * 36, 206 - v * 130, 22, v * 130));
    for (let i = 0; i < 6; i++) box("#cbd3db", 274, 50 + i * 30, i % 2 ? 80 : 110, 12);
    const screen = new THREE.CanvasTexture(canvas);
    screen.colorSpace = THREE.SRGBColorSpace;
    const glass = this.#put(group, new THREE.PlaneGeometry(3.95, 2.35), new THREE.MeshBasicMaterial({ map: screen }), 0, 2.6, 0.11);
    glass.castShadow = glass.receiveShadow = false;
  }

  #sensors() {
    const group = this.#node("sensors", 4, 3), shell = paint("#f2f4f6"), dark = paint("#2b343e");
    this.#put(group, roundedBox(2.7, 0.8, 1.7), shell, 0, 0.62, 0);
    for (const x of [-0.95, 0.95]) this.#put(group, new THREE.CylinderGeometry(0.06, 0.08, 1.7, 10), dark, x, 1.8, -0.6);
    for (let i = 0; i < 4; i++) this.#put(group, new THREE.BoxGeometry(0.14, 0.1, 0.04), dark, -0.9 + i * 0.28, 0.62, 0.86);
    this.sensorLamp = new THREE.MeshStandardMaterial({ color: IDLE, emissive: KINDS.write, emissiveIntensity: 0 });
    this.#put(group, new THREE.BoxGeometry(0.4, 0.12, 0.05), this.sensorLamp, 0.85, 0.62, 0.86);
  }

  #server() {
    const group = this.#node("api", 5.4, 4.6);
    this.#put(group, roundedBox(3.9, 6.4, 3.2), this.#body("api", BODY), 0, 3.4, 0);
    const face = this.#body("api", "#55636f"), slot = this.#body("api", "#28313a");
    this.blinkers = [];
    for (let i = 0; i < 7; i++) {
      const y = 1 + i * 0.8;
      this.#put(group, roundedBox(3.4, 0.66, 0.14, 0.06), face, 0, y, 1.62);
      for (let k = 0; k < 6; k++) this.#put(group, new THREE.BoxGeometry(0.27, 0.4, 0.05), slot, -1.35 + k * 0.34, y, 1.7);
      this.#put(group, new THREE.BoxGeometry(0.3, 0.12, 0.05), this.#lamp("api"), 1.4, y, 1.71);
      const light = this.#lamp("api");
      this.blinkers.push(light);
      this.#put(group, new THREE.BoxGeometry(0.12, 0.12, 0.05), light, 1.02, y, 1.71);
    }
  }

  #database(name, sign, place, scale = 1) {
    const group = this.#node(name, 5.4, 5.4, place, place ? "mongodb" : name), body = this.#body(name, BODY), lamp = this.#lamp(name);
    const r = 2.1, h = 1.2, e = 0.12;
    const disk = new THREE.LatheGeometry([[0, 0], [r - e, 0], [r - e * 0.3, e * 0.3], [r, e], [r, h - e], [r - e * 0.3, h - e * 0.3], [r - e, h], [0, h]].map(([x, y]) => new THREE.Vector2(x, y)), 56);
    for (let i = 0; i < 3; i++) {
      this.#put(group, disk, body, 0, 0.24 + i * 1.42, 0);
      if (i) this.#put(group, new THREE.CylinderGeometry(r - 0.1, r - 0.1, 0.24, 56), lamp, 0, 0.13 + i * 1.42, 0);
      this.#put(group, new THREE.SphereGeometry(0.1, 12, 9), lamp, 0.9, 0.84 + i * 1.42, 1.9);
    }
    group.scale.setScalar(scale);
    if (!sign) return;
    const material = this.#body(name, "#6d7b88");
    sign.traverse((o) => { if (o.isMesh) { o.material = material; o.castShadow = true; } });
    sign.position.y = 5.2;
    group.add(sign);
  }
  #documentSign() {
    const group = new THREE.Group();
    [-0.3, 0, 0.3].forEach((z, i) => {
      const page = new THREE.Mesh(roundedBox(0.95, 1.2, 0.09));
      page.position.set((i - 1) * 0.24, (i - 1) * -0.06, z);
      group.add(page);
    });
    return group;
  }
  #boltSign() {
    const shape = new THREE.Shape([[0.15, 0.75], [-0.5, -0.1], [-0.05, -0.1], [-0.2, -0.75], [0.5, 0.15], [0.05, 0.15]].map(([x, y]) => new THREE.Vector2(x, y)));
    return new THREE.Group().add(new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.2, bevelSize: 0.03, bevelThickness: 0.03 })));
  }
  #graphSign() {
    const group = new THREE.Group(), points = [V(-0.7, -0.35, 0), V(0.05, 0.5, 0.1), V(0.75, -0.2, -0.1), V(0, -0.45, 0.4)];
    for (const p of points) {
      const ball = new THREE.Mesh(new THREE.SphereGeometry(0.24, 20, 14));
      ball.position.copy(p);
      group.add(ball);
    }
    for (const [a, b] of [[0, 1], [1, 2], [0, 3], [3, 2], [1, 3]]) {
      const line = points[b].clone().sub(points[a]), rod = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, line.length(), 8));
      rod.position.copy(points[a]).addScaledVector(line, 0.5);
      rod.quaternion.setFromUnitVectors(V(0, 1, 0), line.normalize());
      group.add(rod);
    }
    return group;
  }

  // ---------- MongoDB cluster ----------
  // Draws the cluster found by the API, or the single database when `cluster` is null.
  // Returns the parts that need a label.
  drawCluster(cluster) {
    if (this.clusterParts) {
      for (const name of this.clusterParts) {
        this.scene.remove(this.nodes[name].group);
        delete this.nodes[name];
      }
      for (const [key, cable] of this.cables) if (cable.cluster) {
        this.scene.remove(cable.mesh);
        this.cables.delete(key);
      }
      this.clusterParts = null;
    }
    [this.flows, this.waiting] = [[], []];
    this.shards = cluster ? cluster.shards.map((s) => s.name) : [];
    this.nodes.mongodb.group.visible = this.cables.get("api>mongodb").mesh.visible = !cluster;
    if (!cluster) return [];

    const before = new Set(Object.keys(this.nodes)), known = new Set(this.cables.keys()), parts = [], y = 0.14;
    this.#router();
    parts.push(["mongos", V(6.5, 3.4, -9)]);
    this.#cable("api", "mongos", [V(1.6, y, -1), V(6.5, y, -1), V(6.5, y, -7)]);
    if (cluster.config) {
      const { name } = cluster.config.members[0];
      this.#database(name, null, V(-4.5, 0, -10.5), 0.5);
      parts.push([name, V(-4.5, 3.6, -10.5)]);
      this.#cable("mongos", name, [V(4, y, -9.4), V(-3, y, -9.4)]);
    }
    const widths = cluster.shards.map((s) => s.members.length * 3.4 + 0.8), gap = 1.6;
    let x = 6.5 - (widths.reduce((a, b) => a + b, 0) + gap * (widths.length - 1)) / 2;
    cluster.shards.forEach((shard, i) => {
      const middle = x + widths[i] / 2;
      this.#node(shard.name, widths[i], 4.6, V(middle, 0, -20), "mongodb");
      parts.push([shard.name, V(middle, 0.4, -16.9)]);
      shard.members.forEach((member, k) => {
        const at = V(x + 0.4 + 3.4 * (k + 0.5), 0.12, -20);
        this.#database(member.name, null, at, 0.55);
        this.nodes[member.name].plate.visible = false; // the shard has one plate for all
        parts.push([member.name, at.clone().setY(4)]);
      });
      const out = 6.5 + (i - (widths.length - 1) / 2) * 1.4;
      this.#cable("mongos", shard.name, Math.abs(out - middle) < 2.5 ? [V(out, y, -11), V(out, y, -17.6)]
        : [V(out, y, -11), V(out, y, -14), V(middle, y, -14), V(middle, y, -17.6)]);
      x += widths[i] + gap;
    });
    this.clusterParts = Object.keys(this.nodes).filter((name) => !before.has(name));
    for (const [key, cable] of this.cables) if (!known.has(key)) cable.cluster = true;
    return parts;
  }
  #router() {
    const group = this.#node("mongos", 5, 3.8, V(6.5, 0, -9), "mongodb");
    const port = this.#body("mongos", "#28313a");
    this.#put(group, roundedBox(4.2, 1.6, 2.8), this.#body("mongos", BODY), 0, 1.02, 0);
    for (let row = 0; row < 2; row++) for (let i = 0; i < 6; i++) {
      this.#put(group, new THREE.BoxGeometry(0.36, 0.34, 0.05), port, -1.6 + i * 0.46, 0.75 + row * 0.5, 1.42);
    }
    for (let i = 0; i < 3; i++) this.#put(group, new THREE.BoxGeometry(0.2, 0.14, 0.05), this.#lamp("mongos"), 1.35 + i * 0.27, 1.25, 1.42);
  }

  #cable(from, to, corners) {
    const curve = new Route(corners), material = new THREE.MeshStandardMaterial({ color: CABLE, roughness: 0.6 });
    const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 120, 0.13, 10), material);
    mesh.castShadow = mesh.receiveShadow = true;
    this.scene.add(mesh);
    this.cables.set(`${from}>${to}`, { mesh, from, to, curve, material, glow: 0, tint: new THREE.Color(CABLE), rest: new THREE.Color(CABLE) });
  }

  send(steps, kind) {
    // In a cluster, everything for MongoDB goes to the router.
    if (this.shards.length) {
      const swap = (name) => (name === "mongodb" ? "mongos" : name);
      steps = steps.map((leg) => leg.map((s) => ({ ...s, from: swap(s.from), to: swap(s.to) })));
    }
    if (this.waiting.length < 14) this.waiting.push({ steps, kind, time: 0 });
  }

  // `ttl` is null when the time left is unknown, for keys that existed before this page.
  remember(key, ttl) {
    const now = performance.now(), known = this.keys.get(key);
    if (ttl) this.keys.set(key, now + ttl * 1000);
    else if (!(known > now)) this.keys.set(key, Infinity);
  }
  forget(test) {
    for (const key of this.keys.keys()) if (test(key)) this.keys.delete(key);
  }
  cachedKeys() {
    const now = performance.now();
    return [...this.keys].filter(([, end]) => end > now).map(([key, end]) => [key, end === Infinity ? null : Math.round((end - now) / 1000)]);
  }

  // state: { api, mongodb, neo4j, redis } with "up", "down" or undefined when unknown.
  // In a cluster also the router, the shards and their members; `lighter` lists the secondaries.
  setState(state, lighter = new Set()) {
    // Packets still on the way were answered before the failure, so do not show them as failed.
    if (Object.keys(state).some((name) => state[name] === "down" && this.state[name] !== "down")) [this.flows, this.waiting] = [[], []];
    this.state = state;
    if (state.redis === "down") this.keys.clear();
    for (const [name, { bodies, lamps, plate }] of Object.entries(this.nodes)) {
      const now = state[name], down = now === "down", fixed = name === "browser" || name === "sensors";
      for (const { material, color } of bodies) {
        material.color.copy(color);
        if (down) material.color.lerp(new THREE.Color(RED), 0.88);
        else if (!now) material.color.lerp(new THREE.Color("#c3cad1"), 0.7);
        else if (lighter.has(name)) material.color.lerp(new THREE.Color("#c3cad1"), 0.42);
        material.emissive.set(down ? RED : "#000");
      }
      for (const lamp of lamps) {
        lamp.color.set(down ? "#ffd2cd" : now ? OK : IDLE);
        lamp.emissive.set(down ? "#ff6a5c" : now ? OK : IDLE);
      }
      if (!fixed) plate.color.set(down ? "#f6b3ac" : "#f7f9fa");
    }
    for (const cable of this.cables.values()) {
      const end = cable.to === "api" ? "api" : cable.to;
      cable.rest.set(state[end] === "down" ? RED : CABLE);
    }
  }

  update(dt, time, still) {
    const pulse = still ? 0.3 : 0.25 + (Math.sin(time * 4) + 1) * 0.2;
    for (const [name, { bodies }] of Object.entries(this.nodes)) {
      for (const { material } of bodies) material.emissiveIntensity = this.state[name] === "down" ? pulse : 0;
    }
    this.busy = Math.max(0, this.busy - dt);
    this.blinkers.forEach((lamp, i) => {
      const on = !still && this.busy > 0 && this.state.api === "up" && Math.sin(time * 23 + i * 2.7) > 0;
      lamp.emissiveIntensity = on ? 2.2 : 0.4;
    });
    this.sensorLamp.emissiveIntensity = Math.max(0, this.sensorLamp.emissiveIntensity - dt);

    // Start requests one after the other, faster when many are waiting.
    this.gap -= dt;
    if (this.waiting.length && this.gap <= 0) {
      const flow = this.waiting.shift();
      this.flows.push(flow);
      this.gap = Math.max(0.15, 0.75 - this.waiting.length * 0.1);
      if (flow.kind === "write") this.sensorLamp.emissiveIntensity = 1.5;
    }
    this.#move(dt, still);
  }

  #move(dt, still) {
    const helper = new THREE.Object3D(), tint = new THREE.Color(), tags = new Map();
    let count = 0;
    for (const flow of this.flows) {
      flow.time += dt / LEG_SECONDS;
      const index = Math.floor(flow.time), part = flow.time - index;
      for (const { from, to, text } of flow.steps[index] ?? []) {
        const reverse = !this.cables.has(`${from}>${to}`), cable = this.cables.get(reverse ? `${to}>${from}` : `${from}>${to}`);
        // Nothing comes back from a database that is down.
        if (this.state[from] === "down" && from !== "api") continue;
        const failed = this.state[to] === "down" || this.state[from] === "down";
        tint.set(failed ? KINDS.error : KINDS[flow.kind]);
        cable.glow = 1;
        cable.tint.copy(tint);
        this.busy = 0.3;
        const t = Math.min(part * 1.12, failed ? 0.8 : 1);
        const at = cable.curve.getPointAt(reverse ? 1 - t : t);
        at.y += 0.45;
        // One tag per cable and direction, so tags never pile up.
        tags.set(`${from}>${to}`, { at: at.clone(), below: reverse, failed, text: failed && to !== "browser" ? `${text}: no answer` : text, minor: text === "ping" || text === "ok" });
        if (still || count >= 200) continue;
        helper.position.copy(at);
        const along = cable.curve.getTangentAt(reverse ? 1 - t : t);
        helper.rotation.set(0, Math.atan2(-along.z, along.x), 0);
        helper.scale.setScalar((flow.kind === "health" ? 0.7 : 1) * Math.min(1, part * 8, (1 - part) * 8));
        helper.updateMatrix();
        this.packets.setMatrixAt(count, helper.matrix);
        this.packets.setColorAt(count++, tint);
      }
    }
    this.tags = [...tags.values()];
    this.flows = this.flows.filter((flow) => flow.time < flow.steps.length);
    for (const cable of this.cables.values()) {
      cable.glow = Math.max(0, cable.glow - dt * 3);
      cable.material.color.lerpColors(cable.rest, cable.tint, cable.glow * 0.7);
    }
    this.packets.count = count;
    this.packets.instanceMatrix.needsUpdate = true;
    this.packets.instanceColor.needsUpdate = true;
  }
}
