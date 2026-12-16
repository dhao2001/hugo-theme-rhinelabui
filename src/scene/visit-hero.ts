// Ported from RhineLabUI. Copyright (c) 2026 LBEILC, MIT.
import * as THREE from "three";
import type { Visit } from "./visit";

type Graph = { frames: number[]; tracks: number[][]; code: string[]; ramps: string };
export type HeroData = { shell: Graph };
type Shader = Parameters<THREE.Material["onBeforeCompile"]>[0];

// Evaluate animated shell sockets at the shot time. The live viewer has no
// film clock, so use the held inspection lighting and the user's reveal front.
export class VisitHero {
  private readonly shell: Graph;
  private readonly values: Float32Array;
  private readonly opening = { value: 0 };
  private readonly rack: Pick<Visit, "blendRack">;

  constructor(data: HeroData, rack: Pick<Visit, "blendRack">) {
    this.rack = rack;
    this.shell = data.shell;
    if (this.shell.code.length !== 11) throw Error("Unexpected Visit cassette materials");
    this.values = new Float32Array(this.shell.tracks.length);
    this.update(null);
  }

  update(frame: number | null, settle = 1) {
    this.opening.value = 1 - settle;
    const { frames, tracks } = this.shell;
    const t = THREE.MathUtils.clamp((THREE.MathUtils.lerp(frame ?? 900, 900, settle) - frames[0]) / (frames[1] - frames[0]), 0, frames.length - 1);
    for (let i = 0; i < tracks.length; i++)
      this.values[i] = THREE.MathUtils.lerp(tracks[i][Math.floor(t)], tracks[i][Math.ceil(t)], t % 1);
  }

  private controls(shader: Shader) {
    shader.uniforms.heroControls = { value: this.values };
    return `
      uniform float heroControls[${this.values.length}];
      float heroKey(int i){return heroControls[i];}
      ${standard}
    `;
  }

  paper(shader: Shader) {
    shader.fragmentShader = this.controls(shader) + `
      vec4 paperLight(vec3 generated){${this.shell.code[4]}}
    ` + shader.fragmentShader.replace("#include <map_fragment>", `
      vec4 ink=texture2D(map,vMapUv);
      vec3 paper=paperLight(vec3(vMapUv,0.)).rgb;
      vec3 pigment=sRGBTransferEOTF(vec4(ink.rgb/max(ink.a,.0001),1.)).rgb;
      diffuseColor.rgb=heroLinear(mix(paper,pigment,ink.a));
    `);
  }

  shellMaterial(shader: Shader, name: string, plate: THREE.Texture) {
    const [veil, side, top, base, , tab, blade, bevel, reflected, pivot, resin] = this.shell.code;
    const lid = name === "Frosted_Polymer";
    const metal = name === "Titanium_Fasteners";
    const body = name === "Optical_Diffuser";
    const index = name === "Index_Inlay";
    Object.assign(shader.uniforms, {
      heroPlate: { value: plate }, opening: this.opening,
    });
    shader.vertexShader = "varying vec3 localPoint,localEye; varying vec4 gateClip;\n" +
      shader.vertexShader.replace("#include <project_vertex>", `
        #include <project_vertex>
        localPoint=position;
        localEye=normalize((-mvPosition.xyz)*mat3(modelViewMatrix));
        gateClip=gl_Position;
      `);
    const header = this.controls(shader) + `
      const float assembled = 1.; // The lightweight GLB stays assembled.
      uniform float opening;
      uniform sampler2D heroPlate;
      varying vec3 localPoint,localEye;
      varying vec4 gateClip;
      vec4 sideLight(vec3 generated){${side}}
      vec4 ridgeLight(){${top}}
      vec4 backing(){${base}}
      vec4 pressing(){${resin}}
      vec4 kraft(){${tab}}
    ` + (lid ? `
      vec4 emulsion(vec3 generated,vec2 parallax,float clearAtPoint){${veil}}
      vec4 shutter(){${blade}}
      vec4 glint(){${bevel}}
      vec4 reflection(){${reflected}}
      vec4 pinLight(){${pivot}}
    ` : "");
    const program = lid ? front : metal ? fastener :
      body ? "lit=pressing().rgb;" : index ? "lit=heroLinear(kraft().rgb);" :
        "lit=heroLinear(jacket);";
    shader.fragmentShader = header + shader.fragmentShader.replace("#include <opaque_fragment>", `{
      vec3 g=clamp(vec3(localPoint.x*.2+.5,.5-localPoint.z/.46,localPoint.y/3.7),0.,1.);
      vec3 jacket=mix(sideLight(g).rgb,ridgeLight().rgb,smoothstep(.99,1.,g.z));
      vec3 lit;
      ${program}
      // The timed opening still hands off under the original lift flare.
      float exposure=mix(1.,archiveQuality,opening);
      outgoingLight=mix(outgoingLight,lit,exposure*${lid ? "1." : "(1.-rhineTheme)"});
    }
    #include <opaque_fragment>`);
    this.rack.blendRack(shader, name);
  }
}

