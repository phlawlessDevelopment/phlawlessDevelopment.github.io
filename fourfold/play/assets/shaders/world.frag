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
uniform sampler2D u_strokes;   // tiling brush marks: soft clouds, blades of grass, pebbles, grain of stone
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
#elif defined(SKIN)
const int u_kind = 0;
uniform sampler2D u_skin;
in vec2 v_uv;
flat in int v_look;          // 0 skin, 1 eyes, 2 cloth, 3 leather and wood, 4 gold, 5 hair, 6 lamp, 7 stone, 8 leaf, 9 flame, 10 iron, 11 scales and glaze
#ifdef HOLES
uniform vec3 u_hero;
#endif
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
float tones(float v) { return 0.5 * smoothstep(0.38, 0.43, v) + 0.5 * smoothstep(0.55, 0.60, v); }
vec3 ramp(vec3 a, vec3 b, vec3 c, float t) { return t < 0.5 ? mix(a, b, t * 2.0) : mix(b, c, t * 2.0 - 1.0); }
// Which way the sun stands, on the ground.
vec2 sunward() { return normalize(u_sun.xz + 1e-4); }
// Cracked plates: distance in cells to the nearest joint, the plate's number, and how its rim faces the sun.
vec3 plates(vec2 p) {
    vec2 i = floor(p), f = p - i, va = vec2(0.0), vb = vec2(0.0);
    float a = 8.0, b = 8.0, id = 0.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        vec2 g = vec2(x, y);
        float h = hash(i + g);
        vec2 d = g + vec2(h, fract(h * 57.31)) * 0.86 + 0.07 - f;
        float k = dot(d, d);
        if (k < a) { b = a; vb = va; a = k; va = d; id = h; } else if (k < b) { b = k; vb = d; }
    }
    vec2 across = normalize(vb - va + 1e-4);
    return vec3(dot(0.5 * (va + vb), across), id, dot(across, sunward()));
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

