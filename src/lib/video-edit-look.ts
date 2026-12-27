/**
 * A shot's colour, put on by the graphics card. Safari has no `filter` on a canvas, so the same few
 * multipliers run in a small WebGL program instead, and the player and the export get one answer in
 * every browser. Where there is no WebGL the canvas's own filter stands in, close but not equal.
 */
import type { VideoEditLook } from './video-edit-doc';
import { lookNumbers, type Size } from './video-edit-frame';

const VERTEX = 'attribute vec2 p; varying vec2 v; void main() { v = vec2(p.x + 1.0, 1.0 - p.y) / 2.0; gl_Position = vec4(p, 0.0, 1.0); }';
const FRAGMENT = `precision mediump float; varying vec2 v; uniform sampler2D s; uniform vec3 gain; uniform float contrast; uniform float colour; uniform vec3 parts; uniform vec3 from; uniform vec3 to; uniform float reach; uniform vec4 area; uniform float kept; uniform float much;
const vec3 EYE = vec3(0.2126, 0.7152, 0.0722);
vec3 hsv(vec3 c) {
  vec4 p = mix(vec4(c.bg, -1.0, 2.0 / 3.0), vec4(c.gb, 0.0, -1.0 / 3.0), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + 0.0001)), d / (q.x + 0.0001), q.x);
}
vec3 rgb(vec3 c) {
  vec3 p = abs(fract(c.xxx + vec3(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0);
  return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y);
}
void main() {
  vec4 c = texture2D(s, v);
  vec3 a = c.a > 0.0 ? c.rgb / c.a : c.rgb;
  vec3 filmed = a;
  a = a * gain;
  a = (a - 0.5) * contrast + 0.5;
  a = clamp(mix(vec3(dot(a, EYE)), a, colour), 0.0, 1.0);
  float l = dot(a, EYE);
  float dark = 1.0 - smoothstep(0.0, 0.5, l);
  float light = smoothstep(0.5, 1.0, l);
  float lift = (dark * parts.x + (1.0 - dark - light) * parts.y + light * parts.z) * 0.6;
  a = lift > 0.0 ? a + lift * (1.0 - a) * mix(0.8, 0.55, dark) : a * (1.0 + lift);
  if (reach > 0.0) {
    vec3 h = hsv(a);
    float away = abs(fract(h.x - from.x + 0.5) - 0.5);
    float there = (1.0 - smoothstep(reach * 0.55, reach, away)) * smoothstep(0.08, 0.22, h.y) * smoothstep(0.02, 0.1, h.z);
    vec3 other = rgb(vec3(to.x, clamp(h.y * (to.y + 0.02) / (from.y + 0.02), 0.0, 1.0), h.z));
    float was = dot(a, EYE);
    float is = dot(other, EYE) + 0.001;
    float brighter = clamp((to.z + 0.1) / (from.z + 0.1), 0.35, 2.2);
    other = clamp(other * (was / is) * brighter, 0.0, 1.0);
    a = mix(a, other, there);
  }
  if (kept > 0.5) {
    float there = 1.0 - smoothstep(0.7, 1.0, length((v - area.xy) / area.zw));
    a = mix(filmed, a, kept > 1.5 ? there : 1.0 - there);
  }
  a = mix(filmed, a, much);
  gl_FragColor = vec4(clamp(a, 0.0, 1.0) * c.a, c.a);
}`;

/** Nothing larger is worth it where a picture is shown whole: a 1080p film shows no more of it than this. */
const LONGEST = 1920;
/** One that is seen closer is coloured at its own size, up to this. */
const LONGEST_CLOSE = 4096;

export interface EditLookMaker {
  /** The picture with its colour on, or with so `much` of it (0 to 1), good until the next call. `across` is how long its longer side is drawn. Null where this browser can do neither. */
  apply(image: TexImageSource & CanvasImageSource, size: Size, look: VideoEditLook, much?: number, across?: number): HTMLCanvasElement | null;
  dispose(): void;
}

const PLACES = ['gain', 'contrast', 'colour', 'parts', 'from', 'to', 'reach', 'area', 'kept', 'much'] as const;
type Program = { gl: WebGLRenderingContext; at: Record<(typeof PLACES)[number], WebGLUniformLocation | null> };

