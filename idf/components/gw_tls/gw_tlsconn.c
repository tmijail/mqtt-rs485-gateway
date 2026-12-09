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
#if !CONFIG_MBEDTLS_SSL_KEEP_PEER_CERTIFICATE
#error "issue #445: mbedtls_ssl_get_peer_cert() needs the peer certificate after the handshake"
#endif

/* the task and the record of each connection (gw_tlsrec of gw_core: the rules of the record) */
static portMUX_TYPE s_mux = portMUX_INITIALIZER_UNLOCKED;
static TaskHandle_t s_task[GW_TLS_CONN_COUNT];
static gw_tlsrec_t s_rec[GW_TLS_CONN_COUNT];
static gw_tlscert_t s_cert[GW_TLS_CONN_WEB];   /* the server certificate of a client */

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

/* the record of @p conn cleared. Under s_mux */
static void clear_locked(gw_tls_conn_t conn)
{
    gw_tlsrec_begin(&s_rec[conn]);
    if (conn < GW_TLS_CONN_WEB) {
        memset(&s_cert[conn], 0, sizeof(s_cert[conn]));
    }
}

void gw_tls_conn_begin(gw_tls_conn_t conn)
{
    TaskHandle_t me = xTaskGetCurrentTaskHandle();
    portENTER_CRITICAL(&s_mux);
    for (int i = 0; i < GW_TLS_CONN_COUNT; i++) {
        if (s_task[i] == me) {
            s_task[i] = NULL;   /* one connection for each task */
        }
    }
    s_task[conn] = me;
    clear_locked(conn);
    portEXIT_CRITICAL(&s_mux);
}

void gw_tls_conn_end(gw_tls_conn_t conn)
{
    TaskHandle_t me = xTaskGetCurrentTaskHandle();
    portENTER_CRITICAL(&s_mux);
    if (s_task[conn] == me) {
        s_task[conn] = NULL;   /* the record stays: the card gives the last download */
    }
    portEXIT_CRITICAL(&s_mux);
}

void gw_tls_conn_reset(gw_tls_conn_t conn)
{
    portENTER_CRITICAL(&s_mux);
    clear_locked(conn);
    portEXIT_CRITICAL(&s_mux);
}

/* the connection of the calling task, or -1. Under s_mux */
static int conn_of_task_locked(void)
{
    TaskHandle_t me = xTaskGetCurrentTaskHandle();
    for (int i = 0; i < GW_TLS_CONN_COUNT; i++) {
        if (s_task[i] == me) {
            return i;
        }
    }
    return -1;
}

/* the end of a call of the handshake of connection @p c with the result @p r. Not inlined: its
 * frame (a certificate) is not on the stack during the handshake, the deepest path of the task */
static __attribute__((noinline)) void hs_leave(int c, mbedtls_ssl_context *ssl, int r)
{
    gw_tlscert_t cert = {0};
    const mbedtls_x509_crt *peer = r == 0 ? mbedtls_ssl_get_peer_cert(ssl) : NULL;
    if (peer != NULL) {
        gw_tls_cert_info(peer, &cert);   /* a client: the first certificate of the server */
    }
    gw_tlsrec_result_t res = r == 0 ? GW_TLSREC_OK
                             : r == MBEDTLS_ERR_SSL_WANT_READ || r == MBEDTLS_ERR_SSL_WANT_WRITE
                                 ? GW_TLSREC_AGAIN
                                 : GW_TLSREC_FAILED;
    uint16_t version = r == 0 ? (uint16_t)mbedtls_ssl_get_version_number(ssl) : 0;
    portENTER_CRITICAL(&s_mux);
    gw_tlsrec_leave(&s_rec[c], res, version);
    if (r == 0 && c < GW_TLS_CONN_WEB) {
        s_cert[c] = cert;
    }
    portEXIT_CRITICAL(&s_mux);
}

int __real_mbedtls_ssl_handshake(mbedtls_ssl_context *ssl);
int __wrap_mbedtls_ssl_handshake(mbedtls_ssl_context *ssl);
int __wrap_mbedtls_ssl_handshake(mbedtls_ssl_context *ssl)
{
    portENTER_CRITICAL(&s_mux);
    int c = conn_of_task_locked();
    /* false also for a call after the handshake, for a post-handshake message (a NewSessionTicket
     * of TLS 1.3, ssl_msg.c): the record stays until gw_tls_conn_begin() */
    bool track = c >= 0 && gw_tlsrec_enter(&s_rec[c]);
    portEXIT_CRITICAL(&s_mux);
    int r = __real_mbedtls_ssl_handshake(ssl);
    if (track) {
        hs_leave(c, ssl, r);
    }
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
    portENTER_CRITICAL(&s_mux);
    int c = conn_of_task_locked();
    bool in = c >= 0 && s_rec[c].in;
    portEXIT_CRITICAL(&s_mux);
    if (st != PSA_SUCCESS || !in) {
        return st;   /* not in a handshake of a connection */
    }
    psa_key_attributes_t a = PSA_KEY_ATTRIBUTES_INIT;
    bool known = psa_get_key_attributes(private_key, &a) == PSA_SUCCESS;
    gw_tlskey_kind_t k = known ? kind_of(psa_get_key_type(&a)) : GW_TLSKEY_OTHER;
    unsigned bits = known ? (unsigned)psa_get_key_bits(&a) : 0;
    psa_reset_key_attributes(&a);
    portENTER_CRITICAL(&s_mux);
    gw_tlsrec_kx(&s_rec[c], k, bits);   /* the last one of the handshake (a HelloRetryRequest) */
    portEXIT_CRITICAL(&s_mux);
    return st;
}

void gw_tls_get_last(gw_tls_conn_t conn, gw_tlshs_t *hs, gw_tlscert_t *cert)
{
    portENTER_CRITICAL(&s_mux);
    *hs = s_rec[conn].last;
    if (cert != NULL) {
        if (conn < GW_TLS_CONN_WEB) {
            *cert = s_cert[conn];
        } else {
            memset(cert, 0, sizeof(*cert));
        }
    }
    portEXIT_CRITICAL(&s_mux);
}
