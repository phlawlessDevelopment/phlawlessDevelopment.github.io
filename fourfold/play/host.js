// SDL and OpenGL ES for the game's WebAssembly, as far as it uses them. The game keeps its own loop;
// Asyncify suspends it inside SDL_GL_SwapWindow until the browser wants the next frame.
const canvas = document.getElementById("game"), note = document.getElementById("note");
const query = new URLSearchParams(location.search);
const say = text => { note.textContent = text; note.hidden = !text; };

// ---- Files ---------------------------------------------------------------------------------------
const shaders = ["world.vert", "world.frag", "shadow.frag", "fx.vert", "fx.frag", "weather.vert", "weather.frag",
  "screen.vert", "blur.frag", "grade.frag", "ui.vert", "ui.frag"].map(n => "shaders/" + n);
const files = new Map();
const text = new TextEncoder(), untext = new TextDecoder();
const kept = name => { try { return localStorage.getItem("fourfold/" + name); } catch { return null; } };

async function get(path) {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r;
}

// ---- Memory --------------------------------------------------------------------------------------
let wasm, u8, i32, f32;
function look() {
  if (u8 && u8.buffer === wasm.memory.buffer) return;
  u8 = new Uint8Array(wasm.memory.buffer);
  i32 = new Int32Array(wasm.memory.buffer);
  f32 = new Float32Array(wasm.memory.buffer);
}
const cstr = p => { look(); p >>>= 0; return untext.decode(u8.slice(p, u8.indexOf(0, p))); };
const alloc = n => { const p = Number(wasm.blood_alloc(n, 16)) >>> 0; look(); if (!p) throw new Error("out of memory"); return p; };

// ---- Suspending ----------------------------------------------------------------------------------
const STACK = 1 << 16;
let nap = 0, waking = false, woke, asleep, swapping = false;
/// Runs `wait` with the game suspended, then hands its result back as the import's return value.
function suspend(wait, frame = false) {
  if (waking) {
    wasm.asyncify_stop_rewind();
    waking = false;
    return woke;
  }
  swapping = frame;
  asleep = wait();
  look();
  i32[nap >> 2] = nap + 8;
  i32[(nap >> 2) + 1] = nap + STACK;
  wasm.asyncify_start_unwind(nap);
  return 0;
}
async function play() {
  let result = wasm.web_main();
  while (asleep) {
    wasm.asyncify_stop_unwind();
    const wait = asleep, frame = swapping;
    asleep = null;
    swapping = false;
    woke = await wait;
    waking = true;
    wasm.asyncify_start_rewind(nap);
    const from = performance.now();
    result = wasm.web_main();
    if (frame) stats.add(performance.now() - from);
  }
  return result;
}

/// Frame times for `?stats`, and for tools/web_check.mjs.
const stats = {
  frames: 0, work: [], gaps: [], last: 0, box: null, points: 0, shown: 0,
  drawn(n) { this.points += n; },
  add(ms) {
    const now = performance.now();
    this.frames++;
    this.shown = this.points / 3;
    this.points = 0;
    this.work.push(ms);
    if (this.last) this.gaps.push(now - this.last);
    this.last = now;
    if (this.work.length > 600) { this.work.shift(); this.gaps.shift(); }
    if (this.box && this.frames % 30 === 0) {
      const s = this.sum();
      this.box.textContent = `${s.fps.toFixed(0)} fps  cpu ${s.cpu.toFixed(1)} ms  worst ${s.worst.toFixed(1)} ms\n${canvas.width}x${canvas.height}  ${(s.triangles / 1000).toFixed(0)}k triangles  heap ${(u8.length / 1048576).toFixed(0)} MB`;
    }
  },
  sum() {
    const mean = a => a.reduce((x, y) => x + y, 0) / Math.max(a.length, 1);
    return { frames: this.frames, fps: 1000 / Math.max(mean(this.gaps), 0.001), cpu: mean(this.work), worst: Math.max(...this.work, 0), triangles: this.shown, heap: u8.length };
  },
  clear() { this.work = []; this.gaps = []; this.last = 0; },
};
if (query.has("stats")) {
  stats.box = document.body.appendChild(document.createElement("div"));
  stats.box.id = "stats";
}

