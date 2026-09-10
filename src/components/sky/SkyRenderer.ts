import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { StarCatalog } from "@/lib/stars";
import { STAR_VERTEX_SHADER, STAR_FRAGMENT_SHADER } from "./shaders";
import { EVENT_PALETTE, bvToRgb } from "./palette";
import { projectRadius, galacticToCartesian, LINEAR_K, LOG_K } from "./projection";
import type { Region, RingsMode, ScaleMode, SkyMode } from "./types";
import type { ModelHaze } from "./modelHaze";
import { HAZE_VERTEX_SHADER, HAZE_FRAGMENT_SHADER } from "./shaders";

export interface EpochSpec {
  key: string;
  label: string;
  maxLy: number;
  color: string;
}

export interface EventSphereSpec {
  id: string;
  title: string;
  radiusLy: number;
  colorIndex: number;
}

export interface HoverInfo {
  index: number;
  name: string;
  distLy: number;
  mag: number;
  screenX: number;
  screenY: number;
}

const MAX_DPR = 2;
const SUBSAMPLE_TARGET = 6000;
const HOVER_PIXEL_RADIUS = 14;
/** Camera-to-anchor scene distance below which a non-priority region label reveals itself. */
const REGION_LABEL_REVEAL_DIST = 60;

/** Label layout tuning (screen-space, CSS pixels). */
const LAYOUT_THROTTLE_FRAMES = 3;
const CAMERA_MOVE_EPS = 1e-4;
const NUDGE_STEP_PX = 14;
const MAX_NUDGES = 6;
const COLLAPSE_RADIUS_PX = 14;
const VIEWPORT_PADDING_PX = 12;
const LABEL_GAP_PX = 3;
const LEADER_MIN_PX = 8;

const EARTH_DISC_PX = 8;
const EARTH_RING_PX = 18;
const EARTH_CROSSHAIR_LEN = 5; // scene units either side of the origin

// Ring opacities. "Flat" (camera-facing) rings read cleanly at a lower
// opacity than the old embedded-in-plane rings needed, since they no longer
// compete visually with a wireframe sphere behind them (removed entirely —
// see rebuildEpochShells/rebuildEventSpheres). "Plane" mode keeps the
// original numbers so switching back reproduces the pre-existing look.
const EPOCH_RING_FLAT_OPACITY = 0.55;
const EPOCH_RING_PLANE_OPACITY = 0.35;
const EVENT_RING_FLAT_OPACITY = 0.6;
const EVENT_RING_PLANE_OPACITY = 0.7;

/** Default camera direction (unit vector); distance is set per view via frameDefaultView(). */
const DEFAULT_CAMERA_DIR = new THREE.Vector3(120, 90, 180).normalize();
/**
 * Full-mode default framing must keep at least this ring comfortably on
 * screen. Deliberately framed on *human history*, not the site's full
 * million-year extent (the old default, 50,000 ly, put the Common Era ring
 * at just 4% of the frame - a knot of pixels at the centre while the screen
 * filled with dwarf spheroidals and globular clusters, none of which is
 * what the site is about). 10,000 ly comfortably covers every event the
 * landing page links to (the earliest is Egypt's unification, ~5,125 ly)
 * plus the whole Neolithic ring - farming, cities, writing - so the first
 * thing a visitor sees is the human story, not deep time. Deep time is
 * still one deliberate step away: see `zoomToDeepTime()`.
 */
const DEFAULT_FRAME_RADIUS_LY = 10_000;
/** The far end of the site's whole timeline (see epochs.ts's "deep" epoch) -
 * the destination of the explicit "zoom out to deep time" move (`zoomToDeepTime()`),
 * never the starting view. */
const DEEP_TIME_RADIUS_LY = 1_000_000;
/** Tap/click selection tuning. A tap is only treated as "select the nearest
 * star" (rather than the end of an orbit drag) when it barely moved and was
 * quick - see handlePointerUp. */
const TAP_MOVE_THRESHOLD_PX = 8;
const TAP_MAX_DURATION_MS = 500;
/** Selection uses a slightly larger pixel radius than hover: it runs a full
 * (non-subsampled) scan once per tap rather than every pointer move, so the
 * extra accuracy is free, and touch taps are less precise than a mouse. */
const SELECT_PIXEL_RADIUS = 22;
/** Keyboard camera control step sizes (Task 5a: arrow-key orbit, +/- zoom). */
const KEY_ORBIT_STEP_RAD = (4 * Math.PI) / 180;
const KEY_ZOOM_FACTOR = 0.9;

type LabelKind = "epoch" | "region" | "event" | "earth";

interface LabelEntry {
  el: HTMLDivElement;
  /** World-space anchor. Recomputed every layout pass for ring-shaped labels. */
  anchor: THREE.Vector3;
  kind: LabelKind;
  /** Whether this label is eligible to be shown at all (region zoom-reveal rule). */
  priority: boolean;
  baseText: string;
  color: string;
  /** Scene-space ring radius (post radial-projection); undefined for point markers (regions, Earth). */
  ringRadiusScene?: number;
  measuredText?: string;
  measured?: { w: number; h: number };
  /** Screen-space vertical offset applied by the last collision pass, for leader-line drawing. */
  lastNudgePx?: number;
  lastScreen?: { x: number; y: number };
  /**
   * Set by updateRings() every frame for epoch/event labels: true when the
   * ring itself is not being drawn this frame (rings mode "off", or "flat"
   * mode with the camera inside the shell, where the silhouette formula is
   * undefined). layoutLabels() treats this the same as "behind the camera".
   */
  ringHiddenThisFrame?: boolean;
}

interface RingRecord {
  color: THREE.Color;
  /** Projected (scene-space) radius at the epoch/event's boundary, current scale mode. */
  baseRadius: number;
  group: THREE.Group;
  material: THREE.LineBasicMaterial;
  flatOpacity: number;
  planeOpacity: number;
}

interface ScreenRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function rectsOverlap(a: ScreenRect, b: ScreenRect, gap = 0): boolean {
  return (
    a.left - gap < b.right + gap &&
    a.right + gap > b.left - gap &&
    a.top - gap < b.bottom + gap &&
    a.bottom + gap > b.top - gap
  );
}

function makeRadialTexture(inner: string, outer: string, size = 64): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, inner);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/** Angular step between adjacent fanned ring labels (see fanAngle below). */
const RING_LABEL_FAN_STEP = THREE.MathUtils.degToRad(15);

/**
 * Small angular offset for the idx-th ring label of a group (epoch rings and
 * event rings are fanned independently), spreading a cluster of same-plane
 * ring labels apart on screen instead of leaving them collinear.
 *
 * Without this, every ring's label anchor sits at the *exact same* screen
 * direction from Earth (only the distance differs, since they all share one
 * "rightmost point"/"major axis" direction) — every epoch (and, in Detail
 * mode, every event) label ends up collinear on screen. The collision pass
 * only nudges labels vertically, so a cluster of collinear, differently-wide
 * labels routinely can't be separated by nudging alone and mostly just
 * disappears — worst when that collinear line happens to run under the
 * fixed HUD epoch-legend panel, which sits in the top-right corner
 * regardless of camera orientation while the ring direction rotates freely.
 *
 * `biasDown`, used only for "flat" mode (see updateRings): steps
 * monotonically toward -cameraUp (0, -step, -2*step, ...) rather than
 * alternating, since -cameraUp reliably reads as "down the screen" for this
 * app's camera (OrbitControls never rolls it, always keeping world +y as
 * screen-up) — i.e. away from that same top-right panel. "plane" mode's
 * anchor basis has no such fixed relationship to the screen (it lives in the
 * galactic plane, whose screen orientation rotates with the camera), so it
 * keeps the simpler symmetric alternation: 0, +step, -step, +2*step, ...
 */
