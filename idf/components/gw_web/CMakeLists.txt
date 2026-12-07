idf_component_register(SRCS "gw_web.c" "gw_mdns.c" "gw_webcert.c" "gw_webtls.c"
                       INCLUDE_DIRS "include"
                       REQUIRES gw_core
                       PRIV_REQUIRES gw_ap gw_board gw_bus gw_edge gw_fw gw_log gw_net gw_storage esp_http_server esp_timer
                                     esp_system heap esp_https_server mbedtls lwip
                       EMBED_TXTFILES "www/claim.html" "www/portal.html")
# Issue #311: the source of the page is www/index.html and its ES modules in www/js/. Vite (pinned in
# idf/tools/web/package-lock.json) bundles them into one page (idf/tools/web/build_page.mjs). The page
# comes from one of these three:
#  - GW_WEB_PAGE=<absolute path> (a CMake variable, else the environment variable): a page that
#    build_page.mjs made before, with its list of inputs <page>.sources. The CI job webui-page
#    makes it once for each set of sources. check_page.py refuses it when an input differs, and
#    the build needs no Node.js;
#  - without GW_WEB_PAGE and without Node.js: build-webui/index.html of the repository, when it
#    is there (npm run build --prefix idf/tools/web writes it; the Docker procedures use it);
#  - else the build installs Vite with npm ci into its own build folder and bundles the page. It
#    needs Node.js 20.19 or later in 20.x, or 22.12 or later, and npm (docs/how-to/build-the-firmware.md).
# No bundle is in git. Issue #309: the image holds the page compressed with gzip, and the server
# sends it with Content-Encoding: gzip. ESLint and the tests read the source files in www/
set(GW_WEB_TOOLS "${CMAKE_CURRENT_LIST_DIR}/../../tools/web")
set(GW_INDEX_HTML "${CMAKE_CURRENT_BINARY_DIR}/index.html")
# the files that make the page run the bundle or the check again. The same set is in the cache key
# of .github/workflows/webui-page.yml and in build_page.mjs: a new input goes into the three places
file(GLOB_RECURSE GW_WEB_SOURCES CONFIGURE_DEPENDS "${CMAKE_CURRENT_LIST_DIR}/www/*")
list(FILTER GW_WEB_SOURCES EXCLUDE REGEX "/www/(claim|portal)\\.html$")
list(APPEND GW_WEB_SOURCES "${GW_WEB_TOOLS}/package.json" "${GW_WEB_TOOLS}/package-lock.json"
            "${GW_WEB_TOOLS}/build_page.mjs")
idf_build_get_property(python PYTHON)
if(NOT GW_WEB_PAGE)
    set(GW_WEB_PAGE "$ENV{GW_WEB_PAGE}")
endif()
# Node.js and npm of the PATH, searched at each configuration (NO_CACHE): a build folder can move
# to a machine without Node.js (the E2E image after a local build). unset(): a cache entry of an
# earlier configuration would stop the search
unset(GW_NODE CACHE)
unset(GW_NPM CACHE)
find_program(GW_NODE node NO_CACHE)
find_program(GW_NPM npm NO_CACHE)
get_filename_component(GW_WEB_DEFAULT_PAGE "${CMAKE_CURRENT_LIST_DIR}/../../../build-webui/index.html" ABSOLUTE)
if(NOT GW_WEB_PAGE AND (NOT GW_NODE OR NOT GW_NPM) AND EXISTS "${GW_WEB_DEFAULT_PAGE}")
    set(GW_WEB_PAGE "${GW_WEB_DEFAULT_PAGE}")
endif()
if(GW_WEB_PAGE)
    if(NOT IS_ABSOLUTE "${GW_WEB_PAGE}")
        message(FATAL_ERROR "gw_web: GW_WEB_PAGE=${GW_WEB_PAGE} must be an absolute path (issue #311)")
    endif()
    message(STATUS "gw_web: the web UI page comes from GW_WEB_PAGE=${GW_WEB_PAGE}")
    add_custom_command(OUTPUT "${GW_INDEX_HTML}" "${GW_INDEX_HTML}.sources"
                       COMMAND "${python}" "${GW_WEB_TOOLS}/check_page.py" "${GW_WEB_PAGE}"
                               "${CMAKE_CURRENT_LIST_DIR}/../../.." "${GW_INDEX_HTML}"
                       DEPENDS "${GW_WEB_PAGE}" "${GW_WEB_PAGE}.sources" ${GW_WEB_SOURCES}
                               "${GW_WEB_TOOLS}/check_page.py"
                       COMMENT "Checking the prebuilt web UI page (GW_WEB_PAGE) against its sources"
                       VERBATIM)
