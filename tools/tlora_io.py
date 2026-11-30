"""The .tlora cartridge, the same bytes js/evelyn_roy3.js buildTlora writes.

Magic "TLRA", 40-byte header, then one record per adapter:
layer uint16, target uint8 (0 wq, 1 wk, 2 wv, 3 wo, 4 f1, 5 f2), pad,
then A (rank x cols) and B (rows x rank) as per-row float32 scale + int8.
No torch. train_roy3.py calls this after it has numpy arrays.
"""
import math
import struct
import zlib


def _jround(x):
    """JS Math.round: half away from zero, including negatives."""
    if x >= 0:
        return int(math.floor(x + 0.5))
    return -int(math.floor(-x + 0.5))

TARGETS = ["wq", "wk", "wv", "wo", "f1", "f2", "router"]
HEADER = 40


def dims_bytes(vocab, ctx, D, L, H, HID):
    return struct.pack("<IIHHHH", int(vocab), int(ctx), int(D), int(L), int(H), int(HID))


def quant_rows(weight):
    """weight: sequence of rows, each a sequence of floats. Returns concatenated row bytes."""
    out = bytearray()
    for row in weight:
        big = 0.0
        for v in row:
            a = abs(float(v))
            if a > big:
                big = a
        scale = (big / 127.0) if big > 1e-20 else 1e-20
        qs = bytearray(len(row))
        for i, v in enumerate(row):
            q = _jround(float(v) / scale)
            if q > 127:
                q = 127
            elif q < -127:
                q = -127
            qs[i] = q & 0xFF
        out += struct.pack("<f", scale)
        out += qs
    return bytes(out)


def build_tlora(spec, adapters):
    """spec: VOCAB, CTX, D, L, H, HID, rank, alpha.
    adapters: dicts with layer, name, A (rank, cols), B (rows, rank)."""
    dims = dims_bytes(spec["VOCAB"], spec["CTX"], spec["D"], spec["L"], spec["H"], spec["HID"])
    crc = zlib.crc32(dims) & 0xFFFFFFFF
    head = bytearray(HEADER)
    head[0:4] = b"TLRA"
    card = spec.get("meta") or {}
    if spec.get("baseCrc") or spec.get("id") or spec.get("parent") or spec.get("moeExperts") or spec.get("loopControl") or card:
        head[4] = 2
        if spec.get("kvHeads"):
            struct.pack_into("<H", head, 34, int(spec["kvHeads"]))
        if spec.get("moeExperts"):
            struct.pack_into("<H", head, 36, int(spec["moeExperts"]))
    else:
        head[4] = 1
    struct.pack_into("<H", head, 6, int(spec["rank"]))
    struct.pack_into("<f", head, 8, float(spec["alpha"]))
    struct.pack_into("<I", head, 12, crc)
    head[16:32] = dims
    struct.pack_into("<H", head, 32, len(adapters))
    body = bytearray()
    for ad in adapters:
        name = ad["name"]
        if name not in TARGETS:
            raise ValueError("TLORA target " + name)
        rec = struct.pack("<HBB", int(ad["layer"]), TARGETS.index(name), 0)
        body += rec
        body += quant_rows(ad["A"])
        body += quant_rows(ad["B"])
    extra = b""
    if head[4] == 2:
        import json
        payload = dict(card)
        if spec.get("baseCrc"):
            payload["baseCrc"] = int(spec["baseCrc"]) & 0xFFFFFFFF
        if spec.get("moeExperts"):
            payload["moeExperts"] = int(spec["moeExperts"])
        if spec.get("loopControl"):
            payload["loopControl"] = spec["loopControl"]
        if spec.get("id"):
            payload["id"] = spec["id"]
        if spec.get("parent"):
            payload["parent"] = spec["parent"]
        if spec.get("shelf"):
            payload["shelf"] = spec["shelf"]
        if spec.get("licence"):
            payload["licence"] = spec["licence"]
        raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
        extra = struct.pack("<I", len(raw)) + raw
    return bytes(head) + bytes(body) + extra


def write_tlora(path, spec, adapters):
    blob = build_tlora(spec, adapters)
    with open(path, "wb") as f:
        f.write(blob)
    return len(blob)
