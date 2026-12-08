/**
 * One instanced program for both quality modes. Each instance is one toolpath segment
 * (start, end + metadata); the base geometry is either a 2-vertex line (fast) or a small
 * prism (detailed). Visibility (layer range, features, travel), colouring and playback are
 * uniforms, so scrubbing and toggling never rebuild or re-upload geometry.
 *
 * Printer coordinates (X right, Y back, Z up) map to world as (X, Z, −Y).
 * Written in GLSL ES 1.0 style; three.js compiles it as GLSL ES 3.0 on WebGL2, so integer
 * bit operations are available.
 */
export const FEATURE_SLOTS = 20;

const common = /* glsl */ `
  attribute vec3 iStart;
  attribute vec3 iEnd;
  attribute float iFeature;
  attribute float iTool;
  attribute float iSpeed;
  attribute float iFlow;
  attribute float iLayer;
  attribute float iSeq;
  attribute float iT0;
  attribute float iT1;

  uniform int uMode;            // 0 material, 1 feature, 2 speed, 3 layer, 4 flow, 5 layer height, 6 filament
  uniform sampler2D uHeightTex;
  uniform vec2 uHeightTexSize;
  uniform sampler2D uFilamentTex;   // v2.7.1: each layer's filament colour (index → texel)
  uniform vec3 uToolColors[16];     // v2.7.2: each tool's material colour
  uniform vec2 uFilamentTexSize;
  uniform vec3 uMaterial;
  uniform vec3 uFeatureColors[${FEATURE_SLOTS}];
  uniform int uFeatureMask;
  uniform float uLayerMin;
  uniform float uLayerMax;
  uniform float uLayerCount;
  uniform vec2 uSpeedRange;     // mm/s
  uniform vec2 uFlowRange;      // mm filament per mm path
  uniform int uPlayMode;        // 0 off, 1 sequence, 2 time
  uniform float uPlay;
  uniform float uDimBelow;      // layers below the top visible one are dimmed by this factor
  uniform bool uTravel;
  uniform vec3 uTravelColor;

  varying vec3 vColor;

  vec3 ramp(float t) {
    // Perceptually ordered 5-stop ramp (deep blue → teal → green → amber → red).
    t = clamp(t, 0.0, 1.0);
    vec3 c0 = vec3(0.16, 0.19, 0.55);
    vec3 c1 = vec3(0.10, 0.55, 0.70);
    vec3 c2 = vec3(0.30, 0.74, 0.35);
    vec3 c3 = vec3(0.98, 0.72, 0.14);
    vec3 c4 = vec3(0.89, 0.18, 0.15);
    if (t < 0.25) return mix(c0, c1, t / 0.25);
    if (t < 0.5) return mix(c1, c2, (t - 0.25) / 0.25);
    if (t < 0.75) return mix(c2, c3, (t - 0.5) / 0.25);
    return mix(c3, c4, (t - 0.75) / 0.25);
  }

  vec3 baseColor() {
    if (uTravel) return uTravelColor;
    if (uMode == 1) {
      int f = int(iFeature + 0.5);
      for (int k = 0; k < ${FEATURE_SLOTS}; k++) if (k == f) return uFeatureColors[k];
      return uFeatureColors[0];
    }
    if (uMode == 2) return ramp((iSpeed * 0.1 - uSpeedRange.x) / max(uSpeedRange.y - uSpeedRange.x, 1e-3));
    if (uMode == 3) return ramp(iLayer / max(uLayerCount - 1.0, 1.0));
    if (uMode == 4) return ramp((iFlow * 1e-5 - uFlowRange.x) / max(uFlowRange.y - uFlowRange.x, 1e-6));
    if (uMode == 5) {
      float i = floor(iLayer + 0.5);
      vec2 uv = vec2((mod(i, uHeightTexSize.x) + 0.5) / uHeightTexSize.x, (floor(i / uHeightTexSize.x) + 0.5) / uHeightTexSize.y);
      return ramp(texture2D(uHeightTex, uv).r);
    }
    if (uMode == 7) {
      int t = int(iTool + 0.5);
      for (int k = 0; k < 16; k++) if (k == t) return uToolColors[k];
      return uToolColors[0];
    }
    if (uMode == 6) {
      float i = floor(iLayer + 0.5);
      vec2 uv = vec2((mod(i, uFilamentTexSize.x) + 0.5) / uFilamentTexSize.x, (floor(i / uFilamentTexSize.x) + 0.5) / uFilamentTexSize.y);
      return texture2D(uFilamentTex, uv).rgb;
    }
    return uMaterial;
  }

  // Returns false if the instance is hidden. Adjusts the end point for partial playback.
  bool visible(inout vec3 a, inout vec3 b) {
    if (iLayer < uLayerMin - 0.5 || iLayer > uLayerMax + 0.5) return false;
    if (!uTravel) {
      int f = int(iFeature + 0.5);
      if (((uFeatureMask >> f) & 1) == 0) return false;
    }
    if (uPlayMode == 1 && iSeq > uPlay) return false;
    if (uPlayMode == 2) {
      if (iT0 >= uPlay) return false;
      if (iT1 > uPlay) b = mix(a, b, clamp((uPlay - iT0) / max(iT1 - iT0, 1e-6), 0.0, 1.0));
    }
    return true;
  }

  vec3 toWorld(vec3 p) { return vec3(p.x, p.z, -p.y); }

  float dim() {
    if (uDimBelow <= 0.0 || iLayer >= uLayerMax - 0.5) return 1.0;
    return 1.0 - uDimBelow;
  }
`;