// ---- Window and input ----------------------------------------------------------------------------
const events = [];
const push = (kind, fill) => { if (events.length < 256) events.push([kind, fill]); };
/// Painting every pixel of a dense display costs far more than it shows: stop at about 1080p.
const MOST = 1920 * 1080;
/// How sharp to paint, given how fast this machine has shown itself to be: see `ease`.
let sharp = 1;
const pace = [];
let paced = 0;
/// Paints fewer pixels when frames keep coming late. It never climbs back, so the picture does not flicker between sizes.
function ease() {
  const now = performance.now(), gap = now - paced;
  paced = now;
  if (gap > 250) { pace.length = 0; return; }
  if (stats.shown < 20000 || query.has("sharp")) return;
  if (pace.push(gap) < 90) return;
  const usual = pace.sort((a, b) => a - b)[45];
  pace.length = 0;
  if (usual > 18.5 && sharp > 0.6) sharp = Math.max(sharp * 0.88, 0.6);
}
function fit() {
  const w = Math.max(innerWidth, 1), h = Math.max(innerHeight, 1);
  const k = sharp * Math.min(devicePixelRatio || 1, Math.sqrt(MOST / (w * h)));
  const pw = Math.max(Math.round(w * k), 16), ph = Math.max(Math.round(h * k), 16);
  if (canvas.width !== pw) canvas.width = pw;
  if (canvas.height !== ph) canvas.height = ph;
}
const codes = { Enter: 40, Escape: 41, Backspace: 42, Tab: 43, Space: 44, Delete: 76, ArrowRight: 79, ArrowLeft: 80, ArrowDown: 81, ArrowUp: 82, ShiftLeft: 225, ShiftRight: 229, NumpadEnter: 88 };
for (let i = 1; i <= 12; i++) codes["F" + i] = 57 + i;
for (let i = 0; i < 26; i++) codes["Key" + String.fromCharCode(65 + i)] = 4 + i;
for (let i = 1; i < 10; i++) codes["Digit" + i] = 29 + i;
codes.Digit0 = 39;
function key(e, down) {
  const code = codes[e.code];
  if (code === undefined || e.ctrlKey || e.metaKey || e.altKey) return;
  e.preventDefault();
  wake();
  push(down ? 0x300 : 0x301, p => { i32[(p + 24) >> 2] = code; u8[p + 37] = e.repeat ? 1 : 0; });
}
addEventListener("keydown", e => key(e, true));
addEventListener("keyup", e => key(e, false));
const spot = (p, e) => { f32[(p + 28) >> 2] = e.clientX; f32[(p + 32) >> 2] = e.clientY; };
canvas.addEventListener("pointermove", e => push(0x400, p => spot(p, e)));
function press(e, down) {
  e.preventDefault();
  wake();
  if (down) { canvas.focus(); canvas.setPointerCapture?.(e.pointerId); }
  push(0x400, p => spot(p, e));
  push(down ? 0x401 : 0x402, p => { u8[p + 24] = e.button + 1; spot(p, e); });
}
canvas.addEventListener("pointerdown", e => press(e, true));
canvas.addEventListener("pointerup", e => press(e, false));
canvas.addEventListener("pointercancel", e => press(e, false));
canvas.addEventListener("contextmenu", e => e.preventDefault());
canvas.addEventListener("wheel", e => { e.preventDefault(); push(0x403, p => { f32[(p + 28) >> 2] = -Math.sign(e.deltaY); }); }, { passive: false });
addEventListener("blur", () => push(0x20f, () => {}));
document.addEventListener("visibilitychange", () => { if (document.hidden) push(0x20f, () => {}); });

// The browser's standard gamepad, renumbered the way SDL has it.
const buttons = [0, 1, 2, 3, 9, 10, -1, -1, 4, 6, 7, 8, 11, 12, 13, 14, 5], pads = new Map();
function poll_pads() {
  for (const pad of navigator.getGamepads?.() ?? []) {
    if (!pad || pad.mapping !== "standard") continue;
    const id = pad.index + 1;
    let was = pads.get(id);
    if (!was) {
      pads.set(id, was = { buttons: [], axes: [] });
      push(0x653, p => { i32[(p + 16) >> 2] = id; });
    }
    pad.buttons.forEach((b, i) => {
      if (!(buttons[i] >= 0) || !!was.buttons[i] === b.pressed) return;
      was.buttons[i] = b.pressed;
      push(b.pressed ? 0x651 : 0x652, p => { i32[(p + 16) >> 2] = id; u8[p + 20] = buttons[i]; });
    });
    [...pad.axes.slice(0, 4), pad.buttons[6]?.value ?? 0, pad.buttons[7]?.value ?? 0].forEach((x, i) => {
      if (Math.abs(x - (was.axes[i] ?? 0)) < 0.01) return;
      was.axes[i] = x;
      push(0x650, p => { i32[(p + 16) >> 2] = id; u8[p + 20] = i; const n = Math.round(x * 32767); u8[p + 24] = n & 255; u8[p + 25] = (n >> 8) & 255; });
    });
  }
}
addEventListener("gamepaddisconnected", e => {
  if (pads.delete(e.gamepad.index + 1)) push(0x654, p => { i32[(p + 16) >> 2] = e.gamepad.index + 1; });
});

