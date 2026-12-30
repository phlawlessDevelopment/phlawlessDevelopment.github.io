#version 300 es
precision highp float;
in vec2 v_uv;                           // -1..1 across the quad
in vec4 v_color;                        // w is opacity
flat in vec3 v_kind;
in vec3 v_world;
uniform float u_time;
out vec4 o_color;                       // premultiplied; low alpha adds light
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
// Inks are linear, before the film curve. Keep a pixel of antialiasing on the cut edge.
float cut(float d) {
    float aa = max(fwidth(d) * .55, .001);
    return 1.0 - smoothstep(-aa, aa, d);
}
const vec3 foam = vec3(.85, 1.08, 1.18);
const vec3 pool = vec3(.012,.24,.55);
const vec3 aqua = vec3(.026,.51,.84);
const vec3 marine = vec3(.005,.048,.13);
const vec3 gold = vec3(1.95,.74,.075);
const vec3 orange = vec3(1.34,.122,.006);
const vec3 coal = vec3(.66,.028,.004);
void main() {
    int kind = int(v_kind.x + 0.5);
    float r = length(v_uv), a = 0.0, solid = 0.0;
    vec3 c = v_color.rgb;
    float x = v_uv.x, y = v_uv.y;
    float t = floor(u_time * 12.) * .5 + v_kind.y;
    if (kind == 0) {                    // ember: soft additive dot
        a = exp(-r * r * 5.0) * step(r, 1.0);
        c *= 1.0 + 1.5 * exp(-r * r * 22.0);
    } else if (kind == 1) {             // dust puff
        float d = r + .37 * (noise(v_uv * 2.8 + v_kind.y) - .5);
        a = cut(d - .82);
        c *= d > .75 ? .64 : (d - y * .28 > .58 ? .91 : 1.56);
        solid = 1.0;
    } else if (kind == 2 || kind == 3 || kind == 26) {
        // All windups: dark keyline, vermilion rim, rising fill and moving hot edge.
        float f = clamp(v_kind.y,0.,1.);
        float edge = 1.-r, march = r;
        if (kind == 3) edge = min(edge, (v_kind.z-abs(atan(x,y)))*r);
        if (kind == 26) {
            edge = min(1.-abs(x), 4.*min(y,1.-y));
            march = y;
        }
        float lit = step(march,f);
        float front = 1.-smoothstep(.009,.026,abs(march-f));
        c = edge < .023 ? vec3(.17,.002,.004) : edge < .076 ? vec3(2.,.055,.007) :
            front > .5 ? vec3(2.,.29,.067) : vec3(.88,.012,.009);
        a = cut(-edge) * (edge < .076 ? 1. : .21 + .31*lit + .29*front);
        solid = 1.;
    } else if (kind == 4) {             // expanding shock ring
        float w = 0.10 + 0.12 * v_kind.y;
        a = smoothstep(w, 0.0, abs(r - 0.82)) * step(r, 1.0);
    } else if (kind == 5) {             // beam: x across, y along
        float x = abs(v_uv.x), run = noise(vec2(v_uv.x * 3.0, v_world.x * 1.5 + v_world.z * 1.5 - u_time * 22.0));
        a = smoothstep(1.0, 0.0, x) * (0.55 + 0.5 * run);
        c = mix(c, vec3(2.6, 2.2, 3.2), smoothstep(0.42, 0.0, x));
    } else if (kind == 6) {             // selection ring
        a = smoothstep(0.09, 0.02, abs(r - 0.88)) * (0.65 + 0.35 * sin(atan(v_uv.y, v_uv.x) * 4.0 + u_time * 3.0));
    } else if (kind == 7) {             // swing trail: y runs along the arc, x across the blade
        a = smoothstep(-1.0, 1.0, v_uv.y) * smoothstep(1.0, 0.55, abs(v_uv.x)) * smoothstep(-1.0, 0.8, v_uv.x);
    } else if (kind == 8) {             // portal pane
        float swirl = noise(vec2(atan(v_uv.y, v_uv.x) * 2.0 + r * 5.0 - u_time * 1.3, r * 4.0 + u_time * 0.8));
        a = smoothstep(1.0, 0.72, r) * (0.35 + 0.8 * swirl);
        c = mix(c, vec3(1.6, 1.3, 2.0), smoothstep(0.5, 0.0, r) * swirl);
        solid = 0.35;
    } else if (kind == 9) {             // light shaft / column
        a = smoothstep(1.0, 0.0, abs(v_uv.x)) * smoothstep(1.0, -0.6, v_uv.y);
    } else if (kind == 10) {            // crack scorched into the ground
        float g = atan(v_uv.y, v_uv.x) * 3.2, j = noise(vec2(g * 2.0, r * 3.0 + v_kind.y * 9.0));
        a = smoothstep(0.55, 0.2, abs(sin(g + j * 2.4)) * (0.35 + r * 1.6)) * smoothstep(1.0, 0.3, r);
        solid = 1.0;
    } else if (kind == 11) {            // breaking wave, y towards the crest
        float h = y + .65*x*x + .07*sin(x*11.+t);
        float curl = x + .11*sin(4.*h+t*.6) + .1*h;
        float lace = .09*sin(curl*18.+t) + .045*sin(curl*41.-t);
        float lip = h - .73 + lace;
        float tail = -.79 - y + .42*x*x + .09*sin(x*14.+t) + .09*cos(x*6.-t);
        float d = max(lip, max(abs(x) + .08*h - .91 + .075*sin(5.*y+t), tail));
        float rib = abs(sin(curl*13. + 2.*h)) - .3*h;
        c = (rib < .22 || h > .35 + lace) ? aqua : pool;
        if (lip > -.24 + .07*cos(23.*x+t) || rib < .03 || d > -.085) c = foam;
        if (d > -.027) c = marine;
        a = cut(d);
        a *= 1. - .65*smoothstep(-.56,.0,tail);
        solid = .96;
    } else if (kind == 12) {            // water stroke, froth rides one edge
        float ripple = sin(18.*y-t) + .42*sin(43.*y-2.*t);
        float u = x + .09*ripple;
        float d = abs(u) - .85;
        c = u > -.08 + .19*sin(13.*y-t) ? aqua : pool;
        if (u > .51 + .08*sin(28.*y-t) || (abs(u+.46)<.08 && ripple>.0)) c = foam;
        if (d > -.095) c = u > 0. ? foam : marine;
        a = cut(d);
        solid = .98;
    } else if (kind == 13) {            // flame, root to tip. The forks travel up the stroke.
        float f = y * v_kind.z - t;
        float u = x + (.05+.11*y)*sin(f*1.7) + .08*sin(f*.7);
        float tongue = .16*sin(10.*u+f) + .09*sin(19.*u-f*1.2);
        float d = abs(u) + y*y*.86 + tongue*(.5+y) - .77 + .11*sin(f*2.);
        c = d > -.13 ? coal : d > -.35 ? orange : gold;
        if (d < -.58 && y < .67) c = vec3(3.,2.5,.95);
        a = cut(max(d, y-.97)) * smoothstep(0., .09, y);
        solid = .96;
    } else if (kind == 14) {            // split brush, wind
        float u = x + .12*sin(y*11.+t*.3);
        float edge = abs(u-.25) - .33;
        float fine = abs(u+.64) - .09;
        a = .85*cut(min(edge,fine)) + .12*cut(abs(u)-.82);
        c = edge < -.08 || fine < 0. ? foam : vec3(.25,.75,.77);
        solid = .94;
    } else if (kind == 15) {            // folded leaf
        float u = x + .31*y*y;
        float d = abs(u) + y*y - .78;
        a = cut(d);
        c *= d > -.13 ? .21 : u > .0 ? 1.9 : .75;
        solid = 1.;
    } else if (kind == 16) {            // frost flower with six long and six short petals
        float g = atan(y,x)*6.;
        float petal = .73 + .16*cos(g) + .10*cos(2.*g);
        float stem = abs(sin(g*.5))*r;
        float vein = abs(fract(r*6. + stem*.42)-.5);
        float edge = abs(r-petal);
        float d = min(min(edge-.014, stem-.015), abs(r-.97)-.009);
        c = d < .0 ? foam : r < petal ? aqua : pool;
        a = cut(r-1.) * (.16 + .23*step(r,petal) + .54*cut(d) + .26*step(vein,.05)*step(r,petal));
        solid = .85;
    } else if (kind == 17) {            // cut crystal
        float d = max(abs(x)-.79, max(y+abs(x)*.58-.97, -y+abs(x)*.34-.98));
        a = cut(d);
        c = x > .1 ? pool : aqua;
        if (d > -.085 || y > .16 + abs(x)*.47 || abs(x-.1)<.05) c = foam;
        solid = .9;
    } else if (kind == 18) {            // bed of coals
        float flicker = noise(v_uv*4.+vec2(t*.21,0.));
        float d = r - .82 + .25*(flicker-.5);
        c = d > -.085 ? orange : flicker > .5 ? coal : vec3(.14,.018,.008);
        a = cut(d)*.76;
        solid = .91;
    } else if (kind == 19) {            // glint
        a = cut(sqrt(abs(x)) + sqrt(abs(y)) - 1.);
        solid = .8;
    } else if (kind == 20) {            // ochre speed strokes
        float d = abs(x+.1*sin(8.*y)) - .8;
        a = cut(d);
        c *= d > -.16 ? .54 : x > .16 ? 1.7 : .87;
        solid = .94;
    } else if (kind == 21) {            // drop with a curved white catchlight
        float d = length(vec2(x*(1.+.68*y),y))-.83;
        a = cut(d);
        c = d > -.1 ? marine : length(v_uv-vec2(-.29,.21))<.25 ? foam : y > -.26 ? aqua : pool;
        solid = .97;
    } else if (kind == 22) {            // translucent silk of the Accord
        float stripe = sin(21.*x + .42*sin(y*4.+t*.38)) + .51*cos(31.*x-t*.31);
        float fade = (1.-y)*.5 * (1.-abs(x)) * smoothstep(-1.,-.84,y);
        a = fade * (.18 + .24*step(1.13,stripe) + .48*step(abs(x),.055));
        c = vec3(.86,1.15,1.08);
    } else if (kind == 23) {
        a = 1.;
        c = vec3(2.);
        solid = 1.;
    } else if (kind == 24) {            // translucent shell, opaque fractures and planes
        float u = x + y * .14;
        float d = max(abs(u)-.83, max(y+.45*abs(x)-.91,-y+.5*abs(x)-.93));
        float crack = abs(u + .12 + abs(y-.22)*.47 - .11*abs(y+.33));
        float seam = min(abs(y-.46-.31*u),abs(y+.47+.39*u));
        float rim = min(-d,min(crack,seam));
        c = u > .24 ? pool : aqua;
        a = cut(d) * (rim < .024 ? 1. : (d > -.14 || y > .48 || y < -.51) ? .84 : .39);
        if (rim < .024 || abs(u+.52) < .045) c = foam;
        solid = .96;
    } else if (kind == 25) {            // steam, scalloped edge and warm underside
        float d = r + .32 * noise(3.1*v_uv+v_kind.y) - .94;
        c = d > -.06 ? vec3(.42,.59,.67) : y < -.26 ? vec3(.63,.68,.7) : vec3(1.,1.,.96);
        a = cut(d);
        solid = 1.;
    } else if (kind == 27) {            // precise shock front, colour carries centre xz and radius
        float u = (length(v_world.xz - c.xz) - c.y) / v_kind.y;
        float crest = sin(8.*y-t) + .45*sin(21.*y+t);
        float ridge = u + .23*crest;
        int el = int(v_kind.z+.5);
        if (el == 0) c = floor(4.*y) == floor(4.*y+.13) ? vec3(.49,.19,.046) : vec3(.085,.021,.009);
        if (el == 1) c = ridge > .27 ? foam : ridge > -.14 ? aqua : pool;
        if (el == 2) c = ridge < -.31 ? coal : ridge < .34 ? orange : gold;
        if (el == 3) c = abs(ridge) < .17 ? foam : vec3(.12,.48,.53);
        if (el == 4) c = abs(ridge) < .13 ? vec3(1.4,.56,1.8) : vec3(.25,.025,.57);
        if (u > .56 || u < -.8) c = vec3(1.66,.025,.007);
        if (u > .79) c = vec3(2.8,.51,.15);
        a = cut(abs(u)-1.) * (abs(u) > .55 ? 1. : .83);
        solid = .98;
    } else if (kind == 28) {            // feather, notched barbs
        float u = x + .26*(y*y-.5);
        float d = abs(u) + y*y*.76 - .68 + .22*step(.85,fract(5.*y-abs(u)*1.9));
        c = abs(u)<.083 ? vec3(.14,.064,.02) : u > .0 ? foam : vec3(.24,.65,.48);
        a = cut(min(d,abs(u)-.065));
        solid = 1.;
    } else if (kind == 29) {            // King's broken, black-hearted sun
        float g = atan(y,x);
        float d = r + .09*sin(7.*g + t);
        c = d < .39 ? vec3(.03,.004,.056) : d < .54 ? vec3(1.8,.72,2.) : vec3(.46,.053,.88);
        a = cut(d-.77);
        solid = .98;
    } else if (kind == 30) {            // hot warning under hostile projectiles
        a = cut(abs(r-.78)-.18);
        c = r < .78 ? vec3(.28,.005,.003) : vec3(1.8,.055,.007);
        solid = 1.;
    } else if (kind == 31) {            // lance, ragged tail to rounded leading edge
        float f = y*v_kind.z + t;
        float fork = .21*sin(9.*x + f*.73) + .09*sin(15.*x - f*.32);
        float u = abs(x + .08*sin(f) + .05*cos(2.*f));
        float d = max(u-.71+.09*sin(2.*f)+.52*(1.-y)*(1.-y)+fork*(1.-y),
                      max(.18-y+fork, y-.98+.27*u*u));
        c = d > -.06 ? coal : d > -.15 ? orange : gold;
        if (u + fork < .23 && d < -.09) c = vec3(2.7,1.86,.6);
        a = cut(d);
        solid = .98;
    } else if (kind == 32) {            // daylight through a crack: broad, and gone before the floor
        float w = mix(.52, .34, y);
        float haze = .72 + .42*noise(vec2(x*2.2 + v_kind.y, y*.8 - u_time*.05));
        a = exp(-x*x/(w*w)) * haze * smoothstep(1., .72, abs(x));
        a *= smoothstep(.04, .42, y) * smoothstep(1., .55, y);
    } else if (kind == 33) {            // three threads of drips, y up, half width in metres in b
        for (int i = 0; i < 3; i++) {
            float n = hash(vec2(float(i)*7.3, v_kind.y));
            float line = abs(x - (n*1.5 - .75)) * v_kind.z;
            float fall = fract(y*1.3 + u_time*(.62 + .3*n) + n*5.);
            float drop = smoothstep(.0, .015, fall) * smoothstep(.13, .015, fall);
            a += smoothstep(.022, .006, line) * (.10 + drop);
        }
        a *= smoothstep(1., .8, y);
    } else if (kind == 34) {            // dust combed by the wind: long, thin, bending one way
        vec2 p = vec2(v_world.x, v_world.z);
        float along = dot(p, vec2(.81, -.58)), over = dot(p, vec2(.58, .81));
        over += .018*(along-388.)*(along-388.) + .7*noise(p*.12);
        float broad = noise(vec2(along*.10, over*1.5));
        float fine = noise(vec2(along*.22 + 40., over*4.6));
        a = smoothstep(.42, .72, broad*.62 + fine*.38);
        a *= .45 + .9*noise(p*.21 + 7.);
        a *= smoothstep(1., .68, r);
        solid = 1.;
    } else if (kind == 35) {            // a pool of daylight: no hot middle, no edge
        a = smoothstep(1., .1, r + .22*(noise(v_uv*2.3 + v_kind.y) - .5));
    }
    a *= v_color.w;
    o_color = vec4(c * a, a * solid);
}
