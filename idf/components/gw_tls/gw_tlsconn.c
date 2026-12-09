/*
 * Issue #445 (refs #413): the last TLS handshake of each connection (gw_tls.h). The card "Security
 * of the connections" of the web UI and the shell command `status` read it.
 *
 * Decision of the product owner (2026-12-09, option A of #445): Mbed TLS 4.1 gives the key
 * exchange group of a connection by no public function, and esp-mqtt and esp_http_client give no
 * public path to the mbedtls_ssl_context of their connection. So two linker wraps (--wrap in
 * CMakeLists.txt) call public functions only, and no internal header of Mbed TLS:
 *
 *  - __wrap_mbedtls_ssl_handshake: esp-tls calls mbedtls_ssl_handshake() for each client
 *    connection and each server session. After a successful handshake, the wrapper reads
 *    mbedtls_ssl_get_version_number() and mbedtls_ssl_get_peer_cert().
 *  - __wrap_psa_raw_key_agreement: Mbed TLS computes the shared secret of each (EC)DHE key
 *    agreement with this PSA function (ssl_tls13_keys.c, ssl_tls12_client.c, ssl_tls12_server.c).
 *    The attributes of the private key (psa_get_key_attributes()) give the family and the size of
 *    the ephemeral key, thus the group. The wrapper records only inside a handshake of a task of a
 *    connection: another caller of the function changes nothing.
 *
 * The task identifies the connection: gw_tls_conn_begin() binds the calling task to a connection
 * (the crt_bundle_attach hooks of gw_edge.c and gw_fw.c, the server configuration of gw_webtls.c)
 * and clears its record. A record has values only after a successful handshake, so a cell never
 * shows a value of an earlier connection. With a HelloRetryRequest, the last key agreement of the
 * handshake gives the group. A handshake without a key agreement (a TLS 1.2 resumption) has
 * kx false.
 *
 * Re-examine the two wraps at each update of ESP-IDF or Mbed TLS (the checks below stop the
 * build): a later Mbed TLS can compute the secret with another function, and the group is then
 * not known (never wrong). The E2E scenarios tls and ota-fw1-ncmd compare the group of
 * /api/status with the group at the other end of the connection.
 */
#include <string.h>

#include "esp_idf_version.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "gw_tls.h"
#include "mbedtls/build_info.h"
#include "mbedtls/pk.h"
#include "mbedtls/ssl.h"
#include "psa/crypto.h"
#include "sdkconfig.h"

#if MBEDTLS_VERSION_NUMBER != 0x04010000 || ESP_IDF_VERSION != ESP_IDF_VERSION_VAL(6, 1, 0)
#error "issue #445: the wraps of gw_tlsconn.c are examined with ESP-IDF 6.1.0 (Mbed TLS 4.1.0) only: " \
       "make sure that esp-tls still calls mbedtls_ssl_handshake() and that Mbed TLS still computes " \
       "each key agreement with psa_raw_key_agreement(), then change this check"
#endif
#if !CONFIG_MBEDTLS_SSL_KEEP_PEER_CERTIFICATE || CONFIG_MBEDTLS_DYNAMIC_FREE_PEER_CERT
#error "issue #445: mbedtls_ssl_get_peer_cert() needs the peer certificate after the handshake"
#endif

/* the handshake of each connection: its task, and the last key agreement in it */
typedef struct {
    TaskHandle_t task;   /* NULL: no task yet */
    bool in;             /* inside __real_mbedtls_ssl_handshake() */
    bool kx;
    gw_tlskey_kind_t kind;
    uint16_t bits;
} hs_t;

static portMUX_TYPE s_mux = portMUX_INITIALIZER_UNLOCKED;
static hs_t s_hs[GW_TLS_CONN_COUNT];
static gw_tls_last_t s_last[GW_TLS_CONN_COUNT];

