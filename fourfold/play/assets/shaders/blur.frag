#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_src;
uniform vec2 u_step;        // zero on the first pass, which also keeps only the bright parts
out vec4 o_color;
void main() {
    if (u_step == vec2(0.0)) {
        vec2 t = 1.0 / vec2(textureSize(u_src, 0));
        vec3 c = texture(u_src, v_uv + t * vec2(-1, -1)).rgb + texture(u_src, v_uv + t * vec2(1, -1)).rgb
               + texture(u_src, v_uv + t * vec2(-1, 1)).rgb + texture(u_src, v_uv + t * vec2(1, 1)).rgb;
        c *= 0.25;
        float l = max(c.r, max(c.g, c.b));
        o_color = vec4(min(c * smoothstep(0.75, 1.5, l), vec3(6.0)), 1.0);
        return;
    }
    vec3 c = texture(u_src, v_uv).rgb * 0.227;
    c += (texture(u_src, v_uv + u_step * 1.385).rgb + texture(u_src, v_uv - u_step * 1.385).rgb) * 0.316;
    c += (texture(u_src, v_uv + u_step * 3.231).rgb + texture(u_src, v_uv - u_step * 3.231).rgb) * 0.0703;
    o_color = vec4(c, 1.0);
}
