#!/usr/bin/env python3
"""Accept a prebuilt page of the web UI for the firmware image (issue #311).

    check_page.py <page.html> <repo root> [<output.html>]

A firmware build with GW_WEB_PAGE=<page.html> (the artifact of the CI job webui-page, or a page of
build_page.mjs on another computer) runs this script in place of Node.js and Vite. The page must
have its list of inputs, <page.html>.sources, from build_page.mjs: the SHA-256 of the page and of
each input of the bundle (index.html, the modules that Vite read, the package files and
build_page.mjs). The script refuses the page when the page or an input in the checkout differs
from the list. A new module needs a change of a module that imports it, so the list also finds an
added module. Then the firmware cannot embed the page of another commit. Else it copies the page
to <output.html>, when given. Only the standard library: the IDF build runs this with its Python."""
import hashlib
import pathlib
import shutil
import sys


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def problems(page, root):
    """The differences between the page, its list of inputs and the checkout; [] when none."""
    listing = page.with_name(page.name + ".sources")
    if not listing.is_file():
        return [f"{listing} is missing: make the page with build_page.mjs"]
    want = dict(reversed(line.split("  ", 1)) for line in listing.read_text().splitlines())
    out = []
    if want.pop("page", None) != sha256(page):
        out.append(f"{page} is not the page of its list of sources")
    for name, digest in sorted(want.items()):
        f = root / name
        if not f.is_file():
            out.append(f"{name}: in the list, not in the checkout")
        elif sha256(f) != digest:
            out.append(f"{name}: changed after the build of the page")
    return out


def main(argv):
    if len(argv) not in (3, 4):
        sys.exit(f"usage: {argv[0]} <page.html> <repo root> [<output.html>]")
    page, root = pathlib.Path(argv[1]).resolve(), pathlib.Path(argv[2]).resolve()
    if not page.is_file():
        sys.exit(f"check_page.py: GW_WEB_PAGE={page} is not a file")
    found = problems(page, root)
    if found:
        sys.exit("check_page.py: GW_WEB_PAGE is not the page of these sources (issue #311). Build "
                 "the page again, or build without GW_WEB_PAGE:\n  " + "\n  ".join(found))
    if len(argv) == 4:
        shutil.copyfile(page, argv[3])


if __name__ == "__main__":
    main(sys.argv)
