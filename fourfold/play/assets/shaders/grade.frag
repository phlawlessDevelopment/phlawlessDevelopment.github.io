#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_src;
uniform sampler2D u_bloom;
uniform sampler2D u_ink;    // view-space normal, and how much ink a surface takes
uniform sampler2D u_depth;
uniform float u_hurt;       // red closes in from the edges
uniform float u_drain;      // colour leaves the world
uniform float u_fade;
out vec4 o_color;
// Distance from the camera, from the depth buffer of a 2 to 120 metre lens.
float reach(float z) { return 480.0 / (122.0 - (z * 2.0 - 1.0) * 118.0); }

// Pencil lines where one thing stops in front of another, and along hard creases.
float lines(ivec2 at, ivec2 size, int w, vec4 mid, float z, bool creases) {
    float line = 0.0;
    for (int i = 0; i < 4; i++) {
        ivec2 o = i == 0 ? ivec2(w, 0) : i == 1 ? ivec2(0, w) : i == 2 ? ivec2(w, w) : ivec2(w, -w);
        ivec2 hi = min(at + o, size - 1), lo = clamp(at - o, ivec2(0), size - 1);
        float za = reach(texelFetch(u_depth, hi, 0).r), zb = reach(texelFetch(u_depth, lo, 0).r);
        // A second difference ignores slopes seen edge on.
        float jump = abs(za + zb - 2.0 * z) / z;
        if (!creases) {
            if (jump <= 0.012) continue;
            // Only the nearest surface can contribute an outline.
            float own = min(za, zb) < z ? texelFetch(u_ink, za < zb ? hi : lo, 0).b : mid.b;
            line = max(line, own * smoothstep(0.012, 0.030, jump));
            continue;
        }
        vec4 a = texelFetch(u_ink, hi, 0), b = texelFetch(u_ink, lo, 0);
        // The nearest surface owns the outline, so grass in front of a wall stays clean.
        float own = za < zb ? (za < z ? a.b : mid.b) : (zb < z ? b.b : mid.b);
        line = max(line, own * smoothstep(0.012, 0.030, jump));
        float crease = length(a.rg - b.rg) * 2.0;
        float flatness = 1.0 - smoothstep(0.02, 0.05, abs(za - zb) / z);
        line = max(line, 0.75 * step(0.6, min(a.b, b.b)) * smoothstep(0.55, 0.95, crease) * flatness);
    }
    return line;
}
float ink() {
    ivec2 size = textureSize(u_depth, 0);
    ivec2 at = ivec2(v_uv * vec2(size));
    vec4 mid = texelFetch(u_ink, at, 0);
    float z = reach(texelFetch(u_depth, at, 0).r);
    // Lines keep the same share of the frame at any resolution.
    int w = max(1, int(float(size.y) / 1080.0 * 1.4 + 0.5));
    // Terrain and painted figures take outlines without creases. Keep the normal
    // samples and the crease calculation out of that loop altogether.
    float line = mid.b < 0.6 ? lines(at, size, w, mid, z, false) : lines(at, size, w, mid, z, true);
    return line * smoothstep(60.0, 28.0, z);
}
// Straight up to 0.6 so a painted colour comes out as it was mixed, then a shoulder for light.
vec3 film(vec3 x) { return mix(x, 0.6 + 0.4 * (1.0 - exp((0.6 - x) / 0.4)), step(0.6, x)); }
void main() {
    vec3 c = texture(u_src, v_uv).rgb;
    float bright = max(c.r, max(c.g, c.b));
    // Ink is the local colour gone deep and warm, never black; light drowns it.
    c = mix(c, c * vec3(0.16, 0.12, 0.13) + vec3(0.004, 0.002, 0.004), ink() * (1.0 - smoothstep(1.2, 2.6, bright)));
    c += texture(u_bloom, v_uv).rgb * 0.75;
    c = pow(film(c * 0.56), vec3(1.0 / 2.2));
    float l = dot(c, vec3(0.3, 0.59, 0.11));
    c = mix(vec3(l), c, 1.10 * (1.0 - u_drain * 0.85));
    vec2 q = v_uv - 0.5;
    float v = dot(q, q);
    c *= 1.0 - v * 0.45;
    c = mix(c, vec3(0.45, 0.03, 0.02), clamp(u_hurt * v * 2.6, 0.0, 0.8));
    o_color = vec4(c * (1.0 - u_fade), 1.0);
}