// ---- Sound ---------------------------------------------------------------------------------------
const RATE = 44100;
let sound = null, until = 0;
/// Browsers keep sound off until the player does something.
function wake() { if (sound?.state === "suspended") sound.resume(); }

// ---- Pictures ------------------------------------------------------------------------------------
const surfaces = new Map();
async function load_png(path) {
  try {
    const bitmap = await createImageBitmap(await (await get(path)).blob(), { premultiplyAlpha: "none" });
    const flat = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d", { willReadFrequently: true });
    flat.drawImage(bitmap, 0, 0);
    const data = flat.getImageData(0, 0, bitmap.width, bitmap.height).data;
    const pixels = alloc(data.length), p = alloc(48);
    u8.set(data, pixels);
    u8.fill(0, p, p + 48);
    i32[(p + 8) >> 2] = bitmap.width;
    i32[(p + 12) >> 2] = bitmap.height;
    i32[(p + 16) >> 2] = bitmap.width * 4;
    i32[(p + 24) >> 2] = pixels;
    surfaces.set(p, { pixels, size: data.length, uses: 1 });
    return p;
  } catch (e) {
    console.warn(e);
    return 0;
  }
}

// ---- GL ------------------------------------------------------------------------------------------
let gl, program = 0;
const things = [null], places = [null], known = new Map();
const keep_thing = x => things.push(x) - 1;
const many = make => (n, p) => { look(); for (let i = 0; i < n; i++) i32[(p >> 2) + i] = keep_thing(make()); };
const env = {
  host_width: () => innerWidth, host_height: () => innerHeight,
  host_say: p => { say(cstr(p)); console.error(cstr(p)); },
  host_size: p => file(cstr(p))?.length ?? -1,
  host_read: (p, to) => { const data = file(cstr(p)); look(); u8.set(data, to >>> 0); },
  host_keep: (name, value) => { if (query.has("start")) return 1; try { localStorage.setItem("fourfold/" + cstr(name), cstr(value)); return 1; } catch { return 0; } },

  SDL_Init: flags => { if (flags === 0x10) return typeof AudioContext === "function" ? 1 : 0; return 1; },
  SDL_Quit: () => {}, SDL_SetHint: () => 1, SDL_GL_SetAttribute: () => 1, SDL_GL_SetSwapInterval: () => 1, SDL_GL_ExtensionSupported: () => 0,
  SDL_CreateWindow: () => 1, SDL_SetWindowIcon: () => 1, SDL_GetError: () => oops,
  SDL_GL_CreateContext: () => {
    gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: "high-performance", preserveDrawingBuffer: query.has("keep") });
    return gl && gl.getExtension("EXT_color_buffer_float") ? 1 : 0;
  },
  SDL_GetTicksNS: () => BigInt(Math.round(performance.now() * 1e6)),
  SDL_GL_SwapWindow: () => suspend(() => new Promise(done => {
    if (!stats.frames) say("");
    requestAnimationFrame(() => { poll_pads(); ease(); fit(); done(1); });
  }), true),
  SDL_GetWindowSize: (_, w, h) => { look(); i32[w >> 2] = innerWidth; i32[h >> 2] = innerHeight; return 1; },
  SDL_GetWindowSizeInPixels: (_, w, h) => { look(); i32[w >> 2] = canvas.width; i32[h >> 2] = canvas.height; return 1; },
  SDL_SetWindowFullscreen: (_, on) => {
    (on ? document.documentElement.requestFullscreen?.() : document.fullscreenElement && document.exitFullscreen())?.catch(() => {});
    return 1;
  },
  SDL_PollEvent: p => {
    const e = events.shift();
    if (!e) return 0;
    look();
    p >>>= 0;
    u8.fill(0, p, p + 128);
    i32[p >> 2] = e[0];
    e[1](p);
    return 1;
  },
  SDL_OpenGamepad: id => id, SDL_CloseGamepad: () => {},
  SDL_OpenAudioDeviceStream: () => { sound = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" }); return 1; },
  SDL_ResumeAudioStreamDevice: () => 1,
  // Says the queue is full while sound is off, so nothing is mixed for nobody.
  SDL_GetAudioStreamQueued: () => sound.state !== "running" ? 1 << 24 : Math.max(0, Math.round((until - sound.currentTime) * RATE)) * 8,
  SDL_PutAudioStreamData: (_, p, bytes) => {
    look();
    const n = bytes >> 3, at = p >> 2;
    if (!n) return 1;
    const clip = sound.createBuffer(2, n, RATE), l = clip.getChannelData(0), r = clip.getChannelData(1);
    for (let i = 0; i < n; i++) { l[i] = f32[at + i * 2]; r[i] = f32[at + i * 2 + 1]; }
    const from = sound.createBufferSource();
    from.buffer = clip;
    from.connect(sound.destination);
    until = Math.max(until, sound.currentTime + 0.005);
    from.start(until);
    until += n / RATE;
    return 1;
  },
  SDL_LoadPNG: p => suspend(() => load_png(cstr(p))),
  SDL_ConvertSurface: p => { surfaces.get(p).uses++; return p; },
  SDL_DestroySurface: p => {
    const s = surfaces.get(p);
    if (!s || --s.uses) return;
    surfaces.delete(p);
    wasm.blood_free(s.pixels, s.size);
    wasm.blood_free(p, 48);
  },

  glGenBuffers: many(() => gl.createBuffer()), glGenVertexArrays: many(() => gl.createVertexArray()), glGenTextures: many(() => gl.createTexture()),
  glGenFramebuffers: many(() => gl.createFramebuffer()), glGenRenderbuffers: many(() => gl.createRenderbuffer()),
  glDeleteTextures: (n, p) => { look(); for (let i = 0; i < n; i++) { const id = i32[(p >> 2) + i]; gl.deleteTexture(things[id]); things[id] = null; } },
  glBindBuffer: (t, id) => gl.bindBuffer(t, things[id]), glBindVertexArray: id => gl.bindVertexArray(things[id]),
  glBindTexture: (t, id) => gl.bindTexture(t, things[id]), glBindFramebuffer: (t, id) => gl.bindFramebuffer(t, things[id]),
  glBindRenderbuffer: (t, id) => gl.bindRenderbuffer(t, things[id]),
  // A length of 0 would mean "the rest of memory" to WebGL.
  glBufferData: (t, n, p, usage) => { look(); if (Number(n) === 0) gl.bufferData(t, 0, usage); else gl.bufferData(t, u8, usage, p >>> 0, Number(n)); },
  glEnableVertexAttribArray: i => gl.enableVertexAttribArray(i), glVertexAttribDivisor: (i, n) => gl.vertexAttribDivisor(i, n),
  glVertexAttribPointer: (i, n, kind, norm, stride, at) => gl.vertexAttribPointer(i, n, kind, !!norm, stride, Number(at)),
  glDrawArrays: (m, a, n) => { stats.drawn(n); gl.drawArrays(m, a, n); },
  glDrawArraysInstanced: (m, a, n, k) => { stats.drawn(n * k); gl.drawArraysInstanced(m, a, n, k); },
  glDrawElementsInstanced: (m, n, kind, at, k) => { stats.drawn(n * k); gl.drawElementsInstanced(m, n, kind, Number(at), k); },
  glDrawElements: (m, n, kind, at) => { stats.drawn(n); gl.drawElements(m, n, kind, Number(at)); },
  glCreateShader: kind => keep_thing(gl.createShader(kind)), glCreateProgram: () => keep_thing(gl.createProgram()),
  glShaderSource: (id, _n, p) => { look(); gl.shaderSource(things[id], cstr(i32[p >> 2])); },
  glCompileShader: id => gl.compileShader(things[id]),
  glGetShaderiv: (id, what, to) => { look(); i32[to >> 2] = gl.getShaderParameter(things[id], what) ? 1 : 0; },
  glGetShaderInfoLog: (id, cap, len, to) => {
    look();
    const log = text.encode(gl.getShaderInfoLog(things[id]) ?? "").subarray(0, cap - 1);
    u8.set(log, to >>> 0);
    i32[len >> 2] = log.length;
  },
  glAttachShader: (p, s) => gl.attachShader(things[p], things[s]), glLinkProgram: p => gl.linkProgram(things[p]),
  glGetProgramiv: (id, what, to) => {
    look();
    const ok = gl.getProgramParameter(things[id], what);
    if (!ok) console.error(gl.getProgramInfoLog(things[id]));
    i32[to >> 2] = ok ? 1 : 0;
  },
  glUseProgram: id => { program = id; gl.useProgram(things[id]); },
  // Uniform names are fixed strings in the module, so their addresses are as good as their letters.
  glGetUniformLocation: (id, name) => {
    const slot = id * 0x1000000 * 16 + name;
    let at = known.get(slot);
    if (at === undefined) {
      const place = gl.getUniformLocation(things[id], cstr(name));
      known.set(slot, at = place ? places.push(place) - 1 : -1);
    }
    return at;
  },
  glUniform1i: (at, x) => gl.uniform1i(places[at], x), glUniform1f: (at, x) => gl.uniform1f(places[at], x),
  glUniform2f: (at, x, y) => gl.uniform2f(places[at], x, y), glUniform3f: (at, x, y, z) => gl.uniform3f(places[at], x, y, z),
  glUniform4f: (at, x, y, z, w) => gl.uniform4f(places[at], x, y, z, w),
  glUniform4fv: (at, n, p) => { look(); gl.uniform4fv(places[at], f32, p >> 2, n * 4); },
  glUniformMatrix4fv: (at, n, flip, p) => { look(); gl.uniformMatrix4fv(places[at], !!flip, f32, p >> 2, n * 16); },
  glTexParameteri: (t, k, v) => gl.texParameteri(t, k, v), glPixelStorei: (k, v) => gl.pixelStorei(k, v),
  glTexImage2D: (t, level, internal, w, h, border, format, kind, p) => {
    look();
    if (p) gl.texImage2D(t, level, internal, w, h, border, format, kind, u8, p >>> 0);
    else gl.texImage2D(t, level, internal, w, h, border, format, kind, null);
  },
  glDrawBuffers: (n, p) => { look(); gl.drawBuffers([...i32.subarray(p >> 2, (p >> 2) + n)]); },
};
// Calls that need no translation at all.
for (const name of ["glFlush", "glEnable", "glDisable", "glViewport", "glClearColor", "glClear", "glBlendFunc", "glDepthFunc", "glCullFace", "glPolygonOffset",
  "glActiveTexture", "glGenerateMipmap", "glReadBuffer", "glBlitFramebuffer", "glRenderbufferStorageMultisample"]) {
  const plain = name[2].toLowerCase() + name.slice(3);
  env[name] = (...a) => gl[plain](...a);
}
env.glDepthMask = on => gl.depthMask(!!on);
env.glFramebufferTexture2D = (t, a, tt, id, level) => gl.framebufferTexture2D(t, a, tt, things[id], level);
env.glFramebufferRenderbuffer = (t, a, rt, id) => gl.framebufferRenderbuffer(t, a, rt, things[id]);

