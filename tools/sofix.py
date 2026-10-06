#!/usr/bin/env python3
"""Truncate versioned ELF shared-library names in string tables.

Android's APK native-lib extractor only accepts `lib*.so`, so `libz.so.1`,
`libcrypto.so.3`, `libicuuc.so.78` … must become `libz.so`, `libcrypto.so`,
`libicuuc.so`. Every versioned name's unversioned form is a prefix, so we can
null out the version suffix in place without moving any bytes.
"""
import struct
import sys
from pathlib import Path

SHT_STRTAB = 3


def patch(path: Path) -> list[str]:
    data = bytearray(path.read_bytes())
    if data[:4] != b"\x7fELF" or data[4] != 2 or data[5] != 1:  # ELF64, little-endian
        return []
    (shoff,) = struct.unpack_from("<Q", data, 0x28)
    shentsize, shnum = struct.unpack_from("<HH", data, 0x3A)
    changed: list[str] = []

    for i in range(shnum):
        base = shoff + i * shentsize
        sh_type = struct.unpack_from("<I", data, base + 4)[0]
        if sh_type != SHT_STRTAB:
            continue
        sh_offset = struct.unpack_from("<Q", data, base + 24)[0]
        sh_size = struct.unpack_from("<Q", data, base + 32)[0]
        pos = sh_offset
        end = sh_offset + sh_size
        while pos < end:
            nul = data.find(0, pos, end)
            if nul == -1:
                break
            name = bytes(data[pos:nul])
            if name.startswith(b"lib") and b".so." in name:
                at = name.find(b".so.") + 3  # the '.' right after "so"
                data[pos + at] = 0
                changed.append(name.decode())
            pos = nul + 1

    if changed:
        path.write_bytes(data)
    return changed


if __name__ == "__main__":
    for arg in sys.argv[1:]:
        p = Path(arg)
        for line in patch(p):
            print(f"{p.name}: {line}")
