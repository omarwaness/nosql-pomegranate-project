// The plots and the land around them. Everything that changes here comes from a sensor reading.
import * as THREE from "three";

const mix = (a, b, t) => a + (b - a) * THREE.MathUtils.clamp(t, 0, 1);
const color = (hex) => new THREE.Color(hex);
const solid = (hex, extra = {}) => new THREE.MeshStandardMaterial({ color: hex, roughness: 0.95, ...extra });
export const FRONT = 7; // the terrace ends here, so the soil of every plot can be seen
const DEPTH = 2; // height of the cut soil

// Always the same "random" numbers, so a plot looks the same on every visit.
function randomizer(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- Textures, drawn here so there are no image files ----------
const SIZE = 256;
function noise(cells, random) {
  const grid = Array.from({ length: cells * cells }, random);
  const smooth = (t) => t * t * (3 - 2 * t);
  return (x, y) => { // repeats without a visible edge
    const u = x / SIZE * cells, v = y / SIZE * cells, i = Math.floor(u), j = Math.floor(v);
    const at = (a, b) => grid[(b % cells) * cells + (a % cells)];
    const s = smooth(u - i), t = smooth(v - j);
    return mix(mix(at(i, j), at(i + 1, j), s), mix(at(i, j + 1), at(i + 1, j + 1), s), t);
  };
}
function paint(pixel) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext("2d"), image = ctx.createImageData(SIZE, SIZE);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) image.data.set(pixel(x, y), (y * SIZE + x) * 4);
  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
const EARTH = (() => {
  const random = randomizer(5), wide = noise(6, random), fine = noise(40, random);
  const texture = paint((x, y) => {
    const v = 196 + wide(x, y) * 22 + fine(x, y) * 20 + random() * 14;
    return [v, v, v, 255];
  });
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
})();
const earth = (x, y) => {
  const texture = EARTH.clone();
  texture.repeat.set(x, y);
  return texture;
};
const PUFF = (() => {
  const random = randomizer(9), wide = noise(5, random), fine = noise(14, random);
  return paint((x, y) => {
    const edge = 1 - Math.hypot(x - SIZE / 2, y - SIZE / 2) / (SIZE / 2);
    const body = THREE.MathUtils.smoothstep(edge * 1.5 + (wide(x, y) - 0.5) * 0.7 + (fine(x, y) - 0.5) * 0.3, 0.25, 1);
    return [255, 255, 255, edge <= 0 ? 0 : body * 225 * Math.min(1, edge * 6)];
  });
})();

// Share of leaves on the tree and their color by month (January first). A project assumption.
const LEAVES = [0.03, 0.05, 0.4, 0.85, 1, 1, 1, 1, 1, 0.95, 0.6, 0.16];
const LEAF_COLORS = ["#a5803e", "#8d9a45", "#7fa045", "#6d9140", "#5b833a", "#4f7635", "#496f33", "#496f33", "#537337", "#7f8239", "#b58f36", "#ae7f38"].map(color);

