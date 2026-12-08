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
#include "gw_webtls.h"
#include "mbedtls/ssl.h"

#if CONFIG_GW_WEB_TLS_TICKETS
#include "esp_log.h"
#include "gw_storage.h"
#include "gw_rng.h"
#include "mbedtls/ssl_ticket.h"
#include "ssl_misc.h"   /* mbedtls_ssl_handshake_params (mbedtls/library: an include dir of mbedtls) */
#endif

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

#if CONFIG_GW_WEB_TLS_TICKETS
/*
 * Issue #448 (refs #413): TLS 1.3 session resumption of the HTTPS server. Decision of the product
 * owner (2026-12-08, #448 and decision 10 of #413): on, with the choices below.
 *
 * All the choices are here, in one place:
 *  - Key exchange modes of TLS 1.3: the certificate handshake (ephemeral) and psk_dhe_ke
 *    (PSK_EPHEMERAL). A resumed handshake keeps its ECDHE key exchange, with the groups of
 *    gw_tls_server_groups, and so keeps forward secrecy. psk_ke (PSK without ECDHE) is off:
 *    it needs a decision of the product owner. The build also leaves psk_ke out
 *    (CONFIG_MBEDTLS_SSL_TLS1_3_KEXM_PSK=n, sdkconfig.defaults). No early data (0-RTT):
 *    CONFIG_MBEDTLS_SSL_EARLY_DATA stays off.
 *  - The ticket protection: the ticket module of Mbed TLS (ssl_ticket.c) with AES-256-GCM
 *    through PSA. Its two keys come from psa_generate_random(), which is esp_fill_random()
 *    (MBEDTLS_PSA_CRYPTO_EXTERNAL_RNG, gw_rng.h). The keys are in RAM only (the PSA key store,
 *    allocated through the allocator of gw_storage, so in the PSRAM). A restart makes all the
 *    tickets invalid: the client then does a full handshake.
 *  - The lifetime: CONFIG_GW_WEB_TLS_TICKET_LIFETIME_S. It is the lifetime of a ticket and of the
 *    active key. ssl_ticket.c makes a new key when the active key is older than that (time(), the
 *    wall clock), and keeps the earlier key for the tickets that it encrypted. The age of a
 *    ticket is examined with the monotonic clock (mbedtls_ms_time()).
 *  - TLS 1.2: no resumption. A TLS 1.2 resumption has no new key exchange, so it does not keep
 *    forward secrecy. ticket_write() refuses a TLS 1.2 session: the server then sends an empty
 *    NewSessionTicket (RFC 5077, 3.3), and the client does a full handshake the next time.
 *    No session cache (mbedtls_ssl_conf_session_cache) is set.
 *  - One NewSessionTicket for each full or resumed handshake
 *    (MBEDTLS_SSL_TLS1_3_DEFAULT_NEW_SESSION_TICKETS of ESP-IDF).
 *
 * gw_web_start() makes the context once (gw_webtls_tickets_init), before httpd_ssl_start and
 * after gw_net_start, when the radio is the source of the random values on the board (gw_rng.h).
 * Only the task of the HTTPS server then calls the wrapper below, so the context needs no lock.
 * If the setup fails, the server works without tickets, and the log gives one error. A key
 * rotation destroys one PSA key and imports a new one: the PSA key store frees and allocates
 * its memory (PSRAM) at run time, once for each lifetime. This is the only allocation after the
 * start, and it is in Mbed TLS.
 */
#define WEB_TICKET_ALG       PSA_ALG_GCM
#define WEB_TICKET_KEY_TYPE  PSA_KEY_TYPE_AES
#define WEB_TICKET_KEY_BITS  256
#define WEB_TLS13_KEX_MODES  (MBEDTLS_SSL_TLS1_3_KEY_EXCHANGE_MODE_EPHEMERAL | \
                              MBEDTLS_SSL_TLS1_3_KEY_EXCHANGE_MODE_PSK_EPHEMERAL)

