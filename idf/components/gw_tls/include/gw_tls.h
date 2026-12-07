/* Issue #441: the TLS key exchange groups of the firmware against the mbedTLS build. */
#pragma once

/**
 * Compares the lists of gw_tlsgroups.h (the MQTT and OTA clients, the HTTPS server) with the
 * groups of the mbedTLS build (mbedtls_ssl_get_supported_group_list()). One error line on a
 * difference. main calls it once at each boot, in each mode, before a TLS connection.
 */
void gw_tls_check_groups(void);
