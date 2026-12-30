/**
 * The dial on the lock screen: the combination dial of a vault, and nothing of
 * the vault around it. A small scene in three dimensions, drawn with WebGL and
 * nothing else. The shapes are worked out here from a few measurements, and so
 * are the light and the numbers painted on the dial, so there is no file to load.
 *
 * The scene is told three things and no more: whether the password field has
 * anything in it, how many times a key has been pressed, and what the form is
 * doing. What was typed never comes here, and where the dial stops says nothing
 * about it: every press turns it by an amount that depends only on how many
 * presses came before.
 */

/** What the form under the picture is doing. "open" is the moment after the right password. */
export type GatePhase = "idle" | "busy" | "failed" | "open";

export interface LockInput {
  /** Whether the password field has anything in it. */
  filled: boolean;
  /** Goes up by one for every key pressed in a password field. */
  taps: number;
  phase: GatePhase;
}

export interface LockScene {
  /** Moves everything on by `seconds`. */
  step(seconds: number, input: LockInput): void;
  /** Puts everything where it would come to rest, for a picture that does not move. */
  settle(input: LockInput): void;
  draw(): void;
  dispose(): void;
}

type Vec3 = [number, number, number];
/** Four columns of four, one after another. */
type Mat4 = Float32Array;

interface Mesh {
  points: Vec3[];
  normals: Vec3[];
  triangles: number[];
}

// Measurements, in the scene's own units. The dial is about two units across.

/** The dial's edge, and the ring around it that does not turn. */
const DIAL_EDGE = 0.82;
const RIM = { inner: 0.845, top: 0.07, outer: 1.03 };
const KNOB = { radius: 0.34, from: 0.1, to: 0.4, grooves: 44 };
/** One mark on the dial, of a hundred. */
const NOTCH = (Math.PI * 2) / 100;
/** How much of the scene the painted picture of the dial covers, from its middle to its edge. */
const PAINT_REACH = 0.86;

/** Seen a little from above and from one side. */
const VIEW = { yaw: -0.34, pitch: 0.36, distance: 5.7, fieldOfView: 0.44 };

interface Material {
  color: Vec3;
  metal: number;
  gloss: number;
  /** Whether the marks and numbers are painted on it. */
  painted?: boolean;
}

const MATERIALS = {
  rim: { color: [0.44, 0.46, 0.5], metal: 0.88, gloss: 80 },
  back: { color: [0.02, 0.022, 0.026], metal: 0, gloss: 6 },
  dial: { color: [0.075, 0.08, 0.09], metal: 0.4, gloss: 36, painted: true },
  knob: { color: [0.3, 0.315, 0.345], metal: 0.86, gloss: 70, painted: true },
  light: { color: [0, 0, 0], metal: 0, gloss: 1 },
} satisfies Record<string, Material>;

/** The colors of the small lights: as you type, after a wrong password, and after the right one. */
const BLUE: Vec3 = [0.3, 0.6, 1];
const RED: Vec3 = [1, 0.27, 0.3];
const GREEN: Vec3 = [0.25, 0.9, 0.55];

// Shapes

const TURN = Math.PI * 2;
const steps = (count: number, from: number, to: number) =>
  Array.from({ length: count + 1 }, (_, i) => from + ((to - from) * i) / count);
const around = (count: number) => steps(count, 0, TURN);

/** Adds a sheet of points, one for each pair of `us` and `vs`, joined into triangles. */
function surface<U, V>(mesh: Mesh, us: U[], vs: V[], at: (u: U, v: V) => [Vec3, Vec3]) {
  const first = mesh.points.length;
  for (const v of vs) {
    for (const u of us) {
      const [point, normal] = at(u, v);
      mesh.points.push(point);
      mesh.normals.push(normal);
    }
  }
  const row = us.length;
  for (let j = 0; j + 1 < vs.length; j++) {
    for (let i = 0; i + 1 < row; i++) {
      const a = first + j * row + i;
      mesh.triangles.push(a, a + 1, a + row, a + 1, a + row + 1, a + row);
    }
  }
}

