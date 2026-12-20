"""Render the diving-bell console hardware with Blender (Cycles, CPU, headless).

    python tools/blender/build_console.py [asset ...]      # needs `pip install bpy pillow`

Writes transparent PNG renders to tools/blender/out/ and web-ready WebP files to assets/console/.
Every material is procedural (no image textures), so the whole set is reproducible from this file.
The live parts (sonar, oscilloscope, needles, readouts) stay in code and are drawn on top.
"""

import math
import os
import sys

import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
OUT_PNG = os.path.join(HERE, 'out')
OUT_WEB = os.path.join(ROOT, 'assets', 'console')
SAMPLES = int(os.environ.get('SAMPLES', '96'))
PX = 0.01  # 1 Blender unit = 100 px at the reference render scale


# ----------------------------------------------------------------------------------------- scene

def reset(width, height, scale=1.0):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = SAMPLES
    sc.cycles.use_denoising = True
    sc.render.film_transparent = True
    sc.render.resolution_x = width
    sc.render.resolution_y = height
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = 'PNG'
    sc.render.image_settings.color_mode = 'RGBA'
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Medium High Contrast'

    world = bpy.data.worlds.new('World')
    sc.world = world
    bg = world.node_tree.nodes['Background']
    bg.inputs['Color'].default_value = (0.012, 0.02, 0.018, 1)
    bg.inputs['Strength'].default_value = 0.6

    cam_data = bpy.data.cameras.new('Cam')
    cam_data.type = 'ORTHO'
    cam_data.ortho_scale = max(width, height) * PX * scale
    cam = bpy.data.objects.new('Cam', cam_data)
    sc.collection.objects.link(cam)
    cam.location = (0, 0, 10)
    sc.camera = cam

    # Key light from the top-left (matches the CSS highlights), cool fill, warm rim.
    add_area('Key', (-4, 4, 6), 900, 4, (1.0, 0.96, 0.9))
    add_area('Fill', (5, -3, 5), 180, 6, (0.75, 0.9, 1.0))
    add_area('Rim', (0, -6, 2), 120, 3, (1.0, 0.75, 0.5))
    return sc


def add_area(name, loc, energy, size, color):
    d = bpy.data.lights.new(name, 'AREA')
    d.energy = energy
    d.size = size
    d.color = color
    o = bpy.data.objects.new(name, d)
    bpy.context.scene.collection.objects.link(o)
    o.location = loc
    direction = Vector((0, 0, 0)) - Vector(loc)
    o.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    return o


def render(name):
    os.makedirs(OUT_PNG, exist_ok=True)
    path = os.path.join(OUT_PNG, f'{name}.png')
    bpy.context.scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    print('rendered', path)
    return path


def link(obj):
    bpy.context.scene.collection.objects.link(obj)
    return obj


def shade_smooth(obj):
    for p in obj.data.polygons:
        p.use_smooth = True


def bevel(obj, width, segments=4, angle=None):
    m = obj.modifiers.new('Bevel', 'BEVEL')
    m.width = width
    m.segments = segments
    if angle is not None:
        m.limit_method = 'ANGLE'
        m.angle_limit = math.radians(angle)
    return m


def cube(name, size, loc=(0, 0, 0), mat=None):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    o = bpy.context.active_object
    o.name = name
    o.scale = size
    bpy.ops.object.transform_apply(scale=True)
    if mat:
        o.data.materials.append(mat)
    return o


def cylinder(name, radius, depth, loc=(0, 0, 0), mat=None, verts=96):
    bpy.ops.mesh.primitive_cylinder_add(radius=radius, depth=depth, location=loc, vertices=verts, end_fill_type='TRIFAN')
    o = bpy.context.active_object
    o.name = name
    if mat:
        o.data.materials.append(mat)
    return o


