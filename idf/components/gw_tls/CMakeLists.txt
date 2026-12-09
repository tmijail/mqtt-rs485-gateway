# Issue #441: the check of the TLS key exchange groups (gw_core/gw_tlsgroups.c) against the mbedTLS
# build, at each boot. A component of its own: main calls it before the mode is known, and the
# check covers the TLS clients (gw_edge, gw_fw) and the HTTPS server (gw_web) together.
# Issue #445: also the record of the last handshake of the TLS clients (gw_tlsconn.c), for the card
# "Security of the connections" of the web UI and the shell.
idf_component_register(SRCS "gw_tls.c" "gw_tlsconn.c"
                       INCLUDE_DIRS "include"
                       REQUIRES gw_core mbedtls
                       PRIV_REQUIRES log freertos)
# Issue #445 (option A, decision of the product owner 2026-12-09): the handshake of each TLS
# connection and the key agreement in it, with public functions only (gw_tlsconn.c)
target_link_libraries(${COMPONENT_LIB} INTERFACE "-Wl,--wrap=mbedtls_ssl_handshake"
                                                 "-u __wrap_mbedtls_ssl_handshake"
                                                 "-Wl,--wrap=psa_raw_key_agreement"
                                                 "-u __wrap_psa_raw_key_agreement")
include(${CMAKE_CURRENT_LIST_DIR}/../../cmake/gw_warnings.cmake)
gw_target_options(${COMPONENT_LIB})
