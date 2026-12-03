#!/usr/bin/env python3
"""Accept a prebuilt page of the web UI for the firmware image (issue #311).

    check_page.py <page.html> <repo root> [<output.html>]

A firmware build with GW_WEB_PAGE=<page.html> (the artifact of the CI job webui-page, or a page of
build_page.mjs on another computer) runs this script in place of Node.js and Vite. The page must
have its list of inputs, <page.html>.sources, from build_page.mjs (which tells what the inputs
are). The script refuses the page when the page or an input in the checkout differs from the
list. Then the firmware cannot embed the page of another commit. Else it copies the page to
<output.html>, when given. Only the standard library: the IDF build runs this with its Python."""
import hashlib
import pathlib
import shutil
import sys


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def parse_sources(text):
    """The list of inputs of build_page.mjs ("<sha256>  <name>" lines) as ({name: sha256}, the
    lines that are not in that form); the page has the name "page". Empty lines are ignored."""
    want, bad = {}, []
    for line in text.splitlines():
        digest, sep, name = line.partition("  ")
        if not line.strip():
            continue
        if not sep or len(digest) != 64 or not name:
            bad.append(line)
        else:
            want[name] = digest
    return want, bad


def read_sources(listing):
    """parse_sources() of the file @listing, without the lines that are not in the form."""
    return parse_sources(listing.read_text())[0]


def problems_of(page, text, root):
    """The differences between the bytes of a page, the text of its list of inputs and the
    checkout @root; [] when none. e2e.py also uses it on the page of a firmware build."""
    want, bad = parse_sources(text)
    out = [f"the list of inputs has a line that is not \"<sha256>  <name>\": {line!r}" for line in bad]
    if want.pop("page", None) != hashlib.sha256(page).hexdigest():
        out.append("the page is not the page of its list of inputs")
    for name, digest in sorted(want.items()):
        f = root / name
        if not f.is_file():
            out.append(f"{name}: in the list, not in the checkout")
        elif sha256(f) != digest:
            out.append(f"{name}: changed after the build of the page")
    return out


def problems(page, root):
    """problems_of() for the file @page and its list <page>.sources."""
    listing = page.with_name(page.name + ".sources")
    if not listing.is_file():
        return [f"{listing} is missing: make the page with build_page.mjs"]
    return problems_of(page.read_bytes(), listing.read_text(), root)


def main(argv):
    if len(argv) not in (3, 4):
        sys.exit(f"usage: {argv[0]} <page.html> <repo root> [<output.html>]")
    page, root = pathlib.Path(argv[1]).resolve(), pathlib.Path(argv[2]).resolve()
    if not page.is_file():
        sys.exit(f"check_page.py: GW_WEB_PAGE={page} is not a file")
    found = problems(page, root)
    if found:
        sys.exit(f"check_page.py: {page} is not the page of these sources (issue #311):\n  "
                 + "\n  ".join(found) + "\nMake the page again (npm run build --prefix idf/tools/web "
                 "writes build-webui/index.html), or build without it: remove GW_WEB_PAGE from the "
                 "environment and run idf.py -U GW_WEB_PAGE reconfigure; a build without Node.js "
                 "takes build-webui/index.html when it is there.")
    if len(argv) == 4:
        # the list goes with the page: the E2E harness compares it with its checkout (#311)
        shutil.copyfile(page, argv[3])
        shutil.copyfile(page.with_name(page.name + ".sources"), argv[3] + ".sources")


if __name__ == "__main__":
    main(sys.argv)
