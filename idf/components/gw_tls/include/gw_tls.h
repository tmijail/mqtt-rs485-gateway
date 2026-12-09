/* Issue #441: the TLS key exchange groups of the firmware against the mbedTLS build. */
#pragma once

/**
 * Compares the lists of gw_tlsgroups.h (the MQTT and OTA clients, the HTTPS server) with the
 * groups of the mbedTLS build (mbedtls_ssl_get_supported_group_list()). One error line on a
 * difference. main calls it once at each boot, in each mode, before a TLS connection.
 */
void gw_tls_check_groups(void);

/*
 * Issue #445 (refs #413): the last TLS handshake of each client connection, for the card
 * "Security of the connections" of the web UI and the shell command `status`.
 */
#include <stdbool.h>
#include <stdint.h>

#include "gw_tlsinfo.h"
#include "mbedtls/x509_crt.h"

typedef enum {
    GW_TLS_CONN_MQTT = 0,   /* the MQTT client (gw_edge) */
    GW_TLS_CONN_OTA,        /* the client of a firmware download (gw_fw) */
    GW_TLS_CONN_COUNT,
} gw_tls_conn_t;

/** What the firmware knows about the last handshake of a connection. */
typedef struct {
    bool cert_known;     /* cert has the server certificate of the last handshake */
    gw_tlscert_t cert;
} gw_tls_last_t;

/** The key, the signature algorithm and the self-signature of @p crt into @p out (only the public
 *  fields and functions of mbedTLS). */
void gw_tls_cert_info(const mbedtls_x509_crt *crt, gw_tlscert_t *out);

/** The verify callback of @p conn gives its certificate at depth 0 (the server certificate).
 *  Any task: the record has its own lock. */
void gw_tls_note_cert(gw_tls_conn_t conn, const mbedtls_x509_crt *crt);

/** A copy of the record of @p conn. Any task. */
void gw_tls_get_last(gw_tls_conn_t conn, gw_tls_last_t *out);
