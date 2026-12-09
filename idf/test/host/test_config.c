/* QA-1: configuration parsing and validation (CFG-1, SPEC section 6). */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "gw_config.h"
#include "gw_sfspill.h"
#include "gw_utf8.h"
#include "support.h"
#include "unity.h"

static gw_config_t cfg;
static gw_cfg_err_t err;

void setUp(void) {}
void tearDown(void) {}

static bool parse(const char *json)
{
    return gw_config_parse(json, strlen(json), &cfg, &err);
}

/* Minimal valid document with one device whose single tag is @p tag_json. */
static bool parse_tag(const char *tag_json)
{
    char doc[1024];
    snprintf(doc, sizeof(doc),
             "{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":\"E\"},"
             "\"devices\":[{\"name\":\"D\",\"unit_id\":1,\"tags\":[%s]}]}",
             tag_json);
    return parse(doc);
}

#define ASSERT_REJECTED(ok, fragment)                                                     \
    do {                                                                                  \
        TEST_ASSERT_FALSE_MESSAGE(ok, "document should be rejected");                     \
        TEST_ASSERT_NOT_NULL_MESSAGE(strstr(err.msg, fragment), err.msg);                 \
    } while (0)

static void test_spec_example(void)
{
    size_t len;
    const char *json = support_read_file(GW_SPEC_EXAMPLE, &len);
    TEST_ASSERT_TRUE_MESSAGE(gw_config_parse(json, len, &cfg, &err), err.msg);
    TEST_ASSERT_TRUE(cfg.network.dhcp);
    TEST_ASSERT_EQUAL_UINT8_ARRAY(((uint8_t[]){192, 168, 1, 50}), cfg.network.ip, 4);
    TEST_ASSERT_EQUAL_UINT8(1, cfg.ntp.server_count);
    TEST_ASSERT_EQUAL_STRING("pool.ntp.org", cfg.ntp.servers[0]);
    TEST_ASSERT_EQUAL_STRING("192.168.1.10", cfg.mqtt.host);
    TEST_ASSERT_EQUAL(1883, cfg.mqtt.port);
    TEST_ASSERT_EQUAL_STRING("GW01", cfg.mqtt.client_id);  /* empty client_id -> edge_node_id */
    TEST_ASSERT_EQUAL(30, cfg.mqtt.keepalive_s);
    TEST_ASSERT_EQUAL_STRING("Plant1", cfg.sparkplug.group_id);
    TEST_ASSERT_EQUAL_STRING("GW01", cfg.sparkplug.edge_node_id);
    TEST_ASSERT_EQUAL(9600, cfg.rs485.baud);
    TEST_ASSERT_EQUAL(GW_PARITY_NONE, cfg.rs485.parity);
    TEST_ASSERT_EQUAL(1, cfg.rs485.stop_bits);
    TEST_ASSERT_EQUAL(200, cfg.rs485.response_timeout_ms);
    TEST_ASSERT_EQUAL(2, cfg.rs485.retries);
    TEST_ASSERT_EQUAL(5, cfg.rs485.inter_frame_delay_ms);
    TEST_ASSERT_EQUAL(20, cfg.local_io.di_debounce_ms[0]);
    TEST_ASSERT_EQUAL(1, cfg.device_count);
    TEST_ASSERT_EQUAL(3, cfg.tag_count);
    const gw_device_cfg_t *d = &cfg.devices[0];
    TEST_ASSERT_EQUAL_STRING("Meter1", d->name);
    TEST_ASSERT_EQUAL(1, d->unit_id);
    TEST_ASSERT_EQUAL(1000, d->poll_ms);
    TEST_ASSERT_EQUAL(3, d->offline_after);
    const gw_tag_cfg_t *v = &cfg.tags[0];
    TEST_ASSERT_EQUAL_STRING("Voltage", v->name);
    TEST_ASSERT_EQUAL(GW_AREA_INPUT, v->area);
    TEST_ASSERT_EQUAL(GW_TYPE_FLOAT32, v->type);
    TEST_ASSERT_EQUAL(GW_WORD_BIG, v->word_order);
    TEST_ASSERT_EQUAL_DOUBLE(0.1, v->deadband);
    TEST_ASSERT_EQUAL_STRING("V", v->units);
    const gw_tag_cfg_t *sp = &cfg.tags[1];
    TEST_ASSERT_EQUAL(GW_AREA_HOLDING, sp->area);
    TEST_ASSERT_EQUAL(10, sp->address);
    TEST_ASSERT_EQUAL_DOUBLE(0.1, sp->scale);
    TEST_ASSERT_EQUAL_DOUBLE(0.0, sp->offset);   /* default */
    TEST_ASSERT_TRUE(sp->writable);
    TEST_ASSERT_EQUAL(GW_TYPE_BOOL, cfg.tags[2].type);
    TEST_ASSERT_EQUAL(2, gw_config_find_tag(&cfg, 0, "Run"));
    TEST_ASSERT_EQUAL(-1, gw_config_find_tag(&cfg, 0, "Nope"));
    TEST_ASSERT_EQUAL(0, gw_config_find_device(&cfg, "Meter1", 6));
    /* issue #13: out of range is a sentinel, not device 0 */
    TEST_ASSERT_EQUAL(0, gw_config_tag_device(&cfg, 2));
    TEST_ASSERT_EQUAL(GW_NO_DEVICE, gw_config_tag_device(&cfg, 3));
    TEST_ASSERT_EQUAL(GW_NO_DEVICE, gw_config_tag_device(&cfg, UINT16_MAX));
    TEST_ASSERT_EQUAL(-1, gw_config_find_device(&cfg, "Meter", 5));
}

static void test_embedded_default_is_valid(void)
{
    size_t len;
    const char *json = support_read_file(GW_DEFAULT_CONFIG, &len);
    TEST_ASSERT_TRUE_MESSAGE(gw_config_parse(json, len, &cfg, &err), err.msg);
}

static void test_defaults_and_static_ip(void)
{
    TEST_ASSERT_TRUE_MESSAGE(
        parse("{\"network\":{\"dhcp\":false,\"ip\":\"10.0.0.2\",\"netmask\":\"255.0.0.0\","
              "\"gateway\":\"10.0.0.1\"},\"mqtt\":{\"host\":\"b\",\"client_id\":\"cid\"},"
              "\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":\"E\"}}"),
        err.msg);
    TEST_ASSERT_FALSE(cfg.network.dhcp);
    TEST_ASSERT_EQUAL_UINT8_ARRAY(((uint8_t[]){10, 0, 0, 1}), cfg.network.gateway, 4);
    TEST_ASSERT_EQUAL_UINT8_ARRAY(((uint8_t[]){0, 0, 0, 0}), cfg.network.dns, 4);
    TEST_ASSERT_EQUAL_STRING("cid", cfg.mqtt.client_id);
    TEST_ASSERT_EQUAL(1883, cfg.mqtt.port);
    TEST_ASSERT_EQUAL(9600, cfg.rs485.baud);
    TEST_ASSERT_EQUAL(20, cfg.local_io.di_debounce_ms[7]);
    TEST_ASSERT_EQUAL(0, cfg.device_count);
}

/* Document with @p network_json as the "network" section. */
static bool parse_network(const char *network_json)
{
    char doc[1024];
    snprintf(doc, sizeof(doc),
             "{\"network\":%s,\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","
             "\"edge_node_id\":\"E\"}}",
             network_json);
    return parse(doc);
}

/* NET-4: optional "network.wifi" section. */
static void test_wifi_section(void)
{
    TEST_ASSERT_TRUE_MESSAGE(parse_network("{\"dhcp\":true}"), err.msg);
    TEST_ASSERT_FALSE(cfg.network.wifi.enabled);   /* absent = Ethernet only, as in the MVP */
    TEST_ASSERT_EQUAL(GW_WIFI_BACKUP, cfg.network.wifi.role);
    TEST_ASSERT_EQUAL(30, cfg.network.wifi.failback_s);
    TEST_ASSERT_TRUE(cfg.network.wifi.ipv4.dhcp);

    TEST_ASSERT_TRUE_MESSAGE(
        parse_network("{\"wifi\":{\"enabled\":true,\"ssid\":\"Plant WLAN\",\"password\":"
                      "\"12345678\",\"role\":\"primary\",\"failback_s\":0,\"dhcp\":false,"
                      "\"ip\":\"10.1.0.5\",\"netmask\":\"255.255.0.0\",\"gateway\":\"10.1.0.1\","
                      "\"dns\":\"10.1.0.2\"}}"),
        err.msg);
    TEST_ASSERT_TRUE(cfg.network.dhcp);   /* the Ethernet keys keep their defaults */
    TEST_ASSERT_TRUE(cfg.network.wifi.enabled);
    TEST_ASSERT_EQUAL_STRING("Plant WLAN", cfg.network.wifi.ssid);
    TEST_ASSERT_EQUAL_STRING("12345678", cfg.network.wifi.password);
    TEST_ASSERT_EQUAL(GW_WIFI_PRIMARY, cfg.network.wifi.role);
    TEST_ASSERT_EQUAL(0, cfg.network.wifi.failback_s);
    TEST_ASSERT_FALSE(cfg.network.wifi.ipv4.dhcp);
    TEST_ASSERT_EQUAL_UINT8_ARRAY(((uint8_t[]){10, 1, 0, 5}), cfg.network.wifi.ipv4.ip, 4);
    TEST_ASSERT_EQUAL_UINT8_ARRAY(((uint8_t[]){10, 1, 0, 2}), cfg.network.wifi.ipv4.dns, 4);

    /* open network and a raw 64-hex-digit PSK */
    TEST_ASSERT_TRUE_MESSAGE(parse_network("{\"wifi\":{\"enabled\":true,\"ssid\":\"open\"}}"),
                             err.msg);
    TEST_ASSERT_TRUE_MESSAGE(
        parse_network("{\"wifi\":{\"enabled\":true,\"ssid\":\"s\",\"password\":\"0123456789"
                      "abcdef0123456789ABCDEF0123456789abcdef0123456789abcdef\"}}"),
        err.msg);
    /* disabled: an empty SSID is fine (the section can stay in the file) */
    TEST_ASSERT_TRUE_MESSAGE(parse_network("{\"wifi\":{\"enabled\":false}}"), err.msg);

    ASSERT_REJECTED(parse_network("{\"wifi\":{\"enabled\":true}}"),
                    "network.wifi.ssid: required with enabled=true");
    ASSERT_REJECTED(parse_network("{\"wifi\":{\"enabled\":true,\"ssid\":"
                                  "\"123456789012345678901234567890123\"}}"),
                    "network.wifi.ssid: string too long (33 characters, maximum 32)");
    ASSERT_REJECTED(parse_network("{\"wifi\":{\"enabled\":true,\"ssid\":\"s\",\"password\":"
                                  "\"1234567\"}}"),
                    "network.wifi.password");
    ASSERT_REJECTED(parse_network("{\"wifi\":{\"enabled\":true,\"ssid\":\"s\",\"password\":\"0123456789"
                                  "abcdef0123456789abcdef0123456789abcdef0123456789abcdeg\"}}"),
                    "network.wifi.password");
    ASSERT_REJECTED(parse_network("{\"wifi\":{\"role\":\"tertiary\"}}"),
                    "network.wifi.role: invalid value (expected backup|primary)");
    ASSERT_REJECTED(parse_network("{\"wifi\":{\"failback_s\":3601}}"),
                    "network.wifi.failback_s: value 3601 out of range");
    ASSERT_REJECTED(parse_network("{\"wifi\":{\"enabled\":true,\"ssid\":\"s\",\"dhcp\":false}}"),
                    "network.wifi.ip: missing required field");
    ASSERT_REJECTED(parse_network("{\"wifi\":{\"enabled\":true,\"ssid\":\"s\",\"dhcp\":false,"
                                  "\"ip\":\"10.0.0.2\",\"netmask\":\"255.0.0.0\",\"gateway\":\"10.0.0\"}}"),
                    "network.wifi.gateway: '10.0.0' is not a valid IPv4 address");
    /* issue #226: decimal numbers without a leading zero, a sign or a space (inet_pton) */
    static const char *const bad_ip[] = {"010.0.0.2", "10.0.0.02", "+10.0.0.2", " 10.0.0.2",
                                         "10.0.0.2 ", "10.-0.0.2", "10.0.0.256", "10..0.2"};
    for (size_t i = 0; i < sizeof(bad_ip) / sizeof(bad_ip[0]); i++) {
        char doc[200];
        snprintf(doc, sizeof(doc), "{\"wifi\":{\"enabled\":true,\"ssid\":\"s\",\"dhcp\":false,"
                 "\"ip\":\"%s\",\"netmask\":\"255.0.0.0\",\"gateway\":\"10.0.0.1\"}}", bad_ip[i]);
        TEST_ASSERT_FALSE_MESSAGE(parse_network(doc), bad_ip[i]);
        TEST_ASSERT_NOT_NULL_MESSAGE(strstr(err.msg, "is not a valid IPv4 address"), err.msg);
    }
    TEST_ASSERT_TRUE_MESSAGE(parse_network("{\"wifi\":{\"enabled\":true,\"ssid\":\"s\",\"dhcp\":"
                                           "false,\"ip\":\"0.0.0.0\",\"netmask\":\"255.255.255.0\","
                                           "\"gateway\":\"10.100.0.1\"}}"), err.msg);
    ASSERT_REJECTED(parse_network("{\"wifi\":{\"sssid\":\"x\"}}"),
                    "network.wifi.sssid: unknown key");
    ASSERT_REJECTED(parse_network("{\"wifi\":true}"), "network.wifi: expected a JSON object");
}

static void assert_ipv6(const char *text, const uint8_t expected[16])
{
    uint8_t a[16];
    TEST_ASSERT_TRUE_MESSAGE(gw_parse_ipv6(text, a), text);
    TEST_ASSERT_EQUAL_UINT8_ARRAY_MESSAGE(expected, a, 16, text);
}

static void test_ipv6_literals(void)
{
    assert_ipv6("2001:db8::1", (const uint8_t[16]){0x20, 0x01, 0x0d, 0xb8, [15] = 1});
    assert_ipv6("2001:0DB8:0000:0000:0000:0000:0000:0001",
                (const uint8_t[16]){0x20, 0x01, 0x0d, 0xb8, [15] = 1});
    assert_ipv6("::", (const uint8_t[16]){0});
    assert_ipv6("::1", (const uint8_t[16]){[15] = 1});
    assert_ipv6("fe80::", (const uint8_t[16]){0xfe, 0x80});
    assert_ipv6("1:2:3:4:5:6:7::", (const uint8_t[16]){0, 1, 0, 2, 0, 3, 0, 4, 0, 5, 0, 6, 0, 7});
    assert_ipv6("::ffff:192.0.2.1",
                (const uint8_t[16]){[10] = 0xff, [11] = 0xff, [12] = 192, [13] = 0, [14] = 2, [15] = 1});
    assert_ipv6("fec0::1234", (const uint8_t[16]){0xfe, 0xc0, [14] = 0x12, [15] = 0x34});
    static const char *const bad[] = {
        "", ":", ":::", "1::2::3", "2001:db8::1:", ":2001:db8::1", "12345::1", "g::1",
        "1:2:3:4:5:6:7:8:9", "1:2:3:4:5:6:7", "1:2:3:4:5:6:7:8::", "::1.2.3", "::1.2.3.256",
        "1:2:3:4:5:6:7:1.2.3.4", "fe80::1%eth0", "2001:db8::1 ",
        /* issue #226 (fuzz_text, against inet_pton): the dotted quad is decimal, without a
         * leading zero, a sign or a space */
        "::ffff:40.1.062.1", "::ffff:1.2.3.04", "::ffff:+1.2.3.4", "::ffff: 1.2.3.4",
        "::ffff:1.-0.3.4", "::ffff:1.2.3.4 ", "::ffff:1.2.3.0004",
    };
    uint8_t a[16];
    for (size_t i = 0; i < sizeof(bad) / sizeof(bad[0]); i++) {
        TEST_ASSERT_FALSE_MESSAGE(gw_parse_ipv6(bad[i], a), bad[i]);
    }
}

/* NET-7: optional "network.ipv6" section. */
static void test_ipv6_section(void)
{
    TEST_ASSERT_TRUE_MESSAGE(parse_network("{\"dhcp\":true}"), err.msg);
    TEST_ASSERT_FALSE(cfg.network.ipv6.enabled);   /* absent = IPv4 only, as in the MVP */
    TEST_ASSERT_TRUE(cfg.network.ipv6.slaac);
    TEST_ASSERT_FALSE(cfg.network.ipv6.has_address);
    TEST_ASSERT_FALSE(cfg.network.ipv6.has_dns);

    TEST_ASSERT_TRUE_MESSAGE(
        parse_network("{\"ipv6\":{\"enabled\":true,\"slaac\":false,\"address\":"
                      "\"fd00:1::50\",\"dns\":\"2001:4860:4860::8888\"}}"),
        err.msg);
    TEST_ASSERT_TRUE(cfg.network.ipv6.enabled);
    TEST_ASSERT_FALSE(cfg.network.ipv6.slaac);
    TEST_ASSERT_TRUE(cfg.network.ipv6.has_address);
    TEST_ASSERT_EQUAL_UINT8_ARRAY(((uint8_t[16]){0xfd, 0, 0, 1, [15] = 0x50}),
                                  cfg.network.ipv6.address, 16);
    TEST_ASSERT_TRUE(cfg.network.ipv6.has_dns);
    TEST_ASSERT_EQUAL_HEX8(0x88, cfg.network.ipv6.dns[15]);

    ASSERT_REJECTED(parse_network("{\"ipv6\":{\"enabled\":true,\"address\":\"2001:db8::g\"}}"),
                    "network.ipv6.address: '2001:db8::g' is not a valid IPv6 address");
    ASSERT_REJECTED(parse_network("{\"ipv6\":{\"address\":\"fe80::1\"}}"),
                    "network.ipv6.address: expected a global unicast");
    ASSERT_REJECTED(parse_network("{\"ipv6\":{\"address\":\"ff02::1\"}}"), "network.ipv6.address");
    ASSERT_REJECTED(parse_network("{\"ipv6\":{\"address\":\"::1\"}}"), "network.ipv6.address");
    ASSERT_REJECTED(parse_network("{\"ipv6\":{\"dns\":\"8.8.8.8\"}}"),
                    "network.ipv6.dns: '8.8.8.8' is not a valid IPv6 address");
    ASSERT_REJECTED(parse_network("{\"ipv6\":{\"enabled\":1}}"),
                    "network.ipv6.enabled: expected true or false");
    ASSERT_REJECTED(parse_network("{\"ipv6\":{\"prefix_len\":64}}"),
                    "network.ipv6.prefix_len: unknown key");
}

/* REL-4: optional "syslog" section. */
static void test_syslog_section(void)
{
    static const char base[] = "\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","
                               "\"edge_node_id\":\"E\"}";
    char doc[512];
    snprintf(doc, sizeof(doc), "{%s}", base);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_EQUAL_STRING("", cfg.syslog.host);   /* absent = disabled */
    TEST_ASSERT_EQUAL(514, cfg.syslog.port);
    TEST_ASSERT_EQUAL(GW_LOG_INFO, cfg.syslog.level);

    snprintf(doc, sizeof(doc),
             "{%s,\"syslog\":{\"host\":\"logs.plant.local\",\"port\":5514,\"level\":\"warning\"}}",
             base);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_EQUAL_STRING("logs.plant.local", cfg.syslog.host);
    TEST_ASSERT_EQUAL(5514, cfg.syslog.port);
    TEST_ASSERT_EQUAL(GW_LOG_WARNING, cfg.syslog.level);
    snprintf(doc, sizeof(doc), "{%s,\"syslog\":{\"host\":\"fd00::10\",\"level\":\"debug\"}}", base);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_EQUAL(GW_LOG_DEBUG, cfg.syslog.level);
    snprintf(doc, sizeof(doc), "{%s,\"syslog\":{\"level\":\"error\"}}", base);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_EQUAL(GW_LOG_ERROR, cfg.syslog.level);

    snprintf(doc, sizeof(doc), "{%s,\"syslog\":{\"host\":\"h\",\"port\":0}}", base);
    ASSERT_REJECTED(parse(doc), "syslog.port: value 0 out of range");
    snprintf(doc, sizeof(doc), "{%s,\"syslog\":{\"level\":\"notice\"}}", base);
    ASSERT_REJECTED(parse(doc), "syslog.level: invalid value (expected error|warning|info|debug)");
    snprintf(doc, sizeof(doc), "{%s,\"syslog\":{\"facility\":16}}", base);
    ASSERT_REJECTED(parse(doc), "syslog.facility: unknown key");
    /* an unknown key longer than the path buffer: the path ends with "..." (the cut is visible) */
    char key[121];
    memset(key, 'k', sizeof(key) - 1);
    key[sizeof(key) - 1] = '\0';
    snprintf(doc, sizeof(doc), "{%s,\"syslog\":{\"%s\":1}}", base, key);
    ASSERT_REJECTED(parse(doc), "...: unknown key");
    TEST_ASSERT_EQUAL_size_t(GW_CFG_PATH_SIZE - 1, strlen(err.path));
    TEST_ASSERT_EQUAL_STRING("...", err.path + GW_CFG_PATH_SIZE - 4);
    TEST_ASSERT_EQUAL_STRING_LEN("syslog.kkk", err.path, 10);
    snprintf(doc, sizeof(doc), "{%s,\"syslog\":{\"host\":5}}", base);
    ASSERT_REJECTED(parse(doc), "syslog.host: expected a string");
}

