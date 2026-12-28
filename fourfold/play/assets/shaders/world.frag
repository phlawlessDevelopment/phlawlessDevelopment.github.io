#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DShadow;
in vec3 v_world;
in vec3 v_normal;
in vec3 v_color;
in float v_mat;
in float v_flash;
in vec4 v_land;
in vec4 v_shadow;
uniform sampler2DShadow u_shadow;
uniform sampler2D u_noise;
uniform vec3 u_eye;
uniform vec3 u_sun;          // toward the sun
uniform vec3 u_sun_color;
uniform vec3 u_sky;          // ambient from above
uniform vec3 u_bounce;       // ambient from below
uniform vec3 u_fog;
uniform vec3 u_under;        // light thrown up by whatever fills the drops
uniform vec2 u_haze;         // height of that fill, and how thickly mist hangs over it
uniform float u_time;
#ifdef FADE
// The same surface with holes in it, for props that may stand between the eye and the hero. Only
// this variant discards, so everything drawn without it keeps its early depth test.
uniform vec3 u_hero;
const int u_kind = 1;
#else
uniform int u_kind;          // 0 figures, 1 props, 2 terrain, 3 water, lava, cloud and mist
#endif
uniform vec4 u_lamps[16];    // pairs: xyz + radius, rgb
uniform int u_lamp_count;
layout(location=0) out vec4 o_color;
layout(location=1) out vec4 o_ink;     // view-space normal, how much ink the surface takes

#define C(h) pow(vec3(float(((h) >> 16) & 255), float(((h) >> 8) & 255), float((h) & 255)) / 255.0, vec3(2.2))

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
// Value noise from a 64x64 lattice; the smoothed fraction lets the sampler do the four-way blend.
float noise(vec2 p) {
    vec2 i = floor(p), f = p - i;
    return texture(u_noise, (i + f * f * (3.0 - 2.0 * f) + 0.5) / 64.0).r;
}
// A loose brush: warped noise, laid down in three flat tones with soft edges.
float daub(vec2 p) {
    p += 1.4 * vec2(noise(p * 0.7), noise(p * 0.7 + 9.0));
    return noise(p) * 0.65 + noise(p * 2.9) * 0.35;
}
float tones(float v) { return 0.5 * smoothstep(0.38, 0.43, v) + 0.5 * smoothstep(0.55, 0.60, v); }
// The same tones with edges as sharp as the pixels allow, for cliffs whose paint stretches over a slope.
float cuts(float v) {
    float w = clamp(fwidth(v) * 1.2, 0.006, 0.03);
    return 0.5 * smoothstep(0.405 - w, 0.405 + w, v) + 0.5 * smoothstep(0.575 - w, 0.575 + w, v);
}
vec3 ramp(vec3 a, vec3 b, vec3 c, float t) { return t < 0.5 ? mix(a, b, t * 2.0) : mix(b, c, t * 2.0 - 1.0); }
// Cracked plates: distance to the nearest joint, and the plate's own number.
vec2 plates(vec2 p) {
    vec2 i = floor(p), f = p - i;
    float a = 8.0, b = 8.0, id = 0.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        vec2 g = vec2(x, y);
        float h = hash(i + g);
        vec2 d = g + vec2(h, fract(h * 57.31)) * 0.86 + 0.07 - f;
        float k = dot(d, d);
        if (k < a) { b = a; a = k; id = h; } else if (k < b) b = k;
    }
    return vec2(sqrt(b) - sqrt(a), id);
}

float shadow() {
    vec3 s = v_shadow.xyz * 0.5 + 0.5;
    if (s.x < 0.0 || s.x > 1.0 || s.y < 0.0 || s.y > 1.0 || s.z > 1.0) return 1.0;
    s.z -= 0.0012;
    float t = 1.0 / 2048.0, lit = 0.0;
    lit += texture(u_shadow, s + vec3(-0.6, -1.1, 0.0) * t);
    lit += texture(u_shadow, s + vec3(1.1, -0.6, 0.0) * t);
    lit += texture(u_shadow, s + vec3(0.6, 1.1, 0.0) * t);
    lit += texture(u_shadow, s + vec3(-1.1, 0.6, 0.0) * t);
    vec2 e = smoothstep(vec2(0.38), vec2(0.5), abs(s.xy - 0.5));
    return mix(smoothstep(0.15, 0.85, lit * 0.25), 1.0, max(e.x, e.y));
}

