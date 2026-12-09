# TLS key exchange

This page gives the key exchange groups of each TLS connection of the gateway (#441, stage 1 of #413). It also gives the result with a peer that does not have the first group of the gateway.

## Groups

The firmware keeps the two lists in one place: [`gw_tlsgroups.c`](https://github.com/tmijail/mqtt-rs485-gateway/blob/main/idf/components/gw_core/src/gw_tlsgroups.c) of `gw_core`. The values are the IANA code points of TLS.

| Connection | Role of the gateway | List | Groups, in order of preference |
|---|---|---|---|
| MQTT broker (`mqtt.tls`) | Client | Client list | `secp384r1` (P-384), `x25519`, `secp256r1` (P-256), `x448`, `secp521r1` (P-521), `brainpoolP256r1`, `brainpoolP384r1`, `brainpoolP512r1`, `ffdhe2048`, `ffdhe3072`, `ffdhe4096`, `ffdhe6144`, `ffdhe8192` |
| Image server of a firmware download (`ota`) | Client | Client list | The same as the MQTT broker |
| Web UI and REST API (HTTPS) | Server | Server list | `secp384r1`, `x448`, `secp521r1`, `brainpoolP256r1`, `brainpoolP384r1`, `brainpoolP512r1`, `ffdhe2048`, `ffdhe3072`, `ffdhe4096`, `ffdhe6144`, `ffdhe8192` |

- The client list has each group of the default list of Mbed TLS 4.1 in this build. Only the order is different: P-384 is the first group.
- The server list is the client list without X25519 and P-256 (decision of the product owner, 2026-12-06).
- The Brainpool groups have the code points 26 to 28 (RFC 7027). Mbed TLS sends these code points also in TLS 1.3.
- No list has a post-quantum group. Refer to [Known limitations](known-limitations.md#tls-mqtt-4-mqtt-5).
- A change of a list needs a decision of the product owner. Issue #413 has the inventory of the cryptography of the gateway.

## Clients

The MQTT client and the OTA client use the client list.

- The client sends a key share only for the first group of its list. Thus the order of the list decides the group.
- A server with P-384 selects P-384. The handshake has no added round trip.
- A server without P-384 sends a HelloRetryRequest for a group of the client list. The client then sends a key share for that group. This adds one round trip.
- In TLS 1.2, the server selects a group from the list of the client.

## HTTPS server

The HTTPS server uses the server list.

- **TLS 1.3:** The server takes the first key share of the client that is in the server list. When no key share is in the server list, the server sends a HelloRetryRequest. The HelloRetryRequest asks for the first group of the client list that is also in the server list. Thus the order of the client decides, not the order of the server.
- **Browsers:** A browser sends a key share for X25519, and often one for X25519MLKEM768. Neither group is in the server list. Thus the server sends a HelloRetryRequest, and a client with P-384 before X448 and P-521 gets P-384.
- **OpenSSL:** The default list of OpenSSL 3.0 to 3.5 has X448 before P-384. Thus `curl`, Python and `openssl s_client` get X448 with their default settings.
- **X448 and the NSA advisory:** The NSA advisory (CNSA) accepts P-384 and P-521 for ECDH, not X448. X448 stays in the server list (decision of the product owner, 2026-12-06, #441). Without X448, an OpenSSL client gets P-521. The measurements on the board that support this decision are in #441.
- **TLS 1.2:** The server selects the first group of the server list that the client has.
- **No common group:** A client with only X25519, only P-256 or only these two groups gets no session. A client with only post-quantum groups, for example X25519MLKEM768, also gets no session. The server closes the connection without a TLS alert. RFC 8446, section 4.1.1, asks for a `handshake_failure` or an `insufficient_security` alert. The cause is in Mbed TLS: `ssl_tls13_write_hrr_key_share_ext()` stops the handshake, but it does not set an alert (#446). The Mbed TLS project has this defect in its issue 10892. The gateway does not change this behavior of Mbed TLS.

Why the server has no X25519 and no P-256: in TLS 1.3, the order of the server list cannot change the result for a client with an X25519 key share. The measurements on the board are in #413.

## Session resumption (#448)

The HTTPS server resumes a TLS 1.3 session with a session ticket. The product owner decided this on 2026-12-08, with the values of the table below (#448, decision 10 of #413). The Kconfig option `GW_WEB_TLS_TICKETS` enables or disables it. It is enabled by default. The option is available only with the Mbed TLS options of the table below and with `MBEDTLS_HAVE_TIME`. The ticket and certificate hooks of esp-tls must be off. These options are required options of the build.

A resumed handshake has no Certificate and no CertificateVerify. Thus the server does not sign. The resumed handshake keeps its ECDHE key exchange with the server list, and the HelloRetryRequest of a browser stays.

| Item | Value |
|---|---|
| TLS 1.3 key exchange modes | The certificate handshake and `psk_dhe_ke` (a PSK with ECDHE). This mode keeps forward secrecy |
| `psk_ke` (a PSK without ECDHE) | Off at run time and not in the build (`MBEDTLS_SSL_TLS1_3_KEXM_PSK` off). A client that offers `psk_ke` and `psk_dhe_ke` gets `psk_dhe_ke` |
| Early data (0-RTT) | Off (`MBEDTLS_SSL_EARLY_DATA` off) |
| TLS 1.2 | No resumption. A TLS 1.2 resumption has no new key exchange. The server sends an empty ticket (RFC 5077, section 3.3) and keeps no session cache. A TLS 1.2 ClientHello with a valid ticket of the server stops the handshake with a `handshake_failure` alert. An invalid ticket gives a full handshake |
| Tickets for each handshake | One NewSessionTicket after each full or resumed handshake |
| Cipher of the ticket | AES-256-GCM (PSA), the ticket module of Mbed TLS (`ssl_ticket.c`) |
| Ticket key | Two keys from `psa_generate_random()`, that is `esp_fill_random()` (refer to `gw_rng.h`). The web server makes them when it starts, after the start of the network |
| Location of the key | RAM only, in the PSA key store, which gets its memory from the PSRAM. The key is not in NVS or LittleFS. A restart makes all tickets invalid, and the client then does a full handshake |
| Lifetime | `GW_WEB_TLS_TICKET_LIFETIME_S` (default 3600 s) for a ticket and for the active key. When the active key is older, Mbed TLS makes a new key. It keeps the earlier key for the tickets that it encrypted. The new key gets its memory in the PSRAM at run time, one time for each lifetime. This is the only allocation of the tickets after the start (REL-2) |

- **A failed ticket write:** for example, no memory for the new key of a rotation. That handshake fails after the Finished of the client, and the log gives an error line for each failed handshake. For one lifetime after the failure, the new sessions get no ticket and cannot resume, so they are full handshakes. After a failed rotation, Mbed TLS makes its next key in that time. `gw_tlsticket_key_kept()` of `gw_core` uses the same rule and the same clock as Mbed TLS. This rule only sets the time of the next try.
- `gw_webtls.c` keeps all these choices in one place. Its wrapper of `mbedtls_ssl_config_defaults` sets the modes and the ticket callbacks for each configuration of the server endpoint.
- **ESP-IDF v6.1 with dynamic buffers:** the wrapper of `mbedtls_ssl_setup` in ESP-IDF does not copy the count of tickets of the configuration into the handshake. Without a correction, the server sends no NewSessionTicket. The certificate callback of the server configuration in `gw_webtls.c` sets the count at each ClientHello. It does not select a certificate.
- **A ticket in TLS 1.2:** each ticket holds a TLS 1.3 session. The TLS 1.2 code of Mbed TLS does not examine the version of the session in a ticket. The same callback stops a TLS 1.2 handshake when the server accepts its ticket, with a `handshake_failure` alert. Without the callback, the server resumes that handshake without a key exchange.
- The key rotation uses the wall clock. A step of the clock forward past the lifetime, or back before the time of the key, gives a new active key at the next ticket. The first SNTP synchronization is an example. The tickets of the earlier key stay valid. The age of a ticket uses the monotonic clock.
- The firmware does not log a resumption. The E2E reads the `pre_shared_key` extension of the ServerHello at the other end of the connection.

## Where the firmware sets the groups

- **MQTT client:** `tls_attach()` in `gw_edge.c`. This is the `crt_bundle_attach` hook of esp-tls. esp-tls calls it for each connection, before the handshake. `esp_tls_cfg_t` of ESP-IDF v6.1 has no field for the groups.
- **OTA client:** `ota_tls_attach()` in `gw_fw.c`, the same hook. It also gives the CA to mbedTLS: the CA file (`ota.ca_file` or `mqtt.tls.ca_file`) or the bundle of public CAs. The download task parses the CA file before the first connection.
- **HTTPS server:** `gw_webtls.c` wraps `mbedtls_ssl_config_defaults` (`--wrap` of the linker). The wrapper sets the server list after this function, only for the server endpoint. `esp_https_server` gives no hook with the TLS configuration before the handshake.
- **Check at boot:** At each boot, in each mode, `main` calls `gw_tls_check_groups()` of the component `gw_tls` one time, before a TLS connection. It compares the lists with the groups of the mbedTLS build (`mbedtls_ssl_get_supported_group_list()`). The check does not depend on the web server: the MQTT and OTA clients also run with `web.enabled` false. On a difference, the log gives one error line with the tag `tls`: `the key exchange groups of the build differ from the lists of issue #441`. No test examines this line.
- **Build:** `MBEDTLS_SSL_PROTO_TLS1_3` and `MBEDTLS_ECP_DP_SECP384R1_ENABLED` are required options. Refer to [Build configuration](build-configuration.md#the-required-options).

The firmware does not log the group of a connection. Mbed TLS 4.1 has no public function that gives it. The card **Security of the connections** gets it with a linker wrap. Refer to [How the firmware gets the values](#how-the-firmware-gets-the-values). The E2E reads the group at the other end of the connection, and compares it with the card.

## Security of the connections

The card **Security of the connections** of the Status tab gives the TLS values of each connection (#445). The card shows only in normal mode: in the other modes, the MQTT client and the firmware download do not run. The shell command `status` gives the same values in its `tls` lines. `GET /api/status` gives them in the object `tls`. Refer to [REST API](rest-api.md#get-apistatus).

### Rows

| Row | Connection |
|---|---|
| MQTT broker | The connection to the broker of the current MQTT session, with its host and port |
| Firmware download | The connection to the image server of the last update by URL since the restart |
| Web UI | The connection of the browser that shows the page. The shell gives the certificate of the HTTPS server |

### Columns

| Column | Value |
|---|---|
| TLS version | `TLS 1.2` or `TLS 1.3`, from the last handshake of the connection |
| Key exchange | The short name of the group of the key exchange, for example `P-384`. Refer to [Groups](#groups) |
| Server certificate | The type and the size of the key of the first certificate of the server, then its signature algorithm. For example `EC P-384 · ECDSA with SHA-384` |
| Trust anchor | The name of the CA file, or "Public root CAs" for the CA bundle of ESP-IDF |

- **Server certificate:** an algorithm without a name in the firmware shows as `OID` and the dotted form of its object identifier. The line "Self-signed by the gateway" shows when the gateway made the certificate of the web UI (at its first boot or on request).
- **Trust anchor:** the firmware download uses `ota.ca_file`. When this key is empty and TLS of MQTT is on, the download uses `mqtt.tls.ca_file`, and the cell adds "The CA file of MQTT". For the web UI, the browser examines the certificate, so the cell is "—".
- **—:** the firmware does not know the value. Refer to [How the firmware gets the values](#how-the-firmware-gets-the-values).

### States of a row

| Text | Meaning |
|---|---|
| Not connected | The MQTT session is not connected. The trust anchor stays |
| No download since the restart | The gateway did not start an update by URL since the restart. The trust anchor stays |
| No TLS: the connection is not encrypted | TLS of MQTT (`mqtt.tls.enabled`) or HTTPS of the web UI (`web.https`) is off. The link opens the card of that key. With `web.https` on, the server uses HTTP when it has no certificate: then the row has no link |

### Marks

- **256-bit curve:** the key exchange or the key of the certificate uses an elliptic curve of 256 bits: P-256, X25519, brainpoolP256r1 or Ed25519. The gateway prefers P-384, but the server and its CA select the curve. To remove the mark, change the configuration of the broker or of the image server, or get a certificate with a P-384 key.
- **No post-quantum key exchange:** no group of this firmware is post-quantum. The explainer of the card says it, and the table has no mark for it (decision (b) of #445). Refer to [Known limitations](known-limitations.md#tls-mqtt-4-mqtt-5).

### How the firmware gets the values

Mbed TLS 4.1 gives the group of a connection by no public function. esp-mqtt and `esp_http_client` also give no public path to the TLS context of their connection. Thus `gw_tlsconn.c` of the component `gw_tls` has two linker wraps (decision of the product owner, 2026-12-09, option A of #445). The wraps call public functions of Mbed TLS and PSA only.

| Wrap | What it gets |
|---|---|
| `mbedtls_ssl_handshake` | After a successful handshake: the TLS version (`mbedtls_ssl_get_version_number()`) and the server certificate of a client (`mbedtls_ssl_get_peer_cert()`) |
| `psa_raw_key_agreement` | The ephemeral key of each key agreement in a handshake. Its PSA attributes give the family and the size of the key, thus the group |

- **The connection of a value:** the task of the handshake identifies the connection. The hook `crt_bundle_attach` of the two clients binds the task to its connection and clears its values. The configuration of each session of the HTTPS server does the same.
- **Values of an earlier connection:** a connection has values only after its handshake succeeded. While a handshake runs, and after a handshake that failed, the cells are "—".
- **HelloRetryRequest:** the cell gives the group of the last key agreement of the handshake.
- **No key agreement:** a resumed TLS 1.2 session has no key agreement. With the configuration of this firmware, this case does not occur. The clients keep no session. The HTTPS server resumes only TLS 1.3 sessions, with an ECDHE key agreement (#448). The public functions cannot tell a resumption from a key agreement that the wrap did not see. Thus a handshake without a key agreement gives "—".
- **Other callers:** the wrap of `psa_raw_key_agreement` records a key only inside a handshake of a connection.
- **An update of ESP-IDF or Mbed TLS:** a check in `gw_tlsconn.c` stops the build with another version. A later Mbed TLS can compute the secret with another function. Then the cell is "—", not a wrong value, and the E2E scenarios `tls` and `ota-fw1-ncmd` fail.
- **The row Web UI:** the callback of `esp_https_server` copies the values of each new session into a table for each socket. `GET /api/status` gives the values of the session of its request.

## Tests

- The host test `test_tlsticket` examines the rule of the key rotation (#448).
- The host test `test_tlsinfo` examines the names of the card Security of the connections: the TLS versions, the keys, the signature algorithms and the mark "256-bit curve" (#445).
- The browser tests examine the card Security of the connections and its explainer (#445). Refer to [Tests](tests.md#browser-tests-of-the-web-ui).
- The host test `test_tlsgroups` examines the two lists: the IANA values, P-384 first, the groups of the default list, and the server list without X25519 and P-256. It also examines the check at boot.
- The E2E scenario `tls` (node `GW12`) reads the handshakes of the MQTT client and of the HTTPS server, and the session resumption of #448. Refer to [E2E scenarios](e2e-scenarios.md#tls).
- The E2E scenario `ota-fw1-ncmd` (node `GW40`) reads the handshakes of the firmware download. Refer to [E2E scenarios](e2e-scenarios.md#fw-1-ota-by-ncmd).
- The firmware never ran on the board with these lists. The measurement of the handshake time on the board is open (#441).
