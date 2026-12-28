#version 300 es
precision highp float;
// Leaves, fireflies, ash and petals: every mote is a hash of its number, wrapped in a box that
// follows the camera, so nothing has to be simulated or uploaded.
uniform mat4 u_view_proj;
uniform vec3 u_eye;
uniform vec3 u_at;
uniform vec4 u_share;       // water, fire, air, spire; meadow takes the rest
uniform float u_time;
out vec2 v_uv;
out vec4 v_color;
flat out int v_kind;        // 0 soft light, 1 leaf
float hash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
void main() {
    float id = float(gl_VertexID / 6);
    int k = gl_VertexID % 6;
    vec2 q = vec2(k == 1 || k == 2 || k == 4 ? 1.0 : -1.0, k == 2 || k == 4 || k == 5 ? 1.0 : -1.0);
    vec3 seed = vec3(hash(id), hash(id + 0.31), hash(id + 0.73));
    float pick = hash(id + 0.57), roll = hash(id + 0.91), t = u_time;
    vec3 drift;
    float size, flick = 1.0;
    v_kind = 1;
    vec4 upto = vec4(u_share.x, u_share.x + u_share.y, u_share.x + u_share.y + u_share.z, dot(u_share, vec4(1.0)));
    if (pick < upto.x) {            // fireflies over the water
        drift = vec3(sin(t * 0.4 + id), 0.0, cos(t * 0.3 + id)) * 1.2 + vec3(0.0, sin(t * 0.5 + id) * 0.4, 0.0);
        size = roll < 0.45 ? 0.10 : 0.0;
        flick = smoothstep(-0.2, 0.8, sin(t * (0.8 + roll) + id * 2.0));
        v_color = vec4(vec3(0.75, 1.5, 0.75) * flick, 0.0);
        v_kind = 0;
    } else if (pick < upto.y) {     // embers up, ash down
        bool ember = roll < 0.4;
        drift = ember ? vec3(0.5, 0.9 + roll, 0.2) * t : vec3(0.45, -0.5 - roll * 0.4, 0.25) * t;
        drift.x += sin(t * 0.9 + id) * 0.5;
        size = ember ? 0.075 : 0.035 + 0.03 * seed.x;
        v_color = ember ? vec4(2.4, 0.8, 0.2, 0.0) : vec4(vec3(0.30, 0.24, 0.26), 0.8);
        v_kind = ember ? 0 : 1;
    } else if (pick < upto.z) {     // marigold petals on a steady wind
        drift = vec3(2.6, -0.35, 1.1) * t * (0.7 + roll * 0.5) + vec3(0.0, sin(t * 1.3 + id) * 0.5, 0.0);
        size = roll < 0.6 ? 0.07 : 0.0;
        v_color = vec4(mix(vec3(1.0, 0.36, 0.05), vec3(1.0, 0.62, 0.12), seed.y), 1.0);
    } else if (pick < upto.w) {     // violet sparks
        drift = vec3(0.2, 0.7 + roll, 0.1) * t;
        size = roll < 0.6 ? 0.085 : 0.0;
        v_color = vec4(0.9, 0.35, 1.7, 0.0);
        v_kind = 0;
    } else {                        // leaves, and pollen in the sun
        bool leaf = roll < 0.35;
        drift = vec3(0.9, -0.42, 0.3) * t * (0.7 + roll) + vec3(sin(t * 0.8 + id) * 0.6, 0.0, 0.0);
        size = leaf ? 0.075 : 0.035;
        v_color = leaf ? vec4(mix(vec3(0.75, 0.30, 0.07), vec3(0.72, 0.55, 0.14), seed.x), 1.0) : vec4(1.0, 0.85, 0.45, 0.0);
        v_kind = leaf ? 1 : 0;
    }
    vec3 box = vec3(34.0, 9.0, 34.0), low = u_at - vec3(17.0, 1.5, 17.0);
    vec3 at = low + fract(seed + (drift - low) / box) * box;
    // Fade at the walls of the box, where motes wrap round.
    vec3 in_box = (at - low) / box;
    float edge = smoothstep(0.0, 0.1, min(min(in_box.x, 1.0 - in_box.x), min(in_box.z, 1.0 - in_box.z))) * smoothstep(0.0, 0.15, min(in_box.y, 1.0 - in_box.y));
    vec3 view = normalize(u_eye - at), right = normalize(vec3(view.z, 0.0, -view.x)), up = cross(view, right);
    float a = v_kind == 1 ? t * (1.0 + roll * 2.0) + id : 0.0;
    vec2 r = v_kind == 1 ? vec2(q.x * cos(a) - q.y * 0.55 * sin(a), q.x * sin(a) + q.y * 0.55 * cos(a) * (0.35 + 0.65 * abs(sin(t * 1.7 + id)))) : q;
    v_uv = q;
    v_color *= edge;
    gl_Position = u_view_proj * vec4(at + (right * r.x + up * r.y) * size, 1.0);
}
