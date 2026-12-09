/*
 * Issue #445 (refs #413): the names in the card "Security of the connections" of the web UI and
 * in the shell command `status`: the TLS version, the key and the signature algorithm of a server
 * certificate, and the mark "256-bit curve".
 *
 * Pure C: the IDF side (gw_tls) reads the values from mbedTLS and gives them here.
 */
#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/** The kind of the public key of a certificate (from the PSA key type of mbedTLS). */
typedef enum {
    GW_TLSKEY_OTHER = 0,
    GW_TLSKEY_RSA,
    GW_TLSKEY_EC_SECP_R1,    /* P-256, P-384, P-521 */
    GW_TLSKEY_EC_BRAINPOOL,  /* brainpoolP256r1, ... */
    GW_TLSKEY_EC_EDWARDS,    /* Ed25519, Ed448 */
    GW_TLSKEY_EC_MONTGOMERY, /* X25519, X448: key exchange only */
    GW_TLSKEY_EC_OTHER,
    GW_TLSKEY_FFDH,          /* the finite field groups of RFC 7919: key exchange only */
} gw_tlskey_kind_t;

#define GW_TLSINFO_KEY_MAX 24   /* "EC brainpoolP512r1" */
#define GW_TLSINFO_SIG_MAX 48   /* "ECDSA with SHA-384", or "OID 1.2.3..." */

/** The server certificate of a connection: the first certificate of the chain. */
typedef struct {
    char key[GW_TLSINFO_KEY_MAX];   /* "EC P-384", "RSA 2048"; "" = not known */
    char sig[GW_TLSINFO_SIG_MAX];   /* "ECDSA with SHA-384" */
    bool key_256;                   /* the key is on an elliptic curve of 256 bits */
    bool self_signed;               /* the issuer is the subject */
} gw_tlscert_t;

/** "TLS 1.2" or "TLS 1.3" for the version number of mbedTLS (0x0303, 0x0304), else NULL. */
const char *gw_tlsinfo_version(uint16_t version);

/** The name of a key of @p kind with @p bits into @p out ("EC P-384", "RSA 2048", "Ed25519"). */
void gw_tlsinfo_key(gw_tlskey_kind_t kind, unsigned bits, char *out, size_t cap);

/** True for a key on an elliptic curve of 256 bits (P-256, brainpoolP256r1, Ed25519, X25519):
 *  the mark "256-bit curve" of the card. */
bool gw_tlsinfo_key_256(gw_tlskey_kind_t kind, unsigned bits);

/** The short name of the key exchange group of an ephemeral key of @p kind with @p bits (the
 *  PSA key of the key agreement, #445) into @p out: "P-384", "x25519", "brainpoolP256r1",
 *  "ffdhe2048", the names of docs/reference/tls-key-exchange.md. False (and "" in @p out) for a
 *  key that is not of a TLS group. */
bool gw_tlsinfo_group(gw_tlskey_kind_t kind, unsigned bits, char *out, size_t cap);

/** The name of the signature algorithm of a certificate from the content of its DER OID @p oid
 *  (@p len bytes, without the tag and the length) into @p out: "ECDSA with SHA-384",
 *  "RSA with SHA-256", "RSASSA-PSS", "Ed25519", "ML-DSA-65". An OID without a name gives
 *  "OID <dotted form>"; an OID that does not decode gives "unknown". Data from the network: the
 *  function reads only @p len bytes, and @p out always ends with a NUL (cap > 0). */
void gw_tlsinfo_sig(const uint8_t *oid, size_t len, char *out, size_t cap);

#ifdef __cplusplus
}
#endif
