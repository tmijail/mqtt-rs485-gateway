idf_component_register(SRCS "gw_web.c" "gw_mdns.c" "gw_webcert.c" "gw_webtls.c"
                       INCLUDE_DIRS "include"
                       REQUIRES gw_core
                       PRIV_REQUIRES gw_ap gw_board gw_bus gw_edge gw_fw gw_log gw_net gw_storage esp_http_server esp_timer
                                     esp_system heap esp_https_server mbedtls lwip
                       EMBED_TXTFILES "www/claim.html" "www/portal.html")
# Issue #311: the source of the page is www/index.html and its ES modules in www/js/. The build
# installs esbuild (pinned in idf/tools/web/package-lock.json) with npm ci into its own build
# folder, and build_page.mjs bundles the modules into one inline script of the page. Thus the
# build needs Node.js and npm (docs/how-to/build-the-firmware.md). No bundle is in git.
# Issue #309: the image holds the page compressed with gzip, and the server sends it with
# Content-Encoding: gzip. ESLint and the tests read the source files in www/
set(GW_WEB_TOOLS "${CMAKE_CURRENT_LIST_DIR}/../../tools/web")
find_program(GW_NODE node)
find_program(GW_NPM npm)
if(NOT GW_NODE OR NOT GW_NPM)
    message(FATAL_ERROR "gw_web: the build of the web UI needs Node.js 20 or later and npm "
                        "(issue #311). Refer to docs/how-to/build-the-firmware.md.")
endif()
execute_process(COMMAND "${GW_NODE}" --version OUTPUT_VARIABLE GW_NODE_VERSION
                OUTPUT_STRIP_TRAILING_WHITESPACE)
string(REGEX MATCH "^v([0-9]+)" _ "${GW_NODE_VERSION}")
if(NOT CMAKE_MATCH_1 OR CMAKE_MATCH_1 LESS 20)
    message(FATAL_ERROR "gw_web: ${GW_NODE} is Node.js ${GW_NODE_VERSION}; the build of the web "
                        "UI needs Node.js 20 or later (issue #311)")
endif()
set(GW_WEB_DEPS "${CMAKE_CURRENT_BINARY_DIR}/webui")
# npm writes node_modules/.package-lock.json at the end of a good install
set(GW_WEB_STAMP "${GW_WEB_DEPS}/node_modules/.package-lock.json")
add_custom_command(OUTPUT "${GW_WEB_STAMP}"
                   COMMAND ${CMAKE_COMMAND} -E make_directory "${GW_WEB_DEPS}"
                   COMMAND ${CMAKE_COMMAND} -E copy "${GW_WEB_TOOLS}/package.json"
                           "${GW_WEB_TOOLS}/package-lock.json" "${GW_WEB_DEPS}"
                   COMMAND "${GW_NPM}" ci --prefix "${GW_WEB_DEPS}" --ignore-scripts --prefer-offline
                           --no-audit --no-fund --no-update-notifier --loglevel=error
                   DEPENDS "${GW_WEB_TOOLS}/package.json" "${GW_WEB_TOOLS}/package-lock.json"
                   COMMENT "Installing the bundler of the web UI (npm ci, esbuild)"
                   VERBATIM)
file(GLOB GW_WEB_MODULES CONFIGURE_DEPENDS "${CMAKE_CURRENT_LIST_DIR}/www/js/*.js")
set(GW_INDEX_HTML "${CMAKE_CURRENT_BINARY_DIR}/index.html")
add_custom_command(OUTPUT "${GW_INDEX_HTML}"
                   COMMAND "${GW_NODE}" "${GW_WEB_TOOLS}/build_page.mjs"
                           "${CMAKE_CURRENT_LIST_DIR}/www/index.html" "${GW_INDEX_HTML}"
                           "${GW_WEB_DEPS}/node_modules"
                   DEPENDS "${CMAKE_CURRENT_LIST_DIR}/www/index.html" ${GW_WEB_MODULES}
                           "${GW_WEB_TOOLS}/build_page.mjs" "${GW_WEB_STAMP}"
                   COMMENT "Bundling the web UI page index.html and its modules (esbuild)"
                   VERBATIM)
idf_build_get_property(python PYTHON)
set(GW_INDEX_GZ "${CMAKE_CURRENT_BINARY_DIR}/index.html.gz")
set(GW_INDEX_ETAG_H "${CMAKE_CURRENT_BINARY_DIR}/gw_index_etag.h")
add_custom_command(OUTPUT "${GW_INDEX_GZ}" "${GW_INDEX_ETAG_H}"
                   COMMAND "${python}" "${GW_WEB_TOOLS}/gzip_page.py"
                           "${GW_INDEX_HTML}" "${GW_INDEX_GZ}" "${GW_INDEX_ETAG_H}"
                   DEPENDS "${GW_INDEX_HTML}" "${GW_WEB_TOOLS}/gzip_page.py"
                   COMMENT "Compressing the web UI page index.html (gzip)"
                   VERBATIM)
# gw_web.c includes gw_index_etag.h: the target makes it before the compilation
add_custom_target(gw_web_index_gz DEPENDS "${GW_INDEX_GZ}" "${GW_INDEX_ETAG_H}")
add_dependencies(${COMPONENT_LIB} gw_web_index_gz)
target_include_directories(${COMPONENT_LIB} PRIVATE "${CMAKE_CURRENT_BINARY_DIR}")
target_add_binary_data(${COMPONENT_LIB} "${GW_INDEX_GZ}" BINARY)
include(${CMAKE_CURRENT_LIST_DIR}/../../cmake/gw_warnings.cmake)
gw_target_options(${COMPONENT_LIB})
# Issue #291: the dynamic TLS buffers of ESP-IDF free the RX buffer that holds a ClientHello
# without TLS 1.3, before the TLS 1.2 code of mbedTLS parses it; gw_webtls.c keeps it
if(CONFIG_MBEDTLS_DYNAMIC_BUFFER)
    target_link_libraries(${COMPONENT_LIB} INTERFACE "-Wl,--wrap=esp_mbedtls_free_rx_buffer"
                                                     "-u __wrap_esp_mbedtls_free_rx_buffer")
endif()