#if defined(MBEDTLS_SSL_TLS1_3_KEY_EXCHANGE_MODE_PSK_ENABLED)
#error "Issue #448: psk_ke (TLS 1.3 PSK without ECDHE) needs a decision of the product owner"
#endif
#if defined(MBEDTLS_SSL_EARLY_DATA)
#error "Issue #448: no early data (0-RTT) on the HTTPS server"
#endif
#if CONFIG_ESP_TLS_SERVER_CERT_SELECT_HOOK || CONFIG_ESP_HTTPS_SERVER_CERT_SELECT_HOOK
/* esp-tls would set its own certificate callback after mbedtls_ssl_config_defaults, in place of
 * client_hello_cb: no refusal of a ticket in TLS 1.2, and no NewSessionTicket */
#error "Issue #448: client_hello_cb is the certificate callback of the HTTPS server"
#endif
#if CONFIG_ESP_TLS_SERVER_SESSION_TICKETS
/* esp-tls would set its own ticket callbacks after mbedtls_ssl_config_defaults, without the
 * refusal of TLS 1.2 (set_server_config of esp_tls_mbedtls.c) */
#error "Issue #448: the HTTPS server tickets are in gw_webtls.c, not in esp-tls"
#endif
#if !defined(MBEDTLS_SSL_TICKET_C) || !defined(MBEDTLS_SSL_SESSION_TICKETS) || \
    !defined(MBEDTLS_SSL_TLS1_3_KEY_EXCHANGE_MODE_PSK_EPHEMERAL_ENABLED)
#error "Issue #448: the tickets need MBEDTLS_SERVER_SSL_SESSION_TICKETS, \
MBEDTLS_CLIENT_SSL_SESSION_TICKETS and MBEDTLS_SSL_TLS1_3_KEXM_PSK_EPHEMERAL"
#endif

static const char *TAG = "web";
static mbedtls_ssl_ticket_context *s_ticket;   /* PSRAM, for the whole run */
static bool s_ticket_tried;
static bool s_ticket_broken;   /* a ticket write failed: no more tickets until the restart */

static int ticket_write(void *p_ticket, const mbedtls_ssl_session *session, unsigned char *start,
                        const unsigned char *end, size_t *tlen, uint32_t *lifetime)
{
    if (session->MBEDTLS_PRIVATE(tls_version) != MBEDTLS_SSL_VERSION_TLS1_3) {
        /* TLS 1.2: the caller sends an empty ticket, with this lifetime hint */
        *tlen = 0;
        *lifetime = 0;
        return MBEDTLS_ERR_SSL_FEATURE_UNAVAILABLE;
    }
    /* A failure here (for example no memory for the new key of a rotation) stops this handshake
     * after its Finished: the TLS 1.3 code has no empty ticket. Later handshakes then get no
     * ticket (ticket_count) and no resumption (ticket_parse), and work. ssl_ticket.c tries the
     * rotation again at each write and parse, and each try destroys a key: no more tries. */
    int r = mbedtls_ssl_ticket_write(p_ticket, session, start, end, tlen, lifetime);
    if (r != 0 && !s_ticket_broken) {
        s_ticket_broken = true;
        ESP_LOGE(TAG, "TLS session tickets off until the restart: mbedtls_ssl_ticket_write -0x%04x",
                 -r);
    }
    return r;
}

static int ticket_parse(void *p_ticket, mbedtls_ssl_session *session, unsigned char *buf,
                        size_t len)
{
    if (s_ticket_broken) {
        return MBEDTLS_ERR_SSL_SESSION_TICKET_EXPIRED;   /* a full handshake */
    }
    return mbedtls_ssl_ticket_parse(p_ticket, session, buf, len);
}

void gw_webtls_tickets_init(void)
{
    if (s_ticket_tried) {
        return;
    }
    s_ticket_tried = true;
    mbedtls_ssl_ticket_context *t = gw_storage_calloc(1, sizeof(*t));
    if (t == NULL) {
        ESP_LOGE(TAG, "TLS session tickets off: no memory for the context");
        return;
    }
    mbedtls_ssl_ticket_init(t);
    gw_rng_note("the keys of the TLS session tickets");   /* #267 */
    int r = mbedtls_ssl_ticket_setup(t, WEB_TICKET_ALG, WEB_TICKET_KEY_TYPE, WEB_TICKET_KEY_BITS,
                                     CONFIG_GW_WEB_TLS_TICKET_LIFETIME_S);
    if (r != 0) {
        ESP_LOGE(TAG, "TLS session tickets off: mbedtls_ssl_ticket_setup -0x%04x", -r);
        mbedtls_ssl_ticket_free(t);
        gw_storage_free(t);
        return;
    }
    ESP_LOGI(TAG, "TLS 1.3 session tickets on (psk_dhe_ke, AES-256-GCM, %d s)",
             CONFIG_GW_WEB_TLS_TICKET_LIFETIME_S);
    s_ticket = t;
}

