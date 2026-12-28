// The plots. Everything that changes here comes from a sensor reading.
import * as THREE from "three";

const mix = (a, b, t) => a + (b - a) * THREE.MathUtils.clamp(t, 0, 1);
const color = (hex) => new THREE.Color(hex);
const matte = (hex, extra = {}) => new THREE.MeshStandardMaterial({ color: hex, roughness: 0.95, flatShading: true, ...extra });

// Always the same "random" numbers, so a plot looks the same on every visit.
function randomizer(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function softDot() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext("2d");
  const glow = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  glow.addColorStop(0, "rgba(255,255,255,.9)");
  glow.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}
const MIST = softDot();

// Leaf amount and color by month (January first). The calendar is a project assumption.
const LEAVES = [0.5, 0.55, 0.78, 0.95, 1, 1, 1, 1, 1, 1, 0.88, 0.65];
const LEAF_COLORS = ["#a08a4c", "#98904f", "#8db653", "#7db04e", "#649f48", "#578f43", "#4f863f", "#4f863f", "#58883f", "#74903d", "#bb9a3c", "#b38a42"].map(color);

function frondGeometry() {
  const points = [];
  const width = [0.05, 0.34, 0.3, 0.05];
  const spine = [[0, 0], [0.8, 0.35], [1.6, 0.15], [2.3, -0.65]];
  for (let i = 0; i < 3; i++) {
    const [x1, y1] = spine[i], [x2, y2] = spine[i + 1], a = width[i], b = width[i + 1];
    for (const side of [-1, 1]) {
      points.push(x1, y1, 0, x2, y2, 0, x1, y1 - a * 0.5, side * a);
      points.push(x2, y2, 0, x2, y2 - b * 0.5, side * b, x1, y1 - a * 0.5, side * a);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  geometry.computeVertexNormals();
  return geometry;
}
const FROND = frondGeometry();
const FROND_MATERIAL = matte("#5f8f4e", { side: THREE.DoubleSide });
const BARK = matte("#8a6242");

function palm(random) {
  const group = new THREE.Group();
  const height = 4.2 + random() * 1.8, lean = (random() - 0.5) * 0.9;
  for (let i = 0; i < 7; i++) {
    const part = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.23, height / 7 + 0.05, 6), BARK);
    part.position.set(lean * (i / 7) ** 2, (i + 0.5) * height / 7, 0);
    part.castShadow = true;
    group.add(part);
  }
  for (let i = 0; i < 11; i++) {
    const frond = new THREE.Mesh(FROND, FROND_MATERIAL);
    frond.position.set(lean, height, 0);
    frond.rotation.set(0, i / 11 * Math.PI * 2, i % 2 ? 0.3 : -0.1);
    frond.castShadow = true;
    group.add(frond);
  }
  return group;
}

