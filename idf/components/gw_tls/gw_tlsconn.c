/*
 * Issue #445 (refs #413): the last TLS handshake of each client connection (gw_tls.h). The card
 * "Security of the connections" of the web UI and the shell command `status` read it.
 *
 * The server certificate comes from the verify callback of the connection (public API of
 * mbedTLS: mbedtls_ssl_conf_verify, the public fields pk and sig_oid of mbedtls_x509_crt). The
 * TLS version and the key exchange group of the two clients have no public source in Mbed TLS
 * 4.1 and ESP-IDF v6.1: refer to the comments of 2026-12-09 in #445.
 */
#include <string.h>

#include "freertos/FreeRTOS.h"
#include "gw_tls.h"
#include "mbedtls/pk.h"
#include "psa/crypto.h"

static portMUX_TYPE s_mux = portMUX_INITIALIZER_UNLOCKED;
static gw_tls_last_t s_last[GW_TLS_CONN_COUNT];

static gw_tlskey_kind_t kind_of(psa_key_type_t t)
{
    if (PSA_KEY_TYPE_IS_RSA(t)) {
        return GW_TLSKEY_RSA;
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

void gw_tls_note_cert(gw_tls_conn_t conn, const mbedtls_x509_crt *crt)
{
    gw_tlscert_t c;
    gw_tls_cert_info(crt, &c);
    portENTER_CRITICAL(&s_mux);
    s_last[conn].cert = c;
    s_last[conn].cert_known = true;
    portEXIT_CRITICAL(&s_mux);
}

void gw_tls_get_last(gw_tls_conn_t conn, gw_tls_last_t *out)
{
    portENTER_CRITICAL(&s_mux);
    *out = s_last[conn];
    portEXIT_CRITICAL(&s_mux);
}
