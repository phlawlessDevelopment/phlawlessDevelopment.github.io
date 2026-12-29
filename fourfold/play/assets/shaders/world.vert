#version 300 es
precision highp float;
layout(location=0) in vec3 a_pos;
layout(location=1) in vec3 a_normal;
#ifdef SKIN
// The hero: four bones a corner, and a painted skin. The last share names what the surface is made of.
layout(location=2) in vec2 a_uv;
layout(location=3) in vec4 a_bones;
layout(location=4) in vec4 a_shares;
#ifdef STAND
layout(location=5) in vec4 i_r0;        // rows of the 3x4 instance transform
layout(location=6) in vec4 i_r1;
layout(location=7) in vec4 i_r2;
layout(location=8) in vec4 i_tint;      // rgb multiplier, w: how bright its lamps burn
#else
uniform vec4 u_bones[144];              // rows of a 3x4 transform per bone
uniform vec3 u_tint;
uniform float u_glow;
uniform float u_flash;
#endif
out vec2 v_uv;
flat out int v_look;
#else
layout(location=2) in vec3 a_color;
layout(location=3) in float a_mat;      // figures and props: > 0 glows, < 0 sways in the wind; land: metres past the edge
layout(location=4) in vec4 i_r0;        // rows of the 3x4 instance transform
layout(location=5) in vec4 i_r1;
layout(location=6) in vec4 i_r2;
layout(location=7) in vec4 i_tint;      // rgb multiplier, w: flash toward white-hot
layout(location=8) in vec4 a_land;      // water, fire, air, spire shares
#endif
uniform mat4 u_view_proj;
uniform mat4 u_light;
uniform float u_time;
uniform vec3 u_hero;
uniform int u_kind;                     // 0 figures, 1 props, 2 terrain, 3 water, lava, cloud and mist
out vec3 v_world;
out vec3 v_normal;
out vec3 v_color;
out float v_mat;
out float v_flash;
out vec4 v_land;
out vec4 v_shadow;
void main() {
    vec4 p = vec4(a_pos, 1.0);
#ifdef SKIN
    v_uv = a_uv;
    v_look = int(a_shares.w * 255.0 + 0.5);
    v_land = vec4(0.0);
#ifdef STAND
    vec3 w = vec3(dot(i_r0, p), dot(i_r1, p), dot(i_r2, p));
    if (v_look == 8) {
        // Leaves and grass lean with the wind, more the higher they are, and part round the hero.
        float k = min(a_pos.y * 0.35, 0.8);
        float gust = sin(u_time * 1.7 + w.x * 0.45 + w.z * 0.3) + 0.45 * sin(u_time * 4.1 + w.x * 1.9);
        w.xz += k * vec2(0.13, 0.06) * gust;
        vec2 off = w.xz - u_hero.xz;
        w.xz += normalize(off + 0.001) * max(0.0, 1.0 - length(off) / 1.3) * step(w.y - i_r1.w, 1.0) * k * 0.7;
    } else if (v_look == 9) {
        float k = sin(u_time * 9.0 + w.y * 6.0 + w.x * 3.0), j = sin(u_time * 13.0 + w.y * 9.0 + w.z * 5.0);
        w += vec3(k * 0.045 + j * 0.02, j * 0.05, j * 0.035) * smoothstep(0.0, 0.5, a_pos.y);
    }
    vec3 c0 = vec3(i_r0.x, i_r1.x, i_r2.x), c1 = vec3(i_r0.y, i_r1.y, i_r2.y), c2 = vec3(i_r0.z, i_r1.z, i_r2.z);
    v_normal = c0 * (a_normal.x / max(dot(c0, c0), 1e-6)) + c1 * (a_normal.y / max(dot(c1, c1), 1e-6))
             + c2 * (a_normal.z / max(dot(c2, c2), 1e-6));
    v_color = v_look == 3 || v_look == 4 || v_look == 10 ? vec3(1.0) : i_tint.rgb;
    v_mat = i_tint.w;
    v_flash = 0.0;
#else
    vec4 share = vec4(a_shares.xyz, max(0.0, 1.0 - a_shares.x - a_shares.y - a_shares.z));
    vec4 r0 = vec4(0.0), r1 = vec4(0.0), r2 = vec4(0.0);
    for (int i = 0; i < 4; i++) {
        int at = int(a_bones[i] + 0.5) * 3;
        r0 += share[i] * u_bones[at];
        r1 += share[i] * u_bones[at + 1];
        r2 += share[i] * u_bones[at + 2];
    }
    vec3 w = vec3(dot(r0, p), dot(r1, p), dot(r2, p));
    v_normal = vec3(dot(r0.xyz, a_normal), dot(r1.xyz, a_normal), dot(r2.xyz, a_normal));
    v_color = u_tint;
    v_mat = u_glow;
    v_flash = u_flash;
#endif
#else
    vec3 w = vec3(dot(i_r0, p), dot(i_r1, p), dot(i_r2, p));
    if (a_mat < 0.0 && u_kind < 2) {
        float k = -a_mat;
        float gust = sin(u_time * 1.7 + w.x * 0.45 + w.z * 0.3) + 0.45 * sin(u_time * 4.1 + w.x * 1.9);
        w.xz += k * vec2(0.13, 0.06) * gust;
        vec2 off = w.xz - u_hero.xz;
        float near = max(0.0, 1.0 - length(off) / 1.3) * step(w.y, 1.4);
        w.xz += normalize(off + 0.001) * near * k * 0.7;
    }
    if (a_mat > 3.0 && u_kind == 1) {
        // Flames lick upward.
        float k = sin(u_time * 9.0 + w.y * 6.0 + w.x * 3.0), j = sin(u_time * 13.0 + w.y * 9.0 + w.z * 5.0);
        w += vec3(k * 0.045 + j * 0.02, j * 0.05, j * 0.035);
    }
    // Columns of the upper 3x3; dividing by their squared length undoes non-uniform scale.
    vec3 c0 = vec3(i_r0.x, i_r1.x, i_r2.x), c1 = vec3(i_r0.y, i_r1.y, i_r2.y), c2 = vec3(i_r0.z, i_r1.z, i_r2.z);
    v_normal = c0 * (a_normal.x / max(dot(c0, c0), 1e-6)) + c1 * (a_normal.y / max(dot(c1, c1), 1e-6))
             + c2 * (a_normal.z / max(dot(c2, c2), 1e-6));
    v_color = a_color * i_tint.rgb;
    v_mat = a_mat;
    v_flash = i_tint.w;
    v_land = a_land * vec4(1.0, 1.0, 1.0, 255.0 / 126.0);
#endif
    v_world = w;
    v_shadow = u_light * vec4(w + normalize(v_normal) * 0.05, 1.0);
    gl_Position = u_view_proj * vec4(w, 1.0);
}