function program(canvas: HTMLCanvasElement): Program | null {
  const gl = canvas.getContext('webgl', { premultipliedAlpha: true, preserveDrawingBuffer: true, alpha: true });
  if (!gl) return null;
  const shader = (type: number, source: string): WebGLShader | null => {
    const made = gl.createShader(type);
    if (!made) return null;
    gl.shaderSource(made, source);
    gl.compileShader(made);
    return gl.getShaderParameter(made, gl.COMPILE_STATUS) ? made : null;
  };
  const vertex = shader(gl.VERTEX_SHADER, VERTEX);
  const fragment = shader(gl.FRAGMENT_SHADER, FRAGMENT);
  const linked = gl.createProgram();
  if (!vertex || !fragment || !linked) return null;
  gl.attachShader(linked, vertex);
  gl.attachShader(linked, fragment);
  gl.linkProgram(linked);
  if (!gl.getProgramParameter(linked, gl.LINK_STATUS)) return null;
  gl.useProgram(linked);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const place = gl.getAttribLocation(linked, 'p');
  gl.enableVertexAttribArray(place);
  gl.vertexAttribPointer(place, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const [name, value] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) {
    gl.texParameteri(gl.TEXTURE_2D, name, value);
  }
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  return { gl, at: Object.fromEntries(PLACES.map((name) => [name, gl.getUniformLocation(linked, name)])) as Program['at'] };
}

export function createEditLookMaker(): EditLookMaker {
  let canvas: HTMLCanvasElement | null = null;
  let made: Program | null | undefined;
  let plain: CanvasRenderingContext2D | null = null;

  const byFilter = (image: CanvasImageSource, size: Size, look: VideoEditLook, much: number): HTMLCanvasElement | null => {
    if (!plain) {
      canvas = document.createElement('canvas');
      plain = canvas.getContext('2d');
    }
    const context = plain;
    if (!context || !canvas || !('filter' in context)) return null;
    canvas.width = size.width;
    canvas.height = size.height;
    const { gain, contrast, colour, area: [x, y, across, down], kept } = lookNumbers(look);
    // The parts of the light and a single colour are beyond it, and an oval's edge is hard.
    const coloured = `brightness(${gain}) contrast(${contrast}) saturate(${colour})${look.warmth > 0 ? ` sepia(${(look.warmth / 100) * 0.35})` : ''}`;
    const lay = (filter: string, inOval: boolean, part = 1) => {
      context.save();
      if (inOval) {
        context.beginPath();
        context.ellipse(x * size.width, y * size.height, across * size.width, down * size.height, 0, 0, 2 * Math.PI);
        context.clip();
      }
      context.filter = filter;
      context.globalAlpha = part;
      context.drawImage(image, 0, 0, size.width, size.height);
      context.restore();
    };
    if (kept === 2 || much < 1) lay('none', false);
    lay(coloured, kept === 2, much);
    if (kept === 1) lay('none', true);
    return canvas;
  };

  return {
    apply(image, natural, look, much = 1, across = 0) {
      const shrink = Math.min(1, (across > LONGEST ? LONGEST_CLOSE : LONGEST) / Math.max(natural.width, natural.height));
      const size: Size = { width: Math.max(2, Math.round(natural.width * shrink)), height: Math.max(2, Math.round(natural.height * shrink)) };
      if (made === undefined) {
        canvas = document.createElement('canvas');
        made = program(canvas);
      }
      // A card that was taken away (a laptop asleep, too many pages) is asked for again.
      if (made && made.gl.isContextLost()) {
        canvas = document.createElement('canvas');
        made = program(canvas);
      }
      if (!made || !canvas) return byFilter(image, size, look, much);
      const { gl, at } = made;
      if (canvas.width !== size.width || canvas.height !== size.height) {
        canvas.width = size.width;
        canvas.height = size.height;
        gl.viewport(0, 0, size.width, size.height);
      }
      const numbers = lookNumbers(look);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      gl.uniform3f(at.gain, numbers.gain * numbers.red, numbers.gain, numbers.gain * numbers.blue);
      gl.uniform1f(at.contrast, numbers.contrast);
      gl.uniform1f(at.colour, numbers.colour);
      gl.uniform3f(at.parts, ...numbers.parts);
      gl.uniform3f(at.from, ...numbers.from);
      gl.uniform3f(at.to, ...numbers.to);
      gl.uniform1f(at.reach, numbers.reach);
      gl.uniform4f(at.area, ...numbers.area);
      gl.uniform1f(at.kept, numbers.kept);
      gl.uniform1f(at.much, much);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return canvas;
    },
    dispose() {
      if (made) made.gl.getExtension('WEBGL_lose_context')?.loseContext();
      made = undefined;
      plain = null;
      canvas = null;
    },
  };
}