// A tuft of small leaves that faces outward, so a crown is shaded like one round body.
const TUFT = (() => {
  const points = [], normals = [];
  for (let i = 0; i < 5; i++) {
    const a = i / 5 * Math.PI * 2 + 0.3, x = Math.cos(a), y = Math.sin(a), w = 0.055, lift = 0.05 + (i % 2) * 0.06;
    const tip = [x * 0.24, y * 0.24, lift], left = [x * 0.12 - y * w, y * 0.12 + x * w, lift * 0.7], right = [x * 0.12 + y * w, y * 0.12 - x * w, lift * 0.7];
    points.push(0, 0, 0, ...right, ...left, ...left, ...right, ...tip);
    for (let n = 0; n < 6; n++) normals.push(x * 0.3, y * 0.3, 0.95);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  return geometry;
})();
// A clump of grass, lit like the ground it stands on.
const GRASS = (() => {
  const points = [], normals = [];
  for (let i = 0; i < 9; i++) {
    const a = i * 2.4, x = Math.cos(a), z = Math.sin(a), out = 0.05 + (i % 3) * 0.05, high = 0.22 + (i % 4) * 0.07;
    const left = [x * out - z * 0.018, 0, z * out + x * 0.018], right = [x * out + z * 0.018, 0, z * out - x * 0.018], tip = [x * out * 2.6, high, z * out * 2.6];
    points.push(...left, ...right, ...tip, ...right, ...left, ...tip);
    for (let n = 0; n < 6; n++) normals.push(0, 1, 0);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  return geometry;
})();
const BARK = solid("#6f5a48");
const UP = new THREE.Vector3(0, 1, 0);
const helper = new THREE.Object3D();
function between(a, b, thick) { // a stick from a to b
  const along = b.clone().sub(a);
  helper.position.copy(a).addScaledVector(along, 0.5);
  helper.quaternion.setFromUnitVectors(UP, along.clone().normalize());
  helper.scale.set(thick, along.length(), thick);
  helper.updateMatrix();
  return helper.matrix.clone();
}
function instanced(geometry, material, matrices) {
  const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
  matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
  mesh.frustumCulled = false;
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

// ---------- The land ----------
export function land() {
  const group = new THREE.Group(), random = randomizer(77);
  const flat = (width, depth, material, x, y, z) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, y, z);
    mesh.receiveShadow = true;
    group.add(mesh);
  };
  // Upper terrace, flat around the plots and rising to low hills behind them.
  const ground = new THREE.PlaneGeometry(520, 260, 104, 78);
  ground.rotateX(-Math.PI / 2);
  const p = ground.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i) + FRONT - 130, far = Math.max(0, -z - 45);
    p.setZ(i, z);
    p.setY(i, far * 0.02 * (1 + Math.sin(x * 0.031 + 1) * 0.5 + Math.sin(x * 0.073 + z * 0.04) * 0.35) - 0.03);
  }
  ground.computeVertexNormals();
  const top = new THREE.Mesh(ground, solid("#b9ac7c", { map: earth(60, 30) }));
  top.receiveShadow = true;
  group.add(top);

  const wall = new THREE.Mesh(new THREE.PlaneGeometry(520, DEPTH), solid("#a98a62", { map: earth(70, 0.4) }));
  wall.position.set(0, -DEPTH / 2 - 0.03, FRONT);
  wall.receiveShadow = true;
  group.add(wall);
  flat(520, 220, solid("#b3a676", { map: earth(60, 26) }), 0, -DEPTH, FRONT + 110);
  flat(520, 3, solid("#d8c7a0", { map: earth(90, 0.6) }), 0, 0, -11.5); // farm track

  // Dry grass, away from the plots.
  const tufts = [];
  for (let i = 0; i < 5200; i++) {
    const front = random() < 0.45, x = (random() - 0.5) * 130;
    const z = front ? FRONT + 0.6 + random() ** 1.4 * 26 : -13.5 - random() ** 1.3 * 42;
    helper.position.set(x, front ? -DEPTH : -0.03, z);
    helper.rotation.set(0, random() * 6, 0);
    helper.scale.setScalar(0.7 + random() * 1.1);
    helper.updateMatrix();
    tufts.push(helper.matrix.clone());
  }
  const grass = instanced(GRASS, solid("#959a55"), tufts);
  grass.castShadow = false;
  group.add(grass);
  return group;
}

// ---------- One plot ----------
export class PlotModel {
  constructor(plot, index) {
    this.plot = plot;
    this.size = THREE.MathUtils.clamp(9.5 * Math.sqrt(plot.area_ha / 2), 6.5, 13);
    this.group = new THREE.Group();
    this.group.position.set(0, 0, FRONT - this.size / 2);
    this.group.userData.pick = { kind: "plot", id: plot.id };
    this.random = randomizer(index * 977 + 13);
    this.wet = this.wetTarget = 0.5;
    this.blink = 0;
    this.#ground();
    this.#trees();
    this.#station();
    this.#weather();
  }