/* #206: the optional section "gateway": a name and a location for people (kept: the NBIRTH
 * and the status give them) and a comment (validated only). */
static void test_gateway_section(void)
{
    static const char base[] = "\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","
                               "\"edge_node_id\":\"E\"}";
    char doc[1024];
    snprintf(doc, sizeof(doc), "{%s}", base);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_EQUAL_STRING("", cfg.gateway.name);
    TEST_ASSERT_EQUAL_STRING("", cfg.gateway.location);
    snprintf(doc, sizeof(doc),
             "{%s,\"gateway\":{\"name\":\"Pump panel 2\",\"location\":\"Plant 2, hall B\","
             "\"comment\":\"Feeds the cooling towers 1 and 2. \\u00c4 ext. 214\"}}", base);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_EQUAL_STRING("Pump panel 2", cfg.gateway.name);
    TEST_ASSERT_EQUAL_STRING("Plant 2, hall B", cfg.gateway.location);
    snprintf(doc, sizeof(doc), "{%s,\"gateway\":{}}", base);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    /* 63 bytes for the name and the location, 255 for the comment */
    char s63[64], s64[65], s255[256], s256[257];
    memset(s63, 'n', 63);
    s63[63] = '\0';
    memset(s64, 'n', 64);
    s64[64] = '\0';
    memset(s255, 'c', 255);
    s255[255] = '\0';
    memset(s256, 'c', 256);
    s256[256] = '\0';
    snprintf(doc, sizeof(doc), "{%s,\"gateway\":{\"name\":\"%s\",\"location\":\"%s\","
             "\"comment\":\"%s\"}}", base, s63, s63, s255);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    snprintf(doc, sizeof(doc), "{%s,\"gateway\":{\"name\":\"%s\"}}", base, s64);
    ASSERT_REJECTED(parse(doc), "gateway.name: string too long (64 characters, maximum 63)");
    TEST_ASSERT_EQUAL_STRING("gateway.name", err.path);
    snprintf(doc, sizeof(doc), "{%s,\"gateway\":{\"location\":\"%s\"}}", base, s64);
    ASSERT_REJECTED(parse(doc), "gateway.location: string too long");
    snprintf(doc, sizeof(doc), "{%s,\"gateway\":{\"comment\":\"%s\"}}", base, s256);
    ASSERT_REJECTED(parse(doc), "gateway.comment: string too long (256 characters, maximum 255)");
    snprintf(doc, sizeof(doc), "{%s,\"gateway\":{\"name\":\"a\\tb\"}}", base);
    ASSERT_REJECTED(parse(doc), "gateway.name: control characters are not allowed");
    snprintf(doc, sizeof(doc), "{%s,\"gateway\":{\"location\":\"\xc3\"}}", base);
    ASSERT_REJECTED(parse(doc), "gateway.location: not valid UTF-8");
    snprintf(doc, sizeof(doc), "{%s,\"gateway\":{\"name\":7}}", base);
    ASSERT_REJECTED(parse(doc), "gateway.name: expected a string");
    snprintf(doc, sizeof(doc), "{%s,\"gateway\":{\"area\":\"x\"}}", base);
    ASSERT_REJECTED(parse(doc), "gateway.area: unknown key");
    snprintf(doc, sizeof(doc), "{%s,\"gateway\":\"GW\"}", base);
    ASSERT_REJECTED(parse(doc), "gateway: expected a JSON object");
}

/* FW-1: "ota" section, optional. #223: updates from MQTT (ota.mqtt) are off by default, and the
 * old key ota.enabled is unknown (dropped, no migration before v1.0). */
static void test_ota_section(void)
{
    static const char base[] = "\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","
                               "\"edge_node_id\":\"E\"}";
    char doc[512];
    snprintf(doc, sizeof(doc), "{%s}", base);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_FALSE(cfg.ota.mqtt);
    TEST_ASSERT_EQUAL_STRING("", cfg.ota.ca_file);
    snprintf(doc, sizeof(doc), "{%s,\"ota\":{}}", base);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_FALSE(cfg.ota.mqtt);
    snprintf(doc, sizeof(doc), "{%s,\"ota\":{\"mqtt\":true,\"ca_file\":\"fw-ca.pem\"}}", base);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_TRUE(cfg.ota.mqtt);
    TEST_ASSERT_EQUAL_STRING("fw-ca.pem", cfg.ota.ca_file);
    snprintf(doc, sizeof(doc), "{%s,\"ota\":{\"ca_file\":\"../ca.pem\"}}", base);
    ASSERT_REJECTED(parse(doc), "ota.ca_file: '../ca.pem' is not a valid file name");
    TEST_ASSERT_EQUAL_STRING("ota.ca_file", err.path);
    snprintf(doc, sizeof(doc), "{%s,\"ota\":{\"mqtt\":1}}", base);
    ASSERT_REJECTED(parse(doc), "ota.mqtt: expected true or false");
    snprintf(doc, sizeof(doc), "{%s,\"ota\":{\"enabled\":true}}", base);
    ASSERT_REJECTED(parse(doc), "ota.enabled: unknown key");
    snprintf(doc, sizeof(doc), "{%s,\"ota\":{\"url\":\"https://x/y\"}}", base);
    ASSERT_REJECTED(parse(doc), "ota.url: unknown key");
    snprintf(doc, sizeof(doc), "{%s,\"ota\":true}", base);
    ASSERT_REJECTED(parse(doc), "ota: expected a JSON object");
}

/* Document with "mqtt": {@p mqtt_body} and a minimal sparkplug section. */
static bool parse_mqtt(const char *mqtt_body)
{
    char doc[2048];
    snprintf(doc, sizeof(doc),
             "{\"mqtt\":{%s},\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":\"E\"}}",
             mqtt_body);
    return parse(doc);
}

/* MQTT-4: optional "mqtt.tls" section. */
static void test_tls_section(void)
{
    TEST_ASSERT_TRUE_MESSAGE(parse_mqtt("\"host\":\"b\""), err.msg);
    TEST_ASSERT_FALSE(cfg.mqtt.tls.enabled);   /* absent = plain TCP, as in the MVP */
    TEST_ASSERT_EQUAL(1883, cfg.mqtt.port);
    TEST_ASSERT_EQUAL_STRING("", cfg.mqtt.tls.ca_file);

    /* TLS on: the default port becomes 8883; an explicit port wins */
    TEST_ASSERT_TRUE_MESSAGE(parse_mqtt("\"host\":\"b\",\"tls\":{\"enabled\":true}"), err.msg);
    TEST_ASSERT_TRUE(cfg.mqtt.tls.enabled);
    TEST_ASSERT_EQUAL(8883, cfg.mqtt.port);
    TEST_ASSERT_EQUAL_STRING("", cfg.mqtt.tls.ca_file);       /* the certificate bundle */
    TEST_ASSERT_EQUAL_STRING("", cfg.mqtt.tls.server_name);   /* verified against the host */
    TEST_ASSERT_TRUE_MESSAGE(parse_mqtt("\"host\":\"10.0.0.5\",\"port\":9883,\"tls\":{"
                                        "\"enabled\":true,\"ca_file\":\"plant-ca_2.pem\","
                                        "\"server_name\":\"broker.plant.local\"}"),
                             err.msg);
    TEST_ASSERT_EQUAL(9883, cfg.mqtt.port);
    TEST_ASSERT_EQUAL_STRING("plant-ca_2.pem", cfg.mqtt.tls.ca_file);
    TEST_ASSERT_EQUAL_STRING("broker.plant.local", cfg.mqtt.tls.server_name);
    /* the keys are validated also with TLS off (a disabled section stays consistent) */
    ASSERT_REJECTED(parse_mqtt("\"host\":\"b\",\"tls\":{\"ca_file\":\"../ca.pem\"}"),
                    "mqtt.tls.ca_file: '../ca.pem' is not a valid file name");

    static const char *const bad_names[] = {"/cfg/ca.pem", "a b.pem", ".hidden", "config.json",
                                            "config.json.tmp", "ca\\\\x.pem",
                                            "0123456789012345678901234567890123.pem"};
    for (size_t i = 0; i < sizeof(bad_names) / sizeof(bad_names[0]); i++) {
        char body[256];
        snprintf(body, sizeof(body), "\"host\":\"b\",\"tls\":{\"enabled\":true,\"ca_file\":\"%s\"}",
                 bad_names[i]);
        ASSERT_REJECTED(parse_mqtt(body), "mqtt.tls.ca_file:");
    }
    TEST_ASSERT_TRUE(gw_config_file_name_ok("ca.pem"));
    TEST_ASSERT_TRUE(gw_config_file_name_ok("A-z_0.9"));
    TEST_ASSERT_FALSE(gw_config_file_name_ok(""));
    TEST_ASSERT_FALSE(gw_config_file_name_ok("config.json"));
    /* #443: the mount removes "*.tmp" files, so the configuration cannot name one */
    TEST_ASSERT_FALSE(gw_config_file_name_ok("broker.tmp"));
    TEST_ASSERT_TRUE(gw_config_file_name_ok("broker.tmp.pem"));
    ASSERT_REJECTED(parse_mqtt("\"host\":\"b\",\"tls\":{\"enabled\":true,\"ca_file\":\"ca.tmp\"}"),
                    "mqtt.tls.ca_file: 'ca.tmp' is not a valid file name");
    ASSERT_REJECTED(parse_mqtt("\"host\":\"b\",\"tls\":{\"enabled\":1}"),
                    "mqtt.tls.enabled: expected true or false");
    ASSERT_REJECTED(parse_mqtt("\"host\":\"b\",\"tls\":{\"verify\":false}"),
                    "mqtt.tls.verify: unknown key");
    ASSERT_REJECTED(parse_mqtt("\"host\":\"b\",\"tls\":true"), "mqtt.tls: expected a JSON object");
}

/* MQTT-5: client certificate and key (mutual TLS), both or neither. */
static void test_tls_client_certificate(void)
{
    TEST_ASSERT_TRUE_MESSAGE(parse_mqtt("\"host\":\"b\",\"tls\":{\"enabled\":true}"), err.msg);
    TEST_ASSERT_EQUAL_STRING("", cfg.mqtt.tls.cert_file);
    TEST_ASSERT_EQUAL_STRING("", cfg.mqtt.tls.key_file);
    TEST_ASSERT_TRUE_MESSAGE(parse_mqtt("\"host\":\"b\",\"tls\":{\"enabled\":true,"
                                        "\"cert_file\":\"gw01.crt\",\"key_file\":\"gw01.key\"}"),
                             err.msg);
    TEST_ASSERT_EQUAL_STRING("gw01.crt", cfg.mqtt.tls.cert_file);
    TEST_ASSERT_EQUAL_STRING("gw01.key", cfg.mqtt.tls.key_file);
    ASSERT_REJECTED(parse_mqtt("\"host\":\"b\",\"tls\":{\"enabled\":true,\"cert_file\":\"gw01.crt\"}"),
                    "mqtt.tls.key_file: set cert_file and key_file together");
    ASSERT_REJECTED(parse_mqtt("\"host\":\"b\",\"tls\":{\"enabled\":true,\"key_file\":\"gw01.key\"}"),
                    "mqtt.tls.cert_file: set cert_file and key_file together");
    ASSERT_REJECTED(parse_mqtt("\"host\":\"b\",\"tls\":{\"cert_file\":\"a/b.crt\","
                               "\"key_file\":\"k\"}"),
                    "mqtt.tls.cert_file: 'a/b.crt' is not a valid file name");
}

/* MQTT-6: ordered backup brokers, failover count and return-to-primary policy. */
static void test_backup_brokers(void)
{
    TEST_ASSERT_TRUE_MESSAGE(parse_mqtt("\"host\":\"b\""), err.msg);
    TEST_ASSERT_EQUAL(0, cfg.mqtt.backup_count);   /* absent: one broker, as in the MVP */
    TEST_ASSERT_EQUAL(3, cfg.mqtt.failover_after);
    TEST_ASSERT_EQUAL(0, cfg.mqtt.primary_return_s);

    TEST_ASSERT_TRUE_MESSAGE(parse_mqtt("\"host\":\"a\",\"port\":1884,\"backup_brokers\":["
                                        "{\"host\":\"b\"},{\"host\":\"fd00::2\",\"port\":2883}],"
                                        "\"failover_after\":1,\"primary_return_s\":600"),
                             err.msg);
    TEST_ASSERT_EQUAL(2, cfg.mqtt.backup_count);
    TEST_ASSERT_EQUAL_STRING("b", cfg.mqtt.backup[0].host);
    TEST_ASSERT_EQUAL(1884, cfg.mqtt.backup[0].port);   /* the primary's port */
    TEST_ASSERT_EQUAL_STRING("fd00::2", cfg.mqtt.backup[1].host);
    TEST_ASSERT_EQUAL(2883, cfg.mqtt.backup[1].port);
    TEST_ASSERT_EQUAL(1, cfg.mqtt.failover_after);
    TEST_ASSERT_EQUAL(600, cfg.mqtt.primary_return_s);
    /* with TLS the backups default to 8883 as well */
    TEST_ASSERT_TRUE_MESSAGE(parse_mqtt("\"host\":\"a\",\"tls\":{\"enabled\":true},"
                                        "\"backup_brokers\":[{\"host\":\"b\"}]"),
                             err.msg);
    TEST_ASSERT_EQUAL(8883, cfg.mqtt.backup[0].port);

    ASSERT_REJECTED(parse_mqtt("\"host\":\"a\",\"backup_brokers\":[{\"host\":\"b\"},{\"host\":\"c\"},"
                               "{\"host\":\"d\"},{\"host\":\"e\"}]"),
                    "mqtt.backup_brokers: 4 brokers; the maximum is 3");
    ASSERT_REJECTED(parse_mqtt("\"host\":\"a\",\"backup_brokers\":[{\"port\":1}]"),
                    "mqtt.backup_brokers[0].host: missing required field");
    ASSERT_REJECTED(parse_mqtt("\"host\":\"a\",\"backup_brokers\":[{\"host\":\"b\"},{\"host\":\"\"}]"),
                    "mqtt.backup_brokers[1].host: cannot be empty");
    ASSERT_REJECTED(parse_mqtt("\"host\":\"a\",\"backup_brokers\":[{\"host\":\"b\",\"port\":0}]"),
                    "mqtt.backup_brokers[0].port: value 0 out of range");
    ASSERT_REJECTED(parse_mqtt("\"host\":\"a\",\"backup_brokers\":[{\"host\":\"b\",\"tls\":true}]"),
                    "mqtt.backup_brokers[0].tls: unknown key");
    ASSERT_REJECTED(parse_mqtt("\"host\":\"a\",\"backup_brokers\":{\"host\":\"b\"}"),
                    "mqtt.backup_brokers: expected an array");
    ASSERT_REJECTED(parse_mqtt("\"host\":\"a\",\"failover_after\":0"),
                    "mqtt.failover_after: value 0 out of range [1, 20]");
    ASSERT_REJECTED(parse_mqtt("\"host\":\"a\",\"primary_return_s\":-1"),
                    "mqtt.primary_return_s: value -1 out of range");
}

/* SPB-14: store & forward switch. */
static void test_store_forward_key(void)
{
    TEST_ASSERT_TRUE_MESSAGE(parse_mqtt("\"host\":\"b\""), err.msg);
    TEST_ASSERT_FALSE(cfg.sparkplug.store_forward);   /* absent: coalescing, as in the MVP */
    TEST_ASSERT_TRUE_MESSAGE(parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","
                                   "\"edge_node_id\":\"E\",\"store_forward\":true}}"),
                             err.msg);
    TEST_ASSERT_TRUE(cfg.sparkplug.store_forward);
    ASSERT_REJECTED(parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","
                          "\"edge_node_id\":\"E\",\"store_forward\":\"yes\"}}"),
                    "sparkplug.store_forward: expected true, false or an object");
    TEST_ASSERT_FALSE(cfg.sparkplug.sf_sd);
    /* the object form, with the optional microSD spill (off by default) */
    static const char head[] = "{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","
                               "\"edge_node_id\":\"E\",\"store_forward\":";
    char doc[512];
    snprintf(doc, sizeof(doc), "%s{}}}", head);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_TRUE(cfg.sparkplug.store_forward);
    TEST_ASSERT_FALSE(cfg.sparkplug.sf_sd);
    TEST_ASSERT_EQUAL_UINT32(131072, cfg.sparkplug.sf_sd_max_kb);   /* #124: 128 MiB */
    snprintf(doc, sizeof(doc), "%s{\"sd\":{\"enabled\":true,\"max_kb\":1024}}}}", head);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_TRUE(cfg.sparkplug.sf_sd);
    TEST_ASSERT_EQUAL_UINT32(1024, cfg.sparkplug.sf_sd_max_kb);
    snprintf(doc, sizeof(doc), "%s{\"sd\":{\"enabled\":true}}}}", head);   /* #124 default */
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_EQUAL_UINT32(GW_SFSPILL_DEFAULT_KB, cfg.sparkplug.sf_sd_max_kb);
    TEST_ASSERT_EQUAL_UINT32(128u * 1024u, GW_SFSPILL_DEFAULT_KB);
    snprintf(doc, sizeof(doc), "%s{\"enabled\":false,\"sd\":{\"enabled\":true}}}}", head);
    ASSERT_REJECTED(parse(doc), "sparkplug.store_forward.sd.enabled: the card only extends");
    snprintf(doc, sizeof(doc), "%s{\"sd\":{\"max_kb\":8}}}}", head);
    ASSERT_REJECTED(parse(doc), "sparkplug.store_forward.sd.max_kb: value 8 out of range");
    /* the bounds of gw_sfspill_plan() (#119): 64 KB .. 4 GiB */
    snprintf(doc, sizeof(doc), "%s{\"sd\":{\"max_kb\":64}}}}", head);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_EQUAL_UINT32(GW_SFSPILL_MIN_KB, cfg.sparkplug.sf_sd_max_kb);
    snprintf(doc, sizeof(doc), "%s{\"sd\":{\"max_kb\":4194304}}}}", head);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_EQUAL_UINT32(GW_SFSPILL_MAX_KB, cfg.sparkplug.sf_sd_max_kb);
    snprintf(doc, sizeof(doc), "%s{\"sd\":{\"max_kb\":4194305}}}}", head);
    ASSERT_REJECTED(parse(doc), "sparkplug.store_forward.sd.max_kb: value 4194305 out of range");
    snprintf(doc, sizeof(doc), "%s{\"sd\":{\"pins\":1}}}}", head);
    ASSERT_REJECTED(parse(doc), "sparkplug.store_forward.sd.pins: unknown key");
    snprintf(doc, sizeof(doc), "%s{\"sd\":true}}}", head);
    ASSERT_REJECTED(parse(doc), "sparkplug.store_forward.sd: expected a JSON object");
}

/* MQTT-8: protocol version. */
static void test_mqtt_protocol(void)
{
    TEST_ASSERT_TRUE_MESSAGE(parse_mqtt("\"host\":\"b\""), err.msg);
    TEST_ASSERT_EQUAL(GW_MQTT_V311, cfg.mqtt.protocol);   /* absent: 3.1.1, as in the MVP */
    TEST_ASSERT_TRUE_MESSAGE(parse_mqtt("\"host\":\"b\",\"protocol\":\"5\""), err.msg);
    TEST_ASSERT_EQUAL(GW_MQTT_V5, cfg.mqtt.protocol);
    TEST_ASSERT_TRUE_MESSAGE(parse_mqtt("\"host\":\"b\",\"protocol\":\"3.1.1\""), err.msg);
    TEST_ASSERT_EQUAL(GW_MQTT_V311, cfg.mqtt.protocol);
    ASSERT_REJECTED(parse_mqtt("\"host\":\"b\",\"protocol\":5"),
                    "mqtt.protocol: invalid value (expected 3.1.1|5)");
    ASSERT_REJECTED(parse_mqtt("\"host\":\"b\",\"protocol\":\"3.1\""),
                    "mqtt.protocol: invalid value (expected 3.1.1|5)");
}

