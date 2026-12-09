# Build configuration

This document gives the facts about the build: the supported ESP-IDF versions, the `sdkconfig` files and overlays, the partition table, the check of the `sdkconfig` and the size of the image. For the procedures, refer to [Build and flash the firmware](../how-to/build-the-firmware.md). For the version of the firmware, the option `GW_RELEASE` and the files of a release, refer to [The release files and the manifest](release-manifest.md).

## Supported ESP-IDF versions

The firmware supports ESP-IDF 6.x. The project builds and tests with v6.1, and CI uses the image `espressif/idf:v6.1`.

`gw_edge.c` stops the build with `#error` outside 6.x. The reason: `gw_edge` chains its TLS verification onto the callback that `esp_crt_bundle_attach()` installs (issue #77). Before you extend the range, make sure that this function still installs its verification with `mbedtls_ssl_conf_verify()`.

With `GW_WEB_TLS_TICKETS` on, `gw_webtls.c` stops the build with `#error` outside mbedTLS 4.1 (issue #448). The session tickets of the HTTPS server use private behaviour of mbedTLS. Before you extend the range, examine the list of facts in that file again.

## The `sdkconfig` files

The build reads `sdkconfig.defaults`, then the overlays of `SDKCONFIG_DEFAULTS` in their sequence. For each file, it also reads the `.esp32s3` variant if it exists. The last value of an option wins. All files are in [`idf/`](https://github.com/tmijail/mqtt-rs485-gateway/tree/main/idf/).

| File | Build | What it sets |
|---|---|---|
| `sdkconfig.defaults` | All builds. Alone, it is the build for the board | The board (16 MB QIO flash, 8 MB octal PSRAM, `partitions.csv`), the task watchdog (REL-1), the core dump to flash, the RS485 UART ISR in IRAM (MB-2), the network stack on core 0, TLS 1.2 and 1.3 with dynamic buffers (MQTT-4, #80), the P-384 curve (#441), MQTT 5 (MQTT-8), HTTPS (#64), the OTA rollback (FW-1), the microSD names without LFN (#122) and the stack of the IPC tasks (#295). No option burns an eFuse |
| `sdkconfig.qemu` | All QEMU builds | `CONFIG_GW_IO_SIMULATED`, OpenCores Ethernet, no PSRAM, DIO flash, no Wi-Fi, no RS485 hardware half-duplex mode. Also the spill of store & forward to LittleFS, a publish budget of 2 s (#59), `CONFIG_GW_FW_PARK_OTHER_CORE` (#107) and a self-check of 30 s (#233) |
| `sdkconfig.qemu-psram` | QEMU with PSRAM, after `sdkconfig.qemu` | The octal PSRAM, software SHA and AES (the QEMU GDMA does not reach PSRAM, #85), 10 RX buffers of OpenCores Ethernet (#110) and a store & forward ring of 1 000 samples (#124) |
| `sdkconfig.qemu-secure` | The secure QEMU build, after `sdkconfig.qemu` and `sdkconfig.qemu-psram` | The NVS encryption with the HMAC key in KEY5 (`CONFIG_NVS_ENCRYPTION`) and the signed OTA images without Secure Boot (`CONFIG_SECURE_SIGNED_APPS_NO_SECURE_BOOT`). No build for the board has these two functions (#133, #261) |
| `sdkconfig.qemu-poison` | QEMU with heap poisoning, after `sdkconfig.qemu` (and `sdkconfig.qemu-psram`) | `CONFIG_HEAP_POISONING_COMPREHENSIVE` (#104) |

Each option in these files has a comment with its reason. Read the comment before you change an option.

### The differences between a QEMU build and the build for the board

A QEMU build can be different from the build for the board only for one of four reasons. The comment of each option in a `sdkconfig.qemu*` overlay starts with the class of its reason.

| Class | Reason | Examples |
|---|---|---|
| `[hardware]` | QEMU does not have the hardware. A model or another device replaces it | `CONFIG_GW_IO_SIMULATED`, the OpenCores Ethernet, the spill of store & forward to LittleFS |
| `[emulator]` | QEMU has a fault or a limit. The option goes around it | `CONFIG_GW_FW_PARK_OTHER_CORE`, the DIO flash, the software SHA and AES |
| `[test value]` | The logic is the same as on the board. Only a number changes, so that a test is possible | The self-check of 30 s, the publish budget of 2 s |
| `[variant]` | A function or a diagnostic is on in QEMU and off on the board, or the opposite | `sdkconfig.qemu-secure`, `sdkconfig.qemu-poison`, the default variant without PSRAM |

A `[variant]` difference is only in a variant with a name and a stated reason. It is never in all QEMU builds. Thus the PSRAM variant of the E2E examines the functions that the board runs.

An option that has none of these reasons does not go into a QEMU overlay. The limits that these differences cause are in [Limits of QEMU](e2e-harness.md#limits-of-qemu).

> **Warning: Never flash a QEMU build on the board.** A QEMU build simulates the I/O. The first boot of the secure QEMU build on a real chip also burns the HMAC key into eFuse KEY5. You cannot undo this. Refer to [Features that burn eFuses](../explanation/no-efuse-features.md).

### The two functions of the secure QEMU build

For the NVS encryption and the signature check of an OTA image, the QEMU builds `build-qemu` and `build-qemu-psram` have the configuration of the board (#261). These two functions are off in them, as in the build for the board.

The two functions stay in `main`, only in the overlay `sdkconfig.qemu-secure` (decision of #133). The optional owner profile of #255 can use them. QEMU emulates the eFuses in a file, so this build burns nothing real.

- `tools/e2e/run_e2e.sh` adds the overlay only with `E2E_SECURE=1`. The secure variant of the E2E runs only the scenarios of these two functions (refer to [The E2E test bench](e2e-harness.md#the-variants-135-261)).
- `run_e2e.sh` examines the `sdkconfig` of each build. A build without `E2E_SECURE=1` that has one of the two options stops the script.
- Only a build that signs writes `rs485_spb_gateway-unsigned.bin`. A build folder from before #261 can hold such a file. `run_e2e.sh` removes it from each build that is not the secure build, and the harness does not use it there.

There is no production overlay in `main`. The overlay `sdkconfig.production`, which burns eFuses, is on the branch `archive/efuse-production` (#133).

## The log level of `espcoredump`

The project `CMakeLists.txt` compiles the ESP-IDF component `espcoredump` with `LOG_LOCAL_LEVEL=ESP_LOG_INFO` (#256). The other components keep the maximum level of the `sdkconfig` (`LOG_MAXIMUM_LEVEL_VERBOSE`).

The reason: `espcoredump` writes its lines with `esp_rom_printf()`. This function takes no console lock and ignores the log level at run time. With the verbose level, each summary of a dump wrote many debug lines into the lines of other tasks. With the INFO level, the I, W and E lines stay, for example `Core dump has been saved to flash`. The E2E reads this line. Do not set `CONFIG_ESP_COREDUMP_LOGS=n`, because it also removes these lines.

## The build folders

| Folder | `SDKCONFIG_DEFAULTS` |
|---|---|
| `build` | `sdkconfig.defaults` (the default) |
| `build-qemu` | `sdkconfig.defaults;sdkconfig.qemu` |
| `build-qemu-psram` | `sdkconfig.defaults;sdkconfig.qemu;sdkconfig.qemu-psram` |
| `build-qemu-psram-secure` | `sdkconfig.defaults;sdkconfig.qemu;sdkconfig.qemu-psram;sdkconfig.qemu-secure` |
| `build-qemu-poison`, `build-qemu-psram-poison`, `build-qemu-psram-secure-poison` | the QEMU chain, then `sdkconfig.qemu-poison` |

`tools/e2e/run_e2e.sh` makes these builds. It deletes the `sdkconfig` of a folder when a defaults file is newer. With `E2E_SECURE=1`, it makes `build-qemu-psram-secure` and `build-qemu-psram`, and the test signing key `build-qemu/e2e_signing_key.pem` of the secure build. The project never commits this key.

## The partition table

`partitions.csv` is for the 16 MB flash of the ESP32-S3-WROOM-1U-N16R8.

| Name | Type | Offset | Size |
|---|---|---|---|
| `nvs` | data, nvs | `0x9000` | 24 KB |
| `otadata` | data, ota | `0xf000` | 8 KB |
| `phy_init` | data, phy | `0x11000` | 4 KB |
| `ota_0` | app | `0x20000` | 4 MB |
| `ota_1` | app | `0x420000` | 4 MB |
| `storage` | data, LittleFS | `0x820000` | 1 MB |
| `coredump` | data, coredump | `0x920000` | 64 KB |

`ota_0` and `ota_1` are the two slots of the OTA update (FW-1). Refer to [Firmware updates](firmware-updates.md). `idf.py flash` writes the folder `idf/fs/` into `storage` (`GW_FS_DIR`). The design of the core dump is in [The core dump](../explanation/core-dump.md).

## How the defaults apply to an existing `sdkconfig`

- The defaults files are dependencies of the configuration (#83). When one of them changes, the next `idf.py build` does the configuration again.
- In that configuration, kconfgen applies a new default only to a value with the mark `# default:`. It does not change a value from `menuconfig`, or a value in a file without these marks.
- An option that is new in the defaults gets into the `sdkconfig` only through such a configuration.

Thus an old `sdkconfig` can keep old values. The project has no installed gateway, and it has no automatic migration of the `sdkconfig`. Make a new `sdkconfig` instead: refer to [Build and flash the firmware](../how-to/build-the-firmware.md#make-a-new-sdkconfig-after-a-change-of-the-defaults). CI always makes a new `sdkconfig`.

## The `sdkconfig` check

[`cmake/gw_sdkconfig_check.cmake`](https://github.com/tmijail/mqtt-rs485-gateway/blob/main/idf/cmake/gw_sdkconfig_check.cmake) runs in each configuration step. It compares the `sdkconfig` in use with the defaults chain of that build.

### The required options

`GW_SDKCONFIG_REQUIRED` holds the options that the firmware needs:

| Option | Why |
|---|---|
| `MBEDTLS_DYNAMIC_BUFFER` | An idle TLS session keeps no record buffers in internal RAM (#80). For a TLS 1.2 client of the HTTPS server, `gw_webtls.c` corrects these buffers (#291) |
| `MBEDTLS_CUSTOM_MEM_ALLOC` | The mbedTLS allocations go to PSRAM (MQTT-4, #135) |
| `MBEDTLS_SSL_PROTO_TLS1_3` | TLS 1.3. A post-quantum key exchange is possible only with TLS 1.3 (#413, #441) |
| `MBEDTLS_ECP_DP_SECP384R1_ENABLED` | P-384, the first key exchange group of the TLS clients and of the HTTPS server. The HTTPS server has no X25519 and no P-256 (#441). Refer to [TLS key exchange](tls-key-exchange.md) |
| `MBEDTLS_SHA384_C` | SHA-384. The gateway signs its self-signed HTTPS certificate with ECDSA and SHA-384 (#442) |
| `MBEDTLS_SSL_KEEP_PEER_CERTIFICATE` | The certificate of the server stays after the handshake. The card **Security of the connections** reads it (#445). Refer to [TLS key exchange](tls-key-exchange.md#how-the-firmware-gets-the-values) |
| `MBEDTLS_CLIENT_SSL_SESSION_TICKETS`, `MBEDTLS_SERVER_SSL_SESSION_TICKETS`, `MBEDTLS_SSL_TLS1_3_KEXM_PSK_EPHEMERAL` | The TLS 1.3 session tickets of the HTTPS server, with the mode `psk_dhe_ke` (#448). Refer to [TLS key exchange](tls-key-exchange.md#session-resumption-448) |
| `MBEDTLS_SSL_TLS1_3_KEXM_PSK`, `MBEDTLS_SSL_EARLY_DATA` | Off. The build has no `psk_ke` (a PSK without ECDHE) and no early data (0-RTT) (#448) |
| `GW_WEB_TLS_TICKETS` | On: the TLS 1.3 session tickets of the HTTPS server (#448). Its Kconfig `depends on` lines name the options above and the options of the next row. When one of them is wrong, Kconfig sets the option to n. The options of these rows are required, so this check then stops the build |
| `ESP_TLS_SERVER_SESSION_TICKETS`, `ESP_TLS_SERVER_CERT_SELECT_HOOK`, `ESP_HTTPS_SERVER_CERT_SELECT_HOOK` (off), `MBEDTLS_HAVE_TIME` (on) | The hooks of esp-tls would replace the ticket and certificate callbacks of `gw_webtls.c`. `MBEDTLS_HAVE_TIME` gives the key rotation and the age of a ticket (#448) |
| `UART_ISR_IN_IRAM` | The UART releases the RS485 DE line also while the cache is off (MB-2) |
| `ESP_TASK_WDT_EN`, `_INIT`, `_TIMEOUT_S`, `_PANIC`, `_CHECK_IDLE_TASK_CPU0`, `_CHECK_IDLE_TASK_CPU1` | The task watchdog on the critical tasks and the idle tasks (REL-1) |
| `BOOTLOADER_APP_ROLLBACK_ENABLE` | A new image that does not confirm itself goes back to the earlier image (FW-1) |
| `ESP_COREDUMP_ENABLE_TO_FLASH` | The core dump goes to the `coredump` partition (REL-1, #132) |
| `SPIRAM`, `SPIRAM_IGNORE_NOTFOUND` | The firmware assumes the PSRAM of the board. A board without detected PSRAM boots only to report the fault (#135) |
| `LOG_MAXIMUM_LEVEL_VERBOSE` | The debug and verbose lines stay in the image, so that a tag can get more lines at run time (#199) |
| `FATFS_LFN_NONE` | FatFs allocates no name buffer on each microSD file operation (#122, REL-2) |
| `LWIP_SNTP_MAX_SERVERS` | The SNTP client gets all the servers of `ntp.servers` (#201) |
| `GW_FW_SELFCHECK_S` | The QEMU build confirms a new image after 30 s (#233) |
| `ESP_IPC_TASK_STACK_SIZE` | The stack of each IPC task (`ipc0`, `ipc1`) is 2 048 B, not the 1 280 B of ESP-IDF. Refer to [The stack of the IPC tasks](#the-stack-of-the-ipc-tasks) |
| `BOOTLOADER_CUSTOM_RESERVE_RTC`, `BOOTLOADER_FACTORY_RESET`, `BOOTLOADER_SKIP_VALIDATE_IN_DEEP_SLEEP` | Off. The bootloader writes no RTC memory (#149). Refer to [The RTC memory of the bootloader](#the-rtc-memory-of-the-bootloader) |

When the firmware starts to depend on a new option, add it to `GW_SDKCONFIG_REQUIRED`.

### The behavior of the check

- When a required option has a value that is different from the defaults chain, the configuration fails. The error gives the list, for example `CONFIG_MBEDTLS_DYNAMIC_BUFFER: sdkconfig has n, the defaults y`, and the procedure to make a new `sdkconfig`.
- An overlay that changes a required option on purpose causes no error. The check compares with the value of the overlay.
- The check does not compare an option that is not in the `sdkconfig`. This occurs when the dependencies of the option are off, for example `SPIRAM_IGNORE_NOTFOUND` in the QEMU build without PSRAM.
- With `-D GW_SDKCONFIG_CHECK=warn`, the check gives only a warning.

### The prohibited combination

The check also compares the `sdkconfig` with itself (#103). `CONFIG_NVS_ENCRYPTION=y` without `CONFIG_SECURE_FLASH_ENC_ENABLED` fails outside the emulator build (`CONFIG_GW_IO_SIMULATED`). The reason: the copy of an NVS migration leaves the secrets in clear text in the free blocks of LittleFS. Refer to [Commissioning and secrets](commissioning-and-secrets.md).

Flash encryption is not in `main`. Thus a build for the board with NVS encryption passes the check only with `warn`.

### The host tests of the check

The host tests `sdkconfig_check_*` run the check on files in [`idf/test/host/sdkconfig_check/`](https://github.com/tmijail/mqtt-rs485-gateway/tree/main/idf/test/host/sdkconfig_check/). They cover these cases:

- a current `sdkconfig` (`fresh`), an old one (`stale`) and an old one with `warn`;
- a different watchdog value without an overlay (`wdt5`) and with an overlay (`wdt5_overlay`);
- the prohibited combination: `nvsenc_noflash` fails, `nvsenc_noflash_warn` gives a warning, `nvsenc_sim` passes;
- a build without PSRAM: `nopsram` fails, `nopsram_warn` gives a warning, `nopsram_qemu` passes.

The host test `check_kconfig_names` finds a misspelled `CONFIG_GW_` name. Refer to [Compiler warnings and the stack data](compiler-warnings-and-stack.md#no--wundef-in-the-firmware).

The host test `check_efuse_options` (#228) fails when `sdkconfig.defaults`, one of its `.<target>` variants or an overlay that is not `sdkconfig.qemu*` sets an option that burns an eFuse. The check of the build does not examine these options. Refer to [The rule checks](tests.md#the-rule-checks).

## The RTC memory of the bootloader

The bootloader reserves no RTC memory (`CONFIG_BOOTLOADER_CUSTOM_RESERVE_RTC` is off, decision of #149).

- **No function needs it.** The facts that go from one image to another are in NVS (`fw_last`, `lkg_net`) and in `otadata`. The core dump partition keeps the data of a crash.
- **The boot-loop counter stays in the image.** It is `RTC_NOINIT` data in the RTC slow memory, with a magic number and a CRC. After an update or a rollback, the count starts again at 0. This is the safe direction.
- **An OTA can add the area later.** The linker script of the app fixes the address of the area. A bootloader that was built without the option never writes RTC memory. Thus an app-only update can add the area also on an installed gateway.
- **A bootloader with the option cannot be removed with an OTA.** That bootloader writes a header into the area on each boot. Each later app must then keep the same size, or the bootloader writes over the data of the app. Only a USB flash replaces the bootloader. `BOOTLOADER_FACTORY_RESET` and `BOOTLOADER_SKIP_VALIDATE_IN_DEEP_SLEEP` also turn on this header.

The three options are in `GW_SDKCONFIG_REQUIRED`. Thus a stale or changed `sdkconfig` that turns one of them on stops the configuration.

## The stack of the IPC tasks

ESP-IDF starts one IPC task on each core: `ipc0` and `ipc1`. An IPC task runs the functions that `esp_ipc_call()` and `esp_ipc_call_blocking()` send to its core. The build sets `CONFIG_ESP_IPC_TASK_STACK_SIZE` to 2 048 B (#295). The default of ESP-IDF is 1 280 B.

These functions use the IPC tasks:

- **`esp_intr_alloc()` on `ipc0`.** `gw_net` calls `gpio_install_isr_service()` from `app_main` on core 0. ESP-IDF then sends the allocation of the GPIO interrupt to the IPC task of that core, also from the same core. This is the deepest function on `ipc0`.
- **`spi_flash_op_block_func()` on the two tasks.** When a core writes or erases the flash, the IPC task of the other core runs this function. The function holds that core in a wait loop until the flash operation ends. NVS, LittleFS and the OTA write cause it.
- **`esp_intr_free()`.** It sends the release of an interrupt to the IPC task of the core of that interrupt.

Each task stack on the ESP32-S3 also holds the save area of the coprocessors (the FPU), and the frame of an interrupt. With 1 280 B, the free stack of `ipc0` and `ipc1` on the first board was less than the 512 B that #129 requires for an IDF task.

The two stacks come from the internal heap at the start. The change costs 1 536 B of internal RAM. The `stack` line of the shell command `status` does not give the IPC tasks. #129 measures them on the board.

## The page of the web UI

The source of the web UI page is in `idf/components/gw_web/www/` (#311):

- `index.html` has the HTML and the CSS. It loads its script with one tag: `<script type="module" src="js/main.js"></script>`.
- `js/*.js` are the ES modules of the script. `js/main.js` is the entry point. [Architecture](architecture.md#the-web-ui) gives the modules.
- `js/*.jsx` are ES modules with Preact components in JSX (#312).

ESLint and the tests read these source files. The image does not hold them as they are. `idf/tools/web/build_page.mjs` makes one page with Vite, and the firmware build compresses it.

### The bundle

`build_page.mjs` runs with Node.js 20.19 or later in the 20 series, or 22.12 or later (the engines of Vite). Vite, Preact and `@preact/signals` (with `@preact/signals-core`) are pinned in `idf/tools/web/package-lock.json`. The script does these steps:

1. Vite bundles `js/main.js` and the modules that it imports into one minified ES module. Vite compiles JSX with the automatic runtime of Preact (`preact/jsx-runtime`), without a plugin. A package that a module imports (`preact`) comes from the `node_modules` folder that `build_page.mjs` gets. In the firmware build, that is the folder of its `npm ci` in the build folder. Else it is `idf/tools/web/node_modules`.
2. The script writes the page with this module in an inline `<script type="module">`, in place of the module tag. The other bytes of `index.html` do not change.
3. The script writes the list of the inputs, `index.html.sources`, next to the page. The list has the SHA-256 of the page and of each input.

The inputs are `www/index.html`, each module of `www/` that Vite read, and `package.json`, `package-lock.json` and `build_page.mjs` of `idf/tools/web`. The files of `node_modules` are not inputs: `package-lock.json` gives the version and the hash of each package. Vite gives the modules (the module graph of the bundle). A new module needs a change of a module that imports it, thus the list also finds an added module.

An inline module is strict code and has no global names. It runs after the parse of the page, as the script at the end of `<body>` did before #311. The bundle is not in git.

### Two ways to get the page into the firmware

| Way | When | What the build does |
|---|---|---|
| A prebuilt page | `GW_WEB_PAGE=<absolute path>`: the CI. Or, without `GW_WEB_PAGE` and without Node.js, `build-webui/index.html` of the repository when it is there: Docker | `check_page.py` compares the page and each input of its list with the checkout. It stops the build when the page or an input is different or missing. Then it copies the page. The build needs no Node.js |
| No prebuilt page | A computer with Node.js | The build copies `package.json` and `package-lock.json` into `webui/` in the build folder of `gw_web`, and runs `npm ci` there. Then it runs `build_page.mjs` with that `node_modules` folder |

`GW_WEB_PAGE` is a CMake variable (`idf.py -D GW_WEB_PAGE=<path>`) or an environment variable. `run_e2e.sh` and `make_shots.sh` give the environment variable to each build. `npm run build --prefix idf/tools/web` writes `build-webui/index.html`. `check_page.py` uses only the Python of ESP-IDF. It compares the SHA-256 of the page and of each input of the list with the checkout. Thus the firmware cannot embed a page of other inputs. The list names the files with `/`, also when Windows made it. The line ends of the two checkouts must be the same: with `core.autocrlf`, Git writes other bytes, and the check refuses the page.

CMake reads the environment variable only at the configuration, and keeps a `-D` value in its cache. To build without a page that was in `GW_WEB_PAGE`, remove the environment variable and run `idf.py -U GW_WEB_PAGE reconfigure`.

Without a prebuilt page and without Node.js 20.19 or later in the 20 series, or 22.12 or later, the configuration of the build stops with an error. The first build of a build folder downloads Vite from the npm registry. The next builds of that folder use the installed copy, until the lock file changes.

### The compression

1. The build runs `idf/tools/web/gzip_page.py` with the Python of ESP-IDF (#309).
2. The script compresses the page with gzip, level 9, into `index.html.gz` in the build folder of `gw_web`.
3. The script also writes the `ETag` of the page into `gw_index_etag.h`. The `ETag` is the start of the SHA-256 of the compressed page.
4. `target_add_binary_data()` puts the compressed file into the image.
5. The web server sends the file with `Content-Encoding: gzip`.

### Reproducibility and the rebuild

The page is reproducible. Vite writes no time and no absolute path. The gzip header has no file name and the time 0. Thus two builds of the same commit give the same compressed page and the same `ETag`. Only a different Vite or Python can change the bytes, and the lock file pins Vite.

The build does the steps again only when a source file, a script or the lock file changes. In the CI, the job `webui-page` keeps the page in a cache with a key from the source files. Refer to [Tests](tests.md#the-caches-of-the-ci).

### The answer to `GET /`

The answer to `GET /` has `Cache-Control: no-cache` and the `ETag`. The browser keeps a copy of the page, and asks the gateway at each load. The gateway examines the credential first. Then it sends `304` without a body when `If-None-Match` names the same `ETag`. A firmware update with a different page changes the `ETag`, thus the browser gets the new page. The page holds no secret.

The gateway sends the page with gzip also when the request has no `Accept-Encoding` header. RFC 9110 permits this. All browsers that can show the page accept gzip.

The two other pages, `claim.html` and `portal.html`, stay without compression. They are small. The captive portal also changes `portal.html` before it sends it.

## The size of the image

CI runs `idf.py size` in the job `firmware`, and puts the output in `size.txt` of the artifact `firmware-esp32s3`. The job also runs `make_manifest.py`, which fails when the image is larger than its slot (#279). The documentation does not record the values, because each change of the code changes them. A 4 MB OTA slot (`ota_0`, `ota_1`) is the limit of the image.

IRAM is always 100 % full on the ESP32-S3. This is normal: the other IRAM code goes in DIRAM.

The Wi-Fi driver (NET-4) adds approximately 27 KB of static DIRAM and 347 KB of flash, also when the configuration does not enable Wi-Fi. The project already moves from IRAM to flash all the Wi-Fi code that ESP-IDF permits (`CONFIG_ESP_WIFI_IRAM_OPT=n`, `CONFIG_ESP_WIFI_RX_IRAM_OPT=n`). `CONFIG_GW_WIFI=n` recovers this memory. Do not use it in a build for the board: that build has no radio, thus no entropy source with a guarantee after the boot (#267). Refer to [Commissioning and secrets](commissioning-and-secrets.md#the-random-values).

The memory budget at run time is in [Architecture](architecture.md#memory-rel-2).