function shape(build: (mesh: Mesh) => void): Mesh {
  const mesh: Mesh = { points: [], normals: [], triangles: [] };
  build(mesh);
  return mesh;
}

function joined(...meshes: Mesh[]): Mesh {
  return shape((all) => {
    for (const mesh of meshes) {
      const first = all.points.length;
      all.points.push(...mesh.points);
      all.normals.push(...mesh.normals);
      all.triangles.push(...mesh.triangles.map((i) => i + first));
    }
  });
}

/**
 * Something turned on a lathe: an outline of [distance from the middle, height],
 * swept around the z axis. Each stretch of the outline is a face of its own, so
 * the corners between them are crisp, as on machined metal. An outline that
 * goes outwards faces the viewer, and one that goes back faces away from the middle.
 */
function lathe(outline: [number, number][], detail = 96): Mesh {
  return shape((mesh) => {
    outline.slice(1).forEach(([r1, z1], i) => {
      const [r0, z0] = outline[i] ?? [r1, z1];
      const length = Math.hypot(r1 - r0, z1 - z0) || 1;
      const [out, up] = [(z0 - z1) / length, (r1 - r0) / length];
      surface(mesh, around(detail), [0, 1], (angle, along) => {
        const [r, z] = [r0 + (r1 - r0) * along, z0 + (z1 - z0) * along];
        return [
          [r * Math.cos(angle), r * Math.sin(angle), z],
          [out * Math.cos(angle), out * Math.sin(angle), up],
        ];
      });
    });
  });
}

/** The side of the knob, cut with grooves for the fingers. */
function grip(): Mesh {
  const { radius, from, to, grooves } = KNOB;
  return shape((mesh) =>
    surface(mesh, around(grooves * 8), [from, to], (angle, z) => {
      const wave = grooves * angle;
      const r = radius + 0.007 * Math.cos(wave);
      // The surface leans one way and then the other as it goes in and out of a groove.
      const lean = 0.85 * Math.sin(wave);
      const length = Math.hypot(1, lean);
      return [
        [r * Math.cos(angle), r * Math.sin(angle), z],
        [(Math.cos(angle) - lean * Math.sin(angle)) / length, (Math.sin(angle) + lean * Math.cos(angle)) / length, 0],
      ];
    }),
  );
}

/** A flat three-cornered piece standing up from `z0` to `z1`, facing the viewer. */
function wedge(corners: [number, number][], z0: number, z1: number): Mesh {
  return shape((mesh) => {
    const first = mesh.points.length;
    for (const [x, y] of corners) {
      mesh.points.push([x, y, z1]);
      mesh.normals.push([0, 0, 1]);
    }
    mesh.triangles.push(first, first + 1, first + 2);
    corners.forEach(([x0, y0], i) => {
      const [x1, y1] = corners[(i + 1) % corners.length] ?? [x0, y0];
      const length = Math.hypot(x1 - x0, y1 - y0) || 1;
      const out: Vec3 = [(y1 - y0) / length, (x0 - x1) / length, 0];
      surface(mesh, [0, 1], [z0, z1], (along, z) => [[x0 + (x1 - x0) * along, y0 + (y1 - y0) * along, z], out]);
    });
  });
}

/** What turns: the dial with its sloping edge, where the marks are, and the knob in its middle. */
function dialShapes() {
  const face = lathe([
    [0, 0.1],
    [0.6, 0.1],
    [DIAL_EDGE, 0.035],
    [DIAL_EDGE, -0.05],
  ]);
  const foot = lathe([
    [KNOB.radius, 0.135],
    [KNOB.radius + 0.055, 0.135],
    [KNOB.radius + 0.075, 0.1],
  ]);
  const top = lathe([
    [0, KNOB.to + 0.035],
    [KNOB.radius - 0.05, KNOB.to + 0.035],
    [KNOB.radius, KNOB.to],
  ]);
  return { face, knob: joined(foot, grip(), top) };
}