/* Issue #64: HTTPS keys of the web section. */
static void test_web_https(void)
{
    TEST_ASSERT_TRUE_MESSAGE(parse_mqtt("\"host\":\"b\""), err.msg);
    TEST_ASSERT_TRUE(cfg.web.https);            /* on by default */
    TEST_ASSERT_EQUAL(443, cfg.web.https_port);
    TEST_ASSERT_EQUAL(80, cfg.web.port);
    TEST_ASSERT_TRUE_MESSAGE(parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","
                                   "\"edge_node_id\":\"E\"},\"web\":{\"https_port\":8443,"
                                   "\"port\":8080}}"),
                             err.msg);
    TEST_ASSERT_EQUAL(8443, cfg.web.https_port);
    TEST_ASSERT_TRUE_MESSAGE(parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","
                                   "\"edge_node_id\":\"E\"},\"web\":{\"https\":false,"
                                   "\"https_port\":80}}"),
                             err.msg);   /* the HTTPS port does not matter without HTTPS */
    TEST_ASSERT_FALSE(cfg.web.https);
    ASSERT_REJECTED(parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","
                          "\"edge_node_id\":\"E\"},\"web\":{\"https_port\":80}}"),
                    "web.https_port: cannot be equal to web.port (80)");
    ASSERT_REJECTED(parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","
                          "\"edge_node_id\":\"E\"},\"web\":{\"https\":\"on\"}}"),
                    "web.https: expected true or false");
}

/* CFG-3 / CFG-4: optional "web" section. */
static void test_web_section(void)
{
    TEST_ASSERT_TRUE_MESSAGE(parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","
                                   "\"edge_node_id\":\"E\"}}"),
                             err.msg);
    TEST_ASSERT_TRUE(cfg.web.enabled);
    TEST_ASSERT_EQUAL(80, cfg.web.port);
    TEST_ASSERT_EQUAL_STRING("admin", cfg.web.username);
    TEST_ASSERT_EQUAL_STRING("", cfg.web.password);
    TEST_ASSERT_EQUAL_STRING("", cfg.web.password_hash);
    TEST_ASSERT_TRUE_MESSAGE(
        parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":"
              "\"E\"},\"web\":{\"enabled\":false,\"port\":8080,\"username\":\"ops\","
              "\"password\":\"12345678\"}}"),
        err.msg);
    TEST_ASSERT_FALSE(cfg.web.enabled);
    TEST_ASSERT_EQUAL(8080, cfg.web.port);
    TEST_ASSERT_EQUAL_STRING("ops", cfg.web.username);
    TEST_ASSERT_EQUAL_STRING("12345678", cfg.web.password);
    /* 63 printable ASCII characters, spaces and symbols included: the longest WPA2 passphrase */
    TEST_ASSERT_TRUE_MESSAGE(
        parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":"
              "\"E\"},\"web\":{\"password\":\" ~!#$%&'()*+,-./:;<=>?@[]^_`{|}abcdefghijklmnopqrstu"
              "vwxyz012345\"}}"),
        err.msg);
    TEST_ASSERT_EQUAL_size_t(63, strlen(cfg.web.password));
    static const char *const bad[][2] = {
        {"{\"port\":0}", "web.port"},
        {"{\"username\":\"\"}", "web.username: cannot be empty"},
        {"{\"username\":\"a:b\"}", "web.username: only visible ASCII characters"},
        {"{\"username\":\"a b\"}", "web.username"},
        {"{\"password\":\"1234567\"}", "web.password: expected at least 8"},
        /* issue #187: the rule of a WPA2 passphrase */
        {"{\"password\":\"1234567890123456789012345678901234567890123456789012345678901234\"}",
         "web.password: expected at most 63 characters"},
        {"{\"password\":\"contrase\\u00f1a\"}", "web.password: only printable ASCII"},
        {"{\"password\":\"tab\\tin-it\"}", "web.password: only printable ASCII"},
        {"{\"user\":\"x\"}", "web.user: unknown key"},
    };
    for (size_t i = 0; i < sizeof(bad) / sizeof(bad[0]); i++) {
        char doc[256];
        snprintf(doc, sizeof(doc),
                 "{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":"
                 "\"E\"},\"web\":%s}",
                 bad[i][0]);
        ASSERT_REJECTED(parse(doc), bad[i][1]);
    }
}

/* NET-6: host name, explicit or derived from edge_node_id; mDNS on by default. */
static void test_hostname(void)
{
    TEST_ASSERT_TRUE_MESSAGE(parse_network("{\"dhcp\":true}"), err.msg);
    TEST_ASSERT_EQUAL_STRING("e", cfg.network.hostname);   /* edge_node_id "E" */
    TEST_ASSERT_TRUE(cfg.network.mdns);
    TEST_ASSERT_TRUE_MESSAGE(parse_network("{\"hostname\":\"Plant-GW-01\",\"mdns\":false}"),
                             err.msg);
    TEST_ASSERT_EQUAL_STRING("Plant-GW-01", cfg.network.hostname);
    TEST_ASSERT_FALSE(cfg.network.mdns);
    ASSERT_REJECTED(parse_network("{\"hostname\":\"gw.local\"}"), "network.hostname");
    ASSERT_REJECTED(parse_network("{\"hostname\":\"-gw\"}"), "network.hostname");
    ASSERT_REJECTED(parse_network("{\"hostname\":\"gw-\"}"), "network.hostname");
    ASSERT_REJECTED(parse_network("{\"hostname\":\"g w\"}"), "network.hostname");
    char h[GW_HOSTNAME_SIZE];
    gw_hostname_from("GW_01 Línea/2", h, sizeof(h));
    TEST_ASSERT_EQUAL_STRING("gw-01-l-nea-2", h);
    gw_hostname_from("__", h, sizeof(h));
    TEST_ASSERT_EQUAL_STRING("gateway", h);
    char long_id[100];
    memset(long_id, 'a', 99);
    long_id[99] = '\0';
    gw_hostname_from(long_id, h, sizeof(h));
    TEST_ASSERT_EQUAL(63, strlen(h));
}

/* CFG-4: the REST API returns the error's JSON path, line and column as separate fields. */
static void test_error_fields(void)
{
    ASSERT_REJECTED(parse("{\"mqtt\":{\"host\":\"b\",\"port\":0},\"sparkplug\":{\"group_id\":"
                          "\"G\",\"edge_node_id\":\"E\"}}"),
                    "mqtt.port");
    TEST_ASSERT_EQUAL_STRING("mqtt.port", err.path);
    TEST_ASSERT_EQUAL(0, err.line);
    ASSERT_REJECTED(parse("{\n  \"mqtt\": {\"host\": \"b\"}\n  \"sparkplug\": {}\n}"), "line 3");
    TEST_ASSERT_EQUAL_STRING("", err.path);
    TEST_ASSERT_EQUAL(3, err.line);
    TEST_ASSERT_EQUAL(3, err.column);
    ASSERT_REJECTED(parse("[]"), "$:");
    TEST_ASSERT_EQUAL_STRING("$", err.path);
    /* nesting is bounded before cJSON recurses (stack of the HTTP and console tasks) */
    static char deep[4096];
    size_t n = 0;
    for (int i = 0; i < 2000; i++) {
        deep[n++] = '[';
    }
    deep[n] = '\0';
    ASSERT_REJECTED(parse(deep), "JSON nested deeper than 32 levels");
    TEST_ASSERT_EQUAL(4, gw_json_depth("{\"a\":[{\"b\":[1]}],\"s\":\"[[[[[\\\"[[\"}", 40));
}

static void test_schema_rules(void)
{
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"holding\",\"address\":0,\"type\":\"bool\"}"),
                    "devices[0].tags[0].type");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"coil\",\"address\":0,\"type\":\"int16\"}"),
                    "accept only type=bool");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"input\",\"address\":0,\"type\":\"int16\","
                              "\"writable\":true}"),
                    "devices[0].tags[0].writable");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"discrete\",\"address\":0,\"type\":\"bool\","
                              "\"writable\":true}"),
                    "writable");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"inputs\",\"address\":0,\"type\":\"int16\"}"),
                    "coil|discrete|holding|input");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"input\",\"address\":0,\"type\":\"int128\"}"),
                    "bool|uint16|int16|uint32|int32|float32|uint64|int64|float64|string");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"input\",\"address\":65535,\"type\":\"int32\"}"),
                    "65535");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"input\",\"address\":1.5,\"type\":\"int16\"}"),
                    "integer");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"input\",\"address\":0,\"type\":\"int16\","
                              "\"scale\":0}"),
                    "scale");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"input\",\"address\":0,\"type\":\"int16\","
                              "\"word_order\":\"middle\"}"),
                    "big|little|ABCD|CDAB|BADC|DCBA");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"input\",\"adress\":0,\"type\":\"int16\"}"),
                    "devices[0].tags[0].adress: unknown key");
    ASSERT_REJECTED(parse_tag("{\"area\":\"input\",\"address\":0,\"type\":\"int16\"}"),
                    "devices[0].tags[0].name: missing required field");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"input\",\"address\":0,\"type\":\"int16\"},"
                              "{\"name\":\"t\",\"area\":\"input\",\"address\":1,\"type\":\"int16\"}"),
                    "duplicate tag name");
    TEST_ASSERT_TRUE_MESSAGE(
        parse_tag("{\"name\":\"t\",\"area\":\"input\",\"address\":65534,\"type\":\"float32\","
                  "\"word_order\":\"little\",\"deadband\":0.5,\"units\":\"kWh\"}"),
        err.msg);
}

/* MB-6: 64-bit types, strings, byte orders and register bits. */
static void test_mb6_tags(void)
{
    TEST_ASSERT_TRUE_MESSAGE(
        parse_tag("{\"name\":\"a\",\"area\":\"holding\",\"address\":0,\"type\":\"uint64\"},"
                  "{\"name\":\"b\",\"area\":\"input\",\"address\":4,\"type\":\"int64\","
                  "\"word_order\":\"CDAB\",\"deadband\":10},"
                  "{\"name\":\"c\",\"area\":\"input\",\"address\":8,\"type\":\"float64\","
                  "\"word_order\":\"DCBA\",\"scale\":2},"
                  "{\"name\":\"d\",\"area\":\"holding\",\"address\":12,\"type\":\"string\","
                  "\"length\":16,\"word_order\":\"BADC\",\"writable\":true},"
                  "{\"name\":\"e\",\"area\":\"holding\",\"address\":40,\"type\":\"bool\","
                  "\"bit_offset\":15,\"writable\":true},"
                  "{\"name\":\"f\",\"area\":\"input\",\"address\":40,\"type\":\"bool\",\"bit_offset\":0},"
                  "{\"name\":\"g\",\"area\":\"input\",\"address\":41,\"type\":\"int32\","
                  "\"word_order\":\"ABCD\"}"),
        err.msg);
    TEST_ASSERT_EQUAL(GW_TYPE_UINT64, cfg.tags[0].type);
    TEST_ASSERT_EQUAL(4, gw_tag_width(&cfg.tags[0]));
    TEST_ASSERT_EQUAL(GW_NO_BIT, cfg.tags[0].bit_offset);
    TEST_ASSERT_EQUAL(0, cfg.tags[0].bit_width);
    TEST_ASSERT_EQUAL(0, cfg.tags[0].length);
    TEST_ASSERT_EQUAL(GW_WORD_LITTLE, cfg.tags[1].word_order);
    TEST_ASSERT_EQUAL(GW_WORD_DCBA, cfg.tags[2].word_order);
    TEST_ASSERT_EQUAL(GW_TYPE_STRING, cfg.tags[3].type);
    TEST_ASSERT_EQUAL(16, cfg.tags[3].length);
    TEST_ASSERT_EQUAL(16, gw_tag_width(&cfg.tags[3]));
    TEST_ASSERT_EQUAL(GW_WORD_BADC, cfg.tags[3].word_order);
    TEST_ASSERT_EQUAL(15, cfg.tags[4].bit_offset);
    TEST_ASSERT_EQUAL(1, cfg.tags[4].bit_width);
    TEST_ASSERT_EQUAL(1, gw_tag_width(&cfg.tags[4]));
    TEST_ASSERT_EQUAL(0, cfg.tags[5].bit_offset);
    TEST_ASSERT_EQUAL(GW_WORD_BIG, cfg.tags[6].word_order);

    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"holding\",\"address\":0,\"type\":\"string\"}"),
                    "devices[0].tags[0].length: required with type=string");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"holding\",\"address\":0,\"type\":\"string\","
                              "\"length\":17}"),
                    "devices[0].tags[0].length: value 17 out of range [1, 16]");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"holding\",\"address\":0,\"type\":\"int16\","
                              "\"length\":2}"),
                    "length: valid only with type=string");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"holding\",\"address\":0,\"type\":\"string\","
                              "\"length\":2,\"scale\":2}"),
                    "scale/offset not accepted in string tags");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"holding\",\"address\":0,\"type\":\"string\","
                              "\"length\":2,\"deadband\":1}"),
                    "deadband: not accepted in string tags");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"holding\",\"address\":65533,\"type\":\"int64\"}"),
                    "65535");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"holding\",\"address\":0,\"type\":\"bool\","
                              "\"bit_offset\":16}"),
                    "devices[0].tags[0].bit_offset: value 16 out of range [0, 15]");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"coil\",\"address\":0,\"type\":\"bool\","
                              "\"bit_offset\":1}"),
                    "bit_offset: valid only in the holding and input areas");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"holding\",\"address\":0,\"type\":\"uint16\","
                              "\"bit_offset\":1}"),
                    "devices[0].tags[0].type: a field of 1 bit (bit_width 1, the default) needs "
                    "type=bool");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"holding\",\"address\":0,\"type\":\"bool\","
                              "\"bit_offset\":1,\"word_order\":\"BADC\"}"),
                    "word_order: not accepted with bit_offset");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"input\",\"address\":0,\"type\":\"bool\","
                              "\"bit_offset\":1,\"writable\":true}"),
                    "writable: only the coil and holding areas");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"holding\",\"address\":0,\"type\":\"bool\","
                              "\"bit_offset\":1,\"scale\":2}"),
                    "scale/offset not accepted in bool tags");
}

/* #202: a field of 2 to 16 bits of a holding or input register, type uint16 */
static void test_bit_field(void)
{
    TEST_ASSERT_TRUE_MESSAGE(
        parse_tag("{\"name\":\"s\",\"area\":\"holding\",\"address\":20,\"type\":\"uint16\","
                  "\"bit_offset\":4,\"bit_width\":3,\"writable\":true,\"write_max\":5},"
                  "{\"name\":\"w\",\"area\":\"input\",\"address\":21,\"type\":\"uint16\","
                  "\"bit_offset\":0,\"bit_width\":16,\"scale\":0.5},"
                  "{\"name\":\"b\",\"area\":\"input\",\"address\":22,\"type\":\"bool\","
                  "\"bit_offset\":15,\"bit_width\":1}"),
        err.msg);
    TEST_ASSERT_EQUAL(4, cfg.tags[0].bit_offset);
    TEST_ASSERT_EQUAL(3, cfg.tags[0].bit_width);
    TEST_ASSERT_EQUAL(1, gw_tag_width(&cfg.tags[0]));
    TEST_ASSERT_EQUAL(16, cfg.tags[1].bit_width);
    TEST_ASSERT_EQUAL(1, cfg.tags[2].bit_width);

    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"holding\",\"address\":0,\"type\":\"uint16\","
                              "\"bit_offset\":14,\"bit_width\":3}"),
                    "devices[0].tags[0].bit_width: bit_offset + bit_width must be 16 or less "
                    "(14 + 3 = 17)");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"holding\",\"address\":0,\"type\":\"uint16\","
                              "\"bit_offset\":0,\"bit_width\":17}"),
                    "devices[0].tags[0].bit_width: value 17 out of range [1, 16]");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"holding\",\"address\":0,\"type\":\"uint16\","
                              "\"bit_width\":3}"),
                    "devices[0].tags[0].bit_width: valid only with bit_offset");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"holding\",\"address\":0,\"type\":\"int16\","
                              "\"bit_offset\":2,\"bit_width\":3}"),
                    "devices[0].tags[0].type: a field of 3 bits (bit_width) needs type=uint16");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"holding\",\"address\":0,\"type\":\"bool\","
                              "\"bit_offset\":2,\"bit_width\":2}"),
                    "devices[0].tags[0].type: a field of 2 bits (bit_width) needs type=uint16");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"holding\",\"address\":0,\"type\":\"uint16\","
                              "\"bit_offset\":2,\"bit_width\":1}"),
                    "devices[0].tags[0].type: a field of 1 bit");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"holding\",\"address\":0,\"type\":\"uint16\","
                              "\"bit_offset\":2,\"bit_width\":2,\"word_order\":\"BADC\"}"),
                    "word_order: not accepted with bit_offset");
    /* the old key is gone (#202: no migration before v1.0) */
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"holding\",\"address\":0,\"type\":\"bool\","
                              "\"bit\":1}"),
                    "devices[0].tags[0].bit: unknown key");
}

/* SPB-16: engineering range of a tag (units already existed). */
static void test_eng_range(void)
{
    TEST_ASSERT_TRUE_MESSAGE(
        parse_tag("{\"name\":\"a\",\"area\":\"input\",\"address\":0,\"type\":\"float32\","
                  "\"units\":\"degC\",\"eng_low\":-40,\"eng_high\":125.5},"
                  "{\"name\":\"b\",\"area\":\"input\",\"address\":2,\"type\":\"uint16\","
                  "\"eng_high\":100},"
                  "{\"name\":\"c\",\"area\":\"input\",\"address\":3,\"type\":\"uint16\"}"),
        err.msg);
    TEST_ASSERT_EQUAL_STRING("degC", cfg.tags[0].units);
    TEST_ASSERT_TRUE(cfg.tags[0].has_eng_low);
    TEST_ASSERT_EQUAL_DOUBLE(-40, cfg.tags[0].eng_low);
    TEST_ASSERT_TRUE(cfg.tags[0].has_eng_high);
    TEST_ASSERT_EQUAL_DOUBLE(125.5, cfg.tags[0].eng_high);
    TEST_ASSERT_FALSE(cfg.tags[1].has_eng_low);
    TEST_ASSERT_TRUE(cfg.tags[1].has_eng_high);
    TEST_ASSERT_FALSE(cfg.tags[2].has_eng_low);
    TEST_ASSERT_FALSE(cfg.tags[2].has_eng_high);

    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"input\",\"address\":0,\"type\":\"int16\","
                              "\"eng_low\":10,\"eng_high\":10}"),
                    "devices[0].tags[0].eng_high: must be greater than eng_low (10)");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"input\",\"address\":0,\"type\":\"int16\","
                              "\"eng_low\":\"0\"}"),
                    "devices[0].tags[0].eng_low: expected a number");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"coil\",\"address\":0,\"type\":\"bool\","
                              "\"eng_high\":1}"),
                    "devices[0].tags[0].eng_high: not accepted in bool tags");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"holding\",\"address\":0,\"type\":\"string\","
                              "\"length\":2,\"eng_low\":1}"),
                    "devices[0].tags[0].eng_low: not accepted in string tags");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"input\",\"address\":0,\"type\":\"int16\","
                              "\"eng_high\":1e39}"),
                    "devices[0].tags[0].eng_high: out of the range of a Float");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"input\",\"address\":0,\"type\":\"int16\","
                              "\"units\":\"0123456789abcdef\"}"),
                    "devices[0].tags[0].units");
}