def sphere(name, radius, loc=(0, 0, 0), mat=None, scale=(1, 1, 1)):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=radius, location=loc, segments=48, ring_count=24)
    o = bpy.context.active_object
    o.name = name
    o.scale = scale
    bpy.ops.object.transform_apply(scale=True)
    shade_smooth(o)
    if mat:
        o.data.materials.append(mat)
    return o


def boolean(target, cutter, op='DIFFERENCE'):
    m = target.modifiers.new('Bool', 'BOOLEAN')
    m.operation = op
    m.object = cutter
    m.solver = 'EXACT'
    bpy.context.view_layer.objects.active = target
    bpy.ops.object.modifier_apply(modifier=m.name)
    bpy.data.objects.remove(cutter, do_unlink=True)


# ----------------------------------------------------------------------------------------- materials

class Nodes:
    """Tiny helper for building node trees by hand."""

    def __init__(self, mat):
        self.t = mat.node_tree
        self.n = self.t.nodes
        self.l = self.t.links

    def add(self, kind, **inputs):
        node = self.n.new(kind)
        for k, v in inputs.items():
            if k.startswith('_'):
                setattr(node, k[1:], v)
            else:
                node.inputs[k].default_value = v
        return node

    def link(self, a, b):
        self.l.new(a, b)


def new_mat(name):
    m = bpy.data.materials.new(name)
    return m, Nodes(m), m.node_tree.nodes['Principled BSDF']


def ramp(nt, stops):
    r = nt.add('ShaderNodeValToRGB')
    els = r.color_ramp.elements
    els[0].position, els[0].color = stops[0]
    els[1].position, els[1].color = stops[-1]
    for pos, col in stops[1:-1]:
        e = els.new(pos)
        e.color = col
    return r


