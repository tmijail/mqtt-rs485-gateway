/*
 * Issue #274 (NET-5): the DNS server of the captive portal, private to gw_ap. It runs only while
 * the access point runs: gw_ap starts it on the interface of the access point and stops it with
 * the access point. It answers each A query of a client of that interface with the address of the
 * interface (gw_captive_dns_answer); see gw_apdns.c for where it runs and its memory.
 */
#pragma once

#include <stdbool.h>
#include <stdint.h>

#include "esp_err.h"
#include "esp_netif.h"

#define GW_APDNS_NAME_SIZE 6   /* NETIF_NAMESIZE of lwIP: "ap2" */

/** Issue #315: keep the server on the lwIP interface of @p netif. It starts (or moves) the
 *  server when that interface is in lwIP and up and the server is not bound to its index now:
 *  the first call, or a new index after esp_netif removed the interface and added it again.
 *  ESP_OK: the server runs there; @p started is true when this call bound it, and @p name is
 *  the lwIP name of the interface. ESP_ERR_NOT_FOUND: the interface is not in lwIP or not up
 *  (yet); the server does not run; call again later. ESP_ERR_NO_MEM: no PCB.
 *  ESP_ERR_INVALID_STATE: port 53 is in use. From any task but the tcpip task. */
esp_err_t gw_apdns_follow(esp_netif_t *netif, bool *started, char name[GW_APDNS_NAME_SIZE]);

/** Stop the server, if it runs. From any task but the tcpip task. */
void gw_apdns_stop(void);

/** The server runs. */
bool gw_apdns_running(void);

/** Answers sent, and queries without an answer, since boot. */
void gw_apdns_counts(uint32_t *answered, uint32_t *dropped);