// Ring-laid paving, joint-darkened. Returns (shade, joint).
vec2 paving(vec2 p, float ring) {
    float r = length(p), k = floor(r / ring);
    float n = max(6.0, floor(k * 5.0 + 5.0));
    float a = atan(p.y, p.x) / 6.2831853 + hash(vec2(k, 3.0));
    vec2 cell = vec2(k, floor(fract(a) * n));
    vec2 f = vec2(fract(r / ring), fract(fract(a) * n));
    vec2 w = vec2(0.045 / ring, 0.045 * n / max(6.2831853 * r, 0.5));
    vec2 j = smoothstep(vec2(0.0), w, f) * smoothstep(vec2(0.0), w, 1.0 - f);
    return vec2(0.86 + 0.24 * hash(cell), j.x * j.y);
}
// Flagstones in broken rows. Returns (shade, joint, how sunken the slab is).
vec3 slabs(vec2 p, vec2 size) {
    p = mat2(0.94, 0.34, -0.34, 0.94) * p / size;
    float row = floor(p.y);
    p.x += hash(vec2(row, 7.0));
    vec2 cell = vec2(floor(p.x), row), f = fract(p);
    vec2 w = 0.035 / size;
    vec2 j = smoothstep(vec2(0.0), w, f) * smoothstep(vec2(0.0), w, 1.0 - f);
    float h = hash(cell + 2.0);
    return vec3(0.86 + 0.26 * h, j.x * j.y, step(0.90, fract(h * 13.7)));
}

// Heads of cloud packed together: which way the nearest one bulges, and how high it stands here.
vec3 heads(vec2 p) {
    vec2 i = floor(p), f = p - i, lean = vec2(0.0);
    float top = -9.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        vec2 g = vec2(x, y);
        float h = hash(i + g);
        vec2 d = f - g - vec2(h, fract(h * 91.7)) * 0.8 - 0.1;
        float k = 0.35 * fract(h * 7.3) - dot(d, d);
        if (k > top) { top = k; lean = d; }
    }
    return vec3(lean, top);
}
vec3 cloud(float lit) { return ramp(C(0xAE9CBE), C(0xE4BDB4), C(0xFFE2BC), lit); }