static gw_tlskey_kind_t kind_of(psa_key_type_t t)
{
    if (PSA_KEY_TYPE_IS_RSA(t)) {
        return GW_TLSKEY_RSA;
    }
    if (PSA_KEY_TYPE_IS_DH(t)) {
        return PSA_KEY_TYPE_DH_GET_FAMILY(t) == PSA_DH_FAMILY_RFC7919 ? GW_TLSKEY_FFDH
                                                                      : GW_TLSKEY_OTHER;
    }
    if (!PSA_KEY_TYPE_IS_ECC(t)) {
        return GW_TLSKEY_OTHER;
    }
    switch (PSA_KEY_TYPE_ECC_GET_FAMILY(t)) {
    case PSA_ECC_FAMILY_SECP_R1:
        return GW_TLSKEY_EC_SECP_R1;
    case PSA_ECC_FAMILY_BRAINPOOL_P_R1:
        return GW_TLSKEY_EC_BRAINPOOL;
    case PSA_ECC_FAMILY_TWISTED_EDWARDS:
        return GW_TLSKEY_EC_EDWARDS;
    case PSA_ECC_FAMILY_MONTGOMERY:
        return GW_TLSKEY_EC_MONTGOMERY;
    default:
        return GW_TLSKEY_EC_OTHER;
    }
}

void gw_tls_cert_info(const mbedtls_x509_crt *crt, gw_tlscert_t *out)
{
    memset(out, 0, sizeof(*out));
    gw_tlskey_kind_t k = kind_of(mbedtls_pk_get_key_type(&crt->pk));
    unsigned bits = (unsigned)mbedtls_pk_get_bitlen(&crt->pk);
    gw_tlsinfo_key(k, bits, out->key, sizeof(out->key));
    out->key_256 = gw_tlsinfo_key_256(k, bits);
    gw_tlsinfo_sig(crt->sig_oid.p, crt->sig_oid.len, out->sig, sizeof(out->sig));
    out->self_signed = crt->issuer_raw.len == crt->subject_raw.len &&
                       memcmp(crt->issuer_raw.p, crt->subject_raw.p, crt->subject_raw.len) == 0;
}

void gw_tls_conn_begin(gw_tls_conn_t conn)
{
    TaskHandle_t me = xTaskGetCurrentTaskHandle();
    portENTER_CRITICAL(&s_mux);
    for (int i = 0; i < GW_TLS_CONN_COUNT; i++) {
        if (i != (int)conn && s_hs[i].task == me) {
            s_hs[i].task = NULL;   /* one connection for each task */
        }
    }
    s_hs[conn] = (hs_t){.task = me};
    memset(&s_last[conn], 0, sizeof(s_last[conn]));
    portEXIT_CRITICAL(&s_mux);
}

/* the connection of the calling task, or -1 */
static int conn_of_task(void)
{
    TaskHandle_t me = xTaskGetCurrentTaskHandle();
    int c = -1;
    portENTER_CRITICAL(&s_mux);
    for (int i = 0; i < GW_TLS_CONN_COUNT; i++) {
        if (s_hs[i].task == me) {
            c = i;
        }
    }
    portEXIT_CRITICAL(&s_mux);
    return c;
}

