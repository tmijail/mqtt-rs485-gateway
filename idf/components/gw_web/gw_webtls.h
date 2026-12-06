/* Issue #441: the TLS key exchange groups of the HTTPS server (gw_webtls.c). */
#pragma once

/* Logs an error when the groups of the mbedTLS build differ from the lists of gw_tlsgroups.h. */
void gw_webtls_check_groups(void);
