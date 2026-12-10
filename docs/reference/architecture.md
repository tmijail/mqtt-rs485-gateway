# The architecture of the firmware

This document gives the structure of the firmware: the components, the tasks, the ownership rules and the memory budget (REL-2). For the reasons of the design, refer to [Why the firmware has this architecture](../explanation/architecture.md).

> **Warning: Do not use this document as verified data for the board.** The firmware has never run on the board (#1, #18). The W5500, the RS485 hardware mode of the UART, the TCA9554, the GPIO DIs and the LED are compile-only. The octal PSRAM ran only on the QEMU model. The stack and memory values come from the firmware in QEMU.

## The components

The components are in [`idf/components/`](https://github.com/tmijail/mqtt-rs485-gateway/tree/main/idf/components/). `gw_core` holds all the logic that the host tests examine. The other components are thin adapters around it, on ESP-IDF.

| Component | Function | Uses IDF |
|---|---|---|
| `gw_core` | Pure C logic with no IDF. Refer to [The modules of `gw_core`](#the-modules-of-gw_core) | No. Only [`port/gw_port_esp.c`](https://github.com/tmijail/mqtt-rs485-gateway/blob/main/idf/components/gw_core/port/gw_port_esp.c) uses IDF. The host tests use [`port/gw_port_posix.c`](https://github.com/tmijail/mqtt-rs485-gateway/blob/main/idf/components/gw_core/port/gw_port_posix.c) |
| `nanopb` | The vendored nanopb 0.4.9.1 runtime (Zlib license) | No |
| `gw_rs485` | UART1 in `UART_MODE_RS485_HALF_DUPLEX` (RTS = GPIO21), as an `mb_transport_t`. Before that, the first step of `app_main` sets the DE pin to its inactive level in each mode (`gw_rs485_de_off`, #287). The bootloader already did this (#300), but an older bootloader did not | Yes |
| `gw_bus` | The task that is the **only owner of the RS485 bus**: the polling, the DCMD writes, the Modbus TCP requests and the test reads (MB-16) | Yes |
| `gw_edge` | The Sparkplug task: the esp-mqtt client (TLS, MQTT 5, broker list), bdSeq, the Will, the backoff, the primary host, store & forward, the time limit of each publish, and the `gw_node` engine | Yes |
| `gw_net` | The W5500 on SPI (openeth in QEMU). The optional Wi-Fi STA, as the primary interface or as a backup (NET-4). DHCP or a static IP address for each interface. The optional IPv6, with SLAAC and a static address (NET-7). The default route from `gw_netsel`. SNTP with 1 to 3 servers (#201). The scan of the Wi-Fi networks for the web UI, also with `network.wifi` off (#208). The Wi-Fi driver at each boot, as the entropy source of the RNG (#267) | Yes |
| `gw_bsp` | **The declarative description of the board** ([`gw_bsp.c`](https://github.com/tmijail/mqtt-rs485-gateway/blob/main/idf/components/gw_bsp/gw_bsp.c)): all the pins, the I²C address of the expander and the active levels (DI, DO, RS485 DE, I²C, LED and its color order, buzzer, W5500, microSD). The drivers read it and contain no board data. The RS485 DE pin and its polarity are macros in [`gw_bsp_pins.h`](https://github.com/tmijail/mqtt-rs485-gateway/blob/main/idf/components/gw_bsp/include/gw_bsp_pins.h), because the bootloader also reads them (#300). The RTC address is `GW_PCF85063_ADDR` in [`gw_rtc.h`](https://github.com/tmijail/mqtt-rs485-gateway/blob/main/idf/components/gw_core/include/gw_rtc.h). Refer to [Board data to verify](board-data-to-verify.md) | Yes (types) |
| `gw_board` | The temperature of the chip (`gw_temp.c`, #212; no value in QEMU). The 8 DIs, sampled at 1 kHz, with an inversion and a debounce for each DI (#211) and pulse counters (IO-4, in NVS). Up to 4 DIs are fast counters on a PCNT unit (#218). The 8 DOs on the TCA9554, with the `local_io` task. The WS2812 status LED. The buzzer on GPIO46 (IO-6, LEDC). The BOOT button | Yes |
| `gw_storage` | The configuration from LittleFS, or the embedded configuration when the file is missing. The atomic write of a new configuration. The secrets in encrypted NVS (CFG-7). The network of the last valid configuration, for recovery mode. The factory reset and the commissioning flag (CFG-5). The microSD card of the store & forward spill (`gw_sfcard.c`, #31). The core dump in flash: its state, summary, read and erase (`gw_coredump.c`, #132). The allocation functions of the PSRAM | Yes |
| `gw_web` | The HTTPS server, with a certificate of the gateway, and a redirect from HTTP (#64). On the HTTP port, the redirects and the guide page of the captive portal for the clients of the access point (#274). The card **Certificates** loads the certificate of the plant, or makes a new self-signed certificate (#205). It also loads, replaces and removes the PEM files (#221). The embedded web UI (CFG-3), the JSON REST API (CFG-4), Basic auth with a limit of the attempts, mDNS and `_https._tcp` (NET-6) | Yes |
| `gw_tls` | The check of the TLS key exchange groups of `gw_tlsgroups` against the mbedTLS build, at each boot (#441). The record of the last handshake of each TLS connection, with two linker wraps (#445). Refer to [TLS key exchange](tls-key-exchange.md) | Yes |
| `gw_ap` | The Wi-Fi access point for commissioning (NET-5), separate from `gw_net`. While it runs, the DNS server of its captive portal (`gw_apdns.c`, #274). Refer to [The access point](access-point.md). The QEMU build has a simulated access point with the same life and no radio | Yes |
| `gw_fw` | The firmware updates (FW-1): the HTTPS download (`esp_https_ota`) or the upload through the web UI, the pre-flight check, the verification, the self-check of the new image, the rollback (`CONFIG_BOOTLOADER_APP_ROLLBACK_ENABLE`), the boot-loop counter, safe mode and the other-slot button (#144). Refer to [Firmware updates](firmware-updates.md) | Yes |
| `gw_log` | The remote syslog (REL-4). A hook on `esp_log_set_vprintf` copies each line to a bounded ring, and a task sends the lines over UDP. The same hook keeps the last lines for the live log of the web UI, from the boot (#200). It sets the log level of a tag at run time (#199) | Yes |
| `gw_mbtcp` | The Modbus TCP gateway (MB-15). A TCP server sends each MBAP request to the bus task and returns the response of the RTU slave. The local unit (`modbus_tcp.local_unit_id`, #216) reads `gw_tagdb`, and its DO writes go to the `local_io` task. Only with `modbus_tcp.enabled` | Yes |
| `gw_shell` | The `esp_console` shell on the USB-Serial-JTAG of the chip (the USB-C connector; UART0 in the QEMU build): `status`, `devices`, `config [show\|load\|check]`, `restart [safe]`, `factory-reset`, `rebirth`, `mbread`, `card`, `ping`, `ap`, `coredump [dump\|erase]`, `identify`, `log`. The commands that change something need `CONFIG_GW_SHELL_WRITE_COMMANDS` (default `y`). The QEMU build also has the emulator commands `di`, `pcnt`, `expander`, `validation`, `resetcut`, `storm`, `pubfail`, `boot`, `claimsim`, `apsim` and `panic`. The responses are atomic relative to the log | Yes |
| `main` | `app_main`: loads the configuration and connects the components. The modes are normal, recovery (configuration rejected), commissioning (after a factory reset) and fault (no PSRAM) | Yes |

The second-stage bootloader has one component of the project: [`idf/bootloader_components/gw_boot_de`](https://github.com/tmijail/mqtt-rs485-gateway/tree/main/idf/bootloader_components/gw_boot_de/) (#300). Its hook `bootloader_before_init` sets the RS485 DE pin to its inactive level with register writes, before the bootloader initializes the chip. Its hook `bootloader_after_init` writes a line to the console: `gw_boot: DE GPIO21 set low before the init of the bootloader`. The line also gives the output enable bit and the output bit of the pin after the init. It reads the pin and its polarity from `gw_bsp_pins.h` of `gw_bsp`. That header has no IDF include, because the bootloader has no drivers. An OTA update does not change the bootloader. Refer to [Known limitations](known-limitations.md#modbus-mb-6-mb-15).

### The modules of `gw_core`

The source is in [`idf/components/gw_core/src/`](https://github.com/tmijail/mqtt-rs485-gateway/tree/main/idf/components/gw_core/src/), and the host tests are in [`idf/test/host/`](https://github.com/tmijail/mqtt-rs485-gateway/tree/main/idf/test/host/).

| Area | Module | Function |
|---|---|---|
| Modbus | `mb_rtu` | The CRC and the FC01–06, FC15 and FC16 frames |
| | `mb_master` | The transactions, t3.5, the timeout and the retries |
| | `gw_mbap` | The Modbus TCP ↔ RTU frames of the TCP gateway (MB-15) |
| | `gw_mblocal` | The local unit of the Modbus TCP server: the DIs, the DOs, the pulse counters (#216) and the run hours (#234) as Modbus data |
| | `gw_mbdiag` | The request and the answer of the Modbus test read (`POST /api/modbus/read`, #182) |
| Polling and data | `gw_plan` | The block reads |
| | `gw_poll` | The polling, the offline state and the writes |
| | `gw_conv` | The types (up to 64 bits, `string` and register bits), the scale, the byte order and the Sparkplug datatype |
| | `gw_rbe` | Report by exception and the deadband |
| | `gw_devstate`, `gw_backoff` | The state of a device, and the backoff |
| | `gw_tagdb` | The shared process image |
| Sparkplug | `spb`, `sparkplug_b.pb` | The Sparkplug codec, with nanopb |
| | `gw_node` | The Edge Node engine: births, deaths, seq, aliases, NCMD and DCMD, and rebirth |
| | `gw_phost` | The Sparkplug 3.0 STATE of the primary host (SPB-13) |
| | `gw_brokersel` | The broker list, with failover and the return to the primary broker (MQTT-6) |
| | `gw_sf`, `gw_sfspill`, `gw_sfcfg` | The store & forward ring (SPB-14). The policy of the spill to the microSD card: a ring of self-checking 4 KB blocks with a superblock and its boot recovery (#31, #124). The configuration hash of the spill (#145) |
| | `gw_cardfmt` | The state of the microSD card and of its format (#139, #137) |
| | `gw_utf8` | The UTF-8 checks of the text in MQTT topics and Sparkplug strings (#162) |
| Local I/O | `gw_dout` | The boot sequence of the TCA9554 and the I/O polarity |
| | `gw_debounce` | A debounce and an inversion for each DI (#211) |
| | `gw_localio` | The DO policy without a network: the safe state at restart and without MQTT (IO-3), the local DI→DO rules (IO-7) and the pulse DOs (#210). It counts the run hours (#217), and decides when to save the pulse counters and the run hours (IO-4) |
| | `gw_iocmd` | The body of `POST /api/do` (#204) |
| | `gw_buzz` | The buzzer patterns, and the alarms with their delay and priority (IO-6) |
| | `gw_ident` | The time and the pattern of Identify, on the LED and the buzzer (#207) |
| | `gw_button` | The gestures of the BOOT button (CFG-5, NET-5) |
| Configuration | `gw_config` | The parser and the validation of the configuration JSON (`docs/SPEC.md` §6) |
| | `gw_cfglint` | The warnings of the validation: the name checks for UMH Core and other UNS hosts (#169), and two devices on one unit (#289) |
| | `gw_cfgdoc` | The configuration document, with the secrets kept separately: the masked export, the import and the migration. Also a reader for JSON that you paste in the console (CFG-4, CFG-6, CFG-7) |
| | `gw_cfgschema`, `gw_lkgnet` | The "since" schema of the configuration, and the recovery network in a format that accepts new fields (#144) |
| | `gw_cfgprev` | The configuration from before an update: its record, the capture, the restore decision of a downgrade, and the JSON paths that are different (#146) |
| | `gw_freset` | The sequence of the factory reset, the steps that a boot does after a power cut, and the source of the configuration at boot (CFG-5, #266) |
| | `gw_certs` | The rules of the certificate files: the limits of the PEM files, the files that the saved configuration names, the plan of a load, the key block of a PEM text, and the hostname in the SANs of the web certificate (#205, #221) |
| Security and access | `gw_auth` | SHA-256, HMAC, PBKDF2 and Basic auth for the web UI (CFG-3) |
| | `gw_authlimit` | A limit of the web login attempts for each address (#64) |
| | `gw_claim` | The claim window for the first web password, and the rule of the access point (CFG-8, #120) |
| | `gw_wpa` | SHA-1, PBKDF2-HMAC-SHA1, the PMK of the access point (the WPA2 key from the web password) and the rule of a WPA2 passphrase (NET-5, #187) |
| | `gw_aplife` | The life of the access point: the stop on request, after the idle time and at the maximum time, and the end of the open period at a claim (NET-5, #187) |
| | `gw_captive` | The captive portal of the access point (NET-5, #274): the DNS answer, the probe paths, the Host rule of the HTTP port and the template of the guide page |
| | `gw_tlsinfo` | The card **Security of the connections** (#445). The names: the TLS version, the group of a PSA key, the key and the signature algorithm of a certificate, and the mark of a 256-bit curve. The record of the handshakes of a connection (`gw_tlsrec_*`) and the table of the HTTPS sessions (`gw_tlssess_*`) |
| | `gw_tlsgroups` | The key exchange groups of TLS: the list of the MQTT and OTA clients and the list of the HTTPS server, with P-384 first (#441). Refer to [TLS key exchange](tls-key-exchange.md) |
| | `gw_rng` | The entropy sources of the random values: the SAR ADC source during the early boot, then the radio, and the order of the boot (#267). Refer to [Commissioning and secrets](commissioning-and-secrets.md#the-random-values) |
| Network and time | `gw_netsel` | The active interface, Ethernet or Wi-Fi (NET-4), and the "no service" state of an interface (#57) |
| | `gw_wifiown` | The users of the Wi-Fi driver (the station, the access point, a scan and the radio as the entropy source), and what the driver must do when a user starts or stops (#208, #267) |
| | `gw_rtc` | The PCF85063 registers ↔ UTC, with the BCD values and the OS bit (TIME-2) |
| | `gw_clock` | The sources of the clock, when the clock is valid, the time from the browser and the hints for the operator (TIME-1, #160) |
| Log and diagnostics | `gw_syslog` | The conversion of log lines to RFC 5424, and a bounded ring (REL-4) |
| | `gw_logring` | The ring of the live log, the tag of a log line, the table of the log levels and the request that changes a level (#199, #200) |
| | `gw_cdump` | The state and the summary of the core dump, and the copy of `coredump dump` with its size, number of lines and SHA-256 (REL-1, #132, #293) |
| Firmware update | `gw_ota` | The trial of a new image (self-check, expected mode), the pre-flight check of an image, the update URLs and the progress (FW-1, #144) |
| | `gw_bootloop`, `gw_fwlast` | The boot-loop counter, and the record of the last update (#144) |
| | `gw_nvsraw` | NVS, encrypted or not encrypted, read from its raw pages (#67) |

### Managed components

Each `idf_component.yml` pins the version with `==`, and `dependencies.lock` has the hash.

- `espressif/mqtt` 1.1.0
- `espressif/w5500` 2.0.1
- `espressif/cjson` 1.7.19~2
- `espressif/led_strip` 3.1.1
- `joltwallet/littlefs` 1.23.1
- `espressif/mdns` 1.14.1

Two components come from third parties: nanopb (a copy in the repository) and `joltwallet/littlefs`. The project does not use the `livekit/nanopb` registry package, because that package has an ABI defect. The project does not use `espressif/esp_io_expander_tca9554` either. That component loads the latch with 0xFF, which is OFF with active-low DOs. But the host tests cannot examine its sequence or its polarity, so `gw_dout` drives the TCA9554.

A change of `littlefs` or of ESP-IDF can change a stored format. Such a change must pass the downgrade test (#148). Refer to [Firmware updates](firmware-updates.md).

### The web UI

The web UI page is one HTML file with ES modules, in [`idf/components/gw_web/www/`](https://github.com/tmijail/mqtt-rs485-gateway/tree/main/idf/components/gw_web/www/) (#311). The build bundles the modules into one inline script of the page. Refer to [Build configuration](build-configuration.md#the-page-of-the-web-ui).

| Module (`www/js/`) | Function |
|---|---|
| `core.js` | The shared state (`cfg`, `tab`), the value lists of `gw_config.c` and the REST client `api()` |
| `help.js` | The behaviour of the one explainer (#190): hover, focus, click, Esc, the phone sheet and the position. The phone sheet is a modal dialog (#375): Tab and Shift+Tab stay in it, and Esc and a tap on the scrim give the focus back to the (?) button. A wider window can make the sheet a popup. Then the focus goes to the (?) button, also from the body after a tap on the text (#403). An explainer can have links (#445). In a popup, Tab on the (?) button goes to the first link. Tab after the last link goes to the next control of the page. In the sheet, Tab goes between Close and the links |
| `helptext.js` | The texts of the explainers (`HELP`). It imports nothing. `[text](https://…)` in a text is a link (#445) |
| `dialog.jsx` | The one `<dialog>` of the confirmations (#192, #193). `ask()` takes the content as Preact nodes (#387) |
| `cards.js` | The cards of the Configuration tab that open and close (#222), the count of the errors and of the notes of a wrong type of a card (#396), and the summaries |
| `tags.js` | The listeners of the device and type cards, and `revealField()`: it opens the details row of a tag or the panel **More device settings** of a field with an error (#191) |
| `tags.jsx` | The tag table of a device and of a device type as a Preact component (#189, #332): the details row, the fields that apply to the type of the tag, the placeholders of **Write min** and **Write max**, the bits of **Bit width**, and the shade of a table that scrolls |
| `localio.jsx` | The card **Local I/O** as Preact components (#331): the digital inputs, the digital outputs with their local rules, and the buzzer. At each change, it writes the keys of the tables from the document of the last draw of the form and the controls |
| `types.js` | The helpers of the device types (#213) and of the template parameters (#276): the names of the types and the checks of a new name |
| `devices.jsx` | The card **Devices and tags** as Preact components (#332): the fields of a device, the field **Device type** (#213), the panel **More device settings** (#197), the topics of a device (#170), the parameters of a device (#276) and its tag table |
| `mbread.jsx` | The card **Modbus test read** (#182) as a Preact component |
| `types.jsx` | The card **Device types** (#213) with the template parameters (#276) as Preact components (#332), and the open state of each type row (`dtApply()`) |
| `network.jsx` | The confirmation before the web interface goes off |
| `store.js` | The store of the Preact components (#312), with `@preact/signals`. It has a signal for each key that a component shows, the notes of the last check (#191, #290) and the open explainer (#190). `rule()` holds the rules of the form for each kind of control. It also has the path access `get()` and `set()`, the mounts of the components (`owned()`) and `inv191()` |
| `ui.jsx` | The Preact components `Control` and `Field`, `Select` (a select with the option "(invalid value)"), `Noted` (a control with its notes, #353), `Qi` (the (?) button) and `Explainer` (the one popup of the explainers). It also has `RowHead`, the header of a device row and of a type row, and the open state of these rows (#332) |
| `lists.jsx` | The lists and groups as Preact components (#329). The card **Time** and the allowed clients of **Modbus TCP** use one list of strings. The module also has the backup brokers of **MQTT**, the device prefix of **Sparkplug** and store & forward |
| `syslog.jsx` | The card **Remote syslog** as Preact components |
| `fieldcards.jsx` | The cards with fields only as Preact components (#328). These are **Gateway**, **Network (Ethernet)**, **Wi-Fi** with the list of the near networks (#208), **IPv6**, **Sparkplug** and **Firmware updates**. **Web interface**, **RS485** and the fields of **MQTT** and **Modbus TCP** are also there. The lists of these cards are in `lists.jsx`, and the file fields are in `files.jsx` |
| `form.js` | The Configuration form (`renderForms`), the agreement of the form and the JSON tab, and the tabs |
| `save.jsx` | The web password (#194), the errors and warnings at their fields (#191, #290), **Save and restart**, **Discard** and the load of the configuration |
| `status.jsx` | The Status tab and the poll of `GET /api/status`. The header, **Gateway**, **Network and MQTT**, **Modbus devices** and **Local I/O** are Preact components (#334) |
| `security.jsx` | The card **Security of the connections** (#445) as a Preact component. It reads `stat` of `status.jsx` and sends no request of its own |
| `firmware.jsx` | The card **Firmware** (#215), with the box of a refusal of the pre-flight check (#192) |
| `maintenance.jsx` | The microSD card, the access point, **Identify** and the card **Restart and reset** |
| `log.jsx` | The card **Log** (#199, #200) |
| `actions.jsx` | The buttons and the listeners of the Configuration tab: the bar, Export and Import, the devices, the types and the tags |
| `ip4.js` | The IPv4 normalization of the fields (#226) |
| `files.jsx` | The file fields of **MQTT** and **Firmware updates** (`FileField`) and the card **Certificates** with its dialogs (#205, #221, #330). It also has the signals of the PEM files and of the HTTPS certificate |
| `main.js` | The entry point: it calls the `init()` of each module, then loads the page |

The rules of the modules:

- `core.js` imports nothing. The other modules change `cfg` and `tab` only with `setCfg()` and `setTab()`, because a module cannot assign an imported binding.
- A module puts its listeners in its `init()`. `main.js` calls the `init()` functions in the sequence of the page before #311. Thus two listeners of the same event on the same element run in the same sequence as before.
- ESLint refuses a statement at the top level of a module other than `main.js`, and an import in `core.js` (`idf/tools/lint/eslint.config.mjs`). It also refuses `innerHTML`, `outerHTML`, `insertAdjacentHTML` and the other HTML sinks in each module, with no exception, and `dangerouslySetInnerHTML` in a component (#333, #334, #387). The other rules have no automatic check.
- At evaluation time, a top-level value of a module reads only `core.js`. The other values come from functions at run time. In a cycle of imports, a value of another module can be not yet set.
- The bundle has no global names. A browser test examines the page through the DOM, not through a variable of the script.
- The page has no HTML text (#333, #334, #387). Each card is a Preact component in a `.jsx` module (#312), and JSX escapes each value. `cardHead()` of `ui.jsx` draws the header of a card. The count of the bar and the log lines use the DOM API.
- `ask()` of `dialog.jsx` takes the line below the title (`fact`) and the content (`body`) of a dialog as Preact nodes or text (#387). JSX escapes each value. `ask()` mounts the content for the dialog and removes it when the dialog closes. Thus a component of the content keeps no state for the next dialog.
- The cards **Firmware**, **microSD card**, **Access point**, **Restart and reset** and **Log** also follow signals (#334). The microSD card, the access point and Restart and reset read `stat` of `status.jsx`. The answer of `GET /api/firmware`, the upload and the box of a refusal of the pre-flight check are signals of `firmware.jsx`. The state of the view and the changed levels are signals of `log.jsx`.
- Each card mounts its components one time. An effect sets the static elements of `index.html` (a class, a text, the disabled state of a button) when a signal changes.
- A component reads the signals of the store (`store.js`): the value of a key, the notes of a key and the open explainer. It draws again only when one of its signals changes.
- A control writes its key into `cfg` at each input, with `rule()` of `store.js`. Thus the form has nothing to read: `readForms()` goes in #333. The reference of the rules is the document of the last draw of the form (`renderForms()`), not the current `cfg`. Thus a typed and then cleared field gives the value of that document again. A field that clears a key also removes each empty parent object that the reference does not have.
- Preact draws at once, thus a module that reads the DOM after a change finds the result.
- A button whose request runs is disabled with `aria-disabled="true"` and `aria-busy="true"`, not with `disabled` (#376). Thus it keeps the focus, and a dialog gives the focus back to it. Its handler ignores a click while the request runs. `setBusy()` of `core.js` and `busyAttrs()` of `ui.jsx` set the two attributes. These buttons do this:
    - **Find networks**, and **Read** of **Modbus test read**;
    - the DO buttons;
    - **Identify**, from the click to the answer, and then for the time of the identification (#400). A refused answer while the last poll gives a running identification shows its time;
    - **Format the card**, from the click to the answer, also during its confirmation, and then while the format runs (#400). A poll of the status in this time does not end the busy state. After the answer 202, a poll gives the state of the format before the busy state of the request ends. The two requests have the time limit of a read, so that a lost answer does not keep a button busy for good (`api()` of `core.js`, `limit`);
    - OK of a dialog during its action;
    - **Save and restart**. It is disabled from the click to the answer, also during its confirmation (#290). A control that goes away after its action does not keep the focus yet (#398). A live region gives the result of **Find networks** and of **Read**.
- While a transfer locks the install area of the card **Firmware** (`inert`), the focus in it goes to the lock text. At the end, the focus goes back to its control, or to **Install** (#376). The page does not move a focus that is not in the area. When the box of a refusal goes, the focus on its button goes to the button of the action (**Install**, or **Restart into the other slot**). **Restart into the other slot** is disabled with `aria-disabled`, so it keeps the focus while the gateway restarts.
- A repeated control of a list has the number or the name of its row in its name (#379). Examples: **Remove the level 2** of the device prefix, **Replace ca.pem** and **Remove ca.pem** of the card **Certificates**, **Type of Rated kW** of a parameter, and **Address of Flow** of a tag. `rowName()` of `ui.jsx` gives the name of a row, or its number while it has no name. The name field always has the number (**Name of tag 2**). Such a control has its short label in `data-l`, for the error bar (`where191()` of `save.jsx`). The levels of the device prefix are a group with the heading as its name. **Remove** of a file in use has `aria-disabled` and the reason as its description, so Tab reaches it.
- Each `renderForms()` mounts the components again. Thus a typed text or the option "(invalid value)" lasts until the next draw of the form.
- `mount()` of `ui.jsx` adds its element to the mounts of `store.js` (`addMount()`). `note191()` and `clear191()` put the notes of an element in a mount into the store (`owned()`), and the component shows them.
- A control of a component with notes has `aria-invalid` for an error, and `aria-describedby` to its first note (#191). When the control also has a description (a hint or a warning with an id), that id comes after the id of the note (#405, `noteAttrs()` and `Noted` of `ui.jsx`). A screen reader reads the note, then the hint. The visible text does not change. Some hints have no id, so they are not a description (#404).
- `ip4Blur()` sets the value of a control and sends an input event. The control then writes its key. The controls keep `data-p` and `data-perr`, thus the selectors of the tests find them.
- The summaries of the cards (`ccSum()` of `cards.js`) read `cfg` with `get()`, and the typed text of a number with `textNow()` of `store.js`. They make no signal, thus `ccSum()` must not be in a component or a computed signal.
- A summary shows a boolean of a wrong type as "?", for example "DHCP ?" or "enabled ?" of a device row (#396). The "?" agrees with the checkbox, which shows neither on nor off (#373). After the "?", the summary gives the data of the value on, for example "DHCP ? · gw01" (#422). A nested boolean of a wrong type keeps its own "?".
- The header of a card gives the number of its errors and of its notes of a wrong type, for example "1 warning". A note in a field that does not apply is not counted. A closed card thus shows a wrong value before a check. The TLS readers (the port of the primary broker and the empty option of `ota.ca_file`) take only a stored `true` as TLS on. A `sparkplug.device_prefix` that is not a text shows the note of a wrong type in the group of the levels, as the description of **+ level**. An error "Expected …" of the check at a static container with such a note takes the text of the note, and the note hides while the error shows (`note191()` of `save.jsx`).
- The poll of the Status tab puts its answer into one signal of `status.jsx` (`stat`), and the cards of the module read it (#334). Thus an answer draws only the parts that change. A (?) button or a DO button stays the same element, and keeps the focus and its explainer. After each answer, `xSync()` of `help.js` moves the explainer to its button, or closes it when the button went away. `poll(true)` returns a promise that ends after the poll of the action.
- `help.js` keeps the state of the open explainer in one object, in a signal of the store, and it is the only writer of that signal. The component `Explainer` draws it. `help.js` also sets the state of each (?) button, also of a `Qi`.
- `store.js` imports no module of `www/js/` other than `core.js`, which imports nothing (an ESLint rule). Thus no cycle of imports goes through a component.
- x and + of the card Time, of the allowed clients and of the backup brokers go to the list handler of `actions.jsx`. The handler uses `data-ladd`, `data-ldel` and `LISTS` of `lists.jsx`. It changes the list and draws the form again.
- The device prefix and store & forward write their key at each change (`write()` of `store.js`). The topics of the devices (`devices.jsx`) read the key. A level keeps its typed text until the levels draw again. + level and x change the key only when the levels with text change.
- The row of the primary broker shows the typed text of an int field (`typedOf()` of `store.js`), as the summaries do (`textNow()`).
- Store & forward compares its controls with the document of the last draw of the form (`refOf()` of `store.js`). When the controls agree with it, the key gets its stored value again. Thus the form alone gives no change.
- `renderForms()` removes the notes of the components.
- A part of a card that is not a field reads the signals too (#328). The hint of **Update from MQTT** follows `sparkplug.group_id` and `sparkplug.edge_node_id`. The warnings of `web.enabled` and `web.https` show while their value is off. While a warning shows, it is the description of its checkbox (`aria-describedby`, #377). While a note of the check or of a wrong type shows, the control has `aria-describedby` to the note first and then to the warning, as for a hint (#405). The second field of a new web password shows while `web.password` has a new value.
- The card **Web interface** has a live region (`#web-said`, `role="status"`) for the warnings of `web.enabled` and `web.https` (#409). After the user clears one of the two checkboxes, the region gets the text of its warning. After the user sets it, the region is empty. The region is empty at each draw of the form, so a load or an edit in the JSON tab announces nothing. `onUser` of `Control` gives the change by the user.
- The state of the Wi-Fi scan (#208) is a signal of `fieldcards.jsx`. Thus the list stays when the form draws again. A click on a network puts its SSID into the field and sends an input event, as a typed value.
- The second field of the web password has no `data-p`. `note191()` puts its note into the store under its id, `i-pw2`.
- The list of the PEM files and the HTTPS certificate are signals of `files.jsx`. A load or a removal of a file changes each file field and the card **Certificates** at once.
- `ask()` gives each dialog a handle (#343, #346). The handle sets OK (`ready`), the title and the text of OK, and holds the action of OK (`go`). It acts only while its dialog is open. Thus a late answer of a closed dialog does not change the next dialog.
- The dialogs of the card **Certificates** use `ask()` of `dialog.jsx`, with a component as their content. The component gets the handle and sets its `go`, which does the load. After an error, the dialog stays open. A new pick during the load keeps its result, and the dialog stays open for it.
- The tables of **Local I/O** keep the state of their controls in a signal of `localio.jsx`: the text of a field, the value of a select and the state of a checkbox. At each change, the card writes the keys of the tables again. It starts from the document of the last draw of the form (`refOf()` of `store.js`), and changes a key only where a control differs from that document. Thus the form alone gives no change.
- The path of the error of a rule, of a fast counter and of a run hours item follows the lists of the document at the last draw of the form or the last check (`lioMarks()`). Thus the error of an item shows at the control of its channel, also for an item that the form added. A note of a check stays at its control until the next check or draw. When the form gives the saved document again, the bar closes and the results of the last check go (#428).
- The cards **Device types** and **Devices** put their tag tables directly in their rows (#332). + tag, x and the removal of a device or a type go to `tagOps()` of `actions.jsx`.
- A list of types or of devices changes only with `renderForms()`, which mounts the card again. The rows take the document of the draw (`renderTypes()`, `renderDevices()`), not a signal of the list. `drawn()` gives the signals new values before the new mount, while the old rows still exist.
- The field **Device type** of a device writes nothing. The handler of `actions.jsx` asks first when the device has own tags. Then it writes the key and draws the form again.
- The topics of a device (#170) read the signals of the group ID, the edge node ID, the device prefix, the name of the device and the name of its first tag. Thus they follow each typed value.
- The handlers of the card **Device types** stay in `actions.jsx`: a new name of a type or a parameter, another type of a parameter, + parameter and x. The fields write their key at each input. Thus a handler takes the old name from the document of the last draw (`refOf()`).
- The header of a type row or of a device row and its summary (`.tsum`) are parts of the component (`RowHead` of `ui.jsx`). The component calculates the summary from the signals of the store.
- The text **Used by** of a type row and the state of **Remove type** follow the typed names of the devices (#362). The placeholder of a parameter of a device follows the default of the parameter in its type.
- A new name of a type adds the new name to the open rows (`typeOpen`) and keeps the old name. Thus a row stays open after **Discard** (#362).
- The field **Device type** of a device keeps the old name of a type until the change of the name field. Thus the summaries find the type of a device with the names of the last draw (`dtNamesDrawn()` of `types.js`).
- A component that reads no changed signal and gets the same props does not draw again (`@preact/signals`). Thus `dtApply()` updates the shade of the tag tables of a type row when the row opens.
- Each details row of a tag has its own signal. Thus **More** draws only its row, also with 256 tags.
- A `num` field keeps its typed text as an `int` field (`typedOf()` of `store.js`), for example `1.` while the user types a decimal.
- A static container of `index.html` with `data-perr` gets the error of its key as a note in the DOM, after the container. The note stays after a new draw of the form. The mount of a component is static too: only the elements in it are parts of the component (`owned()` of `store.js`). Thus the `data-perr` can be on the mount (`#f-dt`). It can also be on a static container around a mount with `display:contents`: `#f-bk` and `#f-bkm`, `#f-pfx` and `#f-pfxm`, `#f-sf` and `#f-sfm`.
- A component does not convert a stored value of a wrong type when the form only shows it (decision of the product owner, 2026-12-03). For example, `"port": "514"` stays a text, and the bar shows no change. The validation marks the value at its field. Since #333 this applies to each card: the form reads no control and converts no value.
- A control with a stored value of a wrong type shows a note at the field already at the draw (#373, `typeNote()` of `store.js`). The note tells the stored type and the action, for example "The stored value is the text "514", not a number. Type the value again." Thus each wrong value shows at once. After a check, the note is the text of the error of the field. A checkbox with a stored value that is not true or false is indeterminate: it shows neither on nor off (`shownOf()` gives null). A click sets it on. The summary of a device and the warning of `web.https` do not take such a value as off. The note goes when the control has a new value. After a check, a value of the right type keeps the text of the type error until the next check. The saved document again also removes it (#428). The note of a password does not show its value. Store & forward, a stored `null`, the device prefix and the summaries of the cards do not follow this rule yet (#393, #394, #396).

## Tasks, queues and ownership

```
                 esp_timer (1 kHz)                 USB console (logs + shell)
                 gw_io: debounce DI ──┐
                                      │ flag + wake
  ┌──────────────┐  write queue       ▼            ┌──────────────────────────┐
  │ rs485_bus    │◄── (8 × 64 B) ──── sparkplug ───►│ esp-mqtt (own task)      │
  │ core 1       │                    core 0        │ lwIP / esp_eth (core 0)  │
  │ prio 10      │── dirty bit ─────► prio 8        └──────────────────────────┘
  │ mb_master    │   per device       gw_node        ▲ MQTT_EVENT_DATA → pool of
  │ gw_poller    │── write done ────► (queue 24×4 B) │ 4 command buffers (1 KB)
  └──────┬───────┘                                   │
         │ writes                     reads          │
         ▼                                           │
      gw_tagdb (process image, short mutex) ◄────────┘   status_led (prio 2)
```

"—" in the column **Core** means that the task has no fixed core.

| Task | Core / prio | Stack | Task watchdog (TWDT) | What it owns |
|---|---|---|---|---|
| `rs485_bus` (`gw_bus`) | 1 / 10 | 4 KB static | Yes. The task feeds the TWDT at each Modbus attempt | `mb_master_t`, `gw_poller_t` and UART1. The **only** task that uses the bus (MB-16) |
| `sparkplug` (`gw_edge`) | 0 / 8 | 6 KB static. The E2E requires ≥ 1 KB free after the deepest paths: DCMD on a template member, DCMD with Bytes, NDATA with the DataSet, the replay of an instance and of bytes, and the OTA attempts by NCMD (#454) | Yes. The task feeds the TWDT after **each publish**, and after each operation on the microSD card (#122). It wakes at least every 1 s, and every 10 ms while the spill has card work (#124) | The MQTT client and `gw_node_t` (seq, aliases, RBE state). All the operations on the microSD card of the spill (`store_forward.sd`), with a maximum of one bounded step in each pass of its loop. All the planned restarts. Refer to [The `sparkplug` task](#the-sparkplug-task) |
| `local_io` (`gw_io`) | — / 9 | 4 KB static | Yes. The task wakes at least every 250 ms, at once on a DI change or a DO command, and at the end of a pulse | The TCA9554 and the PCF85063 RTC on the same I²C bus (TIME-2). Refer to [The `local_io` task](#the-local_io-task) |
| `esp_timer` (IDF) | — | IDF | Yes, as the TWDT user `di_sample`. The sampling callback feeds it every 1 s | The DI sampling (a callback every 1 ms). The time limit of each MQTT publish (`pub_budget`, #59). The time limit of a restart that another task requested (`restart_bound`, 20 s, #136): if the `sparkplug` task did not start the restart, this timer restarts the gateway |
| `status_led` | — / 2 | 2.5 KB | No | The LED (RMT) |
| `console_repl` (`gw_shell`) | — / 2 | 6 KB from the internal heap, at boot (`SHELL_STACK_BYTES`, #468) | No | The console (`esp_console` REPL): the USB-Serial-JTAG on the board, UART0 in QEMU. The task reads `gw_tagdb` and `gw_status`. The writes and the Modbus read go through `gw_storage`, `gw_edge` and the bus queue. `config load` validates and saves the configuration on this stack. When LittleFS does not mount, the save also formats it. A full `factory-reset` erases on this stack too. After these commands, the task writes its free stack in the log, before the restart. The E2E requires ≥ 1 KB free |
| `syslog` (`gw_log`, only with `syslog.host`) | — / 2 | 3.5 KB static | No | The UDP socket and the consumer side of the ring |
| `modbus_tcp` (`gw_mbtcp`, only with `modbus_tcp.enabled`) | 0 / 3 | 4 KB static | No. All the waits have a limit: `select` 1 s, send 2 s, bus response 8 s | The listen socket, up to 2 clients (`CONFIG_GW_MBTCP_MAX_CLIENTS`) and the one transaction in progress, which `rs485_bus` executes |
| `httpd` (`gw_web`) | — / 3 | 10 KB (HTTPS) or 8 KB (HTTP) | No. The `web_guard` task closes the session in a TLS handshake, or else all its sessions, if a client holds the task for more than `CONFIG_GW_WEB_STALL_S` (#110, #291) | The HTTPS server. The task validates and saves configurations, with buffers in PSRAM. With HTTPS, a second `httpd` task of 3 KB only redirects from HTTP. The shell shows the two tasks as `httpd` and `httpd_redirect`, by their handle, because esp_http_server gives both the same name |
| `fw_update` (`gw_fw`, only during a download or a boot of the other slot) | 0 / 2 | 8 KB from the heap, released at the end | No. Each network wait has a limit of 10 s. The task yields the CPU at each block, and the TWDT watches the IDLE task of its core | The HTTPS download and the write of the passive OTA partition, or the verification of the other slot (#144). A web upload writes from `httpd`. The self-check of a new image runs in the `main` task, which stays until the end of the trial |
| `fw_park`, `fw_install` (`gw_fw`, QEMU build only, `CONFIG_GW_FW_PARK_OTHER_CORE`) | 1 / 23 and 0 / 2 | 2 KB and 6 KB from the heap | No | Only while the app maps the flash for a verification or for the summary of a core dump (#256). `fw_park` keeps core 1 in a wait loop. `fw_install` runs that step on core 0 when the caller is not pinned to core 0 (#107, #111; refer to [Emulator problems and their workarounds](e2e-harness.md#emulator-problems-and-their-workarounds)) |
| `card_format` (`gw_storage`, only during a format of the microSD card, #139, #137) | 0 / 1 | 5 KB from the internal heap, released at the end | No. The task waits on each SDMMC transfer, so the IDLE task of core 0 runs, and the TWDT watches it | The microSD card during a format. The shell and the web API only start the task. The task writes its free stack in the log at its end. The E2E requires ≥ 1 KB free (#131 measures the real format on the board) |
| `boot_button` (`gw_board`) | — / 2 | 3 KB static | No | GPIO0, sampled every 20 ms. The task requests the warning beeps at 10 s from the buzzer |
| `buzzer` (`gw_board`) | — / 2 | 2.5 KB static | No | GPIO46 and LEDC channel 7 (IO-6). The task reads the `gw_status` flags, selects the alarm (`gw_buzz`), and starts or stops the tone. It runs every 20 ms while the tone sounds, and every 250 ms in silence. A beep request wakes it |
| `mdns` (component) | 0 / 1 | 4 KB | No | The mDNS responder |
| `web_guard` (`gw_web`, #110) | — / 1 | 2.5 KB static | No | The watchdog of the web servers. Every 1 s, it sends a ping to each server. If a client holds a server, it calls `shutdown()` on the session in a TLS handshake, or else on all the sessions of that server (#291) |
| `ipc0`, `ipc1` (IDF) | 0 and 1 / IDF | 2 KB each, from the internal heap (`CONFIG_ESP_IPC_TASK_STACK_SIZE`, #295) | No | The functions that `esp_ipc_call()` sends to a core. On core 0: the allocation of the GPIO interrupt at boot. On each core: the wait loop while the other core writes the flash. Refer to [The stack of the IPC tasks](build-configuration.md#the-stack-of-the-ipc-tasks) |
| esp-mqtt (`mqtt_task`), lwIP (`tcpip`), Ethernet RX (`w5500_tsk` or `emac_rx`), Wi-Fi (at each boot on the board, #267), event loop (`sys_evt`) | **0** / IDF | IDF | The TWDT watches the IDLE task | The event loop owns `gw_netsel`: the link and IP events, and the failback timer. While the access point runs, `tcpip` also runs the DNS server of the captive portal (#274). The server is the receive function of a UDP PCB on port 53, with no buffer of its own |

The shell command `status` gives the core of each task (`tasks rs485_bus 1 sparkplug 0 tcpip 0 …`). Its `stack` line gives the minimum free stack of `sparkplug`, `mqtt_task`, `rs485_bus`, `local_io`, `web_guard`, `console_repl`, `httpd` and `httpd_redirect`. The E2E examines these values. For the thresholds, refer to [Memory thresholds](e2e-harness.md#memory-thresholds).

### The `sparkplug` task

- The task does all the operations on the microSD card of the spill. When a format needs the card (#139), the task stops the spill between two card operations, closes its files and releases the card.
- Before a planned restart, the task moves the RAM ring to the card, in a time limit of 5 s (#136). Refer to [Store & forward](store-and-forward.md).
- The task does the `gw_fw` operations of an NCMD (`Firmware Update`, `Boot Other Slot`) after the decode of the NCMD (#454). The callback of the decoder does not do them. The engine keeps a copy of the URL in `gw_node_t`. Thus the flash, LittleFS and the log lines of `gw_fw` do not use the stack together with the frames of the decoder. Keep this rule for a new NCMD that calls `gw_fw` or the file system.
- The task sends the NCMDs for the DOs to the queue of `local_io` (`gw_io_set_do`, a wait of up to 500 ms). The web server sends the DO commands of the Status tab (`POST /api/do`, #204) to the same queue, with its own answer queue.

### The `local_io` task

- `app_main` sets the DOs to their boot state before the task starts. The task owns the TCA9554 from its start with the valid configuration.
- The task does the DO commands of the NCMDs and of the web UI. It has one queue of 4, and one answer queue for each caller (#204).
- The task does the local DI→DO rules (IO-7). The DI sampling wakes it with a notification.
- The task ends the pulses of the pulse DOs (#210). It reads the PCNT units of the fast counters (#218), and counts the run hours (#217).
- The task sets the safe state after `failsafe_s` with no session (IO-3). It reads `GW_ST_MQTT_UP`.
- The task does the retries for an expander that does not respond.
- The task saves the pulse counters (IO-4) and the run hours (#217) every `counter_save_s`.
- In recovery mode and in commissioning, a reduced form of the task runs. It only does the retries of the expander and the RTC writes (#74).

### Core affinity

All the network stack runs on core 0. The RS485 bus runs on core 1. These settings do this:

- `CONFIG_LWIP_TCPIP_TASK_AFFINITY_CPU0`;
- `CONFIG_MQTT_USE_CORE_0`;
- `ETH_MAC_FLAG_PIN_TO_CORE` in `gw_net` (`app_main` installs the driver on core 0);
- the default event loop and the Wi-Fi task, which IDF pins to core 0.

The E2E examines the core of each task.

### Concurrency rules

- The producers never block the consumer. The device updates and the DI updates are **atomic flags**, plus an optional wake event. When a wake is lost, no state is lost: the `sparkplug` task reconciles at each loop.
- Data that must not be lost goes through bounded static queues:
  - the commands (a pool of 4 buffers);
  - the write confirmations;
  - the DCMD writes to the bus (a queue of 8).
- The only shared memory is `gw_tagdb`. A mutex protects it, and the code copies it only inside the critical section.
- **All the cJSON operations hold `gw_port_json_lock()` (#106).** `gw_config_parse`, `gw_cfgdoc_apply`, `gw_cfgdoc_export` and `gw_ota_parse_request` hold it for the full operation. The lock is recursive: a static FreeRTOS mutex, or a pthread mutex on the host.
  - This lock is not the lock of `gw_tagdb`. A validation holds it for tens of ms up to some seconds. The polling and the publish do not use it.
  - A host test with two threads fails in each run without the lock.

## The MQTT session

The `sparkplug` task controls the MQTT session. For the keys, refer to [`mqtt`](configuration.md#mqtt) and [The list of brokers](configuration.md#the-list-of-brokers). For the messages, refer to [Sparkplug messages and metrics](sparkplug-messages-and-metrics.md).

- The auto-reconnect function of esp-mqtt is off. The task connects again after an exponential backoff with jitter (1 s to 60 s).
- Before **each** attempt, the task takes the next bdSeq, and sets the matching NDEATH as the Will (`esp_mqtt_set_config`). The bdSeq is in RAM only. It starts at 0 at each boot, and increases by exactly 1 for each MQTT CONNECT packet (SPB-3, #161, `tck-id-topics-nbirth-bdseq-increment`).
  - An attempt that sent no CONNECT packet gives its bdSeq to the next attempt. esp-mqtt sends the CONNECT packet only after the transport (TCP, and TLS) connects. Thus an `MQTT_EVENT_ERROR` while the transport has no socket means no CONNECT. A client that cannot start (no memory) also sent no CONNECT.
  - An attempt that can have sent its CONNECT packet keeps its bdSeq: a CONNECT write that failed, no CONNACK, or a refused CONNACK. The broker can publish the Will of that attempt later (`gw_bdseq_t` in `gw_node`).
- esp-mqtt can report one lost connection two times: a failed write, then the read error. When a retry is already scheduled, the second report is not a new attempt.
- The backoff goes back to the minimum **only after a stable session**: one full keepalive (60 s maximum) after the NBIRTH. A CONNACK alone does not reset the backoff. A failure of `esp_mqtt_client_init` (no memory) waits for the same backoff.
- After the CONNACK, the task sends a SUBSCRIBE (NCMD and DCMD/+), and **waits for its SUBACK** (up to 5 s) before the NBIRTH and the DBIRTHs. In these cases, the task sends DISCONNECT, and tries again with the backoff:
  - the task cannot send the SUBSCRIBE;
  - the broker refuses a topic (code 0x80);
  - the SUBACK does not arrive.

  The broker then discards the Will, because there was no NBIRTH.
- The task does not connect until the clock is valid (#160): no CONNECT, NBIRTH, NDATA or DDATA. The wait has no time limit, and it is not a failed attempt. When the clock becomes valid, the task connects at once. Refer to [The clock and the RTC battery](clock-and-rtc-battery.md).
- **Interface change (NET-4).** With Ethernet and Wi-Fi, the task binds the MQTT socket to the active interface (`SO_BINDTODEVICE`). A session cannot move to a different interface. When `gw_netsel` selects a different interface, the task does these steps:
  1. It publishes the NDEATH. If the old interface does not operate, the NDEATH is lost, and the broker publishes the Will later.
  2. It destroys the client.
  3. It connects a new client through the new interface, with a new bdSeq, an NBIRTH and all the DBIRTHs.

  With only Ethernet, the task does not bind the socket.

## The selection of the interface

`gw_netsel` selects the active interface (NET-4). The event loop owns it. For the keys, refer to [`network.wifi`](configuration.md#networkwifi).

- An interface is *usable* when it has a link (a cable or an association) and an IP address.
- Each interface has a rank. With `role: backup`, Ethernet is the preferred interface. With `role: primary`, Wi-Fi is the preferred interface.
- When no interface is active, the first usable interface becomes active at once, independently of its rank.
- When the active interface is not usable, the best usable interface replaces it at once (failover).
- The preferred interface gets the session back only after it was usable for `failback_s` continuous seconds (failback with hysteresis).
- **No service (#57).** When all the brokers fail on the active interface, the session moves to the other interface. The gateway does not select the failed interface again for 60 s (`CONFIG_GW_NET_NO_SERVICE_MIN_S`). Each new failure in sequence doubles this time, up to 30 min (`CONFIG_GW_NET_NO_SERVICE_MAX_S`). A stable session sets it back to the minimum.
- The default route follows the active interface. DNS and SNTP follow the default route (`CONFIG_ESP_NETIF_SET_DNS_PER_DEFAULT_NETIF`).
- The route priorities of `esp_netif` have the same order: Ethernet 50, and Wi-Fi 20 as a backup or 100 as the primary interface. The default of IDF gives 100 to STA.

## Memory (REL-2)

### Limits

- 16 devices, 64 tags for each device, 256 tags in total.
- **The firmware assumes the PSRAM of the board (#135, decision of the product owner).** The board has 8 MB of octal PSRAM (ESP32-S3-WROOM-1U-N16R8). The firmware does not support a board without PSRAM. Do not add fallbacks or smaller sizes for a board without PSRAM.
- The polling, encoding and publish path does not allocate memory.

### Where the memory goes

All the own memory has a fixed size. It is static, or the firmware allocates it at boot or for one operation.

The functions `gw_storage_malloc`, `gw_storage_calloc` and `gw_storage_big_alloc` allocate in PSRAM. mbedTLS also allocates through them. When the PSRAM is full, the allocation fails: these functions never use internal RAM in its place.

| Item | Where | Size | When |
|---|---|---|---|
| The configuration `gw_config_t` | PSRAM | Approximately 58 KB, with the parameters of the device types (#276) | At boot |
| The Edge Node engine `gw_node_t` | PSRAM | 21 504 B at most (a `_Static_assert` in [`gw_edge.c`](https://github.com/tmijail/mqtt-rs485-gateway/blob/main/idf/components/gw_edge/gw_edge.c), #80) | At boot |
| The payload buffer | PSRAM | 32 KiB (`GW_SPB_PAYLOAD_MAX`) | At boot |
| The store & forward ring (SPB-14, only with `sparkplug.store_forward`) | PSRAM | 40 000 samples of 24 B, 960 KB (`CONFIG_GW_SF_SAMPLES`) | At boot |
| The live log of the web UI (#200), in each mode | PSRAM | 33 KB: the ring of the last log lines (16 KB, `CONFIG_GW_LOG_RING_KB`), the copy buffer of the reader (16 KB), and the table of the 48 log tags (#199) | At boot |
| The spill to the microSD card (only with `store_forward.sd`, #124) | PSRAM | 10 KB: two blocks (one to write, one to read) and the delete queue | At boot |
| The DMA buffer of the SDMMC driver (SDMMC build) | Internal RAM | 4 KB. The driver uses it for each transfer from and to PSRAM (#122) | At boot |
| The FatFs file buffer of the spill | — | 512 B | When the spill opens a file. The files stay open between the operations. The spill opens an extent one time for the writes and one time for the reads. The two superblock files stay open. The 8.3 names need no name buffer (`CONFIG_FATFS_LFN_NONE`) |
| The format of the microSD card (#139, only on request) | Internal DMA-capable RAM | The `card_format` stack (5 KB), a buffer of 16 KB (4 KB when no block of 16 KB is free), the card descriptor and a FatFs volume | During the format. The SDMMC writes need no bounce buffer |
| The state of the card and of the format | Internal `.bss` and `.data` | 268 B (QEMU build), 276 B (SDMMC build) | Static |
| The LittleFS read of the configuration and the cJSON tree | PSRAM | Approximately 200 KB for 256 tags | At boot. Released before the tasks start. Refer to [The configuration document](configuration.md) |
| A configuration validation: the second `gw_config_t`, the request body, the cJSON tree, and one block for the print of the document (#91) | PSRAM | Approximately 58 KB plus the size of the document | During the validation |
| A firmware transfer (FW-1): the download URL, the server CA, the header of an uploaded image, and the `fw_update` stack | PSRAM (the stack from the heap) | — | During the transfer |
| The TLS sessions, the syslog ring, and the buffers of the shell and the web server | PSRAM | — | When in use |
| The FW-1 state data | RTC FAST memory | Approximately 590 B | Static |

The internal `.bss` holds mainly these items:

- `gw_edge`: the 6 KB stack and 4 command buffers of 1.2 KB;
- `gw_bus`: approximately 15 KB (the planner, the polling and a 4 KB stack);
- `gw_core`: approximately 15 KB (`gw_tagdb`, 56 B for each tag);
- `gw_mbtcp`: approximately 6 KB (a 4 KB stack and buffers, also when it is off).

The debug and verbose log lines stay in the image (`CONFIG_LOG_MAXIMUM_LEVEL_VERBOSE`, #199), so that a tag can get more lines at run time. On the image for the board, they add 89 KB of flash and 2 617 B of static internal RAM.

lwIP and esp-mqtt allocate memory internally. Refer to [Known limitations](known-limitations.md).

### The margin of the internal RAM (#80, #91)

The internal RAM is shared with Wi-Fi, lwIP, esp-mqtt, the task stacks and DMA. The E2E measures it in the worst case, in the PSRAM variant (the `tls` scenario, node `GW29`). The worst case is MQTT over TLS 1.3, full births and one open HTTPS session. A second session sends a `PUT /api/config?dry_run=1` of the full document.

| Check | Threshold |
|---|---|
| The minimum free internal RAM since boot (#80) | ≥ 8 KB |
| The largest free internal block at the validation (#80) | ≥ 17 KB |
| The margin after the largest request of the validation print (#91) | ≥ 4 KB |
| The free stack of `sparkplug` after the deepest paths (the scenarios `sf` and `ota-fw1-ncmd`, refer to [Memory thresholds](e2e-harness.md#memory-thresholds)) | ≥ 1 KB |

On the board, the Wi-Fi driver runs at each boot, also without `network.wifi`, because the radio is the entropy source of the random values (#267). Thus the driver always uses its internal RAM, not only with the Wi-Fi backup, a scan or the access point:

- the static RX buffers (`CONFIG_ESP_WIFI_STATIC_RX_BUFFER_NUM`) and the static management buffers, which the driver allocates in `esp_wifi_init()`;
- the stack of the Wi-Fi task on core 0, and the data of the PHY.

`CONFIG_SPIRAM_TRY_ALLOCATE_WIFI_LWIP` puts the other allocations of the driver and of lwIP in the PSRAM first. `CONFIG_SPIRAM_IGNORE_NOTFOUND` (the fault mode) sets the buffer options of the driver to the values for a chip without PSRAM: dynamic TX buffers and no cache TX buffers. QEMU has no radio, so the E2E does not measure this RAM. The test on the board is #129.

Never lower these thresholds. Measure each change of `.bss`, stack or heap with `E2E_PSRAM=1 --only tls`. For the thresholds, refer to [Memory thresholds](e2e-harness.md#memory-thresholds).

The shell gives the current values on each gateway: the `heap` and `stack` lines of `status`. The log of each validation gives `validation: document N B, largest request N B, largest internal block before it N B`.

### The fault mode: no PSRAM (#135)

When the boot does not detect the PSRAM (a defective or missing chip), it continues only to report the fault (`CONFIG_SPIRAM_IGNORE_NOTFOUND`, `GW_WEB_FAULT` in [`main.c`](https://github.com/tmijail/mqtt-rs485-gateway/blob/main/idf/main/main.c)). The gateway does not start: the firmware does not load the configuration, and there is no polling, MQTT or Modbus TCP. All the DOs go off.

| Signal | What it gives |
|---|---|
| The log | `main: PSRAM not detected: the board has 8 MB of PSRAM and the boot did not find it (a defective or missing chip); the gateway does not start (issue #135)`, at boot and every 10 s |
| The shell | `status` gives the line `FAULT    PSRAM not detected: …`. `config` and `mbread` give the same cause |
| The REST API | `GET /api/status` gives `"mode": "fault"` and the cause in `"fault"`. `POST /api/rebirth` and `POST /api/modbus/read` respond `409` with the cause |
| The web UI | The cause in the red banner |
| The LED | The state of a configuration error |

- The network, the HTTPS server, mDNS, the shell and the access point (NET-5) start as in recovery mode, from internal RAM.
- The network uses the settings of the last valid configuration, or DHCP on Ethernet. The web password is the stored one, or the commissioning password.
- A new image on trial (FW-1) goes back to the previous image at once (`no memory to start (no PSRAM)`, #144). A firmware upload through the web UI stays possible.

The E2E scenario `nopsram` boots the PSRAM build on QEMU without the octal PSRAM model.

### The QEMU build without PSRAM (`CONFIG_GW_EMU_NO_PSRAM`)

Only the QEMU build of `sdkconfig.qemu` (`CONFIG_GW_IO_SIMULATED` without `CONFIG_SPIRAM`) runs the gateway without PSRAM. It sets the hidden option `CONFIG_GW_EMU_NO_PSRAM`.

- The allocation functions use internal RAM.
- The payload buffer is 6 KB (`CONFIG_GW_SPB_PAYLOAD_INTERNAL`). The store & forward ring has 512 samples (12 KB). The live log uses rings of 2 KB.
- The spill does not start.
- A birth that does not fit the 6 KB buffer goes to the log, and the gateway does not publish it. Such a message uses no seq number (`tck-id-payloads-sequence-num-incrementing`, #158). A DBIRTH that does not fit leaves its device unborn (#76).
- The E2E uses this build only for the scenarios that do not depend on memory. Refer to [The variants](e2e-harness.md#the-variants-135-261).

A build without `CONFIG_SPIRAM` and without `CONFIG_GW_IO_SIMULATED` does not compile. `GW_SDKCONFIG_REQUIRED` has `CONFIG_SPIRAM`. Refer to [Build the firmware](../how-to/build-the-firmware.md).
