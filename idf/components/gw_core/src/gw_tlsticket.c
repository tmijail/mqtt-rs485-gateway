/*
 * Issue #448: the key rotation of the TLS session tickets (gw_tlsticket.h).
 */
#include "gw_tlsticket.h"

bool gw_tlsticket_key_kept(int64_t now, int64_t key_time, uint32_t lifetime_s)
{
    /* the test of ssl_ticket_update_keys (ssl_ticket.c of Mbed TLS 4.1) */
    return lifetime_s != 0 && now >= key_time && (uint64_t)(now - key_time) < lifetime_s;
}
