/*
 * Issue #291: TLS 1.2 clients of the HTTPS server with the dynamic TLS buffers of ESP-IDF
 * (CONFIG_MBEDTLS_DYNAMIC_BUFFER, #80).
 *
 * With TLS 1.2 and TLS 1.3 both on, the mbedTLS server reads each ClientHello in its TLS 1.3
 * code first. A ClientHello without TLS 1.3 in supported_versions goes to the TLS 1.2 code:
 * mbedTLS sets ssl->keep_current_message, and the TLS 1.2 state machine parses the same record
 * again from the RX buffer (ssl_tls13_process_client_hello, then ssl_parse_client_hello of
 * ssl_tls12_server.c). The dynamic-buffer layer of ESP-IDF v6.1
 * (components/mbedtls/port/dynamic/esp_ssl_srv.c, manage_resource) frees the RX buffer after
 * the CLIENT_HELLO step without a look at that flag (its client side, esp_ssl_cli.c, looks at
 * it). The ClientHello is lost, and the TLS 1.2 step then waits for a new record that never
 * comes: the client waits for the ServerHello. On the board, the server sent no byte until the
 * stall watchdog shut down the sessions ("Dynamic Impl: mbedtls_ssl_fetch_input error=76").
 *
 * The wrapper keeps the RX buffer while mbedTLS keeps a message in it. Only the dynamic-buffer
 * layer calls this function (--wrap in CMakeLists.txt). Its client side never calls it with the
 * flag set, so the wrapper changes nothing for the MQTT and OTA sessions. If a later ESP-IDF
 * looks at the flag itself, the wrapper has no effect; if it renames the function, the link
 * fails (no __real_ symbol).
 */
#include "sdkconfig.h"

#include "esp_log.h"
#include "gw_tlsgroups.h"
#include "gw_webtls.h"
#include "mbedtls/ssl.h"

#if CONFIG_MBEDTLS_DYNAMIC_BUFFER

int __real_esp_mbedtls_free_rx_buffer(mbedtls_ssl_context *ssl);
int __wrap_esp_mbedtls_free_rx_buffer(mbedtls_ssl_context *ssl);

int __wrap_esp_mbedtls_free_rx_buffer(mbedtls_ssl_context *ssl)
{
    if (ssl->MBEDTLS_PRIVATE(keep_current_message)) {
        return 0;   /* the next step parses this message again: the record stays */
    }
    return __real_esp_mbedtls_free_rx_buffer(ssl);
}
#endif

/*
 * Issue #441 (stage 1 of #413): the key exchange groups of the HTTPS server.
 *
 * The server has its own list, gw_tls_server_groups (gw_tlsgroups.h): P-384 first, without
 * X25519 and P-256 (decision of the product owner, 2026-12-06). In TLS 1.3 the mbedTLS server
 * takes the first key share of the client that is in its list (ssl_tls13_parse_key_shares_ext),
 * so the order alone is not sufficient: a browser sends an X25519 key share. Without X25519 and
 * P-256 in the list, such a client gets a HelloRetryRequest for the first group of its own list
 * that the server has (P-384 for the browsers). In TLS 1.2 the server uses the order of its list.
 *
 * esp_https_server (ESP-IDF v6.1) gives no hook with the mbedtls_ssl_config before the
 * handshake: its user_cb runs after the handshake, and cert_select_cb (mbedtls_ssl_conf_cert_cb)
 * runs after the key shares of the ClientHello were parsed. ESP-IDF already wraps
 * mbedtls_ssl_setup for its dynamic buffers, so this wrapper takes mbedtls_ssl_config_defaults
 * (--wrap in CMakeLists.txt), which esp-tls calls first for each server session. It changes only
 * a configuration of the server endpoint: the MQTT and OTA clients set their own list in their
 * crt_bundle_attach hooks (gw_edge.c, gw_fw.c). If a later ESP-IDF or mbedTLS renames the
 * function, the link fails (no __real_ symbol); if esp-tls sets the groups itself after it, the
 * E2E scenario tls shows X25519 at the server.
 */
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

int __real_mbedtls_ssl_config_defaults(mbedtls_ssl_config *conf, int endpoint, int transport,
                                       int preset);
int __wrap_mbedtls_ssl_config_defaults(mbedtls_ssl_config *conf, int endpoint, int transport,
                                       int preset);

int __wrap_mbedtls_ssl_config_defaults(mbedtls_ssl_config *conf, int endpoint, int transport,
                                       int preset)
{
    int r = __real_mbedtls_ssl_config_defaults(conf, endpoint, transport, preset);
    if (r == 0 && endpoint == MBEDTLS_SSL_IS_SERVER) {
        mbedtls_ssl_conf_groups(conf, gw_tls_server_groups);
    }
    return r;
}

void gw_webtls_check_groups(void)
{
    char why[96];
    if (!gw_tls_groups_check(mbedtls_ssl_get_supported_group_list(), why, sizeof(why))) {
        /* the build changed the groups of mbedTLS: the lists of gw_tlsgroups.c need a review */
        ESP_LOGE("gw_web", "TLS: the key exchange groups of the build differ from the lists of "
                           "issue #441: %s",
                 why);
    }
}
