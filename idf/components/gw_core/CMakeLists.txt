# gw_core: platform-independent gateway logic (config, Modbus RTU, conversions,
# report by exception, Sparkplug codec and edge-node engine).
# Builds as an ESP-IDF component or, outside IDF, as a plain static library for
# the host unit tests (test/host).
set(GW_CORE_SRCS
    src/gw_aplife.c
    src/gw_auth.c
    src/gw_authlimit.c
    src/gw_backoff.c
    src/gw_brokersel.c
    src/gw_bootloop.c
    src/gw_button.c
    src/gw_buzz.c
    src/gw_captive.c
    src/gw_cardfmt.c
    src/gw_certs.c
    src/gw_claim.c
    src/gw_cdump.c
    src/gw_cfgdoc.c
    src/gw_cfgprev.c
    src/gw_cfglint.c
    src/gw_cfgschema.c
    src/gw_clock.c
    src/gw_config.c
    src/gw_conv.c
    src/gw_debounce.c
    src/gw_mbap.c
    src/gw_mblocal.c
    src/gw_devstate.c
    src/gw_dout.c
    src/gw_access.c
    src/gw_freset.c
    src/gw_fwlast.c
    src/gw_ident.c
    src/gw_iocmd.c
    src/gw_lkgnet.c
    src/gw_localio.c
    src/gw_logring.c
    src/gw_mbdiag.c
    src/gw_netsel.c
    src/gw_node.c
    src/gw_nvsraw.c
    src/gw_ota.c
    src/gw_phost.c
    src/gw_plan.c
    src/gw_poll.c
    src/gw_rbe.c
    src/gw_rng.c
    src/gw_rtc.c
    src/gw_sf.c
    src/gw_sfcfg.c
    src/gw_sfspill.c
    src/gw_syslog.c
    src/gw_tagdb.c
    src/gw_tlsgroups.c
    src/gw_tlsinfo.c
    src/gw_tlsticket.c
    src/gw_utf8.c
    src/gw_wifiown.c
    src/gw_wpa.c
    src/mb_master.c
    src/mb_rtu.c
    src/spb.c
    proto/sparkplug_b.pb.c)

include(${CMAKE_CURRENT_LIST_DIR}/../../cmake/gw_warnings.cmake)
if(ESP_PLATFORM)
    idf_component_register(SRCS ${GW_CORE_SRCS} port/gw_port_esp.c
                           INCLUDE_DIRS include
                           PRIV_INCLUDE_DIRS proto
                           REQUIRES log
                           PRIV_REQUIRES nanopb freertos bootloader_support)
    # issue #227: the same warnings as the host build, plus the stack data (gw_warnings.cmake)
    gw_target_options(${COMPONENT_LIB})
    target_compile_options(${COMPONENT_LIB} PRIVATE -Wconversion -Wno-sign-conversion)
    # #276 [test value]: the QEMU build without PSRAM keeps gw_config_t, and its second copy for a
    # validation, in internal RAM. The parameter tables of 8 parameters for each type do not fit
    # there, so this build has 1. The logic is the same; the PSRAM variant of the E2E, the
    # configuration of the board, examines the limit of 8. PUBLIC: each component that includes
    # gw_config.h must see the same gw_config_t.
    if(CONFIG_GW_EMU_NO_PSRAM)
        target_compile_definitions(${COMPONENT_LIB} PUBLIC GW_MAX_TYPE_PARAMS=1)
    endif()
else()
    add_library(gw_core STATIC ${GW_CORE_SRCS} port/gw_port_posix.c)
    target_include_directories(gw_core PUBLIC include PRIVATE proto)
    target_link_libraries(gw_core PUBLIC cjson nanopb m pthread)
    target_compile_options(gw_core PRIVATE ${GW_HOST_WARNING_FLAGS} -Wconversion
                                           -Wno-sign-conversion)
endif()
