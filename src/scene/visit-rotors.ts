// Ported and adapted from RhineLabUI (Copyright (c) 2026 LBEILC, MIT)
import * as THREE from "three";

// RLR2 streams are described by scripts/extract-rotors.py.
export class VisitRotors {
  readonly groups: THREE.BufferGeometry[] = [];
  readonly ramps: THREE.DataTexture;
  readonly counts: { meshes: number; curves: number; materials: number; triangles: number };

  constructor(buffer: ArrayBuffer) {
    const view = new DataView(buffer);
    let offset = 0;
    function take(bytes: number) {
      if (bytes > buffer.byteLength - offset) throw Error("Truncated Visit rotors");
      offset += bytes;
      return offset - bytes;
    }
    const read = () => view.getUint32(take(4), true);
    if (view.getUint32(take(4)) !== 0x524c5232) throw Error("Invalid RLR2 magic");
    const meshes = read(), curves = read(), materials = read(), width = read();
    if (meshes !== 82 || curves !== 107 || !materials || materials > 256 || ![64, 128].includes(width))
      throw Error("Invalid RLR2 header");
    const size = width * materials * 8;
    const pixels = new Uint8Array(buffer, take(size), size);
    let triangles = 0;
    for (let layer = 0; layer < 2; layer++) {
      const count = read(), length = read();
      if (count < 3 || count >= 65535 || !length || length % 3 || length > 90000)
        throw Error("Invalid rotor dimensions");
      const xyz = new Int16Array(buffer, take(count * 6), count * 3);
      const slots = new Uint8Array(buffer, take(count), count);
      const kinds = new Uint8Array(buffer, take(count), count);
      const positions = new Float32Array(count * 3);
      const generated = new Uint16Array(count * 3);
      const coating = new Uint8Array(count * 2);
      for (let i = 0; i < count; i++) {
        if (slots[i] >= materials || kinds[i] > 7) throw Error("Invalid rotor coating");
        coating[2*i] = slots[i];
        coating[2*i+1] = kinds[i];
        for (let j = 0; j < 3; j++) {
          const value = xyz[j*count+i] / 8000;
          if (value < [-2.5, 0, -.038][j] || value > [2.5, 3.71, .174][j])
            throw Error("Rotor outside dock");
          positions[3*i+j] = value;
        }
      }
      for (let axis = 0; axis < 3; axis++) {
        for (let i = 0; i < count; i++) {
          if (kinds[i] >= 1 && kinds[i] <= 5) generated[3*i+axis] = view.getUint16(take(2), true);
        }
      }
      const deltas = new Uint16Array(buffer, take(length * 2), length);
      const indices = new Uint16Array(length);
      let index = 0;
      for (let i = 0; i < length; i++) {
        index = (index + deltas[i]) & 0xffff;
        if (index >= count) throw Error("Invalid rotor index");
        indices[i] = index;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      geo.setAttribute("generated", new THREE.BufferAttribute(generated, 3, true));
      geo.setAttribute("coating", new THREE.BufferAttribute(coating, 2));
      geo.setIndex(new THREE.BufferAttribute(indices, 1));
      geo.computeBoundingSphere();
      this.groups.push(geo);
      triangles += length / 3;
    }
    if (offset !== buffer.byteLength) throw Error("Unexpected rotor geometry length");
    this.counts = { meshes, curves, materials, triangles };
    this.ramps = new THREE.DataTexture(pixels, width, materials * 2);
    this.ramps.minFilter = this.ramps.magFilter = THREE.LinearFilter;
    this.ramps.needsUpdate = true;
  }

  dispose() {
    for (const geometry of this.groups) geometry.dispose();
    this.ramps.dispose();
  }

  attach(group: THREE.Group) {
    return this.groups.map((geometry, i) => {
      const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
      mesh.userData.surface = "Visit_Rotor";
      mesh.name = i ? "Visit / lenses" : "Visit / drums";
      mesh.renderOrder = 24 + i;
      group.add(mesh);
      return mesh;
    });
  }

  prepare(mesh: THREE.Mesh) {
    // Three's glass captures only the opaque queue. Accumulate transmitted
    // emission there, after the substrate and before the cover samples it.
    const mat = new THREE.MeshBasicMaterial({
      side: THREE.DoubleSide, depthWrite: false, transparent: false,
      blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    mesh.material = mat;
    const amount = mesh.userData.appearance = { value: 0 };
    const night = mesh.userData.themeAmount = { value: 0 };
    mat.customProgramCacheKey = () => "visit-rotor-lut";
    mat.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, {
        visitPigments: { value: this.ramps }, materialCount: { value: this.counts.materials },
        rampWidth: { value: this.ramps.image.width }, showReels: amount, night,
      });
      shader.vertexShader = varying + "attribute vec3 generated; attribute vec2 coating;\n" +
        shader.vertexShader.replace("#include <project_vertex>", `
          #include <project_vertex>
          coord=generated;
          pigment=coating;
          ray=normalize((-mvPosition.xyz)*mat3(modelViewMatrix));
          point=position;
        `);
      shader.fragmentShader = varying + optics + shader.fragmentShader.replace(
        "#include <opaque_fragment>", "gl_FragColor=rotor();",
      );
    };
  }
}

const varying = `
varying vec3 coord,ray,point;
varying vec2 pigment;
`;

const optics = `
uniform sampler2D visitPigments;
uniform float rampWidth,materialCount,showReels,night;
vec4 rotor(){
  vec2 unit=coord.xy*2.-1.;
  float r=length(unit);
  float k=floor(pigment.y+.5);
  vec3 n=normalize(cross(dFdx(point),dFdy(point)));
  float a=smoothstep(.43,.96,length(ray.xy));
  float u=r;
  if(k==4.)u=coord.z;
  if(k==5.)u=.627-.508*atan(unit.y,-unit.x);
  if(k==6.)u=.5+.48*dot(n,vec3(.65,.72,.235));
  vec2 st=vec2((.5+(rampWidth-1.)*clamp(u,0.,1.))/rampWidth,(.5+2.*pigment.x)/(2.*materialCount));
  vec4 face=texture2D(visitPigments,st);
  vec4 slope=texture2D(visitPigments,st+vec2(0.,.5/materialCount));
  if(k==1.||k==2.)a=mix(k==1.?.162:.122,1.,a);
  vec4 c=mix(face,slope,a);
  if(k==1.||k==2.){
    // acetate.py: moving softbox and two lobes over the generated radius.
    vec2 axis=normalize(unit);
    float wave=sin(dot(coord,vec3(5.43,6.14,.22))+1.8+3.2*ray.x);
    float flash=pow(max(wave,0.),3.47)*.052;
    float cloud=sin(dot(coord.xy,vec2(13.,17.))+sin(28.*coord.y)*.84);
    flash+=pow(max(dot(axis,normalize(vec2(-.32,-.94)+ray.xy)),0.),6.)*(k==1.?.069:.027);
    c.rgb=mix(c.rgb*(1.+.048*cloud),vec3(.91,.89,.85),flash);
    c.a+=.068*pow(max(dot(axis,vec2(-.72,.69)),0.),3.1);
  }
  // The film uses Standard, the web renderer has one final ACES pass.
  // Precondition the emitted light so the dark channels aren't washed out.
  vec3 rgb=clamp(c.rgb,vec3(.004),vec3(.963));
  vec3 den=1.-.983729*rgb, num=.0245786-.432951*rgb;
  vec3 linear=(.6/1.05)*(-num+sqrt(num*num+4.*den*(.238081*rgb+.000090537)))/(2.*den);
  linear=mix(linear,c.rgb,.98*smoothstep(.63,.88,c.g));
  // Soften the daylight stack against the pale backing.
  c.rgb=mix(linear*.86+.10,c.rgb*vec3(.54,.60,.68)+.018,night);
  c.a=clamp(c.a,0.,1.)*showReels;
  return c;
}
`;
