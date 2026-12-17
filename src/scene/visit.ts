// Ported from RhineLabUI. Copyright (c) 2026 LBEILC, MIT.
import * as THREE from "three";
import { sampleCurve } from "./decryption";
import { VisitRotors } from "./visit-rotors";
import { VisitStock } from "./visit-stock";
import { lightWell } from "./visit-finish";
import { VisitHero } from "./visit-hero";
import { VisitLighting, rackId, rackVertex, railExposure, trayCount, sampleCount } from "./visit-lighting";
import type { SceneOptions } from "../shared/contract";

type Shader = Parameters<THREE.Material["onBeforeCompile"]>[0];

// This format embeds GLSL. Reject corrupt bytes before installing any shader
// hooks, including on HTTP sites where SubtleCrypto may be unavailable.
function verify(buffer: ArrayBuffer, fnv1a: number) {
  const bytes = new Uint8Array(buffer);
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) hash = Math.imul(hash ^ bytes[i], 0x01000193);
  if ((hash >>> 0) !== fnv1a) throw Error("Unexpected Visit asset");
}

export async function loadVisit(options: SceneOptions, filtering: number) {
  try {
    const data = await options.visitData;
    if (!data) return;
    verify(data.lighting, 0xc9b63ba5);
    verify(data.stock, 0xedc8c9ca);
    verify(data.hero, 0x7cdee3dc);
    const visit = new Visit(data.lighting);
    const decode = (bytes: ArrayBuffer) => JSON.parse(new TextDecoder().decode(bytes));
    const hero = new VisitHero(decode(data.hero), visit);
    visit.stock = new VisitStock(decode(data.stock), filtering, hero);
    visit.lighting.insert = visit.stock.insert(options.labelBrand, options.index.records[0]?.id ?? "");
    if (data.rotors) options.rotorData = Promise.resolve(data.rotors);
    return visit;
  } catch (error) {
    console.warn("Visit unavailable, using standard materials", error);
  } finally {
    options.visitData = undefined;
  }
}

export function decodeRotors(buffer: ArrayBuffer) {
  verify(buffer, 0x8d1988bd);
  return new VisitRotors(buffer);
}

export class Visit {
  rotors?: VisitRotors;
  readonly lighting: VisitLighting;
  stock!: VisitStock;
  readonly tray: THREE.BufferGeometry;
  readonly material = new THREE.MeshBasicMaterial({
    side: THREE.DoubleSide,
  });
  private readonly values = new Float32Array(13);
  private readonly frame = { value: 789 };
  private readonly heights: Int16Array;
  readonly pitch = { value: 0.62 };
  private readonly samples: Float32Array;
  private readonly opening = { value: 0 };
  private readonly fogStrength = { value: 1 };
  private readonly softness = { value: new THREE.Vector4() };
  private readonly light: THREE.DataTexture;
  private readonly ramps: THREE.DataTexture;
  constructor(buffer: ArrayBuffer) {
    const format = new DataView(buffer).getUint32(0);
    const count = trayCount;
    if (format !== 0x524c4632)
      throw Error("Invalid Visit data");
    let offset = 4;
    function lut(w: number, h: number) {
      const tex = new THREE.DataTexture(
        new Uint8Array(buffer, offset, 4 * w * h),
        w,
        h,
      );
      offset += 4 * w * h;
      tex.minFilter = tex.magFilter = THREE.LinearFilter;
      tex.needsUpdate = true;
      return tex;
    }
    const width = sampleCount;
    this.light = lut(width, count);
    this.heights = new Int16Array(buffer, offset, width * count);
    offset += width * count * 2;
    this.ramps = lut(256, 22);
    this.samples = new Float32Array(buffer, offset, 352 * 13);
    offset += 352 * 13 * 4;
    function unpack() {
      const count = new DataView(buffer, offset);
      const n = count.getUint32(0, true),
        m = count.getUint32(4, true);
      offset += 8;
      const src = new Int16Array(buffer, offset, n * 4);
      offset += 8 * n;
      const pos = new Float32Array(n * 3),
        part = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        pos[3 * i] = src[4 * i] / 8000;
        pos[3 * i + 1] = src[4 * i + 1] / 8000;
        pos[3 * i + 2] = src[4 * i + 2] / 32000;
        part[i] = src[4 * i + 3];
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      geo.setAttribute("visitPart", new THREE.BufferAttribute(part, 1));
      geo.setIndex(
        new THREE.BufferAttribute(new Uint16Array(buffer, offset, m), 1),
      );
      offset += 2 * m;
      geo.computeVertexNormals();
      return geo;
    }
    this.tray = unpack();
    // Skip the alternate insert mesh in the packed file. The GLB provides fallback reels.
    const insert = new DataView(buffer, offset);
    offset += 8 + 8 * insert.getUint32(0, true) + 2 * insert.getUint32(4, true);
    this.lighting = new VisitLighting(buffer, offset);
    this.material.name = "Visit / laminate";
    this.material.onBeforeCompile = (shader) => {
      this.bindRack(shader);
      shader.vertexShader = "attribute float visitId;\nuniform float visitOpening;\n" +
        vertex + shader.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\n" + rackVertex);
      shader.uniforms.visitWell = { value: this.lighting.finish.well };
      shader.uniforms.visitFog = this.fogStrength;
      // MeshBasicMaterial supplies -mvPosition.z and converts fogColor to
      // the target space (linear before OutputPass, sRGB on the low canvas).
      shader.fragmentShader = header + this.lighting.program + lightWell + "uniform float visitFog;\n" +
        shader.fragmentShader.replace(
          "#include <opaque_fragment>",
          "outgoingLight=laminate();\n#include <opaque_fragment>",
        ).replace("#include <fog_fragment>", `
          #ifdef USE_FOG
          float haze=visitFog*smoothstep(fogNear,fogFar,vFogDepth);
          vec3 backdrop=fogColor;
          if(visitTime<738.){
            vec2 uv=.5+.5*visitScreen.xy/visitScreen.w;
            // Follow the authored sweep, fading the rightmost rails even
            // on tiers without lens diffusion.
            float edge=visitWell.x+.08;
            haze=smoothstep(edge-.17,edge+.16,uv.x)*smoothstep(673.,679.,visitTime)
              *(1.-smoothstep(705.,738.,visitTime));
            if(visitStandard) backdrop=wallColor(uv,fogColor);
          }
          gl_FragColor.rgb=mix(gl_FragColor.rgb,backdrop,haze);
          #endif
        `);
    };
  }
  private bindRack(shader: Shader) {
    shader.uniforms.visitStandard = this.lighting.finish.standard;
    shader.uniforms.visitInsert = { value: this.lighting.insert };
    shader.uniforms.visitInk = { value: this.lighting.finish.ink };
    Object.assign(shader.uniforms, {
      visitLight: { value: this.light },
      visitRamps: { value: this.ramps },
      visitValues: { value: this.values },
      visitPitch: this.pitch,
      visitTime: this.frame,
      visitOpening: this.opening,
    });
  }