def painted_steel(name, paint=(0.04, 0.058, 0.052), rust=0.45, wear=0.5, seed=0.0, scale=1.0, border=None):
    """Old enamel over steel: mottled paint, grime running downward, rust creeping in from the edges
    (and around anything bolted on), chipped edges showing bare metal."""
    m, nt, bsdf = new_mat(name)
    coord = nt.add('ShaderNodeTexCoord')
    mapping = nt.add('ShaderNodeMapping')
    mapping.inputs['Location'].default_value = (seed * 13.1, seed * 7.7, seed * 3.3)
    mapping.inputs['Scale'].default_value = (scale, scale, scale)
    nt.link(coord.outputs['Object'], mapping.inputs['Vector'])

    def mix(a, b, fac, blend='MIX'):
        node = nt.add('ShaderNodeMix', _data_type='RGBA', _blend_type=blend)
        for slot, val in ((6, a), (7, b)):
            if isinstance(val, tuple):
                node.inputs[slot].default_value = val
            else:
                nt.link(val, node.inputs[slot])
        if isinstance(fac, float):
            node.inputs['Factor'].default_value = fac
        else:
            nt.link(fac, node.inputs['Factor'])
        return node.outputs[2]

    def math(op, a, b):
        node = nt.add('ShaderNodeMath', _operation=op)
        for i, v in enumerate((a, b)):
            if isinstance(v, float):
                node.inputs[i].default_value = v
            else:
                nt.link(v, node.inputs[i])
        return node.outputs['Value']

    noise = lambda sc, det, rough, vec=None: (lambda n: (nt.link(vec or mapping.outputs['Vector'], n.inputs['Vector']), n)[1])(
        nt.add('ShaderNodeTexNoise', Scale=sc, Detail=det, Roughness=rough))

    n_big = noise(1.1, 4.0, 0.5)
    n_mid = noise(4.5, 10.0, 0.6)
    n_fine = noise(70.0, 6.0, 0.7)

    # Rust: driven by edge proximity, broken up by noise so it creeps in irregularly.
    edge_rust = None
    if border:
        sep = nt.add('ShaderNodeSeparateXYZ')
        nt.link(coord.outputs['Object'], sep.inputs['Vector'])
        ax = math('ABSOLUTE', sep.outputs['X'], 0.0)
        ay = math('ABSOLUTE', sep.outputs['Y'], 0.0)
        box = math('MAXIMUM', ax, ay)
        mr = nt.add('ShaderNodeMapRange')
        mr.inputs['From Min'].default_value = border * 0.86
        mr.inputs['From Max'].default_value = border
        nt.link(box, mr.inputs['Value'])
        edge_rust = mr.outputs['Result']
    blob = math('MULTIPLY', n_mid.outputs['Fac'], 1.0)
    if edge_rust is not None:
        blob = math('ADD', blob, math('MULTIPLY', math('POWER', edge_rust, 2.0), 0.3))
    r_rust = ramp(nt, [(0.7 - rust * 0.1, (0, 0, 0, 1)), (0.8 - rust * 0.1, (1, 1, 1, 1))])
    nt.link(blob, r_rust.inputs['Fac'])
    rust_mask = r_rust.outputs['Color']

    # Grime streaks: vertical stretched noise, mostly darker paint rather than rust.
    streak_map = nt.add('ShaderNodeMapping')
    streak_map.inputs['Scale'].default_value = (9 * scale, 0.5 * scale, 1)
    streak_map.inputs['Location'].default_value = (seed * 5.0, 0, 0)
    nt.link(coord.outputs['Object'], streak_map.inputs['Vector'])
    n_streak = noise(2.2, 5.0, 0.55, streak_map.outputs['Vector'])
    r_streak = ramp(nt, [(0.55, (0, 0, 0, 1)), (0.8, (1, 1, 1, 1))])
    nt.link(n_streak.outputs['Fac'], r_streak.inputs['Fac'])

    # Edge wear: convex edges via AO sampled from inside.
    ao = nt.add('ShaderNodeAmbientOcclusion', Distance=0.05)
    ao.inside = True
    ao.samples = 8
    r_edge = ramp(nt, [(0.0, (1, 1, 1, 1)), (0.3 + (1 - wear) * 0.3, (0, 0, 0, 1))])
    nt.link(ao.outputs['AO'], r_edge.inputs['Fac'])
    edge_noise = math('MULTIPLY', r_edge.outputs['Color'], n_fine.outputs['Fac'])
    r_edge2 = ramp(nt, [(0.22, (0, 0, 0, 1)), (0.34, (1, 1, 1, 1))])
    nt.link(edge_noise, r_edge2.inputs['Fac'])
    edge_mask = r_edge2.outputs['Color']

    # Colour build-up.
    pr, pg, pb = paint
    paint_c = mix((pr * 1.35, pg * 1.3, pb * 1.25, 1), (pr * 0.7, pg * 0.72, pb * 0.7, 1), n_big.outputs['Fac'])
    paint_c = mix(paint_c, (pr * 0.55, pg * 0.55, pb * 0.5, 1), math('MULTIPLY', n_fine.outputs['Fac'], 0.6))
    paint_c = mix(paint_c, (0.03, 0.03, 0.025, 1), math('MULTIPLY', r_streak.outputs['Color'], 0.55))
    rust_col = ramp(nt, [(0.3, (0.03, 0.014, 0.008, 1)), (0.5, (0.075, 0.03, 0.013, 1)), (0.75, (0.14, 0.055, 0.022, 1))])
    nt.link(n_fine.outputs['Fac'], rust_col.inputs['Fac'])
    col = mix(paint_c, rust_col.outputs['Color'], rust_mask)
    col = mix(col, (0.36, 0.35, 0.33, 1), edge_mask)
    nt.link(col, bsdf.inputs['Base Color'])

    nt.link(math('MULTIPLY', edge_mask, 0.9), bsdf.inputs['Metallic'])
    rough = nt.add('ShaderNodeMapRange')
    rough.inputs['To Min'].default_value = 0.42
    rough.inputs['To Max'].default_value = 0.9
    nt.link(math('MAXIMUM', rust_mask, math('MULTIPLY', r_streak.outputs['Color'], 0.5)), rough.inputs['Value'])
    nt.link(rough.outputs['Result'], bsdf.inputs['Roughness'])

    bump = nt.add('ShaderNodeBump', Strength=0.35, Distance=0.02)
    nt.link(math('ADD', math('MULTIPLY', n_fine.outputs['Fac'], 0.4), math('MULTIPLY', rust_mask, 0.8)), bump.inputs['Height'])
    nt.link(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return m


def metal(name, color=(0.55, 0.55, 0.52), rough=0.32, brushed=False, grime=0.3):
    m, nt, bsdf = new_mat(name)
    bsdf.inputs['Metallic'].default_value = 1.0
    coord = nt.add('ShaderNodeTexCoord')
    n = nt.add('ShaderNodeTexNoise', Scale=40.0, Detail=10.0)
    if brushed:
        mp = nt.add('ShaderNodeMapping')
        mp.inputs['Scale'].default_value = (1, 120, 1)
        nt.link(coord.outputs['Object'], mp.inputs['Vector'])
        nt.link(mp.outputs['Vector'], n.inputs['Vector'])
    else:
        nt.link(coord.outputs['Object'], n.inputs['Vector'])
    col = nt.add('ShaderNodeMix', _data_type='RGBA')
    col.inputs[6].default_value = (*color, 1)
    col.inputs[7].default_value = (color[0] * (1 - grime), color[1] * (1 - grime), color[2] * (1 - grime * 1.1), 1)
    nt.link(n.outputs['Fac'], col.inputs['Factor'])
    nt.link(col.outputs[2], bsdf.inputs['Base Color'])
    r = nt.add('ShaderNodeMapRange')
    r.inputs['To Min'].default_value = rough * 0.7
    r.inputs['To Max'].default_value = rough * 1.4
    nt.link(n.outputs['Fac'], r.inputs['Value'])
    nt.link(r.outputs['Result'], bsdf.inputs['Roughness'])
    return m


def plastic(name, color, rough=0.35, coat=0.6, emission=None):
    m, nt, bsdf = new_mat(name)
    bsdf.inputs['Base Color'].default_value = (*color, 1)
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Coat Weight'].default_value = coat
    bsdf.inputs['Coat Roughness'].default_value = 0.12
    bsdf.inputs['Subsurface Weight'].default_value = 0.15
    if emission:
        bsdf.inputs['Emission Color'].default_value = (*emission[0], 1)
        bsdf.inputs['Emission Strength'].default_value = emission[1]
    return m


def enamel_face(name, color=(0.78, 0.74, 0.62)):
    """Aged cream gauge face with foxing."""
    m, nt, bsdf = new_mat(name)
    coord = nt.add('ShaderNodeTexCoord')
    n = nt.add('ShaderNodeTexNoise', Scale=6.0, Detail=12.0, Roughness=0.6)
    nt.link(coord.outputs['Object'], n.inputs['Vector'])
    r = ramp(nt, [(0.35, (*color, 1)), (0.6, (color[0] * 0.86, color[1] * 0.8, color[2] * 0.66, 1)), (0.8, (0.45, 0.33, 0.2, 1))])
    nt.link(n.outputs['Fac'], r.inputs['Fac'])
    nt.link(r.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = 0.55
    return m


def glass(name):
    m, nt, bsdf = new_mat(name)
    bsdf.inputs['Base Color'].default_value = (0.9, 1, 0.95, 1)
    bsdf.inputs['Roughness'].default_value = 0.04
    bsdf.inputs['Transmission Weight'].default_value = 1.0
    bsdf.inputs['IOR'].default_value = 1.5
    return m


def screw(name, loc, r, mat, slot_angle=0.0):
    head = sphere(name, r, loc=(loc[0], loc[1], loc[2]), mat=mat, scale=(1, 1, 0.45))
    slot = cube(name + '_slot', (r * 2.4, r * 0.28, r * 0.8), loc=(loc[0], loc[1], loc[2] + r * 0.42))
    slot.rotation_euler = (0, 0, slot_angle)
    boolean(head, slot)
    return head


# ----------------------------------------------------------------------------------------- assets

def asset_panel():
    """9-slice panel plate: bevelled enamelled steel with corner rivets."""
    reset(512, 512)
    steel = painted_steel('PanelSteel', rust=0.5, wear=0.6, seed=1.0, border=2.54)
    plate = cube('Plate', (5.08, 5.08, 0.16), loc=(0, 0, 0), mat=steel)
    bevel(plate, 0.07, 5)
    s = 2.37
    for i, (x, y) in enumerate([(-s, s), (s, s), (-s, -s), (s, -s)]):
        sphere(f'Rivet{i}', 0.1, loc=(x, y, 0.08), mat=steel, scale=(1, 1, 0.6))
    render('panel')


def ring(name, r_out, r_in, depth, loc, mat, verts=160):
    o = cylinder(name, r_out, depth, loc, mat, verts)
    cut = cylinder(name + '_cut', r_in, depth * 3, loc, None, verts)
    boolean(o, cut)
    return o


def rounded_box(name, size, radius, loc=(0, 0, 0), mat=None, segments=6):
    o = cube(name, size, loc, mat)
    m = o.modifiers.new('Round', 'BEVEL')
    m.width = radius
    m.segments = segments
    m.affect = 'EDGES'
    m.limit_method = 'ANGLE'
    m.angle_limit = math.radians(60)
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.modifier_apply(modifier=m.name)
    return o


def rubber():
    m, nt, bsdf = new_mat('Rubber')
    bsdf.inputs['Base Color'].default_value = (0.012, 0.013, 0.012, 1)
    bsdf.inputs['Roughness'].default_value = 0.75
    return m


def bakelite():
    m = plastic('Bakelite', (0.018, 0.016, 0.014), rough=0.32, coat=0.35)
    return m


def machined_aluminium():
    """Concentric lathe marks (anisotropic look faked with ring bump)."""
    m, nt, bsdf = new_mat('Aluminium')
    bsdf.inputs['Base Color'].default_value = (0.72, 0.72, 0.7, 1)
    bsdf.inputs['Metallic'].default_value = 1.0
    bsdf.inputs['Roughness'].default_value = 0.42
    coord = nt.add('ShaderNodeTexCoord')
    wave = nt.add('ShaderNodeTexWave', Scale=60.0, Distortion=0.6, Detail=2.0)
    wave.wave_type = 'RINGS'
    nt.link(coord.outputs['Object'], wave.inputs['Vector'])
    bump = nt.add('ShaderNodeBump', Strength=0.08, Distance=0.01)
    nt.link(wave.outputs['Fac'], bump.inputs['Height'])
    nt.link(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return m


# Geometry ratios the web code relies on (keep in sync with src/ui/consoleArt.js).
SCOPE_HOLE = 2.08 / 2.56    # scope bezel: hole radius / half image size
GAUGE_FACE = 2.05 / 2.56    # gauge: visible face radius / half image size


def asset_scope_bezel():
    reset(1024, 1024, scale=0.5)
    steel = painted_steel('BezelSteel', paint=(0.04, 0.055, 0.05), rust=0.35, wear=0.7, seed=2.0)
    gun = metal('Gunmetal', (0.2, 0.21, 0.2), rough=0.38, grime=0.5)
    screw_m = metal('Screw', (0.45, 0.43, 0.4), rough=0.4, grime=0.45)
    outer = ring('Bezel', 2.52, 2.18, 0.3, (0, 0, 0), steel)
    bevel(outer, 0.04, 4)
    lip = ring('Lip', 2.22, 2.12, 0.36, (0, 0, 0.02), gun)
    bevel(lip, 0.02, 3)
    ring('Gasket', 2.14, 2.08, 0.28, (0, 0, -0.02), rubber())
    for k in range(12):
        a = k / 12 * math.tau + math.pi / 12
        screw(f'Screw{k}', (math.cos(a) * 2.37, math.sin(a) * 2.37, 0.15), 0.065, screw_m, slot_angle=a * 1.7)
    render('scope_bezel')


def asset_crt_frame():
    reset(512, 512)
    steel = painted_steel('FrameSteel', paint=(0.04, 0.056, 0.05), rust=0.4, wear=0.65, seed=3.0, border=2.56)
    screw_m = metal('Screw', (0.45, 0.43, 0.4), rough=0.4, grime=0.45)
    plate = cube('Frame', (5.12, 5.12, 0.22), (0, 0, 0), steel)
    bevel(plate, 0.05, 4)
    hole = rounded_box('Hole', (3.96, 3.96, 1.0), 0.42)
    boolean(plate, hole)
    gasket = rounded_box('Gasket', (4.0, 4.0, 0.14), 0.44, (0, 0, -0.02), rubber())
    inner = rounded_box('GasketCut', (3.8, 3.8, 1.0), 0.36)
    boolean(gasket, inner)
    for i, (x, y) in enumerate([(-2.25, 2.25), (2.25, 2.25), (-2.25, -2.25), (2.25, -2.25)]):
        screw(f'Screw{i}', (x, y, 0.11), 0.09, screw_m, slot_angle=i * 0.9)
    render('crt_frame')


def asset_ping(pressed):
    reset(512, 512)
    base_m = metal('Crinkle', (0.05, 0.05, 0.048), rough=0.75, grime=0.6)
    chrome = metal('Chrome', (0.85, 0.84, 0.8), rough=0.16, grime=0.15)
    red = plastic('RedDome', (0.5, 0.035, 0.012), rough=0.22, coat=0.9)
    base = cylinder('Base', 2.48, 0.2, (0, 0, 0), base_m, 128)
    bevel(base, 0.05, 3)
    collar = ring('Collar', 2.18, 1.83, 0.36, (0, 0, 0.2), chrome)
    bevel(collar, 0.06, 5)
    z = -0.02 if pressed else 0.4
    if pressed:
        red = plastic('RedDomeDown', (0.36, 0.022, 0.008), rough=0.3, coat=0.7)
    body = cylinder('Dome', 1.76, 0.4, (0, 0, z), red, 128)
    bevel(body, 0.12, 6)
    sphere('Cap', 1.62, (0, 0, z + 0.18), red, scale=(1, 1, 0.16))
    render('ping_down' if pressed else 'ping_up')


def asset_toggle(down):
    reset(384, 512)
    steel = painted_steel('ToggleSteel', paint=(0.04, 0.055, 0.05), rust=0.3, wear=0.7, seed=4.0, border=2.3)
    chrome = metal('Chrome', (0.82, 0.81, 0.78), rough=0.18, grime=0.2)
    screw_m = metal('Screw', (0.45, 0.43, 0.4), rough=0.4, grime=0.45)
    plate = cube('Plate', (3.0, 4.6, 0.14), (0, 0, 0), steel)
    bevel(plate, 0.05, 4)
    for i, y in enumerate((1.95, -1.95)):
        screw(f'Screw{i}', (0, y, 0.08), 0.1, screw_m, slot_angle=i * 1.1)
    ring('Washer', 0.78, 0.3, 0.06, (0, 0, 0.1), chrome)
    nut = cylinder('Nut', 0.58, 0.3, (0, 0, 0.25), chrome, 6)
    bevel(nut, 0.04, 2)
    tilt = math.radians(38)
    sign = -1 if down else 1
    length = 1.55
    d = Vector((0, sign * math.sin(tilt), math.cos(tilt)))
    pivot = Vector((0, 0, 0.35))
    bpy.ops.mesh.primitive_cone_add(radius1=0.17, radius2=0.11, depth=length, location=pivot + d * (length / 2), vertices=48)
    bat = bpy.context.active_object
    bat.data.materials.append(chrome)
    bat.rotation_euler = (-sign * tilt, 0, 0)
    shade_smooth(bat)
    sphere('Tip', 0.17, pivot + d * length, chrome)
    render('toggle_down' if down else 'toggle_up')


KNOB_RIDGES = 60


def asset_knob():
    reset(512, 512)
    bk = bakelite()
    skirt = cylinder('Skirt', 2.38, 0.22, (0, 0, 0), bk, 160)
    bevel(skirt, 0.06, 4)
    body = cylinder('Body', 1.96, 0.72, (0, 0, 0.44), bk, 160)
    bevel(body, 0.08, 5)
    for k in range(KNOB_RIDGES):
        a = k / KNOB_RIDGES * math.tau
        r = cube(f'Ridge{k}', (0.22, 0.09, 0.62), (math.cos(a) * 1.98, math.sin(a) * 1.98, 0.44), bk)
        r.rotation_euler = (0, 0, a)
    cap = cylinder('Cap', 1.32, 0.12, (0, 0, 0.82), machined_aluminium(), 160)
    bevel(cap, 0.03, 3)
    render('knob')


def asset_key(pressed):
    reset(256, 256)
    well_m = rubber()
    cap_m = plastic('KeyCap', (0.035, 0.04, 0.038), rough=0.5, coat=0.2)
    well = rounded_box('Well', (2.36, 2.36, 0.3), 0.3, (0, 0, -0.1), well_m)
    z = 0.12 if pressed else 0.32
    cap = rounded_box('Cap', (2.0, 2.0, 0.6), 0.26, (0, 0, z), cap_m)
    dish = sphere('Dish', 5.0, (0, 0, z + 0.3 + 4.93))
    boolean(cap, dish)
    shade_smooth(cap)
    render('key_down' if pressed else 'key_up')


def asset_gauge():
    reset(512, 512)
    brass = metal('Brass', (0.5, 0.4, 0.24), rough=0.3, grime=0.55)
    bez = ring('Bezel', 2.5, 2.05, 0.34, (0, 0, 0.1), brass)
    bevel(bez, 0.08, 5)
    cylinder('Face', 2.08, 0.06, (0, 0, 0.0), enamel_face('Face'), 160)
    for k in range(3):
        a = k / 3 * math.tau + 0.5
        screw(f'Screw{k}', (math.cos(a) * 2.28, math.sin(a) * 2.28, 0.27), 0.07, brass, slot_angle=a)
    render('gauge')


ASSETS = {
    'panel': asset_panel,
    'scope_bezel': asset_scope_bezel,
    'crt_frame': asset_crt_frame,
    'ping_up': lambda: asset_ping(False),
    'ping_down': lambda: asset_ping(True),
    'toggle_up': lambda: asset_toggle(False),
    'toggle_down': lambda: asset_toggle(True),
    'knob': asset_knob,
    'key_up': lambda: asset_key(False),
    'key_down': lambda: asset_key(True),
    'gauge': asset_gauge,
}

# Web export: name -> longest side in px.
WEB_SIZES = {
    'panel': 512, 'scope_bezel': 1024, 'crt_frame': 512, 'ping_up': 320, 'ping_down': 320,
    'toggle_up': 240, 'toggle_down': 240, 'knob': 320, 'key_up': 128, 'key_down': 128, 'gauge': 320,
}


def export_web(names):
    from PIL import Image
    os.makedirs(OUT_WEB, exist_ok=True)
    for n in names:
        im = Image.open(os.path.join(OUT_PNG, f'{n}.png')).convert('RGBA')
        side = WEB_SIZES[n]
        k = side / max(im.size)
        if k < 1:
            im = im.resize((round(im.size[0] * k), round(im.size[1] * k)), Image.LANCZOS)
        path = os.path.join(OUT_WEB, f'{n}.webp')
        im.save(path, 'WEBP', quality=86, method=6)
        print('exported', path, os.path.getsize(path) // 1024, 'KB')


def main(argv):
    names = argv or list(ASSETS)
    for n in names:
        ASSETS[n]()
    export_web(names)


if __name__ == '__main__':
    args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
    main(args)