else()
    if(NOT GW_NODE OR NOT GW_NPM)
        message(FATAL_ERROR "gw_web: the build of the web UI needs Node.js (20.19 or later in 20.x, or "
                            "22.12 or later) and npm, "
                            "or a page in GW_WEB_PAGE or ${GW_WEB_DEFAULT_PAGE} (issue #311). "
                            "Refer to docs/how-to/build-the-firmware.md.")
    endif()
    execute_process(COMMAND "${GW_NODE}" --version OUTPUT_VARIABLE GW_NODE_VERSION
                    OUTPUT_STRIP_TRAILING_WHITESPACE)
    string(REGEX REPLACE "^v" "" GW_NODE_VERSION_N "${GW_NODE_VERSION}")
    # the engines of Vite 8 and rolldown: ^20.19.0 || >=22.12.0
    if(GW_NODE_VERSION_N VERSION_LESS 20.19 OR (GW_NODE_VERSION_N VERSION_GREATER_EQUAL 21
                                               AND GW_NODE_VERSION_N VERSION_LESS 22.12))
        message(FATAL_ERROR "gw_web: ${GW_NODE} is Node.js ${GW_NODE_VERSION}; Vite needs Node.js "
                            "20.19 or later in 20.x, or 22.12 or later (issue #311)")
    endif()
    # npm ci in the build folder: no node_modules in the source tree, and two build folders do not
    # share one. npm writes node_modules/.package-lock.json at the end of a good install
    set(GW_WEB_DEPS "${CMAKE_CURRENT_BINARY_DIR}/webui")
    set(GW_WEB_STAMP "${GW_WEB_DEPS}/node_modules/.package-lock.json")
    add_custom_command(OUTPUT "${GW_WEB_STAMP}"
                       COMMAND ${CMAKE_COMMAND} -E make_directory "${GW_WEB_DEPS}"
                       COMMAND ${CMAKE_COMMAND} -E copy "${GW_WEB_TOOLS}/package.json"
                               "${GW_WEB_TOOLS}/package-lock.json" "${GW_WEB_DEPS}"
                       COMMAND "${GW_NPM}" ci --prefix "${GW_WEB_DEPS}" --ignore-scripts --prefer-offline
                               --no-audit --no-fund --no-update-notifier --loglevel=error
                       DEPENDS "${GW_WEB_TOOLS}/package.json" "${GW_WEB_TOOLS}/package-lock.json"
                       COMMENT "Installing the bundler of the web UI (npm ci, Vite)"
                       VERBATIM)
    add_custom_command(OUTPUT "${GW_INDEX_HTML}" "${GW_INDEX_HTML}.sources"
                       COMMAND "${GW_NODE}" "${GW_WEB_TOOLS}/build_page.mjs"
                               "${CMAKE_CURRENT_LIST_DIR}/www/index.html" "${GW_INDEX_HTML}"
                               "${GW_WEB_DEPS}/node_modules"
                       DEPENDS ${GW_WEB_SOURCES} "${GW_WEB_STAMP}"
                       COMMENT "Bundling the web UI page index.html and its modules (Vite)"
                       VERBATIM)
endif()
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
# Issue #441: the key exchange groups of the HTTPS server (P-384 first, without X25519 and P-256).
# esp_https_server has no hook before the handshake; gw_webtls.c sets the groups of each server
# configuration after mbedtls_ssl_config_defaults
target_link_libraries(${COMPONENT_LIB} INTERFACE "-Wl,--wrap=mbedtls_ssl_config_defaults"
                                                 "-u __wrap_mbedtls_ssl_config_defaults")
# Issue #448 (prototype): with the dynamic TLS buffers, ESP-IDF v6.1 does not give the TLS 1.3 server
# its count of NewSessionTicket messages; gw_webtls.c sets it after mbedtls_ssl_setup
if(CONFIG_GW_WEB_TLS_TICKETS AND CONFIG_MBEDTLS_DYNAMIC_BUFFER)
    target_link_libraries(${COMPONENT_LIB} INTERFACE "-Wl,--wrap=mbedtls_ssl_set_bio"
                                                     "-u __wrap_mbedtls_ssl_set_bio")
endif()
