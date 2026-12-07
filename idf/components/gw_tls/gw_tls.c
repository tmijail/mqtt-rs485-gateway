/*
 * Issue #441 (stage 1 of #413): the check of the TLS key exchange groups at each boot.
 *
 * gw_core/gw_tlsgroups.c has the lists (pure C, host-tested); this adapter gives them the list of
 * the mbedTLS build. main calls gw_tls_check_groups() once, before the mode is known: the MQTT
 * and OTA clients use the client list also when the web server does not start (normal mode with
 * web.enabled false), and the web server uses the server list in each mode.
 */
#include "gw_tls.h"

#include "esp_log.h"
#include "gw_tlsgroups.h"
#include "mbedtls/ssl.h"
#include "sdkconfig.h"

static const char *TAG = "tls";

#if !CONFIG_MBEDTLS_ECP_DP_SECP384R1_ENABLED || !CONFIG_MBEDTLS_SSL_PROTO_TLS1_3
#error "issue #441: the key exchange groups need P-384 and TLS 1.3 (GW_SDKCONFIG_REQUIRED)"
#endif

/* gw_tlsgroups.h has the IANA values without mbedTLS (host tests): the same as mbedTLS here */
_Static_assert(GW_TLS_GROUP_SECP256R1 == MBEDTLS_SSL_IANA_TLS_GROUP_SECP256R1, "#441 P-256");
_Static_assert(GW_TLS_GROUP_SECP384R1 == MBEDTLS_SSL_IANA_TLS_GROUP_SECP384R1, "#441 P-384");
_Static_assert(GW_TLS_GROUP_SECP521R1 == MBEDTLS_SSL_IANA_TLS_GROUP_SECP521R1, "#441 P-521");
_Static_assert(GW_TLS_GROUP_BP256R1 == MBEDTLS_SSL_IANA_TLS_GROUP_BP256R1, "#441 BP256");
_Static_assert(GW_TLS_GROUP_BP384R1 == MBEDTLS_SSL_IANA_TLS_GROUP_BP384R1, "#441 BP384");
_Static_assert(GW_TLS_GROUP_BP512R1 == MBEDTLS_SSL_IANA_TLS_GROUP_BP512R1, "#441 BP512");
_Static_assert(GW_TLS_GROUP_X25519 == MBEDTLS_SSL_IANA_TLS_GROUP_X25519, "#441 X25519");
_Static_assert(GW_TLS_GROUP_X448 == MBEDTLS_SSL_IANA_TLS_GROUP_X448, "#441 X448");
_Static_assert(GW_TLS_GROUP_FFDHE2048 == MBEDTLS_SSL_IANA_TLS_GROUP_FFDHE2048, "#441 FFDHE2048");
_Static_assert(GW_TLS_GROUP_FFDHE3072 == MBEDTLS_SSL_IANA_TLS_GROUP_FFDHE3072, "#441 FFDHE3072");
_Static_assert(GW_TLS_GROUP_FFDHE4096 == MBEDTLS_SSL_IANA_TLS_GROUP_FFDHE4096, "#441 FFDHE4096");
_Static_assert(GW_TLS_GROUP_FFDHE6144 == MBEDTLS_SSL_IANA_TLS_GROUP_FFDHE6144, "#441 FFDHE6144");
_Static_assert(GW_TLS_GROUP_FFDHE8192 == MBEDTLS_SSL_IANA_TLS_GROUP_FFDHE8192, "#441 FFDHE8192");
_Static_assert(GW_TLS_GROUP_NONE == MBEDTLS_SSL_IANA_TLS_GROUP_NONE, "#441 terminator");

void gw_tls_check_groups(void)
{
    char why[96];
    if (!gw_tls_groups_check(mbedtls_ssl_get_supported_group_list(), why, sizeof(why))) {
        /* the build changed the groups of mbedTLS: the lists of gw_tlsgroups.c need a review */
        ESP_LOGE(TAG, "the key exchange groups of the build differ from the lists of issue #441: %s",
                 why);
    }
}
