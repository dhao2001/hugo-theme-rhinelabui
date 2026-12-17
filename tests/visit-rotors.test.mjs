import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Group } from "three";
import { VisitRotors } from "../src/scene/visit-rotors.ts";

const data = Uint8Array.from(readFileSync(new URL("../assets/rhine/visit/visit-rotors.bin", import.meta.url))).buffer;

test("RLR2 keeps bounded, shared geometry with independent fade uniforms", () => {
  const rotors = new VisitRotors(data);
  assert.ok(data.byteLength < 380000);
  assert.ok(rotors.counts.triangles >= 18000 && rotors.counts.triangles <= 30000);
  const active = rotors.attach(new Group());
  const returning = rotors.attach(new Group());
  let disposed = 0;
  for (const resource of [...rotors.groups, rotors.ramps]) resource.addEventListener("dispose", () => disposed++);
  for (const [i, mesh] of active.entries()) {
    rotors.prepare(mesh);
    rotors.prepare(returning[i]);
    assert.equal(mesh.geometry, returning[i].geometry);
    assert.notEqual(mesh.userData.appearance, returning[i].userData.appearance);
    assert.ok(mesh.geometry.index.array instanceof Uint16Array);
    assert.ok(mesh.geometry.boundingSphere.radius > 0 && mesh.geometry.boundingSphere.radius < 3);
    assert.ok(mesh.geometry.attributes.generated.normalized);
  }
  rotors.dispose();
  assert.equal(disposed, 3);
});

test("RLR2 rejects bad dimensions, positions, coatings, indices and truncated streams", () => {
  for (const n of [0, 16, 300, data.byteLength - 1]) assert.throws(() => new VisitRotors(data.slice(0, n)), /Truncated/);
  assert.throws(() => new VisitRotors(new ArrayBuffer(4)), /magic/);
  const view = new DataView(data);
  const header = 20 + 8 * view.getUint32(12, true) * view.getUint32(16, true);
  const count = view.getUint32(header, true), start = header + 8;
  for (const [offset, value, message] of [
    [12, 0, /header/], [16, 65535, /header/], [header, 65535, /dimensions/],
    [start, 32767, /dock/], [start + 6 * count, 255, /coating/], [start + 7 * count, 8, /coating/],
  ]) {
    const copy = data.slice(0);
    new DataView(copy).setUint16(offset, value, true);
    assert.throws(() => new VisitRotors(copy), message);
  }
  const copy = data.slice(0);
  const last = new DataView(copy);
  last.setUint16(copy.byteLength - 2, last.getUint16(copy.byteLength - 2, true) ^ 0x8000, true);
  assert.throws(() => new VisitRotors(copy), /index/);
});
