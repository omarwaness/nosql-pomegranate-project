// The system below the plots. Requests travel through the pipes as water.
import * as THREE from "three";

const V = (x, y, z) => new THREE.Vector3(x, y, z);
export const PLACES = {
  you: V(6.6, -20, 9), api: V(0, -15, 0),
  mongodb: V(-14, -23, 1), redis: V(0, -25, 7), neo4j: V(14, -22, 1),
};
const COLORS = { read: "#7be9f0", write: "#ff4d74", health: "#fff0c9", error: "#ff3b30" };
const stone = (hex, extra = {}) => new THREE.MeshStandardMaterial({ color: hex, roughness: 0.85, flatShading: true, ...extra });
const LEG_SECONDS = 0.65;

// Which parts of the system a request really visits, based on the X-Cache answer.
export function route({ path, cache }) {
  const back = [["api", "you"]], start = [["you", "api"]];
  if (path === "/health") {
    const names = ["mongodb", "redis", "neo4j"];
    return [start, names.map((n) => ["api", n]), names.map((n) => [n, "api"]), back];
  }
  const redis = [[["api", "redis"]], [["redis", "api"]]];
  const mongo = [[["api", "mongodb"]], [["mongodb", "api"]]];
  if (cache === "HIT") return [start, ...redis, back];
  if (cache === "MISS") {
    const graph = path.startsWith("/varieties") ? [[["api", "neo4j"]], [["neo4j", "api"]]] : [];
    return [start, ...redis, ...graph, ...mongo, [["api", "redis"]], back];
  }
  return [start, ...mongo, back]; // never cached, or the cache was skipped
}

export class Waterworks {
  constructor() {
    this.group = new THREE.Group();
    this.nodes = {};
    this.pipes = new Map();
    this.flows = [];
    this.keys = new Map();
    this.spin = 0;
    this.state = {};
    this.#aquifer();
    this.#you();
    this.#api();
    this.#mongodb();
    this.#redis();
    this.#neo4j();
    this.#pipe("you", "api", [V(6.5, -17.5, 6), V(2.5, -15.6, 2.5)]);
    this.#pipe("api", "mongodb", [V(-8, -14.5, 0.5), V(-14, -15.5, 1)]);
    this.#pipe("api", "redis", [V(0, -19, 1.5), V(0, -20.5, 6)]);
    this.#pipe("api", "neo4j", [V(8, -14.5, 0.5), V(14, -15.5, 1)]);

    this.drops = new THREE.InstancedMesh(new THREE.SphereGeometry(0.3, 10, 8), new THREE.MeshBasicMaterial(), 400);
    this.drops.frustumCulled = false;
    this.drops.count = 0;
    this.drops.setColorAt(0, new THREE.Color()); // creates the color buffer
    this.group.add(this.drops);
  }

