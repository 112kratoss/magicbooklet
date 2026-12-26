/**
 * A shot's colour, put on by the graphics card. Safari has no `filter` on a canvas, so the same few
 * multipliers run in a small WebGL program instead, and the player and the export get one answer in
 * every browser. Where there is no WebGL the canvas's own filter stands in, close but not equal.
 */
import type { VideoEditLook } from './video-edit-doc';
import { lookNumbers, type Size } from './video-edit-frame';

const VERTEX = 'attribute vec2 p; varying vec2 v; void main() { v = vec2(p.x + 1.0, 1.0 - p.y) / 2.0; gl_Position = vec4(p, 0.0, 1.0); }';
const FRAGMENT = `precision mediump float; varying vec2 v; uniform sampler2D s; uniform vec3 gain; uniform float contrast; uniform float colour;
void main() {
  vec4 c = texture2D(s, v);
  vec3 a = c.a > 0.0 ? c.rgb / c.a : c.rgb;
  a = a * gain;
  a = (a - 0.5) * contrast + 0.5;
  a = mix(vec3(dot(a, vec3(0.2126, 0.7152, 0.0722))), a, colour);
  gl_FragColor = vec4(clamp(a, 0.0, 1.0) * c.a, c.a);
}`;

/** Nothing larger is worth it: a 1080p film shows no more of a picture than this. */
const LONGEST = 1920;

export interface EditLookMaker {
  /** The picture with its colour on, good until the next call. Null where this browser can do neither. */
  apply(image: TexImageSource & CanvasImageSource, size: Size, look: VideoEditLook): HTMLCanvasElement | null;
  dispose(): void;
}

type Program = { gl: WebGLRenderingContext; gain: WebGLUniformLocation | null; contrast: WebGLUniformLocation | null; colour: WebGLUniformLocation | null };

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
  return { gl, gain: gl.getUniformLocation(linked, 'gain'), contrast: gl.getUniformLocation(linked, 'contrast'), colour: gl.getUniformLocation(linked, 'colour') };
}

export function createEditLookMaker(): EditLookMaker {
  let canvas: HTMLCanvasElement | null = null;
  let made: Program | null | undefined;
  let plain: CanvasRenderingContext2D | null = null;

  const byFilter = (image: CanvasImageSource, size: Size, look: VideoEditLook): HTMLCanvasElement | null => {
    if (!plain) {
      canvas = document.createElement('canvas');
      plain = canvas.getContext('2d');
    }
    if (!plain || !canvas || !('filter' in plain)) return null;
    canvas.width = size.width;
    canvas.height = size.height;
    const { gain, contrast, colour } = lookNumbers(look);
    plain.filter = `brightness(${gain}) contrast(${contrast}) saturate(${colour})${look.warmth > 0 ? ` sepia(${(look.warmth / 100) * 0.35})` : ''}`;
    plain.drawImage(image, 0, 0, size.width, size.height);
    return canvas;
  };

  return {
    apply(image, natural, look) {
      const shrink = Math.min(1, LONGEST / Math.max(natural.width, natural.height));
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
      if (!made || !canvas) return byFilter(image, size, look);
      const { gl } = made;
      if (canvas.width !== size.width || canvas.height !== size.height) {
        canvas.width = size.width;
        canvas.height = size.height;
        gl.viewport(0, 0, size.width, size.height);
      }
      const numbers = lookNumbers(look);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      gl.uniform3f(made.gain, numbers.gain * numbers.red, numbers.gain, numbers.gain * numbers.blue);
      gl.uniform1f(made.contrast, numbers.contrast);
      gl.uniform1f(made.colour, numbers.colour);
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
