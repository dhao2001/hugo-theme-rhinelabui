// Ported from RhineLabUI. Copyright (c) 2026 LBEILC, MIT.
import * as THREE from "three";
import { glassRevealGLSL, frostedTransmissionGLSL, CLEAR_ROUGHNESS } from "./glass-reveal.ts";
import { internalOpticsFragment } from "./internal-optics.ts";
import type { VisitStock } from "./visit-stock";
import { themeMaterial } from "./theme-material.ts";

import type { VisitRotors } from "./visit-rotors";

const legacy = new Set(["Internal_Ceramic", "Optical_Edges", "Subsurface_Optics",
  "Optical_Film_Edge", "Optical_Film", "Amber_Optical_Inlay", "Champagne_Index"]);

type Surface = THREE.MeshPhysicalMaterial;
type Palette = { high: Surface; low?: Surface; fast?: Surface };

// The array and selected file share geometry. Morph their surface properties
// on one mesh so transparent shells never overlap during a quality change.
export class CardAppearance {
  stock?: VisitStock;
  rotors?: VisitRotors;

  installRotors(group: THREE.Group, rotors: VisitRotors) {
    this.rotors = rotors;
    for (const mesh of group.children) {
      if (legacy.has(mesh.userData.surface)) mesh.visible = false;
    }
    // Keep the printed canvas last for selectIndex's returning copies.
    const label = group.children.at(-1)!;
    for (const mesh of rotors.attach(group)) rotors.prepare(mesh);
    group.remove(label);
    group.add(label);
  }
  private palettes = new Map<string, Palette>();
  disposeSources() {
    for (const palette of this.palettes.values()) { palette.high.dispose(); palette.low?.dispose(); }
    this.palettes.clear();
  }

  register(name: string, high: Surface, low?: Surface) {
    this.palettes.set(name, { high, low });
  }

  private fast = false;
  setFast(enabled: boolean) {
    this.fast = enabled;
  }

  registerFast(name: string, fast: Surface) {
    // Owned by the instanced mesh. Returning copies must match its actual
    // opaque baseline even when the top-level quality changes mid-flight.
    this.palettes.get(name)!.fast = fast;
  }

  prepare(group: THREE.Group) {
    for (const child of group.children) {
      const mesh = child as THREE.Mesh;
      const name = mesh.userData.surface as string;
      if (name === "Visit_Rotor") {
        this.rotors!.prepare(mesh);
        continue;
      }
      const palette = this.palettes.get(name);
      if (!palette) {
        this.stock?.print(mesh.material as THREE.MeshBasicMaterial);
        mesh.userData.themeAmount = themeMaterial(mesh.material as THREE.Material, "Printed_Canvas");
        continue;
      }
      const film = palette.low && this.stock;
      const mat = palette.high.clone();
      // A second face would be included in Three's opaque transmission
      // capture, hiding the reels behind the back of the lid.
      if (this.stock && name === "Frosted_Polymer") mat.side = THREE.FrontSide;
      const amount = { value: 0 };
      const clarity = { value: 0 };
      mesh.material = mat;
      if (mat.userData.opticalOrder)
        mesh.renderOrder = mat.userData.opticalOrder;
      mesh.userData.appearance = amount;
      mesh.userData.glassClarity = clarity;
      mat.onBeforeCompile = (shader) => {
        if (mat.userData.opticalOrder)
          shader.fragmentShader = internalOpticsFragment(shader.fragmentShader);
        shader.uniforms.archiveQuality = amount;
        shader.uniforms.archiveClarity = clarity;
        shader.fragmentShader =
          "uniform float archiveQuality;\nuniform float archiveClarity;\n" +
          shader.fragmentShader;
        if (name === "Frosted_Polymer") {
          shader.vertexShader = "varying vec2 vArchiveProjectedAxis;\n" + shader.vertexShader;
          shader.fragmentShader = "varying vec2 vArchiveProjectedAxis;\n" + glassRevealGLSL + shader.fragmentShader;
          shader.vertexShader = shader.vertexShader.replace(
            "#include <project_vertex>",
            "#include <project_vertex>\nvArchiveProjectedAxis = 1.85 * vec2(projectionMatrix[0][0] * modelViewMatrix[1][0], projectionMatrix[1][1] * modelViewMatrix[1][1]) / max(0.0001, abs(mvPosition.z));",
          );
          shader.fragmentShader = shader.fragmentShader.replace(
            "#include <transmission_pars_fragment>",
            frostedTransmissionGLSL + "\n" + THREE.ShaderChunk.transmission_pars_fragment.replace(
              "float lod = log2( transmissionSamplerSize.x ) * applyIorToRoughness( roughness, ior );",
              // Three clamps physical roughness to .0525. Even fully revealed
              // glass would therefore blend two bicubic mips on both faces.
              // Resolve the clear centre directly, feathering into the bevel.
              `float sharp = 1.0 - smoothstep(0.06, 0.16, roughness);
              if (sharp >= 1.0) return textureLod(transmissionSamplerMap, fragCoord, 0.0);
              float lod = archiveTransmissionLod(roughness, ior, transmissionSamplerSize);
              if (sharp > 0.0) return mix(textureBicubic(transmissionSamplerMap, fragCoord, lod),
                textureLod(transmissionSamplerMap, fragCoord, 0.0), sharp);`,
            ),
          );
          shader.fragmentShader = shader.fragmentShader.replace(
            "#include <roughnessmap_fragment>",
            `float archiveReveal = glassRevealAtHeight(archiveClarity, ${film ? "localPoint" : "vPanel"}.y / 3.7);
            #include <roughnessmap_fragment>
            roughnessFactor = mix(roughnessFactor, ${CLEAR_ROUGHNESS}, archiveReveal);`,
          );
        } else if (!palette.low) {
          // Stable screen-space coverage adds internal geometry without an
          // abrupt visibility toggle or a second transparent body.
          shader.fragmentShader = shader.fragmentShader.replace(
            "#include <color_fragment>",
            "#include <color_fragment>\nfloat coverage = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));\nif (archiveQuality <= coverage) discard;",
          );
        }
        if (film) film.hero.shellMaterial(shader, name, film.mould);
      };
      mat.customProgramCacheKey = () =>
        `archive-surface-clarity-${Boolean(film)}-${name}-${Boolean(palette.low)}`;
      mesh.userData.subduedIndex = { value: 0 };
      mesh.userData.themeAmount = themeMaterial(mat, name, false, mesh.userData.subduedIndex, Boolean(film));
    }
  }