/* #196: write_min / write_max of a writable numeric tag, in engineering units. */
static void test_write_limits(void)
{
    TEST_ASSERT_TRUE_MESSAGE(
        parse_tag("{\"name\":\"a\",\"area\":\"holding\",\"address\":0,\"type\":\"uint16\","
                  "\"scale\":0.1,\"writable\":true,\"write_min\":0,\"write_max\":150.5},"
                  "{\"name\":\"b\",\"area\":\"holding\",\"address\":1,\"type\":\"int32\","
                  "\"writable\":true,\"write_max\":-5},"
                  "{\"name\":\"c\",\"area\":\"holding\",\"address\":3,\"type\":\"uint16\","
                  "\"writable\":true,\"write_min\":7,\"write_max\":7}"),
        err.msg);
    TEST_ASSERT_TRUE(cfg.tags[0].has_write_min);
    TEST_ASSERT_TRUE(cfg.tags[0].has_write_max);
    TEST_ASSERT_EQUAL_DOUBLE(0, cfg.tags[0].write_min);
    TEST_ASSERT_EQUAL_DOUBLE(150.5, cfg.tags[0].write_max);
    TEST_ASSERT_FALSE(cfg.tags[1].has_write_min);
    TEST_ASSERT_TRUE(cfg.tags[1].has_write_max);
    TEST_ASSERT_EQUAL_DOUBLE(-5, cfg.tags[1].write_max);
    TEST_ASSERT_TRUE(cfg.tags[2].has_write_min);   /* min == max: one value only */

    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"holding\",\"address\":0,\"type\":\"int16\","
                              "\"writable\":true,\"write_min\":1500,\"write_max\":100}"),
                    "devices[0].tags[0].write_max: 100 is less than write_min (1500)");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"holding\",\"address\":0,\"type\":\"int16\","
                              "\"writable\":true,\"write_min\":0.1,\"write_max\":0.05}"),
                    "devices[0].tags[0].write_max: 0.05 is less than write_min (0.1)");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"holding\",\"address\":0,\"type\":\"int16\","
                              "\"write_min\":0}"),
                    "devices[0].tags[0].write_min: valid only with writable=true");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"coil\",\"address\":0,\"type\":\"bool\","
                              "\"writable\":true,\"write_max\":1}"),
                    "devices[0].tags[0].write_max: not accepted in bool tags");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"holding\",\"address\":0,\"type\":\"string\","
                              "\"length\":2,\"writable\":true,\"write_min\":1}"),
                    "devices[0].tags[0].write_min: not accepted in string tags");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"holding\",\"address\":0,\"type\":\"bytes\","
                              "\"length\":2,\"writable\":true,\"write_max\":1}"),
                    "devices[0].tags[0].write_max: not accepted in bytes tags");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"holding\",\"address\":0,\"type\":\"int16\","
                              "\"writable\":true,\"write_min\":\"0\"}"),
                    "devices[0].tags[0].write_min: expected a number");
}

/* SPB-19: bytes tags are like strings without the text processing. */
static void test_bytes_tags(void)
{
    TEST_ASSERT_TRUE_MESSAGE(
        parse_tag("{\"name\":\"raw\",\"area\":\"holding\",\"address\":0,\"type\":\"bytes\","
                  "\"length\":16,\"writable\":true,\"word_order\":\"BADC\"}"),
        err.msg);
    TEST_ASSERT_EQUAL(GW_TYPE_BYTES, cfg.tags[0].type);
    TEST_ASSERT_EQUAL(16, gw_tag_width(&cfg.tags[0]));
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"input\",\"address\":0,\"type\":\"bytes\"}"),
                    "devices[0].tags[0].length: required with type=bytes");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"input\",\"address\":0,\"type\":\"bytes\","
                              "\"length\":2,\"deadband\":1}"),
                    "deadband: not accepted in bytes tags");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"input\",\"address\":0,\"type\":\"bytes\","
                              "\"length\":2,\"scale\":2}"),
                    "scale/offset not accepted in bytes tags");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"coil\",\"address\":0,\"type\":\"bytes\","
                              "\"length\":2}"),
                    "the coil/discrete areas accept only type=bool");
}

/* #213 SPB-18: device_types holds the tag list of a model one time; a device with a type gets a
 * copy of its tags. Each type that a device uses is one template definition in the NBIRTH
 * (tck-id-payloads-template-definition-nbirth): the definitions stay bounded. */
static void test_device_types(void)
{
    static const char ok[] =
        "{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":\"E\"},"
        "\"device_types\":["
        "{\"name\":\"Meter\",\"tags\":[{\"name\":\"v\",\"area\":\"input\",\"address\":0,"
        "\"type\":\"uint16\",\"units\":\"V\"},{\"name\":\"i\",\"area\":\"input\",\"address\":1,"
        "\"type\":\"int16\"}]},"
        "{\"name\":\"Spare\",\"tags\":[{\"name\":\"x\",\"area\":\"coil\",\"address\":0,"
        "\"type\":\"bool\"}]}],"
        "\"devices\":["
        "{\"name\":\"A\",\"unit_id\":1,\"type\":\"Meter\"},"
        "{\"name\":\"C\",\"unit_id\":3,\"tags\":[{\"name\":\"v\",\"area\":\"input\","
        "\"address\":0,\"type\":\"int16\"}]},"
        "{\"name\":\"B\",\"unit_id\":2,\"type\":\"Meter\",\"enabled\":false}]}";
    TEST_ASSERT_TRUE_MESSAGE(parse(ok), err.msg);
    TEST_ASSERT_EQUAL_UINT16(3, cfg.device_count);
    TEST_ASSERT_EQUAL_UINT16(5, cfg.tag_count);   /* 2 + 1 + 2: a copy for each device */
    TEST_ASSERT_EQUAL_STRING("Meter", cfg.devices[0].type);
    TEST_ASSERT_EQUAL(0, cfg.devices[0].type_index);
    TEST_ASSERT_EQUAL_UINT16(0, cfg.devices[0].first_tag);
    TEST_ASSERT_EQUAL_UINT16(2, cfg.devices[0].tag_count);
    TEST_ASSERT_EQUAL_STRING("", cfg.devices[1].type);
    TEST_ASSERT_EQUAL(GW_NO_TYPE, cfg.devices[1].type_index);
    TEST_ASSERT_EQUAL_UINT16(2, cfg.devices[1].first_tag);
    TEST_ASSERT_EQUAL_UINT16(3, cfg.devices[2].first_tag);
    TEST_ASSERT_EQUAL_UINT16(2, cfg.devices[2].tag_count);
    TEST_ASSERT_EQUAL_STRING("i", cfg.tags[4].name);
    TEST_ASSERT_EQUAL(GW_TYPE_INT16, cfg.tags[4].type);
    TEST_ASSERT_EQUAL_STRING("V", cfg.tags[3].units);
    TEST_ASSERT_EQUAL_UINT16(1, cfg.tags[4].address);

#define TYPES(t) "{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":" \
                 "\"E\"},\"device_types\":[" t "]"
#define TYPE1(n) "{\"name\":\"" n "\",\"tags\":[{\"name\":\"v\",\"area\":\"input\",\"address\":0," \
                 "\"type\":\"uint16\"}]}"
    /* a device that refers to a type that does not exist, or that also has own tags */
    ASSERT_REJECTED(parse(TYPES(TYPE1("Meter")) ",\"devices\":[{\"name\":\"A\",\"unit_id\":1,"
                          "\"type\":\"Pump\"}]}"),
                    "devices[0].type: no device type 'Pump' in device_types");
    ASSERT_REJECTED(parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","
                          "\"edge_node_id\":\"E\"},\"devices\":[{\"name\":\"A\",\"unit_id\":1,"
                          "\"type\":\"Pump\"}]}"),
                    "devices[0].type: no device type 'Pump' in device_types");
    ASSERT_REJECTED(parse(TYPES(TYPE1("Meter")) ",\"devices\":[{\"name\":\"A\",\"unit_id\":1,"
                          "\"type\":\"Meter\",\"tags\":[]}]}"),
                    "devices[0].tags: not permitted with type: the device uses the tags of the "
                    "device type 'Meter'");
    ASSERT_REJECTED(parse(TYPES(TYPE1("Meter")) ",\"devices\":[{\"name\":\"A\",\"unit_id\":1}]}"),
                    "devices[0].tags: missing required field");
    /* the names of the types */
    ASSERT_REJECTED(parse(TYPES(TYPE1("Meter") "," TYPE1("Meter")) "}"),
                    "device_types[1].name: duplicate device type name 'Meter'");
    ASSERT_REJECTED(parse(TYPES(TYPE1("Meter") "," TYPE1("METER")) "}"),
                    "device_types[1].name: 'METER' differs only in case from device_types[0]");
    ASSERT_REJECTED(parse(TYPES(TYPE1("M/1")) "}"),
                    "device_types[0].name: character not allowed '/'");
    ASSERT_REJECTED(parse(TYPES(TYPE1("Node Control")) "}"), "the node metric 'Node Control'");
    ASSERT_REJECTED(parse(TYPES(TYPE1("")) "}"), "device_types[0].name: cannot be empty");
    ASSERT_REJECTED(parse(TYPES("{\"name\":\"T\"}") "}"), "device_types[0].tags: missing required field");
    ASSERT_REJECTED(parse(TYPES("{\"name\":\"T\",\"tags\":[]}") "}"), "device_types[0].tags: the list has no tags");
    ASSERT_REJECTED(parse(TYPES("{\"name\":\"T\",\"unit_id\":1,\"tags\":[]}") "}"),
                    "device_types[0].unit_id: unknown key");
    ASSERT_REJECTED(parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","
                          "\"edge_node_id\":\"E\"},\"device_types\":{}}"),
                    "device_types: expected an array");
    /* a type that no device uses is examined too: the error has the path of its tag */
    ASSERT_REJECTED(parse(TYPES("{\"name\":\"T\",\"tags\":[{\"name\":\"v\",\"area\":\"coil\","
                                "\"address\":0,\"type\":\"uint16\"}]}") "}"),
                    "device_types[0].tags[0].type: the coil/discrete areas accept only type=bool");
    ASSERT_REJECTED(parse(TYPES("{\"name\":\"T\",\"tags\":[" "{\"name\":\"v\",\"area\":\"input\","
                                "\"address\":0,\"type\":\"uint16\"},{\"name\":\"v\",\"area\":\"input\","
                                "\"address\":1,\"type\":\"uint16\"}]}") "}"),
                    "device_types[0].tags[1].name: duplicate tag name 'v'");

    /* at most GW_MAX_DEVICE_TYPES types */
    static char big[16384];
    size_t n = (size_t)snprintf(big, sizeof(big), TYPES(""));
    n--;   /* before the ']' */
    for (int t = 0; t <= GW_MAX_DEVICE_TYPES; t++) {
        support_appendf(big, sizeof(big), &n, "%s{\"name\":\"T%d\",\"tags\":[{\"name\":"
                        "\"v\",\"area\":\"input\",\"address\":0,\"type\":\"uint16\"}]}",
                        t ? "," : "", t);
    }
    support_appendf(big, sizeof(big), &n, "]}");
    ASSERT_REJECTED(parse(big), "device_types: 17 device types; the maximum is 16");

    /* the definitions of the types that the devices use: at most GW_MAX_TEMPLATE_TAGS tags */
    n = (size_t)snprintf(big, sizeof(big), TYPES(""));
    n--;
    for (int t = 0; t < 3; t++) {
        support_appendf(big, sizeof(big), &n, "%s{\"name\":\"T%d\",\"tags\":[",
                        t ? "," : "", t);
        for (int k = 0; k < 30; k++) {
            support_appendf(big, sizeof(big), &n, "%s{\"name\":\"t%d\",\"area\":\"input\","
                            "\"address\":%d,\"type\":\"uint16\"}", k ? "," : "", k, k);
        }
        support_appendf(big, sizeof(big), &n, "]}");
    }
    size_t types_end = n;
    support_appendf(big, sizeof(big), &n, "],\"devices\":[{\"name\":\"D0\",\"unit_id\":1,"
                    "\"type\":\"T0\"},{\"name\":\"D1\",\"unit_id\":2,\"type\":\"T1\"},"
                    "{\"name\":\"D2\",\"unit_id\":3,\"type\":\"T0\"}]}");
    TEST_ASSERT_TRUE_MESSAGE(parse(big), err.msg);   /* two types used: 60 tags; T2 unused */
    TEST_ASSERT_EQUAL_UINT16(90, cfg.tag_count);
    snprintf(big + types_end, sizeof(big) - types_end, "],\"devices\":[{\"name\":\"D0\",\"unit_id\":1,"
             "\"type\":\"T0\"},{\"name\":\"D1\",\"unit_id\":2,\"type\":\"T1\"},"
             "{\"name\":\"D2\",\"unit_id\":3,\"type\":\"T2\"}]}");
    ASSERT_REJECTED(parse(big), "devices[2].type: the device types that the devices use describe "
                                "more than 64 tags in total");
#undef TYPES
#undef TYPE1
}

/* #213: the copies of the tags of a type count against the total of GW_MAX_TAGS tags */
static void test_device_types_total(void)
{
    static char big[32768];
    size_t n = (size_t)snprintf(big, sizeof(big), "{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":"
                                "{\"group_id\":\"G\",\"edge_node_id\":\"E\"},\"device_types\":["
                                "{\"name\":\"T\",\"tags\":[");
    for (int k = 0; k < 60; k++) {
        support_appendf(big, sizeof(big), &n, "%s{\"name\":\"t%d\",\"area\":\"input\","
                        "\"address\":%d,\"type\":\"uint16\"}", k ? "," : "", k, k);
    }
    support_appendf(big, sizeof(big), &n, "]}],\"devices\":[");
    for (int d = 0; d < 5; d++) {
        support_appendf(big, sizeof(big), &n, "%s{\"name\":\"D%d\",\"unit_id\":%d,"
                        "\"type\":\"T\"}", d ? "," : "", d, d + 1);
    }
    support_appendf(big, sizeof(big), &n, "]}");
    ASSERT_REJECTED(parse(big), "devices[4].type: the 60 tags of the device type 'T' make more "
                                "than the total maximum of 256 tags");
}

/* Issue #162: well-formed UTF-8 (RFC 3629) */
static void test_utf8_sequences(void)
{
    TEST_ASSERT_TRUE(gw_utf8_valid(""));
    TEST_ASSERT_TRUE(gw_utf8_valid("Planta Nº1 \xc3\xa9t\xc3\xa9 \xe2\x82\xac \xf0\x9f\x98\x80"));
    TEST_ASSERT_TRUE(gw_utf8_valid("\xed\x9f\xbf\xee\x80\x80\xf4\x8f\xbf\xbf"));   /* U+D7FF, U+E000, U+10FFFF */
    static const char *const bad[] = {
        "\x80",                 /* continuation byte alone */
        "a\xc3",                /* truncated */
        "\xc0\xaf",             /* overlong '/' */
        "\xc1\xbf",             /* overlong */
        "\xe0\x80\xaf",         /* overlong */
        "\xf0\x80\x80\xaf",     /* overlong */
        "\xed\xa0\x80",         /* surrogate U+D800 */
        "\xed\xbf\xbf",         /* surrogate U+DFFF */
        "\xf4\x90\x80\x80",     /* U+110000 */
        "\xf5\x80\x80\x80",     /* lead byte F5 */
        "\xff",
        "\xe2\x82",             /* truncated */
        "\xe2\x28\xa1",         /* bad continuation */
    };
    for (size_t i = 0; i < sizeof(bad) / sizeof(bad[0]); i++) {
        TEST_ASSERT_FALSE_MESSAGE(gw_utf8_valid(bad[i]), bad[i]);
    }
    TEST_ASSERT_EQUAL(2, gw_utf8_seq("\xc2\x85", 2));
    TEST_ASSERT_EQUAL_HEX32(0x85, gw_utf8_code("\xc2\x85", 2));
    TEST_ASSERT_EQUAL_HEX32(0x1F600, gw_utf8_code("\xf0\x9f\x98\x80", 4));
    TEST_ASSERT_EQUAL(0, gw_utf8_seq("\xc2\x85", 1));
}

/* Issue #162 (CFG-1): Sparkplug IDs and names: valid UTF-8, no two names that differ only in
 * case (tck-id-case-sensitivity-sparkplug-ids, tck-id-case-sensitivity-metric-names), and no
 * metric that is also a folder of another metric. */
/* #172: sparkplug.device_prefix, a list of location levels before each device name. */
static void test_device_prefix(void)
{
    char doc[1024];
#define PDOC(group, node, prefix, name)                                                           \
    (snprintf(doc, sizeof(doc),                                                                    \
              "{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"%s\",\"edge_node_id\":"    \
              "\"%s\",\"device_prefix\":\"%s\"},\"devices\":[{\"name\":\"%s\",\"unit_id\":1,"      \
              "\"tags\":[{\"name\":\"v\",\"area\":\"input\",\"address\":0,\"type\":\"uint16\"}]}]}", \
              group, node, prefix, name), parse(doc))
    char id[GW_TOPIC_SIZE];
    /* absent: the device_id is the name */
    TEST_ASSERT_TRUE_MESSAGE(PDOC("G", "E", "", "meter1"), err.msg);
    TEST_ASSERT_EQUAL_STRING("", cfg.sparkplug.device_prefix);
    TEST_ASSERT_TRUE(gw_config_device_id(&cfg, 0, id, sizeof(id)));
    TEST_ASSERT_EQUAL_STRING("meter1", id);
    /* free depth: one level or many */
    TEST_ASSERT_TRUE_MESSAGE(PDOC("G", "E", "acme", "meter1"), err.msg);
    TEST_ASSERT_TRUE(gw_config_device_id(&cfg, 0, id, sizeof(id)));
    TEST_ASSERT_EQUAL_STRING("acme:meter1", id);
    TEST_ASSERT_TRUE_MESSAGE(PDOC("G", "E", "acme:berlin:packaging:line3:cell2:station4", "m1"),
                             err.msg);
    TEST_ASSERT_TRUE(gw_config_device_id(&cfg, 0, id, sizeof(id)));
    TEST_ASSERT_EQUAL_STRING("acme:berlin:packaging:line3:cell2:station4:m1", id);
    TEST_ASSERT_FALSE(gw_config_device_id(&cfg, 0, id, 10));   /* does not fit: false */
    /* each level must exist; the characters are a topic ID (#162) */
    ASSERT_REJECTED(PDOC("G", "E", ":acme", "m"), "sparkplug.device_prefix: empty level at byte 0");
    ASSERT_REJECTED(PDOC("G", "E", "acme:", "m"), "sparkplug.device_prefix: empty level at byte 4");
    ASSERT_REJECTED(PDOC("G", "E", "acme::line3", "m"), "sparkplug.device_prefix: empty level");
    ASSERT_REJECTED(PDOC("G", "E", "acme/line3", "m"), "sparkplug.device_prefix: character not allowed");
    ASSERT_REJECTED(PDOC("G", "E", "acme+", "m"), "sparkplug.device_prefix: character not allowed");
    ASSERT_REJECTED(PDOC("G", "E", "acme\xc3", "m"), "sparkplug.device_prefix: not valid UTF-8");
    /* 96 bytes at most */
    char longp[GW_PREFIX_SIZE + 1];
    memset(longp, 'a', GW_PREFIX_SIZE);
    longp[GW_PREFIX_SIZE] = '\0';
    ASSERT_REJECTED(PDOC("G", "E", longp, "m"), "sparkplug.device_prefix: string too long");
    /* the full device_id: the longest topic (DBIRTH) fits GW_TOPIC_SIZE - 1 = 159 bytes. With
     * a group and a node of 32 bytes, 159 - 8 - 32 - 8 - 32 - 1 = 78 bytes are left */
    const char *g32 = "gggggggggggggggggggggggggggggggg", *e32 = "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
    char p60[61], p59[60];
    memset(p60, 'p', 60);
    p60[60] = '\0';
    memset(p59, 'p', 59);
    p59[59] = '\0';
    p59[10] = p60[10] = ':';
    TEST_ASSERT_TRUE_MESSAGE(PDOC(g32, e32, p59, "abcdefghijklmnopqr"), err.msg);   /* 78 */
    TEST_ASSERT_TRUE(gw_config_device_id(&cfg, 0, id, sizeof(id)));
    TEST_ASSERT_EQUAL_size_t(78, strlen(id));
    ASSERT_REJECTED(PDOC(g32, e32, p60, "abcdefghijklmnopqr"),
                    "devices[0].name: the device_id (sparkplug.device_prefix, ':' and the name) "
                    "has 79 bytes; with this group_id and edge_node_id the maximum is 78");
    /* shorter group and node IDs leave more room: the check uses the real lengths */
    TEST_ASSERT_TRUE_MESSAGE(PDOC("G", "E", p60, "abcdefghijklmnopqrstuvwxyz0123456789ABC"),
                             err.msg);
#undef PDOC
}

/* #169: the findings of gw_config_lint, kept for the asserts. */
#define LINT_KEEP 16
static struct {
    unsigned calls, errors, stop_after;
    char path[LINT_KEEP][GW_CFG_PATH_SIZE];
    char msg[LINT_KEEP][GW_CFG_ERR_SIZE];
} lr;