// Terrain. `d` is metres past the edge of the path, `steep` 1 on cliffs.
vec3 land(vec3 w, float d, vec3 n, out float glow) {
    vec2 p = w.xz;
    glow = 0.0;
    float brush = daub(p * 0.55), fine = noise(p * 5.0), tone = tones(brush * 0.8 + fine * 0.2);
    vec3 paved = vec3(0.0);
    float in_hub = 0.0;
    float r_hub = length(p);
    if (r_hub < 17.5) {
        // The round plaza, and a paved road out through each gate with its element's colour down both sides.
        vec2 way = p / max(r_hub, 0.01);
        const vec2 ways[5] = vec2[5](vec2(-0.058, -0.998), vec2(-0.992, 0.125), vec2(0.124, 0.992), vec2(-0.70, 0.714), vec2(0.993, -0.119));
        vec3 dyes[5] = vec3[5](C(0x5E9A48), C(0x3E86B8), C(0xC8482A), C(0xF0B040), C(0x7E5AA8));
        vec3 dye = vec3(0.0);
        float facing = 0.0, beside = 9.0;
        for (int i = 0; i < 5; i++) {
            float k = dot(way, ways[i]);
            if (k > facing) { facing = k; dye = dyes[i]; beside = r_hub * sqrt(max(1.0 - k * k, 0.0)); }
        }
        float frayed = (noise(p * 0.9) - 0.5) * 1.1 + (fine - 0.5) * 0.5;
        float in_plaza = 1.0 - smoothstep(9.45, 9.55, r_hub + frayed);
        float in_road = (1.0 - smoothstep(1.75, 1.82, beside + frayed * 0.45)) * (1.0 - smoothstep(13.6, 15.6, r_hub + noise(p * 0.6) * 2.6));
        in_hub = max(in_plaza, in_road);
        if (in_hub > 0.0) {
            vec2 t = paving(p, 1.15);
            vec3 stone = ramp(C(0xA5937C), C(0xB9A78A), C(0xC9B99C), tones(brush * 0.6 + t.x * 0.3)) * t.x;
            vec3 inlay = mix(C(0x9A7A48), dye, smoothstep(0.90, 0.985, facing));
            float line = smoothstep(0.26, 0.22, abs(r_hub - 5.75)) + smoothstep(0.07, 0.04, abs(r_hub - 2.6)) + smoothstep(0.07, 0.04, abs(r_hub - 8.05));
            // Colour starts at the ring, and runs out along the kerbs of the road.
            float band = smoothstep(0.60, 0.55, beside) * step(5.9, r_hub) * step(r_hub, 8.05);
            band += smoothstep(0.17, 0.13, abs(beside - 1.38)) * step(8.05, r_hub);
            band += smoothstep(0.34, 0.30, beside + abs(fract(r_hub / 2.3) - 0.5) * 1.5) * step(9.2, r_hub);
            stone = mix(stone, inlay * t.x, clamp(line + band, 0.0, 1.0) * 0.9);
            paved = mix(C(0x7F6A48), stone, t.y);
            // Whole slabs hide the ground, so there is none to paint.
            if (in_hub >= 1.0) return paved;
        }
    }
    float steep = smoothstep(0.78, 0.70, n.y + (fine - 0.5) * 0.10);
    float along = abs(n.x) > abs(n.z) ? p.y : p.x;
    float streak = noise(vec2(along * 1.6, w.y * 0.35 + 3.0)), layer = w.y * 1.15 + noise(p * 0.3) * 2.2;
    float bed = cuts(noise(vec2(layer * 1.7, 2.0)) * 0.62 + streak * 0.38);
    float own = max(0.0, 1.0 - dot(v_land, vec4(1.0)));
    vec3 sum = vec3(0.0);
    if (own > 0.01) {
        // Ochre earth: trodden in the middle, meadow toward the edges and up on the shelves.
        vec3 dirt = ramp(C(0xA67F58), C(0xB58F66), C(0xC4A078), tone);
        vec3 grass = ramp(C(0x5F7030), C(0x7B8A3A), C(0x9A9E48), tones(noise(p * 0.45 + 4.0) * 0.6 + fine * 0.4));
        float rag = d + (brush - 0.5) * 4.2 + (fine - 0.5) * 0.9;
        vec3 flatland = mix(dirt, grass, smoothstep(-1.85, -1.65, rag));
        flatland = mix(flatland, C(0x8C6A3C), 0.55 * smoothstep(0.26, 0.10, abs(rag + 1.9)));
        vec3 cliff = ramp(C(0x8B5236), C(0xB8703C), C(0xDB995C), bed);
        cliff = mix(cliff, C(0x74863A), step(0.405, n.y * 0.72 + (streak - 0.5) * 0.30) * 0.9);
        sum += own * mix(flatland, cliff, steep);
    }
    if (v_land.x > 0.01) {
        // Drowned courts: moon-pale flagstones, moss in the joints, weed at the waterline.
        vec3 s = slabs(p, vec2(1.75, 1.05));
        vec3 stone = ramp(C(0x7E9099), C(0x95A8AC), C(0xB2C0BC), tones(brush * 0.7 + s.x * 0.3 - 0.02)) * s.x;
        vec3 moss = ramp(C(0x2F5A48), C(0x43745A), C(0x5F8A62), tone);
        float green = smoothstep(0.02, 0.12, d + 0.25 + (brush - 0.5) * 3.6);
        stone = mix(stone, moss, max(green * 0.9, (1.0 - s.y) * 0.75));
        stone = mix(stone, C(0x3D6C74), s.z * (1.0 - green) * 0.6);
        vec2 b = vec2(along / 1.3 + 0.5 * step(0.5, fract(w.y / 1.0)), w.y / 0.5);
        float joint = smoothstep(0.0, 0.05, fract(b.x)) * smoothstep(0.0, 0.10, fract(b.y));
        vec3 wall = ramp(C(0x586C76), C(0x748A90), C(0x93A5A2), tones(hash(floor(b)) * 0.5 + streak * 0.5)) * mix(0.55, 1.0, joint);
        wall = mix(wall, C(0x2C6256), smoothstep(-0.25, -0.7, w.y + streak * 0.4));
        vec3 bank = ramp(C(0x3A5C58), C(0x4F7668), C(0x7C9484), bed);
        sum += v_land.x * mix(stone, mix(wall, bank, smoothstep(0.05, 0.35, w.y)), steep);
    }
    if (v_land.y > 0.01) {
        // Basalt: plum-black plates, ash trodden pale, gold grass on the ledges, fire in the last cracks.
        vec2 q = plates(p * 0.85);
        float joint = smoothstep(0.03, 0.09, q.x);
        vec3 rock = ramp(C(0x382E3A), C(0x473A45), C(0x594A53), tones(q.y * 0.45 + brush * 0.55));
        rock = mix(rock, C(0x75656A), 0.6 * smoothstep(-1.6, -3.4, d + (brush - 0.5) * 3.0));
        rock = mix(rock, ramp(C(0x7A5A30), C(0x96733A), C(0xB08C48), tone), smoothstep(0.60, 0.64, brush) * smoothstep(-2.6, -1.2, d));
        float hot = (1.0 - joint) * smoothstep(-1.5, -0.4, d) * smoothstep(2.0, 0.6, d) * step(0.45, noise(p * 0.35 + 5.0));
        rock = mix(rock * mix(0.45, 1.0, joint), C(0xFF7A2A), hot);
        glow += v_land.y * hot * 1.1;
        float flute = noise(vec2(along * 2.3, 1.0)) * 0.7 + noise(vec2(along * 0.9, w.y * 0.8)) * 0.3;
        vec3 cliff = ramp(C(0x2B2029), C(0x413039), C(0x5C444B), cuts(flute));
        sum += v_land.y * mix(rock, cliff, steep);
    }
    if (v_land.z > 0.01) {
        // White islands: lime-washed flags, thin mountain turf, rock that pales toward the top.
        vec3 s = slabs(p, vec2(1.45, 1.45));
        vec3 stone = ramp(C(0xA3958A), C(0xB9AB9A), C(0xCCBFAA), tones(brush * 0.75 + s.x * 0.25 - 0.02)) * mix(1.0, s.x, 0.6);
        stone = mix(C(0x84705F), stone, 0.35 + 0.65 * s.y);
        vec3 turf = ramp(C(0x6B7B45), C(0x87934F), C(0xA9AB62), tone);
        // The high country to the west lies under snow; `SNOWLINE` in area_air.blood is the same line.
        float snow = smoothstep(-126.0, -129.0, p.x + (brush - 0.5) * 9.0);
        turf = mix(turf, ramp(C(0xB4B8D4), C(0xDCDAE6), C(0xEDE8EC), tones(noise(p * vec2(0.30, 0.55) + 4.0) * 0.7 + fine * 0.3)), snow);
        stone = mix(stone, turf, smoothstep(-1.75, -1.6, d + (brush - 0.5) * 4.6));
        vec3 cliff = ramp(C(0x8E7C88), C(0xBFABA6), C(0xEBDCC8), tones(streak * 0.45 + noise(vec2(layer, 4.0)) * 0.35 + 0.12));
        cliff = mix(cliff, mix(C(0x66743F), C(0xDCDAE6), snow), smoothstep(0.60, 0.68, noise(p * 0.8 + w.y * 0.3)) * smoothstep(-3.0, -0.3, w.y));
        sum += v_land.z * mix(stone, cliff, steep);
    }
    if (v_land.w > 0.01) {
        // The bad road: ground with the colour gone out of it.
        vec2 q = plates(p * 0.6 + 40.0);
        vec3 ash = ramp(C(0x4A4058), C(0x5D5068), C(0x74647C), tone);
        float crack = (1.0 - smoothstep(0.015, 0.05, q.x)) * smoothstep(0.58, 0.72, noise(p * 0.3));
        ash = mix(ash, C(0xA050E0), crack * 0.8);
        glow += v_land.w * crack * 0.5 * step(w.x, 80.0);
        vec3 cliff = ramp(C(0x2C2438), C(0x41354E), C(0x5A4A68), bed);
        sum += v_land.w * mix(ash, cliff, steep);
    }
    sum = mix(sum, paved, in_hub);
    vec2 dais = p - vec2(120.0, 0.0);
    float worn = noise(p * 0.6) * 2.6;
    float in_dais = 1.0 - smoothstep(14.6, 14.9, length(dais) + worn * 0.6);
    if (in_dais > 0.0) {
        vec2 t = paving(dais, 1.5);
        float turn = atan(dais.y, dais.x);
        vec3 stone = ramp(C(0x5C5670), C(0x6F6880), C(0x857C94), tones(brush * 0.6 + t.x * 0.3)) * t.x;
        float r = length(dais);
        float line = smoothstep(0.14, 0.10, abs(r - 9.0)) + smoothstep(0.10, 0.07, abs(r - 13.5)) + smoothstep(0.10, 0.07, abs(r - 3.0));
        // Four winds in gold between the rings, each curling into the next.
        float curl = abs(sin(turn * 2.0 + r * 0.62)) * r * 0.5, wide = 0.42 * smoothstep(3.2, 5.6, r) * smoothstep(8.9, 6.4, r);
        line += smoothstep(wide, wide - 0.05, curl) * step(0.06, wide);
        stone = mix(stone, C(0xC89A4C), min(line, 1.0) * 0.85);
        sum = mix(sum, mix(C(0x2C2438), stone, t.y), in_dais);
    }
    return sum;
}