// A cut stone: metres in from its joint, how its rim faces the sun, and two numbers of its own.
// `low` and `high` are the metres to its sides along the axes `u` and `v`; corners come out rounded.
vec4 block(vec2 low, vec2 high, vec2 u, vec2 v, vec2 cell) {
    const float R = 0.13;
    vec2 near = min(low, high), q = max(R - near, 0.0);
    vec2 n = normalize(q * mix(vec2(-1.0), vec2(1.0), step(high, low)) + 1e-5);
    float h = hash(cell + 2.0);
    return vec4(R - length(q), dot(n.x * u + n.y * v, sunward()), h, fract(h * 13.7));
}
// Ring-laid paving.
vec4 paving(vec2 p, float ring) {
    float r = length(p), k = floor(r / ring);
    float n = max(6.0, floor(k * 5.0 + 5.0));
    float a = fract(atan(p.y, p.x) / 6.2831853 + hash(vec2(k, 3.0))) * n;
    vec2 f = vec2(fract(r / ring), fract(a)), size = vec2(ring, 6.2831853 * max(r, 0.1) / n), away = p / max(r, 0.01);
    return block(f * size, (1.0 - f) * size, away, vec2(-away.y, away.x), vec2(k, floor(a)));
}
// Flagstones in broken rows.
vec4 slabs(vec2 p, vec2 size) {
    p = mat2(0.94, 0.34, -0.34, 0.94) * p / size;
    float row = floor(p.y);
    p.x += hash(vec2(row, 7.0));
    vec2 f = fract(p);
    return block(f * size, (1.0 - f) * size, vec2(0.94, -0.34), vec2(0.34, 0.94), vec2(floor(p.x), row));
}
// Paints a stone: its own tint, grain, a worn middle, a lit and a shaded rim, chips, and the joint round it.
// `rim` and `gap` are widths in metres, `px` metres to a pixel, so nothing is drawn finer than the screen.
vec3 dress(vec3 c, vec4 s, vec4 marks, vec3 joint, float gap, float px) {
    c *= mix(vec3(0.97, 0.99, 1.03), vec3(1.03, 1.0, 0.95), s.w) * (0.87 + 0.24 * s.z) * (0.86 + 0.28 * marks.a);
    float at = s.x + (marks.a - 0.5) * 0.045;
    float rim = smoothstep(0.115, 0.05, at);
    c *= 1.0 + rim * (s.y > 0.0 ? 0.20 : 0.26) * s.y + 0.05 * smoothstep(0.09, 0.13, at) * marks.r;
    return mix(joint, c, smoothstep(gap - 0.5 * px, gap + max(px, 0.012), at));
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

// Under the ground in Earth, Water and Air: great broken slabs worn down the middle, rubble at the foot of the walls.
// Fire and the King's country have rock of their own already. `own` is the share of plain earth.
vec3 below(vec2 p, float d, vec4 a, vec4 b, float bed, float ledge, float steep, float own, float px) {
    float brush = a.r * 0.55 + b.r * 0.45, drift = smoothstep(0.28, 0.72, brush), wet = v_land.x, high = v_land.z;
    vec3 low = own * C(0x5B4634) + wet * C(0x3E5560) + high * C(0x625C78);
    vec3 mid = own * C(0x77603F) + wet * C(0x54707A) + high * C(0x7F7894);
    vec3 top = own * C(0x957C58) + wet * C(0x769399) + high * C(0xA49DB2);
    vec3 q = plates(p * 0.44 + (b.rg - 0.5) * 0.14);
    vec4 s = vec4(min(q.x / 0.44, 0.13), q.z, q.y, fract(q.y * 13.7));
    vec3 slab = dress(ramp(low, mid, top, drift * 0.6 + q.y * 0.4), s, a, low * 0.42, 0.030, px);
    // Hairlines across some of them, and feet have polished the way through.
    vec3 h = plates(p * 1.15 + 17.0);
    slab *= 1.0 - 0.22 * smoothstep(0.045, 0.015, h.x) * step(0.55, q.y);
    slab *= 1.0 + 0.16 * smoothstep(-2.0, -4.6, d + (brush - 0.5) * 3.0);
    vec3 g = plates(p * 2.3 + 5.0);
    vec3 rubble = dress(mix(low, mid, 0.15 + 0.6 * g.y), vec4(min(g.x / 2.3, 0.13), g.z, g.y, fract(g.y * 13.7)), a, low * 0.34, 0.016, px);
    slab = mix(slab, rubble, smoothstep(-1.55, -1.40, d + (brush - 0.5) * 4.2 + (a.g - 0.5) * 0.7));
    // Something always grows: pale moss, weed, or frost.
    vec3 life = own * C(0x5F6B3A) + wet * C(0x2F7466) + high * C(0xB7C3E6);
    slab = mix(slab, life * (0.70 + 0.55 * a.g), 0.75 * smoothstep(0.60, 0.65, b.g * 0.6 + a.r * 0.4) * smoothstep(-3.4, -1.6, d));
    return mix(slab, ramp(low * 0.62, mid * 0.78, top * 0.92, bed) * ledge, steep);
}

// Terrain. `d` is metres past the edge of the path, `steep` 1 on cliffs.
vec3 land(vec3 w, float d, vec3 n, out float glow) {
    vec2 p = w.xz;
    glow = 0.0;
    // The sheet lies square to the view, so its blades of grass point up the screen.
    vec2 seen = vec2(dot(p, vec2(0.814, -0.581)), dot(p, vec2(-0.581, -0.814)));
    vec2 wall_at = vec2(abs(n.x) > abs(n.z) ? p.y : p.x, w.y);
    vec4 a = texture(u_strokes, seen * 0.115), b = texture(u_strokes, p.yx * 0.0287 + 0.37), side = texture(u_strokes, wall_at * vec2(0.115, 0.09));
    float px = clamp(length(fwidth(p)) * 0.6, 0.008, 0.08);
    float brush = a.r * 0.55 + b.r * 0.45, fine = a.a, drift = smoothstep(0.28, 0.72, brush);
    vec3 paved = vec3(0.0);
    float cover = 0.0;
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
        float frayed = (a.r - 0.5) * 1.3 + (a.g - 0.5) * 0.35;
        // The fifth way goes down: its paving is only the landing of the stair.
        float ends = dot(way, ways[4]) >= facing ? 11.8 : 13.6;
        float in_plaza = 1.0 - smoothstep(9.45, 9.55, r_hub + frayed);
        float in_road = (1.0 - smoothstep(1.75, 1.82, beside + frayed * 0.45)) * (1.0 - smoothstep(ends, ends + 2.0, r_hub + brush * 2.6));
        cover = max(in_plaza, in_road);
        if (cover > 0.0) {
            vec4 t = paving(p, 1.15);
            vec3 stone = ramp(C(0xA5937C), C(0xB9A78A), C(0xC9B99C), drift * 0.7 + t.z * 0.3);
            vec3 inlay = mix(C(0x9A7A48), dye, smoothstep(0.90, 0.985, facing));
            float line = smoothstep(0.26, 0.22, abs(r_hub - 5.75)) + smoothstep(0.07, 0.04, abs(r_hub - 2.6)) + smoothstep(0.13, 0.10, abs(r_hub - 8.05));
            // Colour starts at the ring, and runs out along the kerbs of the road.
            float band = smoothstep(0.60, 0.55, beside) * step(5.9, r_hub) * step(r_hub, 8.05);
            band += smoothstep(0.17, 0.13, abs(beside - 1.38)) * step(8.05, r_hub);
            band += smoothstep(0.34, 0.30, beside + abs(fract(r_hub / 2.3) - 0.5) * 1.5) * step(9.2, r_hub);
            // Dye wears off where the grain stands proud.
            stone = mix(stone, inlay, clamp(line + band, 0.0, 1.0) * (0.92 - 0.35 * smoothstep(0.62, 0.80, fine)));
            paved = dress(stone, t, a, C(0x75603F), 0.022, px);
            // Whole slabs hide the ground, so there is none to paint.
            if (cover >= 1.0) return paved;
        }
    }
    // The King's dais and the plaza never overlap. Reuse the paving blend at the rim.
    vec2 dais = p - vec2(600.0, 0.0);
    float in_dais = 1.0 - smoothstep(14.6, 14.9, length(dais) + a.r * 1.56);
    if (in_dais > 0.0) {
        vec4 t = paving(dais, 1.5);
        float turn = atan(dais.y, dais.x);
        vec3 stone = ramp(C(0x5C5670), C(0x6F6880), C(0x857C94), drift * 0.65 + t.z * 0.35);
        float r = length(dais);
        float line = smoothstep(0.14, 0.10, abs(r - 9.0)) + smoothstep(0.10, 0.07, abs(r - 13.5)) + smoothstep(0.10, 0.07, abs(r - 3.0));
        // Four winds in gold between the rings, each curling into the next.
        float curl = abs(sin(turn * 2.0 + r * 0.62)) * r * 0.5, wide = 0.42 * smoothstep(3.2, 5.6, r) * smoothstep(8.9, 6.4, r);
        line += smoothstep(wide, wide - 0.05, curl) * step(0.06, wide);
        stone = mix(stone, C(0xC89A4C), min(line, 1.0) * (0.88 - 0.35 * smoothstep(0.62, 0.80, fine)));
        paved = dress(stone, t, a, C(0x352C44), 0.018, px);
        // This far east only basalt can still contribute a glow through the paving.
        if (in_dais >= 1.0 && v_land.y <= 0.01) return paved;
        cover = in_dais;
    }
    float steep = smoothstep(0.78, 0.70, n.y + (fine - 0.5) * 0.14);
    // Beds of rock: each its own tone, with a lit ledge on top and shade tucked under the next.
    float layer = (w.y * 1.15 + b.r * 3.0 + side.r * 0.45) * 0.95, bed_at = fract(layer), own_bed = hash(vec2(floor(layer), 5.0));
    float bed = clamp(own_bed * 0.75 + side.a * 0.60 - 0.15, 0.0, 1.0);
    float ledge = (1.0 + 0.30 * smoothstep(0.66, 0.84, bed_at)) * mix(0.52, 1.0, smoothstep(0.0, 0.13, bed_at)) * (0.80 + 0.40 * mix(side.a, fine, 0.5));
    // Upright cracks part each bed into blocks of uneven length.
    float split = wall_at.x * (0.34 + 0.4 * own_bed) + own_bed * 9.0 + (side.r - 0.5) * 0.5, block_at = fract(split);
    ledge *= (0.90 + 0.22 * hash(vec2(floor(split), floor(layer)))) * mix(0.62, 1.0, smoothstep(0.0, 0.045, block_at)) * (1.0 + 0.16 * smoothstep(0.90, 0.97, block_at));
    float own = max(0.0, 1.0 - dot(v_land, vec4(1.0)));
    if (w.x > 900.0 && own + v_land.x + v_land.z > 0.99) return below(p, d, a, b, bed, ledge, steep, own, px);
    vec3 sum = vec3(0.0);
    if (own > 0.01) {
        // Ochre earth: trodden in the middle, meadow toward the edges and up on the shelves.
        float rag = d + (brush - 0.5) * 4.6 + (a.g - 0.5) * 0.9;
        vec3 dirt = ramp(C(0xA0784F), C(0xB38C62), C(0xC6A47C), drift * 0.75 + fine * 0.25);
        // Wheels keep to two lines; feet pack the ground pale beside them.
        float rut = abs(d + 3.15 + (b.r - 0.5) * 0.9);
        dirt *= 1.0 - 0.24 * smoothstep(0.26, 0.08, rut + (fine - 0.5) * 0.12) + 0.07 * smoothstep(0.16, 0.0, abs(rut - 0.36));
        dirt *= (0.88 + 0.24 * fine) * (1.0 + (a.b - 0.5) * 1.35 * smoothstep(0.20, 0.55, b.a + 0.25 * step(-3.0, rag)));
        dirt *= 1.0 - 0.30 * smoothstep(-2.5, -1.8, rag);
        float lush = smoothstep(0.25, 0.75, b.r * 0.7 + a.r * 0.3);
        vec3 grass = ramp(C(0x5C7030), C(0x7A8B3A), C(0x99A04A), lush * 0.75 + a.g * 0.40 - 0.07);
        grass *= 0.76 + 0.46 * a.g;
        vec3 flatland = mix(dirt, grass, smoothstep(-1.86, -1.74, rag));
        vec3 cliff = ramp(C(0x96593A), C(0xB8703F), C(0xD6965E), bed) * ledge;
        cliff = mix(cliff, grass * 0.92, smoothstep(0.40, 0.44, n.y * 0.72 + (side.r - 0.5) * 0.34) * 0.9);
        sum += own * mix(flatland, cliff, steep);
    }
    if (v_land.x > 0.01) {
        // Drowned courts: moon-pale flagstones, moss in the joints, weed at the waterline.
        vec4 s = slabs(p, vec2(1.75, 1.05));
        vec3 stone = ramp(C(0x7E9099), C(0x95A8AC), C(0xB2C0BC), drift * 0.6 + s.z * 0.4);
        vec3 moss = ramp(C(0x2F5A48), C(0x43745A), C(0x5F8A62), drift * 0.5 + a.g * 0.5) * (0.80 + 0.40 * a.g);
        stone = mix(stone, C(0x4F7A82), step(0.90, s.w) * 0.6);
        stone = dress(stone, s, a, mix(C(0x4A6468), moss * 0.9, smoothstep(0.35, 0.6, b.r)), 0.020, px);
        float green = smoothstep(0.02, 0.14, d + 0.25 + (brush - 0.5) * 4.0 + (a.g - 0.5) * 0.6 - 0.5 * smoothstep(0.08, 0.02, s.x));
        stone = mix(stone, moss, green * 0.92);
        vec2 at = vec2(wall_at.x / 1.3 + 0.5 * step(0.5, fract(w.y)), w.y / 0.5), f = fract(at);
        float lift = min(min(f.x, 1.0 - f.x) * 1.3, min(f.y, 1.0 - f.y) * 0.5) + (side.a - 0.5) * 0.03;
        vec3 wall = ramp(C(0x586C76), C(0x748A90), C(0x93A5A2), hash(floor(at)) * 0.5 + side.r * 0.5) * (0.84 + 0.32 * side.a);
        wall *= mix(0.52, 1.0, smoothstep(0.0, 0.035, lift)) * (1.0 + 0.22 * smoothstep(0.80, 0.92, f.y) - 0.14 * smoothstep(0.2, 0.06, f.y));
        wall = mix(wall, C(0x2C6256) * (0.8 + 0.4 * side.a), smoothstep(-0.25, -0.7, w.y + side.r * 0.4));
        vec3 bank = ramp(C(0x3A5C58), C(0x4F7668), C(0x7C9484), bed) * ledge;
        sum += v_land.x * mix(stone, mix(wall, bank, smoothstep(0.05, 0.35, w.y)), steep);
    }
    if (v_land.y > 0.01) {
        // Basalt: plum-black plates, ash trodden pale, gold grass on the ledges, fire in the last cracks.
        vec3 q = plates(p * 0.85);
        vec4 s = vec4(min(q.x / 0.85, 0.13), q.z, q.y, fract(q.y * 13.7));
        vec3 rock = ramp(C(0x3A303C), C(0x4B3D48), C(0x5E4E57), q.y * 0.4 + drift * 0.6);
        rock = mix(rock, C(0x75656A), 0.55 * smoothstep(-1.4, -3.6, d + (brush - 0.5) * 3.0));
        rock = dress(rock, s, a, C(0x1E1820), 0.022, px);
        vec3 straw = ramp(C(0x7A5A30), C(0x96733A), C(0xB08C48), drift * 0.4 + a.g * 0.6) * (0.74 + 0.5 * a.g);
        rock = mix(rock, straw, smoothstep(0.58, 0.63, brush + (a.g - 0.5) * 0.12) * smoothstep(-2.6, -1.2, d));
        float near = smoothstep(-1.5, -0.4, d) * smoothstep(2.0, 0.6, d) * smoothstep(0.42, 0.50, b.r);
        float joint = s.x + (fine - 0.5) * 0.045, hot = smoothstep(0.045, 0.012, joint) * near;
        rock = mix(rock, mix(C(0xF05A20), C(0xFFB040), smoothstep(0.03, 0.0, joint)), hot);
        rock += C(0xA03010) * near * smoothstep(0.16, 0.02, joint) * 0.35;
        glow += v_land.y * hot * 1.1 * (1.0 - steep);
        // Columns, each with a lit and a shaded flank.
        float post = wall_at.x * 1.7 + b.r * 2.0, flank = fract(post);
        vec3 cliff = ramp(C(0x2B2029), C(0x413039), C(0x5C444B), hash(vec2(floor(post), 1.0)) * 0.55 + side.r * 0.45);
        cliff *= mix(0.55, 1.0, smoothstep(0.0, 0.10, flank)) * (1.0 + 0.30 * smoothstep(0.72, 0.92, flank)) * (0.80 + 0.40 * side.a);
        sum += v_land.y * mix(rock, cliff, steep);
    }
    if (v_land.z > 0.01) {
        // White islands: lime-washed flags, thin mountain turf, rock that pales toward the top.
        vec4 s = slabs(p, vec2(1.45, 1.45));
        vec3 stone = ramp(C(0xA3958A), C(0xB9AB9A), C(0xCCBFAA), drift * 0.7 + s.z * 0.3);
        stone = dress(stone, s, a, C(0x8A7664), 0.016, px);
        vec3 turf = ramp(C(0x6B7B45), C(0x87934F), C(0xA9AB62), drift * 0.6 + a.g * 0.4) * (0.78 + 0.42 * a.g);
        // The high country to the west lies under snow; `SNOWLINE` in area_air.blood is the same line.
        float snow = smoothstep(-126.0, -129.0, p.x + (brush - 0.5) * 9.0 + (a.g - 0.5) * 2.0);
        if (snow > 0.0) {
            // Wind lays it in long low waves, blue on the far side of each.
            float wave = b.r * 0.55 + a.r * 0.30 + a.a * 0.22;
            vec3 white = ramp(C(0x98A6D2), C(0xBFC6DE), C(0xD9D8E0), smoothstep(0.36, 0.66, wave));
            turf = mix(turf, white * (0.90 + 0.20 * fine), snow);
        }
        float edge = d + (brush - 0.5) * 4.8 + (a.g - 0.5) * 0.7 - 0.35 * smoothstep(0.08, 0.02, s.x);
        stone *= 1.0 - 0.16 * smoothstep(-2.3, -1.7, edge);
        stone = mix(stone, turf, smoothstep(-1.75, -1.63, edge));
        vec3 cliff = ramp(C(0x8E7C88), C(0xBFABA6), C(0xEBDCC8), bed + 0.10) * ledge;
        cliff = mix(cliff, mix(C(0x66743F) * (0.8 + 0.4 * side.g), C(0xDCDAE6), snow), smoothstep(0.58, 0.64, side.r * 0.6 + bed_at * 0.25 + 0.1) * smoothstep(-3.0, -0.3, w.y));
        sum += v_land.z * mix(stone, cliff, steep);
    }
    if (v_land.w > 0.01) {
        // The bad road: ground with the colour gone out of it.
        vec3 q = plates(p * 0.6 + 40.0);
        float bad = smoothstep(0.55, 0.68, b.r + (a.r - 0.5) * 0.25), at = q.x / 0.6 + (fine - 0.5) * 0.05;
        vec3 ash = ramp(C(0x4A4058), C(0x5D5068), C(0x74647C), drift * 0.7 + fine * 0.3) * (0.84 + 0.32 * fine);
        ash *= 1.0 + (a.b - 0.5) * 0.55 * (1.0 - bad);
        ash *= 1.0 + 0.24 * q.z * smoothstep(0.17, 0.05, at) * (0.35 + 0.65 * bad);
        ash = mix(ash, C(0x2E2540), smoothstep(0.045, 0.02, at) * (0.35 + 0.65 * bad));
        float crack = smoothstep(0.032, 0.012, at) * bad;
        ash = mix(ash, C(0xA050E0), crack * 0.85) + C(0x6030A0) * bad * smoothstep(0.20, 0.02, at) * 0.16;
        glow += v_land.w * crack * 0.5 * step(w.x, 80.0) * (1.0 - steep);
        vec3 cliff = ramp(C(0x2C2438), C(0x41354E), C(0x5A4A68), bed) * ledge;
        sum += v_land.w * mix(ash, cliff, steep);
    }
    return mix(sum, paved, cover);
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
        vec4 far = texture(u_strokes, p * 0.022), near = texture(u_strokes, q * vec2(0.06, 0.11));
        float field = noise(p * 0.10) * 0.6 + near.r * 0.4;
        vec3 c = ramp(C(0x7F8450), C(0x9E9C5E), C(0xBDB06E), tones(noise(vec2(field * 13.0, 1.0)) + (far.a - 0.5) * 0.2));
        c = mix(c, C(0xB9C6D8), smoothstep(0.035, 0.022, abs(noise(p * 0.045 + 7.0) - 0.5)));
        float veil = smoothstep(0.34, 0.66, noise(q * vec2(0.05, 0.16) + vec2(t * 0.05, 0.0)) * 0.6 + texture(u_strokes, q * vec2(0.013, 0.05) + vec2(t * 0.007, 0.0)).r * 0.4 + (near.a - 0.5) * 0.15);
        c = mix(mix(c, C(0xA79AB0), 0.55), C(0xD3BEC0), veil * 0.7);
        sum += own * c;
        glow += own * 0.35;
    }
    if (v_land.x > 0.01) {
        // `q` runs along the view's right and toward the eye; every sheet drifts its own way.
        vec4 slow = texture(u_strokes, q * vec2(0.030, 0.085) + vec2(t * 0.006, -t * 0.009));
        vec4 quick = texture(u_strokes, q * vec2(0.075, 0.19) + vec2(-t * 0.011, t * 0.008) + 0.4);
        vec4 bed = texture(u_strokes, p * 0.05);
        float deep = d + (bed.r - 0.5) * 2.4;
        vec3 c = mix(C(0x4FA398), C(0x23707A), smoothstep(0.1, 1.7, deep));
        c = mix(c, C(0x17485E), smoothstep(1.6, 4.0, deep));
        c = mix(c, C(0x123650), smoothstep(3.6, 8.0, d + (bed.r - 0.5) * 5.0));
        // Swell in broad soft strokes, the far side of each a little darker.
        float swell = slow.r * 0.6 + quick.r * 0.4;
        c *= 0.80 + 0.40 * smoothstep(0.32, 0.68, swell);
        c = mix(c, C(0x3B8890), 0.42 * smoothstep(0.55, 0.62, swell) * (0.5 + 0.5 * quick.a));
        // Light that the ripples gather into a net, over the shallows only.
        vec2 bend = vec2(slow.r, quick.r) * 0.10;
        float net = abs(texture(u_strokes, p * 0.10 + bend + t * 0.006).r - texture(u_strokes, p.yx * 0.12 - bend - t * 0.007).r);
        c += C(0x8FD8C0) * smoothstep(0.055, 0.0, net) * (0.02 + 0.32 * smoothstep(3.4, 0.2, deep));
        // Foam hugs the stone; a second line comes in behind it and breaks up.
        float froth = (quick.r - 0.5) * 0.45 + (quick.a - 0.5) * 0.25;
        float shore = smoothstep(0.33, 0.24, depth + froth);
        float roll = d - 1.15 - 0.28 * sin(t * 0.55 + bed.r * 9.0) + froth * 0.5;
        float second = smoothstep(0.085, 0.03, abs(roll)) * smoothstep(0.44, 0.56, slow.a * 0.5 + bed.a * 0.5);
        second += 0.6 * smoothstep(0.05, 0.02, abs(roll - 0.42)) * smoothstep(0.52, 0.62, quick.a);
        c = mix(c, C(0xCFE4DC), min(max(shore * 0.88, second * 0.62), 1.0));
        gleam = v_land.x * smoothstep(0.61, 0.66, quick.a * 0.55 + slow.r * 0.45) * smoothstep(0.50, 0.60, swell) * 0.75;
        sum += v_land.x * c;
    }
    if (v_land.y > 0.01) {
        // Crust floating on fire.
        // Height joins in, so streams on a slope run down it.
        vec4 bed = texture(u_strokes, p * 0.055 - t * 0.0015);
        vec2 f = p * 0.42 + vec2(t * 0.035, t * 0.02) + max(w.y, -1.8) * vec2(0.35, 0.55) + step(-1.8, w.y) * t * vec2(0.25, 0.40) + (vec2(bed.r, bed.a) - 0.5) * 0.7;
        // The skin's grain rides with the plates.
        vec4 rough = texture(u_strokes, f * 0.405);
        vec3 k = plates(f);
        // Channels open and close: wide where the flow is young, hairlines where it has set.
        float young = smoothstep(0.42, 0.72, bed.r * 0.7 + k.y * 0.3), at = k.x + (rough.a - 0.5) * 0.09;
        float width = mix(0.055, 0.21, young) + 0.30 * smoothstep(1.5, 0.5, d);
        float crust = smoothstep(width, width + 0.035, at);
        float heat = texture(u_strokes, p * vec2(0.08, 0.11) - vec2(t * 0.012, t * 0.016)).r;
        vec3 hot = ramp(C(0xD63C1A), C(0xFF7A20), C(0xFFC24C), clamp(smoothstep(0.30, 0.72, heat) * 0.75 + (width - k.x) * 1.6, 0.0, 1.0));
        vec3 skin = ramp(C(0x2C1A22), C(0x472A33), C(0x63383A), rough.r * 0.6 + k.y * 0.4) * (0.72 + 0.56 * rough.a);
        skin *= 1.0 + 0.35 * k.z * smoothstep(width + 0.17, width + 0.05, at);
        // The rim still glows, and finer cracks show the fire under the skin.
        float ember = smoothstep(width + 0.13, width, at), vein = smoothstep(0.030, 0.008, abs(rough.r - 0.5)) * smoothstep(0.50, 0.62, bed.r + 0.1 * k.y);
        skin = mix(skin, C(0xC83A18), max(ember * 0.65, vein * 0.8));
        vec3 c = mix(hot, skin, crust);
        float shore = smoothstep(0.50, 0.28, d + (heat - 0.5) * 0.6);
        c = mix(c, C(0xFFD060), shore);
        glow += v_land.y * mix(1.75, 0.22 + 0.9 * max(ember * 0.6, vein), crust * (1.0 - shore));
        sum += v_land.y * c;
    }
    if (v_land.z > 0.01) {
        // Small heads riding on big ones, each lit on the side that faces the sun.
        vec2 f = p * 0.17 + vec2(t * 0.030, t * 0.013);
        f += 0.22 * vec2(noise(p * 0.5), noise(p * 0.5 + 9.0));
        vec3 a = heads(f), b = heads(f * 2.7 + 5.0);
        float side = dot(a.xy * 1.5 + b.xy * 0.75, normalize(u_sun.xz)) + a.z * 0.5 + b.z * 0.35;
        // Dry-brushed where light turns to shade, and rolling softly inside each tone.
        vec4 puff = texture(u_strokes, q * vec2(0.055, 0.085) + t * 0.002);
        side += (puff.a - 0.5) * 0.30 + (puff.r - 0.5) * 0.25;
        vec3 c = cloud(0.42 * smoothstep(-0.48, -0.30, side) + 0.38 * smoothstep(0.02, 0.22, side) + 0.20 * smoothstep(-0.6, 0.7, side));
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

#ifdef SKIN
// The hero is painted more finely than the country: folds roll from light to shade before they
// break, skin glows warm at the turn, and hair, leather and gold each catch the sun their own way.
vec3 hero(vec3 albedo, vec3 n, vec3 view, float lit, vec3 lamps) {
    float ndl = dot(n, u_sun), wrap = clamp(ndl * 0.75 + 0.25, 0.0, 1.0);
    float day = mix(steps(max(ndl, 0.0)), wrap * wrap * (3.0 - 2.0 * wrap), v_look == 0 ? 0.88 : v_look == 5 ? 0.35 : v_look == 7 ? 0.40 : v_look == 8 ? 0.45 : 0.55) * lit;
    vec3 light = mix(u_bounce, u_sky, n.y * 0.5 + 0.5) + u_sun_color * day;
    light += u_under * exp(-max(v_world.y - u_haze.x, 0.0) * 0.55) * (0.6 - 0.4 * n.y) + lamps;
    vec3 c = albedo * light;
    vec3 h = normalize(u_sun + view);
    float nh = max(dot(n, h), 0.0), facing = max(dot(n, view), 0.0), rim = pow(1.0 - facing, 3.0);
    vec3 shine = u_sun_color * lit + u_sky * 0.35;
    if (v_look == 0) {
        float turn = smoothstep(-0.25, 0.10, ndl) * smoothstep(0.55, 0.10, ndl);
        c += albedo * vec3(0.34, 0.09, 0.05) * turn * (u_sun_color * lit * 0.6 + u_sky * 0.2);
        c += pow(nh, 18.0) * 0.05 * shine;
    } else if (v_look == 1) c = mix(c, albedo * 1.15, 0.35) + pow(nh, 90.0) * 0.8 * shine;
    else if (v_look == 2) c += rim * 0.30 * (albedo + 0.06) * shine;
    else if (v_look == 3) c += smoothstep(0.35, 0.60, pow(nh, 22.0)) * 0.10 * shine;
    else if (v_look == 4) {
        float glint = smoothstep(0.30, 0.45, pow(nh, 26.0)), sheen = smoothstep(0.35, 0.75, dot(reflect(-view, n), vec3(0.0, 1.0, 0.0)));
        c = c * 0.75 + albedo * (glint * 1.9 * shine + sheen * 0.55 * u_sky);
    } else if (v_look == 6 || v_look == 9) return albedo * (0.25 * light + 2.4 * v_mat * (v_look == 9 ? 1.25 : 1.0 + 0.10 * sin(u_time * 3.0 + v_world.x * 2.0)));
    else if (v_look == 7) c += rim * 0.10 * albedo * shine;
    else if (v_look == 8) {
        // Sun through the leaf, seen from the shaded side.
        c += albedo * vec3(1.0, 1.05, 0.55) * smoothstep(0.1, 0.9, -ndl) * u_sun_color * lit * 0.45 + rim * 0.12 * albedo * shine;
    } else if (v_look == 10) c += smoothstep(0.35, 0.55, pow(nh, 30.0)) * 0.35 * shine + smoothstep(0.55, 0.9, reflect(-view, n).y) * 0.10 * u_sky;
    else if (v_look == 11) c += smoothstep(0.30, 0.50, pow(nh, 40.0)) * 0.55 * shine + rim * 0.25 * (albedo + 0.1) * shine;
    else {
        // A band of light that rings the head, broken up by the locks.
        float band = dot(normalize(n + vec3(0.0, 0.30, 0.0)), h);
        c += smoothstep(0.86, 0.95, band) * vec3(0.11, 0.065, 0.055) * shine + rim * 0.05 * shine;
    }
    return c + smoothstep(0.62, 0.78, 1.0 - facing) * (u_sky * 0.30 + u_sun_color * 0.25 * lit) * (0.10 + albedo) * (v_look == 1 ? 0.0 : v_look == 0 ? 0.4 : 1.0);
}
#endif

void main() {
    float gone = 0.0;
#if defined(FADE) || defined(HOLES)
    vec3 aim = u_hero + vec3(0.0, 0.85, 0.0) - u_eye, from = v_world - u_eye;
    float along = dot(from, aim) / dot(aim, aim), wide = length(from - aim * along);
    // Only what rises well above the hero's feet can hide them; the floor of a humped bridge never goes.
    gone = smoothstep(1.75, 0.85, wide) * smoothstep(0.965, 0.925, along) * smoothstep(0.70, 1.20, v_world.y - u_hero.y);
    // Interleaved gradient noise: an even dither without a texture.
    if (gone * 0.93 > fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) + 0.001) discard;
#endif
    vec3 n = normalize(v_normal);
#ifdef SKIN
    if (!gl_FrontFacing) n = -n;
#endif
    vec3 view = normalize(u_eye - v_world);
    vec3 albedo = v_color;
#ifdef SKIN
    float glow = 0.0, gleam = 0.0;
#else
    float glow = u_kind < 2 ? max(v_mat, 0.0) : 0.0, gleam = 0.0;
#endif
#ifdef SKIN
    albedo = pow(texture(u_skin, v_uv).rgb, vec3(2.2)) * (gl_FrontFacing || v_look != 2 ? 1.0 : 0.62) * v_color;
#endif
    if (u_kind == 3) albedo = fill(v_world, v_mat, v_color.r * 5.0, glow, gleam);
    else if (u_kind == 2) albedo = land(v_world, v_mat, n, glow);
    else if (u_kind == 1) {
        // Uneven paint on walls and rocks, dry-brushed along the surface.
        vec2 s = abs(n.y) > 0.7 ? v_world.xz : vec2(abs(n.x) > abs(n.z) ? v_world.z : v_world.x, v_world.y * 0.45);
        albedo *= 0.90 + 0.20 * tones(noise(s * 1.6) * 0.55 + noise(s * 5.3) * 0.45);
    }
    float ndl = max(dot(n, u_sun), 0.0);
#ifdef SKIN
    float lit = shadow();
#else
    float lit = ndl > 0.0 ? shadow() : 0.0;
#endif
    vec3 light = mix(u_bounce, u_sky, n.y * 0.5 + 0.5) + u_sun_color * steps(ndl) * lit;
    light += u_under * exp(-max(v_world.y - u_haze.x, 0.0) * 0.55) * (0.6 - 0.4 * n.y);
    vec3 lamps = vec3(0.0);
    // A fixed bound lets the driver unroll the loop and read each lamp at a constant offset.
    for (int i = 0; i < 8; i++) {
        if (i >= u_lamp_count) continue;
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
#ifdef SKIN
        c = hero(albedo, n, view, lit, lamps);
#endif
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
#ifdef SKIN
    ink = v_look == 5 ? 0.22 : v_look < 2 ? 0.30 : v_look == 6 || v_look == 9 ? 0.0 : v_look == 8 ? 0.25 : gone > 0.02 ? 0.0 : 0.55;              // the outline only: folds and locks draw their own lines
#endif
    o_ink = vec4(dot(n, side) * 0.5 + 0.5, dot(n, cross(view, side)) * 0.5 + 0.5, ink * (1.0 - far), 1.0);
}
