/*
 * Issue #448 (prototype): the TLS 1.3 session tickets of the HTTPS server (gw_webtls.c).
 */
#pragma once

#include "sdkconfig.h"

#if CONFIG_GW_WEB_TLS_TICKETS
/* Makes the ticket context and its keys, once for each boot (REL-2: allocated at the start of the
 * web server, in the PSRAM). Call it before httpd_ssl_start, after gw_net_start (the random
 * source, gw_rng.h). A second call does nothing. After a failure the server works without tickets,
 * and the log gives one error line. */
void gw_webtls_tickets_init(void);
#else
static inline void gw_webtls_tickets_init(void)
{
}
#endif
