# The E2E scenarios

This document gives each scenario of the E2E harness and what it asserts. The test bench, the retry rules and the limits of QEMU are in [The E2E test bench](e2e-harness.md). To run one scenario, refer to [Run the tests](../how-to/run-the-tests.md#run-one-e2e-scenario).

The list of the scenarios, their order and their `--only` names are in `SCENARIOS` of `idf/tools/e2e/scenarios.py`. Each check has a name in `results.json`. The names start with the requirement ID (for example `MB-6`, `SPB-13`) or the issue number. The details below say what the checks assert, not the measured values: the harness prints the values in each check.

## Scenarios of the full runs

| Scenario | `--only` | Variant | Nodes |
|---|---|---|---|
| `failsafe` | `failsafe` | PSRAM | `GW03`, `GW52` |
| `network` | `network` | PSRAM | `GW02` |
| `web` | `web` | PSRAM | `GW04`, `GW05`, `GW06` |
| `reset` | `reset` | PSRAM | `GW07`, `GW08`, `GW09`, `GW10`, `GW11` |
| `tls` | `tls` | PSRAM | `GW12`–`GW16`, `GW25`, `GW29`, `GW30` |
| `failover` | `failover` | PSRAM | `GW17` |
| `mqtt5` | `mqtt5` | PSRAM | `GW18` |
| `max_packet` | `mqtt5` | PSRAM | `GW26` |
| `phost` | `phost` | PSRAM | `GW19`, `GW48` |
| `sf` | `sf` | PSRAM | `GW20` |
| `sf spill` | `sf` | PSRAM | `GW23` |
| `stack margin` | `sf` | PSRAM | `GW27` |
| `https` | `https` | PSRAM | `GW22` |
| `time` | `time` | PSRAM | `GW31` |
| FW-1 OTA by NCMD | `ota`, `ota-fw1`, `ota-fw1-ncmd` | PSRAM | `GW40` |
| FW-1 OTA by web upload | `ota`, `ota-fw1`, `ota-fw1-web` | PSRAM | `GW45` |
| issue #112 park in a long RS485 transaction | `ota`, `ota-park` | Default | `GW47` |
| issue #97 OTA trial wiring | `ota`, `ota-wiring` | Default | — |
| issue #144 OTA self-check | `ota`, `ota-trial` | Default | `GW43` |
| CFG-7 NVS encryption | `nvs`, `nvs-boot` | Secure | `GW51` |
| issues #67/#94 NVS migration | `nvs`, `nvs-boot` | Secure | `GW41` |
| issue #109 full unencrypted NVS | `nvs`, `nvs-boot` | Secure | `GW44` |
| issue #94 OTA to NVS encryption | `nvs`, `nvs-ota` | Secure | `GW42` |
| FW-2 OTA signature | `signed` | Secure | `GW50` |
| `slow` | `slow` | PSRAM | `GW21` |
| issue #135 no PSRAM | `nopsram` | PSRAM | — |
| `refuse` | `refuse` | PSRAM | — |
| `main` | `main` | PSRAM | `GW01` |

`refuse` runs as a separate scenario only when `--only` names it and not `main`. `main` includes it. An unknown `--only` name stops the harness with an error.

The PSRAM variant and the default variant run the configuration of the board: no NVS encryption and no signature check of an OTA image (#261). The scenarios of the secure variant examine these two functions, and they need the secure build (`E2E_SECURE=1`). On another build, the harness shows them as `SKIP`. Refer to [The variants](e2e-harness.md#the-variants-135-261).

## Checks of each run

The harness makes these checks one time per run, after the scenarios:

- **6. payloads decode:** each captured message decodes with the official `sparkplug_b.proto` and passes the rules of `spb_decode.py --check` (refer to [Tests](tests.md#sparkplug-decode-check)). A run needs at least one captured message.
- **#105:** no message reached an observer of an attempt that had ended.
- **#92:** the fault monitor ran without an error of its own.
- **#111:** each park of core 1 ended in its bound, and no park was refused.
- **SPB-5:** the seq is continuous in each session.
- **REL-4:** the syslog `sequenceId` is continuous in each boot (only with `main`).
- **The harness completed every scenario.**

## main

The main boot of `GW01`, with the slave, the main broker and the shell.

- **Session (§7.1, SPB-3, #161):** NBIRTH with seq 0 and a bdSeq of 0 at the boot. A killed TCP connection gives the NDEATH with the same bdSeq. The bdSeq increases by 1 for each CONNECT packet, and attempts without a CONNECT keep it. After a power cycle and after NCMD Reboot, the bdSeq is 0 again.
- **#287, #300:** in the console log, the line of the bootloader hook `gw_boot: DE GPIO21 set low` comes before the start of the application. The line of `app_main` (`rs485: DE GPIO21 low`) comes after it.
- **REL-6:** the time from the start of QEMU to the first NBIRTH is less than 10 s. The time includes the start of the emulator. The limit scales with `--timeout-scale`.
- **Broker restart and frozen broker:** the will at the close, a backoff that increases, then NBIRTH and the DBIRTHs. With the broker stopped for 20 s (SIGSTOP), the keepalive declares the session dead, and the new session stays alive.
- **MQTT-2 (#5, #11, #89):** a broker that cuts each connection after the CONNACK gives a backoff that increases. A refused SUBACK (0x80) gives no NBIRTH: the gateway sends DISCONNECT and tries again. The check waits up to 15 s for the first three refused connections to end. It requires a DISCONNECT in each, and a backoff that increases strictly. The backoff returns to the minimum only after a session that lasted one keepalive.
- **#71:** a connection cut after the SUBACK gives no "session up". **#72:** the shell answers a command before the configuration loads.
- **Devices (§7.2, MB-9, #61):** a slave that stops gives DDEATH in its bound, and DBIRTH when it is back. A device that never answers gets one probe attempt with backoff from the boot (2–4–8–10 s), and a healthy device keeps its 1 s period.
- **Modbus (MB-4, MB-6, MB-11, MB-12, MB-14, #38):** the MB-6 types in the DBIRTH with exact 64-bit values. DCMD writes: one FC16 for a 64-bit value, read-modify-write of a register bit, a string. Exact read requests with `max_gap` per device, 60 registers with one FC03. The slow scan of 3 s. A DCMD written between two requests of a cycle that is in progress.
- **SPB-15:** `Node Control/Scan Rate`: an NCMD changes the poll period, a value below the minimum is discarded, 0 returns to the configuration.
- **Modbus TCP (MB-15, #69, #81, #216, #234, #120):** reads and writes through port 502, exception 0B for a dead unit, FC 0x2B answered by the gateway. The counters in the shell and the `Node Info/Modbus TCP` DataSet. The local unit 100 (DIs, DOs, counters, run hours). A client through the access point gets no answer.
- **Shell (CFG-6, #68, REL-5, MB-13):** `devices`, `config` and `status`. `Node Info/Reset Reason`.
- **REL-1, #3, #12, #62, #65, #88:** the Sparkplug task feeds the watchdog after each birth. One `panic` saves a core dump that decodes, and the restart has the reset reason `panic`. Three panics while a Modbus response is in transit: each boot comes back.
- **#132:** the core dump through `Node Info/Core Dump`, `/api/status`, `GET /api/coredump/summary`, `GET` and `DELETE /api/coredump` (CSRF) and the shell `coredump`. The copy of `coredump dump` decodes to the bytes of the download. Its first line gives the size, the number of lines and the SHA-256 of the dump, and its END marker gives the number of lines (#293).
- **#320:** the answer of `DELETE /api/coredump` has the status, the keys and the JSON types of `writes` in `idf/test/web/fixtures/api.json`, as in [web](#web).
- **#15 task affinity:** `rs485_bus` on core 1; `sparkplug`, `tcpip`, `mqtt_task`, `emac_rx` and `sys_evt` on core 0.
- **Local I/O (§7.3, IO-3, IO-4, IO-6, IO-7, #204, #210, #211, #217, #218):** a DI change in NDATA in less than 100 ms. NCMD on a DO. The safe state after `failsafe_s` without a session, the `hold` output after a software restart, and OFF after a cold boot. Pulse counters saved every 60 s and at an orderly restart. The buzzer alarms. The rules `follow` and `toggle`, and an NCMD refused on a rule DO. `POST /api/do`, pulse DOs, invert and debounce, run hours, fast counters.
- **Commands (§7.4, §7.5, SPB-10, SPB-11):** DCMD Setpoint 12.3 writes 123 with FC06, and DDATA confirms it. A float32 DCMD is one FC16. NCMD Rebirth gives NBIRTH (seq 0, same bdSeq) and each DBIRTH. DCMD by alias, a DCMD on a read-only metric discarded with a log, an NCMD cut in the middle applies nothing. NCMD Reboot publishes one explicit NDEATH (QoS 1).
- **Data (SPB-6, SPB-7, SPB-12, SPB-16, SPB-17):** a DBIRTH of 3 772 B (larger than the 2 KB buffer of esp-mqtt). DDATA only by exception, only with alias, with the deadband. The properties `engUnit`, `engLow`, `engHigh` and `Quality`; a failed read gives `is_null` with Quality 0. The diagnostics in the NBIRTH and every `diagnostics_s`.
- **Time (TIME-1, TIME-2, TIME-3, #160):** UTC timestamps from SNTP. The RTC keeps the time across NCMD Reboot without SNTP. `Time Synced`. No birth timestamp before 2020 with a valid clock.
- **NET-6:** host name `gw01` from `edge_node_id`, and the `_https._tcp` service. QEMU cannot test the mDNS answers.
- **REL-4:** the log lines reach the syslog receiver as RFC 5424, also the warnings while the broker is down.
- **#75:** `/api/status` over HTTPS. **#85:** the configuration, the engine and its payload buffer are in PSRAM.

## failsafe

CFG-1, CFG-2, CFG-3, CFG-6, IO-2. The gateway boots with five rejected `config.json` files: 131 073 B, empty, a syntax error, a schema error, a partition with data that does not mount.

- Nothing starts: no RS485 UART, no MQTT, no NBIRTH, no Modbus request. The check uses a positive signal: the line `nothing is started`, and 6 s later the answer of the shell `status`.
- The LED shows the error, and the ERROR log gives the reason with the path, the line or the column.
- The DOs go off before the configuration loads (IO-2).
- The network starts with DHCP. The web UI and `/api/status` answer with the commissioning password and the reason. `POST /api/modbus/read` and `POST /api/rebirth` answer 409 (#182, #171).
- The test exports the document, corrects it and saves it through the API. The gateway restarts and publishes NBIRTH.
- **#468:** with the partition that does not mount, the shell `config load` formats LittleFS, saves the document (node `GW52`) and restarts. The next boot loads `config.json`. The shell task `console_repl` keeps at least `SHELL_STACK_MIN_B` of its stack free.
- Without a file, the gateway uses the embedded configuration.
- **#280:** a blank `storage` partition with a blank NVS, as after a flash with a full erase and no LittleFS image. The boot formats the partition and starts in commissioning mode: not the example configuration, no NBIRTH, no Modbus request. The shell command `access` gives the mode, the login, the state of each interface and the URL. Its commissioning password and its fingerprint are the values of the boot lines. The next boot mounts the partition and stays in commissioning mode, with the same commissioning password.

## network

Node `GW02`, a separate boot with another configuration.

- **NET-4:** a configuration with `network.wifi` boots in the build without radio, gives a warning, and publishes NBIRTH through Ethernet.
- **NET-7:** IPv6 link-local, SLAAC and static addresses, and `ping fec0::2`.
- **MB-15:** with `allowed_clients: ["192.0.2.0/24"]`, the gateway closes a connection from 10.0.2.2 without an answer.
- **SPB-18:** the template definition `Pump` in the NBIRTH, one instance in each of two DBIRTHs, a DCMD on a member.
- **SPB-18 (#276), the configuration:** the type `Pump` has a parameter of each type. `PumpA` gives three values, and `PumpB` gives none. The type `Valve` of the device `ValveA` has no parameters.
- **SPB-18 (#276), the births:** the definition of the NBIRTH has each parameter with its default. Each DBIRTH has each parameter: the values of `PumpA`, and the defaults for `PumpB`. The definition and the instance of `Valve` have no parameters.
- **SPB-18 (#276), the other messages:** the DDATA has no parameters. The gateway ignores the two parameters of a DCMD.
- **SPB-19:** a `bytes` tag with a NUL in the DBIRTH, and a DCMD of Bytes as one FC16.
- **#201:** two SNTP servers.

## web

Nodes `GW04`, `GW05`, `GW06`: the REST API and the web UI.

- **CFG-4:** 401 without credentials, masked secrets, 400 with the JSON path or the line and column, `dry_run` without a save, 413 above 131 072 B. A valid `PUT` gives an orderly restart with the new node.
- **CFG-4 (#169, #172):** name warnings with their path, errors with the UMH preset, and a device prefix of five levels.
- **CFG-4 (#171):** `POST /api/rebirth` needs the CSRF header, then gives NBIRTH and the DBIRTHs.
- **CFG-6 (#182):** `POST /api/modbus/read` through the bus owner: plain and typed reads, a timeout as 504, refused requests.
- **CFG-6:** `config show` with masked secrets, `mbread`, `rebirth`, `config check` and `config load` in the shell.
- **CFG-7:** the secrets move from `config.json` to the NVS at the first boot. The board build does not encrypt the NVS (#133), and the shell says so. The MQTT password is in plaintext in the NVS partition only. The web password is a hash, so it is in plaintext nowhere in the flash image. The scenario [CFG-7 NVS encryption](#scenarios-of-the-secure-variant) examines the encrypted NVS.
- **CFG-3 (#167, #170, #191, #192, #193, #194, #213, #221):** the lists of the form hold each value of the configuration, and an exported document is valid. The form has `maxlength`, help texts and the topic preview. The page has no `prompt()` and no `confirm()`. A new web password needs a second field. The controls of #221.
- **CFG-3 (#309):** `GET /` sends the page with `Content-Encoding: gzip`, `Cache-Control: no-cache` and an `ETag`. The page decompresses to the `index.html.gz` of the build under test. A request with the `ETag` in `If-None-Match` gets `304` without a body. A request without a credential gets `401`, also with the `ETag`.
- **CFG-3 (#310):** each answer of the mock REST API of the browser tests (`idf/test/web/fixtures/api.json`) has the keys and the JSON types of the answer of the gateway. `null` agrees with each type, and the optional keys of [The REST API](rest-api.md) can be absent. The answers of the gateway go to `webui-api.json` in the work folder, for an update of the fixtures.
- **CFG-3 (#320), the write answers:** `writes` in `fixtures/api.json` has the status and the body of each write that the mock answers. The scenario sends the writes that do not restart the gateway or erase data, and the writes of `PUT /api/config`. These are the dry run with warnings, the refused document, the save, `POST /api/config?restore_prev=1` (404), identify, rebirth, DO/8, the Modbus test read and the log level. The status of each answer must be the status of the fixture. The keys and the JSON types must agree in the two directions: a key that only the gateway gives is also a difference. The answers go to `webui-writes-web.json` in the work folder.
- **CFG-3 (#276):** the validation accepts a device type with a parameter of each type and a device with values. It refuses a text for a `float64` parameter at `devices[n].params.<name>`, a ninth parameter at `device_types[0].params`, and `params` on a device without a type at `devices[0].params`. The page has the controls of the parameters.
- **#226:** the served page has the IPv4 normalization of the Configuration tab. The validation refuses `192.168.001.010` in `network.dns` and `010.000.000.001/08` in `modbus_tcp.allowed_clients`, at their paths. It accepts the values that the web UI writes: `192.168.1.10` and `10.0.0.1/8`.
- **#222:** the served page has the code that opens a closed card at a validation error and at "Go to the field". The script `idf/tools/docs_shots.py` has the browser test of the same rule (the shot `validate-error`).
- **#199, #200, #206, #207, #208, #212, #216:** the live log and its levels, the gateway labels, identify, the simulated Wi-Fi scan, the heap and temperature in `/api/status`, the local unit without `local_writes`.

## reset

Nodes `GW07`, `GW08`, `GW09`, `GW10`, `GW11`: the BOOT button, commissioning and the access point.

- **CFG-5:** `boot 1` held for 10 s gives a mark at 2 s and at 10 s (the log, the LED and the beeps). While the button stays down after 10 s, nothing is erased and no NDEATH comes. `boot 0` then gives the factory reset (#292): no beep between the release and the erase (#316), an orderly NDEATH, commissioning mode, no block of the old configuration in the partition. The old web password gives 401, and the new commissioning password works.
- **NET-5:** a 2–10 s press starts the access point. The 1 beep at 2 s comes before the release (#292). The release gives no beep (#316).
- **#120 claim window:** no window with a web password set. In commissioning, the gesture opens the window for its time. Only a client of the access point can set the password, with the CSRF header. After the set, the window is closed. The password is in no log line.
- **#187:** the WPA2 PMK of the access point is the web password, and a factory reset removes it. `POST /api/ap/stop`, and the stop after the idle time.
- **#248 (`GW09`):** an NVS with the hash of a web password and no PMK, made with `nvs_partition_gen.py`. The access point uses the commissioning password, and the log shows the warning. The same password as a new value of `web.password` gives the PMK. This check does not run in the secure variant.
- **#203, #209:** the factory reset by the shell and the API, and the restart into safe mode on request.
- **#320:** the answers of `POST /api/ap/stop`, `POST /api/restart`, `POST /api/restart?safe=1` and `POST /api/factory-reset?confirm=1` have the status, the keys and the JSON types of `writes` in `idf/test/web/fixtures/api.json`, as in [web](#web). These writes restart the gateway or erase data, so the scenario `web` does not send them.
- **#266 (`GW10`):** a power cut during a factory reset, at two points: after the erase of LittleFS, and after the erase of the NVS. The emulator-only command `resetcut <step>` stops the firmware after that step, and the harness ends QEMU. The next boot completes the reset and restarts in commissioning mode. It loads no configuration and publishes no NBIRTH, the old web password gives 401, and the flash has nothing of the old configuration and of the old secrets. The host test `test_freset` examines each cut point. After these checks, one more boot on the flash of the cut after the erase of the NVS runs a full shell `factory-reset` in commissioning mode. The shell task `console_repl` keeps at least `SHELL_STACK_MIN_B` of its stack free (#468).
- **#280 (`GW11`):** with a web password set, the shell command `access` gives the login with the web password and no commissioning password. `web-password remove` gives an orderly restart: the old password gives 401, the commissioning password of `access` opens the web UI, the PMK is not in the NVS, and the exported configuration is the same. The commissioning password is in no syslog datagram and in no line of the live log. A second `web-password remove` changes nothing and does not restart the gateway.
- **#74:** a boot with the DO expander absent: the retry gets an answer, and all DOs are off.
- **#192, #193:** `ap.request_via_ap` is true after `claimsim 600 eth`.
- **#274 captive portal:** with `claimsim 600 eth`, the Ethernet is the interface of the simulated access point. The DNS server answers an A query with the address of that interface, and an AAAA query with no records. The probes of Android, iOS and Windows and a request for another `Host` on the HTTP port get a `302` to `/portal`. The guide page has the node name, the address of the secure web UI, its mDNS address, the button and the certificate note. It has the note of the open access point only during the claim window, and no form, no password field and no secret. The address of the gateway on the HTTP port still redirects to HTTPS, and the stack of `httpd_redirect` keeps its threshold. After the stop of the access point, there is no DNS answer, and the HTTP port gives the usual redirect to HTTPS. The same applies with the Ethernet as a plant interface (`claimsim 600`).

## tls

MQTT-4, MQTT-5 and the memory checks of #80, #84 and #91.

- **MQTT-4:** TLS 1.3 with the CA from LittleFS, and the name verified against the SAN. A wrong `server_name` and an expired certificate (#70) give a clear log line, and no session. A CA file that is not in LittleFS gives no connection attempt.
- **MQTT-5:** mutual TLS 1.2 with a client certificate. Without the client certificate, the broker cuts the handshake.
- **#441 (`GW12`):** the key exchange groups, read at the server side of each connection (a TCP relay of the harness reads the clear handshake messages):
  - The MQTT client offers the client list (13 groups, P-384 first) with one P-384 key share. mosquitto selects P-384 without a HelloRetryRequest.
  - The HTTPS server, with `openssl s_client`: a TLS 1.3 client with X25519 and P-384 and an X25519 key share gets a HelloRetryRequest for P-384, then P-384. A TLS 1.2 client gets P-384. A client with only X25519 or only P-256 gets no session. The default groups of OpenSSL must also give a session.
  - The stacks of the web tasks after these handshakes (#110).
  - A broker with X25519 only (a TLS server of the harness in front of the plain listener): the MQTT client gets a HelloRetryRequest for X25519 and connects again.
- **#445 (`GW12`):** the card **Security of the connections**. `GET /api/status` and the shell command `status` give the group and the TLS version that the broker side read. They give the certificate of the broker and its CA file. They also give the TLS 1.3 connection of the request, with a group of the server list, and the certificate of the gateway. After the HelloRetryRequest of the broker with X25519 only, the group is x25519 with the mark of a 256-bit curve.
- **#448 (`GW12`):** the TLS 1.3 session resumption of the HTTPS server, at the client and at the server side of each connection:
  - A TLS 1.3 client gets a NewSessionTicket. Its next 5 connections resume the session with `psk_dhe_ke`: the ServerHello has a `pre_shared_key` and a P-384 key share.
  - A client with X25519 and P-384 and an X25519 key share resumes after the HelloRetryRequest for P-384. A client that offers `psk_ke` and `psk_dhe_ke` gets `psk_dhe_ke`. A TLS 1.2 client gets no ticket and no resumption. A TLS 1.2 ClientHello of the harness with a TLS 1.3 ticket gets a `handshake_failure` alert. The same ClientHello without a ticket gets a full handshake.
  - The log of the run gives the median time of a full handshake and of a resumed handshake. QEMU calculates SHA and AES in software, so these times are not the times of the board.
  - The stacks of the web tasks after the resumed handshakes (#110).
  - After a restart of the gateway, the harness waits for the log line of the new ticket keys. Then the client offers its old ticket. The server does a full handshake without an error, and the client gets a new ticket.
- **#221:** PEM files loaded from the web UI, the limits, `DELETE /api/files/<name>`, and the check that the client key agrees with the client certificate.
- **#443 (`GW15`):** the limits of the PEM files.
  - The harness loads a CA file of exactly 32768 bytes (RSA-4096 certificates and the E2E CA) with `PUT /api/files`. After a restart, the gateway connects to the TLS broker with it. `GET /api/files` gives the subject of each certificate of the file.
  - The gateway refuses a file of 32769 bytes.
  - The harness fills the worst case: 16 PEM files of exactly 393216 bytes together. Each file of the fill holds many certificates.
  - `GET /api/files` then lists each certificate of each file (up to 81), and the stack of the web server stays above its threshold (#110).
  - The gateway refuses a replace that goes above the total. In the worst case, the partition still has the space of four configuration documents of `CONFIG_GW_CONFIG_MAX_BYTES`.
- **#80 (`GW29`):** the memory thresholds at the worst case (refer to [Memory thresholds](e2e-harness.md#memory-thresholds)), and the stacks of the web tasks (#110).
- **#91:** the validated document prints into one block of its size.
- **#84 (`GW30`):** `validation hold 12000` keeps the validation at its peak while the relay cuts the MQTT connection. The TLS 1.3 reconnection completes during the validation, and the `PUT` answers 200.

## failover, mqtt5 and max_packet

- **failover (MQTT-6, `GW17`):** the primary broker is down at the boot, so NBIRTH goes to the backup. The return to the primary after `primary_return_s`. A second failure of the primary.
- **mqtt5 (MQTT-8, `GW18`):** an MQTT 5 session, NCMD Rebirth through the v5 subscription, and the will at a cut. #155: NCMD Reboot sends DISCONNECT with the reason code 0x04. #164: a failed NBIRTH of a rebirth ends the session. #186: the new session does not send the NDEATH of the old session again.
- **max_packet (`GW26`):** #73: a DBIRTH larger than the Maximum Packet Size of the broker (2 600 B) is not published, and the connection stays. #76: that DBIRTH is not built again at each change. #78: a `config check` half pasted during the boot does not hold the boot back.

## phost

SPB-13 primary host, nodes `GW19` and `GW48`.

- A retained STATE `false` holds the NBIRTH. `true` gives NBIRTH. An old `false` has no effect. `false` gives NDEATH and a disconnect, and the next session waits.
- **#144 item 6, #223:** without `ota.mqtt`, the NBIRTH has no `Node Control/Boot Other Slot` and no `Node Control/Firmware Update`, and the gateway refuses the NCMD.
- **With backup brokers (#156, #157, #186):** a valid STATE `false` moves to the next broker at once (`tck-id-operational-behavior-edge-node-termination-host-offline-reconnect`). Each broker has its own STATE timestamp. Nothing of the old MQTT session goes out after the new CONNECT (`tck-id-operational-behavior-primary-application-state-with-multiple-servers-walk`).

## sf, sf spill and stack margin

- **sf (SPB-14, `GW20`):** the relay removes the broker while values change. At the return: NBIRTH, DBIRTH, then historical DDATA and NDATA with `is_historical`, in timestamp order. The ring holds 1 000 samples in PSRAM in this build (40 000 on the board).
- **sf spill (`GW23`), #31, #124, #134, #152, #248:** a LittleFS directory takes the place of the card. The boot deletes the extent files beyond the ring in bounded steps. The files that are not of the ring stay as they were. An outage of 40 s spills to the card, and all samples come back in order. A power cut while offline: the recovery finds the ring, and the replay sends each sample one time.
- **#136:** a planned restart while offline moves the RAM ring to the card, and the samples come back one time.
- **#145, #141:** a change outside the configuration hash keeps the ring. A tag rename starts a new ring, and the RAM ring is not moved.
- **#139, #137:** `POST /api/card/format` with its auth, CSRF and confirmation, the status objects, and a simulated format in its own task.
- **stack margin (`GW27`):** DCMDs on a template member and on Bytes, a diagnostic NDATA, and a replay of an instance. The type `Pump` has a parameter of each type, and one more with the longest name and the longest text (#276). The `sparkplug` stack keeps at least 1 KB free.

## https

Node `GW22`.

- **#64:** the certificate generated at the first boot, its fingerprint on the console, HTTP only redirects (301 for GET, 308 for PUT), and the login limit per address (429 with `Retry-After`).
- **#100 CSRF:** each write without `X-Requested-With`, or from another origin, gets 403, also with a wrong password. The web UI still works.
- **#106:** a refused 1.5 MB upload is cut early, and a `GET` on another session answers fast. An authenticated upload that is not an image is discarded completely.
- **#110:** a slowloris client does not stop a `GET`, and the stack thresholds of `httpd`. `--web-stress N` adds N rounds of cut sessions, `PUT`s and uploads.
- **#291:** a client with only TLS 1.2 gets its session (ECDHE-ECDSA), and a client with TLS 1.2 and 1.3 gets TLS 1.3. A TLS 1.2 client with only ECDHE-RSA suites gets its refusal before the watchdog. A client that stops in its TLS handshake does not close the keep-alive session of another client: the watchdog closes only the session in the handshake.
- **#450:** 30 clients each send a TLS 1.3 ClientHello with only X25519 and close the connection, one at a time. The server has no X25519, so each handshake fails before its key exchange. This is more than the sockets of lwIP. Each handshake must give one `session creation failed` on the console. Then three keep-alive HTTPS sessions at the same time answer two requests each on the same socket, and the HTTP redirect answers. Thus no socket of a failed handshake stays open. This check does not find the double `close()` of ESP-IDF v6.1. The check of #64 finds it: without the close function of the HTTPS server in `gw_web.c`, its `PUT` often gets no answer.
- **#205:** the web certificate of the plant: `GET`, `dry_run`, load, restart, and `POST /api/web/certificate/new`. The certificate of the plant has an EC P-256 key, and the gateway accepts it. The new self-signed certificate has an EC P-384 key. The `POST` makes the key in the task of the HTTPS server. After it, the stack of that task must have its minimum free space.
- **#442:** the self-signed certificate of the first boot has an EC P-384 key and an ECDSA signature with SHA-384. The check reads `key_type` of `GET /api/web/certificate` and the certificate that the server presents. The log gives the time to make the key and the certificate. The scenario `tls` (#448) gives the time of a full handshake with this certificate.

## time

Issue #160, node `GW31`. Without SNTP and with the RTC OS bit set:

- NBIRTH and DBIRTH go out, but no NDATA or DDATA comes. `/api/status` gives `time.valid` false.
- `POST /api/time` refuses a request without the CSRF header, a wrong password, a time before 2025 and a bad body. With the time of the browser, it gives a rebirth with UTC timestamps.
- A late SNTP gives a rebirth with `Time Synced` true. `POST /api/time` over a clock that SNTP synchronises gives 409.
- The answer of the accepted `POST /api/time` has the status, the keys and the JSON types of `writes` in `idf/test/web/fixtures/api.json`, as in [web](#web) (#320). The scenario `web` has SNTP, so its `POST /api/time` gets 409.
- No NDATA or DDATA has a timestamp before 2020.

## slow

Issue #59, node `GW21`. The relay runs at 700 B/s. A publish that goes past the budget (2 s in the QEMU build) is cut. The connection closes with no panic, and a new NBIRTH comes on the fast link.

## FW-1 OTA by NCMD

Node `GW40`, with its own broker and HTTPS image server.

- The NBIRTH has `Node Control/Firmware Update` and `Firmware Update/State`.
- Refused without a restart: an `http://` URL, an image that fails the checksum, a URL over 255 characters (#87). The images of this scenario have no signature, as the images of a release. The scenario [FW-2 OTA signature](#scenarios-of-the-secure-variant) examines the signature check.
- **#111:** a rejected web upload while the bus task floods the console: the parks of core 1 end, and the flood continues.
- **#98:** a download cut at 300 000 bytes gives a `failed` state with the count, and no restart.
- **#454:** a number of updates by NCMD (`OTA_404_ATTEMPTS`), each with a `Firmware SHA-256`, each to a different URL that gets 404. Each gives a `failed` state with its URL, so each state differs from the last state and gives an NDATA. Then the `sparkplug` stack keeps at least 1 KB free (`STACK_MARGIN_B`). The value includes the earlier attempts of this scenario. The attempts repeat one path, because an interrupt at the deepest call adds its frame to the stack of the task.
- **#454, limit:** after a restart, the shell cannot read the stack of the old image, so the check comes before the last update. The last update runs the same steps in the `sparkplug` task, and then the restart. Each restart runs the same code. With the spill on, the restart logs the stack after a complete flush to the card ([sf, sf spill and stack margin](#sf-sf-spill-and-stack-margin)). No check measures the NDEATH and the DISCONNECT after that log.
- An update by NCMD with the CA from `ota.ca_file`: progress, `testing`, then `installed` by the self-check. After a power cut, the image stays.
- **#454:** after this update, the `sparkplug` stack of the new image keeps at least 1 KB free. This value starts at the boot of the new image. The new image does not do an update by NCMD.
- **#445:** after the updates that got 404, `GET /api/status` gives the last handshake of the download: the group and the TLS version that the image server read, the certificate of the server and `ota.ca_file`.
- **#441:** each connection of this download offers the client list (13 groups, P-384 first) with one P-384 key share, and the image server selects P-384 without a HelloRetryRequest. The download task logs the margin of its stack.

## FW-1 OTA by web upload

Node `GW45`, with its own boot (#233), so the upload goes into `ota_1`.

- **#215:** an upload with a wrong `X-Image-SHA256` is refused, with no restart.
- During a trial, the other-slot button, NCMD `Boot Other Slot` and a configuration save get 409. The self-check installs the image.
- A panic during the trial of the next update makes the bootloader boot the earlier image. The NBIRTH gives the cause.
- **#144:** the "Restart into" button (`POST /api/firmware/other`) boots the image of the other slot on trial.

## OTA trial scenarios (default variant)

- **issue #112 park in a long RS485 transaction (`GW47`):** with a 5 s timeout, 5 retries and a silent `Meter1`, core 1 parks in the middle of the transaction, between two attempts.
- **issue #97 OTA trial wiring:** #144 items 1 to 3: an image from normal mode that rejects the configuration goes back at once (in less than half of the self-check time). An image from recovery mode, or forced, stays. The pre-flight check refuses before any write. An image installed from commissioning stays after a power cut. #146: the configuration from before an update, and the button of the earlier version.
- **issue #144 OTA self-check (`GW43`):** item 1: an image whose broker is down is installed by its self-check. Item 4: three crashes in a row start safe mode, and safe mode accepts a new image.

## Scenarios of the secure variant

These scenarios run only on the secure build (`E2E_SECURE=1`, `sdkconfig.qemu-secure`). No build for the board has the NVS encryption or the signature check of an OTA image (#133, #261).

- **CFG-7 NVS encryption (`GW51`):** the first boot of a device with a blank eFuse KEY5. The MQTT password and the web password are in `config.json`. That boot generates the NVS keys, burns the HMAC key in the eFuse file of QEMU, and moves the secrets to the encrypted NVS. The broker requires the MQTT password. No secret is in plaintext in the flash image. The next boot reads the secrets with the key of the eFuse: it generates no key, and the eFuse file does not change.
- **issues #67/#94 NVS migration (`GW41`):** an unencrypted NVS meets the encrypted build, and the harness cuts the power at four points of the migration. The last boot completes it with `(0 skipped)`, connects with the password from the NVS, and leaves nothing in plaintext. #97: the first boot burns KEY5 in the eFuse file of QEMU, and no later boot does it again. #104, #108, #109: a boot with the copy out of reach opens no NVS and formats nothing. `config load discard-nvs-copy` is the way out. It formats LittleFS on the stack of the shell task `console_repl`, which keeps at least `SHELL_STACK_MIN_B` free (#468).
- **issue #109 full unencrypted NVS (`GW44`):** an unencrypted NVS with no free page is still migrated.
- **issue #94 OTA to NVS encryption (`GW42`):** an OTA from the board build, which has no NVS encryption, to the secure build. The board build checks no signature, so it accepts the signed image. The trial image keeps the NVS unencrypted. A panic rolls back, and the old image connects with its password. With the broker up, the self-check installs the image, and that boot migrates. #102: an update back to the build without NVS encryption is refused before the image is set to boot. The harness signs that image with the key of the secure build, so only its capabilities block refuses it. This scenario needs the board build `build-qemu-psram` (`E2E_BOARD=0` skips it).
- **FW-2 OTA signature (`GW50`):** the secure build requires an OTA image with a signature of the key of the running firmware. An update by NCMD to an image with a correct checksum and no signature fails after the download. An update by NCMD to an image signed with another key fails in the same way. In the two cases, the signature check trusts no key, and the gateway does not restart. A web upload of an image signed with the key of the build gets 200 and passes the signature check. The image starts on trial, and its self-check installs it.

## issue #135 no PSRAM

The PSRAM build on QEMU without the PSRAM model. The gateway runs the fault mode: the log, the shell and `/api/status` give the fault. The network and the HTTPS server run. There is no configuration, no polling, no MQTT and no panic.

## Optional scenarios

A full run and the CI groups do not run these scenarios (`OPTIONAL` in `scenarios.py`). Each runs only when `--only` names it. Without its tool, it shows `[SKIP]`.

### umh: UMH Core interoperability (#175)

The scenario runs the real benthos-umh v0.16.2 (commit `0d3a203`), the program of the UMH Core bridges. It needs `E2E_BENTHOS_UMH=<binary>`.

The harness reads the input section and the `tag_processor` of the bridge from [Connect the gateway to UMH Core](../how-to/connect-to-umh-core.md). Thus the test uses the configuration that the document gives. Only the output changes: files of JSON lines in place of `uns: {}`.

- Bridge A: the configuration of the how-to (`role: "secondary_active"`), with three outputs: the input, the `tag_processor`, and the `tag_processor` without the timestamp line.
- Bridge B: `include_edge_node_in_location: true` and `secondary_passive`.
- Gateway `acme:berlin:gw01`: the UMH preset, store & forward, a relay, a `device_prefix` of six levels, a device with each scalar type and a `bytes` tag, a typed device, and a device that never answers. The type of the typed device has parameters (#276).
- Gateway `acme:berlin:gw02`: the same devices without the UMH preset.

The checks assert what v0.16.2 does, also its limits. Thus a new UMH version that changes its behaviour makes a check fail. The measured behaviour is in [UMH names and topics](umh-names-and-topics.md) and in the how-to.

Not tested: the downsampler (`late_policy`), the `uns` output into Redpanda, the role `primary` (#177), and a DDEATH.

### tck: the Sparkplug TCK (#176)

The scenario runs the seven tests of the Edge Node profile of the Eclipse Sparkplug TCK 3.0.0, with MQTT 3.1.1 and MQTT 5. It needs `E2E_TCK_DIR` (from `tools/e2e/tck_setup.sh`). The procedure is in [Run the Sparkplug TCK against the gateway](../how-to/run-the-sparkplug-tck.md). The known FAILs of the TCK and their causes are in [Sparkplug behavior](sparkplug-behavior.md#the-sparkplug-tck-edge-node-profile-176).

The configuration of the gateway has `Meter1` (unit 1, tags with aliases, also the UInt32 tag `Hours`), `Pump1` (unit 2, a template instance), the primary host `TCKHost` that the TCK simulates, and `diagnostics_s` 0. The type `Pump` has a parameter of each type, and `Pump1` gives three values (#276). Each test gets a new HiveMQ and a new boot of the gateway.

The TCK web console only sends `NEW_TEST` and `END_TEST` on `SPARKPLUG_TCK/TEST_CONTROL`, and shows the prompts to the operator. The scenario does the steps of the operator:

| Test | Steps of the scenario |
|---|---|
| SessionEstablishmentTest | Start the test, then boot the gateway. The test ends at the last DBIRTH |
| SessionTerminationTest | Boot. After the DBIRTH, stop the Modbus slave (DDEATH). Then `restart` in the shell (NDEATH and DISCONNECT) |
| SendDataTest | Boot. After the DBIRTH, set `di 1 1` (NDATA) and change `Voltage` (DDATA) |
| SendComplexDataTest | The same as SendDataTest. The test ends when each of its assertions has a result |
| ReceiveCommandTest | Boot. The TCK sends the NCMD rebirth and disconnects the gateway |
| PrimaryHostTest | Boot the gateway first, and wait until it waits for its primary host. Then start the test |
| MultipleBrokerTest | Start a mosquitto on port 1884 (the backup broker of the gateway). Start the test, then boot |

A check fails when an assertion is FAIL and the harness cannot prove a known cause (`KNOWN_RULES` in `tools/e2e/tck.py`). A NOT EXECUTED result is not a failure, with one exception. The checks of SendDataTest and SendComplexDataTest fail when a template parameter assertion is not PASS (`REQUIRED_PASS` in `tools/e2e/tck.py`, #251). The TCK examines these assertions only when a definition has a parameter, and the firmware adds none. Thus the configuration of the scenario gives the parameters (#276). Each run examines only the assertions of its MQTT version (for example `tck-id-principles-persistence-clean-session-50` and `-311`).

#### Limits of the TCK that the scenario works around

- The message monitor of the TCK keeps the last bdSeq of each edge node for the life of the broker. The gateway starts at bdSeq 0 at each boot (`tck-id-topics-nbirth-bdseq-increment`). A second boot on the same broker gives a false FAIL. Thus each test gets a new HiveMQ.
- SendComplexDataTest ends alone only when each of its assertions has a result. The template parameters of the configuration give a result to the parameter assertions (#276), so the test ends alone. If a test gives no result before its time limit, the scenario sends `END_TEST`, as an operator does with "Stop Test".
- After the NCMD rebirth, the TCK fails `tck-id-operational-behavior-data-commands-rebirth-action-1` for each NDATA or DDATA before the NBIRTH, also a message that was already on its way. `diagnostics_s` 0 and constant register values keep the gateway quiet during the test.
- The TCK clients connect to `tcp://localhost:1883`, a fixed address. Thus HiveMQ listens on 127.0.0.1:1883 in the network namespace of the harness.
- Sometimes the TCK extension stops at `Creating new host "TCKHost"`, and the test gives no result. The simulated host connects to HiveMQ from inside the publish interceptor of the extension, and that connection does not return. When a test gives no result, the scenario runs it one more time with a new HiveMQ and a new boot, and records this in `retries` of `results.json`. A test with a result is never repeated.
- `Meter1` has the UInt32 tag `Hours`. It gives the known FAIL of the DBIRTH assertions, which the harness must explain (refer to [UInt32 in `int_value`](sparkplug-behavior.md#uint32-in-int_value-two-fails-of-the-tck-300)).

### downgrade: an earlier image on newer data (#148)

A rollback or a manual downgrade runs an earlier image on the data that a later image wrote. A library update can change a format that the earlier image cannot read: the LittleFS disk version, the NVS page format, `otadata`, the app descriptor or the partition table.

1. The image under test boots on a new flash. It saves a configuration with an MQTT password and a web password, and runs in normal mode. The secrets go to the NVS.
2. The harness writes the app image of the earlier release over `ota_0`. The bootloader, `otadata`, the NVS and LittleFS stay as the later image left them.
3. The earlier image must start in normal mode with the same configuration (`GET /api/config`) and the secrets. Its broker requires the MQTT password, and the web UI must accept the web password. The bdSeq is in RAM only (#161), so the scenario does not examine it.

The scenario needs `E2E_DOWNGRADE_REF=<git ref>`. Before the tag `v1.0`, use the commit before the change. Each change that updates `littlefs` or ESP-IDF must pass this test in the PSRAM variant and in the default variant. If the earlier image cannot read the data, the pre-flight check must refuse that downgrade (refer to [The pre-flight check](firmware-updates.md#the-pre-flight-check)).

`run_e2e.sh` builds the earlier image from the sources of the ref, with the configuration of the variant of the run (#261):

- In the PSRAM variant and in the default variant, the two images have the configuration of the board. The NVS is not encrypted. This is the downgrade that a board does.
- With `E2E_SECURE=1`, the two images are secure builds, and the NVS is encrypted. This run is optional. It examines that the earlier image reads an encrypted NVS with the key of the eFuse file.
- A ref from before #261 has no `sdkconfig.qemu-secure`, and its `sdkconfig.qemu` has the NVS encryption and the signature check. For such a ref, the script adds an overlay that sets the two functions to off, except with `E2E_SECURE=1`. Thus an earlier image never meets an NVS of the other type, which would start a migration and not a downgrade.
- A ref with #311 makes its web UI page with Node.js. The script does not give it `GW_WEB_PAGE`, because that page agrees only with the sources under test. Without Node.js, for example in the E2E image, make the page of the ref first. Run `npm ci --prefix <worktree>/idf/tools/web --ignore-scripts` and `npm run build --prefix <worktree>/idf/tools/web`, in a Node.js container. The worktree is `build-downgrade/<commit>/`. When the build of the ref fails without Node.js, the script gives the two commands.
- The script keeps the earlier image in `build-downgrade/<commit>/` and uses it again in a later run. At each run, it examines the `sdkconfig` of that build. When the two functions do not agree with the variant, the script builds the image again. An image that a script from before #261 made is such a case.

An image from before the NVS records of #144 (for example the commit `761edf8`) ignores the NVS keys that it does not know (`fw_last`, `cfg_prev`). It reads `lkg_net` as a raw struct with a size check, so it does not use the new record.
