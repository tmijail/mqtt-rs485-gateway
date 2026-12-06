# The trust anchors of the TLS connections

This document tells why the gateway examines a server certificate as it does, and why a change of a CA has a fixed order. For the procedure, refer to [Change the CA of a broker or of the image server](../how-to/change-the-ca-of-a-server.md).

## What the gateway trusts

A trust anchor is a CA certificate that the gateway accepts without a check against another certificate. The gateway accepts a server certificate only when its chain ends at a trust anchor. When TLS is on, the gateway always examines the certificate and the name of the server (MQTT-4).

The firmware contains no trust anchor of the project: no CA certificate, no pinned key and no fingerprint. The owner of the board selects each trust anchor.

| Connection | Trust anchor |
|---|---|
| MQTT, to each broker of the list | The file of `mqtt.tls.ca_file`. If the key is empty: the public root CAs of ESP-IDF |
| Download of a firmware image | The file of `ota.ca_file`. If the key is empty and MQTT uses TLS with a CA file: that file. If not: the public root CAs of ESP-IDF |

A connection has one source of trust anchors. With a CA file, the gateway does not also use the public root CAs. Thus a public CA cannot make a certificate that the gateway accepts for a broker with a private CA.

The same rule has a cost. When MQTT has a CA file and `ota.ca_file` is empty, the download also uses only that file. An image server with a certificate of a public CA then needs its CA in a file.

## Why the old CA and the new CA are in one file

A CA file can hold more than one certificate, and each certificate of the file is a trust anchor. The size of the file is the only limit.

The gateway and the server cannot change at the same moment. A plant can have many gateways, and each one changes at its own restart. With the two CAs in the file, the gateway accepts the old certificate of the server and the new certificate. The moment at which the server changes is then not important.

## Why the file comes first

If the server changes first, each gateway without the new CA loses its connection. A gateway without the MQTT connection gets no command from the host, also no command for a firmware update. A person must then open the web UI of each gateway from the local network.

If the gateway changes first, no connection fails. The cost is one restart of each gateway at a time that the owner selects.

## Why MQTT needs a restart and a download does not

The MQTT client reads its PEM files one time, at the boot, and keeps them in memory while the firmware runs. A replaced file thus has an effect on the MQTT connection only after a restart.

The download of a firmware image reads its CA file at the start of each download and releases it at the end. The firmware keeps no memory for an update while no update runs (#80). A replaced file thus applies to the next download.

The card **Certificates** has no Restart button in its dialogs. The owner can replace some files and then restart one time.

## Why the old CA goes away at the end

Each trust anchor can sign a certificate that the gateway accepts. A CA that no server uses is thus only a risk. If somebody gets its key, or if its key algorithm becomes weak, that person can make a certificate for a false broker.

The NSA advisory PP-26-4956 of December 2026 gives the same instruction: "Update configurations to remove references to old certificate chains or trust anchors." The gateway is not a system of that advisory, but the instruction is correct for each device.

## Why the public root CAs change only with the firmware

The public root CAs are the common subset of the CA bundle of ESP-IDF (`CONFIG_MBEDTLS_CERTIFICATE_BUNDLE_DEFAULT_CMN`). The build puts the bundle into the firmware image. Only a firmware update can add a new root or remove an old root.

The owner cannot wait for a release of the project when a server changes its root. A CA file removes this dependency: the owner loads the new root from the web UI. A bundle that the owner can replace without an image is an open item of #413.

The E2E does not examine the bundle, because its brokers use a CA of the test. Refer to [Known limitations](../reference/known-limitations.md#tls-mqtt-4-mqtt-5).

## Why many CAs change before 2027-03-15

On 2026-12-03, the Chrome Security Team said that Chrome intends to stop its trust in CA keys with ECDSA P-256 on 2027-03-15. The decision is only for the root store of Chrome. But a public CA has one chain for all its clients, so each CA with a P-256 root or intermediate replaces it before that date.

A broker or an image server with a certificate of such a CA then gets a different chain at a renewal. The gateway has no relation to Chrome, but it sees the same new chain. If its trust anchor is not in the new chain, the connection fails.

When the CA file holds the root, and only the intermediate changes, the gateway needs no change: the server sends its intermediate. When the root changes, or when the CA file holds the intermediate, the migration is necessary.

Issue #413 has the events, their dates and the sources.

## Why a private CA gets a P-384 or an RSA-3072 key

In December 2026, browsers and public CAs started to move away from the 256-bit elliptic curves. No source showed a practical break of a curve, and nobody published an attack. But these recommendations agree:

- The NSA advisory gives RSA-3072 or P-384 as the base size for a root.
- Let's Encrypt recommends P-384 or RSA-3072 keys.
- Chrome stops its trust in P-256 CA keys.

A root and an intermediate stay in service for many years, and a change of a root needs the migration on each gateway. A P-384 or an RSA-3072 key for a new CA is correct with each interpretation of the events. A P-256 key can make a second migration necessary.

The recommendation is for the keys of the CA. The certificate of the server and its key are a different decision. A renewal of the server certificate changes them without a change in the gateway.

P-384 and RSA are not safe against a quantum computer. They are an interim solution. Issue #413 has the plan of the project for post-quantum cryptography.

The build does not remove P-384 or RSA from mbedTLS. But the E2E examines only chains with P-256 keys, so no test of the project shows a chain with a P-384 or an RSA-3072 CA.
