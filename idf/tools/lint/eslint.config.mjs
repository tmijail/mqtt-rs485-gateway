// Issue #229: ESLint for the inline <script> of the web UI pages (idf/components/gw_web/www), for
// the ES modules of index.html in www/js/ (#311: the build bundles them into the page; two rules
// of the modules below), the bundler idf/tools/web/*.mjs (#311), and (#219) for the install tool of the documentation site (docs/flash/, without vendor/).
// Only the rules that find errors: the rules of eslint:recommended with the type "problem"
// (no-undef, no-unused-vars, no-dupe-keys, ...), plus no-redeclare and no-global-assign.
// No style rules. The pages are embedded in the firmware, so the lint runs in CI only, and a
// finding is corrected here (an option of the rule) unless it is a real defect of the page:
//   no-unused-vars           an unused catch parameter (catch(e){}) is not an error
//   no-irregular-whitespace  a template literal can hold U+202F (the digit groups of a number)
//   no-useless-assignment    off: it reports a defensive initial value (let j={}) that a try
//                            always replaces; such a dead store is not an error
// #312: the Svelte components of the web UI (www/js/*.svelte) with eslint-plugin-svelte: the same
// rules on their script, plus the rules of its recommended set with the type "problem", plus
// svelte/no-at-html-tags (a value in {@html} is not escaped: the reason for a framework, #312).
// Run it from the root of the repository (see CLAUDE.md, section Commands): with --config, the
// paths in "files" are relative to the current directory.
import js from "@eslint/js";
import { builtinRules } from "eslint/use-at-your-own-risk";
import html from "eslint-plugin-html";
import globals from "globals";
import svelte from "eslint-plugin-svelte";

const problems = Object.fromEntries(
    Object.entries(js.configs.recommended.rules)
        .filter(([name]) => builtinRules.get(name).meta.type === "problem"));

const rules = {
    ...problems,
    "no-redeclare": "error",
    "no-global-assign": "error",
    "no-unused-vars": ["error", { caughtErrors: "none" }],
    "no-irregular-whitespace": ["error", { skipTemplates: true }],
    "no-useless-assignment": "off",
};

const svelteRules = {
    ...Object.fromEntries(svelte.configs.recommended.flatMap((c) => Object.keys(c.rules ?? {}))
        .filter((name) => name.startsWith("svelte/") && svelte.rules[name.slice(7)].meta.type === "problem")
        .map((name) => [name, "error"])),
    "svelte/no-at-html-tags": "error",
};

// #311: a statement at the top level of a module, other than a declaration, an import or an export
const MODULE_RULES = [{
    selector: "Program > :not(ImportDeclaration, ExportNamedDeclaration, ExportDefaultDeclaration, " +
              "FunctionDeclaration, VariableDeclaration, ClassDeclaration)",
    message: "put the code at the top level of a module into its init() (#311, main.js calls it)",
}];

export default [
    {
        ignores: ["docs/flash/vendor/**"],
    },
    {
        files: ["idf/components/gw_web/www/*.html"],
        plugins: { html },
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: "script",
            globals: { ...globals.browser },
        },
        linterOptions: { reportUnusedDisableDirectives: "error" },
        rules,
    },
    {
        // the modules of index.html (#311: idf/tools/web/build_page.mjs bundles them) and of the
        // install tool (boot.js loads app.js with import())
        files: ["idf/components/gw_web/www/js/*.js", "docs/flash/*.js"],
        ignores: ["docs/flash/boot.js"],
        languageOptions: { ecmaVersion: 2022, sourceType: "module", globals: { ...globals.browser } },
        linterOptions: { reportUnusedDisableDirectives: "error" },
        rules,
    },
    {
        // #311: the rules of the modules of the web UI (docs/reference/architecture.md, The web UI).
        // A module wires its elements only in init(), which main.js calls in the order of the page:
        // no statement at the top level of a module, except in main.js
        files: ["idf/components/gw_web/www/js/*.js"],
        ignores: ["idf/components/gw_web/www/js/main.js"],
        rules: { "no-restricted-syntax": ["error", ...MODULE_RULES] },
    },
    {
        // core.js imports nothing: tags.js reads its lists at evaluation time. #312: except the
        // state of Svelte (cfg is ui.doc), which imports nothing itself
        files: ["idf/components/gw_web/www/js/core.js"],
        rules: {
            "no-restricted-syntax": ["error", ...MODULE_RULES, {
                selector: "ImportDeclaration[source.value!='./state.svelte.js']",
                message: "core.js imports only state.svelte.js (#311, #312): another module can read it at evaluation time",
            }],
        },
    },
    {
        // #312: the state of Svelte imports nothing (core.js imports it)
        files: ["idf/components/gw_web/www/js/state.svelte.js"],
        rules: {
            "no-restricted-syntax": ["error", ...MODULE_RULES, {
                selector: "ImportDeclaration",
                message: "state.svelte.js imports nothing (#312): core.js imports it",
            }],
        },
    },
    // #312: the parser and the processor of eslint-plugin-svelte for *.svelte
    ...svelte.configs.base,
    {
        files: ["idf/components/gw_web/www/js/*.svelte"],
        languageOptions: { ecmaVersion: 2022, sourceType: "module", globals: { ...globals.browser } },
        linterOptions: { reportUnusedDisableDirectives: "error" },
        rules: { ...rules, ...svelteRules },
    },
    {
        // #311: the bundler of the web UI (a Node.js script of the firmware build)
        files: ["idf/tools/web/*.mjs"],
        languageOptions: { ecmaVersion: 2022, sourceType: "module", globals: { ...globals.node } },
        linterOptions: { reportUnusedDisableDirectives: "error" },
        rules,
    },
    {
        // a classic script of each page of the site (extra_javascript of zensical.toml)
        files: ["docs/flash/boot.js"],
        languageOptions: { ecmaVersion: 2022, sourceType: "script", globals: { ...globals.browser } },
        linterOptions: { reportUnusedDisableDirectives: "error" },
        rules,
    },
];
