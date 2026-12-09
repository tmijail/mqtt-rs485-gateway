# Change the CA of a broker or of the image server

This procedure tells how to change the CA of a broker or of the image server. The gateway keeps its connection during the change. Do it before the server gets a certificate of a new CA, of a new root or of a new intermediate.

- For the reasons for the order of the steps, refer to [The trust anchors of the TLS connections](../explanation/trust-anchors.md).
- For the buttons of the card **Certificates**, refer to [Manage the certificates](manage-the-certificates.md).
- For the keys, refer to [`mqtt.tls`](../reference/configuration.md#mqtttls) and [`ota`](../reference/configuration.md#ota).

> **Warning: Do not use this document as verified data for the board.** The firmware has never run on the board (#1, #18). The E2E examines TLS with a CA file and the card **Certificates** in QEMU. It does not examine the public root CAs.

The order of the migration is:

1. Find the trust anchor of each connection.
2. Get the certificate of the new CA.
3. Make one file with the old CA and the new CA.
4. Load the file into the gateway.
5. Change the certificate of the server.
6. Examine the connection.
7. Remove the old CA.

> **Caution: Do not change the certificate of the server before step 4 is complete on each gateway.** A gateway without the new CA refuses the new certificate, and its connection fails.

## Find the trust anchor of each connection

The trust anchor is the CA certificate with which the gateway examines the certificate of a server.

1. Open the web UI. Click the tab **Configuration**.
2. In the card **MQTT**, go to the section **TLS**. Read the field **CA file**.
3. In the card **Firmware updates**, read the field **CA file of the image server**.
4. In the card **Certificates**, find each of these files in the list **Files for MQTT TLS and firmware updates**.
5. Read the columns **Content**, **Subject** and **Valid until** of the file. The column **Used by** gives the fields that use it.

![The card 'Certificates' of the Configuration tab. The section 'HTTPS certificate of this page' shows the self-signed certificate of the first boot: its source, subject, SANs, last day and SHA-256 fingerprint, with the buttons 'Load a certificate…' and 'Make a new self-signed certificate'. The section 'Files for MQTT TLS and firmware updates' lists ca.pem (used by MQTT · CA file and Firmware updates · CA file), gw01.crt (MQTT · Client certificate) and gw01.key (MQTT · Client key) with their content, subject and last day. Each file has Replace, and Remove is off because the configuration uses the file. Below: the button 'Load a file…'.](../images/certificates-card.png)

| Field | Value | Trust anchor |
|---|---|---|
| **CA file** | The name of a file | Only the certificates of that file |
| **CA file** | `(none: public root CAs)` | The public root CAs in the firmware image |
| **CA file of the image server** | The name of a file | Only the certificates of that file |
| **CA file of the image server** | `(empty: the MQTT CA file, <name>)` | Only the certificates of the CA file of the card **MQTT** |
| **CA file of the image server** | `(empty: the public root CAs)` | The public root CAs in the firmware image |

All the brokers of the list (the primary broker and the backup brokers) use the trust anchor of the field **CA file**.

When the trust anchor is a file, do the procedures below in their order. When the trust anchor is the public root CAs, refer to [If the gateway uses the public root CAs](#if-the-gateway-uses-the-public-root-cas).

The list shows the subject and the last day of each certificate of a file, up to 64 certificates. The gateway uses each certificate of the file.

On the USB console, the shell command `config` gives the trust anchor of the brokers in the line `tls`: `CA /cfg/<name>` or `CA ESP-IDF root bundle`. At each boot, the log line `updates by URL trust …` gives the trust anchor of the image server.

## Before you start

You need:

- The web UI, with the web password.
- The certificate of the new CA, as a PEM file. Get it from the administrator of the CA or of the server.
- The certificate of the old CA, as a PEM file. The gateway never sends a file back to the browser, so use your copy.
- A text editor.

A file has 32768 bytes at most, with the two CAs.

The MQTT connection uses a replaced file only after a restart. A restart stops the polling and the Sparkplug session for some seconds, and the gateway sends the NDEATH.

## Make one file with the old CA and the new CA

1. Make a copy of the PEM file of the old CA. Give it a new name, for example `ca-old-and-new.pem`.
2. Open the copy in the text editor.
3. Open the PEM file of the new CA in a second window.
4. Copy all its text, from `-----BEGIN CERTIFICATE-----` to `-----END CERTIFICATE-----`.
5. Paste the text into the copy, on a new line after the last `-----END CERTIFICATE-----`.
6. Save the copy.

The file can hold more than two certificates, for example a root and an intermediate of each CA. Use the same file when the field **CA file** and the field **CA file of the image server** use the same file in the gateway.

On a computer with a shell, this command makes the same file:

```bash
cat old-ca.pem new-ca.pem > ca-old-and-new.pem
```

## Load the file into the gateway

1. In the card **Certificates**, find the file of the trust anchor in the list.
2. Click **Replace** in the row of the file.
3. Click **Choose a file**. Select the file with the two CAs.
4. Read the result of the examination in the dialog. Make sure that it gives the correct number of certificates, for example "2 CA certificates".

   ![The dialog 'Replace ca.pem': the file ca-old-and-new.pem is chosen. The gateway examined the file: 2 CA certificates, the first one CN=E2E test CA, 'and 1 more'. The text says that the name stays ca.pem, and that the MQTT connection uses the new file after the next restart. It has the button 'Replace the file' and Cancel.](../images/ca-replace-dialog.png)

5. Click **Replace the file**. The file keeps its name in the gateway, and the configuration does not change.
6. Make sure that the row of the file shows the subject of the old CA and of the new CA.

   ![The list 'Files for MQTT TLS and firmware updates' after the replace: ca.pem has the content '2 CA certificates', with the subjects CN=E2E test CA and CN=Plant CA 2027, O=Plant, each with its last day. The column 'Used by' gives MQTT · CA file and Firmware updates · CA file. Below the list, a message tells that ca.pem is replaced, and that MQTT uses the new file after the next restart.](../images/ca-two-certificates.png)

7. If the column **Used by** shows "MQTT · CA file", click the tab **Status**.
8. In the card **Restart and reset**, click **Restart**. Then click **Restart** in the confirmation.
9. After the restart, make sure that MQTT is `connected` in the card **Network and MQTT**.

A file that only the field **CA file of the image server** uses needs no restart. The gateway reads that file at the start of each download.

Do this procedure on each gateway that connects to the server.

## Change the certificate of the server

The administrator of the server does this step. It is not a step in the gateway.

1. Make sure that each gateway has the file with the two CAs, and that each gateway restarted.
2. Tell the administrator to install the new certificate on the server, with its chain.

A broker closes its connections when it starts again with the new certificate. The gateway then connects again and examines the new certificate.

## Examine the connection

For a broker:

1. Click the tab **Status**.
2. In the card **Network and MQTT**, make sure that MQTT is `connected`.
3. Open the card **Log**. Make sure that a line `connecting to … (TLS)` is later than the change of the server.
4. If you do not find the line, restart the gateway. Then do step 2 again.

A connection from before the change does not show that the new CA is correct. The gateway examines a certificate only when it connects.

If MQTT stays `disconnected`, read the lines of the card **Log** that start with `TLS:`. The line "the broker certificate is not signed by the configured CA" tells that the file does not have the CA of the new certificate. For the card, refer to [Read the live log](read-the-live-log.md).

The gateway connects to a backup broker only after the failover. Make sure that the file has the CA of each broker of the list.

For the image server:

1. Install an image from the server. Refer to [Install an image from a web server](update-the-firmware.md#install-an-image-from-a-web-server).
2. Read the progress in the card **Firmware** of the tab **Status**.

Only a download examines the certificate of the image server. A result that starts with "cannot download" tells that the download did not start. A CA that is not in the file is one possible cause.

## Remove the old CA

> **Caution: Remove the old CA only after each server that the file is for uses a certificate of the new CA.** Without the old CA, the gateway refuses a server that still has the old certificate.

1. In the card **Certificates**, click **Replace** in the row of the file.
2. Click **Choose a file**. Select the PEM file with only the new CA.
3. Read the result of the examination. Click **Replace the file**.
4. If the column **Used by** shows "MQTT · CA file", restart the gateway: tab **Status**, card **Restart and reset**, **Restart**.
5. Do the procedure [Examine the connection](#examine-the-connection) again.

Keep the PEM file of the old CA on your computer until the last examination is successful.

## If the gateway uses the public root CAs

The field **CA file** then shows `(none: public root CAs)`, or the field **CA file of the image server** shows `(empty: the public root CAs)`.

The public root CAs are in the firmware image. The web UI cannot add a root to them or remove a root from them. Only a firmware update with a newer list changes them.

When the server gets a certificate of a root that is not in the image, the connection fails. To prevent this, make a CA file your trust anchor before the server changes:

1. Get the root certificate of the current chain of the server, as a PEM file. The site of the public CA has it.
2. Get the root certificate of the new chain, also as a PEM file.
3. Make one file with the two certificates. Refer to [Make one file with the old CA and the new CA](#make-one-file-with-the-old-ca-and-the-new-ca).
4. For a broker: in the section **TLS** of the card **MQTT**, click **Load a file…** below the field **CA file**. Select the file.
5. For the image server: in the card **Firmware updates**, click **Load a file…** below the field **CA file of the image server**. Select the file.
6. Make sure that the field shows the new file.
7. Click **Save and restart** in the bar at the bottom of the window. Then click **Save and restart** in the dialog.
8. After the restart, make sure that MQTT is `connected` in the card **Network and MQTT** of the tab **Status**.

> **Caution: Put the CA of each server into the file.** With a CA file, the gateway does not use the public root CAs for that connection.

- The file of the field **CA file** must have the CA of the primary broker and of each backup broker.
- If the field **CA file of the image server** stays empty, the download also uses only the file of the field **CA file**. Then that file must also have the CA of the image server. As an alternative, load a second file for the field **CA file of the image server**.

From then on, the trust anchor is a file. For the next change of the CA, do the procedures above.

## Make the keys of a private CA

When you make a new root or a new intermediate for a private CA, use a P-384 key or an RSA key of 3072 bits. step-ca is an example of a private CA. Do not use a P-256 key for a new CA certificate. For the reasons, refer to [Why a private CA gets a P-384 or an RSA-3072 key](../explanation/trust-anchors.md#why-a-private-ca-gets-a-p-384-or-an-rsa-3072-key).

For example, these commands of the `step` CLI make a root and an intermediate with P-384 keys:

```bash
step certificate create "Plant Root CA" root_ca.crt root_ca.key \
    --profile root-ca --kty EC --curve P-384
step certificate create "Plant Intermediate CA" intermediate_ca.crt intermediate_ca.key \
    --profile intermediate-ca --ca root_ca.crt --ca-key root_ca.key --kty EC --curve P-384
```

For an RSA key, use `--kty RSA --size 3072`. Refer to the documentation of step-ca for the configuration of the CA with these files.

A new root is a new CA for the gateway. Do the migration of this document to move each gateway and each server to it.