static bool lint_cb(void *ctx, gw_lint_level_t level, const char *path, const char *msg)
{
    TEST_ASSERT_EQUAL_PTR(&lr, ctx);
    if (lr.calls < LINT_KEEP) {
        snprintf(lr.path[lr.calls], sizeof(lr.path[0]), "%s", path);
        snprintf(lr.msg[lr.calls], sizeof(lr.msg[0]), "%s", msg);
    }
    lr.calls++;
    lr.errors += level == GW_LINT_ERROR;
    return lr.stop_after == 0 || lr.calls < lr.stop_after;
}

static size_t lint(void)
{
    memset(&lr.calls, 0, sizeof(lr.calls));
    lr.errors = 0;
    memset(lr.path, 0, sizeof(lr.path));
    memset(lr.msg, 0, sizeof(lr.msg));
    return gw_config_lint(&cfg, lint_cb, &lr);
}

/* The index of the finding with @p path whose message has @p text, or -1. */
static int lint_find(const char *path, const char *text)
{
    for (unsigned i = 0; i < lr.calls && i < LINT_KEEP; i++) {
        if (strcmp(lr.path[i], path) == 0 && strstr(lr.msg[i], text) != NULL) {
            return (int)i;
        }
    }
    return -1;
}

#define ASSERT_LINT(path, text) \
    TEST_ASSERT_TRUE_MESSAGE(lint_find(path, text) >= 0, path ": " text)

#define LINT_DOC(naming, edge, prefix, name, tags)                                                \
    "{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":\"" edge "\"," \
    "\"device_prefix\":\"" prefix "\"" naming "},\"devices\":[{\"name\":\"" name "\","             \
    "\"unit_id\":1,\"tags\":[" tags "]}]}"
#define LTAG(name) "{\"name\":\"" name "\",\"area\":\"input\",\"address\":0,\"type\":\"uint16\"}"

/* #169: the name rules for UNS hosts: warnings with JSON paths, never in the way of a valid
 * configuration. */
static void test_lint_name_rules(void)
{
    /* clean names: no finding (the SPEC example too) */
    size_t len;
    const char *json = support_read_file(GW_SPEC_EXAMPLE, &len);
    TEST_ASSERT_TRUE_MESSAGE(gw_config_parse(json, len, &cfg, &err), err.msg);
    TEST_ASSERT_EQUAL_size_t(0, lint());
    TEST_ASSERT_TRUE_MESSAGE(parse(LINT_DOC("", "acme:berlin:gw-01", "acme:berlin:pack_2",
                                            "line3:meter_1", LTAG("L1/Current") "," LTAG("x.y-z_1"))),
                             err.msg);
    TEST_ASSERT_EQUAL_size_t(0, lint());
    TEST_ASSERT_EQUAL_size_t(0, gw_config_lint(&cfg, NULL, NULL));

    /* location IDs: each level matches [A-Za-z0-9][A-Za-z0-9_-]* */
    TEST_ASSERT_TRUE_MESSAGE(parse(LINT_DOC("", "acme: berlin", "acme:_raw", "Meter.1",
                                            LTAG("v"))), err.msg);
    TEST_ASSERT_EQUAL_size_t(3, lint());
    TEST_ASSERT_EQUAL(0, lr.errors);
    ASSERT_LINT("sparkplug.edge_node_id", "level 2 ' berlin' has a space: UMH changes it to '_'");
    ASSERT_LINT("sparkplug.device_prefix", "level 2 '_raw' starts with '_': UMH reads the level "
                                           "as the data contract");
    ASSERT_LINT("devices[0].name", "level 1 'Meter.1' has '.': UMH reads it as one more level");
    TEST_ASSERT_TRUE_MESSAGE(parse(LINT_DOC("", "a::b", "", "M\xc3\xa9ter", LTAG("v"))), err.msg);
    TEST_ASSERT_EQUAL_size_t(2, lint());
    ASSERT_LINT("sparkplug.edge_node_id", "level 2 '' is empty");
    ASSERT_LINT("devices[0].name", "has a character that is not ASCII");
    TEST_ASSERT_TRUE_MESSAGE(parse(LINT_DOC("", ":gw", "", "-m:x$", LTAG("v"))), err.msg);
    TEST_ASSERT_EQUAL_size_t(3, lint());
    ASSERT_LINT("sparkplug.edge_node_id", "level 1 '' is empty");
    ASSERT_LINT("devices[0].name", "level 1 '-m' does not start with a letter or a digit ('-')");
    ASSERT_LINT("devices[0].name", "level 2 'x$' has a character that UMH changes to '_' ('$')");

    /* metric names: each segment between '/' matches [A-Za-z0-9][A-Za-z0-9._-]* */
    TEST_ASSERT_TRUE_MESSAGE(parse(LINT_DOC("", "gw", "", "m",
                                            LTAG("L1 Current") "," LTAG("L1/_x") "," LTAG("a:b") ","
                                            LTAG("x#y") "," LTAG("/lead") "," LTAG("p/\xc2\xb5s"))),
                             err.msg);
    TEST_ASSERT_EQUAL_size_t(6, lint());
    ASSERT_LINT("devices[0].tags[0].name", "segment 1 'L1 Current' of the metric name has a space");
    ASSERT_LINT("devices[0].tags[1].name", "segment 2 '_x' of the metric name starts with '_'");
    ASSERT_LINT("devices[0].tags[2].name", "has ':': UMH splits a metric name at the last ':'");
    ASSERT_LINT("devices[0].tags[3].name", "UMH changes to '_' ('#')");
    ASSERT_LINT("devices[0].tags[4].name", "segment 1 '' of the metric name is empty");
    ASSERT_LINT("devices[0].tags[5].name", "segment 2");

    /* other settings that UMH cannot use */
    TEST_ASSERT_TRUE_MESSAGE(parse(
        "{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":\"gw\","
        "\"primary_host_id\":\"SCADA\"},\"device_types\":[{\"name\":\"Pump\",\"tags\":["
        "{\"name\":\"b\",\"area\":\"input\",\"address\":0,\"type\":\"bytes\",\"length\":2},"
        "{\"name\":\"x y\",\"area\":\"input\",\"address\":1,\"type\":\"uint16\"}]}],"
        "\"devices\":[{\"name\":\"m\",\"type\":\"Pump\",\"unit_id\":1},"
        "{\"name\":\"n\",\"type\":\"Pump\",\"unit_id\":2}]}"), err.msg);
    /* #213: one finding at the tag of the type, not one for each device of the type */
    TEST_ASSERT_EQUAL_size_t(5, lint());
    ASSERT_LINT("sparkplug.primary_host_id", "UMH Core cannot be the primary host");
    ASSERT_LINT("devices[0].type", "UMH Core gives no value for a template instance");
    ASSERT_LINT("devices[1].type", "UMH Core gives no value for a template instance");
    ASSERT_LINT("device_types[0].tags[0].type", "UMH Core gives no value for a Bytes metric");
    ASSERT_LINT("device_types[0].tags[1].name", "has a space");

    /* a callback that returns false gets no more calls; the count includes all */
    TEST_ASSERT_TRUE_MESSAGE(parse(LINT_DOC("", "a b", "c d", "e f", LTAG("g h"))), err.msg);
    lr.stop_after = 2;
    TEST_ASSERT_EQUAL_size_t(4, lint());
    TEST_ASSERT_EQUAL(2, lr.calls);
    lr.stop_after = 0;
}

/* #289: a device whose unit_id is also the unit_id of an earlier device gives a warning at
 * devices[N].unit_id, never an error (one slave can be two Sparkplug devices). A disabled device
 * counts too: the validation examines it as any other device. */
static void test_lint_unit_ids(void)
{
#define UDEV(name, unit, extra) "{\"name\":\"" name "\",\"unit_id\":" #unit "," extra "\"tags\":[" \
                                LTAG("v") "]}"
#define UDOC(naming, ...) "{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","         \
                          "\"edge_node_id\":\"gw\"" naming "},\"devices\":[" __VA_ARGS__ "]}"
    /* distinct units: no finding */
    TEST_ASSERT_TRUE_MESSAGE(parse(UDOC("", UDEV("Boiler", 4, "") "," UDEV("Pump", 5, "") ","
                                        UDEV("Fan", 6, ""))), err.msg);
    TEST_ASSERT_EQUAL_size_t(0, lint());

    /* a repeated unit: one warning at the later device, with the name of the earlier one */
    TEST_ASSERT_TRUE_MESSAGE(parse(UDOC("", UDEV("Boiler", 4, "") "," UDEV("Pump", 5, "") ","
                                        UDEV("Boiler2", 4, ""))), err.msg);
    TEST_ASSERT_EQUAL_size_t(1, lint());
    TEST_ASSERT_EQUAL(0, lr.errors);
    ASSERT_LINT("devices[2].unit_id", "unit 4 is also the Unit ID of the device Boiler (devices[0])");

    /* three devices on one unit: one warning for each later device, at the first device */
    TEST_ASSERT_TRUE_MESSAGE(parse(UDOC("", UDEV("A", 7, "") "," UDEV("B", 7, "") ","
                                        UDEV("C", 7, ""))), err.msg);
    TEST_ASSERT_EQUAL_size_t(2, lint());
    ASSERT_LINT("devices[1].unit_id", "unit 7 is also the Unit ID of the device A (devices[0])");
    ASSERT_LINT("devices[2].unit_id", "unit 7 is also the Unit ID of the device A (devices[0])");

    /* a disabled device counts too, as the earlier and as the later device */
    TEST_ASSERT_TRUE_MESSAGE(parse(UDOC("", UDEV("Spare", 1, "\"enabled\":false,") ","
                                        UDEV("Meter", 1, ""))), err.msg);
    TEST_ASSERT_EQUAL_size_t(1, lint());
    ASSERT_LINT("devices[1].unit_id", "the device Spare (devices[0])");
    TEST_ASSERT_TRUE_MESSAGE(parse(UDOC("", UDEV("Meter", 1, "") ","
                                        UDEV("Spare", 1, "\"enabled\":false,"))), err.msg);
    TEST_ASSERT_EQUAL_size_t(1, lint());
    ASSERT_LINT("devices[1].unit_id", "the device Meter (devices[0])");

    /* a warning also with the UMH preset: the preset refuses only the name findings */
    TEST_ASSERT_TRUE_MESSAGE(parse(UDOC(",\"naming\":\"umh\"", UDEV("m1", 3, "") ","
                                        UDEV("m2", 3, ""))), err.msg);
    TEST_ASSERT_EQUAL_size_t(1, lint());
    TEST_ASSERT_EQUAL(0, lr.errors);
    ASSERT_LINT("devices[1].unit_id", "unit 3 is also the Unit ID of the device m1");
#undef UDOC
#undef UDEV
}

/* #169: the UMH preset (sparkplug.naming "umh") refuses the name findings; the other findings
 * stay warnings. */
static void test_lint_umh_preset(void)
{
#define UMH ",\"naming\":\"umh\""
    TEST_ASSERT_TRUE_MESSAGE(parse(LINT_DOC(UMH, "acme:gw01", "acme:line3", "meter1",
                                            LTAG("L1/Current"))), err.msg);
    TEST_ASSERT_EQUAL(GW_NAMING_UMH, cfg.sparkplug.naming);
    TEST_ASSERT_EQUAL_size_t(0, lint());
    TEST_ASSERT_TRUE_MESSAGE(parse(LINT_DOC(",\"naming\":\"sparkplug\"", "gw", "", "m", LTAG("v"))),
                             err.msg);
    TEST_ASSERT_EQUAL(GW_NAMING_SPARKPLUG, cfg.sparkplug.naming);
    TEST_ASSERT_TRUE_MESSAGE(parse(LINT_DOC("", "gw", "", "m", LTAG("v"))), err.msg);
    TEST_ASSERT_EQUAL(GW_NAMING_SPARKPLUG, cfg.sparkplug.naming);   /* the default */
    ASSERT_REJECTED(parse(LINT_DOC(",\"naming\":\"UMH\"", "gw", "", "m", LTAG("v"))),
                    "sparkplug.naming: invalid value (expected sparkplug|umh)");

    /* a name finding is the error of the validation, with its JSON path */
    ASSERT_REJECTED(parse(LINT_DOC(UMH, "acme: gw01", "", "m", LTAG("v"))),
                    "sparkplug.edge_node_id: level 2 ' gw01' has a space: UMH changes it to '_' "
                    "(sparkplug.naming \"umh\")");
    TEST_ASSERT_EQUAL_STRING("sparkplug.edge_node_id", err.path);
    ASSERT_REJECTED(parse(LINT_DOC(UMH, "gw", "acme:_x", "m", LTAG("v"))),
                    "sparkplug.device_prefix: level 2 '_x' starts with '_'");
    ASSERT_REJECTED(parse(LINT_DOC(UMH, "gw", "", "m", LTAG("v") "," LTAG("a b"))),
                    "devices[0].tags[1].name: segment 1 'a b'");
    TEST_ASSERT_EQUAL_STRING("devices[0].tags[1].name", err.path);
    /* the same names without the preset: valid, with warnings */
    TEST_ASSERT_TRUE_MESSAGE(parse(LINT_DOC("", "gw", "", "m", LTAG("v") "," LTAG("a b"))),
                             err.msg);
    TEST_ASSERT_EQUAL_size_t(1, lint());
    TEST_ASSERT_EQUAL(0, lr.errors);

    /* #173: Devices/<name>/Online, each ':' as '/': "a" and "a:online:x" would make a metric
     * also a folder (without case, as issue #162); another level is good */
#define DEV2(a, b) "{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":" \
                   "\"gw\"" UMH "},\"devices\":[{\"name\":\"" a "\",\"unit_id\":1,\"tags\":["     \
                   LTAG("v") "]},{\"name\":\"" b "\",\"unit_id\":2,\"tags\":[" LTAG("v") "]}]}"
    ASSERT_REJECTED(parse(DEV2("line3", "line3:online:x")),
                    "devices[1].name: the node metric Devices/line3/Online of devices[0] would "
                    "also be a folder");
    ASSERT_REJECTED(parse(DEV2("Line3:Online", "line3")), "devices[0].name: the node metric "
                                                          "Devices/line3/Online of devices[1]");
    TEST_ASSERT_TRUE_MESSAGE(parse(DEV2("line3", "line3:onlinex")), err.msg);
    TEST_ASSERT_TRUE_MESSAGE(parse(DEV2("line3", "line3:meter1")), err.msg);
#undef DEV2

    /* not name findings: warnings, also with the preset */
    TEST_ASSERT_TRUE_MESSAGE(parse(
        "{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":\"gw\","
        "\"primary_host_id\":\"SCADA\",\"naming\":\"umh\"},\"device_types\":[{\"name\":"
        "\"Pump\",\"tags\":[{\"name\":\"b\",\"area\":\"input\",\"address\":0,\"type\":\"bytes\","
        "\"length\":2}]}],\"devices\":[{\"name\":\"m\",\"type\":\"Pump\",\"unit_id\":1}]}"),
        err.msg);
    TEST_ASSERT_EQUAL_size_t(2, lint());   /* #174: no type warning: plain metrics */
    TEST_ASSERT_EQUAL(0, lr.errors);
    TEST_ASSERT_EQUAL(-1, lint_find("devices[0].type", ""));
#undef UMH
}

/* #172: the mDNS instance name is one DNS label of 63 bytes at most. */
static void test_mdns_instance(void)
{
    char out[GW_MDNS_INSTANCE_SIZE];
    memset(&cfg, 0, sizeof(cfg));
    strcpy(cfg.sparkplug.group_id, "Plant1");
    strcpy(cfg.sparkplug.edge_node_id, "GW01");
    gw_config_mdns_instance(&cfg, out, sizeof(out));
    TEST_ASSERT_EQUAL_STRING("Plant1/GW01", out);
    memset(cfg.sparkplug.group_id, 'g', GW_ID_SIZE - 1);
    memset(cfg.sparkplug.edge_node_id, 'e', GW_ID_SIZE - 1);
    gw_config_mdns_instance(&cfg, out, sizeof(out));   /* 32 + 1 + 32 = 65 bytes */
    TEST_ASSERT_EQUAL_size_t(63, strlen(out));
    TEST_ASSERT_EQUAL_CHAR('/', out[32]);
    /* never cut inside a UTF-8 character: a 3-byte character at bytes 62..64 goes away */
    memset(cfg.sparkplug.edge_node_id, 0, GW_ID_SIZE);
    memset(cfg.sparkplug.edge_node_id, 'e', 29);
    memcpy(cfg.sparkplug.edge_node_id + 29, "\xe2\x82\xac", 3);
    gw_config_mdns_instance(&cfg, out, sizeof(out));
    TEST_ASSERT_EQUAL_size_t(62, strlen(out));
    TEST_ASSERT_TRUE(gw_utf8_valid(out));
}

static void test_sparkplug_names(void)
{
    char doc[1024];
#define SPB_DOC(group, node)                                                                      \
    (snprintf(doc, sizeof(doc),                                                                    \
              "{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"%s\",\"edge_node_id\":"    \
              "\"%s\"}}", group, node), parse(doc))
    TEST_ASSERT_TRUE_MESSAGE(SPB_DOC("Planta \xc3\xa9t\xc3\xa9", "GW\xe2\x82\xac"), err.msg);
    ASSERT_REJECTED(SPB_DOC("G\xc3", "E"), "sparkplug.group_id: not valid UTF-8 (byte 0xc3 at offset 1)");
    ASSERT_REJECTED(SPB_DOC("G", "\xc0\xaf" "E"), "sparkplug.edge_node_id: not valid UTF-8");
    ASSERT_REJECTED(SPB_DOC("G", "E\xed\xa0\x80"), "sparkplug.edge_node_id: not valid UTF-8");
    ASSERT_REJECTED(SPB_DOC("G\xc2\x85", "E"), "sparkplug.group_id: control character U+0085");
    snprintf(doc, sizeof(doc), "{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","
             "\"edge_node_id\":\"E\",\"primary_host_id\":\"H\xff\"}}");
    ASSERT_REJECTED(parse(doc), "sparkplug.primary_host_id: not valid UTF-8");
#undef SPB_DOC

    /* device IDs */
#define DEV(name, type) "{\"name\":\"" name "\",\"unit_id\":1," type "\"tags\":[{\"name\":\"v\"," \
                        "\"area\":\"input\",\"address\":0,\"type\":\"uint16\"}]}"
#define DEVS(...) "{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":" \
                  "\"E\"},\"devices\":[" __VA_ARGS__ "]}"
    TEST_ASSERT_TRUE_MESSAGE(parse(DEVS(DEV("Meter1", "") "," DEV("Meter2", ""))), err.msg);
    ASSERT_REJECTED(parse(DEVS(DEV("Meter1", "") "," DEV("meter1", ""))),
                    "devices[1].name: 'meter1' differs only in case from devices[0] 'Meter1'");
    ASSERT_REJECTED(parse(DEVS(DEV("M\xe9ter", ""))), "devices[0].name: not valid UTF-8 (byte 0xe9");
#undef DEV
#undef DEVS
    /* #213: device types (template definitions in the NBIRTH, next to the node metrics) */
#define TYPE(name) "{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":" \
                   "\"E\"},\"device_types\":[{\"name\":\"" name "\",\"tags\":[{\"name\":\"v\","   \
                   "\"area\":\"input\",\"address\":0,\"type\":\"uint16\"}]}]}"
    TEST_ASSERT_TRUE_MESSAGE(parse(TYPE("Meter \xc3\xa9")), err.msg);
    ASSERT_REJECTED(parse(TYPE("bdSeq")),
                    "device_types[0].name: 'bdSeq' is the name or a folder of the node metric 'bdSeq'");
    ASSERT_REJECTED(parse(TYPE("node info")), "the node metric 'Node Info'");
    ASSERT_REJECTED(parse(TYPE("DI")), "the node metric 'DI'");
    /* #217: the folder of Run Hours/DI/n and Run Hours/DO/n */
    ASSERT_REJECTED(parse(TYPE("run hours")),
                    "device_types[0].name: 'run hours' is the name or a folder of the node metric "
                    "'Run Hours'");
    ASSERT_REJECTED(parse(TYPE("T\xf8")), "device_types[0].name: not valid UTF-8");
#undef TYPE

    /* metric names: UTF-8, case, folders; also the engUnit property */
    TEST_ASSERT_TRUE_MESSAGE(
        parse_tag("{\"name\":\"Temp \xc2\xb0" "C\",\"area\":\"input\",\"address\":0,\"type\":\"int16\","
                  "\"units\":\"\xc2\xb0" "C\"},"
                  "{\"name\":\"A/B\",\"area\":\"input\",\"address\":1,\"type\":\"int16\"},"
                  "{\"name\":\"A/C\",\"area\":\"input\",\"address\":2,\"type\":\"int16\"},"
                  "{\"name\":\"AB\",\"area\":\"input\",\"address\":3,\"type\":\"int16\"},"
                  "{\"name\":\"A/BC\",\"area\":\"input\",\"address\":4,\"type\":\"int16\"}"),
        err.msg);
    ASSERT_REJECTED(parse_tag("{\"name\":\"T\xb0\",\"area\":\"input\",\"address\":0,\"type\":\"int16\"}"),
                    "devices[0].tags[0].name: not valid UTF-8 (byte 0xb0 at offset 1)");
    ASSERT_REJECTED(parse_tag("{\"name\":\"T\",\"area\":\"input\",\"address\":0,\"type\":\"int16\","
                              "\"units\":\"\xb0" "C\"}"),
                    "devices[0].tags[0].units: not valid UTF-8");
    ASSERT_REJECTED(parse_tag("{\"name\":\"Temp\",\"area\":\"input\",\"address\":0,\"type\":\"int16\"},"
                              "{\"name\":\"TEMP\",\"area\":\"input\",\"address\":1,\"type\":\"int16\"}"),
                    "devices[0].tags[1].name: 'TEMP' differs only in case from tags[0] 'Temp'");
    ASSERT_REJECTED(parse_tag("{\"name\":\"A\",\"area\":\"input\",\"address\":0,\"type\":\"int16\"},"
                              "{\"name\":\"A/B\",\"area\":\"input\",\"address\":1,\"type\":\"int16\"}"),
                    "devices[0].tags[1].name: 'A/B' and tags[0] 'A': a metric name cannot also be "
                    "a folder of another metric");
    ASSERT_REJECTED(parse_tag("{\"name\":\"x/A/B\",\"area\":\"input\",\"address\":0,\"type\":\"int16\"},"
                              "{\"name\":\"x/a\",\"area\":\"input\",\"address\":1,\"type\":\"int16\"}"),
                    "devices[0].tags[1].name: 'x/a' and tags[0] 'x/A/B'");
    /* names in two devices do not conflict: each device has its own metrics (its DBIRTH) */
    TEST_ASSERT_TRUE_MESSAGE(
        parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":\"E\"},"
              "\"devices\":[{\"name\":\"A\",\"unit_id\":1,\"tags\":[{\"name\":\"v\",\"area\":\"input\","
              "\"address\":0,\"type\":\"uint16\"}]},{\"name\":\"B\",\"unit_id\":2,\"tags\":[{\"name\":"
              "\"v/x\",\"area\":\"input\",\"address\":1,\"type\":\"uint16\"}]},{\"name\":\"C\","
              "\"unit_id\":3,\"tags\":[{\"name\":\"V\",\"area\":\"input\",\"address\":1,\"type\":"
              "\"uint16\"}]}]}"),
        err.msg);
    ASSERT_REJECTED(parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":\"E\"},"
                          "\"devices\":[{\"name\":\"B\",\"unit_id\":2,\"tags\":[{\"name\":"
                          "\"V\",\"area\":\"input\",\"address\":0,\"type\":\"uint16\"},{\"name\":\"v/x\",\"area\":"
                          "\"input\",\"address\":1,\"type\":\"uint16\"}]}]}"),
                    "devices[0].tags[1].name: 'v/x' and tags[0] 'V'");
}

