import { mkdir, mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { runSnapshot } from "./config.mjs";
import { projectPath, projectRoot } from "./paths.mjs";

// Cleanup is bound to the allocated path. Callers cannot supply a deletion target.
export async function temporaryDirectory({ keepTemporary = runSnapshot().config.artifacts.keepTemporary } = {}) {
  const directory = await mkdtemp(join(tmpdir(), "rhine-test-"));
  let closed = false;
  return {
    directory,
    async close() {
      if (closed || keepTemporary) return;
      closed = true;
      await rm(directory, { recursive: true, force: true, maxRetries: 3 });
    },
  };
}

// Resolve existing ancestors too, so an output symlink cannot redirect into a fixture.
async function canonical(path) {
  try { return await realpath(path); }
  catch (error) {
    if (error.code !== "ENOENT" || dirname(path) === path) throw error;
    return join(await canonical(dirname(path)), path.slice(dirname(path).length));
  }
}

export async function artifactDirectory(config, task, { out, resume, site } = {}) {
  if (!/^[a-z0-9-]+$/.test(task)) throw Error("Invalid task name");
  if (resume && !out) throw Error("--resume requires --out");
  const target = await canonical(out === undefined ? resolve(projectRoot, config.artifacts.directory) : resolve(out));
  for (const path of [projectPath("tests/output"), ...(site ? [resolve(site)] : [])]) {
    const protectedRoot = await canonical(path);
    if (target === protectedRoot || target.startsWith(protectedRoot + sep)) throw Error("Read-only directory");
  }
  if (resume) {
    const entries = await readdir(target, { recursive: true, withFileTypes: true });
    if (entries.some(entry => entry.isSymbolicLink())) throw Error("Cannot resume through symbolic links");
    return target;
  }
  await mkdir(target, { recursive: true });
  if (out !== undefined) {
    if ((await readdir(target)).length) throw Error("Output directory is not empty. Choose a new --out or resume a comparison.");
    return target;
  }
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  return mkdtemp(join(target, timestamp + "-" + task + "-"));
}
