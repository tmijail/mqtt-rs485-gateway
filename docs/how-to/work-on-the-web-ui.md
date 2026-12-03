# Work on the web UI

This guide changes the web UI page and examines the change in a browser, without a firmware build. The page is `idf/components/gw_web/www/index.html` with ES modules in `www/js/`. The modules, their rules and the bundle are in [Architecture](../reference/architecture.md#the-web-ui) and [Build configuration](../reference/build-configuration.md#the-page-of-the-web-ui).

## Before you start

- Install Node.js 20.19 or later in the 20 series, or 22.12 or later, with npm. The file `.nvmrc` gives the version of the CI.
- Install CMake, GCC and Python 3 for the host build. The mock of the REST API runs `build-host/cfg_api`, the validation of the firmware.
- Go to the root folder of the repository for each command.

## 1. Prepare the tools

1. Build `cfg_api`:

   ```bash
   cmake -S idf/test/host -B build-host -DGW_RULE_CHECKS=OFF && cmake --build build-host -j --target cfg_api
   ```

2. Install Playwright, Vite and ESLint at the versions of the lock files:

   ```bash
   npm ci --prefix idf/test/web && npm ci --prefix idf/tools/web --ignore-scripts && npm ci --prefix idf/tools/lint
   ```

## 2. Show the page in a browser

1. Start the mock of the REST API on port 8080:

   ```bash
   npm run serve --prefix idf/test/web
   ```

   For another port, add `-- <port>` at the end of the command.

2. Open `http://127.0.0.1:8080/` in a browser.
3. Change a module in `www/js/`, or `index.html`.
4. Reload the page in the browser.
5. To stop the mock, push `Ctrl+C`.

The mock sends the source files, not a bundle. The browser loads each module. The mock compiles a `.jsx` module (a Preact component, #312) with the Vite of `idf/tools/web`, and gives the packages (Preact and `@preact/signals`) to the browser from `idf/tools/web/node_modules`. The mock answers the REST API with `cfg_api` and with `idf/test/web/fixtures/api.json`. The mock keeps a saved configuration only while it runs.

To examine the bundle of the firmware, add `--bundle` after the port. Then a change shows only after a restart of the mock.

## 3. Examine the change

1. Run ESLint. It must give 0 results:

   ```bash
   npm run lint --prefix idf/tools/lint
   ```

2. Run the browser tests. All tests must pass:

   ```bash
   npm test --prefix idf/test/web
   ```

ESLint also examines two rules of the modules (refer to [Architecture](../reference/architecture.md#the-web-ui)). For a new module, refer to the comment at the start of `www/js/main.js`.

## 4. Make the page of the firmware

1. Make the page and its list of inputs in `build-webui/`:

   ```bash
   npm run build --prefix idf/tools/web
   ```

2. Build the firmware, as in [Build and flash the firmware](build-the-firmware.md#build-the-firmware).

A firmware build without Node.js takes this page; refer to [Build configuration](../reference/build-configuration.md#two-ways-to-get-the-page-into-the-firmware). The build stops when a source file changed after step 1.

## Troubleshooting

- **`Vite is not in …/node_modules`.** Do step 2 of [Prepare the tools](#1-prepare-the-tools) again.
- **`… is not the page of these sources`.** Make the page again with `npm run build --prefix idf/tools/web`. If the build has `GW_WEB_PAGE` from an earlier `idf.py -D`, remove it with `idf.py -U GW_WEB_PAGE reconfigure`.
- **A module does not load in the browser.** Open the console of the browser. The error gives the module and the line.
