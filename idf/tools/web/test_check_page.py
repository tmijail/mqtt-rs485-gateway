#!/usr/bin/env python3
"""Self-test of check_page.py (issue #311). It needs Node.js and the Vite of idf/tools/web
(npm ci --prefix idf/tools/web --ignore-scripts): the first test builds the page with
build_page.mjs, and check_page.py must accept it with its list of inputs. Each other test changes
one file of a copy of the inputs, and check_page.py must refuse the page.

    python3 idf/tools/web/test_check_page.py"""
import pathlib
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
        for line in cls.page.with_name("index.html.sources").read_text().splitlines()[1:]:
            name = line.split("  ", 1)[1]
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
        (self.repo / WWW / "js" / "log.js").unlink()
        self.refused("js/main.js: changed after the build of the page")
        self.refused("js/log.js: in the list, not in the checkout")

    def test_a_changed_lock_file_is_refused(self):
        f = self.repo / "idf/tools/web/package-lock.json"
        f.write_text(f.read_text() + " ")
        self.refused("package-lock.json: changed after the build of the page")

    def test_a_changed_page_or_no_list_is_refused(self):
        self.pg.write_bytes(self.pg.read_bytes() + b" ")
        self.refused("is not the page of its list of sources")
        (self.work / "index.html.sources").unlink()
        self.refused("index.html.sources is missing")


if __name__ == "__main__":
    unittest.main()
