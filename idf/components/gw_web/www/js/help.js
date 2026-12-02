// Issue #311: the explainers of the (?) buttons (#190): the texts (HELP) and the one popup.
import { $ } from "./core.js";
import { esc } from "./fields.js";

// #189 #190
/* #190: the explainers of the (?) buttons. A Sparkplug ID has 32 bytes at most, a device or tag
   name 39 (gw_config.h); the facts come from docs/reference/configuration.md. "\n" starts a
   paragraph, "\n~" the last line (range and default, in grey), `x` is code. */
export const HELP={
 host:"The name of the gateway in DHCP and mDNS. Use one DNS label: letters, digits and `-`, with no dots.\nEmpty = a name from the edge node ID: lower case, and `-` for each other character. Example: GW01 gives gw01.\n~1 to 63 characters. Default: empty.",
 mdns:"The gateway answers `<hostname>.local`, and it announces the web UI as a service. Example: https://gw01.local/.\n~Default: on.",
 broker:"The name, IPv4 or IPv6 address of the primary MQTT broker. Example: 192.168.1.10.\nThe gateway connects to it first. The backup brokers come after it.\n~Necessary.",
 cid:"The client ID of the MQTT connection. Each client of a broker must have a different client ID.\n~Default: empty = the edge node ID.",
 keep:"The MQTT keepalive, in seconds. When the broker gets no packet from the gateway for 1.5 × the keepalive, it publishes the NDEATH of the gateway.\n~5 to 3600. Default: 30.",
 group:"The Sparkplug group of the gateway: the second level of each topic, `spBv1.0/<group>/…`. Example: Plant1.\n~1 to 32 bytes. Necessary. No `/`, `+` or `#`.",
 edge:"The Sparkplug ID of the gateway: the fourth level of each topic. Example: GW01.\nFor UMH Core: the location of the gateway, with ':' between the levels.\n~1 to 32 bytes. Necessary.",
 phost:"Keep it empty for UMH Core: UMH cannot be the primary host (it publishes a Sparkplug 2.x STATE). With an ID, the gateway sends no NBIRTH until that Sparkplug 3.0 host is online.\n~Up to 32 bytes. Default: empty = no primary host.",
 naming:"umh = the UMH preset: the name warnings become errors, each device gets Devices/<name>/Online, and typed devices and the Modbus counters go out as plain metrics.\n~Default: sparkplug.",
 pfx:"Location levels that the gateway puts before each device name in the Sparkplug device ID, with ':' between them.\nExample: the levels acme, berlin, packaging and line3 give the device ID acme:berlin:packaging:line3:meter1.\nWrite the location one time here, not in each device. Keep the list empty if the device names are the full device IDs.\n~0 to 96 bytes. Default: empty.",
 baud:"The speed of the RS485 bus. All the devices on the bus must use the same baud rate, parity and stop bits.\n~1200 to 115200. Default: 9600.",
 tmo:"The time that the gateway waits for the response of a device to one request.\n~10 to 5000 ms. Default: 200.",
 retry:"The number of times that the gateway sends a request again after a timeout or a damaged response. An exception response gets no retry.\n~0 to 5. Default: 2.",
 ifd:"The delay between two transactions on the bus. Make it longer for a slow device. The gateway always keeps the silence of 3.5 characters between two frames.\n~0 to 1000 ms. Default: 5.",
 deb:"A digital input must stay in its new state for this time before the gateway accepts the change. With 20 ms, the pulse counters count up to approximately 25 Hz.\n~0 to 1000 ms. Default: 20.",
 fs:"After this time without a Sparkplug session, each DO goes to its safe state (column Safe state of the DOs). The time starts at the boot or at the loss of the session.\nA DO with a local rule does not change. When the session starts again, the DOs keep their state until the next NCMD.\n~0 to 86400 s. Default: 0 = a loss of MQTT does not change the DOs.",
 csave:"The gateway saves the pulse counters and the run hours in the flash at this interval, only when they changed. After a power cut, the counts since the last save are lost. A restart from the gateway (for example Save and restart) saves them first.\n~0 = do not save, or 60 to 86400 s. Default: 600.",
 inv:"The gateway inverts the input. Use it for a normally closed contact: the DI is then true when the contact opens.\nThe inversion applies after the polarity of the input circuit of the board. The pulse counter counts the activations after the inversion.\n~Default: off.",
 cnt:"`debounced`: the gateway counts the activations of the debounced DI. With 20 ms, it counts up to approximately 25 Hz.\n`fast (PCNT)`: the pulse counter unit of the ESP32-S3 counts the input, for example for a flow meter or an energy meter. The glitch filter replaces the debounce for the count.\nThe metric Counter/n does not change. The maximum frequency depends on the input circuit of the board.\n~Up to 4 DIs with fast (PCNT). Default: debounced.",
 glitch:"The PCNT unit ignores a pulse that is shorter than this time. Use it against noise on the input of a fast counter.\n~0 to 12787 ns. 0 = no filter. Default: 1000. Only for a fast (PCNT) counter.",
 rh:"The gateway counts the time in the on state of this DI. It publishes the time as the metric `Run Hours/DI/n` (seconds, UInt64). The Status tab shows it in hours.\nThe gateway saves the value with the pulse counters (Counter save interval). An NCMD cannot write it. The factory reset sets it to 0.\n~Default: off.",
 rhdo:"The gateway counts the time in the on state of this DO. It publishes the time as the metric `Run Hours/DO/n` (seconds, UInt64). The Status tab shows it in hours.\nThe gateway saves the value with the pulse counters (Counter save interval). An NCMD cannot write it. The factory reset sets it to 0.\n~Default: off.",
 safe:"The state of the DO after a restart, and after the time of Safe state after without a Sparkplug session. `hold` keeps the state: after a restart, the state from before the restart (off after a power cut).\nA DO with a local rule follows its rule after the loss of the session. A pulse DO cannot use `on`, and it is off after a restart.\n~off, on or hold. Default: off.",
 pulse:"A pulse DO: a write of `true` sets the DO on for this time, and then off. The NDATA gives `true` and then `false`. Use it for a latching relay or a reset input.\nThe time does not depend on the network. A local rule and the safe state on are not permitted for a pulse DO.\n~0 = a normal DO. 50 to 60000 ms. Default: 0.",
 rule:"The gateway sets this DO from a DI, also without the network. The rule controls the DO: an NCMD and the Status tab cannot set it.\n~none, or DI 1 to DI 8. One rule for each DO. Not for a pulse DO. Default: none.",
 mode:"`follow`: the DO has the state of the DI. `invert`: the DO has the opposite state of the DI. `toggle`: each activation of the DI changes the state of the DO.\n~Default: follow.",
 alarms:"The conditions that sound the buzzer. Configuration rejected: 3 beeps. No MQTT session: 2 beeps. Device offline: 1 beep, for one or more Modbus devices. The pattern repeats each 10 s. When a number of alarms are active, the alarm with the most beeps sounds.\n~Default: none (the buzzer is silent).",
 aafter:"No MQTT session and Device offline sound only after they last this time. Configuration rejected sounds immediately.\n~0 to 3600 s. Default: 30.",
 webpw:"8 to 63 characters: letters A-Z and a-z, digits, spaces and the symbols of a keyboard. It is also the Wi-Fi password of the access point GW-Setup-XXXXXX.\n~Empty = the commissioning password of the console.",
 en:"Clear it to keep a device in the configuration, but stop it. Example: a slave that is not connected yet, during the commissioning.\nThe gateway does not poll a disabled device and does not send its DBIRTH. The device uses no time of the bus. The validation still examines its keys.\n~Default: on.",
 name:"The name of the device in Sparkplug. The device ID is the device prefix, ':' and this name. Example: Pump1.\nFor UMH Core, put ':' between the last levels of the location. Do not use `/`, `+` or `#`.\n~1 to 39 bytes. Necessary.",
 unit:"The Modbus address of the device on the RS485 bus (the slave ID). The manual or the display of the device gives it. Use the Modbus test read to find out if the device answers.\nTwo devices with the same Unit ID give a warning. Use the same Unit ID only for one slave that you divide into two Sparkplug devices, for example with a different poll interval.\n~1 to 247. Necessary.",
 poll:"The time between two reads of the tags of the device. Example: 1000 = one read each second.\n~50 to 3 600 000 ms. Default: 1000.",
 off:"The number of failed poll cycles in sequence before the device is offline. The gateway then sends a DDEATH for the device, and the hosts show its tags as stale.\nThe first cycle that reads all the tags makes the device online again (DBIRTH).\n~1 to 1000. Default: 3.",
 type:"The device gets the tags of this type. A device with a type has no tags of its own: edit the tags in the card Device types.\n(none) = the device has its own tags, in the table below its fields.\n~Default: (none). The list shows the types of the card Device types.",
 tname:"The name of the device type, for example the model of the device: Meter. The gateway also sends it as the name of the Sparkplug template of each device of the type.\nUMH Core shows no value for a template instance. With naming umh, the tags go out as plain metrics.\n~1 to 39 bytes. Necessary. No /, + or #. Up to 64 tags in a type.",
 params:"A parameter is a fixed value of a device that the gateway does not read from the bus. Examples: the manufacturer, the model, the rated power.\nThe gateway sends the parameters in the birth messages, as the parameters of the Sparkplug template. Each device of the type gives its own value, or uses the default.\n~Up to 8 parameters in a type. Name: 1 to 39 bytes, no /, + or #. A string value: up to 63 bytes.",
 dpar:"The values of this device for the parameters of its device type. An empty field uses the default of the type, which shows in grey. For a bool parameter, Default (…) uses the default of the type.\nThe gateway sends each parameter in the DBIRTH of the device.\n~Edit the list of the parameters in the card Device types.",
 dtypes:"A device type holds the tag list of a device model one time. Each device of the type uses these tags, with its own unit ID and poll interval.\nEach type that a device uses is a Sparkplug template: the NBIRTH has its definition, and the DBIRTH of each device of the type has an instance.\n~Up to 16 types. The types that devices use: 64 tags at most together. Each device counts the tags of its type in the limit of 256 tags.",
 tag:"The name of the metric in Sparkplug. Use '/' between the levels of a path, no ':' and no spaces. Example: Motor/Current.\nTwo tags of one device must not have names that differ only in case. A name must not also be a folder of another name, for example A and A/B.\n~1 to 39 bytes. Necessary.",
 area:"The Modbus table of the value. `coil` and `discrete` are bits. `holding` and `input` are 16-bit registers.\nOnly `coil` and `holding` can be writable.\n~coil = FC01, discrete = FC02, holding = FC03, input = FC04. Necessary.",
 addr:"The address of the first register or bit on the bus, from 0. Many manuals count from 1: the input register 30001 has the address 0, and the holding register 40011 has the address 10.\n~0 to 65535. Necessary.",
 type_t:"The data type of the value. A 16-bit type uses 1 register, a 32-bit type 2 registers, and a 64-bit type 4 registers.\n`bool` is one coil or discrete input, or one bit of a register (with Bit offset). `uint16` with Bit offset and a Bit width of 2 to 16 is a field of bits. `string` and `bytes` use Length registers.\nType bytes: the raw registers as a Sparkplug Bytes metric. UMH Core shows no value for Bytes.\n~Necessary.",
 wo:"The order of the bytes of a 32-bit or 64-bit value. The letters are the bytes, from the most significant (A).\n`ABCD` (big): the most significant register first. `CDAB` (little): the least significant register first. `BADC`, `DCBA`: also the two bytes of each register in the opposite order.\nThe manual of the device gives the order. If the value is very large or very small, try `CDAB`. Use the Modbus test read to compare.\n~Default: big. With Bit offset, only big.",
 scale:"The gateway multiplies the raw value by the scale, then adds the offset: value = raw × scale + offset. Example: 0.1 changes 2345 to 234.5.\nWith a scale other than 1, an integer tag goes out as a Float or a Double.\n~Not 0. Default: 1. Not for bool, string and bytes tags.",
 units:"The engineering unit of the value, for example V, A or rpm. It goes into the DBIRTH as the property engUnit.\n~Up to 15 characters. Default: empty = no property.",
 wr:"A host can write the value with a DCMD. The gateway then writes the coil or the register on the bus.\n~Only for coil and holding tags. Default: off.",
 offs:"The gateway adds the offset after the scale: value = raw × scale + offset. Example: with the scale 0.1 and the offset -40, the raw value 650 gives 25.\n~Default: 0. Not for bool, string and bytes tags.",
 db:"The gateway publishes a new value only when it differs from the last published value by more than the deadband. The deadband is in the units of the tag, after the scale. Example: 0.5 for a temperature.\n~Not negative. Default: 0 = each change. Not for bool, string and bytes tags.",
 englo:"The bottom of the normal range of the value, in the units of the tag (after the scale). The host uses it, for example, for the scale of a gauge or a trend.\nThe gateway does not limit the value and sends no alarm. Empty = no range.\n~Sparkplug property engLow (Float). Not for bool, string and bytes tags.",
 enghi:"The top of the normal range of the value, in the units of the tag (after the scale). The host uses it, for example, for the scale of a gauge or a trend.\nThe gateway does not limit the value and sends no alarm. With Eng. low, Eng. high must be more than Eng. low. Empty = no range.\n~Sparkplug property engHigh (Float). Not for bool, string and bytes tags.",
 wmin:"The lowest value that a host can write to the tag with a DCMD, in the units of the tag (after the scale and the offset).\nThe gateway refuses a DCMD with a lower value. It does not write to the device, and it writes a warning to the log. The next DDATA has the value of the device.\n~Empty = no limit. Only for a writable tag. Not for bool, string and bytes tags. Modbus TCP requests have no limits.",
 wmax:"The highest value that a host can write to the tag with a DCMD, in the units of the tag (after the scale and the offset).\nThe gateway refuses a DCMD with a higher value. It does not write to the device, and it writes a warning to the log. The next DDATA has the value of the device.\n~Empty = no limit. Only for a writable tag. With Write min, not less than Write min. Not for bool, string and bytes tags. Modbus TCP requests have no limits.",
 slow:"The poll interval of the tags with Scan slow. Example: 30000 = one read of the slow tags each 30 s, for a serial number or a setting.\n~50 to 3 600 000 ms, and not less than Poll interval. Default: 10 × Poll interval (at most 3 600 000).",
 blk:"The gateway reads the tags of one area that are near each other with one request (a block). Clear it for a device that answers with an exception when a block contains registers that it does not have. The gateway then sends one request for each tag.\n~Default: on (build option CONFIG_GW_MB_BLOCK_READS). A block has 125 registers or 2000 bits at most.",
 gap:"The number of unused registers or bits that one block can include, to read two tags of one area with one request. Example: with 4, the tags at the addresses 0 and 5 go into one block.\n~0 to 1999. Default: 0 (build option CONFIG_GW_MB_BLOCK_MAX_GAP). Not permitted with Block reads off.",
 fc16:"The gateway writes one register with FC16 and one coil with FC15, in place of FC06 and FC05. Set it for a device that does not accept FC06 or FC05.\nA write of two or more registers always uses FC16.\n~Default: off (build option CONFIG_GW_MB_FORCE_MULTI_WRITE).",
 bit:"The position of the lowest bit of the value in a holding or input register. 0 = the least significant bit.\nWith the type bool, the tag is one bit. With the type uint16 and a Bit width of 2 to 16, the tag is a field of bits: an unsigned integer.\nFor a write, the gateway reads the register, then writes the full register with the changed bits.\n~0 to 15. Key `bit_offset`. Necessary for a bool tag in holding or input, and for a field of bits.",
 bitw:"The number of bits of a field in a holding or input register. Bit offset gives the lowest bit of the field. Example: Bit offset 4 and Bit width 3 read the bits 4, 5 and 6 as a number from 0 to 7.\nWith a Bit width of 2 to 16, use the type uint16: the gateway publishes the field as an unsigned integer. For a write, it changes only the bits of the field.\n~1 to 16. Key `bit_width`. Bit offset + Bit width: 16 or less. Default: 1 = one bit, a bool tag.",
 scan:"fast = the gateway reads the tag each Poll interval. slow = each Slow poll interval of the device, for a value that changes rarely, for example a serial number.\nFast tags and slow tags are never in one read block.\n~Default: fast.",
 len:"The number of registers of a string or bytes tag. Each register holds two characters or two bytes. Example: 8 for a text of up to 16 characters.\n~1 to 16. Necessary for string and bytes, and only for them.",
 /* #206 */
 gname:"A name for people, for example the name of the panel. The header and the title of the browser tab show it, with the location.\nIt does not change the Sparkplug IDs or the topics. The NBIRTH gives it as Node Info/Name.\n~Up to 63 bytes. Default: empty = the header shows the name of the product.",
 gloc:"Where the gateway is, for example the plant and the hall. The header and the title of the browser tab show it after the name.\nIt does not change the Sparkplug IDs or the topics. The NBIRTH gives it as Node Info/Location.\n~Up to 63 bytes. Default: empty.",
 gcom:"A note for the people who maintain the gateway, for example what it supplies and whom to call.\nOnly this tab shows it: the Status tab, the header and the NBIRTH do not.\n~Up to 255 bytes. Default: empty.",
 /* #199 */
 loglvl:"The lowest severity that a part of the firmware (a tag) writes to the log: the console, the syslog and this view. The tag `*` sets all the tags.\nThe gateway does not save the change. A restart sets all the tags to info again. `syslog.level` of the configuration filters only the copy to the syslog server.\n~none, error, warn, info, debug, verbose. Default: info.",
 otamqtt:"On: a Sparkplug host can change the firmware over MQTT, with two NCMD commands. `Node Control/Firmware Update` sends the URL of an image, and the gateway downloads it over HTTPS. `Node Control/Boot Other Slot` restarts the gateway into the image of the other slot.\nOff: the NBIRTH does not declare these commands, and the gateway refuses them.\nEach client that can publish to the NCMD topic of this node can then change the firmware. Turn it on only when the ACL of the broker lets only the Sparkplug host publish there.\nAn update from this page is always possible, for a user who knows the web password.\n~Default: off.",
 fwsha:"The SHA-256 of the image file, for example from `sha256sum rs485_spb_gateway.bin` or from the release page.\nThe gateway calculates the SHA-256 of the file that it gets, from the URL or from the upload. When the two do not agree, the gateway stops the update, and this firmware continues to run.\nIt is a check of the file, not a signature.\n~64 hexadecimal characters. Empty = no check. For the download from a URL and for the upload of a file.",
 /* #201 #208 #216 #221 */
 role:"`backup`: Ethernet gets the default route. The gateway uses Wi-Fi only when Ethernet is down.\n`primary`: Wi-Fi gets the default route, and Ethernet is the backup.\nWhen all the brokers fail on the active interface, the MQTT session moves to the other interface.\n~Default: backup.",
 fb:"The time that the preferred interface must stay up without a cut before the MQTT session moves back to it.\nThe preferred interface is Ethernet with the role backup, and Wi-Fi with the role primary.\n~0 to 3600 s. Default: 30.",
 ssid:"The name of the Wi-Fi network. Find networks shows the networks near the gateway: click one to put its SSID into the field.\nThe gateway uses 2.4 GHz only. It cannot join an enterprise network (802.1X).\n~1 to 32 bytes. Necessary when Enabled is on.",
 wpw:"The password of the Wi-Fi network: 8 to 63 characters (WPA2 or WPA3), or 64 hexadecimal digits (the PSK). Empty = an open network.\nThe gateway keeps it in NVS, not in the configuration document.\n~Default: empty.",
 v6en:"IPv6 together with IPv4, on each interface. Each interface then gets a link-local address.\nThe gateway learns the default IPv6 router from the router advertisements. There is no static IPv6 gateway.\n~Default: off.",
 slaac:"Stateless address autoconfiguration: each interface makes an address from the prefix in the router advertisements.\n~Default: on.",
 v6addr:"A static IPv6 address for Ethernet. The prefix on the link is /64. Example: fd00:1::50.\nNot a multicast or a link-local address, not :: and not ::1.\n~Default: empty = no static address.",
 v6dns:"An IPv6 DNS server. DHCPv4 fills the first two DNS positions, and this server is the third.\n~Default: empty.",
 ntp:"The names, IPv4 or IPv6 addresses of the SNTP servers. Example: pool.ntp.org.\nThe gateway asks server 1 first. When a server does not answer, the gateway asks the next server.\nWithout a valid clock, the gateway does not connect to the MQTT broker and sends no NBIRTH.\n~1 to 3 servers, up to 127 bytes each. Default: pool.ntp.org.",
 proto:"The MQTT version for all the brokers. With 5, each CONNECT has Clean Start = 1 and Session Expiry Interval = 0.\nThe topics, the QoS and the payloads are the same with the two versions.\n~3.1.1 or 5. Default: 3.1.1.",
 bk:"Up to 3 brokers, in order, after the primary broker. When the gateway cannot connect to a broker, it goes to the next broker. After the last broker, it goes to the first broker.\nAll the brokers use the same user, password, client ID, keepalive, protocol and TLS. An empty port = the port of the primary broker.\n~0 to 3 brokers. Default: none.",
 fo:"The number of failed attempts in sequence on a broker before the gateway goes to the next broker. A stable session sets the count to zero.\n~1 to 20. Default: 3.",
 ret:"0 = the gateway stays on a backup broker until that broker fails.\nWith a value N, the gateway ends a stable session on a backup broker after N seconds (NDEATH). Then it tries the primary broker one time. If that attempt fails, it goes to the first backup broker.\n~0 to 86400. Default: 0.",
 tls:"TLS between the gateway and each broker of the list, with TLS 1.2 or 1.3. The gateway examines the certificate of the broker and its name.\nThe gateway examines the dates of the certificates: the TLS connection waits for a valid clock.\nThe files are PEM files in the gateway. Load a file adds a file.",
 tlsen:"On: TLS to each broker. The default port becomes 8883.\nOff: TCP without encryption. The gateway still examines the files that you select.\n~Default: off.",
 ca:"The PEM file with the CA certificates that signed the certificate of the broker.\n(none) = the public root CAs of ESP-IDF, for a broker with a certificate of a public CA.\n~Default: none.",
 sn:"The name that the certificate of the broker must contain (SAN or CN). Empty = the host of each broker in the list.\nUse it when all the brokers have one certificate with one name. You cannot disable the name check.\n~Default: empty.",
 crt:"The certificate of the gateway for mutual TLS: the broker examines it. Select the client key together with it.\n~Default: none = no client certificate.",
 key:"The private key of the client certificate, not encrypted (PKCS#1, SEC1 or PKCS#8). It must agree with the client certificate.\nThe gateway never sends a private key back to the browser.\n~Necessary with a client certificate, and only with it.",
 webon:"Off: after the restart, the gateway starts no web server. This page and the REST API do not answer.\nA push of BOOT for 2 to 10 s starts the web server and the access point again. The web server also starts in recovery mode and in commissioning.\n~Default: on.",
 https:"On: HTTPS with the self-signed certificate of the gateway. The HTTP port only sends the browser to the HTTPS port.\nOff: plain HTTP on the HTTP port. The password and the configuration then go over the network as clear text.\n~Default: on.",
 http:"The TCP port of HTTP. With HTTPS on, it only sends the browser to the HTTPS port.\n~1 to 65535, not the HTTPS port. Default: 80.",
 mben:"The Modbus TCP server: a PLC or a SCADA reads and writes the RS485 devices through the gateway, one request at a time.\nModbus TCP has no authentication. Limit the clients with Allowed clients.\n~Default: off.",
 idle:"The gateway closes a connection without requests after this time.\n~0 to 3600 s. 0 = never. Default: 60.",
 mbc:"The IPv4 addresses (a.b.c.d) or networks (a.b.c.d/n) that can connect. The gateway closes a connection from another source without a response.\nThe gateway always refuses a connection through the access point.\n~Up to 8. Empty = any client, with a warning in the log.",
 lunit:"The gateway answers this unit itself, and does not send it to the RS485 bus. A PLC or a SCADA can read the DIs, the DOs, the pulse counters and the run hours.\n`discrete` (FC02) 0 to 7: DI/1 to DI/8. `coil` (FC01) 0 to 7: DO/1 to DO/8. `input` (FC04) 0 to 31: the counters of DI/1 to DI/8. `input` 32 to 63 and 64 to 95: the run hours of DI/1 to DI/8 and DO/1 to DO/8, in seconds (0 when the channel does not count them). Each value has 4 registers (uint64, big).\n~1 to 247, not the Unit ID of a device. Default: 0 = off.",
 lwr:"On: a client can switch the DOs with FC05 and FC15 on the local unit. The gateway refuses a DO that a local rule drives (exception 03), as for an NCMD.\nOff: the gateway answers a write with exception 01.\n~Default: off.",
 slhost:"The name, IPv4 or IPv6 address of the syslog server. The gateway sends a copy of its log on UDP (RFC 5424).\n~Up to 127 bytes. Default: empty = no remote syslog.",
 sllvl:"The minimum severity that the gateway sends.\n~error, warning, info or debug. Default: info.",
 /* #221: the Sparkplug diagnostics, store & forward and the CA of the image server */
 diag:"The gateway sends the node diagnostics in an NDATA at this period: the uptime, the heap, the largest free block, the free PSRAM, the temperature and the Modbus counters.\n0 = the diagnostics go only in the NBIRTH.\n~0, or 10 to 86400. Default: 60.",
 sf:"Off: without an MQTT session, the gateway keeps only the last value of each metric.\nOn: the gateway keeps each change in a buffer in RAM (40 000 samples). In the next session, it publishes the changes with `is_historical = true`.\nThe spill to the microSD card moves the oldest samples to the card when the buffer is three quarters full.\n~Default: off. Spill: off, 131072 KB (128 MB).",
 sfsd:"The gateway moves the oldest samples of the RAM buffer to the microSD card, in blocks of 4 KB, when the buffer is three quarters full. In the next session, it publishes the samples of the card first.\nThe card is only for the gateway. The data on the card stays after a restart and after a power cut.\n~Default: off. Only with store & forward on.",
 sfkb:"The space that the gateway uses on the card for the samples, in KB. 1 MB holds approximately 43 000 samples. Example: 128 MB keeps approximately 31 h of 50 changes each second.\nOn a card that a PC formatted with clusters of 4 KB, the gateway uses 512 MB at most.\n~64 to 4 194 304 KB (4 GB). Default: 131072 (128 MB).",
 otaca:"The PEM file with the CA certificates that signed the certificate of the server of the images. The gateway uses it for an update from a URL: from the Status tab or from MQTT.\nEmpty = the CA file of the MQTT card when TLS is on, else the public root CAs of ESP-IDF.\n~Default: empty.",
 wref:"The number of DCMD writes to this device that the gateway refused. The value was out of the write limits of the tag (Write min, Write max).\nThe gateway did not write these values to the device. The log has a warning for each refusal.\n~The count starts at 0 at each start of the gateway. The row shows it only when it is more than 0. Modbus TCP requests have no write limits."
};
export function qi(k,t){return `<button type="button" class="qi" data-x="${k}" data-t="${esc(t)}" aria-label="About ${esc(t)}" aria-expanded="false" aria-controls="xpl">?</button>`}
/* #190: one explainer for all the (?) buttons. It opens on hover, on keyboard focus and on a click
   or tap (a click keeps it open). Esc, a click outside or a second click closes it. At the width
   of a phone it is a sheet at the bottom of the screen (a dialog), on a scrim. */
