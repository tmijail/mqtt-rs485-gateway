#!/usr/bin/env python3
"""Compress a page of the web UI for the firmware image (issue #309).

    gzip_page.py <source> <output>

The output is reproducible: the gzip header has no file name and the time 0, so two builds
of the same commit with the same Python give the same bytes. The firmware sends the file with
Content-Encoding: gzip. Only the standard library: the IDF build runs this with its Python."""
import gzip
import os
import sys


def main(argv):
    if len(argv) != 3:
        sys.exit(f"usage: {argv[0]} <source> <output>")
    with open(argv[1], "rb") as f:
        data = f.read()
    packed = gzip.compress(data, compresslevel=9, mtime=0)
    if gzip.decompress(packed) != data:
        sys.exit(f"{argv[1]}: the compressed file does not decompress to the source")
    tmp = argv[2] + ".tmp"
    with open(tmp, "wb") as f:
        f.write(packed)
    os.replace(tmp, argv[2])


if __name__ == "__main__":
    main(sys.argv)