  setClarity(group: THREE.Group, value: number) {
    const reveal = THREE.MathUtils.clamp(value, 0, 1);
    group.traverse((child) => {
      if (!(child instanceof THREE.Mesh) || !child.userData.glassClarity)
        return;
      const quality = child.userData.appearance.value as number;
      const clarity = reveal * quality;
      child.userData.glassClarity.value = clarity;
      if (child.userData.surface !== "Frosted_Polymer") return;
      const mat = child.material as Surface;
      const palette = this.palettes.get("Frosted_Polymer")!;
      const rack = this.fast ? palette.fast : palette.low;
      const baseline = (
        key: "thickness" | "transmission" | "attenuationDistance",
      ) =>
        THREE.MathUtils.lerp(
          rack?.[key] ?? palette.high[key],
          palette.high[key],
          quality,
        );
      mat.thickness = THREE.MathUtils.lerp(
        baseline("thickness"),
        0.018,
        clarity,
      );
      mat.transmission = THREE.MathUtils.lerp(
        Math.max(0.000001, baseline("transmission")),
        0.985,
        clarity,
      );
      mat.attenuationDistance = THREE.MathUtils.lerp(
        baseline("attenuationDistance"),
        8,
        clarity,
      );
    });
  }

  setTheme(group: THREE.Group, value: number, subduedIndex: boolean | number = false) {
    group.traverse(child => {
      if (child.userData.themeAmount) child.userData.themeAmount.value = value;
      if (child.userData.subduedIndex) child.userData.subduedIndex.value = THREE.MathUtils.clamp(Number(subduedIndex), 0, 1);
    });
  }

  apply(group: THREE.Group, value: number, inRack = value < 1) {
    for (const child of group.children) {
      const mesh = child as THREE.Mesh;
      if (mesh.userData.surface === "Visit_Rotor") {
        mesh.visible = value > .001;
        mesh.userData.appearance.value = value;
        continue;
      }
      const palette = this.palettes.get(mesh.userData.surface);
      if (!palette) {
        // The printed canvas belongs to this file, including returning copies.
        (mesh.material as THREE.MeshBasicMaterial).opacity = value;
        continue;
      }
      mesh.userData.appearance.value = value;
      const { high } = palette;
      const low = this.fast ? palette.fast : palette.low;
      if (!low) continue;
      const mat = mesh.material as Surface;
      if (this.stock && Boolean(mat.defines?.RHINE_RACK) !== inRack) {
        mat.defines = { ...mat.defines, RHINE_RACK: inRack };
        mat.needsUpdate = true;
      }
      mat.color.copy(low.color).lerp(high.color, value);
      if (
        mat.attenuationColor &&
        low.attenuationColor &&
        high.attenuationColor
      ) {
        mat.attenuationColor
          .copy(low.attenuationColor)
          .lerp(high.attenuationColor, value);
        mat.attenuationDistance =
          Number.isFinite(low.attenuationDistance) &&
          Number.isFinite(high.attenuationDistance)
            ? THREE.MathUtils.lerp(
                low.attenuationDistance,
                high.attenuationDistance,
                value,
              )
            : high.attenuationDistance;
      }
      for (const key of [
        "roughness",
        "metalness",
        "transmission",
        "thickness",
        "clearcoat",
        "clearcoatRoughness",
      ] as const) {
        mat[key] = THREE.MathUtils.lerp(low[key] ?? 0, high[key] ?? 0, value);
      }
      // Keep the same transmission shader/pass throughout the transition.
      if (high.transmission > 0)
        mat.transmission = Math.max(0.000001, mat.transmission);
      if (high.clearcoat > 0)
        mat.clearcoat = Math.max(0.000001, mat.clearcoat);
    }
  }

  dispose(group: THREE.Group) {
    for (const child of group.children) {
      const mesh = child as THREE.Mesh;
      const mat = mesh.material as THREE.MeshBasicMaterial;
      if (!mesh.userData.surface) mat.map?.dispose();
      mat.dispose();
    }
  }
}