/** What stays still: the ring around the dial, what is behind it, and the two small lights. */
function rimShapes() {
  const ring = lathe([
    [RIM.inner, 0],
    [RIM.inner + 0.02, RIM.top],
    [RIM.outer - 0.045, RIM.top],
    [RIM.outer, 0.02],
    [RIM.outer, -0.16],
  ]);
  const back = lathe([
    [0, -0.06],
    [RIM.inner + 0.01, -0.06],
  ]);
  // A thin line of light in the gap around the dial, and the mark at the top that the numbers are read against.
  const line = lathe([
    [DIAL_EDGE + 0.008, 0.012],
    [RIM.inner - 0.002, 0.012],
  ]);
  const mark = wedge(
    [
      [-0.05, RIM.outer - 0.05],
      [0, RIM.inner + 0.03],
      [0.05, RIM.outer - 0.05],
    ],
    RIM.top - 0.01,
    RIM.top + 0.022,
  );
  return { ring, back, line, mark };
}

/**
 * The marks and numbers on the dial, and the line on top of the knob, as a
 * picture looking straight down on them: white where there is paint.
 */
function paint(): HTMLCanvasElement {
  const size = 512;
  const picture = document.createElement("canvas");
  picture.width = picture.height = size;
  const pen = picture.getContext("2d");
  if (!pen) return picture;
  const scale = size / 2 / PAINT_REACH;
  pen.fillStyle = "#000";
  pen.fillRect(0, 0, size, size);
  pen.translate(size / 2, size / 2);
  pen.strokeStyle = pen.fillStyle = "#fff";
  pen.textAlign = "center";
  pen.textBaseline = "middle";
  pen.font = `700 ${Math.round(0.118 * scale)}px "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif`;
  // Fifty marks, for the even numbers of a hundred. The numbers go round the way a clock's do.
  for (let mark = 0; mark < 100; mark += 2) {
    pen.save();
    pen.rotate(mark * NOTCH);
    const tens = mark % 10 === 0;
    pen.lineWidth = (tens ? 0.02 : 0.011) * scale;
    pen.beginPath();
    pen.moveTo(0, -0.805 * scale);
    pen.lineTo(0, -(tens ? 0.735 : 0.765) * scale);
    pen.stroke();
    if (tens) pen.fillText(String(mark), 0, -0.662 * scale);
    pen.restore();
  }
  pen.lineWidth = 0.026 * scale;
  pen.lineCap = "round";
  pen.beginPath();
  pen.moveTo(0, -0.11 * scale);
  pen.lineTo(0, -0.235 * scale);
  pen.stroke();
  return picture;
}

// Moving things about

const matrix = (...numbers: number[]): Mat4 => new Float32Array(numbers);
const shift = (x: number, y: number, z: number) => matrix(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1);

function turnX(angle: number) {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  return matrix(1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1);
}

function turnY(angle: number) {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  return matrix(c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1);
}

