"""Convert the FastMRZ text-line recogniser (ONNX, Apache-2.0) to the INT8 `MRZ1` file read by MrzReader.

    pip install fastmrz==3.1.1 onnx numpy
    python scripts/export-mrz-model.py packages/react-native/assets/mrz_ocr.bin

File layout (little endian): magic `MRZ1`, u32 layer count, then per layer
    u32 inC, outC, kernelH, kernelW, padH, padW, poolH, poolW, relu
    f32 scale[outC], f32 bias[outC], i8 weight[outC][kernelW][kernelH][inC]
Weights are symmetric INT8 per output channel. Pooling runs after the activation (1x1 = none).
"""
import importlib.util
import os
import struct
import sys

import numpy as np
import onnx
from onnx import helper, numpy_helper


def default_model():
    spec = importlib.util.find_spec("fastmrz")
    return os.path.join(os.path.dirname(spec.origin), "model", "mrz_rec.onnx")


def main(out_path, onnx_path=None):
    graph = onnx.load(onnx_path or default_model()).graph
    init = {t.name: numpy_helper.to_array(t) for t in graph.initializer}
    layers = []
    for node in graph.node:
        attr = {a.name: helper.get_attribute_value(a) for a in node.attribute}
        if node.op_type == "Conv":
            assert attr["strides"] == [1, 1] and attr["dilations"] == [1, 1] and attr["group"] == 1
            assert attr["pads"][:2] == attr["pads"][2:]
            layers.append(dict(w=init[node.input[1]], b=init[node.input[2]], pad=attr["pads"][:2], pool=[1, 1], relu=0))
        elif node.op_type == "Relu":
            layers[-1]["relu"] = 1
        elif node.op_type == "MaxPool":
            assert attr["kernel_shape"] == attr["strides"] and not any(attr["pads"])
            layers[-1]["pool"] = attr["kernel_shape"]
        else:
            raise SystemExit("Unsupported operator: " + node.op_type)

    blob = [b"MRZ1", struct.pack("<I", len(layers))]
    for layer in layers:
        w = layer["w"].astype(np.float32)
        out_c, in_c, kh, kw = w.shape
        scale = np.maximum(np.abs(w).reshape(out_c, -1).max(axis=1), 1e-8) / 127.0
        q = np.clip(np.round(w / scale[:, None, None, None]), -127, 127).astype(np.int8)
        blob.append(struct.pack("<9I", in_c, out_c, kh, kw, *layer["pad"], *layer["pool"], layer["relu"]))
        blob += [scale.astype("<f4").tobytes(), layer["b"].astype("<f4").tobytes(), q.transpose(0, 3, 2, 1).tobytes()]
    data = b"".join(blob)
    with open(out_path, "wb") as fh:
        fh.write(data)
    print(out_path, len(data), "bytes,", len(layers), "layers")


if __name__ == "__main__":
    main(*sys.argv[1:])
