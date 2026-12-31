import * as THREE from 'three';

const VERTEX = `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// Screen position to camera picture and person mask. Both are stored with the top row first.
const PICTURE = `
uniform sampler2D uFrame;
uniform vec4 uCover;   // scale x, scale y, offset x, offset y
uniform float uMirror;
vec2 frameUv(vec2 s) {
  vec2 p = vec2(uMirror > 0.5 ? 1.0 - s.x : s.x, 1.0 - s.y);
  return (p - uCover.zw) / uCover.xy;
}
vec3 frameAt(vec2 s) { return texture2D(uFrame, frameUv(s)).rgb; }`;

const PARTS = 10;

/**
 * The cut-out can be a few pictures old. The body has moved since, so every pixel looks up its label where
 * that part of the body was then. Parts are lines with a thickness: trunk, head, then the arms, then thighs.
 */
const CARRY = `
uniform vec4 uNow[${PARTS}];
uniform vec4 uThen[${PARTS}];
uniform float uThick[${PARTS}];
uniform float uPicture; // width over height of the camera picture
uniform float uCarry;
float reach(vec2 p, vec4 part) {
  vec2 d = part.zw - part.xy;
  return length(p - part.xy - d * clamp(dot(p - part.xy, d) / max(dot(d, d), 1e-6), 0.0, 1.0));
}
/** Where this place was, in picture coordinates, and how sure it is that something else covered it then. */
vec3 carry(vec2 f) {
  if (uCarry < 0.5) return vec3(f, 0.0);
  vec2 p = vec2(f.x * uPicture, f.y);
  vec2 sum = vec2(0.0);
  float total = 1e-6;
  for (int k = 0; k < ${PARTS}; k++) {
    if (uThick[k] <= 0.0) continue;
    vec2 d = uNow[k].zw - uNow[k].xy, e = uThen[k].zw - uThen[k].xy;
    float l = max(length(d), 1e-4), n = max(length(e), 1e-4);
    d /= l; e /= n;
    vec2 q = p - uNow[k].xy;
    float t = dot(q, d), side = dot(q, vec2(-d.y, d.x));
    float on = clamp(t, 0.0, l);
    vec2 was = uThen[k].xy + e * (on / l * n + t - on) + vec2(-e.y, e.x) * side;
    float r = reach(p, uNow[k]) / uThick[k];
    float w = 1.0 / (0.02 + r * r * r * r);
    if (k > 1 && k < 8) w *= 3.0;
    w *= w;
    sum += was * w;
    total += w;
  }
  vec2 was = sum / total;
  float before = 0.0, now = 0.0;
  for (int k = 2; k < 8; k++) {
    if (uThick[k] <= 0.0) continue;
    before = max(before, 1.0 - smoothstep(0.7, 1.1, reach(was, uThen[k]) / uThick[k]));
    now = max(now, 1.0 - smoothstep(0.9, 1.3, reach(p, uNow[k]) / uThick[k]));
  }
  return vec3(was.x / uPicture, was.y, clamp(before - now, 0.0, 1.0));
}
/** What is most likely where an arm has just moved away. */
vec4 uncovered(vec2 f) {
  vec2 p = vec2(f.x * uPicture, f.y);
  float head = 1.0 - smoothstep(0.6, 0.8, reach(p, uNow[1]) / uThick[1]);
  float trunk = 1.0 - smoothstep(0.75, 0.85, reach(p, uNow[0]) / uThick[0]);
  return vec4(0.0, 0.0, head * (1.0 - trunk), trunk);
}`;

/** Follows the picture's own edges, because the mask has only 256 pixels in each direction. */
const MASK = `
varying vec2 vUv;
${PICTURE}
${CARRY}
uniform sampler2D uMask;
uniform vec4 uCrop;
uniform vec2 uMaskStep; // one mask pixel on screen
uniform float uHasMask;
vec4 maskAt(vec2 f) {
  vec2 p = (f - uCrop.xy) / uCrop.zw;
  if (p.x < 0.0 || p.y < 0.0 || p.x > 1.0 || p.y > 1.0) return vec4(0.0);
  return texture2D(uMask, p);
}
void main() {
  if (uHasMask < 0.5) { gl_FragColor = vec4(0.0); return; }
  vec3 here = frameAt(vUv);
  vec4 sum = vec4(0.0);
  float total = 0.0;
  vec2 own = frameUv(vUv);
  vec3 was = carry(own);
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    vec2 d = vec2(float(x), float(y));
    vec2 p = vUv + d * uMaskStep * 0.9;
    vec3 c = frameAt(p) - here;
    float w = exp(-dot(d, d) * 0.3 - dot(c, c) * 90.0);
    sum += maskAt(frameUv(p) - own + was.xy) * w;
    total += w;
  }
  gl_FragColor = mix(smoothstep(vec4(0.28), vec4(0.72), sum / total), uncovered(own), was.z);
}`;

/** Remembers the room behind the person. Alpha says how well a spot is known. */
const PLATE = `
varying vec2 vUv;
${PICTURE}
${CARRY}
uniform sampler2D uMaskView;
uniform sampler2D uOld;
uniform vec2 uStep;
uniform float uHasMask;
void main() {
  vec4 old = texture2D(uOld, vUv);
  float person = uHasMask > 0.5 ? 0.0 : 1.0;
  for (int i = 0; i < 12; i++) {
    float a = float(i) * 0.5236;
    float r = i % 2 == 0 ? 5.0 : 10.0;
    vec4 m = texture2D(uMaskView, vUv + vec2(cos(a), sin(a)) * r * uStep);
    person = max(person, max(max(m.r, m.g), max(m.b, m.a)));
  }
  // An older cut-out can miss a fast arm, so nothing near the body counts as room.
  if (uCarry > 0.5) {
    vec2 f = frameUv(vUv);
    vec2 p = vec2(f.x * uPicture, f.y);
    for (int k = 0; k < 10; k++) if (uThick[k] > 0.0) person = max(person, 1.0 - smoothstep(1.2, 1.4, reach(p, uNow[k]) / uThick[k]));
  }
  float open = 1.0 - smoothstep(0.02, 0.2, person);
  float rate = open * (old.a < 0.5 ? 1.0 : 0.12);
  gl_FragColor = mix(old, vec4(frameAt(vUv), 1.0), rate);
}`;

const BLUR = `
varying vec2 vUv;
uniform sampler2D uInput;
uniform vec2 uReach;
void main() {
  vec4 sum = texture2D(uInput, vUv);
  float total = 1.0;
  for (int i = 0; i < 28; i++) {
    float r = sqrt((float(i) + 0.5) / 28.0);
    float a = float(i) * 2.39996;
    float w = 1.0 - r * 0.7;
    sum += texture2D(uInput, vUv + vec2(cos(a), sin(a)) * r * uReach) * w;
    total += w;
  }
  gl_FragColor = sum / total;
}`;

// Everything about the body that shaders need, in the same units as the 3D scene.
const BODY = `
uniform float uAspect;
uniform vec3 uArm[8];    // for each arm: shoulder, elbow, end of sleeve, wrist
uniform vec4 uHand[2];   // center, radius, known
uniform vec2 uSleeve;    // for each arm: does the sleeve end below the elbow
uniform vec4 uTorso;     // shoulder middle, down direction
uniform vec2 uTorsoSize; // shoulder width, distance from shoulders to hem
uniform float uTorsoDepth;
uniform float uLayer;
uniform vec4 uCovered;   // for each arm: does a real sleeve cover the upper arm, and the forearm
vec2 place(vec2 s) { return vec2((s.x - 0.5) * 2.0 * uAspect, (s.y - 0.5) * 2.0); }
float along(vec2 p, vec2 a, vec2 b) {
  vec2 d = b - a;
  return length(p - a - d * clamp(dot(p - a, d) / max(dot(d, d), 1e-6), 0.0, 1.0));
}
float inside(float distance, float radius) { return 1.0 - smoothstep(radius * 0.8, radius, distance); }
/** Bare arm and hand: the part of each arm that the garment leaves open. */
float openArm(vec2 p, float wide) {
  float found = 0.0;
  for (int k = 0; k < 2; k++) {
    vec2 elbow = uArm[k * 4 + 1].xy, end = uArm[k * 4 + 2].xy, wrist = uArm[k * 4 + 3].xy;
    float low = k == 0 ? uSleeve.x : uSleeve.y;
    float d = low > 0.5 ? along(p, end, wrist) : min(along(p, end, elbow), along(p, elbow, wrist));
    found = max(found, inside(d, uTorsoSize.x * 0.2 * wide));
    found = max(found, uHand[k].w * inside(distance(p, uHand[k].xy), uHand[k].z * wide));
  }
  return found;
}
/** The same, but only where the person's own sleeve covers the arm. Bare arms stay as they are. */
float coveredArm(vec2 p, float wide) {
  float found = 0.0;
  for (int k = 0; k < 2; k++) {
    vec2 elbow = uArm[k * 4 + 1].xy, end = uArm[k * 4 + 2].xy, wrist = uArm[k * 4 + 3].xy;
    float low = k == 0 ? uSleeve.x : uSleeve.y;
    vec2 real = k == 0 ? uCovered.xy : uCovered.zw;
    float r = uTorsoSize.x * 0.2 * wide;
    if (low < 0.5) found = max(found, real.x * inside(along(p, end, elbow), r));
    found = max(found, real.y * inside(along(p, low > 0.5 ? end : elbow, wrist), r));
    found = max(found, real.y * uHand[k].w * inside(distance(p, uHand[k].xy), uHand[k].z * wide));
  }
  return found;
}
/** Close to the bones of the arm, or to the wrist alone. */
float armCore(vec2 p) {
  return max(inside(min(along(p, uArm[0].xy, uArm[1].xy), along(p, uArm[1].xy, uArm[3].xy)), uTorsoSize.x * 0.045),
    inside(min(along(p, uArm[4].xy, uArm[5].xy), along(p, uArm[5].xy, uArm[7].xy)), uTorsoSize.x * 0.045));
}
float atWrist(vec2 p) {
  return max(uCovered.y * inside(along(p, mix(uArm[1].xy, uArm[3].xy, 0.7), uArm[3].xy), uTorsoSize.x * 0.13),
    uCovered.w * inside(along(p, mix(uArm[5].xy, uArm[7].xy, 0.7), uArm[7].xy), uTorsoSize.x * 0.13));
}
/** An arm that is nearer to the camera than the body, sleeve included. */
float nearArm(vec2 p) {
  float found = 0.0;
  for (int k = 0; k < 2; k++) {
    vec3 elbow = uArm[k * 4 + 1], end = uArm[k * 4 + 2], wrist = uArm[k * 4 + 3];
    float low = k == 0 ? uSleeve.x : uSleeve.y;
    float d = low > 0.5 ? along(p, end.xy, wrist.xy) : min(along(p, end.xy, elbow.xy), along(p, elbow.xy, wrist.xy));
    float ahead = smoothstep(0.1, 0.3, (max(elbow.z, wrist.z) - uTorsoDepth) / uTorsoSize.x);
    found = max(found, ahead * inside(d, uTorsoSize.x * 0.13));
  }
  return found;
}
/** Where the garment's own sleeves run. */
float sleeve(vec2 p) {
  float found = 0.0;
  for (int k = 0; k < 2; k++) {
    vec2 shoulder = uArm[k * 4].xy, elbow = uArm[k * 4 + 1].xy, end = uArm[k * 4 + 2].xy;
    float low = k == 0 ? uSleeve.x : uSleeve.y;
    float d = low > 0.5 ? min(along(p, shoulder, elbow), along(p, elbow, end)) : along(p, shoulder, end);
    found = max(found, inside(d, uTorsoSize.x * 0.36));
  }
  return found;
}
/** The forearm, where the garment's sleeve goes far beyond the elbow. */
float longSleeve(vec2 p) {
  float r = uTorsoSize.x * 0.3;
  vec2 reaches = step(uTorsoSize.x * 0.4, vec2(distance(uArm[1].xy, uArm[2].xy), distance(uArm[5].xy, uArm[6].xy)));
  return max(reaches.x * inside(along(p, uArm[1].xy, uArm[2].xy), r), reaches.y * inside(along(p, uArm[5].xy, uArm[6].xy), r));
}`;

/** Garment coverage, what is in front of it, and the brightness of the real clothes. */
const FIELDS = `
varying vec2 vUv;
${PICTURE}
${BODY}
uniform sampler2D uGarment;
uniform sampler2D uMaskView;
uniform float uHood;
void main() {
  vec4 m = texture2D(uMaskView, vUv);
  float cover = texture2D(uGarment, vUv).a;
  vec2 p = place(vUv);
  float front = max(max(m.g * openArm(p, 1.0), nearArm(p) * max(coveredArm(p, 1.0), uLayer) * m.a), (1.0 - uHood) * max(m.r, m.b));
  float light = dot(frameAt(vUv), vec3(0.299, 0.587, 0.114));
  gl_FragColor = vec4(cover, front, light * m.a, m.a);
}`;

/** The visible trousers. Blurred, they fill the place of a real sleeve that hung in front of them. */
const LEGS = `
varying vec2 vUv;
${PICTURE}
${BODY}
uniform sampler2D uMaskView;
uniform vec3 uColors[3];
uniform float uTopEnd;
void main() {
  vec3 c = frameAt(vUv);
  vec2 p = place(vUv);
  float below = step(uTopEnd, dot(p - uTorso.xy, uTorso.zw));
  float top = min(distance(c, uColors[0]), distance(c, uColors[1]));
  float on = texture2D(uMaskView, vUv).a * below * smoothstep(-0.02, 0.06, top - distance(c, uColors[2]));
  gl_FragColor = vec4(c, 1.0) * on;
}`;

const FINAL = `
varying vec2 vUv;
${PICTURE}
${BODY}
uniform sampler2D uGarment;
uniform sampler2D uMaskView;
uniform sampler2D uPlate;
uniform sampler2D uPlateNear;
uniform sampler2D uPlateFar;
uniform sampler2D uFields;
uniform sampler2D uFieldsFar;
uniform sampler2D uLight;
uniform sampler2D uLightWide;
uniform sampler2D uSkin;
uniform vec3 uColors[3]; // the real top in the middle and at the sides, and the trousers
uniform vec3 uTone; // the person's skin
uniform float uKnowsLegs;
uniform float uTopEnd; // where the real top ends, below the shoulders
uniform sampler2D uLegs;
uniform float uHood;
uniform float uOpen; // an open front shows the person's own shirt
uniform float uHasMask;
uniform float uTime;
uniform float uSide;
uniform vec2 uPixel; // one camera pixel on screen
vec3 room(vec2 s) {
  vec4 exact = texture2D(uPlate, s), near = texture2D(uPlateNear, s), far = texture2D(uPlateFar, s);
  vec3 wide = far.a > 0.01 ? far.rgb / far.a : frameAt(s);
  vec3 close = mix(wide, near.rgb / max(near.a, 0.01), smoothstep(0.02, 0.3, near.a));
  return mix(close, exact.rgb / max(exact.a, 0.01), smoothstep(0.5, 0.95, exact.a));
}
float skinAround; // skin here or right next to here
vec4 smoothMask(vec2 s) {
  vec4 m = texture2D(uMaskView, s);
  skinAround = m.g;
  // Growing over the room is harmless, because the same room is put back there.
  for (int i = 0; i < 12; i++) {
    float a = float(i) * 0.5236;
    vec4 next = texture2D(uMaskView, s + vec2(cos(a) / uAspect, sin(a)) * (i % 2 == 0 ? 0.004 : 0.008));
    m.a = max(m.a, next.a);
    skinAround = max(skinAround, next.g);
  }
  m.a *= 1.0 - max(m.r, max(m.g, m.b));
  return m;
}
/** Whether a color belongs to the real top rather than the trousers. */
float isTop(vec3 c) {
  float top = min(distance(c, uColors[0]), distance(c, uColors[1]));
  return smoothstep(-0.03, 0.05, distance(c, uColors[2]) - top);
}
float noise(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + uTime * 7.13) * 43758.5453); }
void main() {
  vec3 color = frameAt(vUv);
  // The camera is softer than a 3D render, so the garment is read through the same small blur.
  vec4 g = texture2D(uGarment, vUv) * 2.0;
  g += texture2D(uGarment, vUv + uPixel * vec2(0.6, 0.25)) + texture2D(uGarment, vUv - uPixel * vec2(0.6, 0.25));
  g += texture2D(uGarment, vUv + uPixel * vec2(-0.25, 0.6)) + texture2D(uGarment, vUv - uPixel * vec2(-0.25, 0.6));
  g /= 6.0;
  float a = clamp(g.a, 0.0, 1.0);
  vec3 cloth = a > 0.001 ? g.rgb / a : vec3(0.0);
  #ifdef TONE_MAPPING
    cloth = toneMapping(cloth);
  #endif
  cloth = linearToOutputTexel(vec4(cloth, 1.0)).rgb;
  vec4 f = texture2D(uFields, vUv), wide = texture2D(uFieldsFar, vUv);

  if (uHasMask > 0.5) {
    vec4 m = smoothMask(vUv);
    vec2 p = place(vUv);
    // Real cuffs next to skin often count as skin, so their color decides.
    float top = min(distance(color, uColors[0]), distance(color, uColors[1]));
    float cuff = (1.0 - smoothstep(-0.05, 0.05, top - distance(color, uTone))) * smoothstep(0.15, 0.3, distance(uColors[0], uTone)) * atWrist(p);
    // A vest is worn over the person's own top, which then stays as it is.
    cuff *= 1.0 - uLayer;
    m.a = max(m.a, m.g * cuff);
    m.g *= 1.0 - cuff;
    float bare = openArm(p, 1.0);
    float front = max(m.g * bare, (1.0 - uHood) * max(m.r, m.b));
    // Only a real sleeve is replaced by a bare arm, so none can appear in front of the room.
    vec4 arm = texture2D(uSkin, vUv) * m.a;
    float drawn = coveredArm(p, 1.0);
    front = max(front, nearArm(p) * mix(drawn * arm.a, m.a, uLayer));
    a *= 1.0 - front;

    // Real clothes that stick out around the garment give way to the room behind them.
    float down = dot(p - uTorso.xy, uTorso.zw);
    float torso = (1.0 - smoothstep(uTorsoSize.y - uTorsoSize.x * 0.1, uTorsoSize.y - uTorsoSize.x * 0.02, down))
      * smoothstep(-0.42, -0.34, down / uTorsoSize.x) // a real collar or hood, but never the head
      * inside(abs(dot(p - uTorso.xy, vec2(-uTorso.w, uTorso.z))), uTorsoSize.x * 1.15);
    float near = smoothstep(0.004, 0.05, max(f.r, wide.r * 1.5));
    // Never cut a hole into an arm: where no bare arm can be drawn, the real sleeve stays.
    float gone = coveredArm(p, 1.6) * (1.0 - smoothstep(0.9, 1.0, f.r)) * (1.0 - armCore(p) * (1.0 - clamp(arm.a, 0.0, 1.0)));
    float extra = m.a * max(near * max(torso, sleeve(p)) * (1.0 - bare), gone);
    // A bare arm cannot show next to a long sleeve that covers it.
    extra = max(extra, smoothstep(0.1, 0.5, skinAround) * longSleeve(p) * (1.0 - bare));
    float below = uKnowsLegs * smoothstep(-0.03, 0.0, down - uTopEnd);
    extra *= mix(1.0, isTop(color), below);
    vec4 legs = texture2D(uLegs, vUv);
    vec3 behind = mix(room(vUv), legs.rgb / max(legs.a, 0.01), smoothstep(0.05, 0.2, legs.a) * uKnowsLegs);
    // Behind an open front the real top stays, as if the garment was put on over it.
    float middle = abs(dot(p - uTorso.xy, vec2(-uTorso.w, uTorso.z)));
    extra *= 1.0 - uOpen * inside(middle, uTorsoSize.x * 0.5) * (1.0 - smoothstep(-0.1, 0.0, (down - uTorsoSize.y) / uTorsoSize.x)) * (1.0 - bare);
    // A longer real top under the hem is replaced by the trousers that begin below it.
    float hem = uKnowsLegs * smoothstep(-0.14, -0.08, (down - uTorsoSize.y) / uTorsoSize.x) * (1.0 - smoothstep(0.02, 0.05, (down - uTopEnd) / uTorsoSize.x));
    if (hem > 0.0) {
      vec2 q = vUv + uTorso.zw / vec2(uAspect, 1.0) * 0.5 * (max(uTopEnd - down, 0.0) * 0.6 + uTorsoSize.x * 0.07);
      vec4 there = texture2D(uMaskView, q);
      // A hand or a hanging sleeve below hides the trousers, so their average color stands in.
      float hidden = max(there.g, smoothstep(0.7, 1.0, isTop(frameAt(q))) * smoothstep(0.2, 0.6, openArm(place(q), 1.2)));
      vec3 average = mix(uColors[2], legs.rgb / max(legs.a, 0.01), smoothstep(0.05, 0.2, legs.a));
      vec3 trousers = mix(frameAt(q), average, hidden);
      // Between the hips there are always trousers, never the room.
      float hips = inside(middle, uTorsoSize.x * 0.46);
      behind = mix(behind, trousers, min(hem * 8.0, 1.0) * max(max(there.a, there.g) * mix(1.0, smoothstep(0.05, 0.2, legs.a), hidden), hips));
      extra = max(extra, m.a * hem);
    }
    extra *= 1.0 - uLayer;
    color = mix(color, behind, extra);

    // Where the real top covers more than the garment does, the body is drawn in the person's skin tone.
    float chest = max(drawn, (1.0 - uOpen) * (1.0 - bare) * inside(middle, uTorsoSize.x * 0.65) * (1.0 - smoothstep(-0.25, -0.15, (down - uTorsoSize.y) / uTorsoSize.x)));
    if (arm.a > 0.001 && uLayer < 0.5) {
      vec3 skin = arm.rgb / arm.a;
      #ifdef TONE_MAPPING
        skin = toneMapping(skin);
      #endif
      color = mix(color, linearToOutputTexel(vec4(skin, 1.0)).rgb, clamp(arm.a, 0.0, 1.0) * chest * (1.0 - max(m.r, max(m.g, m.b))));
    }

    // The garment darkens skin and trousers right next to it.
    vec2 shift = vec2(uSide * 0.35, 1.0) * uTorsoSize.x * 0.05 / vec2(uAspect, 1.0) * 0.5;
    float shade = texture2D(uFields, vUv + shift).r * max(max(m.g, m.b), max(m.a, arm.a)) * (1.0 - front);
    color *= 1.0 - 0.42 * smoothstep(0.05, 0.8, shade);

    // Light and shadow on the real clothes carry over to the garment.
    vec4 l = texture2D(uLight, vUv), w = texture2D(uLightWide, vUv);
    float lit = pow(clamp((l.b / max(l.a, 0.02)) / max(w.b / max(w.a, 0.02), 0.02), 0.55, 1.2), 0.32);
    cloth *= mix(1.0, lit, smoothstep(0.15, 0.6, l.a));
    float touch = texture2D(uFields, vUv + shift * 1.2).g;
    cloth *= 1.0 - 0.38 * smoothstep(0.05, 0.75, touch);
  }
  cloth += (noise(gl_FragCoord.xy) - 0.5) * 0.022;
  gl_FragColor = vec4(mix(color, cloth, a), 1.0);
}`;

const target = (options = {}) => new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false, ...options });

/** Builds one picture from the tracked camera frame, the person mask and the 3D garment. */
export class Compositor {
  constructor(renderer) {
    this.renderer = renderer;
    this.screen = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.screen.frustumCulled = false;
    this.scene = new THREE.Scene().add(this.screen);
    this.camera = new THREE.Camera();
    this.garment = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
    this.mask = target();
    this.plates = [target({ type: THREE.HalfFloatType }), target({ type: THREE.HalfFloatType })];
    this.plateNear = target({ type: THREE.HalfFloatType });
    this.plateFar = target({ type: THREE.HalfFloatType });
    this.fieldsRaw = target({ type: THREE.HalfFloatType });
    this.fields = target({ type: THREE.HalfFloatType });
    this.fieldsFar = target({ type: THREE.HalfFloatType });
    this.light = target({ type: THREE.HalfFloatType });
    this.lightWide = target({ type: THREE.HalfFloatType });
    this.legsRaw = target({ type: THREE.HalfFloatType });
    this.legs = target({ type: THREE.HalfFloatType });
    this.skin = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
    this.frame = new THREE.Texture();
    Object.assign(this.frame, { flipY: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.maskMap = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    this.maskMap.minFilter = this.maskMap.magFilter = THREE.LinearFilter;

    const shared = this.shared = {
      uFrame: { value: this.frame }, uCover: { value: new THREE.Vector4(1, 1, 0, 0) }, uMirror: { value: 1 }, uHasMask: { value: 0 },
      uAspect: { value: 1 }, uArm: { value: Array.from({ length: 8 }, () => new THREE.Vector3()) },
      uHand: { value: [new THREE.Vector4(), new THREE.Vector4()] }, uSleeve: { value: new THREE.Vector2() },
      uTorsoDepth: { value: 0 }, uLayer: { value: 0 }, uCovered: { value: new THREE.Vector4() }, uTorso: { value: new THREE.Vector4(0, 0, 0, -1) }, uTorsoSize: { value: new THREE.Vector2(1, 1) }, uHood: { value: 0 },
      uNow: { value: Array.from({ length: PARTS }, () => new THREE.Vector4()) }, uThen: { value: Array.from({ length: PARTS }, () => new THREE.Vector4()) },
      uThick: { value: new Array(PARTS).fill(0) }, uPicture: { value: 1 }, uCarry: { value: 0 },
      uMaskView: { value: this.mask.texture }, uGarment: { value: this.garment.texture },
      uColors: { value: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] }, uTopEnd: { value: 0 },
    };
    const pass = (fragmentShader, uniforms, toneMapped = false) => new THREE.ShaderMaterial({
      vertexShader: VERTEX, fragmentShader, uniforms: { ...shared, ...uniforms }, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped,
    });
    this.passes = {
      mask: pass(MASK, { uMask: { value: this.maskMap }, uCrop: { value: new THREE.Vector4(0, 0, 1, 1) }, uMaskStep: { value: new THREE.Vector2() } }),
      plate: pass(PLATE, { uOld: { value: null }, uStep: { value: new THREE.Vector2() } }),
      blur: pass(BLUR, { uInput: { value: null }, uReach: { value: new THREE.Vector2() } }),
      fields: pass(FIELDS, {}),
      legs: pass(LEGS, {}),
      final: pass(FINAL, {
        uPlate: { value: null }, uPlateNear: { value: this.plateNear.texture }, uPlateFar: { value: this.plateFar.texture },
        uFields: { value: this.fields.texture }, uFieldsFar: { value: this.fieldsFar.texture },
        uLight: { value: this.light.texture }, uLightWide: { value: this.lightWide.texture }, uSkin: { value: this.skin.texture }, uLegs: { value: this.legs.texture },
        uTone: { value: new THREE.Vector3(0.8, 0.65, 0.55) }, uKnowsLegs: { value: 0 },
        uOpen: { value: 0 }, uTime: { value: 0 }, uSide: { value: 0 }, uPixel: { value: new THREE.Vector2() },
      }, true),
    };
    this.size = new THREE.Vector2();
    this.forgotten = true;
    this.shown = null;
  }

  /** Forgets the remembered room, after a camera change or a flip. */
  forgetRoom() {
    this.forgotten = true;
  }

  _resize() {
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    if (size.equals(this.size)) return;
    this.size.copy(size);
    const scaled = (item, height) => {
      const h = Math.max(2, Math.min(height, size.y));
      item.setSize(Math.max(2, Math.round(size.x * h / size.y)), Math.round(h));
    };
    scaled(this.garment, 720);
    scaled(this.mask, 540);
    for (const plate of this.plates) scaled(plate, 540);
    scaled(this.plateNear, 135);
    scaled(this.plateFar, 68);
    for (const item of [this.fieldsRaw, this.fields, this.legsRaw, this.legs]) scaled(item, 180);
    scaled(this.fieldsFar, 90);
    scaled(this.light, 90);
    scaled(this.lightWide, 45);
    scaled(this.skin, 540);
    this.forgotten = true;
  }

  _run(material, output) {
    this.screen.material = material;
    this.renderer.setRenderTarget(output);
    this.renderer.render(this.scene, this.camera);
  }

  _blur(input, output, reach) {
    const { blur } = this.passes;
    blur.uniforms.uInput.value = input.texture;
    blur.uniforms.uReach.value.set(reach / this.shared.uAspect.value, reach);
    this._run(blur, output);
  }

  /** Where each part of the body is now, and where it was in the picture that the cut-out was made from. */
  _setParts(now, { pose: then, aspect }) {
    const { uNow, uThen, uThick, uPicture, uCarry } = this.shared;
    uPicture.value = aspect;
    uCarry.value = then && now !== then ? 1 : 0;
    if (!uCarry.value) return;
    const middle = (pose, a, b) => [((pose[a].x + pose[b].x) / 2) * aspect, (pose[a].y + pose[b].y) / 2];
    const one = (pose, a) => [pose[a].x * aspect, pose[a].y];
    const [top, hip] = [middle(now, 11, 12), middle(now, 23, 24)];
    const size = Math.max(Math.hypot((now[11].x - now[12].x) * aspect, now[11].y - now[12].y), Math.hypot(top[0] - hip[0], top[1] - hip[1]) * 0.6);
    const parts = [
      [0.55, [11, 12, 23, 24], (pose) => [middle(pose, 11, 12), middle(pose, 23, 24)]],
      [0.4, [7, 8, 11, 12], (pose) => [middle(pose, 7, 8), middle(pose, 11, 12)]],
      ...[[11, 13], [12, 14]].map(([a, b]) => [0.22, [a, b], (pose) => [one(pose, a), one(pose, b)]]),
      ...[[13, 15], [14, 16]].map(([a, b]) => [0.19, [a, b], (pose) => [one(pose, a), one(pose, b)]]),
      ...[[15, 17, 19], [16, 18, 20]].map(([a, b, c]) => [0.22, [a], (pose) => {
        const [wrist, knuckles] = [one(pose, a), middle(pose, b, c)];
        return [wrist, knuckles.map((value, i) => value + (value - wrist[i]) * 0.6)];
      }]),
      ...[[23, 25], [24, 26]].map(([a, b]) => [0.3, [a, b], (pose) => [one(pose, a), one(pose, b)]]),
    ];
    parts.forEach(([thick, points, line], k) => {
      const known = points.every((i) => [now, then].every((pose) => (pose[i].visibility ?? 1) > 0.3));
      uThick.value[k] = known || k === 0 ? thick * size : 0;
      uNow.value[k].fromArray(line(now).flat());
      uThen.value[k].fromArray(line(then).flat());
    });
  }

  _setColors({ skin, middle, sides, legs, end }, height) {
    const { uColors, uKnowsLegs, uTopEnd, uTone } = this.passes.final.uniforms;
    const top = middle ?? sides;
    uKnowsLegs.value = top && legs ? 1 : 0;
    if (!end) uKnowsLegs.value = 0;
    // Smoothed, so the edge does not flicker from picture to picture.
    else uTopEnd.value += (end * height * 2 - uTopEnd.value) * (uTopEnd.value ? 0.3 : 1);
    if (top) [top, sides ?? top, legs ?? top].forEach((color, i) => uColors.value[i].fromArray(color));
    if (skin) {
      this.skinTone ??= skin.slice();
      this.skinTone = this.skinTone.map((value, i) => value + (skin[i] - value) * 0.1);
      uTone.value.fromArray(this.skinTone);
    }
  }

  /** Whether each arm has a real sleeve. It takes a few pictures to change, so it cannot flicker.
   * A T-shirt covers only a part of the upper arm, and that part counts. */
  _setSleeves(sleeves, mirrored) {
    const { uCovered } = this.shared;
    this.covered ??= [null, null, null, null];
    // The first arm in the scene is the one at the right of the screen.
    (mirrored ? [sleeves[1], sleeves[0]] : sleeves).flat().forEach((value, i) => {
      if (value !== null) this.covered[i] = this.covered[i] === null ? value : this.covered[i] + (value - this.covered[i]) * 0.2;
      uCovered.value.setComponent(i, THREE.MathUtils.smoothstep(this.covered[i] ?? 0, ...(i % 2 ? [0.45, 0.65] : [0.2, 0.3])));
    });
  }

  /** Describes the worn garment in screen terms, see RealGarment.outline. */
  _setBody(outline) {
    const { uArm, uHand, uSleeve, uTorso, uTorsoSize, uHood } = this.shared;
    outline.arms.forEach((arm, k) => {
      [arm.shoulder, arm.elbow, arm.end, arm.wrist].forEach((point, i) => uArm.value[k * 4 + i].copy(point));
      uHand.value[k].set(arm.hand.x, arm.hand.y, arm.handRadius, 1);
      uSleeve.value.setComponent(k, arm.low ? 1 : 0);
    });
    uTorso.value.set(outline.top.x, outline.top.y, outline.down.x, outline.down.y);
    this.shared.uTorsoDepth.value = outline.top.z;
    uTorsoSize.value.set(outline.width, outline.length);
    uHood.value = outline.hood ? 1 : 0;
    this.shared.uLayer.value = outline.layer ? 1 : 0;
    this.passes.final.uniforms.uOpen.value = outline.open ? 1 : 0;
  }

  /** `view` is the tracked picture with its mask, `cover` how the picture fills the screen. */
  render(view, { scene, camera, outline, arms, aspect, mirrored, cover, side }) {
    const { renderer, shared, passes } = this;
    this._resize();
    const fresh = this.shown !== view;
    this.shown = view;
    if (fresh) {
      const { image, mask } = view;
      if (this.frame.image?.width !== image.width || this.frame.image?.height !== image.height) this.frame.dispose();
      this.frame.image = image;
      this.frame.needsUpdate = true;
      if (mask) {
        this._setParts(view.pose, mask);
      }
      if (mask && mask !== this.shownMask) {
        this.shownMask = mask;
        if (this.maskMap.image.width !== mask.size) this.maskMap.dispose();
        this.maskMap.image = { data: mask.data, width: mask.size, height: mask.size };
        this.maskMap.needsUpdate = true;
        passes.mask.uniforms.uCrop.value.fromArray(mask.crop);
        this._setColors(mask.colors, cover[1]);
        this._setSleeves(mask.sleeves, mirrored);
      }
    }
    shared.uCover.value.fromArray(cover);
    if (shared.uMirror.value !== Number(mirrored)) {
      this.forgotten = true;
      this.covered = null;
    }
    shared.uMirror.value = Number(mirrored);
    shared.uAspect.value = aspect;
    shared.uHasMask.value = view.mask && outline ? 1 : 0;
    if (outline) this._setBody(outline);

    const autoClear = renderer.autoClear;
    renderer.autoClear = true;
    const clear = renderer.getClearAlpha();
    renderer.setClearAlpha(0);
    if (this.forgotten) {
      for (const plate of this.plates) { renderer.setRenderTarget(plate); renderer.clear(); }
      this.forgotten = false;
    }
    if (fresh && view.mask) {
      const [, , w, h] = view.mask.crop;
      passes.mask.uniforms.uMaskStep.value.set((w * cover[0]) / view.mask.size, (h * cover[1]) / view.mask.size);
      this._run(passes.mask, this.mask);
      const [old, next] = this.plates;
      passes.plate.uniforms.uOld.value = old.texture;
      passes.plate.uniforms.uStep.value.set(1 / next.width, 1 / next.height);
      this._run(passes.plate, next);
      this.plates.reverse();
      this._blur(this.plates[0], this.plateNear, 0.05);
      this._blur(this.plateNear, this.plateFar, 0.22);
    }
    renderer.setRenderTarget(this.garment);
    renderer.render(scene, camera);
    if (shared.uHasMask.value) {
      const width = outline.width / 2;
      this._run(passes.fields, this.fieldsRaw);
      this._blur(this.fieldsRaw, this.fields, width * 0.13);
      this._blur(this.fields, this.fieldsFar, width * 0.6);
      this._blur(this.fields, this.light, width * 0.55);
      this._run(passes.legs, this.legsRaw);
      this._blur(this.legsRaw, this.legs, width * 0.4);
      this._blur(this.light, this.lightWide, width * 1.6);
      renderer.setRenderTarget(this.skin);
      renderer.clear();
      // The shadows of this picture are already known.
      renderer.shadowMap.autoUpdate = false;
      if (arms && this.skinTone) arms(this.skinTone, () => renderer.render(scene, camera));
      renderer.shadowMap.autoUpdate = true;
    }
    renderer.setClearAlpha(clear);
    const { uniforms } = passes.final;
    uniforms.uPlate.value = this.plates[0].texture;
    uniforms.uTime.value = (uniforms.uTime.value + 0.37) % 10;
    uniforms.uSide.value = side;
    uniforms.uPixel.value.set(cover[0] / view.image.width, cover[1] / view.image.height);
    this._run(passes.final, null);
    renderer.autoClear = autoClear;
  }

  dispose() {
    for (const item of [this.garment, this.mask, ...this.plates, this.plateNear, this.plateFar, this.fieldsRaw, this.fields, this.fieldsFar, this.light, this.lightWide, this.skin, this.legsRaw, this.legs]) item.dispose();
    for (const material of Object.values(this.passes)) material.dispose();
    this.frame.dispose();
    this.maskMap.dispose();
    this.screen.geometry.dispose();
  }
}
