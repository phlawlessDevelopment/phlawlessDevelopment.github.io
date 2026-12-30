#version 300 es
precision highp float;
in vec2 v_uv;
in vec2 v_page;
in vec4 v_color;
flat in vec4 v_kind;
uniform sampler2D u_font;
uniform sampler2D u_picture;
uniform float u_time;
uniform vec2 u_size;
out vec4 o_color;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float box(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
float seg(vec2 p, vec2 a, vec2 b) { vec2 d = b - a; return length(p - a - d * clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0)); }
float ink(float d) { return clamp(0.5 - d / max(fwidth(d), 1e-5), 0.0, 1.0); }

// Icons in a -1..1 square, y down. Returns coverage.
float icon(int id, vec2 p) {
    if (id == 0) {                      // staff
        float d = seg(p, vec2(-0.62, 0.66), vec2(0.5, -0.5)) - 0.075;
        d = min(d, abs(length(p - vec2(0.52, -0.52)) - 0.20) - 0.06);
        float swish = max(abs(length(p - vec2(-0.3, 0.3)) - 1.0) - 0.05, -dot(p - vec2(0.2, 0.35), vec2(0.7, 0.7)));
        return max(ink(d), ink(swish) * 0.6);
    }
    if (id == 1) {                      // flying stone
        vec2 q = p - vec2(0.24, -0.16);
        float a = atan(q.y, q.x);
        float d = length(q) - 0.42 - 0.05 * cos(a * 5.0 + 0.6) - 0.03 * cos(a * 3.0);
        float trail = min(min(seg(p, vec2(-0.82, 0.28), vec2(-0.38, 0.10)), seg(p, vec2(-0.72, 0.62), vec2(-0.20, 0.36))),
                          seg(p, vec2(-0.42, 0.80), vec2(0.02, 0.52))) - 0.05;
        float chip = seg(q, vec2(-0.16, -0.14), vec2(0.10, 0.06)) - 0.035;
        return max(ink(d) * (1.0 - 0.75 * ink(chip)), ink(trail) * 0.7);
    }
    if (id == 2) {                      // raised wall
        float d = 1.0;
        for (int i = -2; i <= 2; i++) {
            float x = float(i) * 0.33, h = 0.98 - 0.17 * abs(float(i));
            d = min(d, box(p - vec2(x, 0.56 - h * 0.5), vec2(0.13, h * 0.5), 0.05));
        }
        return max(ink(d), ink(box(p - vec2(0.0, 0.72), vec2(0.88, 0.045), 0.04)));
    }
    if (id == 3) {                      // dodge
        float d = 1.0;
        for (int i = 0; i < 3; i++) {
            float x = float(i) * 0.42 - 0.5;
            d = min(d, min(seg(p, vec2(x, -0.4), vec2(x + 0.34, 0.0)), seg(p, vec2(x + 0.34, 0.0), vec2(x, 0.4))) - 0.075);
        }
        return ink(d);
    }
    if (id == 4) {                      // flask
        float body = length(p - vec2(0.0, 0.24)) - 0.46;
        float neck = box(p - vec2(0.0, -0.40), vec2(0.13, 0.30), 0.03);
        float lip = box(p - vec2(0.0, -0.70), vec2(0.24, 0.07), 0.04);
        return ink(min(min(body, neck), lip));
    }
    if (id == 5) {                      // earth
        float d = min(seg(p, vec2(-0.72, 0.5), vec2(-0.12, -0.55)), seg(p, vec2(-0.12, -0.55), vec2(0.30, 0.12)));
        d = min(d, min(seg(p, vec2(0.10, -0.18), vec2(0.36, -0.42)), seg(p, vec2(0.36, -0.42), vec2(0.76, 0.5))));
        return ink(min(d, seg(p, vec2(-0.72, 0.5), vec2(0.76, 0.5))) - 0.07);
    }
    if (id == 6) {                      // water
        float d = min(abs(p.y + 0.35 - 0.14 * sin(p.x * 6.5)), min(abs(p.y - 0.14 * sin(p.x * 6.5 + 1.2)), abs(p.y - 0.35 - 0.14 * sin(p.x * 6.5 + 2.4))));
        return ink(max(d - 0.07, abs(p.x) - 0.72));
    }
    if (id == 7) {                      // fire
        float w = 0.44 * sqrt(clamp((p.y + 0.78) / 1.0, 0.0, 1.0)) * sqrt(clamp((0.72 - p.y) / 0.62, 0.0, 1.0));
        float sway = 0.12 * sin(p.y * 4.0);
        return ink(max((abs(p.x + sway) - w) * 0.7, -(length((p - vec2(-0.02, 0.36)) * vec2(1.3, 0.8)) - 0.20)));
    }
    if (id == 8) {                      // air
        float d = min(seg(p, vec2(-0.7, -0.12), vec2(0.28, -0.12)), seg(p, vec2(-0.5, 0.18), vec2(0.42, 0.18)));
        float c1 = max(abs(length(p - vec2(0.28, -0.36)) - 0.24), -min(p.x - 0.22, 1.0));
        float c2 = max(abs(length(p - vec2(0.42, 0.40)) - 0.22), -min(p.x - 0.36, 1.0));
        return ink(min(d, min(c1, c2)) - 0.065);
    }
    // crown
    float d = box(p - vec2(0.0, 0.42), vec2(0.62, 0.12), 0.02);
    for (int i = -1; i <= 1; i++) {
        vec2 q = p - vec2(float(i) * 0.46, 0.30);
        d = min(d, max(abs(q.x) + (q.y) * 0.32 - 0.02 - (0.22), -(q.y + (i == 0 ? 1.0 : 0.78))) + step(0.0, q.y));
    }
    return ink(d);
}