/* Issue #38: block reads per device. */
static void test_device_block_reads(void)
{
    TEST_ASSERT_TRUE_MESSAGE(
        parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":\"E\"},"
              "\"devices\":[{\"name\":\"A\",\"unit_id\":1,\"max_gap\":10,\"tags\":[{\"name\":\"t\","
              "\"area\":\"holding\",\"address\":0,\"type\":\"uint16\"}]},"
              "{\"name\":\"B\",\"unit_id\":2,\"block_reads\":false,\"tags\":[{\"name\":\"t\","
              "\"area\":\"holding\",\"address\":0,\"type\":\"uint16\"}]},"
              "{\"name\":\"C\",\"unit_id\":3,\"tags\":[{\"name\":\"t\","
              "\"area\":\"holding\",\"address\":0,\"type\":\"uint16\"}]}]}"),
        err.msg);
    TEST_ASSERT_EQUAL(GW_CFG_BUILD_DEFAULT, cfg.devices[0].block_reads);
    TEST_ASSERT_EQUAL(10, cfg.devices[0].max_gap);
    TEST_ASSERT_EQUAL(0, cfg.devices[1].block_reads);
    TEST_ASSERT_EQUAL(GW_CFG_BUILD_DEFAULT, cfg.devices[1].max_gap);
    TEST_ASSERT_EQUAL(GW_CFG_BUILD_DEFAULT, cfg.devices[2].block_reads);
    TEST_ASSERT_EQUAL(GW_CFG_BUILD_DEFAULT, cfg.devices[2].max_gap);
    ASSERT_REJECTED(parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","
                          "\"edge_node_id\":\"E\"},\"devices\":[{\"name\":\"A\",\"unit_id\":1,"
                          "\"block_reads\":false,\"max_gap\":3,\"tags\":[{\"name\":\"t\","
                          "\"area\":\"holding\",\"address\":0,\"type\":\"uint16\"}]}]}"),
                    "devices[0].max_gap: not permitted with block_reads=false");
    ASSERT_REJECTED(parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","
                          "\"edge_node_id\":\"E\"},\"devices\":[{\"name\":\"A\",\"unit_id\":1,"
                          "\"max_gap\":2000,\"tags\":[{\"name\":\"t\","
                          "\"area\":\"holding\",\"address\":0,\"type\":\"uint16\"}]}]}"),
                    "devices[0].max_gap: value 2000 out of range [0, 1999]");
    ASSERT_REJECTED(parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","
                          "\"edge_node_id\":\"E\"},\"devices\":[{\"name\":\"A\",\"unit_id\":1,"
                          "\"block_reads\":1,\"tags\":[{\"name\":\"t\","
                          "\"area\":\"holding\",\"address\":0,\"type\":\"uint16\"}]}]}"),
                    "devices[0].block_reads: expected true or false");
    /* #197: write_multiple, the build's setting when absent */
    TEST_ASSERT_TRUE_MESSAGE(
        parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":\"E\"},"
              "\"devices\":[{\"name\":\"A\",\"unit_id\":1,\"write_multiple\":true,\"tags\":[{"
              "\"name\":\"t\",\"area\":\"holding\",\"address\":0,\"type\":\"uint16\"}]},"
              "{\"name\":\"B\",\"unit_id\":2,\"write_multiple\":false,\"tags\":[{\"name\":\"t\","
              "\"area\":\"holding\",\"address\":0,\"type\":\"uint16\"}]},"
              "{\"name\":\"C\",\"unit_id\":3,\"tags\":[{\"name\":\"t\","
              "\"area\":\"holding\",\"address\":0,\"type\":\"uint16\"}]}]}"),
        err.msg);
    TEST_ASSERT_EQUAL(1, cfg.devices[0].write_multiple);
    TEST_ASSERT_EQUAL(0, cfg.devices[1].write_multiple);
    TEST_ASSERT_EQUAL(GW_CFG_BUILD_DEFAULT, cfg.devices[2].write_multiple);
    ASSERT_REJECTED(parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","
                          "\"edge_node_id\":\"E\"},\"devices\":[{\"name\":\"A\",\"unit_id\":1,"
                          "\"write_multiple\":\"yes\",\"tags\":[{\"name\":\"t\","
                          "\"area\":\"holding\",\"address\":0,\"type\":\"uint16\"}]}]}"),
                    "devices[0].write_multiple: expected true or false");
}

/* #214: devices[].enabled, default true. The validation examines a disabled device as any
 * other: its keys, its tags and its name (unique, also against the enabled devices). */
static void test_device_enabled(void)
{
    TEST_ASSERT_TRUE_MESSAGE(
        parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":\"E\"},"
              "\"devices\":[{\"name\":\"A\",\"unit_id\":1,\"enabled\":false,\"tags\":[{"
              "\"name\":\"t\",\"area\":\"holding\",\"address\":0,\"type\":\"uint16\"}]},"
              "{\"name\":\"B\",\"unit_id\":2,\"enabled\":true,\"tags\":[{\"name\":\"t\","
              "\"area\":\"holding\",\"address\":0,\"type\":\"uint16\"}]},"
              "{\"name\":\"C\",\"unit_id\":3,\"tags\":[{\"name\":\"t\","
              "\"area\":\"holding\",\"address\":0,\"type\":\"uint16\"}]}]}"),
        err.msg);
    TEST_ASSERT_FALSE(cfg.devices[0].enabled);
    TEST_ASSERT_TRUE(cfg.devices[1].enabled);
    TEST_ASSERT_TRUE(cfg.devices[2].enabled);
    ASSERT_REJECTED(parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","
                          "\"edge_node_id\":\"E\"},\"devices\":[{\"name\":\"A\",\"unit_id\":1,"
                          "\"enabled\":0,\"tags\":[{\"name\":\"t\","
                          "\"area\":\"holding\",\"address\":0,\"type\":\"uint16\"}]}]}"),
                    "devices[0].enabled: expected true or false");
    ASSERT_REJECTED(parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","
                          "\"edge_node_id\":\"E\"},\"devices\":[{\"name\":\"A\",\"unit_id\":1,"
                          "\"enabled\":false,\"tags\":[{\"name\":\"t\","
                          "\"area\":\"input\",\"address\":0,\"type\":\"uint16\",\"writable\":true}]}]}"),
                    "devices[0].tags[0].writable: only the coil and holding areas");
    ASSERT_REJECTED(parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","
                          "\"edge_node_id\":\"E\"},\"devices\":[{\"name\":\"A\",\"unit_id\":1,"
                          "\"tags\":[{\"name\":\"t\",\"area\":\"holding\",\"address\":0,"
                          "\"type\":\"uint16\"}]},{\"name\":\"A\",\"unit_id\":2,\"enabled\":false,"
                          "\"tags\":[{\"name\":\"t\",\"area\":\"holding\",\"address\":0,"
                          "\"type\":\"uint16\"}]}]}"),
                    "devices[1].name: duplicate device name 'A'");
}

/* MB-12: scan classes. */
static void test_scan_classes(void)
{
    TEST_ASSERT_TRUE_MESSAGE(
        parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":\"E\"},"
              "\"devices\":[{\"name\":\"A\",\"unit_id\":1,\"poll_ms\":500,\"tags\":[{\"name\":\"t\","
              "\"area\":\"holding\",\"address\":0,\"type\":\"uint16\",\"scan\":\"slow\"},"
              "{\"name\":\"u\",\"area\":\"holding\",\"address\":1,\"type\":\"uint16\"}]},"
              "{\"name\":\"B\",\"unit_id\":2,\"poll_ms\":1000000,\"slow_poll_ms\":3600000,"
              "\"tags\":[{\"name\":\"t\",\"area\":\"holding\",\"address\":0,\"type\":\"uint16\","
              "\"scan\":\"fast\"}]},"
              "{\"name\":\"C\",\"unit_id\":3,\"poll_ms\":1000000,\"tags\":[{\"name\":\"t\","
              "\"area\":\"holding\",\"address\":0,\"type\":\"uint16\"}]}]}"),
        err.msg);
    TEST_ASSERT_TRUE(cfg.tags[0].slow);
    TEST_ASSERT_FALSE(cfg.tags[1].slow);
    TEST_ASSERT_FALSE(cfg.tags[2].slow);
    TEST_ASSERT_EQUAL_UINT32(5000, cfg.devices[0].slow_poll_ms);     /* default 10 x poll_ms */
    TEST_ASSERT_EQUAL_UINT32(3600000, cfg.devices[1].slow_poll_ms);
    TEST_ASSERT_EQUAL_UINT32(3600000, cfg.devices[2].slow_poll_ms);  /* default capped */
    ASSERT_REJECTED(parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","
                          "\"edge_node_id\":\"E\"},\"devices\":[{\"name\":\"A\",\"unit_id\":1,"
                          "\"poll_ms\":1000,\"slow_poll_ms\":999,\"tags\":[{\"name\":\"t\","
                          "\"area\":\"holding\",\"address\":0,\"type\":\"uint16\"}]}]}"),
                    "devices[0].slow_poll_ms: cannot be less than poll_ms (1000)");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"input\",\"address\":0,\"type\":\"int16\","
                              "\"scan\":\"medium\"}"),
                    "devices[0].tags[0].scan: invalid value (expected fast|slow)");
}

/* MB-15: Modbus TCP gateway section. */
static void test_modbus_tcp_section(void)
{
    const char *base = "\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":\"E\"}";
    char doc[512];
    snprintf(doc, sizeof(doc), "{%s}", base);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_FALSE(cfg.modbus_tcp.enabled);               /* off unless asked for */
    TEST_ASSERT_EQUAL(502, cfg.modbus_tcp.port);
    TEST_ASSERT_EQUAL(60, cfg.modbus_tcp.idle_timeout_s);
    TEST_ASSERT_EQUAL(0, cfg.modbus_tcp.client_count);
    snprintf(doc, sizeof(doc),
             "{%s,\"modbus_tcp\":{\"enabled\":true,\"port\":1502,\"idle_timeout_s\":0,"
             "\"allowed_clients\":[\"10.0.2.2\",\"192.168.7.0/24\",\"0.0.0.0/0\"]}}",
             base);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_TRUE(cfg.modbus_tcp.enabled);
    TEST_ASSERT_EQUAL(1502, cfg.modbus_tcp.port);
    TEST_ASSERT_EQUAL(0, cfg.modbus_tcp.idle_timeout_s);
    TEST_ASSERT_EQUAL(3, cfg.modbus_tcp.client_count);
    TEST_ASSERT_EQUAL_UINT8_ARRAY(((uint8_t[]){10, 0, 2, 2}), cfg.modbus_tcp.clients[0].ip, 4);
    TEST_ASSERT_EQUAL(32, cfg.modbus_tcp.clients[0].prefix);
    TEST_ASSERT_EQUAL(24, cfg.modbus_tcp.clients[1].prefix);
    TEST_ASSERT_EQUAL(0, cfg.modbus_tcp.clients[2].prefix);
    snprintf(doc, sizeof(doc), "{%s,\"modbus_tcp\":{\"allowed_clients\":[\"10.0.0.0/33\"]}}", base);
    ASSERT_REJECTED(parse(doc), "modbus_tcp.allowed_clients[0]: invalid prefix");
    /* issue #226: "-0" was prefix 0 (any client); a sign, a space or a leading zero is refused */
    static const char *const bad_prefix[] = {"10.0.0.0/-0", "10.0.0.0/+8", "10.0.0.0/ 8",
                                             "10.0.0.0/08", "10.0.0.0/", "10.0.0.0/8x"};
    for (size_t i = 0; i < sizeof(bad_prefix) / sizeof(bad_prefix[0]); i++) {
        snprintf(doc, sizeof(doc), "{%s,\"modbus_tcp\":{\"allowed_clients\":[\"%s\"]}}", base,
                 bad_prefix[i]);
        ASSERT_REJECTED(parse(doc), "modbus_tcp.allowed_clients[0]: invalid prefix");
    }
    snprintf(doc, sizeof(doc), "{%s,\"modbus_tcp\":{\"allowed_clients\":[\"x\",1]}}", base);
    ASSERT_REJECTED(parse(doc), "modbus_tcp.allowed_clients[0]: 'x' is not an IPv4 address");
    snprintf(doc, sizeof(doc), "{%s,\"modbus_tcp\":{\"allowed_clients\":[\"1.2.3.4\",1]}}", base);
    ASSERT_REJECTED(parse(doc), "modbus_tcp.allowed_clients[1]: expected a string");
    snprintf(doc, sizeof(doc), "{%s,\"modbus_tcp\":{\"allowed_clients\":\"1.2.3.4\"}}", base);
    ASSERT_REJECTED(parse(doc), "modbus_tcp.allowed_clients: expected an array");
    snprintf(doc, sizeof(doc),
             "{%s,\"modbus_tcp\":{\"allowed_clients\":[\"1.1.1.1\",\"1.1.1.2\",\"1.1.1.3\","
             "\"1.1.1.4\",\"1.1.1.5\",\"1.1.1.6\",\"1.1.1.7\",\"1.1.1.8\",\"1.1.1.9\"]}}", base);
    ASSERT_REJECTED(parse(doc), "9 entries; the maximum is 8");
    snprintf(doc, sizeof(doc), "{%s,\"modbus_tcp\":{\"port\":0}}", base);
    ASSERT_REJECTED(parse(doc), "modbus_tcp.port: value 0 out of range");
    snprintf(doc, sizeof(doc), "{%s,\"modbus_tcp\":{\"enable\":true}}", base);
    ASSERT_REJECTED(parse(doc), "modbus_tcp.enable: unknown key");
}

/* #216: the local unit of the Modbus TCP server (the DIs, the DOs and the counters). */
static void test_modbus_tcp_local_unit(void)
{
    const char *base = "\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":\"E\"},"
                       "\"devices\":[{\"name\":\"Meter1\",\"unit_id\":1,\"tags\":[{\"name\":\"T\","
                       "\"area\":\"holding\",\"address\":0,\"type\":\"uint16\"}]}]";
    char doc[640];
    snprintf(doc, sizeof(doc), "{%s}", base);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_EQUAL(0, cfg.modbus_tcp.local_unit_id);      /* off by default */
    TEST_ASSERT_FALSE(cfg.modbus_tcp.local_writes);
    snprintf(doc, sizeof(doc), "{%s,\"modbus_tcp\":{\"local_unit_id\":100,\"local_writes\":true}}",
             base);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_EQUAL(100, cfg.modbus_tcp.local_unit_id);
    TEST_ASSERT_TRUE(cfg.modbus_tcp.local_writes);
    /* local_writes stays valid with the unit off (the web UI keeps the control editable) */
    snprintf(doc, sizeof(doc), "{%s,\"modbus_tcp\":{\"local_unit_id\":0,\"local_writes\":true}}",
             base);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    snprintf(doc, sizeof(doc), "{%s,\"modbus_tcp\":{\"local_unit_id\":1}}", base);
    ASSERT_REJECTED(parse(doc), "modbus_tcp.local_unit_id: unit 1 is the Unit ID of the device Meter1");
    TEST_ASSERT_EQUAL_STRING("modbus_tcp.local_unit_id", err.path);
    snprintf(doc, sizeof(doc), "{%s,\"modbus_tcp\":{\"local_unit_id\":248}}", base);
    ASSERT_REJECTED(parse(doc), "modbus_tcp.local_unit_id: value 248 out of range");
    snprintf(doc, sizeof(doc), "{%s,\"modbus_tcp\":{\"local_writes\":1}}", base);
    ASSERT_REJECTED(parse(doc), "modbus_tcp.local_writes");
}

/* #201: ntp.servers, 1 to 3 names or addresses; the old key ntp.server is gone. */
static void test_ntp_servers(void)
{
    const char *base = "\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":\"E\"}";
    char doc[1024];
    snprintf(doc, sizeof(doc), "{%s}", base);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_EQUAL_UINT8(1, cfg.ntp.server_count);
    TEST_ASSERT_EQUAL_STRING("pool.ntp.org", cfg.ntp.servers[0]);
    snprintf(doc, sizeof(doc), "{%s,\"ntp\":{}}", base);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_EQUAL_STRING("pool.ntp.org", cfg.ntp.servers[0]);
    snprintf(doc, sizeof(doc),
             "{%s,\"ntp\":{\"servers\":[\"pool.ntp.org\",\"192.168.10.1\",\"fd00::1\"]}}", base);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_EQUAL_UINT8(3, cfg.ntp.server_count);
    TEST_ASSERT_EQUAL_STRING("192.168.10.1", cfg.ntp.servers[1]);
    TEST_ASSERT_EQUAL_STRING("fd00::1", cfg.ntp.servers[2]);
    snprintf(doc, sizeof(doc), "{%s,\"ntp\":{\"servers\":[]}}", base);
    ASSERT_REJECTED(parse(doc), "ntp.servers: 0 servers; expected 1 to 3");
    snprintf(doc, sizeof(doc), "{%s,\"ntp\":{\"servers\":[\"a\",\"b\",\"c\",\"d\"]}}", base);
    ASSERT_REJECTED(parse(doc), "ntp.servers: 4 servers; expected 1 to 3");
    snprintf(doc, sizeof(doc), "{%s,\"ntp\":{\"servers\":[\"a\",\"\"]}}", base);
    ASSERT_REJECTED(parse(doc), "ntp.servers[1]: cannot be empty");
    TEST_ASSERT_EQUAL_STRING("ntp.servers[1]", err.path);
    snprintf(doc, sizeof(doc), "{%s,\"ntp\":{\"servers\":[1]}}", base);
    ASSERT_REJECTED(parse(doc), "ntp.servers[0]: expected a string");
    snprintf(doc, sizeof(doc), "{%s,\"ntp\":{\"servers\":\"pool.ntp.org\"}}", base);
    ASSERT_REJECTED(parse(doc), "ntp.servers: expected an array");
    char host[200];
    memset(host, 'a', 128);
    host[128] = 0;
    snprintf(doc, sizeof(doc), "{%s,\"ntp\":{\"servers\":[\"%s\"]}}", base, host);
    ASSERT_REJECTED(parse(doc), "ntp.servers[0]: 128 bytes; the maximum is 127");
    /* before v1.0 the old key is removed, with no migration */
    snprintf(doc, sizeof(doc), "{%s,\"ntp\":{\"server\":\"pool.ntp.org\"}}", base);
    ASSERT_REJECTED(parse(doc), "ntp.server: unknown key");
}

