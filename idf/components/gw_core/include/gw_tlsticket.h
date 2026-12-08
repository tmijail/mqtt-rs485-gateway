/*
 * Issue #448: the key rotation of the TLS session tickets of the HTTPS server.
 *
 * The ticket module of Mbed TLS 4.1 (library/ssl_ticket.c, ssl_ticket_update_keys) keeps the
 * active key while its age on the wall clock (mbedtls_time(), in seconds) is in [0, lifetime).
 * Else, at the next ticket write or parse, it destroys the other key and makes a new active key.
 * It sets the time of the new key before it makes the key: after a failed rotation, the active key
 * is not valid until the next rotation. gw_webtls.c gives the new sessions no ticket callbacks for
 * that time, and uses this function with the same rule and the same clock.
 */
#pragma once

#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* True while ssl_ticket.c keeps the active key made at @key_time: @now (both on the wall clock,
 * in seconds) is not before @key_time and less than @lifetime_s after it. A @lifetime_s of 0
 * turns the rotation off in ssl_ticket.c: then false (the key never changes, wait for nothing). */
bool gw_tlsticket_key_kept(int64_t now, int64_t key_time, uint32_t lifetime_s);

#ifdef __cplusplus
}
#endif