void main() {
    int kind = int(v_kind.x + 0.5);
    vec4 c = v_color;
    // Clip the map's ground strokes to the inside of the page as it pans.
    if (kind == 13) {
        float margin = max(18.0, (u_size.x - 1130.0) * 0.5);
        if (v_page.x < margin + 258.0 || v_page.x > u_size.x - margin - 20.0 ||
            v_page.y < 48.0 || v_page.y > 672.0) discard;
        kind = 12;
    }
    if (kind == 12) {                   // stroke with round ends: half length in y, radius in z, fraying in w
        float d = length(vec2(max(abs(v_uv.x) - v_kind.y, 0.0), v_uv.y)) - v_kind.z;
        if (v_kind.w > 0.0) {
            // Page coordinates, so neighbouring strokes fray and mottle as one.
            d += ((noise(v_page * 0.11) - 0.5) + (noise(v_page * 0.41) - 0.5) * 0.45) * v_kind.w;
            c.rgb *= 0.92 + 0.13 * noise(v_page * 0.035) + 0.06 * noise(v_page * vec2(0.12, 0.6)) + 0.03 * hash(floor(v_page * 1.6));
        }
        c.a *= ink(d);
    } else if (kind == 11) {
        float angle = fract(atan(v_uv.x, -v_uv.y) / 6.2831853 + 1.0);
        c.a *= ink(abs(length(v_uv) - 0.93) - 0.045) * step(angle, v_kind.y);
    } else if (kind == 9) {
        vec2 p = v_uv;
        vec2 edge = v_kind.yz - abs(p);
        float grain = hash(floor(p * 1.6)) - 0.5;
        float cloud = noise(p * 0.023) - 0.5;
        if (v_kind.w > 0.5) {
            // Bristle ends and dry streaks run parallel to the stroke.
            float bristle = noise(vec2(p.x * 0.009, p.y * 1.35));
            edge.x += (bristle - 0.5) * 37.0 + cloud * 12.0;
            edge.y += (noise(p * vec2(0.035, 0.37)) - 0.5) * 4.0 + grain;
            c.a *= mix(0.68, 1.0, smoothstep(0.0, 0.22, bristle));
        } else {
            edge += 3.2 * cloud + grain * 1.4 + noise(p * 0.27) * 1.5;
            c.rgb *= 0.89 + 0.11 * smoothstep(0.0, 24.0, min(edge.x, edge.y));
        }
        c.rgb *= 1.0 + grain * 0.055 + cloud * 0.065 + (noise(p * vec2(0.13, 0.68)) - 0.5) * 0.025;
        c.a *= smoothstep(-1.0, 1.0, min(edge.x, edge.y));
    } else if (kind == 8) {
        c *= texture(u_picture, v_uv);
    } else if (kind == 1) {                    // glyph; y widens the edge into a glow or shadow
        float s = texture(u_font, v_uv).r, w = max(fwidth(s) * 0.75, 0.012);
        c.a *= v_kind.y > 0.0 ? smoothstep(0.5 - v_kind.y, 0.55, s) : smoothstep(0.5 - w, 0.5 + w, s);
    } else if (kind == 0) {             // rounded box in pixels: half size in y, z; radius in w
        c.a *= ink(box(v_uv, v_kind.yz, v_kind.w));
    } else if (kind == 2) {             // rounded box outline
        c.a *= ink(abs(box(v_uv, v_kind.yz - 1.0, v_kind.w)) - 0.8);
    } else if (kind == 3) {             // glass globe: fill in y, ghost of recent loss in z
        float r = length(v_uv);
        float level = 1.0 - 2.0 * v_kind.y, ghost = 1.0 - 2.0 * v_kind.z;
        float wave = 0.018 * sin(v_uv.x * 7.0 + u_time * 2.4) + 0.012 * sin(v_uv.x * 13.0 - u_time * 3.1);
        float swirl = noise(v_uv * 3.0 + vec2(u_time * 0.25, -u_time * 0.35)) * 0.6 + noise(v_uv * 7.0 - u_time * 0.3) * 0.4;
        vec3 body = vec3(0.03, 0.028, 0.035);
        body = mix(body, vec3(0.75, 0.62, 0.45), step(ghost, v_uv.y) * 0.55);
        float in_it = step(level + wave, v_uv.y);
        body = mix(body, v_color.rgb * (0.45 + 0.85 * swirl), in_it);
        body += v_color.rgb * 0.8 * smoothstep(0.05, 0.0, abs(v_uv.y - level - wave)) * step(0.02, v_kind.y);
        body *= 1.0 - 0.75 * smoothstep(0.55, 1.0, r);
        body += vec3(0.9) * smoothstep(0.35, 0.0, length((v_uv - vec2(-0.32, -0.50)) * vec2(1.0, 1.7))) * 0.30;
        c = vec4(body, ink(r - 0.985) * v_color.a);
    } else if (kind == 4) {             // icon id in y, cooldown sweep in z
        vec2 p = v_uv;
        p.x -= 0.09 * p.y;
        p += 0.025 * (noise(p * 12.0) - 0.5);
        float k = icon(int(v_kind.y + 0.5), p);
        float sweep = step(fract(atan(v_uv.x, -v_uv.y) / 6.2831853 + 1.0), v_kind.z);
        c.a *= k * (1.0 - 0.65 * sweep);
    } else if (kind == 5) {             // ring
        c.a *= ink(abs(length(v_uv) - 0.93) - v_kind.y);
    } else if (kind == 6) {             // soft shade: fades with distance from the middle
        c.a *= smoothstep(1.0, 0.0, length(v_uv));
    } else if (kind == 7) {             // vertical fade, opaque at the bottom
        c.a *= smoothstep(0.0, 1.0, v_uv.y);
    }
    o_color = vec4(c.rgb * c.a, c.a);
}