let oops = 0;
function file(name) {
  // `?start=at_-60_-76` wakes up anywhere, and saves nothing.
  if (name === "start.txt") return query.has("start") ? text.encode(query.get("start")) : undefined;
  if (files.has(name)) return files.get(name);
  const saved = kept(name);
  return saved === null ? undefined : text.encode(saved);
}

try {
  say("Unrolling the map…");
  const module = get("fourfold.wasm").then(r => WebAssembly.compileStreaming(r));
  const models = (await (await get("assets/models.txt")).text()).split("\n").filter(Boolean);
  const bytes = async body => new Uint8Array(await new Response(body).arrayBuffer());
  await Promise.all([
    ...["font.sdf", "font.txt", "wren.bin", ...shaders].map(async n => files.set(n, await bytes((await get("assets/" + n)).body))),
    ...models.map(async n => files.set(n, await bytes((await get(`assets/${n}z`)).body.pipeThrough(new DecompressionStream("gzip"))))),
  ]);
  const compiled = await module;
  // An import nobody wrote should name itself, not fail to link.
  for (const { name } of WebAssembly.Module.imports(compiled)) env[name] ??= () => { throw new Error(`${name} is not in web/host.js`); };
  wasm = (await WebAssembly.instantiate(compiled, { env })).exports;
  look();
  wasm.__wasm_call_ctors?.();
  nap = alloc(STACK);
  const why = text.encode("WebGL 2 with float render targets is not available.\0");
  oops = alloc(why.length);
  u8.set(why, oops);
  fit();
  canvas.focus();
  window.fourfold = { stats, events: push };
  if (await play() === 0) say("Until next time.\nReload the page to walk again.");
} catch (e) {
  console.error(e);
  say("The game stopped: " + (e.message ?? e));
}
