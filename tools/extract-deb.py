#!/usr/bin/env python3
"""Extract data.tar.* from every .deb in a directory into <out>/<pkg>/.

macOS `ar` refuses these archives, so parse the common ar format directly.
"""
import sys
import tarfile
from pathlib import Path


def members(data: bytes):
    if data[:8] != b"!<arch>\n":
        raise SystemExit("not an ar archive")
    off = 8
    while off + 60 <= len(data):
        header = data[off : off + 60]
        name = header[0:16].decode("utf-8", "replace").strip().rstrip("/")
        size = int(header[48:58].decode().strip())
        off += 60
        yield name, data[off : off + size]
        off += size + (size % 2)


def main():
    src, out = Path(sys.argv[1]), Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)

    for deb in sorted(src.glob("*.deb")):
        dest = out / deb.name.split("_", 1)[0]
        dest.mkdir(parents=True, exist_ok=True)

        for member, body in members(deb.read_bytes()):
            if not member.startswith("data.tar"):
                continue
            archive = dest / member
            archive.write_bytes(body)
            with tarfile.open(archive) as tar:
                try:
                    tar.extractall(dest, filter="data")  # Python >= 3.12
                except TypeError:
                    tar.extractall(dest)
            break
        else:
            raise SystemExit(f"{deb}: no data.tar member")
        print(f"{deb.name} -> {dest}")


if __name__ == "__main__":
    main()
