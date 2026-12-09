# Tests

This document gives the test suites of the firmware, what each suite examines, the pass criteria and the CI jobs. The E2E tests in QEMU have two documents of their own: [The E2E test bench](e2e-harness.md) (the emulator, the brokers, the variants, the retry rules and the limits of QEMU) and [The E2E scenarios](e2e-scenarios.md) (what each scenario asserts). To run the tests, refer to [Run the tests](../how-to/run-the-tests.md).

> **Warning: The firmware has never run on the board (#1, #18).** All the tests in this document run on the host or in QEMU. The W5500, the RS485 hardware mode, the TCA9554, the GPIO DIs and the LED are compile-only.

## The test levels

| Test | What it examines | Where it runs | Pass criterion |
|---|---|---|---|
| Host tests (QA-1) | The logic of `gw_core` in pure C, without ESP-IDF: the Unity suites, and checks of the `sdkconfig`, the Kconfig names, the web form and the rules of `CLAUDE.md` | `idf/test/host`, CTest | Each CTest test passes. 0 warnings with `-Werror` |
| Host tests at `-O2` | The same tests, with the warnings that only the optimizer gives | CI job `host-tests` | The same |
| Host tests with sanitizers (#225) | The same tests with AddressSanitizer and UndefinedBehaviorSanitizer | CI job `host-tests-sanitizers` | No error from a sanitizer |
| Fuzz tests (#226) | The parsers of `gw_core` with libFuzzer, AddressSanitizer and UndefinedBehaviorSanitizer: the targets in `idf/test/fuzz` | `idf/test/fuzz`, CI jobs `fuzz` (60 s for each target) and `fuzz-weekly.yml` (20 min for each target) | No crash, no sanitizer error, no failed check of a target |
| clang-tidy (#231) | The sources of `gw_core` and of the host tests: the static analyzer of clang, the `bugprone` checks and the warnings of clang | CI job `clang-tidy` | 0 results. Each `NOLINT` comment names its check and gives a reason |
| Sparkplug decode check | The payloads of the engine, decoded with the official Tahu proto | `spb_dump`, `idf/tools/spb_decode.py --check` | 0 structural errors |
| Firmware build (QA-2) | The release build for `esp32s3` | CI job `firmware` | 0 warnings |
| Static analyzer (#230) | The own components (`gw_*`, `main`) of the release build, with the GCC static analyzer (`-fanalyzer`) | CI job `analyzer` | 0 results |
| Linters (#229) | The Python tools, the shell scripts, the workflows and the scripts of the web pages | CI job `host-tests` | 0 results |
| Code scanning (#232) | The flow of data from a source to a `memcpy`, an array index or a length, with CodeQL `security-extended` on the host build | `.github/workflows/codeql.yml` | Each alert in the Security tab is corrected or closed with a reason |
| Documentation site | The links and the anchors of `docs/`, with a build of the site (Zensical `--strict`) | `.github/workflows/docs.yml`, job `docs` | No warning |
| Web UI unit test (#226) | The IPv4 normalization of the Configuration tab, in Node.js without a browser | `idf/test/web/test_ip4norm.mjs`, CI job `host-tests` | All tests pass |
| Browser tests of the web UI (#310) | The three tabs of the web UI page in Chromium: the load and the save of the configuration, the errors at their fields, the explainers, the JSON tab, and a control for each key | `idf/test/web/test_webui.mjs` with Playwright and a mock of the REST API, CI job `webui` | All tests pass |
| Install tool unit test (#219) | The logic of the install tool of the documentation site: the access data, the reader of the board and its times, the releases, the manifest and MD5 | `idf/test/web/test_flash_tool.mjs`, CI job `host-tests` | All tests pass |
| Harness self-test | The retry, hang and progress logic of the E2E harness, with fake clocks | `idf/tools/e2e/test_harness.py` | All tests pass |
| Release script self-test (#279) | The manifest of a good build and each refusal of `make_manifest.py`, with a small fake build | `idf/tools/release/test_make_manifest.py`, CI job `host-tests` | All tests pass |
| Site copy self-test (#219) | The copy of the releases to the documentation site and each refusal of `site_releases.py`, with small fake releases | `idf/tools/release/test_site_releases.py`, CI job `host-tests` | All tests pass |
| Release manifest (#279) | The build for the board against `idf/partitions.csv` and its `sdkconfig`: the offsets, the sizes and the options of the build | `idf/tools/release/make_manifest.py`, CI job `firmware` | The script gives no error |
| E2E in QEMU (QA-3) | The real firmware against mosquitto, a pymodbus RTU slave, SNTP, syslog and HTTPS clients | `idf/tools/e2e/run_e2e.sh` | Each check passes in the full run of the three variants |
| Optional E2E scenarios | UMH Core (`umh`), the Sparkplug TCK (`tck`) and the downgrade (`downgrade`) | `run_e2e.sh --only <name>` | Each check passes |

A change is done when the host tests pass and the full E2E passes. The full E2E is the full run of each of the three variants: `E2E_PSRAM=1`, default and `E2E_SECURE=1`.

The PSRAM variant and the default variant run the configuration of the board. The secure variant runs only the scenarios of the NVS encryption and of the signed OTA images (#261). No build for the board has these two functions. Refer to [The variants](e2e-harness.md#the-variants-135-261).

## The results of a run

The documentation does not record the results of a run. The job summary of each CI run gives the results, and the artifacts of the run (Actions tab) hold `results.json`, `qemu-exits.txt` and the logs of each E2E group. A pull request or a commit can also give the results of a local run.

## Host tests

The host tests build `gw_core` and its tests with the host compiler. Platform calls go through `port/gw_port_posix.c`. CMake downloads Unity (v2.6.1) and cJSON (v1.7.19) with `FetchContent`, pinned by commit hash. Thus the first build needs network access.

- A local build without `CMAKE_C_FLAGS` uses `-O0`. The CI job `host-tests` uses `-O2`, because some warnings of `-Wall` and `-Wextra` need the optimizer (for example `-Wformat-truncation` and `-Wstringop-overread`).
- The test files and the host build of `gw_core` use the warning options of `GW_HOST_WARNING_FLAGS` (refer to [Compiler warnings and the stack](compiler-warnings-and-stack.md)). The host build of `gw_core` also uses `-Wconversion`.

### The CTest tests

| Test | What it examines |
|---|---|
| The Unity suites (`test_*`) | Refer to [The Unity suites](#the-unity-suites) |
| `test_sfcfg_packed` (#145) | The cases of `test_sfcfg` again, with `-fpack-struct -fshort-enums` |
| `sfcfg_guard` (#145) | The build stops when a field of the spill hash has no initializer |
| `check_set_config` (#58) | `gw_edge.c` calls `esp_mqtt_set_config()` only through its guarded wrapper `set_config()`, because esp-mqtt 1.1.0 leaks `network.if_name` |
| `check_webui_fixture` (#310) | The full configuration of the browser tests (`idf/test/web/fixtures/config-full.json`) has each key that `gw_config.c` accepts. Refer to [Browser tests of the web UI](#browser-tests-of-the-web-ui) |
| `check_web_lists` (#167) | The option lists of the configuration form in `www/js/core.js` hold each value that `gw_config.c` accepts |
| `check_kconfig_names` and `check_kconfig_names_selftest` (#227) | Each `CONFIG_GW_` name is an option of a `Kconfig` file |
| `check_noalloc` and `check_noalloc_selftest` (#228, REL-2) | No allocation, no cJSON and no JSON lock in the polling, encoding or publish path. Refer to [The rule checks](#the-rule-checks) |
| `check_jsonlock` and `check_jsonlock_selftest` (#228, #106) | No cJSON outside `gw_core`. In `gw_core`, each call path to cJSON passes `gw_port_json_lock()` |
| `check_rs485` and `check_rs485_selftest` (#228) | Only `gw_bus` and `gw_rs485` call the UART and the Modbus master |
| `check_efuse_options` and `check_efuse_options_selftest` (#228, #133) | No option that burns an eFuse in `sdkconfig.defaults` or in an overlay that is not for QEMU |
| The `sdkconfig_check_*` tests (#83, #93, #103, #135) | `cmake/gw_sdkconfig_check.cmake` stops the build when a required option drifts. A stale `sdkconfig` fails, and the `warn` mode only warns. An `sdkconfig` without the PSRAM fails, except with the QEMU overlay |

The cases of the `sdkconfig` check are in [The host tests of the check](build-configuration.md#the-host-tests-of-the-check).

### The rule checks

Four CTest tests examine the rules of `CLAUDE.md` (#228). Each check has a self-test. The self-test gives a small bad example to the check, and the check must refuse it. The bad examples are in `idf/test/host/rules/selftest/` and `idf/test/host/rules/efuse/`. A name with `good_` in the report of a self-test is a false positive, and the self-test fails.

`check_noalloc`, `check_jsonlock` and `check_rs485` use `idf/tools/check_rules.py` and the call graph of the host build. `gw_core` and nanopb compile with `-fcallgraph-info=su`, and GCC writes a `.ci` file next to each object. The script joins these files into one call graph. These three checks need GCC 10 or later, `nm` and Python 3. With another compiler, configure with `-DGW_RULE_CHECKS=OFF`. Then CMake does not add these three checks.

| Check | Rule | How it examines the rule |
|---|---|---|
| `check_noalloc` | REL-2: no allocation in the polling, encoding or publish path | `idf/test/host/rules/noalloc_path.txt` gives the files of the path, each with its reason. `nm -u` examines the object of each file. The call graph examines each function of these files, and each function of `gw_core` and nanopb that they call. A reference to `malloc`, `calloc`, `realloc`, `free`, `strdup`, `cJSON_*` or `gw_port_json_lock` fails. A call of `gw_config_alloc`, `gw_config_release` or `gw_config_json_hooks` also fails, because these functions allocate through a function pointer |
| `check_jsonlock` | #106: each use of cJSON is under `gw_port_json_lock()` | A word `cJSON` in the code of a component other than `gw_core` fails. In `gw_core`, the entries are the functions without a caller and the functions of the public headers. A call path from an entry to a cJSON call must pass a function that calls `gw_port_json_lock()`. A function that calls `gw_port_json_lock()` must also call `gw_port_json_unlock()` |
| `check_rs485` | Only the `rs485_bus` task touches the RS485 UART and the Modbus master | A call of `uart_*`, `mb_master_*` or `gw_rs485_*` in a component other than `gw_bus`, `gw_rs485` and `gw_core` fails. The call graph finds the functions of `gw_core` that reach `mb_master_*`, for example `gw_poller_poll`. A word with their name in another component also fails. A `uart_*` call in `gw_core` fails. `idf/test/host/rules/rs485_exceptions.txt` gives the accepted calls, each with its reason. An exception that the check does not use fails |
| `check_efuse_options` | #133: no build in `main` burns an eFuse | `idf/test/host/check_efuse_options.cmake` reads `sdkconfig.defaults`, its `.<target>` variants and each overlay that is not `sdkconfig.qemu*`. An option of the list in `CLAUDE.md` with the value `y` fails. The QEMU overlays can set these options, because QEMU emulates the eFuses in a file |

The current exception of `check_rs485` is `gw_rs485_init()` in `main/main.c`. The boot installs the UART driver before the `rs485_bus` task exists, and gives the transport to `gw_bus_start()`.

The checks have these limits:

- The call graph has only the direct calls. The checks do not follow a call through a function pointer (`__indirect_call`), for example the callbacks of nanopb, of the bus transport and of the card.
- The call graph does not show a function that is only an argument or a value. For the listed files, `nm -u` finds such a reference to an allocator.
- The call graph is of the host build of `gw_core`. The firmware port `gw_port_esp.c` and the IDF components are not in it. `gw_port_posix.c` is the limit of the graph, because it is not the code of the firmware.
- The checks do not follow the calls into the C library. A `printf` that allocates is not found.
- `check_noalloc` does not examine the IDF adapters of the path (`gw_bus`, `gw_edge`, `gw_board`). They can allocate one time at boot, and a text check cannot see the difference.
- `check_jsonlock` does not examine the order of the calls in one function. A cJSON call before `gw_port_json_lock()` in the same function is not found.
- The text checks of `check_jsonlock` and `check_rs485` remove the comments and the string literals. They do not run the preprocessor, thus a name that a macro makes is not found.
- `check_efuse_options` examines the files of the repository, not the `sdkconfig` of a local build. An option set in `menuconfig` is not found.

### The Unity suites

| Suite | Scope |
|---|---|
| `test_mb_rtu` | CRC (vectors of the Modbus specification), FC01–06/15/16 frames, response length, exceptions, incorrect echo |
| `test_mb_master` | t3.5 and the delay between frames, timeout and retries, bad CRC, incorrect unit, exception without a retry. The wait for the end of transmission is proportional to the frame (FC16 of 13 B at 1200 baud with parity, and the longest FC16). #112 (`test_attempt_bound`): the longest attempt of the slowest valid configuration stays below the 15 s TWDT. A request with a quantity of 0 is refused |
| `test_conv` | MB-6: a scaled uint32 above 2^24 keeps each digit (#165). The `bytes` tag (BADC/DCBA, hexadecimal). The datatype map, also Int64/UInt64/Double/String, and 64-bit scaled values to Double. The orders ABCD/CDAB/BADC/DCBA in 32 and 64 bits, exact 2^53 + 1, INT64_MIN, float64. Strings (fill characters, NUL, non-printable characters, BADC, maximum length). Inverse scale (12.3 → 123), ranges |
| `test_logic` | RBE and deadband against the last reported value (drift), exact 64-bit RBE and string RBE (hash), validity and NaN, debounce, backoff 1–60 s, offline |
| `test_config` | CFG-1 (#162): well-formed UTF-8 in the Sparkplug IDs and names, no two names that differ only in case (`tck-id-case-sensitivity-sparkplug-ids`, `tck-id-case-sensitivity-metric-names`), no metric that is also a folder of another metric. #172: `sparkplug.device_prefix` and the mDNS instance name. #169: the name rules for UNS hosts give warnings with JSON paths, and the UMH preset makes them errors. #289: a device with the `unit_id` of an earlier device gives a warning at `devices[N].unit_id`, also when a device is disabled, and also with the UMH preset. Each section and its limits: `ota`, `eng_low`/`eng_high`, the `bytes` tag, the device `type`, the parameters of a device type and their values in a device (#276, `test_type_params`: the keys, the limits and each refusal), `sparkplug.diagnostics_s`, `mqtt.tls`, the broker list, `mqtt.protocol`, `sparkplug.store_forward` (#31), `web`, `local_io` (IO-3, IO-4, IO-6, IO-7), `network.hostname`, `mdns`, `syslog`, `network.wifi`, `network.ipv6` (23 invalid IPv6 forms), #226: IPv4 addresses and prefixes in decimal only (no leading zero, sign or space), MB-6, `block_reads`/`max_gap`, `scan`/`slow_poll_ms`, `modbus_tcp`. Errors with a path, line and column, duplicate keys, the maximum nesting, the limits 16/64/256, the maximum document (256 tags, > 40 KB), no available memory. An unknown key longer than the path buffer ends its path with `...` |
| `test_plan` | Block reads, overlaps, gaps, the limit of 125 registers; `block_reads`/`max_gap` per device against the defaults of the build (#38) |
| `test_spb` | NDATA and DDATA without a datatype (#159, `tck-id-payloads-metric-datatype-not-req`). Strings of 256 characters in a round trip; 257 characters are rejected at encode and decode (#87). Round trip of all types, exact 64-bit integers, wire format, NDEATH without seq. SPB-16 properties. SPB-19 Bytes, File and DataSet. SPB-18 template definition and instance. The template parameters (#251, #276): each value field, and the datatypes and the lengths that the encoder refuses. The parameters from a callback of the caller (`test_template_parameters_from_a_callback`). The decode with and without the `param` callback. The worst-case DBIRTH in the buffer, also of a template instance with 8 parameters at their limits (`test_worst_case_template_birth_fits`) |
| `test_node` | The Edge Node engine. SPB-3 (#161, `tck-id-topics-nbirth-bdseq-increment`): the bdSeq starts at 0 at each boot and increases by 1 for each CONNECT. #164: a failed NBIRTH of a Rebirth ends the session. #166 (`tck-id-payloads-name-birth-data-requirement`): each metric has a timestamp. SPB-10 (#163): the datatype of a DCMD. #158 and #76: a DBIRTH that does not fit. #160: no NDATA or DDATA before a valid clock. #172 device prefix. #173/#174 UMH preset. #132 `Node Info/Core Dump`. #144/#223 `Node Control/Boot Other Slot` only with `ota.mqtt`. FW-1 metrics and URLs (#87). SPB-16 to SPB-19, SPB-15 Scan Rate, SPB-17 diagnostics, TIME-3, IO-4 counters. #276 (`test_templates`, `test_template_without_parameters`): a type with a parameter of each type, a device with values and a device without values, and a type without parameters. `test_worst_case_nbirth_fits`: the worst NBIRTH, with 8 parameters at their limits in each of 16 definitions, fits in the payload buffer. Store & forward with `is_historical`. Births, deaths, aliases, the shared seq, rebirth, NCMD and DCMD, discards (#60), "session up" only after the NBIRTH (#71), no DDATA without a DBIRTH (#73) |
| `test_poll` | Polling against a simulated slave: offline after N cycles, exceptions, a block without a response (#66). Counters per device, FC06 write with read-back, FC15/FC16, NaN on coils, out of range. The probe with backoff of offline devices (MB-9, #61). MB-6 decode and writes, MB-12 fast and slow scan, MB-14 a write between requests, SPB-15. Modbus TCP counters (#69) |
| `test_netsel` | NET-4 interface selection: Ethernet only, Wi-Fi as backup or primary, a link that bounces, `failback_s` 0. #57: an interface without a path to the broker |
| `test_brokersel` | MQTT-6 broker list. #156 (`tck-id-operational-behavior-edge-node-termination-host-offline-reconnect`): a valid offline STATE of the primary host moves to the next broker at once |
| `test_phost` | SPB-13: valid STATE payloads, 18 invalid payloads, old timestamps ignored. #157 (`tck-id-operational-behavior-host-application-multi-server-timestamp`): one STATE timestamp for each MQTT server |
| `test_sf` | SPB-14 store & forward and the spill to the microSD card (#124, #136, #142, #143, #152, #248), with a simulated card. Order, overflow, recovery in bounded steps, checkpoints, a maximum of 64 KB of duplicates, configuration changes and a full card. Lost superblocks, damaged blocks and I/O failures (#134). The delete of an extent in bounded steps, and files that are not of the ring (#248). A fault test of 376 restarts (power cut, torn write, lost writes, a damaged write). The move of the RAM ring before a planned restart (#136). |
| `test_sfcfg` | #145: the configuration hash of the spill. A golden value, 30 excluded fields that keep the hash, each field in the hash that changes it |
| `test_authlimit` | #64 login lockout. #110 (`test_webstall`): the stall check of the web server, and the wrap of the 32-bit clock |
| `test_syslog` | REL-4: severity, the line parser, RFC 3339 timestamps, the RFC 5424 format, a full ring without a wait, discards. #232: the hostname read stops at the end of its buffer |
| `test_auth` | SHA-256, HMAC, PBKDF2, the password hash, Basic auth. #100 CSRF check. #106 canonical `Host` and `Origin`, and 17 malformed authorities. #309 the `If-None-Match` header of `GET /` |
| `test_cfgdoc` | Secrets in the document (mask, delete, migration), errors with a path, masked export and re-import, the Modbus keys after re-import. #187 the PMK of the access point. #91 the print is byte for byte `cJSON_Print`. #106 the JSON lock with two threads |
| `test_button` | BOOT (#292): the marks at 2 s and at 10 s while the button is held, the factory reset and the 2–10 s gesture at the release, a release at the 10 s limit, a button pressed from boot, a button that stays down, bounces, clock wrap |
| `test_mbap` | MB-15 Modbus TCP: MBAP frames, forwarded functions, exceptions 01/03/0A/0B, the client list, the refusal through the access point (#120) |
| `test_dout` | TCA9554: polarity of 8 channels, boot sequence, read-back, bus errors, retry with backoff (#74). IO-3: the latch of `hold` outputs |
| `test_localio` | IO-3 boot state and safe state, IO-4 save schedule, IO-7 rules `follow`, `invert`, `toggle` |
| `test_buzz` | IO-6 beeps, alarms, priority, a silent buzzer |
| `test_rtc` | TIME-2 PCF85063 registers ↔ UTC (each day 2025–2099), the OS bit, invalid fields. #160: the sources of the clock and `POST /api/time` |
| `test_ota` | FW-1 (#144): the expected mode, the self-check, the backstop of 5 min, the rejection of a configuration, the retry of a failed confirmation (#99). The capability block and the pre-flight check (#102, #148). URLs, the request body, the progress |
| `test_cfgschema` | FW-1 (#144 item 3): the schema that a stored configuration needs. #276 (`test_schema3_keys`): a document with a parameter needs schema 3 |
| `test_bootloop` | FW-1 (#144 item 4): the boot-loop counter and safe mode |
| `test_freset` | CFG-5 (#266): the sequence of the factory reset on a model of the two stores. A power cut at each step with each part result of an erase, also in the boots that follow, from each state of the stores. Steps that fail, a full NVS, safe mode, and the boot of a board after its first flash. #280: a blank partition is formatted only when the NVS can hold the commissioning mark, the partition does not mount, and no reset is pending |
| `test_fwlast` | FW-1 (#144 items 5 and 7): the record of the last update |
| `test_lkgnet` | CFG-3 / FW-1 (#144 item 8): the network of the last valid configuration, readable by an earlier or a later image. A field without its terminator |
| `test_claim` | CFG-3 / NET-5 (#120): the claim window and the password rules |
| `test_wpa` | NET-5 (#187): SHA-1, HMAC-SHA1, PBKDF2-HMAC-SHA1, the WPA2 PMK vectors, the SSID. #269: the order of the writes of the hash of the web password and of its PMK, with a cut after each write, and the rule that the access point uses a PMK only with a web password |
| `test_aplife` | NET-5 (#187): the life of the access point, with a fake clock |
| `test_cdump` | REL-1 (#132): base64 of the core dump, the status and summary JSON. #293: the copy of `coredump dump` (the size, the number of lines and the SHA-256, the decode of the lines, and the stop after a read error, a changed dump or a console that does not read) |
| `test_mbdiag` | #182: `POST /api/modbus/read` |
| `test_nvsraw` | The raw NVS pages: plaintext, encrypted and mixed partitions (#67, #94, #107, #109), the migration copy, the boot decision, `may_erase`, the copy out of reach (#104, #108), FULL and FREEING pages (#97), a lost namespace entry (#185) |
| `test_cardfmt` | #137, #139: the format requests of the card, and their text and JSON |
| `test_cfgprev` | FW-1 (#146): the configuration from before an update, and the downgrade decision. #226: a repeated key in the comparison of two documents |
| `test_ident` | #207: the identify pattern of the LED and the buzzer |
| `test_logring` | #199, #200: the ring of the live log and the log levels |
| `test_mblocal` | #216: the local unit of the Modbus TCP server (DIs, DOs, counters) |
| `test_certs` | #205, #221: the rules of the certificate files |
| `test_wifiown` | #208: the owners of the Wi-Fi driver. #267: the radio as the entropy source never stops the driver, and a station that comes after the STA interface is refused |
| `test_captive` | NET-5 (#274): the captive portal of the access point. The DNS answer: the A record, no records for the other types and classes, and no EDNS option. No answer for a response, another opcode or a question count other than 1. No answer for a compression pointer, a label or name over its limit, a cut question or a query over 512 bytes. The list of probe paths, the Host rule, and the route of a request on the plain HTTP port. The template of the guide page (`www/portal.html`): the values as HTML text, the sections and the errors. The page with and without HTTPS, mDNS and the claim window, with no form and no password field |
| `test_rng` | #267: the order of the two entropy sources at boot. The SAR ADC source goes off before the radio or the temperature sensor starts, and never comes on again after them. The log gives the source of each value, and a warning when no source is on |
| `test_tlsgroups` | #441: the key exchange groups of TLS. The IANA values. The client list: P-384 first, then each group of the default list of Mbed TLS 4.1 in its order. The server list: the client list without X25519 and P-256. The check at boot against the groups of the build |
| `test_tlsinfo` | #445: the names of the card Security of the connections. The TLS versions, the names of the keys, the mark "256-bit curve", the names of the signature algorithms, and the dotted form of an unknown object identifier. An object identifier that does not decode, and a small buffer. The group of a PSA key. The record of the handshakes of a connection: a HelloRetryRequest, a call after the handshake, a failed handshake, no key agreement. The table of the HTTPS sessions |
| `test_tlsticket` | #448: `gw_tlsticket_key_kept()`, the rule of the key rotation of the TLS session tickets. The key stays during its lifetime. A new key comes at the end of the lifetime, after a step of the clock forward or back, and never without a lifetime |
| `test_access` | #280: the answer of the shell command `access`. The full answer of a new board, line for line. No commissioning password with a web password set. The cause when there is no URL. Other ports, plain HTTP, more than one interface and the access point. A control character of a value cannot make a line. A buffer that is too small |

### The sanitizer build

The CMake option `GW_SANITIZE` (default `OFF`) builds all the targets with `-fsanitize=address,undefined -fno-sanitize-recover=all -fno-omit-frame-pointer`. This includes Unity, cJSON, nanopb and `gw_core`. The first error that a sanitizer finds stops the test. LeakSanitizer is on.

- The sanitizer build stays at `-O0`. With the ASan instrumentation, GCC 13 at `-O2` does not give the `-Wformat-truncation` warning.
- `test_sfcfg_packed` has `-fno-sanitize=alignment`, because its structures are packed on purpose (#145). The other checks stay on for this target.
- The CI job sets `vm.mmap_rnd_bits` to 28 first. The ASan runtime of GCC 13 can crash at start with a higher value.

## Fuzz tests

The fuzz tests (#226) give data from outside to the parsers of `gw_core`. Each target in `idf/test/fuzz/` is a libFuzzer program. Clang compiles `gw_core`, nanopb, cJSON and the targets with `-fsanitize=fuzzer,address,undefined -fno-sanitize-recover=all`, at `-O2 -g` (without `NDEBUG`). `gw_core` keeps its warning options (`GW_HOST_WARNING_FLAGS` and `-Wconversion`). For clang, `-Wcast-align=strict` becomes `-Wcast-align`. To run the targets, refer to [Run the fuzz targets](../how-to/run-the-tests.md#run-the-fuzz-targets).

| Target | Source of the data | Functions |
|---|---|---|
| `fuzz_mb_rtu` | The RS485 bus | `mb_response_length` byte for byte, `mb_parse_response`, `mb_rsp_reg`, `mb_rsp_bit`, and `mb_master_execute` on a transport that receives the input |
| `fuzz_mbap` | Modbus TCP | The stream of a client as `gw_mbtcp` reads it: `gw_mbap_frame_len`, `gw_mbap_parse`, `gw_mbap_exception`, `gw_mblocal_execute` (the local unit), `gw_mbap_execute` on a transport that receives the input, `gw_mbap_response` |
| `fuzz_spb` | MQTT | `spb_decode_with` with each callback (DataSet columns and cells, template members, template parameters), `spb_rx_number` for each datatype, `spb_rx_prop`. A payload that the validation pass accepts must decode in full with the decoder of `gw_node`, which has no `param` callback |
| `fuzz_node` | MQTT | Up to 8 NCMD, DCMD (also with a topic of the input) and STATE messages for a node in session (`gw_node_handle_message`, `gw_phost_on_state`), with the two configurations of the tests. The second configuration has `ota.mqtt` on, so the NCMD `Firmware Update` reaches the update. The URL must be the copy in the node, with 256 characters at most (#454). Each payload that the node publishes must decode |
| `fuzz_config` | The web UI, the REST API, the configuration file | `gw_config_parse` and `gw_config_parse_schema` with an allocator that fails at a selected allocation; on a valid document `gw_config_lint`, the device IDs, the mDNS name, `gw_sfspill_cfg_hash` and the round trip of `gw_lkg_encode` and `gw_lkg_decode`. Also `gw_filerefs_parse` and `gw_json_depth` |
| `fuzz_cfgdoc` | The web UI, the REST API, the shell, the configuration file | `gw_cfgdoc_apply` in both modes, `gw_cfgdoc_export` (no stored secret in the output), `gw_jsonfeed_add` in pieces, `gw_cfgprev_diff` (a document has no difference from itself) |
| `fuzz_web_json` | The REST API, MQTT | `gw_claim_parse`, `gw_mbdiag_parse` and `gw_mbdiag_answer` (the answer must be JSON), `gw_iocmd_parse`, `gw_ota_parse_request` and `gw_ota_url_ok`, `gw_logring_parse_set`, `gw_phost_parse` |
| `fuzz_web_text` | HTTP headers, short fields, uploaded files | `gw_auth_parse_basic`, `gw_base64_decode`, `gw_auth_check_password`, `gw_auth_csrf_check`, `gw_auth_etag_match`, `gw_ota_url_ok`, `gw_ota_sha256_parse`, `gw_san_has_host`, `gw_wpa_pass_check`, `gw_wpa_pmk_hex_valid`, `gw_pem_key_blocks`, `gw_config_file_name_ok`, `gw_filerefs_users` |
| `fuzz_flash` | The flash, the RTC chip, a firmware image | `gw_lkg_decode`, `gw_fwlast_parse`, `gw_cfgprev_parse` (each with its round trip), `gw_rtc_decode`, `gw_ota_caps_parse`, `gw_ota_caps_accept`, `gw_ota_preflight` |
| `fuzz_nvs` | The flash, LittleFS | The raw NVS pages (`gw_nvsraw_scan_page`, the u8 lookup, the erase marker) and the copy of a migration (`gw_nvsmig_load`, `gw_nvsmig_check`, `gw_nvsmig_next`, `gw_nvsmig_find`, `gw_nvsmig_orphan_in_copy`). The target can correct the CRCs of the input |
| `fuzz_text` | Many | `gw_utf8_valid` against `gw_utf8_seq`, `gw_parse_ipv6` against `inet_pton`, `gw_hostname_from`, `gw_config_file_name_ok`, `gw_logtag_valid`, `gw_loglevel_parse`, `gw_tlsinfo_sig` (#445). Log lines: `gw_syslog_parse_line`, `gw_syslog_format`, `gw_logring_put`, `gw_logring_copy`, `gw_logring_tag`, `gw_logtags_add` |
| `fuzz_captive` | The clients of the access point (#274) | `gw_captive_dns_answer` with a short output buffer. An answer has the ID, the question and the flags of the query, and at most one A record with the given address. An answer gets no answer itself. `gw_captive_route`, `gw_captive_probe_path` and `gw_captive_host_is_gateway`: the route agrees with the two rules. `gw_captive_render` with a template, a node name and an SSID of the input, and a writer that fails. A value never writes `<`, `>`, `"` or `'` |
| `fuzz_sfspill` | The microSD card | The boot recovery of the spill (`gw_sf_step`, `gw_sfspill_prepare`) on a card image of the input (2 extents of 2 blocks), the replay to a node (`gw_node_flush_history`; each payload must decode), then new blocks on that card. The target can correct the CRCs of the superblocks and of the blocks |

- **Seed corpus.** The build runs `fuzz_seeds`. It writes valid inputs for each target into `<build>/seeds/<target>`. It makes them with the encoders of `gw_core` (Modbus frames, the births and commands of a node, the records, an NVS page, a migration copy, a card that the spill wrote), and from `spec_example.json`, `default_config.json` and `tools/e2e/fs/config.json`. `fuzz_config` and `fuzz_cfgdoc` also get a document with the parameters of a device type (`params_config`, #276). Thus the seeds follow a change of a format.
- **Dictionaries.** `json.dict` has the JSON tokens and the keys and values that `gw_core` reads (for `fuzz_config`, `fuzz_cfgdoc` and `fuzz_web_json`). It also has the keys and the type names of the parameters of a device type (#276). `spb.dict` has the metric names of the commands and the topics (for `fuzz_spb` and `fuzz_node`). Add a new key of the configuration to `json.dict`.
- **Global state.** `fuzz_config` and `fuzz_cfgdoc` set the allocator of the parser (`gw_config_set_allocator`) back to `malloc` and `free` after each input. The parser sets the cJSON hooks again at each call. `fuzz_node` starts each input from a copy of the node after its births, and `fuzz_sfspill` and `fuzz_node` reset `gw_tagdb`.
- **Inputs from outside the gateway.** A buffer with a length goes to the function in a heap block of exactly that length, without a NUL after it (for example a topic, as esp-mqtt gives it). AddressSanitizer then finds a read of one byte past the end.
- **Run.** `idf/test/fuzz/run_fuzz.sh <build> <seconds> [target ...]` runs the targets, one for each CPU at a time. It writes a table with the executions, the coverage and the corpus of each target. A finding goes to `<build>/crashes/` and stops the script with exit code 1.

### Known unstable test

`test_poll` (`test_unanswered_block_fails_the_cycle`) can fail with a difference of 1 ms, for example `Expected …756 Was …757`. The difference is in the timestamp of a tag that the firmware did not read. It seems to depend on the wall clock of the host.

## clang-tidy

The CI job `clang-tidy` runs clang-tidy 18 on the sources of `gw_core` (`src/`, `port/`) and on the host tests (`idf/test/host/`) (#231). The configuration is `idf/.clang-tidy`. A result stops the job. To run it, refer to [Run clang-tidy](../how-to/run-the-tests.md#run-clang-tidy).

- **The compile database.** The job configures the host build with clang and `-DGW_RULE_CHECKS=OFF`, and does not build. Thus `compile_commands.json` has no option that only GCC knows (`-fcallgraph-info=su`).
- **One entry for each source.** clang-tidy 18 examines each entry of a source in one process. A second entry of a source gave false `clang-analyzer-valist.Uninitialized` results. Thus `support.c` is the library `test_support`, and `test_sfcfg_packed` has no entry (`EXPORT_COMPILE_COMMANDS OFF`).
- **The scope.** The headers of `gw_core/include` and of the tests are examined. The generated `sparkplug_b.pb.c` and `.h`, nanopb, cJSON and Unity are not examined.
- **The IDF adapters.** clang-tidy does not examine the other components. `idf.py clang-check` needs the `pyclang` package and the `esp-clang` toolchain, and the `espressif/idf:v6.1` image has neither of them.

The checks are `clang-analyzer-*`, `bugprone-*` and `clang-diagnostic-*` (the warnings of clang with the options of the host build), without the checks of this table. Each of them gave only noise on this code:

| Check that is off | Reason |
|---|---|
| `clang-analyzer-security.insecureAPI.DeprecatedOrUnsafeBufferHandling` | It asks for the functions of C11 Annex K (`memcpy_s`, `snprintf_s`) at each call of `memcpy`, `snprintf` and other standard functions. Newlib and glibc do not have Annex K |
| `clang-analyzer-optin.performance.Padding` | The padding of a structure. Some layouts are part of a format, and the memory budget comes from measurements (REL-2) |
| `bugprone-easily-swappable-parameters` | Two adjacent parameters of the same type. This is a style of the API |
| `bugprone-implicit-widening-of-multiplication-result` | An `unsigned` product that becomes a `size_t`. On the ESP32-S3, `size_t` has 32 bits, and each product is a small index or size |
| `bugprone-narrowing-conversions` | `-Wconversion` of the compiler examines the same. The results were a `char` in a conditional expression with a character constant |
| `bugprone-assignment-in-if-condition` | `if ((p = f()) == NULL)` is a style |
| `bugprone-casting-through-void` | A check for C++. In C, `(T *)(void *)p` tells `-Wcast-align` that the code knows the alignment |
| `clang-analyzer-security.insecureAPI.strcpy` (only in `idf/test/host/.clang-tidy`) | The tests copy literals and values of known length into their own buffers |

A `NOLINT` comment names its check and gives a reason, for example `/* NOLINTNEXTLINE(clang-analyzer-core.NullDereference): cJSON_IsString(NULL) is false */`. The job refuses a `NOLINT` comment without the two. `NOLINTBEGIN` and `NOLINTEND` are permitted for a block (`gw_cfgdoc.c`).

## Sparkplug decode check

`spb_dump` writes real NDEATH, NBIRTH, DBIRTH, DDATA and NDATA payloads of the engine. Each file name is `<n>_<group>+<TYPE>+<edge>[+<device>].bin`: the topic after `spBv1.0/`, with `+` for `/` (#166). `spb_decode.py` compiles the official `sparkplug_b.proto` of eclipse/tahu (an unchanged copy in `idf/components/gw_core/proto/`) with `grpc_tools.protoc`, and decodes the payloads with Google protobuf.

The payloads contain these items: UInt64, Int64, Double, String and register bits; the `Counter/n` counters of IO-4; the SPB-16 properties; `is_null` with BAD quality; a `bytes` tag; DataSets; a File; templates. `--check` applies these rules:

- The structure of the DataSets and of the templates (a definition only in the NBIRTH, without alias).
- The template parameters (#251, #276). Each parameter has a name, a basic datatype and its value in the field of that datatype (`tck-id-payloads-template-parameter-name-required`, `-type-req`, `-type-value`, `-value`).
- A parameter of a birth is String, Int64, Double or Boolean. It has a value, a name of 1 to 39 bytes, and a text of 63 bytes at most. A template of a birth has 8 parameters at most.
- The instance of a DATA message has no parameters.
- Each DBIRTH instance gives each parameter of its definition of the NBIRTH, with the same type (`tck-id-payloads-template-definition-parameters`, `tck-id-payloads-template-instance-parameters`).
- `bdSeq` is Int64 in the NDEATH and the NBIRTH (#154).
- `Node Control/Rebirth` has no alias (#153, `tck-id-operational-behavior-data-commands-rebirth-name-aliases`).
- NDATA and DDATA metrics have no datatype (#159, `tck-id-payloads-metric-datatype-not-req`), and each value is in the field of the datatype of its birth.
- Each metric has a timestamp, also each member of a template instance (#166, `tck-id-payloads-name-birth-data-requirement`).
- The seq increases by 1 after the NBIRTH, 255 followed by 0 (#166, `tck-id-payloads-sequence-num-incrementing`).
- Each alias is unique across the NBIRTH and the DBIRTHs of the node (#166, `tck-id-payloads-alias-uniqueness`).

`idf/tools/test_spb_decode.py` is the self-test of these rules: each rule rejects a payload that breaks it. The E2E also decodes each message that it captures with the same rules (check "6. payloads decode").

## Firmware build

`idf.py set-target esp32s3 build` gives 0 warnings. The QEMU builds (`build-qemu`, `build-qemu-psram`, `build-qemu-psram-secure` and `build-qemu-poison`) also give 0 warnings, but no CI job examines their warnings. The components of the project compile with the options of [Compiler warnings and the stack](compiler-warnings-and-stack.md) (#227).

During the configuration, ESP-IDF v6.1 prints CMake warnings of its own (`component_validation.cmake`: private directories of `esp_wifi` that `wpa_supplicant` uses). They do not come from the project or from the compiler.

## Static analyzer

The CI job `analyzer` builds the release configuration with `-D GW_ANALYZER=ON` in the folder `build-analyzer` (#230). Only the C files of the own components (`gw_*`, `main`) compile with `-fanalyzer`. A result stops the build, because of `-Werror`. ESP-IDF and the managed components compile without the analyzer, from ccache.

- The pass criterion is 0 results. The CI job does not build the QEMU configuration (`CONFIG_GW_IO_SIMULATED`).
- The job runs at the same time as the E2E jobs, so it does not make the CI run longer.

The options and the scope of the analyzer are in [The static analyzer](compiler-warnings-and-stack.md#the-static-analyzer).

## Linters

The `host-tests` job runs the linters (#229). Each linter uses only rules that find errors, and no style rules. A result stops the job.

| Linter | Scope | Configuration |
|---|---|---|
| ruff | The Python files in `idf/tools/` | `idf/tools/ruff.toml`: `F`, `E9`, `PLE`, `B` |
| shellcheck | Each `*.sh` file of the repository | — |
| actionlint | `.github/workflows`, with shellcheck on each `run:` script | — |
| zizmor | The security of the workflows, with `--offline` | Each action is pinned to a full commit hash. `actions/checkout` has `persist-credentials: false` |
| ESLint | The ES modules of the web UI in `www/js/` (#311), the inline `<script>` of `claim.html` and `portal.html`, the bundler in `idf/tools/web/`, and the modules of the install tool in `docs/flash/` (not `docs/flash/vendor/`) | `idf/tools/lint/eslint.config.mjs`: `eslint:recommended` with the type "problem", `no-redeclare`, `no-global-assign`. In `www/js/`, also two rules of the modules (refer to [Architecture](architecture.md#the-web-ui)). Needs Node.js 20.19 or later in the 20 series, 22.13 or later in the 22 series, or 24 or later |

- The versions are pinned. ruff is in `idf/tools/e2e/requirements.txt`. shellcheck, actionlint and zizmor are in `idf/tools/lint/requirements.txt`, as Python wheels with the binary. ESLint is in `idf/tools/lint/package-lock.json`.
- Each `zip()` has a `strict=` argument (B905). Use `strict=False` only for an intended truncation.
- A false positive gets `# noqa: <rule>` or `# shellcheck disable=SCnnnn`, with the reason.
- Do not add an ESLint comment to a web page or to a module of the web UI. For a false positive, change an option in `eslint.config.mjs`.

## Code scanning with CodeQL

`.github/workflows/codeql.yml` runs GitHub code scanning with CodeQL (#232). CodeQL follows the data from a source (for example a socket, an HTTP request or an MQTT message) to a sink (for example `memcpy`, an array index or a file path). The workflow has two analyses, each in its own job. The results go to the Security tab of the repository as alerts. An alert does not stop the workflow or the CI. To run CodeQL on a computer, refer to [Run CodeQL](../how-to/run-the-tests.md#run-codeql).

| Item | Job `host` | Job `firmware` |
|---|---|---|
| SARIF category | `/language:c-cpp` | `/language:c-cpp/firmware` |
| Runner | `ubuntu-24.04` | `ubuntu-24.04`, in the `espressif/idf:v6.1` image, pinned by digest |
| Build | The host build: `cmake -S idf/test/host -B build-host` and `cmake --build build-host` | The release build (`idf.py set-target esp32s3 build`), with the ccache of the job `firmware` of `ci.yml` (read only). Then CodeQL traces a second `idf.py build`. Before it, the job changes the time of each C file in `idf/components/` and `idf/main/`, and sets `CCACHE_DISABLE=1` |
| Code in the database | `gw_core`, nanopb, Unity, cJSON and the tests | The own components (`gw_*`, `main`) and nanopb. ESP-IDF and the managed components are not in it |
| Sources | The models of CodeQL, for example `fread` and `argv` | The models of CodeQL (for example `recv`, `getaddrinfo` and `fgets`) and the model pack `esp-idf-models` |
| Analysis | `codeql-action/analyze` | The CodeQL CLI of the `init` step: `database finalize`, then `database analyze` with `--additional-packs` and `--model-packs`. `codeql-action/analyze` cannot load a model pack from the repository |
| Artifact (kept 30 days) | `codeql-sarif-host` | `codeql-sarif-firmware` |

Both jobs use the query suite `security-extended` (the job `firmware` without two queries, see below), `github/codeql-action` v4.39.3 and CodeQL 2.27.4. They run on each push to `main`, on each pull request, one time each week (Wednesday 03:41 UTC) and on request.

- Each analysis has its own SARIF category. Thus the alerts of one analysis do not close the alerts of the other.
- The two databases contain `gw_core`. Thus a result in `gw_core` can come from the two analyses, as two alerts.
- Close an alert only with a reason. Use "False positive", "Used in tests" or "Won't fix", and write the reason in the comment.

### The removed results

CodeQL ignores `paths-ignore` for a compiled language. Thus each job filters the SARIF file with `idf/tools/codeql_filter.py` before the upload (`upload-sarif`). The filter keeps only the results in `idf/components/` and `idf/main/`. It removes these results:

- nanopb (`idf/components/nanopb/`) and the generated `idf/components/gw_core/proto/sparkplug_b.pb.c`.
- The test programs (`idf/test/`). This is a decision of the product owner (2026-11-18).
- Unity and cJSON (`build-host/_deps/`).
- The files outside the repository, for example the headers of ESP-IDF.

CodeQL still follows the data through the removed code. The job summary gives the count of the results for each rule.

### Alerts in pull requests

The repository uses the default setting of GitHub for code scanning in pull requests. A new alert with the security severity high or critical makes the check of code scanning fail. A failed check can block the merge of the pull request.

### The model pack `esp-idf-models`

ESP-IDF is not in the database of the job `firmware`. Thus CodeQL does not know where the network data comes into the own code. The model pack `.github/codeql/extensions/esp-idf-models` gives this information (`models/esp-idf.model.yml`). Each model has the kind `remote`, thus `security-extended` uses it.

| Function | Model | The data |
|---|---|---|
| `httpd_req_recv` | Source: argument 1 | The body of an HTTP request |
| `httpd_req_get_hdr_value_len`, `httpd_req_get_url_query_len` | Source: the return value | The length of a header or of the query string |
| `httpd_req_get_hdr_value_str`, `httpd_req_get_url_query_str`, `httpd_req_get_cookie_val` | Source: the output argument | A header, the query string or a cookie |
| `httpd_query_key_value` | Taint from argument 0 to argument 2 | One value of the query string |
| `on_mqtt_data` (`gw_edge.c`) | Source: all parameters | The topic, the payload and the lengths of an MQTT message (`esp_mqtt_event_t`) |
| `gw_node_handle_message` (`gw_node.c`), `on_host_state` (`gw_edge.c`) | Source: the topic, the payload and the lengths | The MQTT message after the queue of the `sparkplug` task |
| `esp_https_ota_get_img_desc`, `esp_https_ota_get_image_size` | Source | The descriptor and the size of the image from the update server |
| `uart_read_bytes` | Source: argument 1 | The responses of the Modbus devices on the RS485 bus |

- A model of C/C++ can name a function, its arguments, its parameters and its return value. It cannot name a read of a field (CodeQL 2.27.4). Thus the fields `content_len` and `uri` of `httpd_req_t` are not sources.
- For the same reason, `on_mqtt_event()` gives the fields of the esp-mqtt event to `on_mqtt_data()` as parameters. The model names these parameters.
- CodeQL does not follow the data through a FreeRTOS queue. Thus the model also names the two functions that get the MQTT message from the queue.
- The model names three own functions: `on_mqtt_data`, `on_host_state` and `gw_node_handle_message`. When you change the name or the parameters of one of them, change the model too. The job `firmware` fails when a function of the model is not in the sources.

### The known false positives

The job `firmware` uses the query suite `.github/codeql/firmware.qls`: `security-extended` without `cpp/world-writable-file-creation` and `cpp/toctou-race-condition` (decision of the product owner, 2026-11-18). These two queries examine file modes, users and other programs, and LittleFS has none of them.

The job can give the alerts of this table. They are false positives. Close each alert one time, with the reason "False positive", and write the reason of the table in the comment. GitHub keeps a closed alert closed in the next runs, unless the code near it changes:

| Rule | Where | Reason |
|---|---|---|
| `cpp/path-injection` | `gw_storage.c`, `gw_storage_read_file()` (`fopen`) | The name comes from the query (`name`, `key_name`) of `PUT /api/files`. `gw_config_file_name_ok()` accepts only the characters A-Z, a-z, 0-9, `.`, `_` and `-`, and no `.` at the start. Thus the path is always a file in `/cfg`. The query `cpp/path-injection` does not know this check |
| `cpp/path-injection` | `gw_storage.c`, `gw_storage_write_file()` (`write_file_atomic`) | The same name. `gw_storage_user_file_name_ok()` makes the same check |

## Web UI unit test

The script of `index.html` is in ES modules in `www/js/` (#311). The build bundles and compresses them before they go into the firmware image, but the test reads the source module (refer to [Build configuration](build-configuration.md#the-page-of-the-web-ui)). `idf/test/web/test_ip4norm.mjs` tests three functions of `www/js/ip4.js` with the test runner of Node.js (`node --test`), without a browser (#226):

- `ip4Norm` removes the spaces around a value, and the leading zeros of each number of a full `a.b.c.d` or `a.b.c.d/n` value. It does not change other values.
- `ip4Kind` gives the fields of the Configuration tab that hold an IPv4 value.
- `ip4Blur` changes the field when it loses the focus, and sends the events `input` and `change`, as a typed change.

The test imports `ip4.js` with a stub of the browser class `Event`. The module imports only `core.js`, which touches no DOM at its evaluation. The test also makes sure that the module calls `ip4Blur` on `focusout`. Refer to [`network`](configuration.md#network) for the rule.

## Browser tests of the web UI

`idf/test/web/test_webui.mjs` opens the web UI page in Chromium with Playwright, and runs with `node --test` (#310). The page is the page of the firmware build before gzip: the mock bundles `index.html` and its modules with `idf/tools/web/build_page.mjs`, one time for each run (#311). `GW_WEBUI_PAGE=<file>` gives another page, for example the artifact `webui-page` in the CI. Playwright is pinned in `idf/test/web/package-lock.json`, and Vite in `idf/tools/web/package-lock.json`.

`idf/tools/web/test_check_page.py` makes the page with `build_page.mjs`, and makes sure that `check_page.py` accepts it with its list of inputs. Then it changes a module, adds a module with its import, removes a module, changes the lock file and changes the page. `check_page.py` must refuse each one. A last test makes sure that the three lists of the inputs agree: the list of `build_page.mjs`, `GW_WEB_SOURCES` of the CMake build and the cache key of `webui-page.yml`.

The test "the source files work without a bundle" of the browser tests opens the source files of `www/` as `mock_api.mjs --serve` sends them. The browser must load each module, and the page must show the configuration. The mock compiles a `.jsx` module with the Vite of `idf/tools/web` (#312). An import map in the page gives the packages from `idf/tools/web/node_modules`. Thus the CI job `webui` also installs `idf/tools/web`. Refer to [Work on the web UI](../how-to/work-on-the-web-ui.md).

The tests run at the same time (#321). Each test has its own browser context, its own page and its own mock of the REST API on a free port. Only the Chromium process is shared. Thus a test does not depend on the order of the tests or on the state of another test.

To run the tests, refer to [Run the browser tests of the web UI](../how-to/run-the-tests.md#run-the-browser-tests-of-the-web-ui).

### What the tests examine

| Test | Pass criterion |
|---|---|
| Three tabs | Each tab shows its section. The Status tab has no save bar and no Export or Import. With no change, the Configuration tab has no save bar (#290). The JSON tab shows the loaded document |
| Load | The fields show the values of the loaded document. Each secret shows the mask `********` |
| A control for each key (#221) | Each key of the full configuration has a control in the Configuration tab, and the control shows the value of the key |
| JSON tab and Configuration tab | A view of the form changes nothing in the document. A change in the form goes to the JSON tab, and a change in the JSON tab goes to the form. A JSON text that is not valid stays in the JSON tab |
| Dry run (#290) | Save and restart first sends a dry run (`?dry_run=1`) with the changed document. Each warning shows at its field. An error stops the save before the confirmation. Cancel in the confirmation sends no save |
| Save and restart | After the confirmation, the page sends the changed document, with the mask of each secret. After a load of the page again, the form shows the saved values |
| One write at a time | A double click on Save and restart sends one dry run. The button stays disabled during the confirmation and until the answer to the save |
| Error at its field (#191) | The error of the validation shows below its field, and the field gets `aria-invalid`. The header of the card shows the number of errors. A closed card and a closed device row open. The bar names the card and the field, without the "?" of a (?) button |
| Error of a list item | An item of `local_io.run_hours` shows its error at the Run hours checkbox of its channel. Another item without a field of its own shows its error with its JSON path at the control of its list. The form does not remove a duplicate item |
| Error without a control | An error without a control (a missing section, an unknown key, a DI out of range in `local_io.fast_counters`) shows with its JSON path in the header of its card. The card opens |
| Error from the JSON tab | The bar names the card and the field of the document that the page sent, as in the form, and gives the message. The link "Show in the form" also operates before a view of the Configuration tab |
| Explainers (#190) | Each (?) button of the Status tab and of the Configuration tab has a text. The fields of a device that #190 names have a (?) button. The pointer, the keyboard focus and a click open an explainer. Escape, a click outside and a second button close it |
| Actions of the Status tab | Restart, safe mode, factory reset, the format of the card, the stop of the access point and the erase of the core dump open a dialog first. Cancel and Esc send nothing. The factory reset needs the word `ERASE`, and the format needs `FORMAT`. The case and the spaces around the word do not count |
| DO buttons | A DO with a local rule has no button. The first change asks first, and the next changes do not ask. The page sends `{"do": n, "on": true\|false}` |
| Other actions | Rebirth, identify, the time of the browser and the Modbus test read send their requests and show their results |
| Poll of the Status tab | The page sends a new `GET /api/status` only after the answer to the last one. The poll after an action (for example a DO) runs when the poll in progress ends. A read without an answer ends after 30 s, and the next poll starts. A save has no time limit |
| Escape of the Status tab | A name or an address of a network interface with HTML shows as text |
| Web password (#194) | The second field shows only for a new web password, and the new password needs the same value in it. The error shows at the field and in the bar. A save that removes the web password or turns off the web UI asks first |
| Add and remove | A device, a tag and a device type. A new item gets the first free name from 1 (`Dev1`, `Tag1`, `Type1`). A new device gets the lowest free unit (#289) and no key with its default value. A device type in use cannot go. The validation of `gw_core` accepts the result |
| Import | A JSON file that is not an object is refused, and the editor does not change. The bar shows the error also with no change. An object goes into the editor and into the form |
| Value that is not in a list (#167) | A select shows a value that the parser refuses as the option "(invalid value)": the lists of the form, the device type and the selects of Local I/O. The form keeps the stored value, also a number in place of a text, and the summary of a closed card shows it. A selection of a list item writes that item |
| Local I/O | An empty field is the default of the parser. It adds no entry and gives no change. On a key that the document has (debounce, glitch filter), it removes the key. An empty pulse field writes 0, because `do_pulse_ms` is a list by position. A view of the form changes no stored value: a value as a text, a second rule or fast counter of one channel stays |
| Phone width | At 390 px, no tab of the page scrolls to the side |
| Cards with fields only (#328) | The test examines the cards Gateway, Network, Wi-Fi, IPv6, MQTT, Sparkplug, Firmware updates, Web interface, Modbus TCP and RS485. The DOM of each field is the DOM before the move. The test compares it with `fixtures/field-cards.json`, for the full configuration and without the optional keys of these cards. To write the fixture again after an intended change, set `GW_WEBUI_WRITE_FIELD_DOM=1`, then examine the diff |
| Writes of the cards with fields only (#328) | A change of each kind of control writes its key, and an empty int removes its key. The summaries of the closed cards follow the changes. Without the optional keys, a view and a typed and then cleared value add no key. An error shows at its field, and a refused option shows as "(invalid value)" |
| Wi-Fi scan (#208, #328) | **Find networks** shows a message during the scan, then the networks with their signal and security. A click puts the SSID into the field, and a network that the gateway does not support gives no change. A typed SSID marks its network. The list stays when the form draws again. An error of the scan shows in the list. A phone gets the word "Tap". An SSID with HTML shows as text |
| Other parts of the cards with fields only (#328) | The warnings of `web.enabled` and `web.https` show while they are off. While a warning shows, its checkbox has `aria-describedby` to it (#377): after a click, at the load and after an edit in the JSON tab. While a note of the check or of a wrong type shows, the checkbox has `aria-describedby` to the note and then to the warning (#405). The hint of **Update from MQTT** follows the group and the Edge Node. The second field of a new web password goes when the password field has the mask, and it is empty when it shows again |
| More behaviour of the cards with fields only (#328) | A scan that does not end stops after 20 s. A network from the list changes the summary. A network that the gateway does not support keeps the mark of the SSID in the field. The row of the primary broker follows Broker and Port. The topics of the devices and the hint of Update from MQTT follow the group and the Edge Node, also from the JSON tab. Two different web passwords give the error at the second field, which opens its card and gets the focus. Discard removes the warnings and the second password field, and + client keeps the typed values. An error from the JSON tab links to a field of Wi-Fi and to Update from MQTT. An IPv4 value of a Wi-Fi field that is the stored value after the normalization adds no change |
| Wrong type in a card with fields only (#328) | A stored value of a wrong type stays when the form only shows it (decision of the product owner, 2026-12-03) |
| File fields and card Certificates (#330) | The DOM of the TLS keys of MQTT, the field of `ota.ca_file` and the card **Certificates** is the DOM before the move. The test compares it with `fixtures/file-cards.json`, for four answers of `GET /api/files` and `GET /api/web/certificate` |
| File fields (#221, #330) | A file field shows the files of its kind and the facts of the selected file. The empty option of `ota.ca_file` names the CA of the download. **Load a file…** loads a file and selects it, and each file field shows the new file at once. A file of the other kind, a name that is in the gateway and a file that is too large give their messages. A stored name that is not in the gateway, and a value of a wrong type, stay |
| Card Certificates (#205, #221, #330) | The list of the PEM files, with **Remove** only for a file that is not used. The dialogs of a load and of **Replace** examine the files first (a dry run), and give the errors. A new self-signed certificate, **Discard**, **Restart now** and the load of the HTTPS certificate ask first or send their requests. The tests answer the writes with `page.route()` |
| More behaviour of the file fields and the card Certificates (#330) | The summary of the closed card follows each change of the files and of the certificate, also after a late answer of a field load (#427). A field load that ends in the JSON tab or in the Status tab writes the key there, and an invalid JSON text stays. The errors of a load, of Remove and of the validation show at their places. Cancel and Esc send no load, and the next dialog starts empty. Discard gives the stored file again. An error at a file select stays after the load of another field, and the focus stays after a load |
| Card Local I/O (#331) | The DOM of the card **Local I/O** is the DOM before the move. The test compares it with `fixtures/lio-card.json`, for three documents (`LIO_DOCS` of the test) |
| Behaviour of the card Local I/O (#331) | Each control writes its key of the document, and the summary of the card and the number of fast counters follow. A change and its undo give no change. A second rule of a DO, a second fast counter of a DI and an unknown alarm stay. A rule, a fast counter and a run hours item that the form adds get the error path of their item. Errors show at their controls, also for a typed text that is not a number |
| Changes of the card Local I/O (#331) | The bar counts the changes, and Save sends them. Discard and the JSON tab draw the card again, and the summary of the closed card follows. A typed text stays while another control changes. The fields and the tables keep the values of each other. A document without `local_io` gets no empty `local_io`, and an empty pulse on a stored key becomes 0 |
| Values and errors of the card Local I/O (#331) | A value that the parser refuses stays when another control of its channel changes. Errors go after a fix, and their paths follow the items that the form removes. At 390 px the card does not scroll the page to the side |
| Tag tables (#332) | The DOM of the tag table of a device and of a device type is the DOM before the move. The test compares it with `fixtures/tag-tables.json`, for three documents (`TAG_DOCS` of the test) |
| Behaviour of the tag table (#189, #196, #202, #332) | Each control writes its key, in a device and in a type, and a change and its undo give no change. **More** opens the details row and counts the fields with a value. The details row shows the fields of the type of the tag. **Write min** and **Write max** say if the tag is writable, and **Bit width** gives the bits. At a phone width the table scrolls in its box, with the note and the shade |
| Values and errors of the tag table (#191, #332) | An error in a details field opens the row. A refused select value stays until a selection. A stored value of a wrong type stays, and a tag that is not an object stays (decision A1). The error of an item and of the list shows after the table |
| Changes and draws of the tag table (#332) | A num field keeps its typed text and writes its number. The bar counts the changes, and Save sends them. Discard and the JSON tab draw the tables again, and an open details row stays open. Remove device and Remove type close the open rows. After several draws each card has one table, and a new draw frees the old tables |
| More behaviour of the tag table (#170, #191, #213, #332) | The summaries count the tags. **Make a type from these tags** and the device type copy the tags. The UMH topic follows the typed name of the first tag. An error in a closed device card opens the details row. At a phone width an error keeps the shade. Enter and Space operate **More**, and 16 devices with 256 tags work |
| Card Device types (#332) | The DOM of the card **Device types**, with its title and the summaries of the rows, is the DOM before the move. The test compares it with `fixtures/type-card.json`, for four documents (`TYPE_DOCS` of the test) |
| Behaviour of the card Device types (#213, #332) | Without types the card opens and shows a text, and **+ device type** adds `Type1`, open. A new name of a type goes to its devices. **Remove type** is disabled while a device uses the type, and the last removal removes the key. A type row keeps its open state after a new load, and its summary follows a typed device name |
| Template parameters (#276, #332) | **+ parameter** adds `ParamN` with the focus, up to 8. x removes a parameter at once, or asks first when a device has a value. A new name of a parameter goes to the values of the devices. Another type converts the default when it can. Errors show at their fields and at the list. A stored default of a wrong type stays (decision A1) |
| Rows and links of the card Device types (#213, #332) | The header of a row and the summary of the card follow a typed name, and an empty name gives `Type N`. An item that is not an object shows its error after the list. A rename, **+ device type**, Discard and the JSON tab keep the open state of the rows. Enter and Space on the header of a row open and close the row. **Go to the type** and **Make a type from these tags** open the row. The device selects and the parameter fields of a device follow the changes of the types, also after a second rename |
| Edits of the card Device types (#276, #310, #332) | The bar counts the changes, **Save and restart** sends them, and a rename of a type and back gives no change. A num default keeps its typed text, and a bool default writes true and false. Esc in the dialog of x keeps the parameter, and x of the last parameter removes the key. After x in the middle, each row and parameter shows its own values. A parameter type that the parser refuses stays until a selection. At 390 px, the card does not scroll the page to the side |
| Card Devices and tags (#332) | The DOM of the device rows, with the summaries, and of the card **Modbus test read** is the DOM before the move. The test compares it with `fixtures/device-card.json`, for four documents (`DEV_DOCS` of the test) |
| Device fields (#197, #214, #222, #332) | Each field of a device writes its key, and a change and its undo give no change. **Enabled** off shows the notice and the dashed border. A device row keeps its open state after a new load. The header and the summary follow the typed fields |
| Device type and parameters of a device (#193, #213, #276, #332) | The field **Device type** asks first for a device with own tags: Cancel keeps the tags, and OK uses the type. A parameter field shows the default as the placeholder, and a bool parameter is a select with the default. A stored bool of a wrong type stays |
| More device settings, topics and + device (#170, #197, #289, #332) | **More device settings** counts the keys with a value, and the placeholder of the slow poll follows **Poll interval**. The topic line gives the bytes, and a UMH level that starts with _ is red. **+ device** skips the units in use and the local unit |
| Errors and changes of the devices (#191, #332) | Errors show at the device fields, in **More device settings** and at the parameters. The bar counts the changes, Save sends them, and Discard draws them again. At 390 px the card does not scroll the page to the side. A stored value of a wrong type stays (decision A1) |
| Modbus test read (#182, #332) | The read sends the type and the word order only with a type, and the count only when it has a value. The card shows the value of the answer, or the error |
| Changes of the device and type rows at once (#362, #332) | After a new name of a type and then **Discard**, the type row stays open. The placeholder of a parameter of a device follows a new default of the type. **Used by**, the summary of a type row and **Remove type** follow the typed names of the devices |
| Lists and groups (#329) | The DOM of the card Time, the allowed clients, the backup brokers, the device prefix and store & forward is the DOM before the move. The test compares it with `fixtures/list-cards.json`, for four documents (`LIST_DOCS` of the test) |
| Allowed clients and backup brokers (#329) | + adds a row with the focus, up to the limit, and x removes a row. A duplicate item stays, and an empty row gives its error at its field. The port of the primary broker is the placeholder of a backup port, also without TLS and at a phone width. Its default follows a TLS change from the JSON tab and from Discard. An error of the list shows after the list |
| Device prefix (#172, #329) | + level adds an empty level with the focus. An empty level stays in the form, and the document has only the levels with text. A level keeps its typed text until the levels draw again. The topics of the devices follow a typed level. + level and x keep a stored value with an empty level or of a wrong type. An error of the key shows after the levels |
| Store & forward (#221, #329) | The spill controls are disabled without store & forward, and the GPIO45 caution shows while the spill is on. The form writes `true`, `false` or an object, and the stored values again give no change. An error shows at its control |
| More behaviour of the lists and groups (#329) | The bar counts the changes of the device prefix and of store & forward. Discard and the JSON tab draw each list again. Save sends the levels and store & forward of the form. The row of the primary broker and the backup placeholder show the typed text of the port. Errors at each control of store & forward and errors from the JSON tab link to their controls. The typed state stays after + client and + broker. The keyboard operates the levels. The summaries follow + and x |
| Wrong type in a list (#329) | A stored value of a wrong type stays when the form only shows it, also after + client (decision of the product owner, 2026-12-03) |
| Card Remote syslog (#312) | The values, the labels, the placeholders, the limit of 127 bytes and the options of the level, with `info (default)`. A change writes its key, and an empty port removes its key. Without the key, the fields show the defaults and a view adds no key. An error shows at its field, with `aria-invalid` and the count of the card. A level that the parser refuses shows as "(invalid value)" with its error. The (?) buttons open their explainers. The host loses the leading zeros of an IPv4 address (#226) |
| Typed and then cleared (#312) | The user types a value and then clears the field. This occurs in a field of Remote syslog and in the default row of the card Time. The form then adds no key and no empty object, also in the saved document. After + server, the key of the card Time stays |
| Undo paths (#312) | A typed number shows the value of the document after the JSON tab and after Discard. The option "(invalid value)" stays until the form draws again, and a selection of it gives the stored value back |
| Cards of the Status tab (#334) | The DOM of the header, **Gateway**, **Network and MQTT**, **Modbus devices** and **Local I/O** is the DOM before the move. The test compares it with `fixtures/status-cards.json`, for three answers of `GET /api/status` (`STATUS_DOCS` of the test). The banner and the title of the browser tab are also in the fixture |
| Values of the Status tab (#334) | A name, a tag value, a rule mode and the error of a DO show as text. A (?) button that the user clicked keeps the focus and its explainer at the next polls. A (?) button with the keyboard focus keeps it too: this test fails before #334, where a poll drew the button again |
| Status tab at later polls (#334) | The cards, the header, the title, the banner and **Restart into safe mode** follow a changed answer. Examples are a device offline, added or removed, a DO state, a name, safe mode and recovery. An answer that is not 200 changes nothing. An identical answer changes no node: this test fails before #334. A DO button is disabled while its request runs. A pulse DO gives its message, and the message of the next change replaces it. No poll runs during a firmware upload. At 390 px the tab does not scroll to the side |
| Explainer and DO buttons at a poll (#334) | An open explainer follows its (?) button when a poll moves the button, and it closes when a poll removes the button. Two DO requests at the same time keep their two buttons disabled until each answer. A DO button stays busy after its message until the end of the poll after its request, and then shows the state of that poll (#395) |
| Card Security of the connections (#445) | The rows of the MQTT broker, the firmware download and this browser, with the approved text. The mark "256-bit curve" in the cells of the key exchange and of the certificate. "Not connected", "No download since the restart", and "—" for a value that is not known. A connection without TLS gives its warning and a link that opens its card. At 390 px each connection is a block, and the page does not scroll to the side |
| Explainer with a link (#445) | The explainer of the card has the link to the documentation site, and it is a dialog. In a popup, Tab moves the focus from the (?) button to the link. Shift+Tab and Esc give the focus to the (?) button. Tab after the link moves the focus to the next control of the page. The pointer on the link keeps the popup open. In the phone sheet, Tab goes between Close and the link. An explainer without a link stays a tooltip, and Tab leaves it |
| Cards of part 2 of the Status tab (#334) | The DOM of the cards **Firmware**, **microSD card** and **Access point** is the DOM before the move. The test compares it with `fixtures/status-cards-2.json`, for seven pairs of answers of `GET /api/status` and `GET /api/firmware` (`TAB2_DOCS` of the test). The same fixture has the box of a refusal of the pre-flight check and the card **Log**: live, paused, an error and the changed levels |
| Values of part 2 of the Status tab (#334) | The running firmware, the name of the card, the SSID of the access point, a log tag and the reasons of a refusal of the pre-flight check show as text |
| Part 2 of the Status tab at later polls (#334) | The card **Firmware** follows a download that progresses and restarts, the countdown of the trial and its end. The install area is locked during a transfer and during the trial. The upload panel shows an upload while its request runs. A download of the page that the pre-flight check refuses at a later poll shows the box. Its button sends the download again with `force`. A refused restart into the other slot shows the box, and its button sends `force`. The cards **microSD card**, **Access point** and **Restart and reset** follow a format, the access point and safe mode. In the card **Log**, **Reset** and **Reset all** send their requests, and **Resume** adds the lines that waited. The card **Firmware** shows no value before an answer of `GET /api/firmware`: this test fails on the first version of the move |
| Confirmation dialogs (#387) | The DOM of the dialog `#dlg` of each caller of `ask()` is the DOM before the move to Preact nodes. The test compares it with `fixtures/dialogs.json` (`DIALOGS` of the test). The fixture also has the title, the text and the style of OK, the word row and the element with the focus. The values that `esc()` escaped before #387 have the characters `<`, `&` and `"`. A value with an element `img` shows as text. Cancel closes the dialog and sends nothing |
| Contract of the confirmation dialog (#387) | The word `FORMAT` does not depend on the case or on the spaces around it, and Enter in the word field confirms only the correct word. After Enter, the dialog does not open again: this part fails before #387. A second dialog starts with an empty word field and its own OK button. In **Make a type from these tags**, the error of the name shows at the field and the dialog stays open. An input clears the error, and Enter gives the name without the spaces around it. Esc closes the dialog and changes nothing |
| Content of the confirmation dialog (#387) | The content of a dialog is for that dialog only. In **Make a type from these tags**, the typed name stays after an error. The dialog of the next device shows the name of that device and no error. A dialog of the HTTPS certificate without a current certificate has no fact line |
| Load dialogs and chains of dialogs (#387) | In **Load a file…** of the card **Certificates**, Cancel removes the chosen files, the names and the result. Thus the next dialog starts clean. An error of the load keeps the dialog open with its state, and a load without an error closes it. In the chain of Save and restart, the removal of the web password and the web interface off, each dialog shows only its own text. Cancel or Esc in one dialog of the chain sends no save |
| Enter in a word field (#387) | Enter in the word field of the factory reset sends one request, and the dialog does not open again. This test fails before #387 |
| Late answers of a closed dialog (#343, #346, #387) | A late dry run of a closed load dialog of the card **Certificates** does not enable OK of the next dialog. A late final load of a closed load dialog does not close the next dialog. When a load fails during a new pick, OK stays disabled until the gateway examined the new file. The answer of the load of the old file keeps the result of the new pick. These tests fail before #387 |
| No conversion in any card (#333) | A document has a value of a wrong type in each card. The form shows it, and the bar counts no change. After one edit, Save sends the document with only that edit (decision A1) |
| Note of a wrong type (#373) | A stored value of a wrong type shows a note at its field at the draw: the stored type and the action. Thus each wrong value shows at once. A checkbox of such a value is indeterminate. After a check, the error of the field has the text of the note. A typed value and a click remove the note, and the other values stay. This test fails before #373 |
| Note of a wrong type after a check (#373) | After a check, a value of the right type keeps the text of the type error until the next check. A screen reader reads the error of a check first. The note of a password shows no value, and a long text shows its start. In Local I/O, a typed text that is not a number stays a text. A parameter typed back to the stored text gets no note. These tests fail before the code review of #373 |
| Results of a check and the saved document (#428) | While the form has changes, the note of a check stays at its field. When the form or the JSON tab gives the saved document again, the bar closes, also after the Status tab. Then the notes, `aria-invalid`, the count of the card headers and the message go. A note of a wrong type (#373) and the error of the SHA-256 field of the Status tab stay. A later check gives the result of the new document. These tests fail before #428 |
| Focus of a busy button (#376) | The test examines **Find networks**, **Read**, a DO button, OK of a load dialog after an error and **Save and restart**. They keep the focus during their request and after it. A second Enter sends nothing (#290). Esc in the confirmation of **Save and restart** gives the focus back to it. A live region gives the result of **Find networks** and of **Read**. During an upload or a download, the focus is on the lock text of the card **Firmware**. At the end, it is on **Install**. A click with the mouse during the request sends nothing. A busy button looks disabled, and it is enabled again after the answer. This also applies to a refused **Identify** with the time left and to the end of the format of the card. The live region of **Find networks** also gives an error. **Save and restart** keeps the focus after a refused dry run, after OK of its confirmation and after a refused PUT. After a save, it stays busy. Cancel during the action of OK gives no busy state to OK of the next dialog. These tests fail before #376 A focus that the user moved away during a transfer stays where the user put it. |
| Busy Identify and Format the card (#400) | With a slow answer, **Identify** is busy from the click. A second Enter or click sends nothing. A refused answer ends the busy state. A slow start is busy with no idle state until the end of its time, also at a poll. A refused answer while a poll gives a running identification shows its time. **Format the card** is busy during its confirmation. Cancel and Esc end the busy state. It is busy during its request, also after a poll of the status. A click in this time opens no dialog. After the answer 202, it stays busy until a poll gives the state of the format. A refused format while another format runs keeps the busy state until the end of that format. This test fails before #400 |
| Note of a wrong type in Local I/O, lists and tags (#373) | The glitch filter and the pulse of Local I/O show the note. A typed value gives a number, and the other values of the channel stay. After + and x of a list, the note stays at the item with the wrong value. A tag field shows the note in its row, in its details row and in a device type. These tests fail before #373 |
| Note of a wrong type in parameters, checkboxes and checks (#373) | The default of a parameter shows the note, but not when the type of the parameter is not valid. A device with the number 0 for `enabled` is not disabled. The web interface with this value shows no warning. A warning or an error of a check at the same key shows with the note. A text that the user types in a number parameter gets no note, and the check gives its own error. These tests fail before #373, except the test of the typed text |
| Names of repeated controls (#379) | Each x of the device prefix has the number of its level, and it is not a submit button. The levels are a group with the name of the heading. **Replace** and **Remove** of the card **Certificates** have the name of the file. Tab reaches **Remove** of a file in use, it has its reason, and it opens no dialog. The phone list has the same names, and without the saved configuration each **Remove** gives its reason. The controls of a parameter, of a tag row and of its details row have its name, or its number while it has no name. The name field always has the number. The error bar gives the label of the column or the field, not the name with the row. These tests fail before #379 |
| Note and hint of a field (#405) | A control with a note and a hint has `aria-describedby` to the note first and then to the hint. With two notes, only the first note comes before the hint. A control without a hint has only its note. After the note goes, only the hint stays. The notes and the hint that show do not change. These tests fail before #405, and the tests of **Update from MQTT**, **HTTPS** and store & forward examine the same order |
| Announcement of the warnings of Web interface (#409) | The live region of the card is empty at the load, also with a warning that shows. When the user clears **Enabled** with the keyboard, the region has its warning, and the description of #377 stays. When the user sets **HTTPS**, the region is empty, and when the user clears it, the region has its warning. After an edit in the JSON tab, a tab switch or **Discard**, the region is empty and the warnings show. Another field and a check do not change the region. From a stored value of a wrong type, the region is empty after the first click and has the warning after the second click. These tests fail before #409 |
| Summaries and header with a wrong type (#396, #422) | Booleans of a wrong type give "?" in the summaries of the cards **Network**, **Wi-Fi**, **IPv6**, **MQTT**, **Firmware updates**, **Web interface** and **Modbus TCP**. After the "?", the summary gives the stored data of the value on, with its defaults and without empty items (#422). A value off gives the summary of the value off, for example "Off" or "Static · …". A nested boolean of a wrong type keeps its own "?". The header of a closed card gives the number of the notes of a wrong type as warnings. A value of the right type removes the "?" and the count. TLS of a wrong type gives port 1883 in the summary and in the row of the primary broker, and the public root CAs. A device prefix that is not a text shows its note in the group of the levels, as the description of **+ level**, and the header counts it. A check gives one error at the group, with the text of the note. The header gives errors and warnings together, counts a note in a tag row of a closed card, and does not count a note in a field that does not apply. A draw from the JSON tab updates the counts. The form changes no stored value. These tests fail before #396, and the steps of #422 fail before #422 |
| Summaries, headers and bar after the adapter (#333) | The summary of a card follows a typed number, a cleared field and the default of a checkbox without its key. It also follows the name of a device type, and it changes also while the card is open. The lists count only the items with text. Enter and Space on the header of a card keep the focus on its button. The (?) button of the header opens its explainer, not the card. The bar shows the number of changes, "JSON not valid" and "Recovery mode: no change". Save, the tabs and Discard operate correctly with a JSON text that is not valid. An error at `#f-bk`, `#f-sf` or `#f-dev` stays after a new draw of the form, with the count of its card. The error paths of Local I/O change only at the next check |
| Notes of one field (#312) | Two warnings of one field of a component show at the field, and `aria-describedby` names one of them. An error of a list at a static container (`#f-dt`) stays after + and x of the card Time |
| Explainer (#190, #312) | The popup opens 6 px below its (?) button and follows it at a scroll. At a phone width it is a sheet (a dialog on a scrim), focus and hover do not open it, and Close and Esc give the focus back to the button. Tab and Shift+Tab keep the focus on Close of the sheet, also after a tap on its text, and the page does not scroll (#375). After a tap on the text, Esc and a tap on the scrim give the focus back to the button. A popup that a resize makes a sheet also keeps the focus. Tab and Shift+Tab leave a desktop popup. A click pins it. The explainer of a (?) button of the Status tab stays open at the next polls, and the button stays the same element (#334). The text has paragraphs, a grey last line and code |
| Sheet that becomes a popup (#403) | The focus is on **Close** of the sheet. A wider window makes the sheet a popup, and the focus goes to the (?) button, not to the body. The popup stays open. Esc closes it, and the focus stays on the button. The next Tab goes to the next control of the card. The same occurs after a tap on the text of the sheet, which puts the focus on the body. A focus on the (?) button stays there, also after a second change into a sheet and a popup. An explainer of the Status tab keeps the focus on its button at the next polls. These tests fail before #403 |
| Errors at a moved card (#191, #312) | An error from the JSON tab links to its field and opens the card. An error in the closed card Time opens the card; the error of the list has `aria-invalid`, `aria-describedby` and the focus. Two notes of one field show the last one first |
| Wrong type in a moved card (#312) | A stored value of a wrong type stays when the form only shows it, and the bar shows no change. The check marks it at its field. Before #312, the form converted the value |
| + and x of the card Time (#312) | After + server or x, no error mark of the last check stays in the form, as on `main`, and the typed values of the other cards stay |
| Card Time (#312) | A row for each SNTP server, with its label, number and limit of 127 bytes. **+ server** adds an empty row with the focus, up to 3 servers. x removes a row, and the x of the last row is disabled. Without the key, one empty row shows the default `pool.ntp.org`, and a view adds no key. An empty server shows its error at its row, and an error of the list at the list (#191). The (?) button opens its explainer (#190). An IPv4 server loses its leading zeros (#226) |
| Fixtures | The names of the devices and of the PEM files in the answers of the mock agree with the full configuration |

Each test also fails when the page writes an error to the console or has an error that it does not catch. It also fails when the page sends a request to a route that the mock does not know.

The tests find a control with the attributes of the page: `data-p` (the key), `data-perr` (a control or a group of controls of one key, for example a cell of a table), and `data-dpar` with `data-pn` (a device parameter). The lists of `local_io` are tables with a row for each channel. Thus an item of `run_hours`, `rules`, `fast_counters` or `buzzer.alarms` has the control of its channel.

### Mock of the REST API

The tests use a mock of the REST API on the host (`idf/test/web/mock_api.mjs`), not the gateway in QEMU. This is the decision of #310:

- The tests run in the CI job `webui` on `ubuntu-24.04`, in some seconds. A test in QEMU needs a boot of the gateway for each state of the page.
- The mock can give each state of the page in each test: a stored document, an error of the validation and a warning.
- The E2E image (`ghcr.io/tmijail/gw-e2e`) has no Node.js and no Chromium.

These measures keep the mock in agreement with the firmware:

- `GET /api/config` and `PUT /api/config` run `cfg_api` of the host build (`idf/test/host/cfg_api.c`). It uses the validation, the warnings, the split of the secrets and the export of `gw_core`. Thus the messages and the JSON paths of the errors are the messages and the paths of the firmware.
- The writes (for example `POST /api/restart` or `POST /api/do`) get the status and the body of `writes` in `idf/test/web/fixtures/api.json` (#320). The mock copies the values of the request into the answers of `/api/time`, `/api/do`, `/api/modbus/read` and `/api/log/level`. A route that the mock does not know gets `404`, and the test fails.
- The answers of `PUT /api/config` have the status and the keys of `writes`, with the warnings or the error of `cfg_api`. When `cfg_api` gives other keys than the fixture, the mock stops with an error.
- The other answers come from `idf/test/web/fixtures/api.json` too. The E2E compares each answer with the answer of the gateway in QEMU (refer to [web](e2e-scenarios.md#web)). For a write, the status must be the same, and the keys and the JSON types must agree in the two directions. A write that restarts the gateway or erases data gets its comparison in the scenario that sends it already (`reset`, `time`, `main`). `WEBUI_WRITES` in `idf/tools/e2e/e2e.py` gives the scenario of each write. The answer of `POST /api/card/format?confirm=1` has no comparison, because QEMU has no microSD card.
- `cfg_api probe` makes sure that `fixtures/config-full.json` has each key that the parser accepts. It adds each string of `gw_config.c` to each object of the document, and it finds the keys that the parser does not refuse as unknown. The CTest test `check_webui_fixture` runs it.

The mock does not examine the PEM files that the document names (`gw_pem_check_config()` is in `gw_storage`, not in `gw_core`). It also does not examine the authentication and the size of a body. The E2E scenario `web` examines these items on the gateway.

## Install tool unit test

The install tool of the documentation site is in `docs/flash/` (#219). Refer to [Flash the firmware from the browser](../how-to/flash-the-firmware-from-the-browser.md). `idf/test/web/test_flash_tool.mjs` imports its modules without the DOM, and tests them with `node --test`:

- `access.js`: the parser of the answer of the command `access`, with the texts of `gw_access_format()`. The test adds the prompt, CR LF, colors and log lines around the answer. It also examines the refusal of an unknown version and of a broken answer.
- `reader.js`: the reader of the board, with a fake clock. "No answer" after 5 s without the start log of this firmware, and at once in the download mode. A wait of up to 30 s with the start log. A late answer, a read again after a restart, and the asks in each state.
- `releases.js`: the list of the releases (only the tags `v0.<minor>.<patch>`, the newest first by number), the checks of the manifest, the value of the fetch option `integrity`, and the notes about the version.
- `md5.js`: the MD5 that esptool-js uses to examine a written part, against `node:crypto`.

The test does not use Web Serial, esptool-js or a board. For a check of the page in a browser, refer to [Build the documentation site](../how-to/build-the-documentation-site.md#examine-the-install-tool).

## CI

`.github/workflows/ci.yml` runs on each push and pull request. The jobs `firmware`, `analyzer`, `e2e-build`, `e2e` and `e2e-poison` run in the `espressif/idf:v6.1` image, pinned by digest. The other jobs run directly on `ubuntu-24.04`.

The ESP-IDF image and the E2E image have no Node.js (#311). The reusable workflow `webui-page.yml` makes the web UI page with Vite on the runner, one time for each run, and publishes the artifact `webui-page`. The jobs `firmware`, `analyzer`, `e2e-build`, `e2e-poison` and `webui`, the job `firmware` of `codeql.yml` and `release.yml` use it. A build job sets `GW_WEB_PAGE`, and `check_page.py` in the build refuses a page that does not agree with the sources (refer to [Build configuration](build-configuration.md#two-ways-to-get-the-page-into-the-firmware)).

| Job | What it does |
|---|---|
| `host-tests` | Builds the host tests with `-O2` and runs them. Decodes the `spb_dump` payloads (`spb_decode.py --check`). Runs `test_spb_decode.py`, `test_harness.py`, `test_make_manifest.py`, `test_site_releases.py`, the linters, the unit test of the web UI, the unit test of the install tool and `test_check_page.py` (#311) |
| `webui-page` | `webui-page.yml` (#311): makes the web UI page with Vite, or takes it from the cache. Runs `check_page.py` on it and publishes the artifact `webui-page` |
| `webui` | Builds `cfg_api` of the host tests. Installs Playwright and its Chromium, and runs the browser tests of the web UI (#310) on the page of the artifact `webui-page`. `actions/cache` keeps the browser, with a key from `idf/test/web/package-lock.json`. The job runs at the same time as the other jobs |
| `host-tests-sanitizers` | Builds the host tests with `-DGW_SANITIZE=ON` and runs them. Decodes the payloads of the sanitized `spb_dump` |
| `fuzz` | Installs `clang-18` and `libclang-rt-18-dev`, builds `idf/test/fuzz` and runs each target for 60 s, 4 at a time (`run_fuzz.sh`). The start is the corpus of the weekly job (from `actions/cache`, read only) and the seeds. A finding stops the job, and the artifact `fuzz-findings` has the input and the logs. The job runs at the same time as the other jobs |
| `clang-tidy` | Installs `clang-18` and `clang-tidy-18`. Makes sure that each `NOLINT` comment names its check and gives a reason. Configures the host build with clang and runs `run-clang-tidy-18` on `gw_core` and the host tests. A result stops the job |
| `firmware` | Runs `idf.py set-target esp32s3 build`. Fails on a `warning:`. Runs `make_manifest.py` on the build (#279), and fails when the script refuses the build. Publishes the binaries, the release files of the build, the `idf.py size` output and `stack.txt` |
| `analyzer` | Runs `idf.py -B build-analyzer -D GW_ANALYZER=ON set-target esp32s3 build`: the own components with `-fanalyzer` (#230). Fails on a result of the analyzer or on a `warning:`, and gives the results in `components/gw_*` and `main`. The job runs at the same time as the other jobs. Refer to [Static analyzer](#static-analyzer) |
| `e2e-plan` | Reads `CI_GROUPS` from `idf/tools/e2e/scenarios.py`, and gives the matrix of the two next jobs |
| `e2e-build` | One job for each variant (`default`, `psram`, `secure`). Runs `run_e2e.sh` with `E2E_STAGE`, and publishes the images. The `secure` job builds the secure build and the board build `build-qemu-psram`, because the group `nvs-ota` starts on the board build. Only the `secure` job makes a throwaway signing key. GitHub keeps the images for 1 day, because the images of the `secure` job contain the signing key of the run |
| `e2e` | One job for each group of `CI_GROUPS` (5 PSRAM groups, 1 default group and 2 secure groups). Runs `run_e2e.sh --only <group> --no-skip` with `E2E_PREBUILT`. With `--no-skip`, a scenario that shows `[SKIP]` is a failed check. Publishes the logs, the payloads, `results.json`, `qemu-exits.txt` and the `fault-*.txt` dumps |
| `e2e-summary` | Writes one table of all the groups. Fails when a group has no `results.json` or a failed check, or ran other scenarios than its `--only` list. Fails when a group skipped a scenario (`skipped` in `results.json`, #261). Fails when a scenario of a full run ran in no group or in two groups. Also fails when the groups of one variant repeated more scenarios than `MAX_RETRIES` (2) |
| `e2e-poison` | Two jobs: `E2E_POISON=1 run_e2e.sh --no-skip` with `--only ota-fw1` in the PSRAM variant, and with `--only ota-park,ota-trial` without PSRAM, on the build with full heap poisoning (#104). Refer to [Heap poisoning](e2e-harness.md#heap-poisoning) |

`.github/workflows/fuzz-weekly.yml` runs one time each week (Monday 02:17 UTC) and on request (#226). It runs each fuzz target for 20 min, 4 at a time, from the corpus of the previous week. Then it keeps only the inputs that add coverage (`FUZZ_MERGE=1`, `-merge=1` of libFuzzer). It saves the corpus in `actions/cache` (also after a finding) for the next week and for the `fuzz` job, and publishes it as the artifact `fuzz-corpus` (kept 90 days). A finding stops the job, and the artifact `fuzz-weekly-findings` has the input and the logs.

`.github/workflows/codeql.yml` runs CodeQL on the host build (job `host`) and on the firmware build (job `firmware`), on each push to `main`, on each pull request and one time each week (Wednesday 03:41 UTC). Only its two jobs have the permission `security-events: write`. Refer to [Code scanning with CodeQL](#code-scanning-with-codeql).

`.github/workflows/docs.yml` builds the documentation site with Zensical `--strict` on each push and pull request (job `docs`). A link to a page or an anchor that does not exist stops the job. On a push to `main`, the job `docs-deploy` publishes the site to GitHub Pages. Only that job has the permissions `pages: write` and `id-token: write`. Refer to [Build the documentation site](../how-to/build-the-documentation-site.md).

`.github/workflows/release.yml` makes a release of the firmware (#279). It starts on a push of a tag `v0.<minor>.<patch>`, and on request as a dry run. The job `build` does the build for the board with `GW_RELEASE=ON` and runs `make_manifest.py`. For a tag, the job `publish` makes the GitHub pre-release. Only that job has the permission `contents: write`. Refer to [The release workflow](release-manifest.md#the-release-workflow).

The GitHub containers do not permit `unshare`. Thus each `e2e` job runs on the loopback interface of its container.

The `e2e` and `e2e-poison` jobs run in the E2E image `ghcr.io/tmijail/gw-e2e`, pinned by digest (#253). The image is `idf/tools/e2e/Dockerfile`: the pinned ESP-IDF image plus mosquitto, libslirp0, QEMU and the venv of the harness. Thus these jobs install nothing at run time. `.github/workflows/e2e-image.yml` builds and publishes the image when the Dockerfile or `idf/tools/e2e/requirements.txt` changes, and on request. Its job summary gives the digest to pin in `ci.yml`.

The jobs that install Ubuntu packages (`fuzz`, `clang-tidy` and `fuzz-weekly.yml`) use `idf/tools/ci/apt_install.sh`. It does not use a mirror for a package that the runner image has already. For the other packages, it tries the Azure mirror of the GitHub runners first and then the Ubuntu archive, each with retries and a timeout of 30 s. Each `apt-get` command has a time limit, because a mirror can send data too slowly for the timeout. When the limit stops a command, the script tries the next mirror. The step that runs the script has a time limit too.

The workflows pin each action to a commit hash, with the tag in a comment (#229). All the actions run on Node 24 (#235):

| Action | Version |
|---|---|
| `actions/checkout` | v7.0.1 |
| `actions/cache` | v6.1.0 |
| `actions/upload-artifact` | v7.0.2 |
| `actions/download-artifact` | v8.0.2 |
| `actions/upload-pages-artifact` | v5.0.0 |
| `actions/deploy-pages` | v5.0.1 |
| `actions/setup-node` | v6.5.0 |
| `github/codeql-action` (`init`, `analyze`, `upload-sarif`) | v4.39.3 |

### The E2E groups

Each group has its own job, and the groups run at the same time (#121, #135, #233, #261). The groups of a variant are exactly one full run of that variant.

| Variant | Group | `--only` |
|---|---|---|
| PSRAM | `ota-fw1-web` | `ota-fw1-web,nopsram` |
| PSRAM | `ota-fw1-ncmd` | `ota-fw1-ncmd,reset,slow` |
| PSRAM | `main` | `main,https,time` |
| PSRAM | `sf-tls` | `sf,tls,mqtt5,network,failover` |
| PSRAM | `other` | `failsafe,web,phost` |
| Default | `ota-trial` | `ota-park,ota-wiring,ota-trial` |
| Secure | `nvs-ota` | `nvs-ota` |
| Secure | `nvs-signed` | `nvs-boot,signed` |

- The longest group sets the duration of the E2E jobs. `FW-1 OTA by web upload` is the longest scenario, because it has two web uploads of 1 MB with PSRAM.
- The check "6. payloads decode" of each run needs at least one payload. `nopsram` and the #97 integration have no MQTT observer, so each is in a group with a scenario that has one.
- The harness makes some checks one time per run, after the scenarios (refer to [Checks of each run](e2e-scenarios.md#checks-of-each-run)). Thus each group adds these checks. The total line of `e2e-summary` also gives the count as in one full run.
- `test_harness.py` (`CiGroups`) checks that the groups of each variant are one full run, and that each scenario is in one variant and in one group. It checks that no group is empty, and that each group has a scenario with an observer. It checks that a group has only scenarios of its variant, and no scenario that the harness skips in that variant.
- `test_harness.py` (`CiGroups`) also checks the summary. A group that skipped a scenario is a problem, and that scenario does not count as a scenario that ran.
- `test_harness.py` (`SecureVariant`) checks that the harness skips a scenario of the secure variant on another build. It checks that the harness signs a test image only with a signing key, and that a board build never uses an `-unsigned.bin` file. It checks that the arguments agree with the `sdkconfig` of the build.
- If the `psram` jobs are too long, you can set `E2E_TCG_THREAD=multi` in the `e2e` job. Then the OTA scenarios are faster, but QEMU deaths occur, and the harness retries them.

### The caches of the CI

- The jobs `firmware`, `analyzer`, `e2e-build` and `e2e-poison` use ccache (`IDF_CCACHE_ENABLE=1`). `actions/cache` keeps its directory, with one key for each job and variant.
- The job `firmware` of `codeql.yml` reads the cache of the job `firmware` of `ci.yml` (`actions/cache/restore`). It does not save a cache.
- The CI builds in the same directory path in each run. A local build gets the most hits from the cache when it also uses one path.
- `CCACHE_COMPILERCHECK=content` is necessary. Each configuration writes a new `-specs` file into the build directory, so the default check (`mtime`) finds no entry.
- ccache gives the compiler messages again at a hit. Thus the check for 0 warnings of the `firmware` job stays valid.
- The C files of the own components (`gw_*`, `main`) compile without ccache (#227). At a hit, ccache 4.9 does not give the `.ci` file of `-fcallgraph-info` again.
- The `e2e` and `e2e-poison` jobs need no cache for QEMU and the venv of the harness: the E2E image contains them.
- The job `webui-page` keeps the web UI page in `actions/cache` (#311). The key is the hash of `www/index.html`, the files in the subfolders of `www/`, and `package.json`, `package-lock.json` and `build_page.mjs` of `idf/tools/web`. This set includes all the inputs of the page. With a hit, the job does not install Node.js and does not run Vite. With a miss, `actions/setup-node` keeps the npm cache with a key from the lock file. `check_page.py` also examines a page from the cache.
- `release.yml` uses no cache for the page: the release makes its page from the tag.
