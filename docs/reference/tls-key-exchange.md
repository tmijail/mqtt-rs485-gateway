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
- **No common group:** A client with only X25519, only P-256 or only these two groups gets no session. The server closes the connection without a TLS alert. RFC 8446, section 4.1.1, asks for a `handshake_failure` or an `insufficient_security` alert. The cause is not known (Mbed TLS or `esp_https_server`, #446).

Why the server has no X25519 and no P-256: in TLS 1.3, the order of the server list cannot change the result for a client with an X25519 key share. The measurements on the board are in #413.

## Where the firmware sets the groups

- **MQTT client:** `tls_attach()` in `gw_edge.c`. This is the `crt_bundle_attach` hook of esp-tls. esp-tls calls it for each connection, before the handshake. `esp_tls_cfg_t` of ESP-IDF v6.1 has no field for the groups.
- **OTA client:** `ota_tls_attach()` in `gw_fw.c`, the same hook. It also gives the CA to mbedTLS: the CA file (`ota.ca_file` or `mqtt.tls.ca_file`) or the bundle of public CAs. The download task parses the CA file before the first connection.
- **HTTPS server:** `gw_webtls.c` wraps `mbedtls_ssl_config_defaults` (`--wrap` of the linker). The wrapper sets the server list after this function, only for the server endpoint. `esp_https_server` gives no hook with the TLS configuration before the handshake.
- **Check at boot:** At each boot, in each mode, `main` calls `gw_tls_check_groups()` of the component `gw_tls` one time, before a TLS connection. It compares the lists with the groups of the mbedTLS build (`mbedtls_ssl_get_supported_group_list()`). The check does not depend on the web server: the MQTT and OTA clients also run with `web.enabled` false. On a difference, the log gives one error line with the tag `tls`: `the key exchange groups of the build differ from the lists of issue #441`. No test examines this line.
- **Build:** `MBEDTLS_SSL_PROTO_TLS1_3` and `MBEDTLS_ECP_DP_SECP384R1_ENABLED` are required options. Refer to [Build configuration](build-configuration.md#the-required-options).

The firmware does not log the group of a connection. Mbed TLS 4.1 has no public function that gives it. The E2E reads the group at the other end of the connection.

## Tests

- The host test `test_tlsgroups` examines the two lists: the IANA values, P-384 first, the groups of the default list, and the server list without X25519 and P-256. It also examines the check at boot.
- The E2E scenario `tls` (node `GW12`) reads the handshakes of the MQTT client and of the HTTPS server. Refer to [E2E scenarios](e2e-scenarios.md#tls).
- The E2E scenario `ota-fw1-ncmd` (node `GW40`) reads the handshakes of the firmware download. Refer to [E2E scenarios](e2e-scenarios.md#fw-1-ota-by-ncmd).
- The firmware never ran on the board with these lists. The measurement of the handshake time on the board is open (#441).
