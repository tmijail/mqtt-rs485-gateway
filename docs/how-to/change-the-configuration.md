# Change, back up and restore the configuration

This document tells how to change the configuration of the gateway without a new flash, how to keep a copy of it, and how to load the copy again. The configuration is one JSON document.

- For the keys and their rules, refer to [The configuration document](../reference/configuration.md).
- For the routes of the REST API, refer to [The REST API](../reference/rest-api.md).
- For the load, the size limit and the save of the document, refer to [Load and recovery mode](../reference/configuration.md#load-and-recovery-mode) and [Save and export](../reference/configuration.md#save-and-export).

> **Warning: Do not use this document as verified data for the board.** The firmware has never run on the board (#1, #18). The procedures and the messages come from the firmware in QEMU.

## Before you start

You need one of these:

- The web UI, with the web password. This is the usual path.
- The REST API, with the web password, for example from a script.
- The USB console of the board (115200 baud). This path needs no password.

The three paths use the same validation. After a save, the gateway does an orderly restart: it sends the NDEATH, and then it restarts with the new document. Each save stops the polling and the Sparkplug session for some seconds.

## The secrets in the document

The gateway keeps `mqtt.password`, `network.wifi.password` and `web.password` in NVS, not in the document. An export shows each secret that has a value as `"********"`. A secret with the value `"********"` in a document that you load stays as it is. For the other values, refer to [The secrets](../reference/configuration.md#the-secrets).

> **Caution: Keep `web.password` as `"********"` in each document that you load.** A document without this key removes the web password. The web password is also the Wi-Fi password of the access point. Before such a save, the web UI asks for a confirmation (#194).

To change the web password, refer to [Change the web password](change-the-web-password.md).

## Change the configuration in the web UI

1. Open the web UI: `https://<ip>/` or `https://<hostname>.local/`.
2. Click the tab **Configuration**.

   ![The Configuration tab of the web UI: the buttons 'Open all' and 'Close all' at the top, the card Gateway, and the group Network with the cards Network (Ethernet) and Wi-Fi. There is no change, thus the window shows no bar at the bottom.](../images/configuration-page.png)

3. Find the card of the key. The card Gateway is at the top. The other cards are in four groups: Network, MQTT and Sparkplug, Services, and Field.
4. If the card is closed, click its title. Change the values in the card. The bar at the bottom of the window shows the number of changes.
5. Click **Save and restart** in the bar. The gateway validates the document first.
6. If the bar gives an error, read the error below the field. Correct the value. Then click **Save and restart** again.

   ![The Configuration tab after 'Save and restart' with the unit ID 300 for Meter1. Below the field Unit ID, the text 'Value 300 out of range [1, 247]' shows in red. The bar at the bottom of the window shows '1 change, not saved', '1 error: Meter1 · Unit ID' with the link 'Go to the field', and the buttons Discard and 'Save and restart'.](../images/validate-error.png)

7. Read the warnings below the fields, if there are warnings. A warning does not stop the save.
8. In the dialog **Save the N changes and restart?**, make sure that the line below the title gives the correct gateway. Click **Save and restart**. The page loads again after 15 s.

   ![The dialog 'Save the 1 change and restart?' after 'Save and restart': the line with the group and the edge node of the gateway, its address and its firmware. The gateway saves the configuration, restarts and stops the poll and MQTT for some seconds, and the page loads again after 15 s. It has the buttons Cancel and 'Save and restart'.](../images/save-dialog.png)

If the save turns off the web interface or removes the web password, a second dialog asks for a confirmation.

To remove the changes that are not saved, click **Discard** in the bar. In the dialog, click **Discard the changes**. The forms and the JSON tab then show the saved configuration again.

![The dialog 'Discard the 2 changes?' with the line '2 changes, not saved'. The forms and the editor get the saved configuration again, and the changes that are not saved go away. It has the buttons Cancel and the red button 'Discard the changes'.](../images/discard-dialog.png)

Each key of the document has a control in a card. The tab **JSON** shows the full document as text. Use it, for example, to paste a document.

### The cards that close and open

Each card of the Configuration tab closes and opens. Click the title of a card to close it or to open it. **Close all** and **Open all** at the top of the tab close or open all the cards. All the cards are open by default.

A closed card shows a summary of its values in its header, for example `DHCP` or `9600 baud · 8N1`. The summary does not give the live status. The Status tab gives the live status.

![The Configuration tab after 'Close all': the card Gateway, and the groups Network, MQTT and Sparkplug, Services and Field with their cards. Each card is closed and shows a summary of its values in its header, for example 'DHCP' for Network (Ethernet), 'Group Plant1 · Edge Node GW01 · naming sparkplug' for Sparkplug and '9600 baud · 8N1' for RS485.](../images/configuration-cards-closed.png)

In the card **Devices and tags**, each device is a row that closes and opens. The header of the row gives the unit ID, the type, the number of tags, and `disabled` for a disabled device.

The browser keeps the state of each card and of each device row for the address of the gateway. It keeps the state of a device row by the name of the device. Another browser or a private window shows all the cards open.

When a field gets an error or a warning after **Save and restart**, its card and its device row open. The header of the card gives the number of errors.

### The bar at the bottom of the window

The bar shows in the Configuration tab and in the JSON tab only when there is at least 1 change that is not saved. It shows the number of changes. The web UI compares the document with the document that it loaded or saved last. Thus the bar goes away after a reload of the page, and after an import of the same document. After a save, the bar stays until the page loads again.

In recovery mode, the bar always shows, also with no change. Then **Save and restart** saves the same document again. Use it, for example, after you load a PEM file that the configuration needs.

The bar has two buttons:

- **Discard** loads the saved configuration again into the forms and into the JSON tab. It asks for a confirmation first.
- **Save and restart** sends the document to the gateway for a validation (`?dry_run=1`). If the document has an error, the gateway does not save it, and the web UI shows no dialog. Else the web UI asks for a confirmation. Then it sends the same document to the gateway for the save.

While **Save and restart** operates, the button is disabled, and the forms and the JSON tab take no input. Thus a second click does not send a second request, and the gateway saves the document that it validated.

| Message in the bar | Meaning |
|---|---|
| warnings, for example `1 warning(s).` | The warnings do not stop the save. Most warnings are name checks for UMH Core. A warning also shows for two devices with one Unit ID. Each warning shows below its field |
| `Saved. The gateway restarts; this page loads again in 15 s.` | The gateway saved the document |
| `Not saved.` | You clicked **Cancel** in a dialog. The changes stay in the page |
| `1 error: Meter1 · Unit ID · Go to the field` | The gateway did not save. The error is below the field, and the field has the focus. Click **Go to the field** to find it again |
| `Error 400: devices[1].tags[2].type: invalid value …` | The form has no field for this JSON path, or the JSON tab is open. Correct the value at this JSON path. In the JSON tab, **Show in the form** opens the field |
| `Error 400: JSON syntax error at line 5, column 3 …` | Correct the JSON in the JSON tab |
| `Error 409: testing <version>: N s left` | A new firmware image is on trial. Wait, then save again |
| `Error 413` | The document is larger than 128 KiB |

## Back up the configuration

1. In the web UI, click the tab **Configuration** or **JSON**.
2. At the bottom of the page, click **Export**. The browser downloads the document.
3. Keep the file in a safe place. Write the web password, the MQTT password and the Wi-Fi password in your password manager. The file does not contain them.

From a script, use the REST API. Each write needs the header `X-Requested-With`. A read does not:

```sh
curl -k -u admin:<web password> "https://<ip>/api/config?download=1" -o gw01-config.json
```

`-k` accepts the self-signed certificate. To examine the certificate, compare its SHA-256 fingerprint with the fingerprint on the console of the gateway.

## Restore the configuration

### On the same gateway

The stored secrets stay, because the copy has `"********"`.

1. In the web UI, click the tab **Configuration** or **JSON**.
2. At the bottom of the page, click **Import**. Select the file. The web UI shows the document in the JSON tab.
3. Examine the document.
4. Click **Save and restart**. If the bar gives an error, correct the document, and click **Save and restart** again.
5. In the dialog, click **Save and restart**.

With the REST API:

```sh
curl -k -u admin:<web password> -H "X-Requested-With: curl" -X PUT \
     --data-binary @gw01-config.json "https://<ip>/api/config"
```

Add `?dry_run=1` to the URL to validate only.

### On a new gateway, or after a factory reset

A new gateway has no stored secrets. A `"********"` then gives no value.

1. Open the copy in a text editor.
2. Replace each `"********"` with the secret in clear text.
3. Load the document with **Import** in the web UI, with the REST API or with the shell (below).
4. Delete the copy with the secrets in clear text.

The gateway moves the secrets into NVS. A later export shows them as `"********"` again.

## Change the configuration from the USB console

Use this path when the web UI is not available, or when nobody knows the web password.

1. Connect a computer to the USB-C connector of the board.
2. Open a serial terminal at 115200 baud, for example `idf.py -p <port> monitor`.
3. Type `config show`. Copy the document.
4. Change the copy in a text editor.
5. Type `config load`, and push Enter.
6. Paste the document. The paste ends when the outer object of the document closes.
7. Read the result. With an error, the gateway keeps the old configuration.

To validate only, type `config check` in step 5. To stop a paste, type `.` alone on a line.

The shell has no password: the console needs physical access to the board. A build without `CONFIG_GW_SHELL_WRITE_COMMANDS` has no `config load` and no `config check`.

## If the gateway rejects the stored configuration

A document in `/cfg/config.json` that is not valid puts the gateway in recovery mode. The polling and MQTT do not start. The LED blinks red, fast. The web UI shows the cause in a red banner, and the log gives it every 10 s.

1. Open the web UI. The gateway uses the network of the last valid configuration, or DHCP. The access point also starts.
2. Read the cause in the banner.
3. Correct the document in the Configuration tab or the JSON tab.
4. Click **Save and restart**. If the bar gives an error, correct the value, and click **Save and restart** again.
5. In the dialog, click **Save and restart**.

For the other causes of recovery mode, refer to [Recover a gateway](recover-the-gateway.md).
