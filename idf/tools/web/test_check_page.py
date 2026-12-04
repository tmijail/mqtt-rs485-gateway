#!/usr/bin/env python3
"""Self-test of check_page.py (issue #311). It needs Node.js and the Vite of idf/tools/web
(npm ci --prefix idf/tools/web --ignore-scripts): the first test builds the page with
build_page.mjs, and check_page.py must accept it with its list of inputs. Each other test changes
one file of a copy of the inputs, and check_page.py must refuse the page.

    python3 idf/tools/web/test_check_page.py"""
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))
import check_page  # noqa: E402

WWW = "idf/components/gw_web/www"


class CheckPage(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        # the build runs on the real checkout (node_modules of idf/tools/web)
        cls.page = pathlib.Path(cls.tmp.name) / "index.html"
        subprocess.run(["node", str(HERE / "build_page.mjs"),
                        str(ROOT / WWW / "index.html"), str(cls.page)], check=True)
        cls.root = pathlib.Path(cls.tmp.name) / "repo"
        cls.inputs = set(check_page.read_sources(cls.page.with_name("index.html.sources"))) - {"page"}
        for name in cls.inputs:
            (cls.root / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / name, cls.root / name)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def setUp(self):
        self.work = pathlib.Path(tempfile.mkdtemp(dir=self.tmp.name))
        self.repo = self.work / "repo"
        shutil.copytree(self.root, self.repo)
        self.pg = self.work / "index.html"
        shutil.copyfile(self.page, self.pg)
        shutil.copyfile(self.page.with_name("index.html.sources"), self.work / "index.html.sources")

    def run_check(self):
        return subprocess.run([sys.executable, str(HERE / "check_page.py"), str(self.pg),
                               str(self.repo), str(self.work / "out.html")],
                              capture_output=True, text=True)

    def test_the_page_of_the_checkout_is_accepted(self):
        self.assertEqual(check_page.problems(self.pg, self.repo), [])
        r = self.run_check()
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual((self.work / "out.html").read_bytes(), self.pg.read_bytes())

    def refused(self, text):
        r = self.run_check()
        self.assertNotEqual(r.returncode, 0)
        self.assertIn(text, r.stderr)
        self.assertFalse((self.work / "out.html").exists())

    def test_a_changed_module_is_refused(self):
        f = self.repo / WWW / "js" / "core.js"
        f.write_text(f.read_text() + "\n")
        self.refused("js/core.js: changed after the build of the page")

    def test_a_new_and_a_removed_module_are_refused(self):
        # a new module needs an import in a module of the list
        (self.repo / WWW / "js" / "new.js").write_text("export const x=1;\n")
        f = self.repo / WWW / "js" / "main.js"
        f.write_text('import { x } from "./new.js";\n' + f.read_text())
        (self.repo / WWW / "js" / "dialog.js").unlink()
        self.refused("js/main.js: changed after the build of the page")
        self.refused("js/dialog.js: in the list, not in the checkout")

    def test_a_changed_lock_file_is_refused(self):
        f = self.repo / "idf/tools/web/package-lock.json"
        f.write_text(f.read_text() + " ")
        self.refused("package-lock.json: changed after the build of the page")

    def test_the_three_lists_of_inputs_agree(self):
        """The inputs of the page (the list of build_page.mjs) are in GW_WEB_SOURCES of the CMake
        build (they run the bundle or the check again) and in the cache key of webui-page.yml (a
        change misses the cache). The two sets of files are the same."""
        listed = self.inputs
        cmake = (ROOT / "idf/components/gw_web/CMakeLists.txt").read_text()
        exclude = re.search(r'list\(FILTER GW_WEB_SOURCES EXCLUDE REGEX "([^"]+)"\)', cmake).group(1)
        append = re.search(r"list\(APPEND GW_WEB_SOURCES([^)]*)\)", cmake).group(1)
        www = ROOT / WWW
        in_cmake = {str(f.relative_to(ROOT)) for f in www.rglob("*")
                    if f.is_file() and not re.search(exclude.replace("\\\\", "\\"), "/" + str(f))}
        in_cmake |= {f"idf/tools/web/{n}" for n in re.findall(r"\$\{GW_WEB_TOOLS\}/([\w.-]+)", append)}
        key = re.search(r"hashFiles\(([^)]*)\)", (ROOT / ".github/workflows/webui-page.yml").read_text())
        in_key = set()
        for pattern in re.findall(r"'([^']+)'", key.group(1)):
            if pattern.endswith("/**"):
                in_key |= {str(f.relative_to(ROOT)) for d in ROOT.glob(pattern[:-3])
                           for f in d.rglob("*") if f.is_file()}
            else:
                in_key |= {str(f.relative_to(ROOT)) for f in ROOT.glob(pattern) if f.is_file()}
        self.assertEqual(listed - in_cmake, set(), "inputs of the page that GW_WEB_SOURCES does not have")
        self.assertEqual(in_cmake ^ in_key, set(), "files in only one of GW_WEB_SOURCES and the cache key")

    def test_the_packages_are_in_the_lock_file_not_in_the_list(self):
        """#312: the bundle has the code of Preact from node_modules. The list has no file of
        node_modules (the firmware build has no node_modules): package-lock.json gives their
        versions and hashes. A component in JSX is an input."""
        self.assertEqual({n for n in self.inputs if "node_modules" in n}, set())
        self.assertIn("idf/tools/web/package-lock.json", self.inputs)
        self.assertIn(f"{WWW}/js/lists.jsx", self.inputs)
        f = self.repo / WWW / "js" / "lists.jsx"
        f.write_text(f.read_text() + "\n")
        self.refused("js/lists.jsx: changed after the build of the page")

    def test_a_damaged_list_is_refused_with_its_line(self):
        listing = self.work / "index.html.sources"
        listing.write_text(listing.read_text() + "\n" + "a line that is damaged\n")
        self.refused("a line that is not")
        self.refused("'a line that is damaged'")

    def test_a_changed_page_or_no_list_is_refused(self):
        self.pg.write_bytes(self.pg.read_bytes() + b" ")
        self.refused("the page is not the page of its list of inputs")
        (self.work / "index.html.sources").unlink()
        self.refused("index.html.sources is missing")


if __name__ == "__main__":
    unittest.main()
