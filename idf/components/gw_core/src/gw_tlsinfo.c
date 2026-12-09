/*
 * Issue #445 (refs #413): the names of the card "Security of the connections". gw_tlsinfo.h.
 */
#include "gw_tlsinfo.h"

#include <stdio.h>
#include <string.h>

const char *gw_tlsinfo_version(uint16_t version)
{
    switch (version) {
    case 0x0303u:
        return "TLS 1.2";
    case 0x0304u:
        return "TLS 1.3";
    default:
        return NULL;
    }
}

void gw_tlsinfo_key(gw_tlskey_kind_t kind, unsigned bits, char *out, size_t cap)
{
    if (cap == 0) {
        return;
    }
    switch (kind) {
    case GW_TLSKEY_RSA:
        snprintf(out, cap, "RSA %u", bits);
        break;
    case GW_TLSKEY_EC_SECP_R1:
        snprintf(out, cap, "EC P-%u", bits);
        break;
    case GW_TLSKEY_EC_BRAINPOOL:
        snprintf(out, cap, "EC brainpoolP%ur1", bits);
        break;
    case GW_TLSKEY_EC_EDWARDS:
        if (bits == 255u || bits == 448u) {
            snprintf(out, cap, "Ed%u", bits == 255u ? 25519u : 448u);
        } else {
            snprintf(out, cap, "EdDSA %u bits", bits);
        }
        break;
    case GW_TLSKEY_EC_MONTGOMERY:
    case GW_TLSKEY_EC_OTHER:
        snprintf(out, cap, "EC %u bits", bits);
        break;
    default:
        snprintf(out, cap, "%u bits", bits);
        break;
    }
}

bool gw_tlsinfo_key_256(gw_tlskey_kind_t kind, unsigned bits)
{
    bool ec = kind == GW_TLSKEY_EC_SECP_R1 || kind == GW_TLSKEY_EC_BRAINPOOL ||
              kind == GW_TLSKEY_EC_EDWARDS || kind == GW_TLSKEY_EC_MONTGOMERY ||
              kind == GW_TLSKEY_EC_OTHER;
    return ec && (bits == 255u || bits == 256u);
}

bool gw_tlsinfo_group(gw_tlskey_kind_t kind, unsigned bits, char *out, size_t cap)
{
    if (cap == 0) {
        return false;
    }
    out[0] = '\0';
    switch (kind) {
    case GW_TLSKEY_EC_SECP_R1:
        if (bits != 256u && bits != 384u && bits != 521u) {
            return false;
        }
        snprintf(out, cap, "P-%u", bits);
        return true;
    case GW_TLSKEY_EC_BRAINPOOL:
        if (bits != 256u && bits != 384u && bits != 512u) {
            return false;
        }
        snprintf(out, cap, "brainpoolP%ur1", bits);
        return true;
    case GW_TLSKEY_EC_MONTGOMERY:
        if (bits != 255u && bits != 448u) {
            return false;
        }
        snprintf(out, cap, "%s", bits == 255u ? "x25519" : "x448");
        return true;
    case GW_TLSKEY_FFDH:
        if (bits != 2048u && bits != 3072u && bits != 4096u && bits != 6144u && bits != 8192u) {
            return false;
        }
        snprintf(out, cap, "ffdhe%u", bits);
        return true;
    default:
        return false;
    }
}

/* The signature algorithms of X.509 certificates with a name in the card: the content of the
 * DER OID. RFC 5758 (ECDSA), RFC 8017 (RSA), RFC 4055 (RSASSA-PSS), RFC 8410 (EdDSA), RFC 9881
 * (ML-DSA, post-quantum). */
typedef struct {
    uint8_t len;
    uint8_t oid[9];
    const char *name;
} sig_name_t;

#define ECDSA 0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x04
#define PKCS1 0x2A, 0x86, 0x48, 0x86, 0xF7, 0x0D, 0x01, 0x01
#define NIST_SIG 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x03
static const sig_name_t k_sigs[] = {
    {7, {ECDSA, 0x01}, "ECDSA with SHA-1"},
    {8, {ECDSA, 0x03, 0x01}, "ECDSA with SHA-224"},
    {8, {ECDSA, 0x03, 0x02}, "ECDSA with SHA-256"},
    {8, {ECDSA, 0x03, 0x03}, "ECDSA with SHA-384"},
    {8, {ECDSA, 0x03, 0x04}, "ECDSA with SHA-512"},
    {9, {PKCS1, 0x05}, "RSA with SHA-1"},
    {9, {PKCS1, 0x0A}, "RSASSA-PSS"},
    {9, {PKCS1, 0x0B}, "RSA with SHA-256"},
    {9, {PKCS1, 0x0C}, "RSA with SHA-384"},
    {9, {PKCS1, 0x0D}, "RSA with SHA-512"},
    {9, {PKCS1, 0x0E}, "RSA with SHA-224"},
    {3, {0x2B, 0x65, 0x70}, "Ed25519"},
    {3, {0x2B, 0x65, 0x71}, "Ed448"},
    {9, {NIST_SIG, 0x11}, "ML-DSA-44"},
    {9, {NIST_SIG, 0x12}, "ML-DSA-65"},
    {9, {NIST_SIG, 0x13}, "ML-DSA-87"},
};