  #node(name) {
    const group = new THREE.Group();
    group.position.copy(PLACES[name]);
    group.userData.pick = { kind: "system", id: name };
    this.group.add(group);
    this.nodes[name] = { group, lights: [] };
    return group;
  }

  #plinth(group, radius, depth) {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius * 1.15, depth, 10), stone("#7d5a66"));
    base.position.y = -depth / 2 - 2.4;
    base.receiveShadow = true;
    group.add(base);
  }

  // Materials registered here go dark when the database is down.
  #light(name, material) {
    this.nodes[name].lights.push({ material, color: material.color.clone(), glow: material.emissiveIntensity ?? 0 });
    return material;
  }

  #aquifer() {
    const water = new THREE.Mesh(new THREE.PlaneGeometry(420, 260, 90, 60),
      new THREE.MeshStandardMaterial({ color: "#0f7683", roughness: 0.18, metalness: 0.15, flatShading: true, transparent: true, opacity: 0.93 }));
    water.rotation.x = -Math.PI / 2;
    water.position.set(0, -29.5, 72); // ends behind the plots, so the sky stays visible
    water.renderOrder = -1; // drawn before the pipes, which are see-through too
    this.aquifer = water;
    this.group.add(water);
    this.lamps = [[-14, -15, 9, "#ffb46b"], [14, -14, 9, "#ff9db4"], [0, -18, 13, "#8ef0f5"]].map(([x, y, z, c]) => {
      const light = new THREE.PointLight(c, 260, 42, 1.7);
      light.position.set(x, y, z);
      this.group.add(light);
      return light;
    });
  }

  #you() {
    const group = this.#node("you");
    const screen = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.7, 0.16), stone("#fff3e6"));
    const glass = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.4, 0.05), stone("#e0335a", { emissive: "#e0335a", emissiveIntensity: 0.4 }));
    glass.position.z = 0.1;
    group.add(screen, glass);
    group.rotation.x = -0.15;
  }

  // The API is a noria: the water wheel that lifts water in an oasis.
  #api() {
    const group = this.#node("api");
    const wood = this.#light("api", stone("#c98a4b"));
    this.wheel = new THREE.Group();
    for (const z of [-0.7, 0.7]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(2.7, 0.15, 6, 28), wood);
      ring.position.z = z;
      this.wheel.add(ring);
    }
    const bucket = this.#light("api", stone("#e0335a", { emissive: "#e0335a", emissiveIntensity: 0.35 }));
    for (let i = 0; i < 12; i++) {
      const arm = new THREE.Group();
      arm.rotation.z = i / 12 * Math.PI * 2;
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.13, 2.7, 0.13), wood);
      spoke.position.y = 1.35;
      const cup = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.42, 1.5), bucket);
      cup.position.y = 2.75;
      arm.add(spoke, cup);
      this.wheel.add(arm);
    }
    const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 2.6, 10), wood);
    axle.rotation.x = Math.PI / 2;
    this.wheel.add(axle);
    group.add(this.wheel);
    for (const x of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.3, 4.6, 0.3), wood);
      leg.position.set(x * 1.3, -2, -1.2);
      leg.rotation.z = x * 0.5;
      group.add(leg);
    }
  }

  // MongoDB: shelves of documents.
  #mongodb() {
    const group = this.#node("mongodb");
    this.#plinth(group, 3.6, 5);
    const glass = new THREE.Mesh(new THREE.CylinderGeometry(2.9, 2.9, 5, 24, 1, true),
      new THREE.MeshStandardMaterial({ color: "#b9f0d8", transparent: true, opacity: 0.16, roughness: 0.1, side: THREE.DoubleSide, depthWrite: false }));
    group.add(glass);
    this.sheets = [];
    const paper = this.#light("mongodb", stone("#8fdca9", { emissive: "#2f9d63", emissiveIntensity: 0.35 }));
    for (let i = 0; i < 11; i++) {
      const sheet = new THREE.Mesh(new THREE.CylinderGeometry(2.35, 2.35, 0.24, 6), paper);
      sheet.position.y = -2.2 + i * 0.44;
      sheet.rotation.y = i * 0.21;
      this.sheets.push(sheet);
      group.add(sheet);
    }
  }

  // Redis: one crystal per cached key. It shrinks as the key gets closer to expiring.
  #redis() {
    const group = this.#node("redis");
    this.#plinth(group, 3.1, 3);
    const basin = new THREE.Mesh(new THREE.CylinderGeometry(3, 2.5, 0.9, 12), this.#light("redis", stone("#a83a4c")));
    basin.position.y = -2;
    group.add(basin);
    this.crystals = new THREE.Group();
    this.crystals.position.y = -1.55;
    group.add(this.crystals);
  }

  #neo4j() {
    const group = this.#node("neo4j");
    this.#plinth(group, 2.8, 6);
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.5), this.#light("neo4j", stone("#ffd9e2", { emissive: "#ff9db4", emissiveIntensity: 0.6 })));
    group.add(core);
    this.graph = new THREE.Group();
    this.graph.position.y = 1.7;
    group.add(this.graph);
    core.position.y = 1.7;
    this.problems = new Map();
  }

  // Draw what the API returned from the knowledge graph: its real nodes and links.
  drawGraph(knowledge) {
    if (this.graph.children.length) return;
    const problems = new Map();
    for (const { problems: list } of knowledge) for (const p of list) problems.set(p.id, p);
    const all = [...problems.values()], leaves = new Map(), lines = [];
    const ball = (radius, hex, position, name) => {
      const material = this.#light("neo4j", stone(hex, { emissive: hex, emissiveIntensity: 0.35 }));
      const mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(radius, 1), material);
      mesh.position.copy(position);
      if (name) this.problems.set(name, mesh);
      this.graph.add(mesh);
    };
    all.forEach((problem, i) => {
      const up = 1 - (2 * i + 1) / all.length, angle = i * 2.4, flat = Math.sqrt(1 - up * up);
      const place = V(Math.cos(angle) * flat, up, Math.sin(angle) * flat).multiplyScalar(2.1);
      ball(0.36, "#ff8fa8", place, problem.id);
      lines.push(V(0, 0, 0), place);
      const linked = [
        ...problem.conditions.map((c) => ["#6fd7e0", c.name]),
        ...problem.symptoms.map((s) => ["#ffd27a", s]),
        ...problem.treatments.map((t) => ["#8fdca9", t.name]),
      ];
      for (const [hex, name] of linked) {
        if (!leaves.has(name)) leaves.set(name, { hex, near: [] });
        leaves.get(name).near.push(place);
      }
    });
    [...leaves.values()].forEach(({ hex, near }, i) => {
      const angle = i * 2.4, up = 1 - (2 * i + 1) / leaves.size, flat = Math.sqrt(1 - up * up);
      const place = near.reduce((sum, p) => sum.add(p), V(0, 0, 0)).divideScalar(near.length)
        .addScaledVector(V(Math.cos(angle) * flat, up, Math.sin(angle) * flat), 1.5).normalize().multiplyScalar(3.7);
      ball(0.19, hex, place);
      for (const p of near) lines.push(p, place);
    });
    this.graph.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(lines),
      this.#light("neo4j", new THREE.LineBasicMaterial({ color: "#ffd9e2", transparent: true, opacity: 0.45 }))));
    this.setState(this.state);
  }

  // Problems with an active watch light up in the graph.
  highlight(ids) {
    for (const [id, mesh] of this.problems) {
      const watched = ids.has(id), light = this.nodes.neo4j.lights.find((l) => l.material === mesh.material);
      mesh.userData.watched = watched;
      light.color.set(watched ? "#ffa31a" : "#ff8fa8");
      light.glow = watched ? 0.9 : 0.35;
      mesh.material.emissive.set(watched ? "#ff9500" : "#ff8fa8");
    }
    this.setState(this.state);
  }

  addPlot(id, foot) {
    const x = foot.x * 0.35;
    this.#pipe(id, "api", [V(foot.x, -7, foot.z * 0.7), V(x, -10, 1)], foot);
  }

  #pipe(from, to, middle, start = PLACES[from]) {
    const end = PLACES[to].clone();
    if (to === "mongodb" || to === "neo4j") end.y += 3;
    if (to === "redis") end.y += 0.5;
    const curve = new THREE.CatmullRomCurve3([start, ...middle, end], false, "catmullrom", 0.35);
    const material = new THREE.MeshStandardMaterial({ color: "#d8c3b5", transparent: true, opacity: 0.24, roughness: 0.2, depthWrite: false });
    this.group.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 60, 0.4, 8), material));
    this.pipes.set(`${from}>${to}`, { curve, material, glow: 0 });
  }

  #findPipe(from, to) {
    const forward = this.pipes.get(`${from}>${to}`);
    return forward ? { pipe: forward, reverse: false } : { pipe: this.pipes.get(`${to}>${from}`), reverse: true };
  }

  send(legs, kind) {
    if (this.flows.length < 24) this.flows.push({ legs, kind, time: 0 });
    this.spin = Math.min(5, this.spin + 0.7);
  }

  // Keys this page has seen in the cache. `ttl` is null when the time left is unknown.
  remember(key, ttl) {
    let entry = this.keys.get(key);
    if (!entry) {
      const long = key.startsWith("knowledge");
      const material = this.#light("redis", stone(long ? "#ffd27a" : "#ff6f8d", { emissive: long ? "#c98a1e" : "#e0335a", emissiveIntensity: 0.7 }));
      const mesh = new THREE.Mesh(new THREE.ConeGeometry(0.3, 1, 5), material);
      const i = this.keys.size, angle = i * 2.4, radius = 0.42 * Math.sqrt(i + 0.4);
      mesh.position.set(Math.cos(angle) * radius, 0, Math.sin(angle) * radius);
      mesh.scale.y = 0.05;
      this.crystals.add(mesh);
      entry = { mesh, long };
      this.keys.set(key, entry);
      this.setState(this.state);
    }
    if (ttl) entry.expires = performance.now() + ttl * 1000;
    else if (!(entry.expires > performance.now())) entry.expires = Infinity;
    entry.ttl = ttl ?? entry.ttl ?? 300;
  }

  forget(test) {
    for (const [key, entry] of this.keys) if (test(key)) entry.expires = 0;
  }

  cachedKeys() {
    return [...this.keys].filter(([, e]) => e.expires > performance.now()).map(([key]) => key);
  }

  // state: { api, mongodb, neo4j, redis } with "up", "down" or undefined when unknown
  setState(state) {
    this.state = state;
    for (const [name, { lights }] of Object.entries(this.nodes)) {
      for (const { material, color, glow } of lights) {
        const down = state[name] === "down", unknown = !state[name];
        material.color.copy(color);
        if (down) material.color.set("#43252f");
        else if (unknown) material.color.lerp(new THREE.Color("#6d6470"), 0.75);
        if (material.emissive) material.emissiveIntensity = down || unknown ? 0.03 : glow;
      }
    }
  }

  update(dt, time, still) {
    this.spin = Math.max(this.state.api === "down" ? 0 : 0.12, this.spin - dt * 0.9);
    if (!still) {
      this.wheel.rotation.z -= dt * this.spin;
      if (this.state.neo4j === "up") this.graph.rotation.y += dt * 0.12;
      if (this.state.mongodb === "up") this.sheets.forEach((s, i) => { s.rotation.y = i * 0.21 + Math.sin(time * 0.4 + i * 0.5) * 0.14; });
      const p = this.aquifer.geometry.attributes.position;
      for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(p.getX(i) * 0.35 + time) * 0.16 + Math.cos(p.getY(i) * 0.5 + time * 0.8) * 0.16);
      p.needsUpdate = true;
    }
    for (const mesh of this.problems.values()) {
      const size = mesh.userData.watched ? 1.7 + (still ? 0 : Math.sin(time * 4) * 0.25) : 1;
      mesh.scale.setScalar(size);
    }
    const now = performance.now();
    for (const entry of this.keys.values()) {
      const left = entry.expires === Infinity ? 0.75 : Math.max(0, (entry.expires - now) / 1000 / entry.ttl);
      const height = left > 0 && this.state.redis === "up" ? 0.4 + Math.min(1, left) * (entry.long ? 2.3 : 1.7) : 0.05;
      entry.mesh.scale.y += (height - entry.mesh.scale.y) * (1 - Math.exp(-dt * 6));
      entry.mesh.position.y = entry.mesh.scale.y / 2;
    }
    this.#flow(dt, still);
  }

  #flow(dt, still) {
    const helper = new THREE.Object3D(), tint = new THREE.Color();
    let count = 0;
    for (const pipe of this.pipes.values()) pipe.glow = Math.max(0, pipe.glow - dt * 2.5);
    for (const flow of this.flows) {
      flow.time += dt / LEG_SECONDS;
      const step = Math.floor(flow.time), part = flow.time - step;
      for (const [from, to] of flow.legs[step] ?? []) {
        const { pipe, reverse } = this.#findPipe(from, to);
        if (!pipe) continue;
        const broken = this.state[to] === "down" || this.state[from] === "down";
        // Nothing comes back from a database that is down.
        if (this.state[from] === "down") continue;
        tint.set(broken ? COLORS.error : COLORS[flow.kind]);
        pipe.glow = 1;
        pipe.material.color.copy(tint);
        if (still) continue;
        for (let i = 0; i < 6 && count < 400; i++) {
          const t = part * 1.35 - i * 0.07;
          if (t < 0 || t > (broken ? 0.8 : 1)) continue;
          pipe.curve.getPointAt(reverse ? 1 - t : t, helper.position);
          helper.scale.setScalar((flow.kind === "health" ? 0.5 : 0.95) * (1 - i * 0.12));
          helper.updateMatrix();
          this.drops.setMatrixAt(count, helper.matrix);
          this.drops.setColorAt(count++, tint);
        }
      }
    }
    this.flows = this.flows.filter((flow) => flow.time < flow.legs.length);
    for (const pipe of this.pipes.values()) {
      pipe.material.opacity = 0.24 + pipe.glow * 0.3;
      if (!pipe.glow) pipe.material.color.set("#d8c3b5");
    }
    this.drops.count = count;
    this.drops.instanceMatrix.needsUpdate = true;
    this.drops.instanceColor.needsUpdate = true;
  }
}