// What fills the drops. Returns colour; `glow` is the share that shines by itself.
vec3 fill(vec3 w, float d, float depth, out float glow, out float gleam) {
    vec2 p = w.xz;
    float t = u_time;
    glow = 0.0;
    gleam = 0.0;
    // Long strokes across the view, the way water is painted.
    vec2 q = vec2(dot(p, vec2(0.814, -0.581)), dot(p, vec2(0.581, 0.814)));
    float own = max(0.0, 1.0 - dot(v_land, vec4(1.0)));
    vec3 sum = vec3(0.0);
    if (own > 0.01) {
        // A valley far below, lost in lilac haze, with a river in it.
        float field = noise(p * 0.10) * 0.6 + noise(p * 0.27 + 3.0) * 0.4;
        vec3 c = ramp(C(0x7F8450), C(0x9E9C5E), C(0xBDB06E), tones(noise(vec2(field * 13.0, 1.0))));
        c = mix(c, C(0xB9C6D8), smoothstep(0.035, 0.022, abs(noise(p * 0.045 + 7.0) - 0.5)));
        float veil = tones(noise(q * vec2(0.05, 0.16) + vec2(t * 0.05, 0.0)) * 0.7 + noise(q * vec2(0.13, 0.4) + vec2(t * 0.09, 5.0)) * 0.3);
        c = mix(mix(c, C(0xA79AB0), 0.55), C(0xD3BEC0), veil * 0.7);
        sum += own * c;
        glow += own * 0.35;
    }
    if (v_land.x > 0.01) {
        float swell = noise(q * vec2(0.35, 1.7) + vec2(t * 0.12, -t * 0.22)) * 0.6 + noise(q * vec2(0.9, 3.7) + vec2(-t * 0.2, t * 0.15)) * 0.4;
        vec3 c = mix(C(0x3E8C88), C(0x1C5866), smoothstep(0.3, 1.8, d + (noise(p * 0.8) - 0.5) * 1.2));
        c = mix(c, C(0x153E54), smoothstep(2.4, 6.0, d + (noise(p * 0.3) - 0.5) * 4.0));
        c = mix(c, C(0x2F7480), 0.6 * smoothstep(0.55, 0.59, swell));
        // Foam hugs the stone; a second line comes in behind it and breaks up.
        float shore = smoothstep(0.34, 0.26, depth + (noise(p * 2.2 + t * 0.25) - 0.5) * 0.35);
        float roll = d - 1.25 - 0.28 * sin(t * 0.55 + noise(p * 0.4) * 9.0);
        float second = smoothstep(0.075, 0.04, abs(roll)) * smoothstep(0.42, 0.52, noise(p * 1.3 + t * 0.1));
        c = mix(c, C(0xCFE4DC), max(shore * 0.85, second * 0.65));
        gleam = v_land.x * smoothstep(0.66, 0.71, swell);
        sum += v_land.x * c;
    }
    if (v_land.y > 0.01) {
        // Crust floating on fire.
        // Height joins in, so streams on a slope run down it.
        vec2 f = p * 0.42 + vec2(t * 0.035, t * 0.02) + max(w.y, -1.8) * vec2(0.35, 0.55) + step(-1.8, w.y) * t * vec2(0.25, 0.40) + 0.35 * vec2(noise(p * 0.5 + t * 0.12), noise(p * 0.5 + 7.0 - t * 0.1));
        vec2 k = plates(f);
        float crust = smoothstep(0.13, 0.19, k.x + (noise(p * 2.4) - 0.5) * 0.08) * step(0.34, k.y) * smoothstep(0.7, 1.5, d);
        float heat = noise(p * 0.6 - t * 0.2);
        vec3 hot = ramp(C(0xE24A20), C(0xFF7E22), C(0xFFC04A), tones(heat * 0.7 + (0.3 - k.x) * 0.9));
        vec3 c = mix(hot, ramp(C(0x3A2028), C(0x54303A), C(0x6E3A3C), tones(noise(p * 1.7))), crust);
        c = mix(c, C(0xFFD060), smoothstep(0.45, 0.32, d + (heat - 0.5) * 0.6));
        glow += v_land.y * mix(1.95, 0.20, crust);
        sum += v_land.y * c;
    }
    if (v_land.z > 0.01) {
        // Small heads riding on big ones, each lit on the side that faces the sun.
        vec2 f = p * 0.17 + vec2(t * 0.030, t * 0.013);
        f += 0.22 * vec2(noise(p * 0.5), noise(p * 0.5 + 9.0));
        vec3 a = heads(f), b = heads(f * 2.7 + 5.0);
        float side = dot(a.xy * 1.5 + b.xy * 0.75, normalize(u_sun.xz)) + a.z * 0.5 + b.z * 0.35;
        vec3 c = cloud(0.5 * smoothstep(-0.42, -0.34, side) + 0.5 * smoothstep(0.10, 0.18, side));
        // Gaps down to a cooler layer far beneath.
        c = mix(c, C(0x95A2BC), smoothstep(-0.20, -0.34, a.z) * 0.75);
        sum += v_land.z * c;
        glow += v_land.z * 0.72;
    }
    if (v_land.w > 0.01) {
        float swirl = noise(p * 0.12 + vec2(noise(p * 0.2 + t * 0.03) * 2.0, t * 0.04));
        vec3 c = ramp(C(0x1E1730), C(0x33264C), C(0x58407A), tones(swirl));
        c += C(0xC8A8F0) * step(0.985, hash(floor(p * 2.2))) * 0.35;
        sum += v_land.w * c;
        glow += v_land.w * 0.5;
    }
    // Borders boil over into plain mist.
    float mixed = 1.0 - max(max(max(v_land.x, v_land.y), max(v_land.z, v_land.w)), own);
    sum = mix(sum, u_fog, smoothstep(0.0, 0.45, mixed) * 0.85);
    return sum;
}