const XPL=document.createElement("div"),XSCR=document.createElement("div");
export let xb=null,xpin=false,xt=0,xskip=null;
export const narrow=()=>matchMedia("(max-width:600px)").matches;
const xfmt=s=>esc(s).replace(/`([^`]+)`/g,"<code>$1</code>");
function xText(s){const [m,n]=s.split("\n~");return m.split("\n").map(p=>`<p>${xfmt(p)}</p>`).join("")+(n?`<p class="mut">${xfmt(n)}</p>`:"")}
export function xPos(){
 if(!xb||XPL.classList.contains("sheet"))return;
 const r=xb.getBoundingClientRect(),w=XPL.offsetWidth,h=XPL.offsetHeight;let t=r.bottom+6;
 if(t+h>innerHeight-8&&r.top-6-h>8)t=r.top-6-h;
 XPL.style.left=Math.max(8,Math.min(r.left-8,innerWidth-w-8))+"px";XPL.style.top=t+"px";
}
export function xOpen(b,pin){
 clearTimeout(xt);
 if(xb!==b){xClose(false);xb=b;$("#xpl-t").textContent=b.dataset.t;$("#xpl-b").innerHTML=xText(HELP[b.dataset.x]||"")}
 xpin=xpin||pin;const sh=narrow();
 XPL.classList.toggle("sheet",sh);XSCR.classList.toggle("hidden",!sh);XPL.classList.remove("hidden");
 XPL.setAttribute("role",sh?"dialog":"tooltip");
 if(sh){XPL.setAttribute("aria-modal","true");XPL.setAttribute("aria-labelledby","xpl-t");XPL.style.left=XPL.style.top=""}
 else{XPL.removeAttribute("aria-modal");XPL.removeAttribute("aria-labelledby")}
 b.classList.add("on");b.setAttribute("aria-expanded","true");b.setAttribute("aria-describedby","xpl");
 xPos();if(sh&&pin)XPL.querySelector(".x").focus();
}
function xClose(back){
 clearTimeout(xt);if(!xb)return;const b=xb;xb=null;xpin=false;
 b.classList.remove("on");b.setAttribute("aria-expanded","false");b.removeAttribute("aria-describedby");
 XPL.classList.add("hidden");XSCR.classList.add("hidden");
 if(back&&b.isConnected){xskip=b;b.focus()}
}
const qiOf=e=>e.target.closest?e.target.closest("button.qi"):null;
export function xKeep(f){if(!xb||xb.isConnected||!xb.dataset.k)return;const k=xb.dataset.k,n=document.querySelector(`button.qi[data-k="${k}"]`);
 if(!n){xClose(false);return}
 n.classList.add("on");n.setAttribute("aria-expanded","true");n.setAttribute("aria-describedby","xpl");xb=n;xPos();if(f){xskip=n;n.focus()}}

/* the wiring of the elements of this part: main.js calls it once, in the order of the page */
export function init(){
XPL.id="xpl";XPL.className="xpl hidden";XPL.innerHTML=`<div class="hd"><b id="xpl-t"></b><button type="button" class="x" aria-label="Close">&times;</button></div><div id="xpl-b"></div>`;
XSCR.className="scrim hidden";document.body.append(XSCR,XPL);
document.addEventListener("click",e=>{const b=qiOf(e);
 if(b){if(xb===b&&xpin)xClose(false);else xOpen(b,true);return}
 if(e.target.closest&&e.target.closest("#xpl .x")){xClose(true);return}
 if(xb&&!XPL.contains(e.target))xClose(false)});
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&xb){xClose(XPL.contains(document.activeElement));e.preventDefault()}});
document.addEventListener("focusin",e=>{const b=qiOf(e);
 if(b){if(xskip===b)xskip=null;else if(!narrow()&&!xpin)xOpen(b,false);return}
 if(xb&&!XPL.contains(e.target))xClose(false)});
document.addEventListener("focusout",e=>{if(xb&&e.target===xb&&!xpin)xClose(false)});
document.addEventListener("pointerover",e=>{if(e.pointerType!=="mouse")return;const b=qiOf(e);
 if(b&&!narrow()&&!xpin)xOpen(b,false);else if(xb&&XPL.contains(e.target))clearTimeout(xt)});
document.addEventListener("pointerout",e=>{if(e.pointerType!=="mouse"||!xb||xpin||document.activeElement===xb)return;
 const to=e.relatedTarget;if((qiOf(e)===xb||XPL.contains(e.target))&&!(to&&(xb.contains(to)||XPL.contains(to))))xt=setTimeout(()=>xClose(false),150)});
}
