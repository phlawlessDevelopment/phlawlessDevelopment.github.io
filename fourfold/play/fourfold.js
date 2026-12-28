// Runs fourfold.wasm in a browser. Supplies the parts of SDL3, OpenGL ES 3.0 and libc the game
// imports, using WebGL2, Web Audio, the Gamepad API and local storage.
"use strict";
(() => {
  const canvas = document.getElementById("game");
  const status = document.getElementById("status");
  const say = text => { status.textContent = text; status.hidden = !text; };

  const SHADERS = ["blur.frag", "fx.frag", "fx.vert", "grade.frag", "screen.vert", "shadow.frag",
    "ui.frag", "ui.vert", "weather.frag", "weather.vert", "world.frag", "world.vert"];
  const FILES = ["assets/font.sdf", "assets/font.txt", ...SHADERS.map(n => "assets/shaders/" + n)];

  let wasm, memory, u8, i32, f32, dv;
  // Views go stale whenever the game's memory grows.
  const views = () => {
    if (u8 && u8.buffer === memory.buffer) return;
    u8 = new Uint8Array(memory.buffer);
    i32 = new Int32Array(memory.buffer);
    f32 = new Float32Array(memory.buffer);
    dv = new DataView(memory.buffer);
  };
  const utf8 = new TextDecoder();
  const text = (p, n) => {
    views();
    p >>>= 0;
    if (n === undefined) { n = 0; while (u8[p + n]) n++; }
    return utf8.decode(u8.slice(p, p + n));
  };
  const put32 = (p, v) => { views(); i32[p >>> 2] = v; };

  // ---- Memory set aside for this script by host.c, which fixes these sizes ----
  const SURFACE_BYTES = 1280 * 720 * 4;
  const STACK_BYTES = 1 << 18;
  let host = 0, stack = 0, surface = 0, pixels = 0, message = 0;
  const reserve = () => {
    host = wasm.host_room();
    message = host;
    surface = host + 1024;
    stack = host + 4096;
    pixels = stack + STACK_BYTES;
    views();
    u8.set(new TextEncoder().encode("WebGL2 is not available\0"), message);
  };

  // ---- Suspending the game loop (Asyncify) ----
  let waiting = null, answer = 0;
  // `start` is given a function to call with the import's result once it is ready.
  const suspend = start => {
    if (wasm.asyncify_get_state() === 2) {
      wasm.asyncify_stop_rewind();
      return answer;
    }
    views();
    i32[stack >>> 2] = stack + 8;
    i32[(stack >>> 2) + 1] = stack + STACK_BYTES;
    wasm.asyncify_start_unwind(stack);
    waiting = start;
    return 0;
  };
  class Exit { constructor(code) { this.code = code; } }
  const enter = () => {
    try {
      wasm._start();
      if (wasm.asyncify_get_state() === 1) {
        wasm.asyncify_stop_unwind();
        const start = waiting;
        waiting = null;
        start(value => {
          answer = value;
          wasm.asyncify_start_rewind(stack);
          enter();
        });
        return;
      }
      finished(0);
    } catch (e) {
      if (e instanceof Exit) finished(e.code);
      else { console.error(e); finished(1); }
    }
  };
  const finished = code => {
    if (audio) audio.close();
    if (code === 0) location.href = "../";
    else say("Fourfold stopped unexpectedly. Reload the page to carry on from your last save.");
  };

  // ---- Files: assets are read-only, /data/fourfold lives in local storage ----
  const files = new Map();
  const SAVES = "/data/fourfold/", KEY = "fourfold:";
  const latin = b => { let s = ""; for (const c of b) s += String.fromCharCode(c); return s; };
  const loadSaves = () => {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k.startsWith(KEY)) files.set(SAVES + k.slice(KEY.length), Uint8Array.from(localStorage.getItem(k), c => c.charCodeAt(0)));
      }
    } catch { /* Storage is blocked: play without saving. */ }
  };
  const isSave = path => path.startsWith(SAVES) && !path.includes(".blood-tmp-");
  const store = path => {
    if (!isSave(path)) return;
    try {
      const data = files.get(path);
      if (data) localStorage.setItem(KEY + path.slice(SAVES.length), latin(data));
      else localStorage.removeItem(KEY + path.slice(SAVES.length));
    } catch { /* As above. */ }
  };
  const dirs = new Set(["/", ".", "/data", "/data/fourfold"]);
  const open_ = new Map();
  let nextFd = 10;
  const ENOENT = 2, EBADF = 9;
  const failed = code => { wasm.set_errno(code); return -1; };
  const at = (dir, path) => path.startsWith("/") || !open_.has(dir) ? path : open_.get(dir).path.replace(/\/$/, "") + "/" + path;
  const openPath = (path, flags) => {
    path = path.length > 1 ? path.replace(/\/$/, "") : path;
    // Blood uses the BSD values of O_CREAT and O_TRUNC everywhere but Linux.
    const create = flags & 0x200, trunc = flags & 0x400;
    if (!dirs.has(path)) {
      if (!files.has(path) && !create) return failed(ENOENT);
      if (!files.has(path) || trunc) files.set(path, new Uint8Array(0));
    }
    open_.set(nextFd, { path, pos: 0 });
    return nextFd++;
  };
  const statInto = (path, p) => {
    path = path.length > 1 ? path.replace(/\/$/, "") : path;
    const file = files.get(path);
    if (!file && !dirs.has(path)) return failed(ENOENT);
    views();
    p >>>= 0;
    u8.fill(0, p, p + 144);
    dv.setBigUint64(p + 8, 1n, true);
    dv.setBigUint64(p + 16, 1n, true);
    dv.setUint32(p + 24, file ? 0o100644 : 0o040755, true);
    dv.setBigInt64(p + 48, BigInt(file ? file.length : 0), true);
    return 0;
  };
  const vectors = (iov, n, each) => {
    views();
    let total = 0;
    for (let i = 0; i < n; i++) {
      const p = dv.getUint32(iov + i * 8, true), len = dv.getUint32(iov + i * 8 + 4, true);
      const done = each(p, len);
      total += done;
      if (done < len) break;
    }
    return total;
  };
  let line = "";
  const wasi = {
    fd_read(fd, iov, n, out) {
      const f = open_.get(fd);
      if (!f) return 8;
      const data = files.get(f.path);
      put32(out, vectors(iov >>> 0, n, (p, len) => {
        const part = data.subarray(f.pos, f.pos + len);
        u8.set(part, p);
        f.pos += part.length;
        return part.length;
      }));
      return 0;
    },
    fd_write(fd, iov, n, out) {
      const f = open_.get(fd);
      if (!f && fd !== 1 && fd !== 2) return 8;
      put32(out, vectors(iov >>> 0, n, (p, len) => {
        const part = u8.slice(p, p + len);
        if (f) {
          const old = files.get(f.path), grown = new Uint8Array(Math.max(old.length, f.pos + len));
          grown.set(old);
          grown.set(part, f.pos);
          files.set(f.path, grown);
          f.pos += len;
          store(f.path);
        } else {
          line += utf8.decode(part);
          const lines = line.split("\n");
          line = lines.pop();
          lines.forEach(l => console.warn(l));
        }
        return len;
      }));
      return 0;
    },
    proc_exit(code) { throw new Exit(code); },
  };
  const libc = {
    getentropy(p, n) { views(); crypto.getRandomValues(u8.subarray(p >>> 0, (p >>> 0) + n)); return 0; },
    lstat: (path, p) => statInto(text(path), p),
    fstatat: (dir, path, p) => statInto(at(dir, text(path)), p),
    fstat: (fd, p) => open_.has(fd) ? statInto(open_.get(fd).path, p) : failed(EBADF),
    mkdir(path) { dirs.add(text(path)); return 0; },
    open: (path, flags) => openPath(text(path), flags),
    openat: (dir, path, flags) => openPath(at(dir, text(path)), flags),
    close: fd => open_.delete(fd) ? 0 : failed(EBADF),
    fchmod: () => 0,
    fcntl: () => 0,
    fsync: () => 0,
    rename(a, b) {
      a = text(a); b = text(b);
      if (!files.has(a)) return failed(ENOENT);
      files.set(b, files.get(a));
      files.delete(a);
      store(a);
      store(b);
      return 0;
    },
    unlinkat(dir, path) {
      path = at(dir, text(path));
      const had = files.delete(path);
      store(path);
      return had ? 0 : failed(ENOENT);
    },
  };

  // ---- Input ----
  const events = [];
  const LETTERS = {};
  for (let i = 0; i < 26; i++) LETTERS["Key" + String.fromCharCode(65 + i)] = 4 + i;
  for (let i = 1; i < 10; i++) LETTERS["Digit" + i] = 29 + i;
  const KEYS = { ...LETTERS, Digit0: 39, Enter: 40, Escape: 41, Backspace: 42, Tab: 43, Space: 44, F11: 68,
    ArrowRight: 79, ArrowLeft: 80, ArrowDown: 81, ArrowUp: 82, NumpadEnter: 40, ShiftLeft: 225, ShiftRight: 225 };
  const push = (kind, fill) => events.push({ kind, fill });
  const key = down => e => {
    const code = KEYS[e.code];
    if (!code || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    unlock();
    push(down ? 0x300 : 0x301, p => {
      dv.setUint32(p + 24, code, true);
      u8[p + 36] = down ? 1 : 0;
      u8[p + 37] = e.repeat ? 1 : 0;
    });
  };
  addEventListener("keydown", key(true));
  addEventListener("keyup", key(false));
  const point = (e, p) => { dv.setFloat32(p + 28, e.clientX, true); dv.setFloat32(p + 32, e.clientY, true); };
  addEventListener("pointermove", e => push(0x400, p => point(e, p)));
  const button = (down, e) => push(down ? 0x401 : 0x402, p => { u8[p + 24] = e.button + 1; u8[p + 25] = down ? 1 : 0; point(e, p); });
  canvas.addEventListener("mousedown", e => { e.preventDefault(); unlock(); canvas.focus(); button(true, e); });
  addEventListener("mouseup", e => button(false, e));
  canvas.addEventListener("contextmenu", e => e.preventDefault());
  canvas.addEventListener("wheel", e => {
    e.preventDefault();
    const step = e.deltaMode === 0 ? e.deltaY / 100 : e.deltaY / 3;
    push(0x403, p => dv.setFloat32(p + 28, -step, true));
  }, { passive: false });
  const lost = () => push(0x20f, () => {});
  addEventListener("blur", lost);
  document.addEventListener("visibilitychange", () => { if (document.hidden) lost(); });
  // Browsers keep the Esc that leaves fullscreen to themselves, so pause as if focus had gone.
  document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement) lost(); });

  // Standard gamepad buttons as SDL numbers them. 6 and 7 are the triggers, which SDL reports as axes.
  const PAD = [0, 1, 2, 3, 9, 10, -1, -1, 4, 6, 7, 8, 11, 12, 13, 14, 5];
  const pads = new Map();
  const pollPads = () => {
    const now = navigator.getGamepads ? [...navigator.getGamepads()].filter(g => g && g.connected && g.mapping === "standard") : [];
    const device = (id, added) => push(added ? 0x653 : 0x654, p => dv.setUint32(p + 16, id, true));
    for (const id of [...pads.keys()]) if (!now.some(g => g.index + 1 === id)) { pads.delete(id); device(id, false); }
    for (const g of now) {
      const id = g.index + 1;
      if (!pads.has(id)) { pads.set(id, { buttons: [], axes: [] }); device(id, true); }
      const was = pads.get(id);
      PAD.forEach((n, i) => {
        const down = !!(g.buttons[i] && g.buttons[i].pressed);
        if (n < 0 || down === !!was.buttons[i]) return;
        was.buttons[i] = down;
        push(down ? 0x651 : 0x652, p => { dv.setUint32(p + 16, id, true); u8[p + 20] = n; u8[p + 21] = down ? 1 : 0; });
      });
      const axes = [0, 1, 2, 3].map(i => g.axes[i] || 0).concat([6, 7].map(i => g.buttons[i] ? g.buttons[i].value : 0));
      axes.forEach((v, i) => {
        const n = Math.round(Math.max(-1, Math.min(1, v)) * 32767);
        if (n === (was.axes[i] || 0)) return;
        was.axes[i] = n;
        push(0x650, p => { dv.setUint32(p + 16, id, true); u8[p + 20] = i; dv.setInt16(p + 24, n, true); });
      });
    }
  };

  // ---- Sound: each block the mixer hands over is queued right behind the last ----
  const RATE = 44100;
  let audio = null, cursor = 0;
  const unlock = () => { if (audio && audio.state === "suspended") audio.resume(); };
  const played = () => Math.floor(audio.currentTime * RATE);

  // ---- SDL ----
  let gl = null;
  const paintings = new Map();
  // Pixels of a painting, or null. The game asks for PNGs; the web build ships them as WebP.
  const painting = path => {
    if (!paintings.has(path)) {
      paintings.set(path, fetch(path.replace(/\.png$/, ".webp"))
        .then(r => { if (!r.ok) throw new Error(path + ": " + r.status); return r.blob(); })
        .catch(e => { console.warn(e); paintings.delete(path); return null; }));
    }
    return paintings.get(path).then(async blob => {
      if (!blob) return null;
      const bitmap = await createImageBitmap(blob);
      const c = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d", { willReadFrequently: true });
      c.drawImage(bitmap, 0, 0);
      bitmap.close();
      return c.getImageData(0, 0, c.canvas.width, c.canvas.height);
    }).catch(e => { console.warn(e); return null; });
  };
  const fit = () => {
    const scale = Math.min(devicePixelRatio || 1, 2);
    const w = Math.max(16, Math.round(innerWidth * scale)), h = Math.max(16, Math.round(innerHeight * scale));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
  };
  const sdl = {
    SDL_Init: () => 1,
    SDL_Quit() {},
    SDL_SetHint: () => 1,
    SDL_GetError: () => message,
    SDL_GetTicksNS: () => BigInt(Math.round(performance.now() * 1e6)) + 1n,
    SDL_CreateWindow: () => 1,
    SDL_DestroyWindow() {},
    SDL_SetWindowIcon: () => 1,
    SDL_GL_SetAttribute: () => 1,
    SDL_GL_SetSwapInterval: () => 1,
    SDL_GL_CreateContext() {
      gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: "high-performance" });
      if (!gl || !gl.getExtension("EXT_color_buffer_float")) return 0;
      return 1;
    },
    SDL_GL_SwapWindow: () => suspend(done => requestAnimationFrame(() => {
      if (!status.hidden) say("");
      done(1);
    })),
    SDL_GetWindowSize(w, a, b) { fit(); put32(a, Math.max(1, innerWidth)); put32(b, Math.max(1, innerHeight)); return 1; },
    SDL_GetWindowSizeInPixels(w, a, b) { put32(a, canvas.width); put32(b, canvas.height); return 1; },
    SDL_SetWindowFullscreen(w, on) {
      if (!on) { if (document.fullscreenElement) document.exitFullscreen(); return 1; }
      // Browsers only allow this straight after a click or key press.
      if (!document.fullscreenEnabled || (navigator.userActivation && !navigator.userActivation.isActive)) return 0;
      document.documentElement.requestFullscreen().catch(() => {});
      return 1;
    },
    SDL_PollEvent(p) {
      if (!events.length) pollPads();
      const e = events.shift();
      if (!e) return 0;
      views();
      p >>>= 0;
      u8.fill(0, p, p + 128);
      dv.setUint32(p, e.kind, true);
      e.fill(p);
      return 1;
    },
    SDL_OpenGamepad: id => id,
    SDL_CloseGamepad() {},
    SDL_LoadPNG(path) {
      const name = text(path);
      if (!name.startsWith("assets/art/")) return 0;
      return suspend(done => painting(name).then(image => {
        if (!image || image.data.length > SURFACE_BYTES) return done(0);
        views();
        u8.set(image.data, pixels);
        dv.setUint32(surface, 0, true);
        dv.setUint32(surface + 4, 0x16762004, true);
        dv.setInt32(surface + 8, image.width, true);
        dv.setInt32(surface + 12, image.height, true);
        dv.setInt32(surface + 16, image.width * 4, true);
        dv.setBigUint64(surface + 24, BigInt(pixels), true);
        done(surface);
      }));
    },
    // Pixels are already RGBA in the one surface we keep, so converting and freeing do nothing.
    SDL_ConvertSurface: s => s,
    SDL_DestroySurface() {},
    SDL_OpenAudioDeviceStream() {
      try { audio = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" }); } catch { return 0; }
      return 1;
    },
    SDL_ResumeAudioStreamDevice: () => 1,
    // Until the first click or key press sound is locked. Claim a full queue so music waits for it.
    SDL_GetAudioStreamQueued: () => audio.state === "running" ? Math.max(0, cursor - played()) * 8 : 1 << 24,
    SDL_PutAudioStreamData(s, p, bytes) {
      views();
      const n = bytes >> 3, from = p >>> 2;
      if (n < 1) return 1;
      const block = audio.createBuffer(2, n, RATE), l = block.getChannelData(0), r = block.getChannelData(1);
      for (let i = 0; i < n; i++) { l[i] = f32[from + i * 2]; r[i] = f32[from + i * 2 + 1]; }
      cursor = Math.max(cursor, played() + 256);
      const source = audio.createBufferSource();
      source.buffer = block;
      source.connect(audio.destination);
      source.start(cursor / RATE);
      cursor += n;
      return 1;
    },
  };

  // ---- OpenGL ES 3.0: names become WebGL objects ----
  const objects = [null];
  const add = o => objects.push(o) - 1;
  const gen = make => (n, p) => { for (let i = 0; i < n; i++) put32(p + i * 4, add(gl[make]())); };
  const places = [null], found = new Map();
  const writeLog = (log, cap, len, p) => {
    views();
    const bytes = new TextEncoder().encode(log || "").subarray(0, cap - 1);
    u8.set(bytes, p >>> 0);
    u8[(p >>> 0) + bytes.length] = 0;
    put32(len, bytes.length);
  };
  const floats = (p, n) => { views(); return f32.subarray(p >>> 2, (p >>> 2) + n); };
  const gles = {
    glGetString: () => message,
    glGenBuffers: gen("createBuffer"),
    glGenVertexArrays: gen("createVertexArray"),
    glGenTextures: gen("createTexture"),
    glGenFramebuffers: gen("createFramebuffer"),
    glGenRenderbuffers: gen("createRenderbuffer"),
    glBindBuffer: (t, id) => gl.bindBuffer(t, objects[id]),
    glBindVertexArray: id => gl.bindVertexArray(objects[id]),
    glBindTexture: (t, id) => gl.bindTexture(t, objects[id]),
    glBindFramebuffer: (t, id) => gl.bindFramebuffer(t, objects[id]),
    glBindRenderbuffer: (t, id) => gl.bindRenderbuffer(t, objects[id]),
    glDeleteTextures(n, p) {
      views();
      for (let i = 0; i < n; i++) { const id = i32[(p >>> 2) + i]; gl.deleteTexture(objects[id]); objects[id] = null; }
    },
    glBufferData(target, bytes, p, usage) {
      views();
      if (p) gl.bufferData(target, u8, usage, p >>> 0, Number(bytes)); else gl.bufferData(target, Number(bytes), usage);
    },
    glVertexAttribPointer: (i, size, type, norm, stride, offset) => gl.vertexAttribPointer(i, size, type, !!norm, stride, Number(offset)),
    glDepthMask: on => gl.depthMask(!!on),
    glCreateShader: kind => add(gl.createShader(kind)),
    glCreateProgram: () => add(gl.createProgram()),
    glShaderSource(id, n, p) { views(); gl.shaderSource(objects[id], text(Number(dv.getBigUint64(p >>> 0, true)))); },
    glCompileShader: id => gl.compileShader(objects[id]),
    glGetShaderiv: (id, what, p) => put32(p, Number(gl.getShaderParameter(objects[id], what))),
    glGetShaderInfoLog: (id, cap, len, p) => writeLog(gl.getShaderInfoLog(objects[id]), cap, len, p),
    glAttachShader: (p, s) => gl.attachShader(objects[p], objects[s]),
    glLinkProgram: p => gl.linkProgram(objects[p]),
    glGetProgramiv: (id, what, p) => put32(p, Number(gl.getProgramParameter(objects[id], what))),
    glGetProgramInfoLog: (id, cap, len, p) => writeLog(gl.getProgramInfoLog(objects[id]), cap, len, p),
    glUseProgram: p => gl.useProgram(objects[p]),
    glGetUniformLocation(p, name) {
      name = text(name);
      const k = p + " " + name;
      if (!found.has(k)) {
        const place = gl.getUniformLocation(objects[p], name);
        found.set(k, place ? places.push(place) - 1 : -1);
      }
      return found.get(k);
    },
    glUniform1i: (at, x) => gl.uniform1i(places[at], x),
    glUniform1f: (at, x) => gl.uniform1f(places[at], x),
    glUniform2f: (at, x, y) => gl.uniform2f(places[at], x, y),
    glUniform3f: (at, x, y, z) => gl.uniform3f(places[at], x, y, z),
    glUniform4f: (at, x, y, z, w) => gl.uniform4f(places[at], x, y, z, w),
    glUniform4fv: (at, n, p) => gl.uniform4fv(places[at], floats(p, n * 4)),
    glUniformMatrix4fv: (at, n, t, p) => gl.uniformMatrix4fv(places[at], !!t, floats(p, n * 16)),
    glTexImage2D(target, level, internal, w, h, border, format, type, p) {
      views();
      if (p) gl.texImage2D(target, level, internal, w, h, border, format, type, u8, p >>> 0);
      else gl.texImage2D(target, level, internal, w, h, border, format, type, null);
    },
    glFramebufferTexture2D: (t, a, tt, tex, level) => gl.framebufferTexture2D(t, a, tt, objects[tex], level),
    glFramebufferRenderbuffer: (t, a, rt, rb) => gl.framebufferRenderbuffer(t, a, rt, objects[rb]),
    glReadPixels(x, y, w, h, format, type, p) { views(); gl.readPixels(x, y, w, h, format, type, u8, p >>> 0); },
    glDrawBuffers(n, p) { views(); gl.drawBuffers(Array.from(i32.subarray(p >>> 2, (p >>> 2) + n), b => b >>> 0)); },
  };
  // Everything else takes plain numbers and has the same name in WebGL2.
  const env = new Proxy({ ...libc, ...sdl, ...gles }, {
    get(own, name) {
      if (own[name]) return own[name];
      const same = name.startsWith("gl") ? name[2].toLowerCase() + name.slice(3) : "";
      if (same && same in WebGL2RenderingContext.prototype) return own[name] = (...a) => gl[same](...a);
      return () => { throw new Error("Not available in the browser build: " + name); };
    },
  });

  const start = async () => {
    say("Loading…");
    const [module] = await Promise.all([
      WebAssembly.compileStreaming(fetch("fourfold.wasm")),
      painting("assets/art/panels/title.png"),
      ...FILES.map(async name => {
        const r = await fetch(name);
        if (!r.ok) throw new Error(name + ": " + r.status);
        files.set(name, new Uint8Array(await r.arrayBuffer()));
      }),
    ]);
    loadSaves();
    const instance = await WebAssembly.instantiate(module, { env, wasi_snapshot_preview1: wasi });
    wasm = instance.exports;
    memory = wasm.memory;
    reserve();
    say("Raising the four roads…");
    // Let the message paint before the world is built.
    requestAnimationFrame(() => setTimeout(enter, 0));
  };
  start().catch(e => {
    console.error(e);
    say("Fourfold could not load. It needs an up-to-date desktop browser with WebGL2.");
  });
})();
