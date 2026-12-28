#version 300 es
precision highp float;
layout(location=0) in vec3 a_pos;
layout(location=1) in vec2 a_uv;
layout(location=2) in vec4 a_color;
layout(location=3) in vec4 a_kind;      // kind, a, b, bias toward the camera
uniform mat4 u_view_proj;
out vec2 v_uv;
out vec4 v_color;
flat out vec3 v_kind;
out vec3 v_world;
void main() {
    v_uv = a_uv;
    v_color = a_color;
    v_kind = a_kind.xyz;
    v_world = a_pos;
    gl_Position = u_view_proj * vec4(a_pos, 1.0);
    gl_Position.z -= a_kind.w * gl_Position.w;
    // Screen wash, independent of camera and depth.
    if (a_kind.x == 23.0) gl_Position = vec4(a_uv, -.999, 1.);
}
