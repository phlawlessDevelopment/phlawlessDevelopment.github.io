#version 300 es
precision highp float;
layout(location=0) in vec2 a_pos;
layout(location=1) in vec2 a_uv;
layout(location=2) in vec4 a_color;
layout(location=3) in vec4 a_kind;      // kind, then three numbers of its own
uniform vec2 u_size;
out vec2 v_uv;
out vec2 v_page;                        // where on the page, for paint that runs from quad to quad
out vec4 v_color;
flat out vec4 v_kind;
void main() {
    v_uv = a_uv;
    v_page = a_pos;
    v_color = a_color;
    v_kind = a_kind;
    gl_Position = vec4(a_pos.x / u_size.x * 2.0 - 1.0, 1.0 - a_pos.y / u_size.y * 2.0, 0.0, 1.0);
}