/* The dotted form of the OID @p oid (X.690 section 8.19) into @p out after "OID ". False when it
 * does not decode: empty, a subidentifier that does not end, a leading 0x80, or a value above
 * 32 bits. */
static bool dotted(const uint8_t *oid, size_t len, char *out, size_t cap)
{
    if (len == 0) {
        return false;
    }
    size_t n = (size_t)snprintf(out, cap, "OID");
    bool first = true;
    for (size_t i = 0; i < len;) {
        if (oid[i] == 0x80u) {
            return false;   /* not the shortest form */
        }
        uint32_t v = 0;
        bool end = false;
        while (i < len && !end) {
            if (v > (UINT32_MAX >> 7)) {
                return false;
            }
            v = (v << 7) | (oid[i] & 0x7Fu);
            end = (oid[i] & 0x80u) == 0;
            i++;
        }
        if (!end) {
            return false;
        }
        if (n < cap) {
            if (first) {
                /* the first subidentifier holds the first two arcs */
                uint32_t a = v < 80u ? v / 40u : 2u;
                n += (size_t)snprintf(out + n, cap - n, " %lu.%lu", (unsigned long)a,
                                      (unsigned long)(v - 40u * a));
            } else {
                n += (size_t)snprintf(out + n, cap - n, ".%lu", (unsigned long)v);
            }
        }
        first = false;
    }
    return true;
}

void gw_tlsinfo_sig(const uint8_t *oid, size_t len, char *out, size_t cap)
{
    if (cap == 0) {
        return;
    }
    for (size_t i = 0; i < sizeof(k_sigs) / sizeof(k_sigs[0]); i++) {
        if (len == k_sigs[i].len && memcmp(oid, k_sigs[i].oid, len) == 0) {
            snprintf(out, cap, "%s", k_sigs[i].name);
            return;
        }
    }
    if (!dotted(oid, len, out, cap)) {
        snprintf(out, cap, "unknown");
    }
}

void gw_tlsrec_begin(gw_tlsrec_t *r)
{
    memset(r, 0, sizeof(*r));
}

bool gw_tlsrec_enter(gw_tlsrec_t *r)
{
    if (r->last.done) {
        return false;
    }
    r->in = true;
    return true;
}

void gw_tlsrec_kx(gw_tlsrec_t *r, gw_tlskey_kind_t kind, unsigned bits)
{
    if (!r->in) {
        return;   /* another caller of the key agreement, not a handshake */
    }
    r->kx = true;
    r->kind = (uint8_t)kind;
    r->bits = (uint16_t)bits;
}

void gw_tlsrec_leave(gw_tlsrec_t *r, gw_tlsrec_result_t result, uint16_t version)
{
    r->in = false;
    if (result == GW_TLSREC_AGAIN) {
        return;   /* the handshake waits for data: the next call goes on with it */
    }
    if (result == GW_TLSREC_OK) {
        r->last = (gw_tlshs_t){.done = true, .kx = r->kx, .kx_kind = r->kind,
                               .kx_bits = r->bits, .version = version};
    }
    r->kx = false;   /* the next handshake starts without a key agreement */
}

bool gw_tlsinfo_hs_group(const gw_tlshs_t *h, char *out, size_t cap, bool *is_256)
{
    *is_256 = false;
    if (!h->done || !h->kx ||
        !gw_tlsinfo_group((gw_tlskey_kind_t)h->kx_kind, h->kx_bits, out, cap)) {
        if (cap > 0) {
            out[0] = '\0';
        }
        return false;
    }
    *is_256 = gw_tlsinfo_key_256((gw_tlskey_kind_t)h->kx_kind, h->kx_bits);
    return true;
}

void gw_tlssess_close(gw_tlssess_t *t, size_t n, int fd)
{
    for (size_t i = 0; fd >= 0 && i < n; i++) {
        if (t[i].fd == fd + 1) {
            t[i].fd = 0;
        }
    }
}

void gw_tlssess_open(gw_tlssess_t *t, size_t n, unsigned *next, int fd, const gw_tlshs_t *hs)
{
    if (fd < 0 || n == 0) {
        return;
    }
    gw_tlssess_close(t, n, fd);
    size_t slot = n;
    for (size_t i = 0; i < n && slot == n; i++) {
        if (t[i].fd == 0) {
            slot = i;
        }
    }
    if (slot == n) {
        slot = (*next)++ % n;
    }
    t[slot].fd = fd + 1;
    t[slot].hs = *hs;
}

const gw_tlshs_t *gw_tlssess_find(const gw_tlssess_t *t, size_t n, int fd)
{
    for (size_t i = 0; fd >= 0 && i < n; i++) {
        if (t[i].fd == fd + 1) {
            return &t[i].hs;
        }
    }
    return NULL;
}
