"""Read the complete VISIT turntable in background Blender, without renders or saves."""

from pathlib import Path
import sys
from math import radians
import gzip
from struct import pack
from collections import Counter
from mathutils import Vector
import bpy

# Ported and adapted from RhineLabUI (Copyright (c) 2026 LBEILC, MIT)
# blender --background --factory-startup --python scripts/extract-rotors.py -- source.blend output.bin
source_path, out = map(Path, sys.argv[sys.argv.index("--") + 1 :])
if out.suffix != ".bin" or out.resolve() == source_path.resolve():
    raise ValueError("Expected a separate .bin output")
WIDTH = 128
bpy.ops.wm.open_mainfile(filepath=str(source_path.resolve()), use_scripts=False)
s = bpy.data.scenes["VISIT   /   X-001"]
bpy.context.window.scene = s
s.frame_set(997)
deps = bpy.context.evaluated_depsgraph_get()
wheel = s.objects["Table / azimuth"]
counts = Counter()
pigments = {}
groups = [([], []), ([], [])]
rows = {}


def kind(m):
    return {
        "Glass / drive": 1,
        "Glass / follower": 2,
        "Glass / meniscus": 3,
        "Core / reflected sleeve": 4,
        "Amber / inside gate": 5,
        "Index / laminate": 6,
        "Index / matte steel": 6,
        "Collar / burnished slot": 7,
    }.get(m.name, 0)


def samples(m, tilted):
    # Constant emissive layers use the actual Angle and Coverage controls.
    # Radial nodes retain both ramps (daylight and inclined), sampled locally.
    nodes = m.node_tree.nodes
    emission = nodes["Emission"]
    source = emission.inputs[0]
    mix = source.links[0].from_node if source.is_linked else None
    ramps = [n.color_ramp for n in nodes if n.type == "VALTORGB"]
    controls = {n.label: n for n in nodes if n.type == "VALUE"}

    def value(label, default):
        if label not in controls:
            return default
        socket = controls[label].outputs[0]
        action = m.node_tree.animation_data.action
        return (
            action.layers[0]
            .strips[0]
            .channelbags[0]
            .fcurves.find(socket.path_from_id("default_value"))
            .evaluate(1166 if tilted else 997)
        )

    alpha = value(
        "Coverage",
        value("Cover", value("Adhesive", value("Opacity", value("Blocking", 1)))),
    )
    for i in range(WIDTH):
        t = i / (WIDTH - 1)
        a = alpha
        k = kind(m)
        if k in (1, 2):
            c = ramps[tilted].evaluate(t)
            a = value("Optical depth", 0.738)
        elif k == 3:
            c = ramps[0].evaluate(t)
            a = ramps[1].evaluate(t)[0]
        elif k == 4:
            c = ramps[1 if tilted else 2].evaluate(t)
            a = ramps[0].evaluate(t)[0]
        elif k == 5:
            c = ramps[0 if tilted else 1].evaluate(t)
        elif k in (6, 7):
            c = ramps[0].evaluate(t)
        elif mix and mix.type == "MIX_RGB":
            f = value("Angle", 0)
            ca, cb = mix.inputs[1:3]
            if ca.is_linked or cb.is_linked:
                if "Elevation" in controls:
                    ca = ca.default_value
                    cb = (
                        next(n for n in nodes if n.type == "MIX_RGB" and n != mix)
                        .inputs[2]
                        .default_value
                    )
                    c = Vector(ca).lerp(Vector(cb), value("Elevation", 0))
                else:
                    c = m.diffuse_color
            else:
                c = Vector(ca.default_value).lerp(Vector(cb.default_value), f)
        else:
            c = source.default_value
        yield bytes(max(0, min(255, round(v * 255))) for v in (*c[:3], a))


def curve_cuts(path):
    # Accumulate changes in direction, so the two cord arcs get the same
    # angular resolution even when their radii differ. Anchor both ends
    # of long straight tangents to avoid cutting across the adjoining arcs.
    if len(path) <= 9:
        return list(range(len(path)))
    edges = [b - a for a, b in zip(path, path[1:])]
    # Three intervals on a 220-point circle turn by about 4.91 degrees.
    threshold = radians(4.8)
    cuts = [0]
    turn = 0
    for i, (a, b) in enumerate(zip(edges, edges[1:]), 1):
        turn += a.angle(b, 0)
        if turn >= threshold or max(a.length, b.length) > 3 * min(a.length, b.length):
            cuts.append(i)
            turn = 0
    cuts.append(len(edges))
    return cuts