  #add(mesh, shadow = true) {
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    return mesh;
  }

  #ground() {
    const s = this.size, random = this.random;
    this.topSoil = solid("#b98f61", { map: earth(3, 3) });
    this.#add(new THREE.Mesh(new THREE.BoxGeometry(s, 0.4, s), this.topSoil), false).position.set(0, -0.15, 0.06);
    // The cut soil under the plot. The blue band is the water it holds.
    this.#add(new THREE.Mesh(new THREE.BoxGeometry(s, DEPTH - 0.35, 0.3), solid("#94683f", { map: earth(3, 0.6) })), false)
      .position.set(0, -0.35 - (DEPTH - 0.35) / 2, s / 2 - 0.09);
    this.water = this.#add(new THREE.Mesh(new THREE.BoxGeometry(s - 0.02, 1, 0.3),
      solid("#4a9ad8", { map: earth(3, 0.6), roughness: 0.4, transparent: true, opacity: 0.85 })), false);
    this.water.position.z = s / 2 - 0.05;

    this.salt = new THREE.MeshStandardMaterial({ color: "#fdfaf2", map: PUFF, transparent: true, opacity: 0, roughness: 1, depthWrite: false });
    for (let i = 0; i < 12; i++) {
      const patch = new THREE.Mesh(new THREE.PlaneGeometry(1.2 + random() * 2, 1 + random() * 1.6), this.salt);
      patch.rotation.set(-Math.PI / 2, 0, random() * 6);
      patch.position.set((random() - 0.5) * s * 0.78, 0.075 + i * 0.002, (random() - 0.5) * s * 0.78);
      this.group.add(patch);
    }
    // Amber border, only visible during a watch.
    this.frame = new THREE.MeshBasicMaterial({ color: "#f5a300", transparent: true, opacity: 0 });
    for (let i = 0; i < 4; i++) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(s + 0.24, 0.12, 0.2), this.frame);
      bar.rotation.y = i * Math.PI / 2;
      bar.position.set([0, 1, 0, -1][i] * s / 2, 0.08, [1, 0, -1, 0][i] * s / 2);
      this.group.add(bar);
    }
    // Fence on the three sides that do not hide the plot.
    const posts = [], wires = [], h = s / 2 + 0.35, n = Math.round(s / 1.9), V = (x, y, z) => new THREE.Vector3(x, y, z);
    const corners = [V(-h, 0, s / 2 - 0.3), V(-h, 0, -h), V(h, 0, -h), V(h, 0, s / 2 - 0.3)];
    for (let c = 0; c < 3; c++) {
      const a = corners[c], b = corners[c + 1];
      for (let i = 0; i <= n; i++) {
        const at = a.clone().lerp(b, i / n);
        posts.push(between(at, at.clone().setY(1.15), 0.05));
      }
      for (const y of [0.45, 0.75, 1.05]) wires.push(between(a.clone().setY(y), b.clone().setY(y), 0.012));
    }
    const stick = new THREE.CylinderGeometry(1, 1, 1, 6);
    this.group.add(instanced(stick, solid("#8b7a66"), posts), instanced(stick, solid("#8d949b", { roughness: 0.5 }), wires));
  }

  #trees() {
    const s = this.size, random = this.random, rows = Math.max(3, Math.round(s / 2.7)), step = (s - 1.2) / rows;
    const sticks = [], leaves = [], V = (x, y, z) => new THREE.Vector3(x, y, z);
    this.crowns = [];
    this.spots = [];
    this.hose = solid("#33302c", { roughness: 0.6 });
    this.damp = solid("#6b4a30", { transparent: true, opacity: 0, depthWrite: false });
    for (let r = 0; r < rows; r++) {
      const z = (r - (rows - 1) / 2) * step;
      // Drip line, with the soil beside it getting wet during irrigation.
      const hose = this.#add(new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, s * 0.94, 6), this.hose));
      hose.rotation.z = Math.PI / 2;
      hose.position.set(0, 0.09, z + 0.3);
      const strip = new THREE.Mesh(new THREE.PlaneGeometry(s * 0.94, 0.9), this.damp);
      strip.rotation.x = -Math.PI / 2;
      strip.position.set(0, 0.068, z + 0.2);
      strip.receiveShadow = true;
      this.group.add(strip);

      for (let c = 0; c < rows; c++) {
        if (r === rows - 1 && c === rows - 1) continue; // room for the sensor station
        const size = 0.88 + random() * 0.28, foot = V((c - (rows - 1) / 2) * step + (random() - 0.5) * 0.3, 0.05, z + (random() - 0.5) * 0.25);
        // Pomegranates are shrubs: several stems from the ground.
        const crowns = [];
        const turn = random() * 6.28;
        for (let k = 0; k < 4; k++) {
          const a = turn + k / 4 * 6.28, bend = foot.clone().add(V(Math.cos(a) * 0.2, 0.55, Math.sin(a) * 0.2).multiplyScalar(size));
          const end = foot.clone().add(V(Math.cos(a) * 0.45, 1.25 + random() * 0.25, Math.sin(a) * 0.45).multiplyScalar(size));
          sticks.push(between(foot, bend, 0.06 * size), between(bend, end, 0.038 * size));
          for (let t = 0; t < 4; t++) {
            const out = V(random() - 0.5, 0.35 + random() * 0.5, random() - 0.5).multiplyScalar(size);
            sticks.push(between(bend.clone().lerp(end, 0.35 + t * 0.2), end.clone().add(out), 0.014 * size));
          }
          crowns.push({ at: end, r: (0.58 + random() * 0.14) * size });
        }
        crowns.push({ at: foot.clone().add(V(0, 1.72 * size, 0)), r: 0.62 * size });
        this.crowns.push(...crowns);
        const surface = () => {
          const crown = crowns[Math.floor(random() * crowns.length)], up = random() * 1.6 - 0.6, a = random() * 6.28, flat = Math.sqrt(Math.max(0, 1 - up * up));
          return { crown, out: V(Math.cos(a) * flat, up, Math.sin(a) * flat).normalize() };
        };
        for (let i = 0; i < 420; i++) {
          const { crown, out } = surface();
          const at = crown.at.clone().addScaledVector(out, crown.r * (0.78 + random() * 0.32));
          helper.position.copy(at);
          helper.quaternion.identity();
          helper.scale.setScalar((0.75 + random() * 0.6) * size);
          helper.lookAt(at.clone().add(out).add(V(random() - 0.5, random() * 0.5, random() - 0.5)));
          helper.updateMatrix();
          leaves.push({ m: helper.matrix.clone(), order: random() });
        }
        for (let i = 0; i < 12; i++) {
          const { crown, out } = surface();
          this.spots.push(crown.at.clone().addScaledVector(out, crown.r * 1.02));
        }
      }
    }
    this.group.add(instanced(new THREE.CylinderGeometry(0.8, 1, 1, 6), BARK, sticks));
    // Mixed up, so showing fewer leaves thins every tree at once.
    leaves.sort((a, b) => a.order - b.order);
    this.leafMaterial = solid("#fff", { side: THREE.DoubleSide, roughness: 0.75 });
    this.leaves = instanced(TUFT, this.leafMaterial, leaves.map((l) => l.m));
    this.leaves.castShadow = false; // the crown inside casts it, at a fraction of the work
    this.leafCount = leaves.length;
    leaves.forEach((_, i) => this.leaves.setColorAt(i, color("#fff").multiplyScalar(0.72 + random() * 0.45)));
    this.coreMaterial = solid("#fff");
    const none = new THREE.Matrix4().makeScale(0, 0, 0);
    this.cores = instanced(new THREE.IcosahedronGeometry(1, 2), this.coreMaterial, this.crowns.map(() => none));
    this.flowers = instanced(new THREE.ConeGeometry(0.075, 0.17, 6), solid("#f0451f", { emissive: "#7a1806", emissiveIntensity: 0.4 }), this.spots.map(() => none));
    this.fruitMaterial = solid("#c0283c", { roughness: 0.4 });
    this.fruit = instanced(new THREE.SphereGeometry(0.13, 12, 9), this.fruitMaterial, this.spots.map(() => none));
    this.group.add(this.leaves, this.cores, this.flowers, this.fruit);
  }

  #station() {
    const station = new THREE.Group(), metal = solid("#d9dde1", { roughness: 0.4, metalness: 0.3 });
    const part = (geometry, material, x, y, z) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      station.add(mesh);
      return mesh;
    };
    part(new THREE.CylinderGeometry(0.045, 0.055, 2.9, 10), metal, 0, 1.45, 0);
    part(new THREE.BoxGeometry(0.42, 0.55, 0.24), solid("#f3f5f6", { roughness: 0.5 }), 0, 1.35, 0.1);
    part(new THREE.BoxGeometry(0.95, 0.04, 0.62), solid("#1f2f4a", { roughness: 0.25, metalness: 0.4 }), 0, 2.1, 0.22).rotation.x = 0.6;
    part(new THREE.CylinderGeometry(0.025, 0.025, 1, 6), metal, 0, 2.75, 0).rotation.z = Math.PI / 2;
    for (let i = 0; i < 5; i++) part(new THREE.CylinderGeometry(0.15, 0.17, 0.05, 14), solid("#fff"), -0.48, 2.42 + i * 0.075, 0); // air sensor
    part(new THREE.CylinderGeometry(0.11, 0.09, 0.24, 14), metal, 0.48, 2.87, 0); // rain gauge
    this.lamp = part(new THREE.SphereGeometry(0.07, 12, 9), new THREE.MeshStandardMaterial({ color: "#7fe0a3", emissive: "#1fae5b" }), 0, 2.97, 0);
    station.position.set(this.size * 0.4, 0.05, this.size * 0.4);
    this.group.add(station);
  }

  #weather() {
    const s = this.size, random = this.random;
    const sprite = (tint, width, height, x, y, z) => {
      const mesh = new THREE.Sprite(new THREE.SpriteMaterial({ map: PUFF, color: tint, transparent: true, opacity: 0, depthWrite: false }));
      mesh.scale.set(width, height, 1);
      mesh.position.set(x, y, z);
      mesh.userData = { x, phase: random() * 6 };
      this.group.add(mesh);
      return mesh;
    };
    this.cloud = Array.from({ length: 9 }, () => sprite(["#c3cad2", "#a7b0bb", "#d3d8de"][Math.floor(random() * 3)], s * (0.55 + random() * 0.4), 2.4 + random() * 1.4,
      (random() - 0.5) * s * 0.8, 8.6 + random() * 1.2, (random() - 0.5) * s * 0.7));
    this.mist = Array.from({ length: 10 }, () => sprite("#eef3f6", s * 0.75, 2,
      (random() - 0.5) * s * 0.7, 0.7 + random() * 0.7, (random() - 0.5) * s * 0.8));
    this.drops = Array.from({ length: 260 }, () => [(random() - 0.5) * s, random() * 8.4, (random() - 0.5) * s]);
    this.rain = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: "#c9dcea", transparent: true, opacity: 0.7 }));
    this.rain.geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(this.drops.length * 6), 3));
    this.rain.frustumCulled = false;
    this.group.add(this.rain);
    this.mistLevel = this.mistTarget = this.rainLevel = this.cloudLevel = this.irrigation = 0;
  }

  // Show one reading. `previous` is the reading before it, if known.
  apply(reading, previous) {
    const soil = this.plot.soil;
    const dry = soil.wilting_point_pct ?? 5, full = soil.field_capacity_pct ?? 18;
    this.wetTarget = THREE.MathUtils.clamp((reading.soil_moisture_pct - dry) / (full - dry), 0.03, 1);
    this.rainLevel = Math.min(1, reading.rainfall_mm / 3);
    this.mistTarget = THREE.MathUtils.clamp((reading.air_humidity_pct - 82) / 18, 0, 1);
    this.salt.opacity = mix(0, 0.8, (reading.soil_salinity_ds_m - 2.5) / 4);
    if (previous && reading.rainfall_mm < 0.1 && reading.soil_moisture_pct - previous.soil_moisture_pct > 1.5) this.irrigation = 1;
    this.#season(new Date(reading.timestamp));
  }

  #season(date) {
    const day = Math.floor(date / 86400000);
    if (day === this.day) return;
    this.day = day;
    const month = date.getUTCMonth(), part = date.getUTCDate() / 31, next = (month + 1) % 12;
    const amount = mix(LEAVES[month], LEAVES[next], part);
    this.leaves.count = Math.round(this.leafCount * amount);
    this.leafMaterial.color.lerpColors(LEAF_COLORS[month], LEAF_COLORS[next], part);
    this.coreMaterial.color.copy(this.leafMaterial.color).multiplyScalar(0.4);
    const now = month + part; // 3 = start of April
    const flowering = now >= 3 && now < 6 ? Math.sin((now - 3) / 3 * Math.PI) : 0;
    const fruiting = now >= 5.5 && now < 11 ? Math.min(1, (now - 5.5) / 3) * Math.min(1, 11 - now) : 0;
    this.fruitMaterial.color.lerpColors(color("#9aa84a"), color("#bf2338"), THREE.MathUtils.clamp((now - 6.8) / 2, 0, 1));

    const place = (mesh, i, at, scale) => {
      helper.position.copy(at);
      helper.scale.setScalar(scale);
      helper.updateMatrix();
      mesh.setMatrixAt(i, helper.matrix);
    };
    helper.rotation.set(0, 0, 0);
    this.crowns.forEach((c, i) => place(this.cores, i, c.at, c.r * 0.84 * THREE.MathUtils.smoothstep(amount, 0.35, 0.9)));
    this.spots.forEach((at, i) => {
      helper.rotation.set(2.6, i, 0);
      place(this.flowers, i, at, flowering * (0.8 + (i % 5) / 8));
      place(this.fruit, i, at, i % 12 < 6 ? fruiting * (0.85 + (i % 4) / 10) : 0);
    });
    for (const mesh of [this.cores, this.flowers, this.fruit]) mesh.instanceMatrix.needsUpdate = true;
  }

  setWatch(on) { this.watching = on; }
  received() { this.blink = 1; }

  update(dt, time, still) {
    const ease = 1 - Math.exp(-dt * 4);
    this.wet += (this.wetTarget - this.wet) * ease;
    const height = (DEPTH - 0.4) * this.wet;
    this.water.scale.y = height;
    this.water.position.y = -DEPTH + 0.02 + height / 2;
    this.topSoil.color.lerpColors(color("#cfa678"), color("#93683f"), this.wet);

    this.irrigation = Math.max(0, this.irrigation - dt * 0.35);
    this.damp.opacity = Math.max(this.irrigation, this.rainLevel) * 0.75;
    this.hose.color.lerpColors(color("#33302c"), color("#2f7fc4"), this.irrigation);

    this.mistLevel += (this.mistTarget - this.mistLevel) * ease;
    this.cloudLevel += ((this.rainLevel > 0 ? 0.9 : 0) - this.cloudLevel) * ease;
    for (const [list, opacity] of [[this.mist, this.mistLevel * 0.3], [this.cloud, this.cloudLevel]]) {
      for (const sprite of list) {
        sprite.visible = opacity > 0.01;
        sprite.material.opacity = opacity;
        if (!still) sprite.position.x = sprite.userData.x + Math.sin(time * 0.25 + sprite.userData.phase) * 0.7;
      }
    }
    this.#rain(dt, still);

    this.blink = Math.max(0, this.blink - dt * 0.8);
    this.lamp.material.emissiveIntensity = 0.6 + this.blink * 6;
    this.lamp.scale.setScalar(1 + this.blink * 1.8);
    this.frame.opacity = this.watching ? (still ? 0.95 : 0.8 + Math.sin(time * 3) * 0.2) : 0;
    if (!still) this.leaves.rotation.z = Math.sin(time * 0.9 + this.size) * 0.004;
  }

  #rain(dt, still) {
    const shown = this.rainLevel > 0 ? Math.round(mix(70, this.drops.length, this.rainLevel)) : 0;
    this.rain.geometry.setDrawRange(0, shown * 2);
    if (!shown) return;
    const array = this.rain.geometry.attributes.position.array;
    for (let i = 0; i < shown; i++) {
      const drop = this.drops[i];
      if (!still) drop[1] = drop[1] < 0.2 ? 8.4 : drop[1] - dt * 14;
      array.set([drop[0], drop[1], drop[2], drop[0], drop[1] + 0.4, drop[2]], i * 6);
    }
    this.rain.geometry.attributes.position.needsUpdate = true;
  }
}