/*
 * The count of NewSessionTicket messages of this handshake, set before Mbed TLS reads it:
 *  - the dynamic TLS buffers of ESP-IDF v6.1 replace mbedtls_ssl_setup (--wrap, port/dynamic/
 *    esp_ssl_tls.c). Their own copy of ssl_handshake_init does not copy new_session_tickets_count
 *    of the configuration into the handshake (library/ssl_tls.c does). The count stays 0, and the
 *    TLS 1.3 server sends no NewSessionTicket ("NewSessionTicket: all tickets have been sent" in
 *    the debug log of Mbed TLS). If a later ESP-IDF copies the count, this part has no effect;
 *  - after a failed ticket write (s_ticket_broken) the count is 0: no ticket.
 */
static void ticket_count(mbedtls_ssl_context *ssl)
{
    const mbedtls_ssl_config *conf = ssl->MBEDTLS_PRIVATE(conf);
    ssl->MBEDTLS_PRIVATE(handshake)->new_session_tickets_count =
        s_ticket_broken ? 0 : conf->MBEDTLS_PRIVATE(new_session_tickets_count);
}

/*
 * The certificate callback of the server configuration. Mbed TLS calls it for each ClientHello,
 * after the extensions are parsed and before their result is used (ssl_tls12_server.c:
 * ssl_parse_client_hello; ssl_tls13_server.c: ssl_tls13_postprocess_client_hello). It does not
 * select a certificate: esp-tls sets its own callback only with cert_select_cb, and gw_web sets
 * none. The handshake has no public accessors: ssl_misc.h.
 *
 * This is the one place where the version of a resumption is enforced. Each ticket of this key
 * holds a TLS 1.3 session (ticket_write), and the ticket parse does not know the version of the
 * handshake. The TLS 1.3 code examines the version of the session itself (ssl_tls13_server.c:
 * ssl_tls13_offered_psks_check_identity_match_ticket). The TLS 1.2 code does not
 * (ssl_parse_session_ticket_ext): with a TLS 1.3 ticket in the session_ticket extension it would
 * resume a TLS 1.2 handshake without a key exchange. At this point handshake->resume is set only
 * by an accepted ticket (there is no session cache), so the callback stops that handshake with a
 * handshake_failure alert. An invalid or expired ticket leaves resume at 0: a full handshake. A
 * normal client never sends a TLS 1.3 ticket in TLS 1.2.
 */
static int client_hello_cb(mbedtls_ssl_context *ssl)
{
    if (mbedtls_ssl_get_version_number(ssl) == MBEDTLS_SSL_VERSION_TLS1_2 &&
        ssl->MBEDTLS_PRIVATE(handshake)->resume) {
        /* the handshake step sends the pending alert (mbedtls_ssl_handle_pending_alert) */
        MBEDTLS_SSL_PEND_FATAL_ALERT(MBEDTLS_SSL_ALERT_MSG_HANDSHAKE_FAILURE,
                                     MBEDTLS_ERR_SSL_HANDSHAKE_FAILURE);
        return MBEDTLS_ERR_SSL_HANDSHAKE_FAILURE;
    }
    ticket_count(ssl);
    return 0;
}

static void server_tickets(mbedtls_ssl_config *conf)
{
    mbedtls_ssl_conf_tls13_key_exchange_modes(conf, WEB_TLS13_KEX_MODES);
    if (s_ticket != NULL) {
        mbedtls_ssl_conf_session_tickets_cb(conf, ticket_write, ticket_parse, s_ticket);
        mbedtls_ssl_conf_cert_cb(conf, client_hello_cb);
    }
}
#endif /* CONFIG_GW_WEB_TLS_TICKETS */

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
#if CONFIG_GW_WEB_TLS_TICKETS
        server_tickets(conf);   /* #448: esp-tls sets no ticket or certificate callback later */
#endif
    }
    return r;
}