// Invert Three's output transform once, after the transparent emission stack.
// The backing and GLB reels share the linear transmission target.
const standard = `
vec3 heroLinear(vec3 color){
  const mat3 before=mat3(.59719,.076,.0284,.35458,.90834,.13383,.04823,.01566,.83777);
  const mat3 after=mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602);
  vec3 c=clamp(inverse(after)*color,vec3(.002),vec3(.98));
  vec3 a=1.-.983729*c,b=.0245786-.432951*c;
  return inverse(before)*((.6/1.05)*(-b+sqrt(b*b+4.*a*(.238081*c+.000090537)))/(2.*a));
}
`;

const fastener = `
  vec2 pin=localPoint.x>0.?vec2(2.38967,3.52648):vec2(-2.3345,.13994);
  vec2 drill=localPoint.x>0.?vec2(1543.6,40.7):vec2(39.,1018.);
  vec2 pixel=drill+(localPoint.xy-pin)*vec2(318.,-287.);
  lit=heroLinear(texture2D(heroPlate,vec2(0.,1.)+pixel/vec2(1584.,-1062.)).rgb);
`;

const front = `
  vec2 uv=g.xz;
  vec2 q=vec2(1584.*uv.x,1062.-1062.*uv.y);
  float clear=glassRevealAtHeight(archiveClarity,localPoint.y / 3.7);
  vec2 shift=(1.-opening)*localEye.xy*vec2(38.,-36.);
  vec4 frost=emulsion(vec3(uv.x,0.,uv.y*1062./1074.),shift,clear);
  vec2 pin=q.x>792.?vec2(1549.,49.8):vec2(52.43,1021.84);
  vec2 drill=q.x>792.?vec2(1543.6,40.7):vec2(39.,1018.);
  vec2 offset=(drill-pin)*(1.-smoothstep(32.,82.,distance(q,pin)));
  vec4 die=texture2D(heroPlate,uv+offset/vec2(1584.,-1062.));
  float tab=step(55.5,q.x)*step(q.x,135.7)*step(q.y,57.5);
  float vane=step(1050.,q.x)*step(898.,q.y)*step(q.x,1377.)*step(q.y,963.);
  vec3 resin=pressing().rgb;
  vec3 below=resin;
  vec3 transmitted=outgoingLight;
  #ifdef USE_TRANSMISSION
    vec2 screen=.5+.5*gateClip.xy/gateClip.w;
    transmitted=textureLod(transmissionSamplerMap,screen,0.).rgb;
    // Project onto the real diffuser, which sits at z=-.038. The shallow
    // lip around its perimeter changes the optical path continuously.
    vec2 hit=localPoint.xy-localEye.xy*((localPoint.z+.038)/max(.08,localEye.z));
    vec2 inset=vec2(2.4,1.735)-abs(hit-vec2(0.,1.86));
    vec2 through=smoothstep(vec2(.12),vec2(.29),inset);
    below=mix(resin,transmitted,through.x*through.y);
  #endif
  // Coverage comes only from the die paths. A bounding rectangle would
  // turn the space around and inside the vertical letters into opaque ink.
  float mask=die.a;
  vec3 stamp=mix(die.rgb,kraft().rgb,tab);
  float edge=1.-smoothstep(.3,.6,die.r);
  vec3 vent=mix(shutter().rgb,glint().rgb,edge);
  stamp=mix(stamp,vent,vane);
  // Carry the jacket's grazing light across the mould, without tinting
  // the ink or flattening the highlights on the inserted mechanism.
  vec2 border=min(uv,1.-uv)*vec2(5.,3.7);
  float roll=1.-smoothstep(0.,.55,min(border.x,border.y));
  float sheen=pow(max(0.,1.-abs(localEye.z)),2.);
  float wash=(.06+.13*roll+.27*sheen)*(1.-opening);
  below+=wash*(jacket-resin);
  vec3 printLayer=mix(below,stamp,max(mask,tab));
  vec3 sheet=frost.rgb+(1.-frost.a)*printLayer;
  sheet=mix(sheet,mix(reflection().rgb,pinLight().rgb,edge),vane*mask*frost.a);
  // At steep angles the edge and backing are separate physical surfaces.
  float face=smoothstep(.04,.2,abs(localEye.z));
  float frontFace=face*smoothstep(.18,.205,localPoint.z);
  vec3 rim=mix(backing().rgb,jacket,smoothstep(-.18,-.12,localPoint.z));
  lit=mix(heroLinear(rim),heroLinear(sheet),frontFace);
  // Visit only has a daylight master. Retain the site's smoked glass and
  // send the same die marks through the dark ink palette.
  float lettering=step(27.,q.x)*step(q.x,101.)*step(386.,q.y)*step(q.y,972.);
  vec3 nightInk=mix(vec3(.024,.032,.037),stamp,.063+.22*lettering);
  vec3 smoked=mix(outgoingLight,nightInk,frontFace*mask*(1.-frost.a)*(1.-tab));
  lit=mix(lit,smoked,rhineTheme);
`;