float steps(float x) { return 0.55 * smoothstep(0.08, 0.13, x) + 0.45 * smoothstep(0.46, 0.52, x); }

void main() {
    float gone = 0.0;
#ifdef FADE
    vec3 aim = u_hero + vec3(0.0, 0.85, 0.0) - u_eye, from = v_world - u_eye;
    float along = dot(from, aim) / dot(aim, aim), wide = length(from - aim * along);
    gone = smoothstep(1.75, 0.85, wide) * smoothstep(0.965, 0.925, along);
    // Interleaved gradient noise: an even dither without a texture.
    if (gone * 0.93 > fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) + 0.001) discard;
#endif
    vec3 n = normalize(v_normal);
    vec3 view = normalize(u_eye - v_world);
    vec3 albedo = v_color;
    float glow = u_kind < 2 ? max(v_mat > 3.0 ? v_mat - 3.0 : v_mat, 0.0) : 0.0, gleam = 0.0;
    if (u_kind == 3) albedo = fill(v_world, v_mat, v_color.r * 5.0, glow, gleam);
    else if (u_kind == 2) albedo = land(v_world, v_mat, n, glow);
    else if (u_kind == 1) {
        // Uneven paint on walls and rocks, dry-brushed along the surface.
        vec2 s = abs(n.y) > 0.7 ? v_world.xz : vec2(abs(n.x) > abs(n.z) ? v_world.z : v_world.x, v_world.y * 0.45);
        albedo *= 0.90 + 0.20 * tones(noise(s * 1.6) * 0.55 + noise(s * 5.3) * 0.45);
    }
    float ndl = max(dot(n, u_sun), 0.0);
    float lit = ndl > 0.0 ? shadow() : 0.0;
    vec3 light = mix(u_bounce, u_sky, n.y * 0.5 + 0.5) + u_sun_color * steps(ndl) * lit;
    light += u_under * exp(-max(v_world.y - u_haze.x, 0.0) * 0.55) * (0.6 - 0.4 * n.y);
    vec3 lamps = vec3(0.0);
    for (int i = 0; i < u_lamp_count; i++) {
        vec4 l = u_lamps[i * 2];
        vec3 d = l.xyz - v_world;
        float r2 = dot(d, d), k = 1.0 - r2 / (l.w * l.w);
        if (k <= 0.0) continue;
        k = k * k * (0.35 + 0.65 * max(dot(n, d) / sqrt(r2 + 0.01), 0.0));
        // Pools of lamplight fall off in rings with soft edges.
        k = mix(k, 0.10 * smoothstep(0.02, 0.06, k) + 0.26 * smoothstep(0.17, 0.22, k) + 0.40 * smoothstep(0.46, 0.52, k), 0.7);
        lamps += u_lamps[i * 2 + 1].rgb * k;
    }
    light += lamps;
    vec3 c;
    if (u_kind == 3) {
        c = albedo * mix(light, vec3(1.0), clamp(glow, 0.0, 1.0)) * max(glow, 1.0);
        c += gleam * (u_sun_color * 0.35 * lit + lamps * 1.2);
    } else {
        c = albedo * light;
        if (u_kind == 0) {
            float rim = 1.0 - max(dot(n, view), 0.0);
            c += smoothstep(0.58, 0.68, rim) * (u_sky * 0.45 + u_sun_color * 0.22 * lit) * (0.2 + albedo);
        }
        c += (u_kind < 2 ? v_color : albedo) * glow * (1.0 + 0.12 * sin(u_time * 3.0 + v_world.x * 2.0));
    }
    if (u_kind == 1 && v_mat < -0.8) {
        // Cloud heads take the colours of the cloud sea and none of the lamps.
        float side = dot(n, normalize(u_sun + vec3(0.0, 0.2, 0.0))) + (noise(v_world.xz * 1.1 + v_world.y) - 0.5) * 0.5;
        c = cloud(0.5 * smoothstep(-0.10, -0.02, side) + 0.5 * smoothstep(0.52, 0.60, side)) * mix(light, vec3(1.0), 0.72) * 1.05;
    }
    c = mix(c, vec3(2.2, 1.9, 1.5), v_flash);
    // Mist hangs over the drops and softens the distance.
    float deep = u_kind == 3 || (u_kind == 1 && v_mat < -0.8) ? 0.0 : u_haze.y * smoothstep(3.0, 0.0, v_world.y - u_haze.x);
    float far = 1.0 - exp(-max(length(u_eye - v_world) - 30.0, 0.0) * 0.018);
    c = mix(c, u_fog, clamp(deep + far, 0.0, 1.0));
    o_color = vec4(c, 1.0);
    vec3 side = normalize(vec3(view.z, 0.0, -view.x));
    float ink = u_kind == 0 ? 1.0 : u_kind == 1 ? (v_mat < -0.3 || gone > 0.02 ? 0.0 : 0.8) : u_kind == 2 ? 0.45 : 0.0;
    o_ink = vec4(dot(n, side) * 0.5 + 0.5, dot(n, cross(view, side)) * 0.5 + 0.5, ink * (1.0 - far), 1.0);
}