function fanAngle(idx: number, biasDown: boolean): number {
  if (idx === 0) return 0;
  if (biasDown) return -idx * RING_LABEL_FAN_STEP;
  const sign = idx % 2 === 1 ? 1 : -1;
  const magnitude = Math.ceil(idx / 2);
  return sign * magnitude * RING_LABEL_FAN_STEP;
}

function makeRingTexture(stroke: string, size = 64): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = size * 0.08;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2 - ctx.lineWidth, 0, Math.PI * 2);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export class SkyRenderer {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;

  private starGeometry: THREE.BufferGeometry | null = null;
  private starMaterial: THREE.ShaderMaterial | null = null;
  private starPoints: THREE.Points | null = null;
  private stars: StarCatalog | null = null;

  private epochGroup = new THREE.Group();
  private regionGroup = new THREE.Group();
  private eventGroup = new THREE.Group();
  private earthGroup = new THREE.Group();
  private hazeGroup = new THREE.Group();
  private earthDisc: THREE.Sprite | null = null;
  private earthRing: THREE.Sprite | null = null;

  /** Shared by every epoch/event ring — a unit circle in the local XY plane, only ever scaled/rotated. */
  private unitCircleGeometry: THREE.BufferGeometry;
  private ringRecords: Map<string, RingRecord> = new Map();
  private ringsMode: RingsMode = "flat";

  private hazeGeometry: THREE.BufferGeometry | null = null;
  private hazeMaterial: THREE.ShaderMaterial | null = null;
  private hazePoints: THREE.Points | null = null;
  private hazeOn = true;

  private labelLayer: HTMLDivElement;
  private leaderSvg: SVGSVGElement;
  private leaderLines: Map<string, SVGLineElement> = new Map();
  private labelEls: Map<string, LabelEntry> = new Map();

  private mode: SkyMode = "full";
  private scaleMode: ScaleMode = "log";
  private epochs: EpochSpec[] = [];
  private regions: Region[] = [];
  private eventSpheres: EventSphereSpec[] = [];

  private subsampleIndices: Int32Array = new Int32Array(0);
  private maxStarDistLy = 0;
  private lastHoverQuery = 0;
  private onHover: ((info: HoverInfo | null) => void) | null = null;
  private onSelect: ((info: HoverInfo | null) => void) | null = null;
  private pointerDownInfo: { x: number; y: number; t: number; pointerId: number } | null = null;
  private disposed = false;
  private frameId = 0;
  private resizeObserver: ResizeObserver;
  private visibilityHandler: () => void;
  private paused = false;

  // Label-layout scheduling.
  private frameCounter = 0;
  private forceLabelLayout = true;
  private lastLayoutCamPos = new THREE.Vector3(NaN, NaN, NaN);
  private lastLayoutCamTarget = new THREE.Vector3(NaN, NaN, NaN);
  private obstacleRects: ScreenRect[] = [];
  private lastFrameMs = 0;

  constructor(container: HTMLElement, initialScale: ScaleMode = "log") {
    this.container = container;
    // Must be set before the very first defaultCameraDistance() call below:
    // that computes the initial camera distance from the *current* scale
    // mode, and setScaleMode()'s later effect call only re-frames on an
    // actual change (see its comment) — if this field started at the
    // hardcoded "log" default while the page loaded with `?scale=linear`,
    // that first setScaleMode("linear") call would look like a runtime
    // toggle and zoom tight on the catalog's own ~3,000 ly extent instead of
    // keeping the deliberately-framed default view (spec #4).
    this.scaleMode = initialScale;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.01, 5000);
    this.camera.position.copy(DEFAULT_CAMERA_DIR).multiplyScalar(this.defaultCameraDistance());

    this.unitCircleGeometry = new THREE.BufferGeometry().setFromPoints(
      Array.from({ length: 129 }, (_, i) => {
        const a = (i / 128) * Math.PI * 2;
        return new THREE.Vector3(Math.cos(a), Math.sin(a), 0);
      }),
    );

    try {
      this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    } catch {
      // Nothing has touched the DOM yet at this point in the constructor -
      // the canvas element a successful WebGLRenderer would have created is
      // never appended below when this throws, and no listeners have been
      // registered. Safe to just abort construction with a plain-English
      // message; SkyCanvas catches this and shows a fallback instead of a
      // half-built renderer (Task 5e).
      throw new Error("This device or browser can't display the 3D star map. WebGL did not start.");
    }
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_DPR));
    this.renderer.setClearColor(new THREE.Color("#07080c"), 1);
    // CSS drives the canvas's layout size; setSize(w,h,false) below only ever
    // touches the drawing-buffer (width/height attributes) so the two never
    // fight each other through the container's intrinsic size.
    this.renderer.domElement.style.position = "absolute";
    this.renderer.domElement.style.inset = "0";
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.renderer.domElement.style.display = "block";
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 1;
    this.controls.maxDistance = 3000;

    // Haze is added first so it draws before the real star field (see
    // buildStarPoints's renderOrder comment) — both additive, so paint order
    // only matters for depth-sorted overlap, not colour correctness, but
    // keeping the faint background layer under everything is the clearest
    // mental model.
    this.scene.add(this.hazeGroup, this.epochGroup, this.regionGroup, this.eventGroup, this.earthGroup);
    this.hazeGroup.renderOrder = -1;

    // SVG layer for label leader lines, sits below the (HTML) label layer.
    this.leaderSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    this.leaderSvg.style.position = "absolute";
    this.leaderSvg.style.inset = "0";
    this.leaderSvg.style.width = "100%";
    this.leaderSvg.style.height = "100%";
    this.leaderSvg.style.pointerEvents = "none";
    this.leaderSvg.style.overflow = "visible";
    container.appendChild(this.leaderSvg);

    this.labelLayer = document.createElement("div");
    this.labelLayer.style.position = "absolute";
    this.labelLayer.style.inset = "0";
    this.labelLayer.style.pointerEvents = "none";
    this.labelLayer.style.overflow = "hidden";
    container.appendChild(this.labelLayer);

    this.buildEarthMarker();
    this.ensureLabel("earth", "Earth", "#e7f1ff", new THREE.Vector3(0, 0, 0), "earth", true);

    this.resize();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);

    this.visibilityHandler = () => {
      this.paused = document.visibilityState === "hidden";
      if (!this.paused) this.loop();
    };
    document.addEventListener("visibilitychange", this.visibilityHandler);

    this.renderer.domElement.addEventListener("pointermove", this.handlePointerMove);
    this.renderer.domElement.addEventListener("pointerleave", this.handlePointerLeave);
    // Task 2 (Critical): a tap does not reliably fire pointermove first, so
    // hover alone leaves every star anonymous on touch. down/up (rather than
    // "click", which fires late/inconsistently after touch, and never
    // distinguishes a drag from a tap on its own) gives an explicit,
    // reliable tap/click detector for both mouse and touch - see
    // handlePointerUp for the actual tap-vs-drag test.
    this.renderer.domElement.addEventListener("pointerdown", this.handlePointerDown);
    this.renderer.domElement.addEventListener("pointerup", this.handlePointerUp);
    this.renderer.domElement.addEventListener("pointercancel", this.handlePointerCancel);

    this.loop();

    if (process.env.NODE_ENV !== "production") {
      (window as unknown as { __sky?: SkyRenderer }).__sky = this;
    }
  }

  setHoverCallback(cb: (info: HoverInfo | null) => void) {
    this.onHover = cb;
  }

  /** Called with the nearest star to a tap/click (Task 1a/1b), or null when
   * the tap didn't land near any star (which the caller treats as "dismiss
   * whatever selection card is open"). */
  setSelectCallback(cb: (info: HoverInfo | null) => void) {
    this.onSelect = cb;
  }

  /**
   * Forces an immediate obstacle-rect refresh and label re-layout, for when
   * a `[data-sky-obstacle]` panel (the epoch legend, the event sidebar)
   * changes size on its own — collapsing, expanding, opening its "details"
   * state — without the canvas container itself resizing. `layoutLabels()`
   * already re-reads obstacle rects every few frames regardless (see
   * LAYOUT_THROTTLE_FRAMES), so this only matters for the one or two frames
   * right after such a toggle, but a label should never sit under the
   * legend even that briefly.
   */
  requestLabelRelayout() {
    this.refreshObstacleRects();
    this.forceLabelLayout = true;
  }

  resize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.updateEarthSpriteScale();
    this.refreshObstacleRects();
    this.forceLabelLayout = true;
  }

  /**
   * Distance (scene units) along the default view direction that keeps the
   * DEFAULT_FRAME_RADIUS_LY ring comfortably inside the camera frustum -
   * Full mode on load must show at least that ring, with the haze's disc
   * structure reading as a galaxy rather than a blob.
   */
  private defaultCameraDistance(): number {
    const rp = projectRadius(DEFAULT_FRAME_RADIUS_LY, this.scaleMode);
    return Math.max(rp * 2.6, 200);
  }

  /** The human-history default view (see DEFAULT_FRAME_RADIUS_LY). Also what "R" and the HUD's own reset control return to. */
  resetCamera() {
    this.camera.position.copy(DEFAULT_CAMERA_DIR).multiplyScalar(this.defaultCameraDistance());
    this.controls.target.set(0, 0, 0);
    this.controls.update();
    this.forceLabelLayout = true;
  }

  focusOnRadius(radiusLy: number) {
    const rp = projectRadius(radiusLy, this.scaleMode);
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    const dist = Math.max(rp * 2.4, 4);
    this.controls.target.set(0, 0, 0);
    this.camera.position.copy(dir.multiplyScalar(dist));
    this.controls.update();
    this.forceLabelLayout = true;
  }

  /**
   * Task 3's explicit "zoom out to a million years" move: a deliberate step
   * away from the human-history default, never the starting view. Just a
   * named entry point onto the existing focusOnRadius framing logic.
   */
  zoomToDeepTime() {
    this.focusOnRadius(DEEP_TIME_RADIUS_LY);
  }

  /**
   * Rotates the camera around the current orbit target by a keyboard-sized
   * step (Task 5a). Deliberately not OrbitControls' own built-in keyboard
   * handling (`listenToKeyEvents`): that binds the arrow keys to *panning*
   * (translating both camera and target), which would drag the view's
   * centre away from Earth - every ring and every label anchor in this app
   * assumes the target stays at the origin. This orbits instead: same
   * spherical-coordinates approach OrbitControls uses internally for a drag,
   * just driven by a keypress instead of a pointer delta.
   */
  orbitByKeyboard(dTheta: number, dPhi: number) {
    const offset = this.camera.position.clone().sub(this.controls.target);
    const spherical = new THREE.Spherical().setFromVector3(offset);
    spherical.theta -= dTheta;
    spherical.phi = THREE.MathUtils.clamp(spherical.phi + dPhi, 1e-3, Math.PI - 1e-3);
    spherical.makeSafe();
    offset.setFromSpherical(spherical);
    this.camera.position.copy(this.controls.target).add(offset);
    this.controls.update();
    this.forceLabelLayout = true;
  }

  /** Dollies the camera toward/away from the target by a keyboard-sized step
   * (+/- keys, Task 5a), clamped to the same min/max distance as scroll-zoom. */
  zoomByKeyboard(factor: number) {
    const offset = this.camera.position.clone().sub(this.controls.target);
    const length = THREE.MathUtils.clamp(
      offset.length() * factor,
      this.controls.minDistance,
      this.controls.maxDistance,
    );
    offset.setLength(length);
    this.camera.position.copy(this.controls.target).add(offset);
    this.controls.update();
    this.forceLabelLayout = true;
  }

  /** Convenience wrappers so SkyApp's keydown handler doesn't need to know
   * step sizes or signs - see KEY_ORBIT_STEP_RAD / KEY_ZOOM_FACTOR. */
  orbitLeft() {
    this.orbitByKeyboard(-KEY_ORBIT_STEP_RAD, 0);
  }
  orbitRight() {
    this.orbitByKeyboard(KEY_ORBIT_STEP_RAD, 0);
  }
  orbitUp() {
    this.orbitByKeyboard(0, -KEY_ORBIT_STEP_RAD);
  }
  orbitDown() {
    this.orbitByKeyboard(0, KEY_ORBIT_STEP_RAD);
  }
  zoomInStep() {
    this.zoomByKeyboard(KEY_ZOOM_FACTOR);
  }
  zoomOutStep() {
    this.zoomByKeyboard(1 / KEY_ZOOM_FACTOR);
  }

  setStars(stars: StarCatalog) {
    this.stars = stars;
    // `dist` is ascending (whole catalog file is sorted by distance), so the
    // last entry is the catalog's radial extent.
    this.maxStarDistLy = stars.n > 0 ? stars.dist[stars.n - 1] : 0;
    this.buildStarPoints(stars);
    this.buildSubsample(stars.n);
  }

  private buildStarPoints(stars: StarCatalog) {
    if (this.starPoints) {
      this.scene.remove(this.starPoints);
      this.starGeometry?.dispose();
      this.starMaterial?.dispose();
    }

    const n = stars.n;
    const colors = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const [r, g, b] = bvToRgb(stars.ci[i]);
      colors[i * 3] = r;
      colors[i * 3 + 1] = g;
      colors[i * 3 + 2] = b;
    }
    const highlight = new Float32Array(n).fill(-1);
    const focus = new Float32Array(n);

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(stars.pos, 3));
    geometry.setAttribute("mag", new THREE.BufferAttribute(stars.mag, 1));
    geometry.setAttribute("starColor", new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute("highlight", new THREE.BufferAttribute(highlight, 1));
    geometry.setAttribute("focus", new THREE.BufferAttribute(focus, 1));

    const palette = EVENT_PALETTE.slice(0, 8).map((hex) => new THREE.Color(hex));
    while (palette.length < 8) palette.push(new THREE.Color("#ffffff"));

    const material = new THREE.ShaderMaterial({
      vertexShader: STAR_VERTEX_SHADER,
      fragmentShader: STAR_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uMode: { value: this.scaleMode === "linear" ? 0 : 1 },
        uLinearK: { value: LINEAR_K },
        uLogK: { value: LOG_K },
        uDpr: { value: this.renderer.getPixelRatio() },
        uSizeFloor: { value: 1.4 },
        uSizeScale: { value: 6.0 },
        uSizeMax: { value: 40.0 },
        uDimming: { value: 0 },
        uDimAlpha: { value: 0.15 },
        palette: { value: palette },
      },
    });

    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    this.scene.add(points);

    this.starGeometry = geometry;
    this.starMaterial = material;
    this.starPoints = points;

    // Earth's marker must read clearly even against the additive glow of
    // stars rendered near the origin (worst case: linear mode, where the Sun
    // itself sits right at the origin). Rendering it after the point cloud,
    // with depthTest off, keeps it on top regardless of draw order changes.
    points.renderOrder = 0;
    this.earthGroup.renderOrder = 10;
  }

  private buildSubsample(n: number) {
    const stride = Math.max(1, Math.floor(n / SUBSAMPLE_TARGET));
    const count = Math.ceil(n / stride);
    const arr = new Int32Array(count);
    let j = 0;
    for (let i = 0; i < n; i += stride) arr[j++] = i;
    this.subsampleIndices = arr.subarray(0, j);
  }

  private buildEarthMarker() {
    const discTex = makeRadialTexture("rgba(231,241,255,0.95)", "rgba(231,241,255,0)");
    const discMat = new THREE.SpriteMaterial({
      map: discTex,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      sizeAttenuation: false,
    });
    const disc = new THREE.Sprite(discMat);
    disc.renderOrder = 1001;

    const ringTex = makeRingTexture("rgba(200,220,255,0.9)");
    const ringMat = new THREE.SpriteMaterial({
      map: ringTex,
      transparent: true,
      opacity: 0.7,
      depthTest: false,
      depthWrite: false,
      sizeAttenuation: false,
    });
    const ring = new THREE.Sprite(ringMat);
    ring.renderOrder = 1000;

    // A faint crosshair along the galactic-plane axes (x, y) through the
    // origin, so the origin reads as "home" even when the disc itself is
    // tiny or occluded by a dense knot of nearby stars.
    const positions = new Float32Array([
      -EARTH_CROSSHAIR_LEN, 0, 0, EARTH_CROSSHAIR_LEN, 0, 0,
      0, -EARTH_CROSSHAIR_LEN, 0, 0, EARTH_CROSSHAIR_LEN, 0,
    ]);
    const crosshairGeo = new THREE.BufferGeometry();
    crosshairGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const crosshairMat = new THREE.LineBasicMaterial({
      color: new THREE.Color("#bcd4f0"),
      transparent: true,
      opacity: 0.2,
      depthTest: false,
      depthWrite: false,
    });
    const crosshair = new THREE.LineSegments(crosshairGeo, crosshairMat);
    crosshair.renderOrder = 999;

    this.earthGroup.add(crosshair, ring, disc);
    this.earthDisc = disc;
    this.earthRing = ring;
  }

  /**
   * Sizes a sizeAttenuation:false sprite to a fixed on-screen diameter
   * (CSS px), independent of camera distance and (via projectionMatrix)
   * independent of fov/aspect too. Derived from the sprite vertex shader:
   * without attenuation the NDC half-extent contributed by the sprite is
   * `0.5 * scale * projectionMatrix[k][k]`, so solving for `scale` given a
   * target pixel size on a canvas of width/height W/H:
   *   scale = 2 * diameterPx / (W_or_H * proj[k][k])
   */
  private setSpriteScreenDiameter(sprite: THREE.Sprite, diameterPx: number) {
    const el = this.camera.projectionMatrix.elements;
    const proj00 = el[0];
    const proj11 = el[5];
    const w = this.renderer.domElement.clientWidth || 1;
    const h = this.renderer.domElement.clientHeight || 1;
    sprite.scale.set((2 * diameterPx) / (w * proj00), (2 * diameterPx) / (h * proj11), 1);
  }

  private updateEarthSpriteScale() {
    if (this.earthDisc) this.setSpriteScreenDiameter(this.earthDisc, EARTH_DISC_PX);
    if (this.earthRing) this.setSpriteScreenDiameter(this.earthRing, EARTH_RING_PX);
  }

  setMode(mode: SkyMode) {
    this.mode = mode;
    this.regionGroup.visible = mode === "full";
    this.epochGroup.visible = true;
    this.eventGroup.visible = mode === "detail";
    this.forceLabelLayout = true;
  }

  setScaleMode(scale: ScaleMode) {
    const changed = scale !== this.scaleMode;
    this.scaleMode = scale;
    if (this.starMaterial) {
      this.starMaterial.uniforms.uMode.value = scale === "linear" ? 0 : 1;
    }
    this.rebuildEpochShells();
    this.rebuildRegions();
    this.rebuildEventSpheres();
    this.forceLabelLayout = true;
    // The catalog's radial extent (~3,000 ly) is a tiny fraction of the
    // outer regions' extent (~1,000,000 ly) that the log/linear constants
    // are tuned against (see projection.ts). The initial camera position is
    // hand-tuned to frame the star field nicely in the default log
    // projection, but under a linear projection that same catalog collapses
    // to a sub-pixel dot near the origin - so on an actual mode switch (not
    // the initial mount, which would otherwise fight the tuned default),
    // re-frame the camera on the catalog's own extent.
    if (changed && this.maxStarDistLy > 0) {
      this.focusOnRadius(this.maxStarDistLy);
    }
  }

  setEpochs(epochs: EpochSpec[]) {
    this.epochs = epochs;
    this.rebuildEpochShells();
    this.forceLabelLayout = true;
  }

  setRegions(regions: Region[]) {
    this.regions = regions;
    this.rebuildRegions();
    this.forceLabelLayout = true;
  }

  setEventSpheres(specs: EventSphereSpec[]) {
    this.eventSpheres = specs;
    this.rebuildEventSpheres();
    this.forceLabelLayout = true;
  }

  setRingsMode(mode: RingsMode) {
    this.ringsMode = mode;
    this.forceLabelLayout = true;
  }

  setHaze(on: boolean) {
    this.hazeOn = on;
    this.hazeGroup.visible = on;
  }

  /** Attach the model-haze point cloud (may be called once data has loaded). */
  setModelHaze(haze: ModelHaze) {
    if (this.hazePoints) {
      this.hazeGroup.remove(this.hazePoints);
      this.hazeGeometry?.dispose();
      this.hazeMaterial?.dispose();
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(haze.pos, 3));
    geometry.setAttribute("tint", new THREE.BufferAttribute(haze.tint, 3));
    geometry.setAttribute("bright", new THREE.BufferAttribute(haze.bright, 1));
    const material = new THREE.ShaderMaterial({
      vertexShader: HAZE_VERTEX_SHADER,
      fragmentShader: HAZE_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uMode: { value: this.scaleMode === "linear" ? 0 : 1 },
        uLinearK: { value: LINEAR_K },
        uLogK: { value: LOG_K },
        uDpr: { value: this.renderer.getPixelRatio() },
        uPointPx: { value: 1.2 },
        uAlpha: { value: 0.14 },
      },
    });
    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    points.renderOrder = -1;
    this.hazeGroup.add(points);
    this.hazeGeometry = geometry;
    this.hazeMaterial = material;
    this.hazePoints = points;
    this.hazeGroup.visible = this.hazeOn;
  }

  /** highlightMap: star index -> palette index (0..7). Everything else dims if map is non-empty. */
  setHighlights(highlightMap: Map<number, number> | null) {
    if (!this.starGeometry) return;
    const attr = this.starGeometry.getAttribute("highlight") as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    arr.fill(-1);
    if (highlightMap) {
      for (const [idx, pal] of highlightMap) arr[idx] = pal;
    }
    attr.needsUpdate = true;
    if (this.starMaterial) {
      this.starMaterial.uniforms.uDimming.value = highlightMap && highlightMap.size > 0 ? 1 : 0;
    }
  }

  setFocusStar(index: number | null) {
    if (!this.starGeometry) return;
    const attr = this.starGeometry.getAttribute("focus") as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    arr.fill(0);
    if (index !== null && index >= 0 && index < arr.length) arr[index] = 1;
    attr.needsUpdate = true;
  }

  /**
   * Disposes every descendant's geometry/material before removing children —
   * ring records nest a Line inside a wrapper Group (see addRingRecord), so
   * this recurses rather than only checking direct children. `unitCircleGeometry`
   * is shared by every ring and outlives any single rebuild, so it is never
   * disposed here (disposing a geometry still referenced by other, still-live
   * Line objects would break them immediately).
   */
  private clearGroup(group: THREE.Group) {
    for (const child of [...group.children]) {
      group.remove(child);
      child.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) {
          if (obj.geometry !== this.unitCircleGeometry) obj.geometry.dispose();
          const mat = obj.material;
          if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
          else mat.dispose();
        }
      });
    }
  }

  /** Removes and disposes every ring record (and its group) whose id starts with `prefix`. */
  private clearRingRecordsWithPrefix(prefix: string) {
    for (const [id, rec] of [...this.ringRecords]) {
      if (!id.startsWith(prefix)) continue;
      rec.group.parent?.remove(rec.group);
      rec.material.dispose();
      this.ringRecords.delete(id);
    }
  }

  /**
   * Creates one epoch/event ring: a THREE.Group wrapping a Line built from
   * the shared unit-circle geometry, added to `parent`. The group's own
   * transform (scale + orientation) is set every frame by updateRings() —
   * scaled to the current radius, and either embedded flat in the galactic
   * plane ("plane" mode) or billboarded to face the camera ("flat" mode).
   */
  private addRingRecord(
    id: string,
    parent: THREE.Group,
    color: THREE.Color,
    baseRadius: number,
    flatOpacity: number,
    planeOpacity: number,
  ) {
    const material = new THREE.LineBasicMaterial({ color, transparent: true, opacity: planeOpacity });
    const line = new THREE.LineLoop(this.unitCircleGeometry, material);
    const group = new THREE.Group();
    group.add(line);
    group.scale.setScalar(baseRadius);
    parent.add(group);
    this.ringRecords.set(id, { color, baseRadius, group, material, flatOpacity, planeOpacity });
  }

  private ensureLabel(
    id: string,
    text: string,
    color: string,
    anchor: THREE.Vector3,
    kind: LabelKind,
    priority: boolean,
    ringRadiusScene?: number,
  ) {
    let entry = this.labelEls.get(id);
    if (!entry) {
      const el = document.createElement("div");
      el.style.position = "absolute";
      el.style.left = "0";
      el.style.top = "0";
      el.style.transform = "translate(-50%, -100%)";
      el.style.font = "11px var(--font-geist-sans), sans-serif";
      el.style.letterSpacing = "0.02em";
      el.style.whiteSpace = "nowrap";
      el.style.textShadow = "0 1px 2px rgba(0,0,0,0.9), 0 0 2px rgba(0,0,0,0.9)";
      el.style.willChange = "transform";
      this.labelLayer.appendChild(el);
      entry = { el, anchor: anchor.clone(), kind, priority, baseText: text, color };
      this.labelEls.set(id, entry);
    }
    if (entry.baseText !== text) {
      entry.el.textContent = text;
      entry.measuredText = undefined; // force re-measure
    }
    entry.el.style.color = color;
    entry.anchor.copy(anchor);
    entry.kind = kind;
    entry.priority = priority;
    entry.baseText = text;
    entry.color = color;
    entry.ringRadiusScene = ringRadiusScene;
  }

  private removeLabelsWithPrefix(prefix: string) {
    for (const [id, entry] of [...this.labelEls]) {
      if (id.startsWith(prefix)) {
        entry.el.remove();
        this.labelEls.delete(id);
        const line = this.leaderLines.get(id);
        if (line) {
          line.remove();
          this.leaderLines.delete(id);
        }
      }
    }
  }

  private rebuildEpochShells() {
    this.clearGroup(this.epochGroup);
    this.clearRingRecordsWithPrefix("epoch:");
    this.removeLabelsWithPrefix("epoch:");
    for (const epoch of this.epochs) {
      const radius = projectRadius(epoch.maxLy, this.scaleMode);
      if (!(radius > 0)) continue;
      const color = new THREE.Color(epoch.color);
      const id = `epoch:${epoch.key}`;

      // No wireframe/filled sphere for epochs (owner feedback: the sphere
      // grid lines read as confusing 3D clutter) — just the ring, whose
      // orientation updateRings() drives per-frame according to ringsMode.
      this.addRingRecord(id, this.epochGroup, color, radius, EPOCH_RING_FLAT_OPACITY, EPOCH_RING_PLANE_OPACITY);

      // Anchor is a placeholder here; updateRings()/recomputeRingAnchors()
      // repositions it every frame (to the ring's screen-rightmost point in
      // "flat" mode, or the apparent-major-axis point in "plane" mode) so
      // labels spread along the visible radius instead of piling up
      // wherever a fixed world direction happens to project.
      this.ensureLabel(id, epoch.label, epoch.color, new THREE.Vector3(radius, 0, 0), "epoch", true, radius);
    }
  }

  private rebuildRegions() {
    this.clearGroup(this.regionGroup);
    this.removeLabelsWithPrefix("region:");
    // Full catalog of regions is ~60 objects (16 galaxies/structures + ~45
    // globular clusters); labelling every globular cluster at once spams the
    // view. Show labels for galaxies/structures plus the nearest few
    // globulars (nearest is the closest available proxy for "brightest" -
    // regions.json carries no apparent-magnitude field); the rest reveal
    // their labels only once the camera is close enough to be "zoomed in"
    // on them (see updateLabelPositions).
    const nearestGlobularIds = new Set(
      this.regions
        .filter((r) => r.type === "globular")
        .sort((a, b) => a.distLy - b.distLy)
        .slice(0, 5)
        .map((r) => r.id),
    );
    for (const region of this.regions) {
      const [x, y, z] = galacticToCartesian(region.l, region.b, region.distLy);
      const r = Math.sqrt(x * x + y * y + z * z);
      const rp = projectRadius(r, this.scaleMode);
      const k = r > 1e-6 ? rp / r : 0;
      const pos = new THREE.Vector3(x * k, y * k, z * k);

      // A region's own physical size (radiusLy) is not run through the
      // distance projection - that formula maps a distance-from-origin to
      // scene space, and applying it to a size would wildly exaggerate small
      // objects. Markers are deliberately schematic, not to scale.
      const markerRadius = 1.6;
      const geo = new THREE.SphereGeometry(markerRadius, 10, 8);
      const mat = new THREE.MeshBasicMaterial({
        color: "#9fb6c9",
        transparent: true,
        opacity: 0.5,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(pos);
      this.regionGroup.add(mesh);

      const priority = region.type !== "globular" || nearestGlobularIds.has(region.id);
      // Region markers are point objects (not rings), so their anchor is
      // just their fixed world position - no ring-radius, no recomputation.
      this.ensureLabel(`region:${region.id}`, region.name, "#9fb6c9", pos, "region", priority);
    }
  }

  private rebuildEventSpheres() {
    this.clearGroup(this.eventGroup);
    this.clearRingRecordsWithPrefix("event:");
    this.removeLabelsWithPrefix("event:");
    for (const ev of this.eventSpheres) {
      const radius = projectRadius(ev.radiusLy, this.scaleMode);
      if (!(radius > 0)) continue;
      const color = new THREE.Color(EVENT_PALETTE[ev.colorIndex % EVENT_PALETTE.length]);
      const id = `event:${ev.id}`;

      // A very faint filled shell survives for event spheres only (Detail
      // mode) — BackSide + no depthWrite so it reads as a soft glow bounding
      // the highlighted stars rather than a solid or wireframed sphere.
      const sphereGeo = new THREE.SphereGeometry(radius, 40, 24);
      const sphereMat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.04,
        side: THREE.BackSide,
        depthWrite: false,
      });
      this.eventGroup.add(new THREE.Mesh(sphereGeo, sphereMat));

      this.addRingRecord(id, this.eventGroup, color, radius, EVENT_RING_FLAT_OPACITY, EVENT_RING_PLANE_OPACITY);

      this.ensureLabel(
        id,
        ev.title,
        EVENT_PALETTE[ev.colorIndex % EVENT_PALETTE.length],
        new THREE.Vector3(radius, 0, 0),
        "event",
        true,
        radius,
      );
    }
  }

  private handlePointerMove = (e: PointerEvent) => {
    const now = performance.now();
    if (now - this.lastHoverQuery < 40) return;
    this.lastHoverQuery = now;
    this.queryHover(e.clientX, e.clientY);
  };

  private handlePointerLeave = () => {
    this.onHover?.(null);
  };

  private handlePointerDown = (e: PointerEvent) => {
    this.pointerDownInfo = { x: e.clientX, y: e.clientY, t: performance.now(), pointerId: e.pointerId };
  };

  /**
   * Task 1a/2: treats a pointer up as a tap/click selection only when it
   * barely moved and was quick since the matching pointerdown - otherwise
   * every OrbitControls drag (which fires the same down/up pair) would also
   * try to select whatever star happened to be under the pointer where it
   * was released. Fires on both mouse and touch (pointer events unify
   * them), which is what actually fixes touch star identification: there is
   * no separate touch-only code path to fall out of sync with this one.
   */
  private handlePointerUp = (e: PointerEvent) => {
    const info = this.pointerDownInfo;
    this.pointerDownInfo = null;
    if (!info || info.pointerId !== e.pointerId) return;
    const dx = e.clientX - info.x;
    const dy = e.clientY - info.y;
    const dt = performance.now() - info.t;
    if (dx * dx + dy * dy > TAP_MOVE_THRESHOLD_PX * TAP_MOVE_THRESHOLD_PX || dt > TAP_MAX_DURATION_MS) return;
    this.querySelect(e.clientX, e.clientY);
  };

  private handlePointerCancel = () => {
    this.pointerDownInfo = null;
  };

  private screenToNdcRect(clientX: number, clientY: number): { mx: number; my: number; rect: DOMRect } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    if (mx < 0 || my < 0 || mx > rect.width || my > rect.height) return null;
    return { mx, my, rect };
  }

  /**
   * Nearest-star lookup shared by hover (every pointer move, subsampled for
   * speed) and tap/click selection (once per tap, full scan for accuracy -
   * see `pixelRadius`/`indices`). Returns the star index, its distance, and
   * where it landed on screen, or null when nothing was close enough.
   */
  private findNearestStar(
    clientX: number,
    clientY: number,
    opts: { indices?: Int32Array; pixelRadius: number },
  ): { index: number; distLy: number; mag: number; screenX: number; screenY: number } | null {
    if (!this.stars) return null;
    const hit = this.screenToNdcRect(clientX, clientY);
    if (!hit) return null;
    const { mx, my, rect } = hit;

    const stars = this.stars;
    const scale = this.scaleMode;
    const camera = this.camera;
    camera.updateMatrixWorld();

    let bestDist = Infinity;
    let bestIndex = -1;
    let bestScreen: [number, number] = [0, 0];

    const indices = opts.indices;
    const count = indices ? indices.length : stars.n;
    const v = new THREE.Vector3();
    for (let s = 0; s < count; s++) {
      const i = indices ? indices[s] : s;
      const x = stars.pos[i * 3];
      const y = stars.pos[i * 3 + 1];
      const z = stars.pos[i * 3 + 2];
      const r = Math.sqrt(x * x + y * y + z * z);
      const rp = projectRadius(r, scale);
      const k = r > 1e-6 ? rp / r : 0;
      v.set(x * k, y * k, z * k).project(camera);
      if (v.z < -1 || v.z > 1) continue;
      const sx = ((v.x + 1) / 2) * rect.width;
      const sy = ((1 - v.y) / 2) * rect.height;
      const dx = sx - mx;
      const dy = sy - my;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestDist) {
        bestDist = d2;
        bestIndex = i;
        bestScreen = [sx, sy];
      }
    }

    if (bestIndex < 0 || bestDist > opts.pixelRadius * opts.pixelRadius) return null;
    return { index: bestIndex, distLy: stars.dist[bestIndex], mag: stars.mag[bestIndex], screenX: bestScreen[0], screenY: bestScreen[1] };
  }

  private queryHover(clientX: number, clientY: number) {
    if (!this.stars || this.subsampleIndices.length === 0) {
      this.onHover?.(null);
      return;
    }
    const hit = this.findNearestStar(clientX, clientY, {
      indices: this.subsampleIndices,
      pixelRadius: HOVER_PIXEL_RADIUS,
    });
    this.onHover?.(hit ? { ...hit, name: "" } : null);
  }

  /**
   * Same lookup as hover, but over every star rather than the ~6,000-point
   * hover subsample - this only runs once per tap/click, not on every
   * pointer move, so the extra cost is a non-issue, and a deliberate click
   * deserves to land on the actual nearest star (Task 1c: accuracy) rather
   * than whichever subsampled point happened to be close. A miss (no star
   * under the tap) reports null, which the caller treats as "dismiss the
   * open selection card" - tapping empty sky clears the answer.
   */
  private querySelect(clientX: number, clientY: number) {
    if (!this.stars) {
      this.onSelect?.(null);
      return;
    }
    const hit = this.findNearestStar(clientX, clientY, { pixelRadius: SELECT_PIXEL_RADIUS });
    this.onSelect?.(hit ? { ...hit, name: "" } : null);
  }

  private refreshObstacleRects() {
    const containerRect = this.container.getBoundingClientRect();
    const els = document.querySelectorAll<HTMLElement>("[data-sky-obstacle]");
    const rects: ScreenRect[] = [];
    els.forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      rects.push({
        left: r.left - containerRect.left,
        top: r.top - containerRect.top,
        right: r.right - containerRect.left,
        bottom: r.bottom - containerRect.top,
      });
    });
    this.obstacleRects = rects;
  }

  /**
   * Per-frame ring transform update — orientation, scale, opacity, and (for
   * "flat" mode) the label anchor, for every epoch/event ring. Runs before
   * layoutLabels() every frame regardless of the label-layout throttle,
   * since the render itself (not just the labels) depends on it.
   *
   * "plane" restores the original galactic-plane ring: identity rotation,
   * scaled to the epoch/event's fixed projected radius. Label anchors for
   * that mode are handled separately by recomputeRingAnchors().
   *
   * "flat" billboards the ring so it always faces the camera — Object3D's
   * lookAt() picks *some* orientation with local -Z toward the camera, but
   * since a circle is rotationally symmetric about its own normal, any such
   * orientation renders identically; only the normal direction matters. The
   * radius uses the spec's silhouette formula r*sqrt(1-(r/d)^2) (the horizon
   * radius of a sphere of radius r seen from distance d), re-centred on
   * Earth for simplicity rather than offset toward the camera by r^2/d as a
   * literal sphere horizon would be. When r >= d (camera inside the shell)
   * the formula is undefined, so the ring (and its label) hide for that
   * frame — there is no sensible "horizon" from inside.
   *
   * The label anchor in "flat" mode is near the ring's rightmost screen
   * point: since the circle is centred on Earth (world origin) and
   * symmetric, `cameraRight * flatRadius` (cameraRight being the camera's
   * own local +X axis, column 0 of its world matrix — independent of
   * whatever roll lookAt() happened to choose) is exactly that point, and
   * `cameraUp` (column 1) is another point on the same circle 90 degrees
   * around it. Each ring nudges a few degrees off pure "rightmost" via
   * fanAngle() (toward cameraUp for a positive angle), spreading epoch
   * labels (and, independently, event labels) into a small arc rather than
   * one exactly collinear stack — see fanAngle's own comment for why that
   * matters for the collision pass.
   */
  private updateRings() {
    if (this.ringRecords.size === 0) return;
    const d = this.camera.position.length();
    const cameraRight = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0).normalize();
    const cameraUp = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1).normalize();
    let epochIdx = 0;
    let eventIdx = 0;

    for (const [id, rec] of this.ringRecords) {
      const label = this.labelEls.get(id);

      if (this.ringsMode === "off") {
        rec.group.visible = false;
        if (label) label.ringHiddenThisFrame = true;
        continue;
      }

      if (this.ringsMode === "plane") {
        rec.group.visible = true;
        rec.group.quaternion.identity();
        rec.group.scale.setScalar(rec.baseRadius);
        rec.material.opacity = rec.planeOpacity;
        if (label) label.ringHiddenThisFrame = false;
        continue;
      }

      // flat
      const r = rec.baseRadius;
      if (!(d > r)) {
        rec.group.visible = false;
        if (label) label.ringHiddenThisFrame = true;
        continue;
      }
      const ratio = r / d;
      const flatRadius = r * Math.sqrt(Math.max(0, 1 - ratio * ratio));
      rec.group.visible = true;
      rec.group.lookAt(this.camera.position);
      rec.group.scale.setScalar(flatRadius);
      rec.material.opacity = rec.flatOpacity;
      if (label) {
        label.ringHiddenThisFrame = false;
        const idx = id.startsWith("epoch:") ? epochIdx++ : eventIdx++;
        const angle = fanAngle(idx, true);
        const dir = cameraRight
          .clone()
          .multiplyScalar(Math.cos(angle))
          .addScaledVector(cameraUp, Math.sin(angle));
        label.anchor.copy(dir).multiplyScalar(flatRadius);
      }
    }
  }

  /**
   * Repositions every ring-shaped label's world-space anchor to the point on
   * its ring that projects farthest from the origin on screen - i.e. the
   * ring's apparent major-axis direction for the current camera. All
   * epoch/event rings share one plane (galactic z=0, basis e1=+x, e2=+y), so
   * this direction is shared across every ring and computed once per pass.
   *
   * Naively using the camera's local +x ("screen right") axis, projected
   * onto the ring plane, seemed like an equivalent shortcut, but isn't: this
   * app's camera keeps world +y as its up vector (three.js/OrbitControls
   * default), so the camera's right vector is always horizontal in the
   * XZ-plane - it has *no* y-component for any orbit position. Projecting
   * that onto the XY ring plane collapses to the world x-axis alone
   * regardless of camera orientation, which reproduces the original bug
   * (all ring labels piling up along one fixed line) the moment the camera
   * looks squarely down or along that axis - precisely a common edge-on
   * angle. Instead, find the true major axis of the projected ring ellipse:
   * project two small in-plane probe offsets (e1, e2) from the origin,
   * treat their screen-space deltas as a 2x2 quadratic form, and solve for
   * the angle maximizing apparent radius (closed-form via atan2 - this is
   * the standard "ellipse from two conjugate radii" major-axis solution).
   * This is exact for an orthographic camera and an excellent approximation
   * under perspective for probe/ring sizes that are a modest fraction of
   * the camera's distance to the origin.
   */
  private recomputeRingAnchors() {
    let hasRing = false;
    for (const entry of this.labelEls.values()) {
      if (entry.ringRadiusScene !== undefined) {
        hasRing = true;
        break;
      }
    }
    if (!hasRing) return;

    const camDist = this.camera.position.distanceTo(this.controls.target) || 1;
    const probe = Math.max(1, camDist * 0.05);
    const origin = new THREE.Vector3(0, 0, 0).project(this.camera);
    const p1 = new THREE.Vector3(probe, 0, 0).project(this.camera);
    const p2 = new THREE.Vector3(0, probe, 0).project(this.camera);
    const v1x = p1.x - origin.x;
    const v1y = p1.y - origin.y;
    const v2x = p2.x - origin.x;
    const v2y = p2.y - origin.y;
    const a = v1x * v1x + v1y * v1y;
    const b = v2x * v2x + v2y * v2y;
    const c = v1x * v2x + v1y * v2y;

    let dirX: number;
    let dirY: number;
    if (a + b < 1e-12) {
      // Degenerate (origin behind/at the camera, or a math edge case): fall
      // back to a fixed in-plane direction rather than producing NaNs.
      dirX = 1;
      dirY = 0;
    } else {
      const theta = 0.5 * Math.atan2(2 * c, a - b);
      dirX = Math.cos(theta);
      dirY = Math.sin(theta);
      // The major axis is a line, not a ray - prefer the side that reads
      // further right on screen so labels lean toward the visually
      // conventional "right of the ring" placement.
      const probeX = dirX * v1x + dirY * v2x;
      if (probeX < 0) {
        dirX = -dirX;
        dirY = -dirY;
      }
    }

    // Perpendicular to (dirX,dirY) within the same ring plane — combined with
    // fanAngle(), spreads each ring's label a few degrees off the shared
    // major axis instead of leaving every ring's label exactly collinear
    // (see fanAngle's comment: a fixed screen-space UI panel routinely sits
    // right on top of that one line, and vertical-only nudging can't rescue
    // a whole stack of collinear labels from behind it).
    const perpX = -dirY;
    const perpY = dirX;
    let epochIdx = 0;
    let eventIdx = 0;
    for (const [id, entry] of this.labelEls) {
      if (entry.ringRadiusScene === undefined) continue;
      const idx = id.startsWith("epoch:") ? epochIdx++ : eventIdx++;
      const angle = fanAngle(idx, false);
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const x = dirX * cos + perpX * sin;
      const y = dirY * cos + perpY * sin;
      entry.anchor.set(x * entry.ringRadiusScene, y * entry.ringRadiusScene, 0);
    }
  }

  private measure(entry: LabelEntry) {
    if (entry.measuredText === entry.baseText && entry.measured) return entry.measured;
    // getBoundingClientRect on an already-laid-out, off-DOM-flow absolute
    // element - no forced synchronous layout of the rest of the page, and
    // cached by text so unchanged labels (the common case) never re-measure.
    const rect = entry.el.getBoundingClientRect();
    entry.measured = { w: rect.width || entry.baseText.length * 6.5, h: rect.height || 13 };
    entry.measuredText = entry.baseText;
    return entry.measured;
  }

  private getLeaderLine(id: string): SVGLineElement {
    let line = this.leaderLines.get(id);
    if (!line) {
      line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("stroke-width", "1");
      line.setAttribute("opacity", "0.5");
      this.leaderSvg.appendChild(line);
      this.leaderLines.set(id, line);
    }
    return line;
  }

  private cameraChangedSinceLastLayout(): boolean {
    return (
      this.camera.position.distanceToSquared(this.lastLayoutCamPos) > CAMERA_MOVE_EPS ||
      this.controls.target.distanceToSquared(this.lastLayoutCamTarget) > CAMERA_MOVE_EPS
    );
  }

  /**
   * Per-frame label layout: anchors, screen-space greedy de-collision, and
   * leader lines. Cheap relative to the WebGL render (a few dozen labels),
   * but still throttled per spec so DOM writes don't happen on every frame
   * while the camera is idle.
   */
  private layoutLabels() {
    if (this.labelEls.size === 0) return;
    this.frameCounter++;
    const camMoved = this.cameraChangedSinceLastLayout();
    const due = this.forceLabelLayout || camMoved || this.frameCounter % LAYOUT_THROTTLE_FRAMES === 0;
    if (!due) return;
    this.forceLabelLayout = false;
    this.lastLayoutCamPos.copy(this.camera.position);
    this.lastLayoutCamTarget.copy(this.controls.target);

    // "flat" mode sets each ring label's anchor directly in updateRings()
    // (called earlier this same frame, from loop()) since it needs the
    // exact same camera-right vector used to orient the ring geometry
    // itself. The ellipse-major-axis approach here only applies to rings
    // still embedded in the galactic plane.
    if (this.ringsMode === "plane") this.recomputeRingAnchors();
    this.refreshObstacleRects();

    const rect = this.renderer.domElement.getBoundingClientRect();
    const w = rect.width;
    const h = rect.height;

    // Earth's own screen position anchors the "projected radius" metric used
    // to order and to detect near-coincident rings.
    const originScreen = new THREE.Vector3(0, 0, 0).project(this.camera);
    const originX = ((originScreen.x + 1) / 2) * w;
    const originY = ((1 - originScreen.y) / 2) * h;

    interface Candidate {
      id: string;
      entry: LabelEntry;
      visible: boolean;
      x: number;
      y: number;
      projRadius: number;
    }

    const v = new THREE.Vector3();
    const candidates: Candidate[] = [];
    for (const [id, entry] of this.labelEls) {
      if (entry.kind === "region") {
        if (this.mode !== "full") {
          entry.el.style.opacity = "0";
          const line = this.leaderLines.get(id);
          if (line) line.setAttribute("opacity", "0");
          continue;
        }
        if (!entry.priority && this.camera.position.distanceTo(entry.anchor) > REGION_LABEL_REVEAL_DIST) {
          entry.el.style.opacity = "0";
          const line = this.leaderLines.get(id);
          if (line) line.setAttribute("opacity", "0");
          continue;
        }
      }
      if ((entry.kind === "epoch" || entry.kind === "event") && entry.ringHiddenThisFrame) {
        entry.el.style.opacity = "0";
        const line = this.leaderLines.get(id);
        if (line) line.setAttribute("opacity", "0");
        continue;
      }
      v.copy(entry.anchor).project(this.camera);
      const behind = v.z < -1 || v.z > 1;
      const x = ((v.x + 1) / 2) * w;
      const y = ((1 - v.y) / 2) * h;
      const projRadius = Math.hypot(x - originX, y - originY);
      candidates.push({ id, entry, visible: !behind, x, y, projRadius });
    }

    // Earth first (guaranteed placement, exempt from hiding), then the rest
    // by descending on-screen radius so outer rings claim their natural spot
    // before inner ones get nudged around them.
    candidates.sort((a, b) => {
      if (a.id === "earth") return -1;
      if (b.id === "earth") return 1;
      return b.projRadius - a.projRadius;
    });

    const placedBoxes: ScreenRect[] = this.obstacleRects.map((r) => ({ ...r }));
    const placedRing: { id: string; kind: LabelKind; projRadius: number }[] = [];
    const usedLeaderIds = new Set<string>();
    const mergeCounts = new Map<string, number>();

    for (const c of candidates) {
      const { entry } = c;
      if (!c.visible) {
        entry.el.style.opacity = "0";
        continue;
      }

      const size = this.measure(entry);
      const halfW = size.w / 2;
      const naturalTop = c.y - 6 - size.h;
      const naturalBottom = c.y - 6;

      const isEarth = c.id === "earth";
      let dy = 0;
      let placed = isEarth; // Earth never nudges/hides; it always wins its spot.
      let box: ScreenRect = {
        left: c.x - halfW,
        right: c.x + halfW,
        top: naturalTop,
        bottom: naturalBottom,
      };

      const fits = (b: ScreenRect) =>
        b.left >= VIEWPORT_PADDING_PX &&
        b.right <= w - VIEWPORT_PADDING_PX &&
        b.top >= VIEWPORT_PADDING_PX &&
        b.bottom <= h - VIEWPORT_PADDING_PX &&
        !placedBoxes.some((p) => rectsOverlap(b, p, LABEL_GAP_PX));

      if (!isEarth) {
        if (fits(box)) {
          placed = true;
        } else {
          for (let k = 1; k <= MAX_NUDGES && !placed; k++) {
            const step = Math.ceil(k / 2) * NUDGE_STEP_PX;
            const sign = k % 2 === 1 ? -1 : 1; // try up first, then down
            const shift = sign * step;
            const candidateBox: ScreenRect = {
              left: box.left,
              right: box.right,
              top: naturalTop + shift,
              bottom: naturalBottom + shift,
            };
            if (fits(candidateBox)) {
              dy = shift;
              box = candidateBox;
              placed = true;
            }
          }
        }
      }

      if (!placed) {
        // Truly unavoidable overlap. If this is a ring label (epoch/event)
        // nearly coincident in projected radius with one already placed,
        // fold it into that label as a "+1" instead of just disappearing.
        if (entry.kind === "epoch" || entry.kind === "event") {
          const near = placedRing.find(
            (p) => p.kind === entry.kind && Math.abs(p.projRadius - c.projRadius) < COLLAPSE_RADIUS_PX,
          );
          if (near) {
            mergeCounts.set(near.id, (mergeCounts.get(near.id) ?? 0) + 1);
          }
        }
        entry.el.style.opacity = "0";
        continue;
      }

      entry.lastNudgePx = dy;
      entry.lastScreen = { x: c.x, y: c.y };
      placedBoxes.push(box);
      if (entry.kind === "epoch" || entry.kind === "event") {
        placedRing.push({ id: c.id, kind: entry.kind, projRadius: c.projRadius });
      }

      entry.el.style.opacity = "1";
      entry.el.style.transform = `translate(-50%, -100%) translate(${c.x}px, ${naturalBottom + dy}px)`;

      if (Math.abs(dy) > LEADER_MIN_PX) {
        const line = this.getLeaderLine(c.id);
        line.setAttribute("x1", String(c.x));
        line.setAttribute("y1", String(c.y));
        line.setAttribute("x2", String(c.x));
        line.setAttribute("y2", String(naturalBottom + dy));
        line.setAttribute("stroke", entry.color);
        line.setAttribute("opacity", "0.5");
        usedLeaderIds.add(c.id);
      }
    }

    // Apply merge-count suffixes, and reset any leftover base text.
    for (const [id, entry] of this.labelEls) {
      if (entry.el.style.opacity === "0") continue;
      const count = mergeCounts.get(id);
      entry.el.textContent = count ? `${entry.baseText} +${count}` : entry.baseText;
    }

    // Hide leader lines that weren't refreshed this pass.
    for (const [id, line] of this.leaderLines) {
      if (!usedLeaderIds.has(id)) line.setAttribute("opacity", "0");
    }
  }

  private loop = () => {
    if (this.disposed || this.paused) return;
    this.frameId = requestAnimationFrame(this.loop);
    const t0 = performance.now();
    this.controls.update();
    this.updateRings();
    this.layoutLabels();
    this.renderer.render(this.scene, this.camera);
    this.lastFrameMs = performance.now() - t0;
  };

  /** Synchronous render-cost probe (bypasses rAF/visibility throttling); ms/frame average. */
  benchmark(iterations = 120): number {
    this.controls.update();
    const start = performance.now();
    for (let i = 0; i < iterations; i++) {
      this.camera.position.applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.001);
      this.camera.lookAt(this.controls.target);
      this.forceLabelLayout = true; // measure layout cost every iteration, not just every Nth frame
      this.updateRings();
      this.layoutLabels();
      this.renderer.render(this.scene, this.camera);
    }
    return (performance.now() - start) / iterations;
  }

  /** Last recorded wall-clock frame time (rAF loop), ms. For diagnostics/tests. */
  getLastFrameMs(): number {
    return this.lastFrameMs;
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    this.resizeObserver.disconnect();
    document.removeEventListener("visibilitychange", this.visibilityHandler);
    this.renderer.domElement.removeEventListener("pointermove", this.handlePointerMove);
    this.renderer.domElement.removeEventListener("pointerleave", this.handlePointerLeave);
    this.renderer.domElement.removeEventListener("pointerdown", this.handlePointerDown);
    this.renderer.domElement.removeEventListener("pointerup", this.handlePointerUp);
    this.renderer.domElement.removeEventListener("pointercancel", this.handlePointerCancel);
    this.controls.dispose();
    this.clearGroup(this.epochGroup);
    this.clearGroup(this.regionGroup);
    this.clearGroup(this.eventGroup);
    this.ringRecords.clear();
    this.unitCircleGeometry.dispose();
    if (this.hazePoints) this.hazeGroup.remove(this.hazePoints);
    this.hazeGeometry?.dispose();
    this.hazeMaterial?.dispose();
    for (const child of [...this.earthGroup.children]) {
      this.earthGroup.remove(child);
      if (child instanceof THREE.Sprite) {
        child.material.map?.dispose();
        child.material.dispose();
      } else if (child instanceof THREE.LineSegments) {
        child.geometry.dispose();
        (child.material as THREE.Material).dispose();
      }
    }
    this.starGeometry?.dispose();
    this.starMaterial?.dispose();
    this.renderer.dispose();
    for (const { el } of this.labelEls.values()) el.remove();
    this.labelEls.clear();
    for (const line of this.leaderLines.values()) line.remove();
    this.leaderLines.clear();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
    if (this.labelLayer.parentElement === this.container) {
      this.container.removeChild(this.labelLayer);
    }
    if (this.leaderSvg.parentElement === this.container) {
      this.container.removeChild(this.leaderSvg);
    }
  }

  getCounts() {
    return {
      total: this.stars?.n ?? 0,
    };
  }

  // Re-exported for callers that need the raw hex mapping for legends.
  static readonly EVENT_PALETTE = EVENT_PALETTE;
}