  // Start each lifting shell at the rack's actual material, including side
  // shading and top light. A returning copy runs this same blend backwards.
  blendRack(shader: Shader, surface: string) {
    this.bindRack(shader);
    // Keep the same uniform bindings when Three reuses either program, but
    // leave the tray node graph out of close-ups and the turntable entirely.
    const rackOnly = (source: string) => `\n#ifdef RHINE_RACK\n${source}\n#endif\n`;
    const layer = surface === "Index_Inlay" ? "(abs(normal.y)>.7?3.:4.)"
      : surface === "Titanium_Fasteners" ? "13."
      : "(abs(normal.z)>.7?0.:abs(normal.y)>.7?1.:2.)";
    shader.vertexShader = rackOnly(vertex + "uniform float rhineTheme;") +
      shader.vertexShader.replace("#include <project_vertex>", `
        #include <project_vertex>
        #ifdef RHINE_RACK
        {
          visitCoord=clamp(vec3((position.x+2.502)/5.002,(.1792-position.z)/.3142,position.y/3.7023),0.,1.);
          visitScreen=gl_Position;
          visitLayer=${layer};
          visitDark=rhineTheme;
          vec2 rail=vec2(modelMatrix[3].x/5.2,(modelMatrix[3].z+2.17)/visitPitch);
          float t=visitTime-673.-.5*max(0.,visitTime-771.);
          ${railExposure}
        }
        #endif
      `);
    shader.fragmentShader = rackOnly(header + this.lighting.program) +
      shader.fragmentShader.replace("#include <opaque_fragment>", `
        #ifdef RHINE_RACK
        if(archiveQuality<1.)
          outgoingLight=mix(laminate(),outgoingLight,archiveQuality);
        #endif
        #include <opaque_fragment>
      `);
  }
  installFocus(mat: THREE.ShaderMaterial) {
    mat.uniforms.visitLens = this.softness;
    mat.uniforms.visitTrail = { value: this.lighting.finish.trail };
    mat.fragmentShader =
      "uniform vec4 visitLens;\nuniform vec2 visitTrail;\n" +
      mat.fragmentShader
        .replace(
          "vec2 dofblur9",
          `
      // Use the existing 41 taps. The mask affects optics only, never HUD text.
      vec2 edge=abs(vUv*2.-1.);
      float margin=dot(edge*edge,edge*edge);
      float diffusion=visitLens.x+visitLens.y*min(1.,margin+.45*smoothstep(.55,1.,1.-vUv.y));
      dofblur=vec2(min(maxblur,max(abs(dofblur.x)*visitLens.z,diffusion/768.)));
      dofblur=sqrt(dofblur*dofblur+visitTrail*visitTrail);
      vec2 dofblur9`,
        )
        .replace(
          "gl_FragColor.a = 1.0;",
          `
      gl_FragColor.rgb=mix(gl_FragColor.rgb,vec3(1.26,1.22,1.19),visitLens.w*min(1.,margin));
      gl_FragColor.a = 1.0;`,
        );
  }
  height(lane: number, row: number) {
    const i = rackId(lane, row) * sampleCount;
    const f = this.frame.value;
    const t = f - 673 - .5 * Math.max(0, f - 771);
    return (
      THREE.MathUtils.lerp(
        this.heights[i + Math.floor(t)],
        this.heights[i + Math.ceil(t)],
        t % 1,
      ) / 2048
    );
  }
  update(source: number | null, detail: number, dark: number) {
    const settle = source === null ? 1 : THREE.MathUtils.smoothstep(source, 756, 792);
    this.fogStrength.value = settle;
    const f = THREE.MathUtils.lerp(source ?? 789, 789, settle);
    this.frame.value = f;
    this.stock.update(THREE.MathUtils.lerp(source ?? 900, 900, settle));
    this.stock.hero.update(source, settle);
    this.lighting.update(source);
    this.pitch.value = THREE.MathUtils.lerp(.62, sampleCurve([[673, .448], [740, .448], [765, .413]], f), this.lighting.blend);
    this.opening.value = this.lighting.blend;
    const i = Math.floor(f) - 673;
    for (let j = 0; j < 13; j++)
      this.values[j] = THREE.MathUtils.lerp(
        this.samples[i * 13 + j],
        this.samples[Math.min(351, i + 1) * 13 + j],
        f % 1,
      );
    const blur = this.softness.value;
    blur.set(.78 * (1 - detail), 1.1 * (1 - detail), 1.15, .05 * (1 - dark) * (1 - detail));
    if (source !== null) {
      const a = sampleCurve([[673, 1.4], [698, 3.2], [709, 1.6], [730, 1.2], [744, 2.7], [758, 2.25], [785, 1.62], [828, 1.15]], source);
      const b = sampleCurve([[673, 2.5], [699, 5.2], [711, 3.1], [742, 5.8], [759, 4], [789, 2.3], [842, 1.2]], source);
      const sharp = THREE.MathUtils.smoothstep(source, 756, 779);
      blur.lerp(this.filmBlur.set(a * 1.18 * (1 - .79 * sharp), b * 1.17, 2.01 * (1 - .93 * sharp), b * .043 * (1 - dark)), 1 - settle);
    }
    this.lighting.finish.update(source, dark, blur);
    blur.z = THREE.MathUtils.lerp(blur.z, 1, this.lighting.blend);
  }
  private readonly filmBlur = new THREE.Vector4();

