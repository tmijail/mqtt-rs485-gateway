/* Issue #441 (stage 1 of #413): the key exchange groups of the TLS clients and the HTTPS server. */
#include <string.h>

#include "gw_tlsgroups.h"
#include "unity.h"

void setUp(void) {}
void tearDown(void) {}

/* ssl_preset_default_groups[] of Mbed TLS 4.1.0 in ESP-IDF v6.1 with sdkconfig.defaults: the
 * ClientHello of the MQTT and OTA clients on the board before #441 (#413, 2026-12-06). */
static const uint16_t default_groups[] = {
    GW_TLS_GROUP_X25519,    GW_TLS_GROUP_SECP256R1, GW_TLS_GROUP_SECP384R1,
    GW_TLS_GROUP_X448,      GW_TLS_GROUP_SECP521R1, GW_TLS_GROUP_BP256R1,
    GW_TLS_GROUP_BP384R1,   GW_TLS_GROUP_BP512R1,   GW_TLS_GROUP_FFDHE2048,
    GW_TLS_GROUP_FFDHE3072, GW_TLS_GROUP_FFDHE4096, GW_TLS_GROUP_FFDHE6144,
    GW_TLS_GROUP_FFDHE8192, GW_TLS_GROUP_NONE,
};

static size_t len(const uint16_t *l)
{
    size_t n = 0;
    while (l[n] != GW_TLS_GROUP_NONE) {
        n++;
    }
    return n;
}

static bool has(const uint16_t *l, uint16_t g)
{
    for (; *l != GW_TLS_GROUP_NONE; l++) {
        if (*l == g) {
            return true;
        }
    }
    return false;
}

/* The values are the IANA code points, which the firmware gives to mbedtls_ssl_conf_groups(). */
static void test_iana_values(void)
{
    TEST_ASSERT_EQUAL_HEX16(0x0017, GW_TLS_GROUP_SECP256R1);
    TEST_ASSERT_EQUAL_HEX16(0x0018, GW_TLS_GROUP_SECP384R1);
    TEST_ASSERT_EQUAL_HEX16(0x0019, GW_TLS_GROUP_SECP521R1);
    TEST_ASSERT_EQUAL_HEX16(0x001D, GW_TLS_GROUP_X25519);
    TEST_ASSERT_EQUAL_HEX16(0x001E, GW_TLS_GROUP_X448);
    TEST_ASSERT_EQUAL_HEX16(0x001A, GW_TLS_GROUP_BP256R1);   /* RFC 7027, as mbedTLS sends it */
    TEST_ASSERT_EQUAL_HEX16(0x001C, GW_TLS_GROUP_BP512R1);
    TEST_ASSERT_EQUAL_HEX16(0x0100, GW_TLS_GROUP_FFDHE2048);
    TEST_ASSERT_EQUAL_STRING("secp384r1", gw_tls_group_name(GW_TLS_GROUP_SECP384R1));
    TEST_ASSERT_EQUAL_STRING("x25519", gw_tls_group_name(GW_TLS_GROUP_X25519));
    TEST_ASSERT_EQUAL_STRING("?", gw_tls_group_name(0x11EC));   /* X25519MLKEM768: not here */
}

/* The clients: P-384 first, each group of the default list, no other group, no duplicate. Only
 * the order changes: the rest keeps the default order. */
static void test_client_list(void)
{
    TEST_ASSERT_EQUAL_size_t(GW_TLS_CLIENT_GROUPS, len(gw_tls_client_groups));
    TEST_ASSERT_EQUAL_size_t(len(default_groups), len(gw_tls_client_groups));
    TEST_ASSERT_EQUAL_HEX16(GW_TLS_GROUP_SECP384R1, gw_tls_client_groups[0]);
    for (size_t i = 0; i < GW_TLS_CLIENT_GROUPS; i++) {
        TEST_ASSERT_TRUE_MESSAGE(has(default_groups, gw_tls_client_groups[i]), "not a default group");
        TEST_ASSERT_TRUE_MESSAGE(has(gw_tls_client_groups, default_groups[i]), "a group is missing");
        for (size_t j = 0; j < i; j++) {
            TEST_ASSERT_NOT_EQUAL_MESSAGE(gw_tls_client_groups[j], gw_tls_client_groups[i],
                                          "duplicate group");
        }
    }
    /* after P-384: the default order */
    size_t k = 1;
    for (size_t i = 0; i < GW_TLS_CLIENT_GROUPS; i++) {
        if (default_groups[i] == GW_TLS_GROUP_SECP384R1) {
            continue;
        }
        TEST_ASSERT_EQUAL_HEX16(default_groups[i], gw_tls_client_groups[k++]);
    }
}

/* The HTTPS server: the client list without X25519 and P-256 (2026-12-06), P-384 first. */
static void test_server_list(void)
{
    TEST_ASSERT_EQUAL_size_t(GW_TLS_SERVER_GROUPS, len(gw_tls_server_groups));
    TEST_ASSERT_EQUAL_HEX16(GW_TLS_GROUP_SECP384R1, gw_tls_server_groups[0]);
    TEST_ASSERT_FALSE(has(gw_tls_server_groups, GW_TLS_GROUP_X25519));
    TEST_ASSERT_FALSE(has(gw_tls_server_groups, GW_TLS_GROUP_SECP256R1));
    TEST_ASSERT_EQUAL_size_t(GW_TLS_CLIENT_GROUPS - 2u, GW_TLS_SERVER_GROUPS);
    size_t k = 0;
    for (size_t i = 0; i < GW_TLS_CLIENT_GROUPS; i++) {
        uint16_t g = gw_tls_client_groups[i];
        if (g != GW_TLS_GROUP_X25519 && g != GW_TLS_GROUP_SECP256R1) {
            TEST_ASSERT_EQUAL_HEX16(g, gw_tls_server_groups[k++]);
        }
    }
}

/* The boot check against the list of the build: the same set passes, in another order too. */
static void test_check_build(void)
{
    char why[96];
    TEST_ASSERT_TRUE(gw_tls_groups_check(default_groups, why, sizeof(why)));
    TEST_ASSERT_EQUAL_STRING("", why);
    TEST_ASSERT_TRUE(gw_tls_groups_check(gw_tls_client_groups, why, sizeof(why)));

    /* a build without ffdhe8192: the client list has a group that the build does not have */
    uint16_t fewer[16];
    memcpy(fewer, default_groups, sizeof(default_groups));
    fewer[12] = GW_TLS_GROUP_NONE;
    TEST_ASSERT_FALSE(gw_tls_groups_check(fewer, why, sizeof(why)));
    TEST_ASSERT_NOT_NULL(strstr(why, "ffdhe8192"));

    /* a build with a group that the lists do not have (X25519MLKEM768) */
    uint16_t more[16];
    memcpy(more, default_groups, sizeof(default_groups));
    more[13] = 0x11EC;
    more[14] = GW_TLS_GROUP_NONE;
    TEST_ASSERT_FALSE(gw_tls_groups_check(more, why, sizeof(why)));
    TEST_ASSERT_NOT_NULL(strstr(why, "0x11ec"));

    TEST_ASSERT_FALSE(gw_tls_groups_check(NULL, why, sizeof(why)));
    TEST_ASSERT_FALSE(gw_tls_groups_check(more, NULL, 64));   /* no text: no write */
    TEST_ASSERT_TRUE(gw_tls_groups_check(default_groups, NULL, 64));
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_iana_values);
    RUN_TEST(test_client_list);
    RUN_TEST(test_server_list);
    RUN_TEST(test_check_build);
    return UNITY_END();
}