int __real_mbedtls_ssl_handshake(mbedtls_ssl_context *ssl);
int __wrap_mbedtls_ssl_handshake(mbedtls_ssl_context *ssl);
int __wrap_mbedtls_ssl_handshake(mbedtls_ssl_context *ssl)
{
    int c = conn_of_task();
    bool done = false;
    if (c >= 0) {
        portENTER_CRITICAL(&s_mux);
        done = s_last[c].done;
        s_hs[c].in = !done;
        portEXIT_CRITICAL(&s_mux);
    }
    if (c < 0 || done) {
        /* not a connection, or a call after its handshake: Mbed TLS calls the function again
         * for a post-handshake message, for example a NewSessionTicket of TLS 1.3 (ssl_msg.c).
         * The record stays: a new connection clears it in gw_tls_conn_begin() */
        return __real_mbedtls_ssl_handshake(ssl);
    }
    /* a new handshake, or the next step of a handshake that waits for data (WANT_READ) */
    int r = __real_mbedtls_ssl_handshake(ssl);
    gw_tls_last_t l = {0};
    bool ok = r == 0;
    if (ok) {
        l.done = true;
        l.version = (uint16_t)mbedtls_ssl_get_version_number(ssl);
        const mbedtls_x509_crt *peer = mbedtls_ssl_get_peer_cert(ssl);
        if (c != GW_TLS_CONN_WEB && peer != NULL) {
            gw_tls_cert_info(peer, &l.cert);   /* the first certificate: the server */
            l.cert_known = true;
        }
    }
    portENTER_CRITICAL(&s_mux);
    s_hs[c].in = false;
    if (ok) {
        l.kx = s_hs[c].kx;
        l.kx_kind = s_hs[c].kind;
        l.kx_bits = s_hs[c].bits;
        s_last[c] = l;
    }
    if (r != MBEDTLS_ERR_SSL_WANT_READ && r != MBEDTLS_ERR_SSL_WANT_WRITE) {
        s_hs[c].kx = false;   /* the next handshake of the task starts without a key agreement */
    }
    portEXIT_CRITICAL(&s_mux);
    return r;
}

psa_status_t __real_psa_raw_key_agreement(psa_algorithm_t alg, mbedtls_svc_key_id_t private_key,
                                          const uint8_t *peer_key, size_t peer_key_length,
                                          uint8_t *output, size_t output_size,
                                          size_t *output_length);
psa_status_t __wrap_psa_raw_key_agreement(psa_algorithm_t alg, mbedtls_svc_key_id_t private_key,
                                          const uint8_t *peer_key, size_t peer_key_length,
                                          uint8_t *output, size_t output_size,
                                          size_t *output_length);
psa_status_t __wrap_psa_raw_key_agreement(psa_algorithm_t alg, mbedtls_svc_key_id_t private_key,
                                          const uint8_t *peer_key, size_t peer_key_length,
                                          uint8_t *output, size_t output_size,
                                          size_t *output_length)
{
    psa_status_t st = __real_psa_raw_key_agreement(alg, private_key, peer_key, peer_key_length,
                                                   output, output_size, output_length);
    int c = conn_of_task();
    if (st != PSA_SUCCESS || c < 0 || !s_hs[c].in) {
        return st;   /* not in a handshake of a connection */
    }
    psa_key_attributes_t a = PSA_KEY_ATTRIBUTES_INIT;
    bool known = psa_get_key_attributes(private_key, &a) == PSA_SUCCESS;
    gw_tlskey_kind_t k = known ? kind_of(psa_get_key_type(&a)) : GW_TLSKEY_OTHER;
    uint16_t bits = known ? (uint16_t)psa_get_key_bits(&a) : 0;
    psa_reset_key_attributes(&a);
    portENTER_CRITICAL(&s_mux);
    s_hs[c].kx = true;   /* the last key agreement of the handshake (after a HelloRetryRequest) */
    s_hs[c].kind = k;
    s_hs[c].bits = bits;
    portEXIT_CRITICAL(&s_mux);
    return st;
}

void gw_tls_get_last(gw_tls_conn_t conn, gw_tls_last_t *out)
{
    portENTER_CRITICAL(&s_mux);
    *out = s_last[conn];
    portEXIT_CRITICAL(&s_mux);
}

bool gw_tls_last_group(const gw_tls_last_t *l, char *out, size_t cap, bool *is_256)
{
    *is_256 = false;
    if (!l->done || !l->kx || !gw_tlsinfo_group(l->kx_kind, l->kx_bits, out, cap)) {
        if (cap > 0) {
            out[0] = '\0';
        }
        return false;
    }
    *is_256 = gw_tlsinfo_key_256(l->kx_kind, l->kx_bits);
    return true;
}