/* IO-3 (and the other optional local_io keys): defaults keep the MVP behaviour. */
static void test_local_io_section(void)
{
    const char *base = "\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":\"E\"}";
    char doc[768];
    snprintf(doc, sizeof(doc), "{%s}", base);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_EQUAL(0, cfg.local_io.failsafe_s);        /* no reaction to an MQTT loss */
    TEST_ASSERT_EQUAL(600, cfg.local_io.counter_save_s);  /* IO-4 */
    for (int i = 0; i < GW_LOCAL_IO_CHANNELS; i++) {
        TEST_ASSERT_EQUAL(GW_DO_SAFE_OFF, cfg.local_io.do_failsafe[i]);
    }
    snprintf(doc, sizeof(doc),
             "{%s,\"local_io\":{\"failsafe_s\":30,"
             "\"do_failsafe\":[\"hold\",\"on\",\"off\",\"hold\"]}}", base);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_EQUAL(30, cfg.local_io.failsafe_s);
    TEST_ASSERT_EQUAL(GW_DO_SAFE_HOLD, cfg.local_io.do_failsafe[0]);
    TEST_ASSERT_EQUAL(GW_DO_SAFE_ON, cfg.local_io.do_failsafe[1]);
    TEST_ASSERT_EQUAL(GW_DO_SAFE_OFF, cfg.local_io.do_failsafe[2]);
    TEST_ASSERT_EQUAL(GW_DO_SAFE_HOLD, cfg.local_io.do_failsafe[3]);
    TEST_ASSERT_EQUAL(GW_DO_SAFE_OFF, cfg.local_io.do_failsafe[4]);   /* missing: off */
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"failsafe_s\":86401}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.failsafe_s: value 86401 out of range [0, 86400]");
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"do_failsafe\":[\"off\",\"keep\"]}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.do_failsafe[1]: invalid value (expected off|on|hold)");
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"do_failsafe\":[true]}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.do_failsafe[0]: invalid value");
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"do_failsafe\":\"off\"}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.do_failsafe: expected an array");
    snprintf(doc, sizeof(doc),
             "{%s,\"local_io\":{\"do_failsafe\":[\"off\",\"off\",\"off\",\"off\",\"off\","
             "\"off\",\"off\",\"off\",\"off\"]}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.do_failsafe: 9 entries; there are 8 outputs");
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"counter_save_s\":0}}", base);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_EQUAL(0, cfg.local_io.counter_save_s);
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"counter_save_s\":59}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.counter_save_s: value 59: 0 (do not save) or at least 60 s");
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"counter_save_s\":86401}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.counter_save_s: value 86401 out of range");
    /* IO-6 */
    snprintf(doc, sizeof(doc), "{%s}", base);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_EQUAL(0, cfg.local_io.buzzer.alarms);              /* silent */
    TEST_ASSERT_EQUAL(30, cfg.local_io.buzzer.alarm_after_s);
    snprintf(doc, sizeof(doc),
             "{%s,\"local_io\":{\"buzzer\":{\"alarms\":[\"mqtt_down\",\"config_error\"],"
             "\"alarm_after_s\":5}}}", base);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_EQUAL_HEX8(GW_ALARM_BIT(GW_ALARM_MQTT_DOWN) | GW_ALARM_BIT(GW_ALARM_CONFIG_ERROR),
                           cfg.local_io.buzzer.alarms);
    TEST_ASSERT_EQUAL(5, cfg.local_io.buzzer.alarm_after_s);
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"buzzer\":{\"alarms\":[\"fire\"]}}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.buzzer.alarms[0]: invalid value");
    snprintf(doc, sizeof(doc),
             "{%s,\"local_io\":{\"buzzer\":{\"alarms\":[\"mqtt_down\",\"mqtt_down\"]}}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.buzzer.alarms[1]: duplicate alarm");
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"buzzer\":{\"alarm_after_s\":3601}}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.buzzer.alarm_after_s: value 3601 out of range");
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"buzzer\":{\"volume\":1}}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.buzzer.volume: unknown key");
    /* IO-7 */
    snprintf(doc, sizeof(doc),
             "{%s,\"local_io\":{\"do_failsafe\":[\"hold\"],\"rules\":[{\"di\":2,\"do\":1},"
             "{\"di\":2,\"do\":8,\"mode\":\"invert\"},{\"di\":3,\"do\":4,\"mode\":\"toggle\"}]}}",
             base);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_EQUAL(3, cfg.local_io.rule_count);
    TEST_ASSERT_EQUAL(1, cfg.local_io.rules[0].di);
    TEST_ASSERT_EQUAL(0, cfg.local_io.rules[0].dout);
    TEST_ASSERT_EQUAL(GW_RULE_FOLLOW, cfg.local_io.rules[0].mode);
    TEST_ASSERT_EQUAL(7, cfg.local_io.rules[1].dout);
    TEST_ASSERT_EQUAL(GW_RULE_INVERT, cfg.local_io.rules[1].mode);
    TEST_ASSERT_EQUAL(GW_RULE_TOGGLE, cfg.local_io.rules[2].mode);
    snprintf(doc, sizeof(doc),
             "{%s,\"local_io\":{\"rules\":[{\"di\":1,\"do\":3},{\"di\":2,\"do\":3}]}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.rules[1].do: DO/3 already has a rule: local_io.rules[0]");
    snprintf(doc, sizeof(doc),
             "{%s,\"local_io\":{\"do_failsafe\":[\"off\",\"on\"],\"rules\":[{\"di\":1,\"do\":2}]}}",
             base);
    ASSERT_REJECTED(parse(doc), "local_io.do_failsafe[1]: DO/2 has a rule (local_io.rules[0])");
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"rules\":[{\"di\":9,\"do\":1}]}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.rules[0].di: value 9 out of range [1, 8]");
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"rules\":[{\"di\":1}]}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.rules[0].do: missing required field");
    snprintf(doc, sizeof(doc),
             "{%s,\"local_io\":{\"rules\":[{\"di\":1,\"do\":1,\"mode\":\"latch\"}]}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.rules[0].mode: invalid value (expected follow|invert|toggle)");
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"rules\":[{\"di\":1,\"do\":1,\"when\":1}]}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.rules[0].when: unknown key");
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"rules\":{}}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.rules: expected an array");
}

/* #210 #211 #217 #218: the keys of each DI and DO */
static void test_local_io_channels(void)
{
    const char *base = "\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":\"E\"}";
    char doc[768];
    snprintf(doc, sizeof(doc), "{%s}", base);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    for (int i = 0; i < GW_LOCAL_IO_CHANNELS; i++) {
        TEST_ASSERT_EQUAL(GW_DI_DEBOUNCE_DEF_MS, cfg.local_io.di_debounce_ms[i]);
        TEST_ASSERT_EQUAL(0, cfg.local_io.do_pulse_ms[i]);
    }
    TEST_ASSERT_EQUAL_HEX8(0, cfg.local_io.di_invert);
    TEST_ASSERT_EQUAL_HEX8(0, cfg.local_io.fast_mask);
    TEST_ASSERT_EQUAL_HEX16(0, cfg.local_io.run_hours);
    /* #211: invert and debounce for each DI; a missing entry or key takes the default */
    snprintf(doc, sizeof(doc),
             "{%s,\"local_io\":{\"di\":[{\"invert\":true},{},{\"debounce_ms\":0},"
             "{\"invert\":false,\"debounce_ms\":1000}]}}", base);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_EQUAL_HEX8(0x01, cfg.local_io.di_invert);
    TEST_ASSERT_EQUAL(20, cfg.local_io.di_debounce_ms[0]);
    TEST_ASSERT_EQUAL(0, cfg.local_io.di_debounce_ms[2]);
    TEST_ASSERT_EQUAL(1000, cfg.local_io.di_debounce_ms[3]);
    TEST_ASSERT_EQUAL(20, cfg.local_io.di_debounce_ms[4]);
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"di\":[{},{\"debounce_ms\":1001}]}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.di[1].debounce_ms: value 1001 out of range [0, 1000]");
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"di\":[{\"invert\":1}]}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.di[0].invert: expected true or false");
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"di\":[{\"delay\":1}]}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.di[0].delay: unknown key");
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"di\":[{},{},{},{},{},{},{},{},{}]}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.di: 9 entries; there are 8 inputs");
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"di_debounce_ms\":20}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.di_debounce_ms: unknown key");   /* removed by #211 */

    /* #210: pulse DOs */
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"do_pulse_ms\":[0,50,60000]}}", base);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_EQUAL(0, cfg.local_io.do_pulse_ms[0]);
    TEST_ASSERT_EQUAL(50, cfg.local_io.do_pulse_ms[1]);
    TEST_ASSERT_EQUAL(60000, cfg.local_io.do_pulse_ms[2]);
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"do_pulse_ms\":[49]}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.do_pulse_ms[0]: value 49: 0 (a normal DO) or 50 to 60000 ms");
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"do_pulse_ms\":[0,60001]}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.do_pulse_ms[1]: value 60001");
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"do_pulse_ms\":[1.5]}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.do_pulse_ms[0]: expected an integer");
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"do_pulse_ms\":[0,0,0,0,0,0,0,0,0]}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.do_pulse_ms: 9 entries; there are 8 outputs");
    /* the safe state "on" and a local rule are refused on a pulse DO; "hold" and "off" are not */
    snprintf(doc, sizeof(doc),
             "{%s,\"local_io\":{\"do_failsafe\":[\"off\",\"off\",\"off\",\"on\"],"
             "\"do_pulse_ms\":[0,0,0,500]}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.do_failsafe[3]: not for a pulse DO. Use off or hold");
    snprintf(doc, sizeof(doc),
             "{%s,\"local_io\":{\"do_failsafe\":[\"hold\"],\"do_pulse_ms\":[500],"
             "\"rules\":[{\"di\":1,\"do\":2},{\"di\":1,\"do\":1}]}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.rules[1]: DO/1 is a pulse DO (local_io.do_pulse_ms[0]): a "
                                "local rule cannot drive it");

    /* #218: fast counters with the PCNT */
    snprintf(doc, sizeof(doc),
             "{%s,\"local_io\":{\"fast_counters\":[{\"di\":5},{\"di\":6,\"glitch_ns\":0},"
             "{\"di\":1,\"glitch_ns\":12787}]}}", base);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_EQUAL_HEX8(0x31, cfg.local_io.fast_mask);
    TEST_ASSERT_EQUAL(GW_GLITCH_DEF_NS, cfg.local_io.glitch_ns[4]);
    TEST_ASSERT_EQUAL(0, cfg.local_io.glitch_ns[5]);
    TEST_ASSERT_EQUAL(12787, cfg.local_io.glitch_ns[0]);
    snprintf(doc, sizeof(doc),
             "{%s,\"local_io\":{\"fast_counters\":[{\"di\":1},{\"di\":2},{\"di\":3},"
             "{\"di\":4},{\"di\":5}]}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.fast_counters: 5 entries; the maximum is 4 (PCNT units)");
    snprintf(doc, sizeof(doc),
             "{%s,\"local_io\":{\"fast_counters\":[{\"di\":2},{\"di\":2}]}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.fast_counters[1].di: DI/2 is already a fast counter");
    snprintf(doc, sizeof(doc),
             "{%s,\"local_io\":{\"fast_counters\":[{\"di\":2,\"glitch_ns\":12788}]}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.fast_counters[0].glitch_ns: value 12788 out of range [0, 12787]");
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"fast_counters\":[{\"glitch_ns\":1}]}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.fast_counters[0].di: missing required field");

    /* #217: run hours */
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"run_hours\":[\"DI/3\",\"DO/1\",\"DO/8\"]}}",
             base);
    TEST_ASSERT_TRUE_MESSAGE(parse(doc), err.msg);
    TEST_ASSERT_EQUAL_HEX16(0x8104, cfg.local_io.run_hours);
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"run_hours\":[\"DI/9\"]}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.run_hours[0]: invalid value (expected DI/1 to DI/8 or DO/1 "
                                "to DO/8)");
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"run_hours\":[\"DO/10\"]}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.run_hours[0]: invalid value");
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"run_hours\":[3]}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.run_hours[0]: invalid value");
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"run_hours\":[\"DO/2\",\"DO/2\"]}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.run_hours[1]: duplicate channel DO/2");
    snprintf(doc, sizeof(doc), "{%s,\"local_io\":{\"run_hours\":\"DI/1\"}}", base);
    ASSERT_REJECTED(parse(doc), "local_io.run_hours: expected an array");
}

static void test_section_errors(void)
{
    ASSERT_REJECTED(parse("{\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":\"E\"}}"), "mqtt:");
    ASSERT_REJECTED(parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G/1\","
                          "\"edge_node_id\":\"E\"}}"),
                    "sparkplug.group_id");
    ASSERT_REJECTED(parse("{\"mqtt\":{\"host\":\"b\",\"port\":70000},\"sparkplug\":{\"group_id\":"
                          "\"G\",\"edge_node_id\":\"E\"}}"),
                    "mqtt.port: value 70000 out of range");
    ASSERT_REJECTED(parse("{\"network\":{\"dhcp\":false,\"ip\":\"10.0.0.256\",\"netmask\":"
                          "\"255.0.0.0\",\"gateway\":\"10.0.0.1\"},\"mqtt\":{\"host\":\"b\"},"
                          "\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":\"E\"}}"),
                    "network.ip");
    ASSERT_REJECTED(parse("{\"network\":{\"dhcp\":false},\"mqtt\":{\"host\":\"b\"},"
                          "\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":\"E\"}}"),
                    "network.ip: missing required field");
    ASSERT_REJECTED(parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","
                          "\"edge_node_id\":\"E\"},\"rs485\":{\"parity\":\"mark\"}}"),
                    "rs485.parity");
    ASSERT_REJECTED(parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","
                          "\"edge_node_id\":\"E\"},\"rs485\":{\"baud\":250000}}"),
                    "rs485.baud");
    ASSERT_REJECTED(parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","
                          "\"edge_node_id\":\"E\"},\"extra\":1}"),
                    "extra: unknown key");
    ASSERT_REJECTED(parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","
                          "\"edge_node_id\":\"E\"},\"devices\":[{\"name\":\"D\",\"unit_id\":248,"
                          "\"tags\":[]}]}"),
                    "devices[0].unit_id");
}

static void test_limits(void)
{
    /* 65 tags in one device */
    static char doc[64 * 1024];
    size_t n = 0;
    support_appendf(doc, sizeof(doc), &n,
                    "{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":"
                    "\"E\"},\"devices\":[{\"name\":\"D\",\"unit_id\":1,\"tags\":[");
    for (int i = 0; i < 65; i++) {
        support_appendf(doc, sizeof(doc), &n,
                        "%s{\"name\":\"t%d\",\"area\":\"holding\",\"address\":%d,\"type\":\"uint16\"}",
                        i ? "," : "", i, i);
    }
    support_appendf(doc, sizeof(doc), &n, "]}]}");
    ASSERT_REJECTED(parse(doc), "maximum per device is 64");

    /* 17 devices */
    n = 0;
    support_appendf(doc, sizeof(doc), &n,
                    "{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":"
                    "\"E\"},\"devices\":[");
    for (int d = 0; d < 17; d++) {
        support_appendf(doc, sizeof(doc), &n,
                        "%s{\"name\":\"D%d\",\"unit_id\":%d,\"tags\":[{\"name\":\"t\",\"area\":"
                        "\"coil\",\"address\":0,\"type\":\"bool\"}]}",
                        d ? "," : "", d, d + 1);
    }
    support_appendf(doc, sizeof(doc), &n, "]}");
    ASSERT_REJECTED(parse(doc), "maximum is 16");

    /* 5 devices x 64 tags = 320 > 256 total */
    n = 0;
    support_appendf(doc, sizeof(doc), &n,
                    "{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":"
                    "\"E\"},\"devices\":[");
    for (int d = 0; d < 5; d++) {
        support_appendf(doc, sizeof(doc), &n, "%s{\"name\":\"D%d\",\"unit_id\":1,\"tags\":[",
                        d ? "," : "", d);
        for (int i = 0; i < 64; i++) {
            support_appendf(doc, sizeof(doc), &n,
                            "%s{\"name\":\"t%d\",\"area\":\"input\",\"address\":%d,\"type\":\"int16\"}",
                            i ? "," : "", i, i);
        }
        support_appendf(doc, sizeof(doc), &n, "]}");
    }
    support_appendf(doc, sizeof(doc), &n, "]}");
    ASSERT_REJECTED(parse(doc), "devices[4].tags: more than the total maximum of 256");
    TEST_ASSERT_EQUAL(0, cfg.tag_count);  /* zeroed on failure */
}

static void test_syntax_errors_give_line_and_column(void)
{
    ASSERT_REJECTED(parse("{\n  \"mqtt\": {\"host\": \"b\"}\n  \"sparkplug\": {}\n}"),
                    "JSON syntax error at line 3, column 3");  /* missing ',' */
    ASSERT_REJECTED(parse("{\"mqtt\": {\"host\": tru}}"), "line 1, column 19");
    /* columns count characters, not UTF-8 bytes */
    ASSERT_REJECTED(parse("{\"mqtt\": {\"host\": \"\xc3\xa1\" x}}"), "line 1, column 23");
    ASSERT_REJECTED(parse("{\"mqtt\": {\"host\": \"b\"}, \"devices\": [\n"), "line 1");
    ASSERT_REJECTED(parse("{\"mqtt\": {\"host\": \"b\"}}\n\n  x"),
                    "line 3, column 3: content after the document");
    TEST_ASSERT_NULL(strstr(err.msg, "$"));
}

static void test_semantic_errors_give_json_path(void)
{
    static const char doc[] =
        "{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":\"E\"},"
        "\"devices\":[{\"name\":\"A\",\"unit_id\":1,\"tags\":[{\"name\":\"t\",\"area\":\"coil\","
        "\"address\":0,\"type\":\"bool\"}]},"
        "{\"name\":\"B\",\"unit_id\":2,\"tags\":["
        "{\"name\":\"a\",\"area\":\"input\",\"address\":0,\"type\":\"int16\"},"
        "{\"name\":\"b\",\"area\":\"input\",\"address\":1,\"type\":\"int16\"},"
        "{\"name\":\"c\",\"area\":\"input\",\"address\":2,\"type\":\"int8\"}]}]}";
    ASSERT_REJECTED(parse(doc), "devices[1].tags[2].type: invalid value");
    ASSERT_REJECTED(parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":[]}"),
                    "sparkplug: expected a JSON object");
    ASSERT_REJECTED(parse("[]"), "$: expected a JSON object");
}

static void test_duplicate_keys_rejected(void)
{
    ASSERT_REJECTED(parse("{\"mqtt\":{\"host\":\"a\",\"port\":1883,\"host\":\"b\"},"
                          "\"sparkplug\":{\"group_id\":\"G\",\"edge_node_id\":\"E\"}}"),
                    "mqtt.host: duplicate key");
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"input\",\"address\":0,\"type\":\"int16\","
                              "\"address\":4}"),
                    "devices[0].tags[0].address: duplicate key");
    ASSERT_REJECTED(parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","
                          "\"edge_node_id\":\"E\"},\"devices\":[],\"devices\":[]}"),
                    "devices: duplicate key");
}

/* SPEC maximum: 16 devices x 16 tags carrying every optional field (CFG-1 with H1 of the
 * IDF review: a legal document larger than the old 32 KB file limit). */
