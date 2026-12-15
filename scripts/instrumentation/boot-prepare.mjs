import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import ts from "typescript";
import { projectPath } from "../runtime/paths.mjs";

export function instrumentLoader(text) {
  const needle = "parse( data, path, onLoad, onError ) {";
  if (!text.includes(needle)) throw new Error("GLTFLoader parse anchor missing");
  text = text.replace(needle, `${needle}
    performance.mark("measure:GLB parse start");
    const measuredOnLoad = onLoad;
    onLoad = result => {
      performance.mark("measure:GLB parse end");
      measuredOnLoad(result);
    };`);
  return text;
}

function instrumentLighting(text) {
  const parsed = ts.createSourceFile("archive-lighting.ts", text, ts.ScriptTarget.Latest, true);
  const edits = [];
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === "fromScene") {
      edits.push({ at: node.getStart(parsed), text: '(() => { performance.mark("measure:PMREM fromScene start"); try { return ' });
      edits.push({ at: node.end, text: '; } finally { performance.mark("measure:PMREM fromScene end"); } })()' });
    }
    ts.forEachChild(node, visit);
  }
  visit(parsed);
  if (!edits.length) throw Error("PMREM fromScene anchor missing");
  return applyEdits(text, edits);
}

function applyEdits(text, edits) {
  for (const edit of edits.sort((a, b) => b.at - a.at))
    text = text.slice(0, edit.at) + edit.text + text.slice(edit.at);
  return text;
}

export function instrumentScene(text, intro) {
  const found = new Set();
  const insert = (needle, replacement) => {
    if (!text.includes(needle)) throw new Error(`Measurement anchor missing: ${needle}`);
    text = text.replace(needle, replacement);
  };
  // Method bodies remain stable AST boundaries when setup moves out of the
  // constructor or gains awaits. Published User Timing stays authoritative.
  const parsed = ts.createSourceFile("index.ts", text, ts.ScriptTarget.Latest, true);
  const edits = [];
  const stages = {
    load: "scene load", initialize: "initialize", measureCapture: "calibration",
    warmTier: "warm", hiddenFrame: "hidden frame", drainGPU: "GPU drain",
  };
  function visit(node) {
    const constructor = ts.isConstructorDeclaration(node);
    if ((constructor || ts.isMethodDeclaration(node)) && node.body) {
      const name = constructor ? "scene constructor" : stages[node.name.getText(parsed)];
      if (name) {
        found.add(name);
        const detail = !constructor && node.name.getText(parsed) === "hiddenFrame"
          ? ", { detail: { view, dark } }" : "";
        edits.push({ at: node.body.getStart(parsed) + 1,
          text: `\nperformance.mark("measure:${name} start"${detail});\ntry {\n` });
        edits.push({ at: node.body.end - 1,
          text: `\n} finally { performance.mark("measure:${name} end"); }\n` });
      }
      if (name === "hidden frame" && node.body.getText(parsed).includes("draw start")) found.add("hidden draw");
      if (!constructor && node.name.getText(parsed) === "hiddenFrame" &&
          !node.body.getText(parsed).includes("draw start")) {
        for (const statement of node.body.statements) {
          if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) continue;
          const call = statement.expression.expression;
          if (!ts.isPropertyAccessExpression(call) || call.expression.kind !== ts.SyntaxKind.ThisKeyword ||
              call.name.text !== "update") continue;
          found.add("hidden draw");
          edits.push({ at: statement.getStart(parsed),
            text: 'performance.mark("measure:hidden draw start", { detail: { view, dark } });\n' });
          edits.push({ at: statement.end, text: '\nperformance.mark("measure:hidden draw end");' });
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(parsed);
  for (const name of ["scene constructor", ...Object.values(stages), "hidden draw"])
    if (!found.has(name)) throw Error("Measurement anchor missing: " + name);
  text = applyEdits(text, edits);
  if (intro) {
    insert('time = 60, distant = false', 'time = 60, distant = false, cinematic = false');
    insert('try { this.update(time); }', 'try { this.update(time, cinematic ? { reveal: ease(Math.max(0, time - 21.9) / .86), lift: extraction(time), zoom: 0, time } : undefined); }');
  }
  return text;
}

export async function instrumentBoot(source, { glCalls, intro } = {}) {
  const pending = new Set(["scene", "loader", ...(glCalls ? ["lighting"] : [])]);
  const entry = join(resolve(source), "scene/index.ts");
  const bundled = await build({
    entryPoints: [entry], logLevel: "silent", bundle: true, write: false, format: "esm", target: "es2022",
    nodePaths: [projectPath("node_modules")],
    banner: { js: 'performance.mark("measure:module eval start");' },
    footer: { js: 'performance.mark("measure:module eval end");' },
    plugins: [{ name: "boot-measure-only", setup(builder) {
      function hook(name, filter, loader, transform) {
        builder.onLoad({ filter }, async ({ path }) => {
          const contents = transform(await readFile(path, "utf8"));
          pending.delete(name);
          return { contents, loader };
        });
      }
      hook("loader", /[\\/]GLTFLoader\.js$/, "js", instrumentLoader);
      hook("scene", /scene[\\/]index\.ts$/, "ts", text => instrumentScene(text, intro));
      if (glCalls) hook("lighting", /scene[\\/]archive-lighting\.ts$/, "ts", instrumentLighting);
    } }],
  });
  if (pending.size) throw Error("Missing instrumentation targets: " + [...pending].join(", "));
  return bundled.outputFiles[0].text;
}
