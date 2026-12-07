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

#include "gw_tlsgroups.h"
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
 * E2E scenario tls shows X25519 at the server. The check of the lists against the mbedTLS build is
 * in gw_tls.c (each boot, also without the web server).
 */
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
