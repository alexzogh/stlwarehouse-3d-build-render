"""Standalone native offscreen STL benchmark. Requires wgpu==0.33.0 and numpy."""
import argparse
import json
import statistics
import time
from pathlib import Path

import numpy as np
import wgpu

SIZE = 1024
shader = """
struct V { @builtin(position) pos:vec4f, @location(0) world:vec3f }
@vertex fn vs(@location(0) xyz:vec3f) -> V {
    return V(vec4f(xyz.xy, xyz.z*0.5+0.5, 1), xyz);
}
@fragment fn fs(v:V) -> @location(0) vec4f {
    let normal=normalize(cross(dpdx(v.world),dpdy(v.world)));
    let shade=0.25+0.75*abs(dot(normal,normalize(vec3f(1,2,3))));
    return vec4f(shade*vec3f(0.4,0.75,1),1);
}
"""


def load(path):
    data = path.read_bytes()
    count = int.from_bytes(data[80:84], "little")
    if not 0 < count <= 2000000 or len(data) != 84 + 50 * count:
        raise ValueError("Expected binary STL with up to 2M triangles")
    vertices = np.ndarray((count, 3, 3), "<f4", data, 96, (50, 12, 4)).copy().reshape(-1, 3)
    vertices -= (vertices.max(0) + vertices.min(0)) / 2
    vertices /= np.linalg.norm(vertices, axis=1).max() / 0.95
    if not np.isfinite(vertices).all():
        raise ValueError("Invalid coordinates")
    return vertices


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("stl", type=Path)
    args = parser.parse_args()
    vertices = load(args.stl)
    adapter = wgpu.gpu.request_adapter_sync(power_preference="high-performance")
    device = adapter.request_device_sync()
    module = device.create_shader_module(code=shader)
    pipeline = device.create_render_pipeline(
        layout="auto",
        vertex=dict(module=module, entry_point="vs", buffers=[dict(
            array_stride=12, attributes=[dict(format="float32x3", offset=0, shader_location=0)])]),
        fragment=dict(module=module, entry_point="fs", targets=[dict(format="rgba8unorm")]),
        depth_stencil=dict(format="depth32float", depth_write_enabled=True, depth_compare="less"),
    )
    size = (SIZE, SIZE, 1)
    usage = wgpu.TextureUsage.RENDER_ATTACHMENT
    target = device.create_texture(size=size, format="rgba8unorm", usage=usage | wgpu.TextureUsage.COPY_SRC)
    depth = device.create_texture(size=size, format="depth32float", usage=usage)
    buf = device.create_buffer_with_data(data=vertices, usage=wgpu.BufferUsage.VERTEX)

    def render():
        encoder = device.create_command_encoder()
        render_pass = encoder.begin_render_pass(
            color_attachments=[dict(view=target.create_view(), load_op="clear",
                                    store_op="store", clear_value=(0, 0, 0, 0))],
            depth_stencil_attachment=dict(view=depth.create_view(), depth_clear_value=1,
                                          depth_load_op="clear", depth_store_op="store"))
        render_pass.set_pipeline(pipeline)
        render_pass.set_vertex_buffer(0, buf)
        render_pass.draw(len(vertices))
        render_pass.end()
        device.queue.submit([encoder.finish()])
        return bytes(device.queue.read_texture(dict(texture=target), dict(bytes_per_row=4*SIZE), size))

    reference = render()
    coverage = reference[3::4].count(255)
    if not 0 < coverage < SIZE**2:
        raise RuntimeError("No visible silhouette")
    samples = []
    for _ in range(20):
        start = time.perf_counter()
        result = render()
        samples.append((time.perf_counter()-start)*1000)
        if result != reference:
            raise RuntimeError("Unstable render")
    print(json.dumps(dict(device=adapter.info["device"], backend=adapter.info["backend_type"],
                          triangles=len(vertices)//3, pixels=coverage, median_ms=statistics.median(samples))))


if __name__ == "__main__":
    main()
