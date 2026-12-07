# Issue #441: the check of the TLS key exchange groups (gw_core/gw_tlsgroups.c) against the mbedTLS
# build, at each boot. A component of its own: main calls it before the mode is known, and the
# check covers the TLS clients (gw_edge, gw_fw) and the HTTPS server (gw_web) together.
idf_component_register(SRCS "gw_tls.c"
                       INCLUDE_DIRS "include"
                       PRIV_REQUIRES gw_core mbedtls log)
include(${CMAKE_CURRENT_LIST_DIR}/../../cmake/gw_warnings.cmake)
gw_target_options(${COMPONENT_LIB})
