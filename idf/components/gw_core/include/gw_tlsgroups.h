/*
 * Issue #441 (stage 1 of #413): the key exchange groups of TLS, in one place.
 *
 * The values are the IANA TLS NamedGroup code points (RFC 8446 section 4.2.7, RFC 7919), the
 * values of MBEDTLS_SSL_IANA_TLS_GROUP_* (the firmware checks them at build time, gw_webtls.c).
 * Each list is in decreasing order of preference and ends with GW_TLS_GROUP_NONE, the format
 * of mbedtls_ssl_conf_groups(); mbedTLS keeps the pointer, so the lists are static data.
 *
 * - gw_tls_client_groups: the MQTT client and the OTA client. The groups of the default list
 *   of Mbed TLS 4.1 in this build (13, measured on the board, #413), with P-384 first: a client
 *   sends its key share for the first group only, so the order is enough. A server without
 *   P-384 answers with a HelloRetryRequest for a group that it has.
 * - gw_tls_server_groups: the HTTPS server of the web UI. The client list without X25519 and
 *   P-256 (decision of the product owner, 2026-12-06): in TLS 1.3 the server takes the first
 *   key share of the client that it supports, so a browser with an X25519 key share gets P-384
 *   only when the server does not have X25519 and P-256.
 *
 * Do not remove a group or add one without a decision of the product owner (CLAUDE.md,
 * "Cryptography and trust anchors (#413)").
 */
#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define GW_TLS_GROUP_NONE      0x0000u
#define GW_TLS_GROUP_SECP256R1 0x0017u   /* P-256 */
#define GW_TLS_GROUP_SECP384R1 0x0018u   /* P-384 */
#define GW_TLS_GROUP_SECP521R1 0x0019u   /* P-521 */
#define GW_TLS_GROUP_BP256R1   0x001Au   /* brainpoolP256r1 (RFC 7027), the code point of mbedTLS */
#define GW_TLS_GROUP_BP384R1   0x001Bu
#define GW_TLS_GROUP_BP512R1   0x001Cu
#define GW_TLS_GROUP_X25519    0x001Du
#define GW_TLS_GROUP_X448      0x001Eu
#define GW_TLS_GROUP_FFDHE2048 0x0100u
#define GW_TLS_GROUP_FFDHE3072 0x0101u
#define GW_TLS_GROUP_FFDHE4096 0x0102u
#define GW_TLS_GROUP_FFDHE6144 0x0103u
#define GW_TLS_GROUP_FFDHE8192 0x0104u

/* Number of groups in each list, without the terminator. */
#define GW_TLS_CLIENT_GROUPS 13u
#define GW_TLS_SERVER_GROUPS 11u

extern const uint16_t gw_tls_client_groups[GW_TLS_CLIENT_GROUPS + 1u];
extern const uint16_t gw_tls_server_groups[GW_TLS_SERVER_GROUPS + 1u];

/* Name of a group as the logs and the documentation give it ("secp384r1"), "?" if unknown. */
const char *gw_tls_group_name(uint16_t group);

/**
 * Compares the two lists with the list of the groups that the TLS library of the build
 * supports (@p build, terminated by 0; mbedtls_ssl_get_supported_group_list()). The client list
 * must hold each group of @p build and no other group; the server list must be the client list
 * without X25519 and P-256. On a difference, false and a text for the log in @p why (NULL: no
 * text).
 */
bool gw_tls_groups_check(const uint16_t *build, char *why, size_t cap);

#ifdef __cplusplus
}
#endif
