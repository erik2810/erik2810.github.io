// One particle mesh that every page shares. Published in the clear, so it names no course:
// the simulations themselves come from src/scenes.js, which is sealed with the pages.
//
// A scene is { note, view: { from, look, turn }, steps, every, ease, size, grid, setup(kit) }.
// setup returns TSL functions: init() -> { p, q }, kick() -> vec4 for Q, drift() -> vec4 for P,
// and show() -> vec4(x, y, z, value). Value -1..1 runs from cool to warm; below -2 the particle is hidden.
// kick reads any P, drift reads any Q, so neighbours never see half-updated data.
import * as THREE from './three.js';

const T = THREE.TSL;
const { Fn, storage, instanceIndex, vertexIndex, uniform, float, int, uint, vec3, vec4, mix, hash, uv, smoothstep, positionView } = T;

export async function start({ forceWebGL = false } = {}) {
  const small = Math.min(innerWidth, innerHeight) < 600;
  const N = small ? 128 : 192, count = N * N;
  const webgpu = !forceWebGL && !!navigator.gpu && !!(await navigator.gpu.requestAdapter().catch(() => null));
  const renderer = new THREE.WebGPURenderer({ antialias: !small, alpha: true, forceWebGL: !webgpu });
  await renderer.init();
  renderer.setClearColor(0x000000, 0);
  const canvas = renderer.domElement;
  canvas.className = 'stage';
  canvas.setAttribute('aria-hidden', 'true');

  /* ---------- Buffers. Each kernel has its own nodes, one per buffer: sharing them between kernels makes
     them read-only, and binding a buffer twice in one kernel is refused by WebGPU. ---------- */
  const buffer = () => new THREE.StorageInstancedBufferAttribute(count, 4);
  const OUT = buffer(); // what is drawn, shared by all scenes so that one shape can flow into the next
  const node = (b) => storage(b, 'vec4', count).setPBO(true);

  const u = {
    time: uniform(0), ease: uniform(1), aux: uniform(new THREE.Vector4()), size: uniform(1),
    ray: uniform(new THREE.Vector3(0, 0, -1)), eye: uniform(new THREE.Vector3()), poke: uniform(new THREE.Vector3()), push: uniform(0),
    cool: uniform(new THREE.Color()), warm: uniform(new THREE.Color()), mid: uniform(new THREE.Color()), line: uniform(1),
    near: uniform(4), far: uniform(14),
  };

  const kit = ({ p, q }) => {
    const i = int(instanceIndex);
    const x = i.mod(N), y = i.div(N);
    const clampAt = (b) => (dx, dy) => b.element(y.add(dy).clamp(0, N - 1).mul(N).add(x.add(dx).clamp(0, N - 1)));
    const side = Math.floor(Math.cbrt(count) + 1e-6);
    return {
      T, N, count, i, x, y, u, side, scale: N / 192,
      p: p.element(i), q: q.element(i), pAt: clampAt(p), qAt: clampAt(q), pRaw: (k) => p.element(k),
      s: float(x).div(N - 1), t: float(y).div(N - 1), // 0..1 over the sheet, both ends included
      rnd: (k) => hash(instanceIndex.mul(16).add(k)),
      noise: (k) => hash(instanceIndex.mul(16).add(k).add(uint(u.time.mul(60)).mul(1048583))),
      cell: [i.mod(side), i.div(side).mod(side), i.div(side * side)], // the same particles as a cube
    };
  };
  let kernels = 0;
  const compile = (scene) => {
    // The WebGL fallback reuses a compiled kernel when the code is the same, together with the buffers of the
    // first one. A tiny number that differs from kernel to kernel keeps them apart.
    const P = buffer(), Q = buffer();
    const nodes = () => ({ p: node(P), q: node(Q), out: node(OUT) });
    const kernel = (target, body) => { const n = nodes(); return Fn(() => { n[target].element(instanceIndex).assign(vec4(body(kit(n))).add(++kernels * 1e-20)); })().compute(count); };
    const part = (name, sub) => (k) => { const f = scene.setup(k)[name]; const v = f(); return sub ? v[sub] : v; };
    const has = scene.setup(kit(nodes())), n = nodes();
    return {
      P, Q,
      init: has.init && [kernel('p', part('init', 'p')), kernel('q', part('init', 'q'))],
      kick: has.kick && kernel('q', part('kick')),
      drift: has.drift && kernel('p', part('drift')),
      show: Fn(() => {
        const k = kit(n), out = n.out.element(instanceIndex), old = vec4(out).toVar(), want = vec4(scene.setup(k).show()).toVar();
        // The pointer parts the particles around its line of sight.
        const rel = want.xyz.sub(u.eye), off = rel.sub(u.ray.mul(rel.dot(u.ray))), d = off.length().add(0.001);
        want.xyz.addAssign(off.div(d).mul(u.push).mul(d.mul(d).mul(-5).exp()).mul(0.35));
        // Some particles leave early and some late, so one shape dissolves into the next.
        const own = mix(hash(instanceIndex).mul(0.8).add(0.2).mul(u.ease), 1, u.ease.mul(u.ease).mul(u.ease));
        out.assign(vec4(mix(old.xyz, want.xyz, own), mix(old.w, want.w, own.max(0.12))));
      })().compute(count),
    };
  };

  /* ---------- Drawing ---------- */
  const world = new THREE.Scene(), camera = new THREE.PerspectiveCamera(38, 1, 0.1, 60);
  const ramp = Fn(([v]) => { const c = v.clamp(-1, 1); return mix(mix(u.mid, u.cool, c.negate().max(0)), u.warm, c.max(0)); });
  const depth = () => smoothstep(u.far, u.near, positionView.z.negate()).mul(0.85).add(0.15);

  const dots = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, depthTest: false });
  const dot = storage(OUT, 'vec4', count).toAttribute();
  dots.positionNode = dot.xyz;
  dots.scaleNode = u.size.mul(hash(instanceIndex).mul(0.7).add(0.65)).mul(dot.w.greaterThan(-2).select(1, 0));
  dots.colorNode = vec4(ramp(dot.w), 1);
  dots.opacityNode = smoothstep(0.5, 0.18, uv().sub(0.5).length()).mul(depth()).mul(0.85);
  const cloud = new THREE.Sprite(dots);
  cloud.count = count; cloud.frustumCulled = false;

  const wires = new THREE.LineBasicNodeMaterial({ transparent: true, depthWrite: false, depthTest: false });
  const joint = node(OUT).element(vertexIndex);
  wires.positionNode = joint.xyz;
  wires.colorNode = vec4(ramp(T.varying(joint.w)), 1);
  wires.opacityNode = depth().mul(u.line).mul(0.5);
  const net = new THREE.LineSegments(new THREE.BufferGeometry(), wires);
  net.frustumCulled = false;
  net.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  world.add(net, cloud);

  // Every fourth row and column is drawn as a wire. `part` limits the wires to the first rows of the sheet.
  const nets = {};
  const wiresFor = ({ along = true, across = true, part = 1, every = 4 }) => (nets[[along, across, part, every]] ??= (() => {
    const idx = [], rows = Math.round(N * part);
    const on = (k, n) => k % every === 0 || k === n - 1;
    for (let y = 0; y < rows; y++) for (let x = 0; x < N; x++) {
      if (along && on(y, rows) && x < N - 1) idx.push(y * N + x, y * N + x + 1);
      if (across && on(x, N) && y < rows - 1) idx.push(y * N + x, (y + 1) * N + x);
    }
    return new THREE.BufferAttribute(new Uint32Array(idx), 1);
  })());

  /* ---------- Running ---------- */
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let scene, parts, age = 0, turn = 0, paused = false, last = 0, dirty = true, visible = true;
  const ready = new Map(), spin = { yaw: 0, pitch: 0 }, aim = { yaw: 0, pitch: 0 }, pointer = new THREE.Vector2(9, 9), ray = new THREE.Raycaster();
  const floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit = new THREE.Vector3();
  let shift = 0, shiftY = 0, zoom = 1, push = 0;

  const restart = () => { age = 0; if (parts.init) parts.init.forEach((k) => renderer.compute(k)); };
  function advance(dt) {
    age += dt; u.time.value = age;
    if (scene.every && age > scene.every) { restart(); since = 0.3; }
    scene.tick?.(u.aux.value, age, dt);
    for (let n = scene.steps ?? 1; n--;) { if (parts.kick) renderer.compute(parts.kick); if (parts.drift) renderer.compute(parts.drift); }
  }
  let since = 0;
  function look(dt) {
    const v = scene.view, [r, up] = v.from, narrow = innerWidth < 900;
    turn += dt * (v.turn ?? 0.05);
    aim.yaw += (spin.yaw - aim.yaw) * 0.12; aim.pitch += (spin.pitch - aim.pitch) * 0.12;
    const yaw = (v.yaw ?? 0) + turn + aim.yaw, pitch = Math.min(1.45, Math.max(-0.3, up + aim.pitch)), R = r * (narrow ? 1.3 : 1) * zoom;
    camera.position.set(R * Math.cos(pitch) * Math.sin(yaw), R * Math.sin(pitch), R * Math.cos(pitch) * Math.cos(yaw));
    camera.lookAt(0, v.look ?? 0, 0);
    camera.setViewOffset(innerWidth, innerHeight, -shift * innerWidth, -shiftY * innerHeight, innerWidth, innerHeight);
    camera.updateMatrixWorld();
    u.near.value = R - 3; u.far.value = R + 4.5;
    ray.setFromCamera(pointer, camera);
    u.eye.value.copy(ray.ray.origin); u.ray.value.copy(ray.ray.direction);
    if (ray.ray.intersectPlane(floor, hit)) u.poke.value.copy(hit);
    push += ((Math.abs(pointer.x) <= 1 ? 1 : 0) - push) * 0.08; u.push.value = push;
  }
  function frame(dt) {
    since += dt;
    u.ease.value = scene.ease ?? Math.min(1, 0.02 + (since / 1.7) ** 2.2);
    advance(dt); look(dt);
    renderer.compute(parts.show);
    renderer.render(world, camera);
  }
  // Reduced motion and pause: finish the shape once, then hold it still.
  function still() {
    dirty = false;
    look(0);
    u.ease.value = 1; renderer.compute(parts.show); renderer.render(world, camera);
  }
  renderer.setAnimationLoop((now) => {
    if (!scene || !visible || !canvas.isConnected || document.hidden) return;
    if (now - last < 12) return; // at most about 60 steps a second on fast screens
    const dt = Math.min(0.033, (now - last) / 1000); last = now;
    if (paused || calm.matches) { if (dirty) still(); } else frame(dt);
  });

  function size() {
    const small = innerWidth < 600;
    renderer.setPixelRatio(Math.min(devicePixelRatio, small ? 2 : 1.5));
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); dirty = true;
  }
  function paint() {
    const css = getComputedStyle(document.documentElement), c = (n, d) => css.getPropertyValue(n).trim() || d;
    u.cool.value.set(c('--sim-cool', '#4f8dff')); u.warm.value.set(c('--sim-warm', '#ff8a3d')); u.mid.value.set(c('--sim-mid', '#9fb3dc'));
    dirty = true;
  }

  const api = {
    canvas, kind: webgpu ? 'WebGPU' : 'WebGL', scenes: {},
    // Swapping pages empties the document and drops its listeners, so each page attaches the stage again.
    attach(root = document.body) {
      root.prepend(canvas);
      addEventListener('resize', size);
      addEventListener('pointermove', (e) => {
        if (e.pointerType !== 'touch') pointer.set((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2);
        if (drag) { spin.yaw = drag.yaw - (e.clientX - drag.x) * 0.006; if (e.pointerType !== 'touch') spin.pitch = drag.pitch + (e.clientY - drag.y) * 0.004; dirty = true; }
      });
      let drag = null;
      addEventListener('pointerdown', (e) => { if (e.button === 0 && e.target.closest?.('[data-turn]') && !e.target.closest('a, button')) drag = { x: e.clientX, y: e.clientY, ...spin }; });
      ['pointerup', 'pointercancel'].forEach((t) => addEventListener(t, () => { drag = null; }));
      document.documentElement.addEventListener('pointerleave', () => pointer.set(9, 9));
      matchMedia('(prefers-color-scheme: dark)').onchange = paint;
      size(); paint();
    },
    show(next, { x = 0, y = 0, far = 1 } = {}) {
      shift = x; shiftY = y; zoom = far; dirty = true;
      if (next === scene) return;
      scene = next;
      const first = !ready.has(next);
      if (first) ready.set(next, compile(next));
      parts = ready.get(next);
      // The fallback looks neighbours up in a texture that exists only after a first run and misses what was
      // written before. So everything runs once, and then the scene starts for real.
      if (first && !webgpu) [...(parts.init ?? []), parts.kick, parts.drift].forEach((k) => k && renderer.compute(k));
      net.visible = next.grid !== false;
      if (net.visible) net.geometry.setIndex(wiresFor(next.grid ?? {}));
      u.size.value = (next.size ?? 0.03) * (small ? 1.35 : 1); u.line.value = next.wire ?? 1;
      turn = 0; spin.yaw = spin.pitch = 0; since = 0;
      restart();
      if (paused || calm.matches) for (let k = 0; k < (next.settle ?? 90); k++) advance(1 / 60);
    },
    get paused() { return paused; },
    set paused(v) { paused = v; dirty = true; },
    set visible(v) { visible = v; dirty = true; },
    // For checks: hidden tabs get no animation frames.
    run(n) { for (let k = 0; k < n; k++) frame(1 / 60); },
    read: async (name) => new Float32Array(await renderer.getArrayBufferAsync(name ? parts[name] : OUT)),
    calm,
  };
  return api;
}

// Behind the passphrase form: a sheet with slow waves, nothing more.
export const quiet = {
  view: { from: [7.5, 0.42], turn: 0.03 }, size: 0.026,
  setup: ({ T: { vec4, sin }, s, t, u: { time } }) => ({
    show: () => {
      const x = s.sub(0.5).mul(13), z = t.sub(0.5).mul(13);
      const h = sin(x.mul(0.9).add(time.mul(0.5))).mul(sin(z.mul(0.7).sub(time.mul(0.35)))).add(sin(x.add(z).mul(0.55).add(time.mul(0.4))).mul(0.6));
      return vec4(x, h.mul(0.45), z, h.mul(0.8));
    },
  }),
};