export const LINE_VERTEX = /* glsl */ `
  ${common}
  void main() {
    vec3 a = iStart;
    vec3 b = iEnd;
    if (!visible(a, b)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vColor = vec3(0.0); return; }
    vec3 p = toWorld(mix(a, b, position.x));
    // Material view: alternate layers slightly so walls read as stacked lines.
    float shade = uMode == 0 && !uTravel ? (mod(iLayer, 2.0) < 1.0 ? 1.0 : 0.9) : 1.0;
    vColor = baseColor() * shade * dim();
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;

export const LINE_FRAGMENT = /* glsl */ `
  varying vec3 vColor;
  uniform float uOpacity;
  void main() { gl_FragColor = vec4(vColor, uOpacity); }
`;

/**
 * Detailed mode: each instance expands a unit prism (x along the segment, y across, z
 * vertical in [-1, 0]) to the extrusion's width and layer height. Width comes from the
 * extrusion per mm (volume conservation), clamped around the nozzle size — a visual
 * approximation, not a measured bead width.
 */
export const PRISM_VERTEX = /* glsl */ `
  ${common}
  uniform float uLayerHeight;
  uniform float uFilamentArea;
  uniform float uNozzle;
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    vec3 a = iStart;
    vec3 b = iEnd;
    if (!visible(a, b)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vColor = vec3(0.0); vNormal = vec3(0.0, 1.0, 0.0); vView = vec3(0.0, 0.0, 1.0); return; }
    vec3 wa = toWorld(a);
    vec3 wb = toWorld(b);
    vec3 d = wb - wa;
    float len = length(d);
    vec3 dir = len > 1e-6 ? d / len : vec3(1.0, 0.0, 0.0);
    vec3 up = vec3(0.0, 1.0, 0.0);
    // Right-handed frame (dir, side, vup) matching the base box's (x, y, z), so triangle
    // winding — and therefore back-face culling — stays correct.
    vec3 side = cross(up, dir);
    side = length(side) < 1e-4 ? vec3(0.0, 0.0, 1.0) : normalize(side);
    vec3 vup = normalize(cross(dir, side));
    float h = uLayerHeight;
    float w = clamp(iFlow * 1e-5 * uFilamentArea / max(h, 0.01), uNozzle * 0.6, uNozzle * 2.0);
    // Round the ends a little by extending half a width (hides joints between segments).
    vec3 p = wa - dir * (w * 0.5) + dir * (len + w) * position.x + side * w * position.y + vup * h * position.z;
    vNormal = normalize(normalMatrix * (side * normal.y + vup * normal.z + dir * normal.x));
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vView = normalize(-mv.xyz);
    vColor = baseColor() * dim();
    gl_Position = projectionMatrix * mv;
  }
`;

export const PRISM_FRAGMENT = /* glsl */ `
  varying vec3 vColor;
  varying vec3 vNormal;
  varying vec3 vView;
  uniform float uOpacity;
  void main() {
    vec3 n = normalize(vNormal);
    vec3 l = normalize(vec3(0.35, 0.9, 0.45));
    float diff = max(dot(n, l), 0.0);
    float head = max(dot(n, normalize(vView)), 0.0);
    float spec = pow(max(dot(reflect(-l, n), normalize(vView)), 0.0), 24.0) * 0.18;
    vec3 c = vColor * (0.38 + 0.42 * diff + 0.28 * head) + spec;
    gl_FragColor = vec4(c, uOpacity);
  }
`;