def simplify(obj, transform, mesh):
    # All authored glints are POLY splines. A camera-facing ribbon preserves
    # the projected width without tessellating the back of a subpixel tube.
    if obj.type == "CURVE":
        points, faces = [], []
        eye = transform.to_3x3().inverted() @ Vector((0, 0, 1))
        for spline in obj.data.splines:
            assert spline.type == "POLY"
            path = [p.co.xyz for p in spline.points]
            if spline.use_cyclic_u:
                path.append(path[0])
            cuts = curve_cuts(path)
            for j, i in enumerate(cuts):
                tangent = path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]
                if spline.use_cyclic_u and i in (0, len(path) - 1):
                    tangent = path[1] - path[-2]
                width = obj.data.bevel_depth
                if obj.name.startswith("Tension cord"):
                    width *= 1.6
                side = eye.cross(tangent).normalized() * width
                k = len(points)
                points.extend([path[i] - side, path[i] + side])
                if j:
                    faces.append(((k - 2, k - 1, k + 1, k), 0))
        return points, faces

    points = [v.co.copy() for v in mesh.vertices]
    faces = []
    first = mesh.polygons[0].vertices
    if len(first) == 4 and first[3] in (256, 220, 18):
        # Decimate entire meridians together, wrapping the last quad back
        # to column zero. Keep every change of material along the sweep.
        n = first[3]
        if n == 18:
            target = 12
        elif (
            obj.name.startswith("Follower /")
            or obj.name == "Return / meniscus"
            or max(v.xy.length for v in points) > 280
        ):
            target = 64
        else:
            target = 40
        for start in range(0, len(mesh.polygons), n):
            band = mesh.polygons[start : start + n]
            cuts = {round(j * n / target) for j in range(target)}
            cuts.update(
                j
                for j, f in enumerate(band)
                if f.material_index != band[j - 1].material_index
            )
            cuts = sorted(cuts)
            for a, b in zip(cuts, cuts[1:] + [0]):
                left, right = band[a].vertices, band[b].vertices
                faces.append(
                    ((left[0], right[0], right[3], left[3]), band[a].material_index)
                )
    elif list(first) == [0, 1, 5, 4]:
        # Open four-sided sweeps, including the original end caps.
        n = len(points) // 4 - 1
        # Leader faces are stored side-major, Crescent faces station-major.
        sides = sorted(mesh.polygons[: 4 * n], key=lambda f: f.vertices[0])
        cuts = set(range(0, n, 2)) | {n}
        for j, f in enumerate(sides):
            assert f.vertices[0] == j and f.vertices[3] == j + 4
            if j >= 4 and f.material_index != sides[j - 4].material_index:
                cuts.add(j // 4)
        cuts = sorted(cuts)
        for a, b in zip(cuts, cuts[1:]):
            for f in sides[4 * a : 4 * a + 4]:
                i, j = f.vertices[:2]
                faces.append(
                    ((i, j, j + 4 * (b - a), i + 4 * (b - a)), f.material_index)
                )
        faces.extend(
            (tuple(f.vertices), f.material_index) for f in mesh.polygons[4 * n :]
        )
    else:
        faces = [(tuple(f.vertices), f.material_index) for f in mesh.polygons]
    return points, faces


for obj in wheel.children_recursive:
    for modifier in obj.modifiers:
        if modifier.type == "BEVEL":
            modifier.segments = 1
deps.update()

for obj in wheel.children_recursive:
    # No sight towers. Keep the three terminal ferrules in the cavity.
    if obj.type == "EMPTY" or obj.name.startswith(("Sight /", "Catch light")):
        continue
    transform = obj.matrix_basis.copy()
    p = obj.parent
    while p != wheel:
        transform = p.matrix_basis @ transform
        p = p.parent
    evaluated = obj.evaluated_get(deps)
    mesh = evaluated.to_mesh()
    materials = list(mesh.materials)
    counts[obj.type] += 1
    coords = [v.co.copy() for v in mesh.vertices]
    world = [transform @ v for v in coords]
    # Keep the covers, retaining lips, highlights and ribbon together as
    # the separable inspection layer. Never split a turned object in two.
    layer = int(
        sum(v.z for v in world) / len(world) >= 89
        or obj.name.startswith(("Leader /", "Tension cord", "Stray light", "Feed slot"))
    )

    vertices, triangles = groups[layer]
    lookup = {}
    bounds = [(min(v[i] for v in coords), max(v[i] for v in coords)) for i in range(3)]
    coords, faces = simplify(obj, transform, mesh)
    world = [transform @ v for v in coords]
    reduced = bpy.data.meshes.new("Decimated")
    reduced.from_pydata(coords, [], [f for f, _ in faces])
    reduced.calc_loop_triangles()
    counts[obj.type + "_tris"] += len(reduced.loop_triangles)
    for face in reduced.loop_triangles:
        material = materials[faces[face.polygon_index][1]]
        if material not in pigments:
            pair = b"".join(
                sample for tilted in (0, 1) for sample in samples(material, tilted)
            )
            pigments[material] = rows.setdefault(pair, len(rows))
        slot = pigments[material]
        triangle = []
        for i in face.vertices:
            key = (i, slot, kind(material))
            if key not in lookup:
                v = coords[i]
                # Preserve the source Generated coordinates for the optical ramps.
                uvw = [
                    (v[j] - lo) / max(0.0001, hi - lo)
                    for j, (lo, hi) in enumerate(bounds)
                ]
                if kind(material) == 5:
                    uvw[0] = 0.5 + v.x / 850
                    uvw[1] = 0.5 + v.y / 850
                x, y, z = world[i]
                if obj.name.startswith("Clamp /"):
                    z = 101 + (z - 186) * 0.46
                # Fixed dock registration from film/dock.py, including its
                # oblique projection. Only depth is fitted to the web cavity.
                point = (
                    -0.41766 + x * 0.00250105,
                    1.95689 - 0.102 + y * 0.00275869 + z * 0.000181,
                    0.009 + z * 0.00098,
                )
                assert -0.038 < point[2] < 0.174, (obj.name, point)
                lookup[key] = len(vertices)
                vertices.append(
                    (
                        *(round(a * 8000) for a in point),
                        slot,
                        kind(material),
                        *(round(min(1, max(0, u)) * 65535) for u in uvw),
                    )
                )
            triangle.append(lookup[key])
        triangles.append((sum(world[i].z for i in face.vertices), triangle))
    bpy.data.meshes.remove(reduced)
    evaluated.to_mesh_clear()

data = bytearray(
    pack("<4sIIII", b"RLR2", counts["MESH"], counts["CURVE"], len(rows), WIDTH)
)
data.extend(b"".join(rows))
for j, (vertices, triangles) in enumerate(groups):
    assert len(vertices) < 65535
    print("layer", j, len(vertices), len(triangles))
    data.extend(pack("<II", len(vertices), len(triangles) * 3))
    # Column-major streams compress repeated coordinates and coatings.
    # Only radial, axial and angular ramps use Generated coordinates.
    for fmt, values in zip("hhhBB", zip(*vertices)):
        data.extend(pack("<" + str(len(vertices)) + fmt, *values))
    for axis in range(5, 8):
        values = [v[axis] for v in vertices if 1 <= v[4] <= 5]
        data.extend(pack("<" + str(len(values)) + "H", *values))
    # Primary viewing direction is through the lid. Both front and back faces
    # transmit, with the farthest triangles accumulated first.
    # Store successive uint16 index differences modulo 65536. Most local
    # edges repeat, even with the depth sort, so gzip can reuse them.
    previous = 0
    for _, row in sorted(triangles, key=lambda item: item[0]):
        for index in row:
            data.extend(pack("<H", (index - previous) & 65535))
            previous = index
out.parent.mkdir(parents=True, exist_ok=True)
out.write_bytes(data)
print(counts, len(pigments), out.stat().st_size)
print("unique pairs", len(rows), "gzip", len(gzip.compress(data, compresslevel=9, mtime=0)))