function turnZ(angle: number) {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  return matrix(c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
}

function lens(fieldOfView: number, aspect: number, near: number, far: number) {
  const f = 1 / Math.tan(fieldOfView / 2);
  return matrix(f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0);
}

/** One movement after another: the last named is done first. */
function chain(...moves: Mat4[]): Mat4 {
  return moves.reduce((a, b) => {
    const out = new Float32Array(16);
    for (let column = 0; column < 4; column++) {
      for (let row = 0; row < 4; row++) {
        let sum = 0;
        for (let k = 0; k < 4; k++) sum += (a[k * 4 + row] ?? 0) * (b[column * 4 + k] ?? 0);
        out[column * 4 + row] = sum;
      }
    }
    return out;
  });
}

// Light

const VERTEX = `
attribute vec3 aPoint;
attribute vec3 aNormal;
uniform mat4 uView;
uniform mat4 uPlace;
varying vec3 vPoint;
varying vec3 vNormal;
varying vec2 vPaint;

void main() {
  vec4 point = uPlace * vec4(aPoint, 1.0);
  vPoint = point.xyz;
  vNormal = (uPlace * vec4(aNormal, 0.0)).xyz;
  // The paint is looked up by where the point is on the dial before it turns.
  vPaint = aPoint.xy / ${(PAINT_REACH * 2).toFixed(3)} + 0.5;
  gl_Position = uView * point;
}`;

// Metal looks like metal because of what it reflects. With no room to reflect, one is made
// up: dark below, a soft sky above, a long lamp overhead and a thin one to the left.
const FRAGMENT = `
precision mediump float;
uniform vec3 uEye;
uniform vec3 uColor;
uniform float uMetal;
uniform float uGloss;
uniform float uPainted;
uniform float uLight;
uniform vec3 uGlow;
uniform sampler2D uPaint;
varying vec3 vPoint;
varying vec3 vNormal;
varying vec2 vPaint;

vec3 room(vec3 way) {
  vec3 color = mix(vec3(0.025, 0.028, 0.036), vec3(0.34, 0.38, 0.46), smoothstep(-0.35, 0.75, way.y));
  color += vec3(1.0, 0.98, 0.95) * smoothstep(0.5, 0.92, way.y) * smoothstep(-0.5, 0.35, way.z) * 0.95;
  color += vec3(0.7, 0.82, 1.0) * smoothstep(0.62, 0.97, -way.x) * smoothstep(-0.6, 0.2, way.y) * 0.55;
  color += vec3(1.0) * smoothstep(0.8, 0.99, way.x) * smoothstep(-0.2, 0.3, way.y) * 0.3;
  return color;
}

void main() {
  vec3 normal = normalize(vNormal);
  vec3 eye = normalize(uEye - vPoint);
  vec3 lamp = normalize(vec3(0.4, 0.85, 0.65));
  vec3 fill = normalize(vec3(-0.75, 0.15, 0.5));
  float facing = max(dot(normal, eye), 0.0);
  float edge = pow(1.0 - facing, 3.0);
  float lit = max(dot(normal, lamp), 0.0) * 0.8 + max(dot(normal, fill), 0.0) * 0.32 + 0.2;
  float shine = pow(max(dot(normal, normalize(lamp + eye)), 0.0), uGloss);
  vec3 mirrored = room(reflect(-eye, normal));

  vec3 color = uColor * lit * (1.0 - 0.62 * uMetal);
  color += uColor * mirrored * uMetal * 1.15;
  color += mirrored * edge * 0.4;
  color += mix(vec3(1.0), uColor, uMetal) * shine * 0.75;
  // Paint is dull and white, whatever it is on.
  float painted = texture2D(uPaint, vPaint).r * uPainted;
  color = mix(color, vec3(0.93, 0.94, 0.96) * (0.34 + 0.7 * lit), painted);
  // A light is its own color, whatever falls on it.
  gl_FragColor = vec4(mix(color, uGlow, uLight), 1.0);
}`;

interface Part {
  points: WebGLBuffer;
  normals: WebGLBuffer;
  triangles: WebGLBuffer;
  count: number;
  material: Material;
  /** Whether it turns with the dial. */
  turns: boolean;
  /** For the lights themselves: how bright when the lights are low, and when they are full. */
  shines: [number, number] | null;
}

/** A value that is pulled towards a target, and swings a little on the way. */
class Spring {
  value = 0;
  speed = 0;
  constructor(
    private pull: number,
    private drag: number,
  ) {}
  step(seconds: number, target: number, pull = this.pull, drag = this.drag) {
    this.speed += (pull * (target - this.value) - drag * this.speed) * seconds;
    this.value += this.speed * seconds;
  }
  rest(at: number) {
    this.value = at;
    this.speed = 0;
  }
}

/** The nearest place to `angle` where the dial shows zero. */
const zeroNear = (angle: number) => Math.round(angle / TURN) * TURN;

/** How far the nth press of a key turns the dial, in marks. It depends on nothing but n. */
const turnFor = (n: number) => (n % 2 === 0 ? 1 : -1) * (9 + ((n * 37) % 17));

/** Null if this PC cannot draw it, which leaves the caller to show a plain picture. */
export function createLockScene(canvas: HTMLCanvasElement): LockScene | null {
  const context = canvas.getContext("webgl", { alpha: true, antialias: true, depth: true, powerPreference: "low-power" });
  if (!context) return null;
  const gl: WebGLRenderingContext = context;

  const compile = (kind: number, source: string) => {
    const shader = gl.createShader(kind);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null;
  };
  const vertex = compile(gl.VERTEX_SHADER, VERTEX);
  const fragment = compile(gl.FRAGMENT_SHADER, FRAGMENT);
  const program = gl.createProgram();
  if (!vertex || !fragment || !program) return null;
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;

  const buffers: WebGLBuffer[] = [];
  const buffer = (target: number, data: Float32Array | Uint16Array) => {
    const made = gl.createBuffer();
    gl.bindBuffer(target, made);
    gl.bufferData(target, data, gl.STATIC_DRAW);
    buffers.push(made);
    return made;
  };
  const part = (mesh: Mesh, material: Material, turns: boolean, shines: Part["shines"] = null): Part => ({
    points: buffer(gl.ARRAY_BUFFER, new Float32Array(mesh.points.flat())),
    normals: buffer(gl.ARRAY_BUFFER, new Float32Array(mesh.normals.flat())),
    triangles: buffer(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(mesh.triangles)),
    count: mesh.triangles.length,
    material,
    turns,
    shines,
  });

  const still = rimShapes();
  const turning = dialShapes();
  const parts = [
    part(still.ring, MATERIALS.rim, false),
    part(still.back, MATERIALS.back, false),
    // The line around the dial is nearly dark until something happens. The mark is always lit.
    part(still.line, MATERIALS.light, false, [0, 0.95]),
    part(still.mark, MATERIALS.light, false, [0.75, 1]),
    part(turning.face, MATERIALS.dial, true),
    part(turning.knob, MATERIALS.knob, true),
  ];

  const painted = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, painted);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, paint());
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const where = {
    point: gl.getAttribLocation(program, "aPoint"),
    normal: gl.getAttribLocation(program, "aNormal"),
    view: gl.getUniformLocation(program, "uView"),
    place: gl.getUniformLocation(program, "uPlace"),
    eye: gl.getUniformLocation(program, "uEye"),
    color: gl.getUniformLocation(program, "uColor"),
    metal: gl.getUniformLocation(program, "uMetal"),
    gloss: gl.getUniformLocation(program, "uGloss"),
    painted: gl.getUniformLocation(program, "uPainted"),
    light: gl.getUniformLocation(program, "uLight"),
    glow: gl.getUniformLocation(program, "uGlow"),
    paint: gl.getUniformLocation(program, "uPaint"),
  };

  // What moves, and how readily.
  /** How far the dial is turned. Zero, or any whole turn, has the zero at the top. */
  const angle = new Spring(95, 13);
  /** The dial gives a little under a press. */
  const press = new Spring(340, 17);
  /** Towards one: turned to face the viewer squarely and brought forward, once it has opened. */
  const facing = new Spring(150, 15);
  /** The color of the lights, and how bright they are between low and full. */
  const light: Vec3 = [...BLUE];
  let level = 0;
  let aim = 0;
  let pulse = 0;
  let time = 0;
  let taps = -1;
  let phase: GatePhase = "idle";
  let failedAt = -10;

  const lights = (input: LockInput): [Vec3, number] =>
    input.phase === "failed" ? [RED, 1] : input.phase === "open" ? [GREEN, 1] : [BLUE, (input.filled ? 0.42 : 0.2) + 0.58 * pulse];

  function step(seconds: number, input: LockInput) {
    time += seconds;
    if (taps < 0) taps = input.taps;
    // A key was pressed: the dial is turned on, one way and then the other.
    for (; taps < input.taps; taps++) {
      aim += turnFor(taps) * NOTCH;
      press.speed += 1.1;
      pulse = 1;
    }
    if (input.phase !== phase) {
      // Wrong: straight back to zero. Right: on round to zero, the way it was going.
      if (input.phase === "failed") {
        failedAt = time;
        aim = zeroNear(angle.value);
      } else if (input.phase === "open") {
        aim = Math.ceil((angle.value + 0.5) / TURN) * TURN;
      }
      phase = input.phase;
    }
    // Round and round while the password is being checked.
    if (phase === "busy") aim = angle.value + 0.55;
    // An emptied field puts the dial back to zero.
    else if (phase === "idle" && !input.filled) aim = zeroNear(aim);

    if (phase === "open") angle.step(seconds, aim, 230, 26);
    else angle.step(seconds, aim);
    press.step(seconds, 0);
    facing.step(seconds, phase === "open" ? 1 : 0);
    pulse = Math.max(0, pulse - seconds * 3.2);
    const near = 1 - Math.exp(-seconds * 12);
    const [color, bright] = lights(input);
    color.forEach((wanted, i) => (light[i] = (light[i] ?? 0) + (wanted - (light[i] ?? 0)) * near));
    level += (bright - level) * near;
  }

  function settle(input: LockInput) {
    time = 0;
    taps = input.taps;
    phase = input.phase;
    failedAt = -10;
    pulse = 0;
    // A still picture shows that something has been typed by a dial that is off zero.
    aim = input.filled && phase !== "open" && phase !== "failed" ? 27 * NOTCH : 0;
    angle.rest(aim);
    press.rest(0);
    facing.rest(phase === "open" ? 1 : 0);
    const [color, bright] = lights(input);
    color.forEach((wanted, i) => (light[i] = wanted));
    level = bright;
  }

  function draw() {
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    const [width, height] = [Math.round(canvas.clientWidth * scale), Math.round(canvas.clientHeight * scale)];
    if (width === 0 || height === 0) return;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(program);

    const since = time - failedAt;
    const shake = Math.sin(since * 42) * 0.07 * Math.exp(-since * 5.5);
    const turned = 1 - Math.max(0, Math.min(1.15, facing.value));
    // It sways a very little, so that the light moves across the metal.
    const whole = chain(
      shift(shake, 0, 0.45 * facing.value),
      turnX((VIEW.pitch + 0.025 * Math.sin(time * 0.8)) * turned),
      turnY((VIEW.yaw + 0.045 * Math.sin(time * 0.6)) * turned),
    );
    // The numbers go round like a clock's, so a turn that raises them goes the other way.
    const dial = chain(whole, shift(0, 0, -0.03 * Math.max(0, press.value)), turnZ(angle.value));

    gl.uniformMatrix4fv(where.view, false, chain(lens(VIEW.fieldOfView, width / height, 1, 20), shift(0, 0, -VIEW.distance)));
    gl.uniform3f(where.eye, 0, 0, VIEW.distance);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, painted);
    gl.uniform1i(where.paint, 0);
    gl.enableVertexAttribArray(where.point);
    gl.enableVertexAttribArray(where.normal);
    for (const p of parts) {
      gl.uniformMatrix4fv(where.place, false, p.turns ? dial : whole);
      gl.uniform3f(where.color, ...p.material.color);
      gl.uniform1f(where.metal, p.material.metal);
      gl.uniform1f(where.gloss, p.material.gloss);
      gl.uniform1f(where.painted, p.material.painted ? 1 : 0);
      const shine = p.shines ? p.shines[0] + (p.shines[1] - p.shines[0]) * level : 0;
      gl.uniform1f(where.light, p.shines ? 1 : 0);
      gl.uniform3f(where.glow, light[0] * shine, light[1] * shine, light[2] * shine);
      gl.bindBuffer(gl.ARRAY_BUFFER, p.points);
      gl.vertexAttribPointer(where.point, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, p.normals);
      gl.vertexAttribPointer(where.normal, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, p.triangles);
      gl.drawElements(gl.TRIANGLES, p.count, gl.UNSIGNED_SHORT, 0);
    }
  }

  return {
    step,
    settle,
    draw,
    // The canvas keeps its context, so that the scene can be made on it again.
    dispose() {
      buffers.forEach((made) => gl.deleteBuffer(made));
      gl.deleteTexture(painted);
      gl.deleteProgram(program);
      gl.deleteShader(vertex);
      gl.deleteShader(fragment);
    },
  };
}
