#!/usr/bin/env python3
"""Accept a prebuilt page of the web UI for the firmware image (issue #311).

    check_page.py <page.html> <repo root> <output.html>

A firmware build with GW_WEB_PAGE=<page.html> (the page of the CI job webui-build, or of
build_page.mjs on another computer) runs this script in place of Node.js and Vite. The page must
have its list of sources, <page.html>.sources, from build_page.mjs: the SHA-256 of the page and of
each source file. The script refuses the page when the page or a source file of the checkout
differs from the list, or when a source file was added or removed. Then the firmware cannot embed
the page of another commit. Else it copies the page to <output.html>.

The rule of the source files is the rule of sources_of() in build_page.mjs: www/index.html, each
file in a subfolder of www/, and package.json, package-lock.json and build_page.mjs of
idf/tools/web. test_check_page.py compares the two. Only the standard library: the IDF build
runs this with its Python."""
import hashlib
import pathlib
import shutil
import sys

WWW = "idf/components/gw_web/www"
TOOLS = ("idf/tools/web/package.json", "idf/tools/web/package-lock.json",
         "idf/tools/web/build_page.mjs")


def sources_of(root):
    """The source files of the page, as paths from @root, in the order of build_page.mjs."""
    www = root / WWW
    files = [www / "index.html"]
    for sub in sorted(p for p in www.iterdir() if p.is_dir()):
        files += [p for p in sub.rglob("*") if p.is_file()]
    return [str(f.relative_to(root)) for f in files] + list(TOOLS)


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def problems(page, root):
    """The differences between the page, its list of sources and the checkout; [] when none."""
    listing = page.with_name(page.name + ".sources")
    if not listing.is_file():
        return [f"{listing} is missing: make the page with build_page.mjs"]
    want = {}
    for line in listing.read_text().splitlines():
        digest, _, name = line.partition("  ")
        want[name] = digest
    out = []
    if want.pop("page", None) != sha256(page):
        out.append(f"{page} is not the page of its list of sources")
    have = {name: sha256(root / name) for name in sources_of(root)}
    for name in sorted(set(want) | set(have)):
        if name not in have:
            out.append(f"{name}: in the list, not in the checkout")
        elif name not in want:
            out.append(f"{name}: in the checkout, not in the list")
        elif want[name] != have[name]:
            out.append(f"{name}: changed after the build of the page")
    return out


def main(argv):
    if len(argv) != 4:
        sys.exit(f"usage: {argv[0]} <page.html> <repo root> <output.html>")
    page, root, out = pathlib.Path(argv[1]).resolve(), pathlib.Path(argv[2]).resolve(), pathlib.Path(argv[3])
    if not page.is_file():
        sys.exit(f"check_page.py: GW_WEB_PAGE={page} is not a file")
    found = problems(page, root)
    if found:
        sys.exit("check_page.py: GW_WEB_PAGE is not the page of these sources (issue #311). Build "
                 "the page again, or build without GW_WEB_PAGE:\n  " + "\n  ".join(found))
    shutil.copyfile(page, out)


if __name__ == "__main__":
    main(sys.argv)
