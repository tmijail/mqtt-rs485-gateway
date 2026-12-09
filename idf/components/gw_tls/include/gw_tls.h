/* Issue #441: the TLS key exchange groups of the firmware against the mbedTLS build. */
#pragma once

/**
 * Compares the lists of gw_tlsgroups.h (the MQTT and OTA clients, the HTTPS server) with the
 * groups of the mbedTLS build (mbedtls_ssl_get_supported_group_list()). One error line on a
 * difference. main calls it once at each boot, in each mode, before a TLS connection.
 */
void gw_tls_check_groups(void);

/*
 * Issue #445 (refs #413): the last TLS handshake of each connection, for the card "Security of the
 * connections" of the web UI and the shell command `status`. Decision of the product owner
 * (2026-12-09, option A of #445): two linker wraps that call public functions of Mbed TLS and PSA
 * only (gw_tlsconn.c).
 */
#include <stdbool.h>
#include <stdint.h>

#include "gw_tlsinfo.h"
#include "mbedtls/x509_crt.h"

typedef enum {
    GW_TLS_CONN_MQTT = 0,   /* the MQTT client (gw_edge) */
    GW_TLS_CONN_OTA,        /* the client of a firmware download (gw_fw) */
    GW_TLS_CONN_WEB,        /* the HTTPS server (gw_web): the last session of the server task */
    GW_TLS_CONN_COUNT,
} gw_tls_conn_t;

/** The key, the signature algorithm and the self-signature of @p crt into @p out (only the public
 *  fields and functions of mbedTLS). */
void gw_tls_cert_info(const mbedtls_x509_crt *crt, gw_tlscert_t *out);

/** A new connection of @p conn starts in the calling task, before its handshake: the hook
 *  crt_bundle_attach of a client, the configuration of a server session. The task becomes the
 *  task of @p conn, and the record of @p conn is cleared. */
void gw_tls_conn_begin(gw_tls_conn_t conn);

/** The calling task ends its connection @p conn (a task that deletes itself): a later task with
 *  the same handle is not taken for it. Nothing when another task has @p conn. */
void gw_tls_conn_end(gw_tls_conn_t conn);

/** A new connection of @p conn will start, maybe in another task: its record is cleared, and the
 *  task stays (the start of a download by URL, before its TCP connection: #445). */
void gw_tls_conn_reset(gw_tls_conn_t conn);

/** The last successful handshake of @p conn (all 0 while a handshake runs and after one that
 *  failed: no value of an earlier connection stays), and, when @p cert is not NULL, the server
 *  certificate of a client (an empty key: not known). Any task. */
void gw_tls_get_last(gw_tls_conn_t conn, gw_tlshs_t *hs, gw_tlscert_t *cert);
