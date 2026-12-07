/* Issue #441: the key exchange groups of TLS (see gw_tlsgroups.h). */
#include "gw_tlsgroups.h"

#include <stdio.h>

/* P-384 first, then the default order of Mbed TLS 4.1 (ssl_preset_default_groups[], measured on
 * the board in #413): X25519, P-256, X448, P-521, three Brainpool groups, five FFDHE groups. */
const uint16_t gw_tls_client_groups[GW_TLS_CLIENT_GROUPS + 1u] = {
    GW_TLS_GROUP_SECP384R1, GW_TLS_GROUP_X25519,    GW_TLS_GROUP_SECP256R1,
    GW_TLS_GROUP_X448,      GW_TLS_GROUP_SECP521R1, GW_TLS_GROUP_BP256R1,
    GW_TLS_GROUP_BP384R1,   GW_TLS_GROUP_BP512R1,   GW_TLS_GROUP_FFDHE2048,
    GW_TLS_GROUP_FFDHE3072, GW_TLS_GROUP_FFDHE4096, GW_TLS_GROUP_FFDHE6144,
    GW_TLS_GROUP_FFDHE8192, GW_TLS_GROUP_NONE,
};

/* The client list without X25519 and P-256, in the same order (decision of 2026-12-06, #441). */
const uint16_t gw_tls_server_groups[GW_TLS_SERVER_GROUPS + 1u] = {
    GW_TLS_GROUP_SECP384R1, GW_TLS_GROUP_X448,      GW_TLS_GROUP_SECP521R1,
    GW_TLS_GROUP_BP256R1,   GW_TLS_GROUP_BP384R1,   GW_TLS_GROUP_BP512R1,
    GW_TLS_GROUP_FFDHE2048, GW_TLS_GROUP_FFDHE3072, GW_TLS_GROUP_FFDHE4096,
    GW_TLS_GROUP_FFDHE6144, GW_TLS_GROUP_FFDHE8192, GW_TLS_GROUP_NONE,
};

const char *gw_tls_group_name(uint16_t group)
{
    switch (group) {
    case GW_TLS_GROUP_SECP256R1: return "secp256r1";
    case GW_TLS_GROUP_SECP384R1: return "secp384r1";
    case GW_TLS_GROUP_SECP521R1: return "secp521r1";
    case GW_TLS_GROUP_BP256R1: return "brainpoolP256r1";
    case GW_TLS_GROUP_BP384R1: return "brainpoolP384r1";
    case GW_TLS_GROUP_BP512R1: return "brainpoolP512r1";
    case GW_TLS_GROUP_X25519: return "x25519";
    case GW_TLS_GROUP_X448: return "x448";
    case GW_TLS_GROUP_FFDHE2048: return "ffdhe2048";
    case GW_TLS_GROUP_FFDHE3072: return "ffdhe3072";
    case GW_TLS_GROUP_FFDHE4096: return "ffdhe4096";
    case GW_TLS_GROUP_FFDHE6144: return "ffdhe6144";
    case GW_TLS_GROUP_FFDHE8192: return "ffdhe8192";
    default: return "?";
    }
}

static bool has(const uint16_t *list, uint16_t g)
{
    for (; *list != GW_TLS_GROUP_NONE; list++) {
        if (*list == g) {
            return true;
        }
    }
    return false;
}

static bool server_only_drops(uint16_t g)
{
    return g == GW_TLS_GROUP_X25519 || g == GW_TLS_GROUP_SECP256R1;
}

bool gw_tls_groups_check(const uint16_t *build, char *why, size_t cap)
{
    if (why == NULL) {
        cap = 0;   /* snprintf(NULL, 0, ...) writes nothing */
    } else if (cap > 0) {
        why[0] = '\0';
    }
    if (build == NULL) {
        snprintf(why, cap, "no group list from the TLS library");
        return false;
    }
    for (const uint16_t *g = build; *g != GW_TLS_GROUP_NONE; g++) {
        if (!has(gw_tls_client_groups, *g)) {
            snprintf(why, cap, "the build has %s (0x%04x), the client list does not",
                     gw_tls_group_name(*g), (unsigned)*g);
            return false;
        }
    }
    for (const uint16_t *g = gw_tls_client_groups; *g != GW_TLS_GROUP_NONE; g++) {
        if (!has(build, *g)) {
            snprintf(why, cap, "the client list has %s (0x%04x), the build does not",
                     gw_tls_group_name(*g), (unsigned)*g);
            return false;
        }
    }
    /* the server list: the client list without X25519 and P-256, in the same order */
    const uint16_t *s = gw_tls_server_groups;
    for (const uint16_t *g = gw_tls_client_groups; *g != GW_TLS_GROUP_NONE; g++) {
        if (server_only_drops(*g)) {
            continue;
        }
        if (*s != *g) {
            snprintf(why, cap, "the server list is not the client list without x25519 and "
                               "secp256r1");
            return false;
        }
        s++;
    }
    if (*s != GW_TLS_GROUP_NONE) {
        snprintf(why, cap, "the server list has more groups than the client list");
        return false;
    }
    return true;
}
