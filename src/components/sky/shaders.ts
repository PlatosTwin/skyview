export const STAR_VERTEX_SHADER = /* glsl */ `
  attribute float mag;
  attribute vec3 starColor;
  attribute float highlight; // -1 = unselected, else index into palette[]
  attribute float focus; // 1 = this is the URL-focused star, else 0

  uniform float uMode; // 0 = linear, 1 = log
  uniform float uLinearK;
  uniform float uLogK;
  uniform float uDpr;
  uniform float uSizeFloor;
  uniform float uSizeScale;
  uniform float uSizeMax;
  uniform vec3 palette[8];
  uniform float uDimming; // 1 = a selection is active, 0 = none
  uniform float uDimAlpha;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vFocus;

  void main() {
    vec3 p = position;
    float r = length(p);
    float rp;
    if (uMode < 0.5) {
      rp = r * uLinearK;
    } else {
      rp = log(1.0 + max(r, 0.0)) / log(10.0) * uLogK;
    }
    float k = r > 1e-6 ? (rp / r) : 0.0;
    vec3 projected = p * k;

    vec4 mvPosition = modelViewMatrix * vec4(projected, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    float brightness = pow(2.512, -mag);
    float size = uSizeFloor + uSizeScale * sqrt(max(brightness, 0.0));
    size = min(size, uSizeMax);
    // perspective attenuation, dpr-aware
    gl_PointSize = size * uDpr * (300.0 / -mvPosition.z);

    if (highlight >= -0.5) {
      int idx = int(highlight + 0.5);
      vColor = palette[idx];
      vAlpha = 1.0;
    } else {
      vColor = starColor;
      vAlpha = mix(1.0, uDimAlpha, uDimming);
    }

    vFocus = focus;
    if (focus > 0.5) {
      gl_PointSize = max(gl_PointSize, 10.0 * uDpr);
      vAlpha = 1.0;
    }
  }
`;

/**
 * Model-haze point cloud: a random sample from the Milky Way density model
 * (disk/bulge/halo/LMC/SMC), rendered as tiny, low-alpha, desaturated points
 * so the eye reads it as background structure rather than as real stars.
 * Shares the star shader's radial projection uniforms so both layers always
 * agree on where "distance r" lands in scene space, in either scale mode.
 *
 * `bright` is a per-point multiplier on top of the shared `uAlpha`, derived
 * from the point's component id (see modelHaze.ts's COMPONENT_BRIGHTNESS):
 * the sampler's radial reweighting (see docs/census-model.md) deliberately
 * flattens point *count* with distance so the outer rings aren't empty, but
 * that same reweighting also flattens the visual contrast between genuinely
 * dense structure (the bulge, a ~2x10^10-star concentration a few thousand
 * ly across) and genuinely sparse structure (the halo, spread thin over a
 * ~100,000 ly shell) when every point draws at the same brightness. Without
 * this, the bulge and the halo end up looking like the same uniform fog even
 * though their underlying densities differ by orders of magnitude — this
 * multiplier restores that visual contrast without touching where any point
 * is placed.
 */
export const HAZE_VERTEX_SHADER = /* glsl */ `
  attribute vec3 tint;
  attribute float bright;

  uniform float uMode; // 0 = linear, 1 = log
  uniform float uLinearK;
  uniform float uLogK;
  uniform float uDpr;
  uniform float uPointPx;

  varying vec3 vTint;
  varying float vBright;

  void main() {
    vec3 p = position;
    float r = length(p);
    float rp;
    if (uMode < 0.5) {
      rp = r * uLinearK;
    } else {
      rp = log(1.0 + max(r, 0.0)) / log(10.0) * uLogK;
    }
    float k = r > 1e-6 ? (rp / r) : 0.0;
    vec3 projected = p * k;

    vec4 mvPosition = modelViewMatrix * vec4(projected, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    gl_PointSize = uPointPx * uDpr * mix(1.0, sqrt(max(bright, 0.0)), 0.5);
    vTint = tint;
    vBright = bright;
  }
`;

export const HAZE_FRAGMENT_SHADER = /* glsl */ `
  varying vec3 vTint;
  varying float vBright;
  uniform float uAlpha;

  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float d = length(uv);
    if (d > 0.5) discard;
    float soft = smoothstep(0.5, 0.05, d);
    float alpha = soft * uAlpha * vBright;
    gl_FragColor = vec4(vTint * alpha, alpha);
  }
`;

export const STAR_FRAGMENT_SHADER = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  varying float vFocus;

  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float d = length(uv);
    if (d > 0.5) discard;
    float soft = smoothstep(0.5, 0.05, d);
    vec3 color = vColor;
    float alpha = soft * vAlpha;
    if (vFocus > 0.5) {
      float ring = smoothstep(0.5, 0.42, d) - smoothstep(0.42, 0.34, d);
      color = mix(color, vec3(1.0, 1.0, 1.0), ring * 0.9);
      alpha = max(alpha, ring * 0.9);
    }
    gl_FragColor = vec4(color * alpha, alpha);
  }
`;