  dispose() {
    this.rotors?.dispose();
    this.lighting.finish.dispose();
    this.lighting.insert?.dispose();
    this.stock.mould.dispose();
    this.light.dispose();
    this.ramps.dispose();
  }
}

const varyings = `
varying vec3 visitCoord;
varying vec4 visitScreen;
varying float visitLayer;
varying float visitDark;
varying vec2 visitShelf;
varying vec4 visitExposure;
`;
const vertex =
  varyings +
  `
uniform sampler2D visitLight;
uniform float visitTime;
uniform float visitPitch;
attribute float visitPart;
attribute float archiveTheme;
`;

// Reimplement Archive • daylight through the trays. All 17 material slots
// share a draw call. Convert the Standard look back to pre-ACES scene values.
const header =
  varyings +
  `
uniform sampler2D visitRamps;
uniform float visitTime;
uniform float visitValues[13];
uniform float visitOpening;
vec3 ramp(float n,float u) {return texture2D(visitRamps,vec2((.5+255.*clamp(u,0.,1.))/256.,(n+.5)/22.)).rgb;}
float weight(float n,float u){return ramp(n,u).r;}
vec3 ink(float q){return mix(ramp(7.,q),ramp(8.,q),visitValues[0]);}
vec3 unmap(vec3 c){
  c=clamp(c,vec3(.005),vec3(.972));
  vec3 a=1.-.983729*c,b=.0245786-.432951*c;
  return (.6/1.05)*(-b+sqrt(b*b+4.*a*(.238081*c+.000090537)))/(2.*a);
}
`;
