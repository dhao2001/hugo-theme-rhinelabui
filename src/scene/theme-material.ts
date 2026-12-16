// Ported from RhineLabUI. Copyright (c) 2026 LBEILC, MIT.
import * as THREE from "three";

const surfaces: Record<string, string> = {
  Frosted_Polymer: "#62737c", Ivory_Edges: "#526570", Optical_Diffuser: "#142127",
  Internal_Ceramic: "#53666d", Optical_Film: "#7c9096", Optical_Film_Edge: "#415158",
  Champagne_Index: "#d0af78", Amber_Optical_Inlay: "#dc9452",
  Case_Engraving: "#45575f", Case_Engraving_Highlight: "#c9d6d5",
  Titanium_Fasteners: "#b1b9bb", Index_Inlay: "#c6a36b", Printed_Label: "#303a3e",
  Subsurface_Optics: "#889c9f", Optical_Edges: "#d0ded9", Carbon_Ink: "#b6bdb8",
};
// Same local coordinates for instanced, extracted and returning shells. Apply
// contrast after theme tint so dark polymer keeps the same moulded relief.
function panelShader(shader: THREE.WebGLProgramParametersWithUniforms, theme: string, lift: string, cover: boolean) {
  shader.vertexShader = "varying vec3 vPanel;\n" + shader.vertexShader.replace(
    "#include <begin_vertex>", "#include <begin_vertex>\nvPanel = position;");
  shader.fragmentShader = "varying vec3 vPanel;\n" + shader.fragmentShader.replace(
    "#include <normal_fragment_maps>", `#include <normal_fragment_maps>
    float panelY = clamp(vPanel.y / 3.7, 0.0, 1.0);
    float hinge = smoothstep(0.56, 0.68, panelY);
    float groove = 1.0 - smoothstep(0.002, 0.012, abs(panelY - 0.62));
    float lip = smoothstep(0.93, 0.995, panelY);
    float body = mix(0.32, 0.76, smoothstep(0.08, 0.56, panelY)) + 0.20 * hinge + 0.16 * lip - 0.16 * groove;
    vec2 inset = min(vec2(2.5, 3.7) - vPanel.xy, vec2(2.5, 0.0) + vPanel.xy);
    float edge = min(inset.x, inset.y);
    float seam = 1.0 - smoothstep(0.004, 0.026, abs(edge - 0.083));
    float bevel = 1.0 - smoothstep(0.006, 0.067, edge);
    float grazing = 1.0 - saturate(abs(dot(normal, normalize(vViewPosition))));
    float rim = pow(grazing, 4.0);
    float shade = mix(body, 1.0, ${lift}) * (1.0 - 0.24 * seam);
    diffuseColor.rgb *= shade;
    ${cover ? `// Feather the clear pane into its frame, including the oblique back face.
    float border = (1.0 - smoothstep(0.02, 0.16, edge)) * ${lift};
    roughnessFactor = mix(roughnessFactor, 0.29, border * 0.85);` : ""}`
  ).replace("#include <opaque_fragment>", `
    vec3 glint = mix(vec3(1.0, 0.91, 0.78), vec3(0.62, 0.85, 1.0), ${theme});
    // Recess the joint along the side wall even when low has no AO or shadows.
    float shoulder = smoothstep(-0.13, 0.17, vPanel.z);
    float joint = 1.0 - smoothstep(0.006, 0.033, abs(vPanel.z - 0.105));
    float wall = mix(0.50, 0.86, shoulder) - 0.34 * joint;
    outgoingLight *= mix(wall, 1.0, smoothstep(0.14, 0.18, vPanel.z));
    float ridge = smoothstep(0.14, 0.19, vPanel.z);
    outgoingLight += glint * (0.16 * rim + 0.042 * bevel + 0.04 * lip * ridge * (1.0 - ${lift}));
    #include <opaque_fragment>`);
}