static size_t build_spec_maximum(char *doc, size_t cap)
{
    size_t n = 0;
    support_appendf(doc, cap, &n,
                    "{\"network\":{\"dhcp\":true},\"ntp\":{\"servers\":[\"pool.ntp.org\"]},"
                    "\"mqtt\":{\"host\":\"192.168.1.10\",\"port\":1883,\"client_id\":\"\","
                    "\"username\":\"\",\"password\":\"\",\"keepalive_s\":30},"
                    "\"sparkplug\":{\"group_id\":\"Plant1\",\"edge_node_id\":\"GW01\"},"
                    "\"devices\":[");
    for (int d = 0; d < GW_MAX_DEVICES; d++) {
        support_appendf(doc, cap, &n,
                        "%s{\"name\":\"Device%02d\",\"unit_id\":%d,\"poll_ms\":1000,"
                        "\"offline_after\":3,\"tags\":[",
                        d ? "," : "", d, d + 1);
        for (int t = 0; t < GW_MAX_TAGS / GW_MAX_DEVICES; t++) {
            support_appendf(doc, cap, &n,
                            "%s{\"name\":\"Tag_%02d_%02d_ActivePowerPhaseL1\",\"area\":\"input\","
                            "\"address\":%d,\"type\":\"float32\",\"word_order\":\"big\","
                            "\"scale\":1.0,\"offset\":0.0,\"deadband\":0.1,\"writable\":false,"
                            "\"units\":\"kW\"}",
                            t ? "," : "", d, t, 2 * t);
        }
        support_appendf(doc, cap, &n, "]}");
    }
    support_appendf(doc, cap, &n, "]}");
    return n;
}

static void test_spec_maximum_document(void)
{
    static char doc[96 * 1024];
    size_t len = build_spec_maximum(doc, sizeof(doc));
    TEST_ASSERT_GREATER_THAN(40 * 1024, len);
    TEST_ASSERT_TRUE_MESSAGE(gw_config_parse(doc, len, &cfg, &err), err.msg);
    TEST_ASSERT_EQUAL(GW_MAX_DEVICES, cfg.device_count);
    TEST_ASSERT_EQUAL(GW_MAX_TAGS, cfg.tag_count);
}

static size_t s_allocs;
static size_t s_fail_after;

static void *counting_alloc(size_t size)
{
    return ++s_allocs > s_fail_after ? NULL : malloc(size);
}

static void test_allocator_and_out_of_memory(void)
{
    gw_config_set_allocator(counting_alloc, free);
    s_allocs = 0;
    s_fail_after = SIZE_MAX;
    TEST_ASSERT_TRUE_MESSAGE(parse_tag("{\"name\":\"t\",\"area\":\"coil\",\"address\":0,"
                                       "\"type\":\"bool\"}"),
                             err.msg);
    TEST_ASSERT_GREATER_THAN(10, s_allocs);  /* the document tree went through the hook */
    s_allocs = 0;
    s_fail_after = 5;
    ASSERT_REJECTED(parse_tag("{\"name\":\"t\",\"area\":\"coil\",\"address\":0,"
                              "\"type\":\"bool\"}"),
                    "not enough memory");
    TEST_ASSERT_NULL(strstr(err.msg, "syntax error"));
    gw_config_set_allocator(malloc, free);
}

/* SPB-18 #276: the template parameters that the user defines. device_types[].params gives the
 * name, the type and the default of each parameter of a type; devices[].params gives the value
 * of a device. tck-id-payloads-template-definition-parameters: the definition has each parameter
 * of its instances, so a device cannot give a parameter that its type does not have.
 * tck-id-payloads-template-parameter-value: a parameter always has a value, so a parameter
 * without a default gets 0, false or "". */
static void test_type_params(void)
{
#define PDOC(params, dev) "{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","      \
                          "\"edge_node_id\":\"E\"},\"device_types\":[{\"name\":\"Meter\","    \
                          "\"tags\":[{\"name\":\"v\",\"area\":\"input\",\"address\":0,"         \
                          "\"type\":\"uint16\"}]},{\"name\":\"Pump\",\"params\":[" params "],"  \
                          "\"tags\":[{\"name\":\"v\",\"area\":\"input\",\"address\":0,"         \
                          "\"type\":\"uint16\"}]}],\"devices\":[" dev "]}"
#define FOUR "{\"name\":\"Manufacturer\",\"type\":\"string\",\"default\":\"Grundfos\"},"        \
             "{\"name\":\"Rated kW\",\"type\":\"float64\",\"default\":0.5},"                    \
             "{\"name\":\"Poles\",\"type\":\"int64\",\"default\":2},"                           \
             "{\"name\":\"Has VFD\",\"type\":\"bool\",\"default\":true}"
#define PUMP(n, extra) "{\"name\":\"" n "\",\"unit_id\":1,\"type\":\"Pump\"" extra "}"
    TEST_ASSERT_TRUE_MESSAGE(
        parse(PDOC(FOUR, "{\"name\":\"M\",\"unit_id\":9,\"type\":\"Meter\"},"
                         PUMP("P1", ",\"params\":{\"Rated kW\":7.5,\"Has VFD\":false,"
                                    "\"Manufacturer\":\"KSB\",\"Poles\":-4}") ","
                         PUMP("P2", ) ","
                         PUMP("P3", ",\"params\":{\"Poles\":6}"))),
        err.msg);
    /* the parameters of a type are at the index of the type in device_types */
    TEST_ASSERT_EQUAL_UINT8(0, cfg.types[0].param_count);
    const gw_devtype_cfg_t *ty = &cfg.types[cfg.devices[1].type_index];
    TEST_ASSERT_EQUAL_UINT8(4, ty->param_count);
    TEST_ASSERT_EQUAL_STRING("Manufacturer", ty->params[0].name);
    TEST_ASSERT_EQUAL(GW_PARAM_STRING, ty->params[0].type);
    TEST_ASSERT_EQUAL_STRING("Grundfos", ty->params[0].def.str);
    TEST_ASSERT_EQUAL_STRING("Rated kW", ty->params[1].name);   /* a space is permitted */
    TEST_ASSERT_EQUAL(GW_PARAM_FLOAT64, ty->params[1].type);
    TEST_ASSERT_EQUAL_DOUBLE(0.5, ty->params[1].def.f64);
    TEST_ASSERT_EQUAL(GW_PARAM_INT64, ty->params[2].type);
    TEST_ASSERT_EQUAL_INT64(2, ty->params[2].def.i64);
    TEST_ASSERT_EQUAL(GW_PARAM_BOOL, ty->params[3].type);
    TEST_ASSERT_TRUE(ty->params[3].def.b);
    /* P1 gives each value */
    TEST_ASSERT_EQUAL_STRING("KSB", cfg.dev_params[1][0].str);
    TEST_ASSERT_EQUAL_DOUBLE(7.5, cfg.dev_params[1][1].f64);
    TEST_ASSERT_EQUAL_INT64(-4, cfg.dev_params[1][2].i64);
    TEST_ASSERT_FALSE(cfg.dev_params[1][3].b);
    /* P2 gives none: the value in effect is the default of the type */
    TEST_ASSERT_EQUAL_STRING("Grundfos", cfg.dev_params[2][0].str);
    TEST_ASSERT_EQUAL_DOUBLE(0.5, cfg.dev_params[2][1].f64);
    TEST_ASSERT_EQUAL_INT64(2, cfg.dev_params[2][2].i64);
    TEST_ASSERT_TRUE(cfg.dev_params[2][3].b);
    /* P3 gives one */
    TEST_ASSERT_EQUAL_STRING("Grundfos", cfg.dev_params[3][0].str);
    TEST_ASSERT_EQUAL_INT64(6, cfg.dev_params[3][2].i64);

    /* no default: 0, false or "" */
    TEST_ASSERT_TRUE_MESSAGE(
        parse(PDOC("{\"name\":\"s\",\"type\":\"string\"},{\"name\":\"i\",\"type\":\"int64\"},"
                   "{\"name\":\"f\",\"type\":\"float64\"},{\"name\":\"b\",\"type\":\"bool\"}",
                   PUMP("P1", ))),
        err.msg);
    TEST_ASSERT_EQUAL_STRING("", cfg.types[1].params[0].def.str);
    TEST_ASSERT_EQUAL_INT64(0, cfg.types[1].params[1].def.i64);
    TEST_ASSERT_EQUAL_DOUBLE(0.0, cfg.types[1].params[2].def.f64);
    TEST_ASSERT_FALSE(cfg.types[1].params[3].def.b);
    /* a type without the key, and a type with an empty list: no parameters */
    TEST_ASSERT_TRUE_MESSAGE(parse(PDOC("", PUMP("P1", ))), err.msg);
    TEST_ASSERT_EQUAL_UINT8(0, cfg.types[1].param_count);
    TEST_ASSERT_TRUE_MESSAGE(parse(PDOC("", PUMP("P1", ",\"params\":{}"))), err.msg);
    /* the limits: 8 parameters, a name of 39 bytes, a text of 63 bytes, an integer of 2^53 */
#define P8 "{\"name\":\"a\",\"type\":\"bool\"},{\"name\":\"b\",\"type\":\"bool\"},"              \
           "{\"name\":\"c\",\"type\":\"bool\"},{\"name\":\"d\",\"type\":\"bool\"},"              \
           "{\"name\":\"e\",\"type\":\"bool\"},{\"name\":\"f\",\"type\":\"bool\"},"              \
           "{\"name\":\"g\",\"type\":\"bool\"},{\"name\":\"h\",\"type\":\"bool\"}"
    TEST_ASSERT_TRUE_MESSAGE(parse(PDOC(P8, PUMP("P1", ))), err.msg);
    TEST_ASSERT_EQUAL_UINT8(GW_MAX_TYPE_PARAMS, cfg.types[1].param_count);
    ASSERT_REJECTED(parse(PDOC(P8 ",{\"name\":\"i\",\"type\":\"bool\"}", PUMP("P1", ))),
                    "device_types[1].params: 9 parameters; the maximum is 8");
#define N39 "123456789012345678901234567890123456789"
#define S63 N39 "012345678901234567890123"
    TEST_ASSERT_TRUE_MESSAGE(
        parse(PDOC("{\"name\":\"" N39 "\",\"type\":\"string\",\"default\":\"" S63 "\"},"
                   "{\"name\":\"i\",\"type\":\"int64\",\"default\":-9007199254740992}",
                   PUMP("P1", ",\"params\":{\"" N39 "\":\"" S63 "\",\"i\":9007199254740992}"))),
        err.msg);
    TEST_ASSERT_EQUAL_STRING(S63, cfg.dev_params[0][0].str);
    TEST_ASSERT_EQUAL_INT64(-9007199254740992LL, cfg.types[1].params[1].def.i64);
    TEST_ASSERT_EQUAL_INT64(9007199254740992LL, cfg.dev_params[0][1].i64);
    ASSERT_REJECTED(parse(PDOC("{\"name\":\"" N39 "0\",\"type\":\"bool\"}", PUMP("P1", ))),
                    "device_types[1].params[0].name: string too long (40 characters, maximum 39)");
    ASSERT_REJECTED(parse(PDOC("{\"name\":\"s\",\"type\":\"string\",\"default\":\"" S63 "x\"}",
                               PUMP("P1", ))),
                    "device_types[1].params[0].default: string too long (64 characters, "
                    "maximum 63)");
    ASSERT_REJECTED(parse(PDOC("{\"name\":\"i\",\"type\":\"int64\",\"default\":9007199254740994}",
                               PUMP("P1", ))),
                    "device_types[1].params[0].default: value 9007199254740994 out of range");
    /* the list and its entries */
    ASSERT_REJECTED(parse("{\"mqtt\":{\"host\":\"b\"},\"sparkplug\":{\"group_id\":\"G\","
                          "\"edge_node_id\":\"E\"},\"device_types\":[{\"name\":\"T\",\"params\":{},"
                          "\"tags\":[{\"name\":\"v\",\"area\":\"input\",\"address\":0,"
                          "\"type\":\"uint16\"}]}]}"),
                    "device_types[0].params: expected an array");
    ASSERT_REJECTED(parse(PDOC("7", PUMP("P1", ))),
                    "device_types[1].params[0]: expected a JSON object");
    ASSERT_REJECTED(parse(PDOC("{\"type\":\"bool\"}", PUMP("P1", ))),
                    "device_types[1].params[0].name: missing required field");
    ASSERT_REJECTED(parse(PDOC("{\"name\":\"a\"}", PUMP("P1", ))),
                    "device_types[1].params[0].type: missing required field");
    ASSERT_REJECTED(parse(PDOC("{\"name\":\"a\",\"type\":\"int32\"}", PUMP("P1", ))),
                    "device_types[1].params[0].type:");
    ASSERT_REJECTED(parse(PDOC("{\"name\":\"a\",\"type\":\"bool\",\"units\":\"V\"}",
                               PUMP("P1", ))),
                    "device_types[1].params[0].units: unknown key");
    /* the names: the rules of the other names of the gateway */
    ASSERT_REJECTED(parse(PDOC("{\"name\":\"\",\"type\":\"bool\"}", PUMP("P1", ))),
                    "device_types[1].params[0].name: cannot be empty");
    ASSERT_REJECTED(parse(PDOC("{\"name\":\"a/b\",\"type\":\"bool\"}", PUMP("P1", ))),
                    "device_types[1].params[0].name: character not allowed '/'");
    ASSERT_REJECTED(parse(PDOC("{\"name\":\"a\\u0007\",\"type\":\"bool\"}", PUMP("P1", ))),
                    "device_types[1].params[0].name: character not allowed");
    ASSERT_REJECTED(parse(PDOC("{\"name\":\"a\",\"type\":\"bool\"},{\"name\":\"a\","
                               "\"type\":\"int64\"}", PUMP("P1", ))),
                    "device_types[1].params[1].name: duplicate parameter name 'a'");
    ASSERT_REJECTED(parse(PDOC("{\"name\":\"kW\",\"type\":\"bool\"},{\"name\":\"KW\","
                               "\"type\":\"bool\"}", PUMP("P1", ))),
                    "device_types[1].params[1].name: 'KW' differs only in case from params[0] "
                    "'kW'");
    /* a default of each type takes only its JSON type */
    ASSERT_REJECTED(parse(PDOC("{\"name\":\"a\",\"type\":\"string\",\"default\":7}",
                               PUMP("P1", ))),
                    "device_types[1].params[0].default: expected a string");
    ASSERT_REJECTED(parse(PDOC("{\"name\":\"a\",\"type\":\"string\",\"default\":\"\xff\"}",
                               PUMP("P1", ))),
                    "device_types[1].params[0].default: not valid UTF-8");
    ASSERT_REJECTED(parse(PDOC("{\"name\":\"a\",\"type\":\"int64\",\"default\":1.5}",
                               PUMP("P1", ))),
                    "device_types[1].params[0].default: expected an integer");
    ASSERT_REJECTED(parse(PDOC("{\"name\":\"a\",\"type\":\"int64\",\"default\":\"1\"}",
                               PUMP("P1", ))),
                    "device_types[1].params[0].default: expected an integer");
    ASSERT_REJECTED(parse(PDOC("{\"name\":\"a\",\"type\":\"float64\",\"default\":true}",
                               PUMP("P1", ))),
                    "device_types[1].params[0].default: expected a number");
    ASSERT_REJECTED(parse(PDOC("{\"name\":\"a\",\"type\":\"float64\",\"default\":1e999}",
                               PUMP("P1", ))),
                    "device_types[1].params[0].default: expected a number");
    ASSERT_REJECTED(parse(PDOC("{\"name\":\"a\",\"type\":\"bool\",\"default\":1}",
                               PUMP("P1", ))),
                    "device_types[1].params[0].default: expected true or false");
    ASSERT_REJECTED(parse(PDOC("{\"name\":\"a\",\"type\":\"bool\",\"default\":null}",
                               PUMP("P1", ))),
                    "device_types[1].params[0].default: expected true or false");
    /* the values of a device */
    ASSERT_REJECTED(parse(PDOC(FOUR, PUMP("P1", ",\"params\":[]"))),
                    "devices[0].params: expected a JSON object");
    ASSERT_REJECTED(parse(PDOC(FOUR, PUMP("P1", ",\"params\":{\"Model\":\"x\"}"))),
                    "devices[0].params.Model: the device type 'Pump' has no parameter with this "
                    "name");
    ASSERT_REJECTED(parse(PDOC(FOUR, PUMP("P1", ",\"params\":{\"rated kw\":1}"))),
                    "devices[0].params.rated kw: the device type 'Pump' has no parameter");
    ASSERT_REJECTED(parse(PDOC(FOUR, PUMP("P1", ",\"params\":{\"Poles\":2,\"Poles\":4}"))),
                    "devices[0].params.Poles: duplicate key");
    ASSERT_REJECTED(parse(PDOC(FOUR, PUMP("P1", ",\"params\":{\"Rated kW\":\"7.5\"}"))),
                    "devices[0].params.Rated kW: expected a number");
    ASSERT_REJECTED(parse(PDOC(FOUR, PUMP("P1", ",\"params\":{\"Poles\":2.5}"))),
                    "devices[0].params.Poles: expected an integer");
    ASSERT_REJECTED(parse(PDOC(FOUR, PUMP("P1", ",\"params\":{\"Has VFD\":\"yes\"}"))),
                    "devices[0].params.Has VFD: expected true or false");
    ASSERT_REJECTED(parse(PDOC(FOUR, PUMP("P1", ",\"params\":{\"Manufacturer\":null}"))),
                    "devices[0].params.Manufacturer: expected a string");
    ASSERT_REJECTED(parse(PDOC(FOUR, PUMP("P1", ",\"params\":{\"Manufacturer\":\"" S63 "x\"}"))),
                    "devices[0].params.Manufacturer: string too long (64 characters, maximum 63)");
    /* a device of a type without this parameter, and a device without a type */
    ASSERT_REJECTED(parse(PDOC(FOUR, "{\"name\":\"M\",\"unit_id\":9,\"type\":\"Meter\","
                                     "\"params\":{\"Poles\":2}}")),
                    "devices[0].params.Poles: the device type 'Meter' has no parameter");
    ASSERT_REJECTED(parse(PDOC(FOUR, "{\"name\":\"X\",\"unit_id\":9,\"params\":{},\"tags\":["
                                     "{\"name\":\"v\",\"area\":\"input\",\"address\":0,"
                                     "\"type\":\"uint16\"}]}")),
                    "devices[0].params: not permitted without type");
#undef PDOC
#undef FOUR
#undef PUMP
#undef P8
#undef N39
#undef S63
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_spec_example);
    RUN_TEST(test_embedded_default_is_valid);
    RUN_TEST(test_defaults_and_static_ip);
    RUN_TEST(test_wifi_section);
    RUN_TEST(test_ipv6_literals);
    RUN_TEST(test_ipv6_section);
    RUN_TEST(test_syslog_section);
    RUN_TEST(test_gateway_section);
    RUN_TEST(test_tls_section);
    RUN_TEST(test_tls_client_certificate);
    RUN_TEST(test_backup_brokers);
    RUN_TEST(test_mqtt_protocol);
    RUN_TEST(test_store_forward_key);
    RUN_TEST(test_web_section);
    RUN_TEST(test_web_https);
    RUN_TEST(test_hostname);
    RUN_TEST(test_error_fields);
    RUN_TEST(test_schema_rules);
    RUN_TEST(test_mb6_tags);
    RUN_TEST(test_bit_field);
    RUN_TEST(test_eng_range);
    RUN_TEST(test_write_limits);
    RUN_TEST(test_bytes_tags);
    RUN_TEST(test_device_types);
    RUN_TEST(test_device_types_total);
    RUN_TEST(test_type_params);
    RUN_TEST(test_utf8_sequences);
    RUN_TEST(test_sparkplug_names);
    RUN_TEST(test_device_prefix);
    RUN_TEST(test_mdns_instance);
    RUN_TEST(test_lint_name_rules);
    RUN_TEST(test_lint_umh_preset);
    RUN_TEST(test_lint_unit_ids);
    RUN_TEST(test_device_block_reads);
    RUN_TEST(test_device_enabled);
    RUN_TEST(test_scan_classes);
    RUN_TEST(test_modbus_tcp_section);
    RUN_TEST(test_modbus_tcp_local_unit);
    RUN_TEST(test_ntp_servers);
    RUN_TEST(test_ota_section);
    RUN_TEST(test_local_io_section);
    RUN_TEST(test_local_io_channels);
    RUN_TEST(test_section_errors);
    RUN_TEST(test_limits);
    RUN_TEST(test_syntax_errors_give_line_and_column);
    RUN_TEST(test_semantic_errors_give_json_path);
    RUN_TEST(test_duplicate_keys_rejected);
    RUN_TEST(test_spec_maximum_document);
    RUN_TEST(test_allocator_and_out_of_memory);
    return UNITY_END();
}