export class PlotModel {
  constructor(plot, index, position) {
    this.plot = plot;
    this.group = new THREE.Group();
    this.group.position.copy(position);
    this.group.userData.pick = { kind: "plot", id: plot.id };
    this.size = THREE.MathUtils.clamp(9.5 * Math.sqrt(plot.area_ha / 2), 6.5, 13);
    this.random = randomizer(index * 977 + 13);
    this.wet = 0.5;
    this.wetTarget = 0.5;
    this.blink = 0;
    this.#ground();
    this.#trees();
    this.#mast();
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
    this.topSoil = matte("#d8a468");
    this.#add(new THREE.Mesh(new THREE.BoxGeometry(s, 0.45, s), this.topSoil)).position.y = -0.225;
    this.#add(new THREE.Mesh(new THREE.BoxGeometry(s * 0.995, 2.2, s * 0.995), matte("#b87a4c"))).position.y = -1.55;
    // Water held by the soil, seen in the cut face. Its height is the measured moisture.
    this.water = this.#add(new THREE.Mesh(
      new THREE.BoxGeometry(s * 1.004, 1, s * 1.004),
      new THREE.MeshStandardMaterial({ color: "#1d8a9b", roughness: 0.25, transparent: true, opacity: 0.82 }),
    ), false);
    const rock = new THREE.CylinderGeometry(s * 0.7, s * 0.16, 3.6, 9, 3);
    const p = rock.attributes.position;
    for (let i = 0; i < p.count; i++) {
      if (p.getY(i) < 1.7) p.setXYZ(i, p.getX(i) + Math.sin(i * 7.1) * 0.5, p.getY(i) + Math.sin(i * 3.3) * 0.4, p.getZ(i) + Math.cos(i * 5.7) * 0.5);
    }
    rock.computeVertexNormals();
    this.#add(new THREE.Mesh(rock, matte("#7a4c40"))).position.y = -4.4;

    this.channels = new THREE.MeshStandardMaterial({ color: "#8d6242", roughness: 0.6 });
    this.salt = new THREE.MeshStandardMaterial({ color: "#fffaf0", transparent: true, opacity: 0, roughness: 1 });
    for (let i = 0; i < 9; i++) {
      const patch = new THREE.Mesh(new THREE.CircleGeometry(0.35 + random() * 0.75, 9), this.salt);
      patch.rotation.x = -Math.PI / 2;
      patch.position.set((random() - 0.5) * s * 0.85, 0.012 + i * 0.001, (random() - 0.5) * s * 0.85);
      this.group.add(patch);
    }
    // Amber frame, only visible during a watch.
    this.frame = new THREE.MeshBasicMaterial({ color: "#ffb52e", transparent: true, opacity: 0 });
    for (let i = 0; i < 4; i++) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(s + 0.5, 0.16, 0.16), this.frame);
      bar.rotation.y = i * Math.PI / 2;
      bar.position.set([0, 1, 0, -1][i] * (s + 0.34) / 2, 0.05, [1, 0, -1, 0][i] * (s + 0.34) / 2);
      this.group.add(bar);
    }
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 0.2]]) {
      const tree = palm(random);
      tree.position.set(x * s * 0.44, 0, z * s * 0.44);
      this.group.add(tree);
    }
  }

  #trees() {
    const s = this.size, random = this.random, rows = Math.max(3, Math.round(s / 2.7));
    const step = (s - 2) / rows;
    this.trees = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < rows; c++) {
        if (r === rows - 1 && c === rows - 1) continue; // room for the sensor
        this.trees.push({
          x: (c - (rows - 1) / 2) * step + (random() - 0.5) * 0.35,
          z: (r - (rows - 1) / 2) * step + (random() - 0.5) * 0.35,
          scale: 0.85 + random() * 0.3,
          turn: random() * 6.28,
        });
      }
      if (r) {
        const channel = new THREE.Mesh(new THREE.BoxGeometry(s * 0.86, 0.05, 0.2), this.channels);
        channel.position.set(0, 0.02, (r - rows / 2) * step);
        this.group.add(channel);
      }
    }
    const blobs = [[0, 1.5, 0, 0.78], [0.5, 1.2, 0.2, 0.56], [-0.42, 1.25, 0.3, 0.58], [0.05, 1.15, -0.5, 0.56]];
    this.blobs = this.trees.flatMap((t) => blobs.map(([x, y, z, r]) => {
      const cos = Math.cos(t.turn), sin = Math.sin(t.turn);
      return { x: t.x + (x * cos + z * sin) * t.scale, y: y * t.scale, z: t.z + (z * cos - x * sin) * t.scale, r: r * t.scale, turn: random() * 6 };
    }));
    this.spots = this.trees.flatMap((_, tree) => Array.from({ length: 9 }, (_, i) => {
      const blob = this.blobs[tree * 4 + (i % 4)];
      const angle = random() * 6.28, up = random() * 1.3 - 0.55, flat = Math.sqrt(Math.max(0, 1 - up * up));
      return { x: blob.x + Math.cos(angle) * flat * blob.r, y: blob.y + up * blob.r, z: blob.z + Math.sin(angle) * flat * blob.r };
    }));

    const instanced = (geometry, material, count) => {
      const mesh = new THREE.InstancedMesh(geometry, material, count);
      mesh.frustumCulled = false;
      return this.#add(mesh);
    };
    const trunks = instanced(new THREE.CylinderGeometry(0.07, 0.13, 1.1, 5), BARK, this.trees.length * 2);
    const helper = new THREE.Object3D();
    this.trees.forEach((t, i) => [0.22, -0.26].forEach((lean, j) => {
      helper.position.set(t.x + lean * 0.6, 0.5 * t.scale, t.z);
      helper.rotation.set(lean * 0.5, t.turn, -lean);
      helper.scale.setScalar(t.scale);
      helper.updateMatrix();
      trunks.setMatrixAt(i * 2 + j, helper.matrix);
    }));
    this.leafMaterial = matte("#ffffff");
    this.leaves = instanced(new THREE.IcosahedronGeometry(1, 1), this.leafMaterial, this.blobs.length);
    this.blobs.forEach((_, i) => this.leaves.setColorAt(i, color("#fff").multiplyScalar(0.82 + random() * 0.3)));
    this.flowers = instanced(new THREE.ConeGeometry(0.1, 0.2, 5), matte("#ff4b26", { emissive: "#a41c08", emissiveIntensity: 0.5 }), this.spots.length);
    this.fruitMaterial = matte("#c9283f", { roughness: 0.45, flatShading: false });
    this.fruit = instanced(new THREE.SphereGeometry(0.17, 9, 7), this.fruitMaterial, this.spots.length);
  }

  #mast() {
    const mast = new THREE.Group();
    const metal = matte("#e9e2da", { roughness: 0.5 });
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 3.2, 6), metal);
    pole.position.y = 1.6;
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.55, 0.32), metal);
    box.position.y = 1.7;
    const panel = new THREE.Mesh(new THREE.BoxGeometry(1, 0.06, 0.7), matte("#24477e", { roughness: 0.3 }));
    panel.position.set(0, 2.7, 0.2);
    panel.rotation.x = 0.6;
    this.lamp = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 9), new THREE.MeshStandardMaterial({ color: "#ff8099", emissive: "#e0335a" }));
    this.lamp.position.y = 3.3;
    mast.add(pole, box, panel, this.lamp);
    mast.traverse((o) => { o.castShadow = true; });
    mast.position.set(this.size * 0.4, 0, this.size * 0.4);
    this.group.add(mast);
  }

  #weather() {
    const s = this.size, random = this.random;
    this.cloud = new THREE.Group();
    this.cloudMaterial = matte("#e4e9f2", { transparent: true, opacity: 0 });
    for (let i = 0; i < 7; i++) {
      const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(1.1 + random() * 0.9, 1), this.cloudMaterial);
      puff.position.set((random() - 0.5) * s * 0.75, (random() - 0.5) * 0.7, (random() - 0.5) * s * 0.55);
      puff.scale.y = 0.65;
      this.cloud.add(puff);
    }
    this.cloud.position.y = 9.5;
    this.group.add(this.cloud);

    this.dropCount = 220;
    this.drops = Array.from({ length: this.dropCount }, () => [(random() - 0.5) * s, random() * 9, (random() - 0.5) * s]);
    this.rain = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: "#bfeaf5", transparent: true, opacity: 0.75 }));
    this.rain.geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(this.dropCount * 6), 3));
    this.rain.frustumCulled = false;
    this.group.add(this.rain);

    this.mist = Array.from({ length: 9 }, () => {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: MIST, color: "#eaf4fa", transparent: true, opacity: 0, depthWrite: false }));
      sprite.scale.set(s * 0.75, 2.4, 1);
      sprite.position.set((random() - 0.5) * s * 0.7, 0.7 + random() * 0.9, (random() - 0.5) * s * 0.8);
      sprite.userData = { x: sprite.position.x, phase: random() * 6 };
      this.group.add(sprite);
      return sprite;
    });
    this.mistLevel = this.mistTarget = this.rainLevel = this.irrigation = 0;
  }

  // Show one reading. `previous` is the reading before it, if known.
  apply(reading, previous) {
    const soil = this.plot.soil;
    const dry = soil.wilting_point_pct ?? 5, full = soil.field_capacity_pct ?? 18;
    this.wetTarget = THREE.MathUtils.clamp((reading.soil_moisture_pct - dry) / (full - dry), 0.03, 1);
    this.rainLevel = Math.min(1, reading.rainfall_mm / 3);
    this.mistTarget = THREE.MathUtils.clamp((reading.air_humidity_pct - 82) / 18, 0, 1);
    this.salt.opacity = mix(0, 0.75, (reading.soil_salinity_ds_m - 2.5) / 4);
    if (previous && reading.rainfall_mm < 0.1 && reading.soil_moisture_pct - previous.soil_moisture_pct > 1.5) this.irrigation = 1;
    this.#season(new Date(reading.timestamp));
  }

  #season(date) {
    const day = Math.floor(date / 86400000);
    if (day === this.day) return;
    this.day = day;
    const month = date.getUTCMonth(), part = date.getUTCDate() / 31, next = (month + 1) % 12;
    const amount = mix(LEAVES[month], LEAVES[next], part);
    this.leafMaterial.color.lerpColors(LEAF_COLORS[month], LEAF_COLORS[next], part);
    const now = month + part; // 3 = start of April
    const flowering = now >= 3 && now < 6 ? Math.sin((now - 3) / 3 * Math.PI) : 0;
    const fruiting = now >= 5.5 && now < 11 ? Math.min(1, (now - 5.5) / 3) * Math.min(1, 11 - now) : 0;
    this.fruitMaterial.color.lerpColors(color("#9aab45"), color("#cf2340"), THREE.MathUtils.clamp((now - 6.8) / 2, 0, 1));

    const helper = new THREE.Object3D();
    this.blobs.forEach((b, i) => {
      helper.position.set(b.x, b.y, b.z);
      helper.rotation.set(b.turn, b.turn * 2, 0);
      helper.scale.set(b.r * amount, b.r * amount * 0.9, b.r * amount);
      helper.updateMatrix();
      this.leaves.setMatrixAt(i, helper.matrix);
    });
    this.spots.forEach((p, i) => {
      helper.position.set(p.x, p.y, p.z);
      helper.rotation.set(2.6, i, 0);
      helper.scale.setScalar(flowering * (0.7 + (i % 5) / 8) + 0.0001);
      helper.updateMatrix();
      this.flowers.setMatrixAt(i, helper.matrix);
      helper.scale.setScalar((i % 9 < 5 ? fruiting : 0) + 0.0001);
      helper.updateMatrix();
      this.fruit.setMatrixAt(i, helper.matrix);
    });
    for (const mesh of [this.leaves, this.flowers, this.fruit]) mesh.instanceMatrix.needsUpdate = true;
  }

  setWatch(on) { this.watching = on; }
  received() { this.blink = 1; }

  mastFoot() {
    return this.group.position.clone().add(new THREE.Vector3(this.size * 0.4, -0.4, this.size * 0.4));
  }

  update(dt, time, still) {
    const ease = 1 - Math.exp(-dt * 4);
    this.wet += (this.wetTarget - this.wet) * ease;
    this.water.scale.y = 2.15 * this.wet;
    this.water.position.y = -2.62 + 2.15 * this.wet / 2;
    this.topSoil.color.lerpColors(color("#e0b077"), color("#8f5f3f"), this.wet);

    this.irrigation = Math.max(0, this.irrigation - dt * 0.35);
    this.channels.color.lerpColors(color("#8d6242"), color("#35bccb"), Math.max(this.irrigation, this.rainLevel));

    this.mistLevel += (this.mistTarget - this.mistLevel) * ease;
    for (const sprite of this.mist) {
      sprite.material.opacity = this.mistLevel * 0.42;
      if (!still) sprite.position.x = sprite.userData.x + Math.sin(time * 0.25 + sprite.userData.phase) * 1.1;
    }
    const wantCloud = this.rainLevel > 0 ? 0.95 : 0;
    this.cloudMaterial.opacity += (wantCloud - this.cloudMaterial.opacity) * ease;
    this.cloud.visible = this.cloudMaterial.opacity > 0.02;
    this.#rain(dt, still);

    this.blink = Math.max(0, this.blink - dt * 1.2);
    this.lamp.material.emissiveIntensity = 0.5 + this.blink * 6;
    this.lamp.scale.setScalar(1 + this.blink * 0.9);
    this.frame.opacity = this.watching ? (still ? 0.95 : 0.7 + Math.sin(time * 3) * 0.3) : 0;
    if (!still) this.leaves.rotation.z = Math.sin(time * 0.9 + this.size) * 0.006;
  }

  #rain(dt, still) {
    const shown = this.rainLevel > 0 ? Math.round(mix(45, this.dropCount, this.rainLevel)) : 0;
    this.rain.geometry.setDrawRange(0, shown * 2);
    if (!shown) return;
    const array = this.rain.geometry.attributes.position.array;
    for (let i = 0; i < shown; i++) {
      const drop = this.drops[i];
      if (!still) drop[1] = drop[1] < 0.2 ? 9 : drop[1] - dt * 13;
      array.set([drop[0], drop[1], drop[2], drop[0], drop[1] + 0.45, drop[2]], i * 6);
    }
    this.rain.geometry.attributes.position.needsUpdate = true;
  }
}