/** Extend existing optical shaders; one float per instance avoids new meshes or passes. */
export function themeMaterial(material: THREE.Material, name: string, instanced = false, subduedIndex = { value: 0 }) {
  const amount = { value: 0 };
  const before = material.onBeforeCompile;
  const cache = material.customProgramCacheKey.bind(material)();
  const color = new THREE.Color(surfaces[name] ?? (name.includes("Orange") ? "#bb8850" : "#969f9f"));
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.uniforms.rhineTheme = amount;
    shader.uniforms.rhineDarkSurface = { value: color };
    shader.uniforms.rhineSubduedIndex = subduedIndex;
    if (instanced) {
      shader.vertexShader = "attribute float archiveTheme; varying float vRhineTheme;\n" + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nvRhineTheme = archiveTheme;");
      shader.fragmentShader = "varying float vRhineTheme;\n" + shader.fragmentShader;
    }
    shader.fragmentShader = "uniform float rhineTheme; uniform vec3 rhineDarkSurface; uniform float rhineSubduedIndex;\n" + shader.fragmentShader;
    const mix = instanced ? "vRhineTheme" : "rhineTheme";
    const printed = name === "Printed_Canvas";
    const anchor = printed ? "#include <opaque_fragment>" : "#include <roughnessmap_fragment>";
    const dark = printed
      ? "mix(vec3(0.87, 0.89, 0.82), vec3(0.021, 0.036, 0.044), saturate(dot(diffuseColor.rgb, vec3(.2126,.7152,.0722)) / 0.80))"
      : name === "Frosted_Polymer" && !instanced
        ? "mix(rhineDarkSurface, vec3(0.98, 0.995, 1.0), glassRevealAtHeight(archiveClarity, vPanel.y / 3.7))"
        : name === "Index_Inlay" ? "mix(rhineDarkSurface, vec3(0.030, 0.042, 0.048), rhineSubduedIndex)" : "rhineDarkSurface";
    if (name === "Frosted_Polymer" || name === "Ivory_Edges") {
      panelShader(shader, mix, instanced ? "0.0" : "archiveQuality", name === "Frosted_Polymer" && !instanced);
    }
    const output = printed ? "outgoingLight" : "diffuseColor.rgb";
    shader.fragmentShader = shader.fragmentShader.replace(anchor, `${output} = mix(${output}, ${dark}, ${mix});\n${anchor}`);
  };
  material.customProgramCacheKey = () => `${cache}-rhine-theme-${name}-${instanced}`;
  return amount;
}

type Baseline = { background: THREE.Color; fog?: THREE.Color; intensity: number; exposure: number; lights: { light: THREE.Light; intensity: number }[]; floor?: { material: THREE.MeshStandardMaterial; color: THREE.Color } };
const scenes = new WeakMap<THREE.Scene, Baseline>();
const background = new THREE.Color("#11181b"), floorColor = new THREE.Color("#192125"), mistColor = new THREE.Color("#263136");
export function themeEnvironment(scene: THREE.Scene, renderer: THREE.WebGLRenderer, amount: number) {
  let baseline = scenes.get(scene);
  if (!baseline) {
    const lights: Baseline["lights"] = [];
    scene.traverse(object => { if (object instanceof THREE.Light) lights.push({ light: object, intensity: object.intensity }); });
    const floor = scene.getObjectByName("archive-floor") as THREE.Mesh | undefined;
    const material = floor?.material as THREE.MeshStandardMaterial | undefined;
    baseline = { background: (scene.background as THREE.Color).clone(), fog: scene.fog?.color.clone(), intensity: scene.environmentIntensity,
      exposure: renderer.toneMappingExposure, lights, floor: material ? { material, color: material.color.clone() } : undefined };
    scenes.set(scene, baseline);
  }
  (scene.background as THREE.Color).copy(baseline.background).lerp(background, amount);
  if (scene.fog && baseline.fog) scene.fog.color.copy(baseline.fog).lerp(mistColor, amount);
  if (baseline.floor) baseline.floor.material.color.copy(baseline.floor.color).lerp(floorColor, amount);
  scene.environmentIntensity = THREE.MathUtils.lerp(baseline.intensity, .56, amount);
  renderer.toneMappingExposure = THREE.MathUtils.lerp(baseline.exposure, 1.02, amount);
  for (const { light, intensity } of baseline.lights) light.intensity = intensity * (1 - (light instanceof THREE.HemisphereLight ? .38 : .14) * amount);
}
