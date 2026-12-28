#version 300 es
precision mediump float;
in vec2 v_uv;
in vec4 v_color;            // w is opacity; zero adds light
flat in int v_kind;
out vec4 o_color;
void main() {
    float r = length(v_uv);
    if (v_kind == 0) { o_color = v_color * exp(-r * r * 4.0) * step(r, 1.0); return; }
    // A leaf: two arcs meeting at a point.
    float leaf = step(abs(v_uv.y), 1.0 - v_uv.x * v_uv.x);
    o_color = vec4(v_color.rgb * (v_uv.y > 0.0 ? 1.0 : 0.72) * v_color.a, v_color.a) * leaf;
}
