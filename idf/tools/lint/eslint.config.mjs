// Issue #229: ESLint for the inline <script> of the web UI pages (idf/components/gw_web/www), for
// the ES modules of index.html in www/js/ (#311: the build bundles them into the page; two rules
// of the modules below; #312: also the Preact components in *.jsx), the bundler idf/tools/web/*.mjs (#311), and (#219) for the install tool of the documentation site (docs/flash/, without vendor/).
// Only the rules that find errors: the rules of eslint:recommended with the type "problem"
// (no-undef, no-unused-vars, no-dupe-keys, ...), plus no-redeclare and no-global-assign.
// No style rules. The pages are embedded in the firmware, so the lint runs in CI only, and a
// finding is corrected here (an option of the rule) unless it is a real defect of the page:
//   no-unused-vars           an unused catch parameter (catch(e){}) is not an error
//   no-irregular-whitespace  a template literal can hold U+202F (the digit groups of a number)
//   no-useless-assignment    off: it reports a defensive initial value (let j={}) that a try
//                            always replaces; such a dead store is not an error
// Two rules of the structure of the web UI are not rules of errors: the rules of the modules (#311)
// and no HTML text in the modules of the web UI (#333, an injection of a value into the page).
// Run it from the root of the repository (see CLAUDE.md, section Commands): with --config, the
// paths in "files" are relative to the current directory.
import js from "@eslint/js";
import { builtinRules } from "eslint/use-at-your-own-risk";
import html from "eslint-plugin-html";
import globals from "globals";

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

// #333: no HTML text in a component (the Configuration tab)
const NO_HTML_JSX = {
    selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
    message: "the Configuration tab makes no HTML text (#333): JSX escapes each value",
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
        files: ["idf/components/gw_web/www/js/*.js", "idf/components/gw_web/www/js/*.jsx", "docs/flash/*.js"],
        ignores: ["docs/flash/boot.js"],
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: "module",
            globals: { ...globals.browser },
            // #312: the Preact components (*.jsx); Vite compiles JSX in build_page.mjs
            parserOptions: { ecmaFeatures: { jsx: true } },
        },
        linterOptions: { reportUnusedDisableDirectives: "error" },
        rules,
    },
    {
        // #311: the rules of the modules of the web UI (docs/reference/architecture.md, The web UI).
        // A module wires its elements only in init(), which main.js calls in the order of the page:
        // no statement at the top level of a module, except in main.js
        files: ["idf/components/gw_web/www/js/*.js", "idf/components/gw_web/www/js/*.jsx"],
        ignores: ["idf/components/gw_web/www/js/main.js"],
        rules: { "no-restricted-syntax": ["error", ...MODULE_RULES] },
    },
    {
        // #333: the modules of the web UI make no HTML text: a Preact component draws a control
        // (JSX escapes each value), and other code makes its elements with the DOM API. Not yet:
        // dialog.js (ask() takes an HTML text from its callers, each value through esc() of
        // fields.js) and the modules of the tabs Status and Maintenance (#334)
        files: ["idf/components/gw_web/www/js/*.js", "idf/components/gw_web/www/js/*.jsx"],
        ignores: ["dialog", "status", "maintenance", "log", "firmware"].map((m) => `idf/components/gw_web/www/js/${m}.js`),
        rules: {
            "no-restricted-properties": ["error", ...["innerHTML", "outerHTML", "insertAdjacentHTML", "setHTMLUnsafe",
                "createContextualFragment", "write", "writeln"].map((property) => ({
                property, message: "the web UI makes no HTML text (#333): use a component or the DOM API",
            }))],
        },
    },
    {
        // #333: and no HTML text in a component
        files: ["idf/components/gw_web/www/js/*.jsx"],
        rules: { "no-restricted-syntax": ["error", ...MODULE_RULES, NO_HTML_JSX] },
    },
    {
        // #312: store.js is the bottom of the import graph of the components: it imports only
        // packages (preact, @preact/signals) and core.js, which imports nothing. Thus a component
        // or a module can import it without a cycle.
        files: ["idf/components/gw_web/www/js/store.js"],
        rules: {
            "no-restricted-syntax": ["error", ...MODULE_RULES, {
                selector: "ImportDeclaration[source.value=/^[.]/]:not([source.value='./core.js'])",
                message: "store.js imports no module of www/js/ other than core.js (#312): it is the bottom of the import graph",
            }],
        },
    },
    {
        // core.js imports nothing: tags.jsx reads its lists at evaluation time
        files: ["idf/components/gw_web/www/js/core.js"],
        rules: {
            "no-restricted-syntax": ["error", ...MODULE_RULES, {
                selector: "ImportDeclaration",
                message: "core.js imports nothing (#311): another module can read it at evaluation time",
            }],
        },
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
