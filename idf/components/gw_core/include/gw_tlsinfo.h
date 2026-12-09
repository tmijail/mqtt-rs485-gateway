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

/** The values of one TLS handshake (#445): the card Security of the connections reads them. */
typedef struct {
    bool done;           /* the handshake succeeded: the fields below are its values */
    bool kx;             /* it had a key agreement (not a TLS 1.2 resumption) */
    uint8_t kx_kind;     /* gw_tlskey_kind_t of the ephemeral key of its last key agreement */
    uint16_t kx_bits;
    uint16_t version;    /* the version number of mbedTLS: 0x0303, 0x0304 */
} gw_tlshs_t;

/** The record of the handshakes of one connection (#445): the last handshake that succeeded, and
 *  the handshake that runs now. The IDF side (gw_tlsconn.c) gives it the events of its wraps. */
typedef struct {
    gw_tlshs_t last;     /* all 0 while a handshake runs and after one that failed */
    bool in;             /* inside a handshake */
    bool kx;             /* the key agreement of the handshake that runs */
    uint8_t kind;
    uint16_t bits;
} gw_tlsrec_t;

/** The result of one call of the handshake function. */
typedef enum { GW_TLSREC_OK, GW_TLSREC_AGAIN, GW_TLSREC_FAILED } gw_tlsrec_result_t;

/** A new connection: no value of an earlier connection stays. */
void gw_tlsrec_begin(gw_tlsrec_t *r);

/** A call of the handshake function. False after a handshake that succeeded: a call for a
 *  post-handshake message (a NewSessionTicket of TLS 1.3), which changes nothing. True: the call
 *  is a part of a new handshake, or of the handshake that waits for data. Then `last` is empty
 *  (gw_tlsrec_begin or a failure cleared it), and a key agreement of an earlier call of the same
 *  handshake stays. */
bool gw_tlsrec_enter(gw_tlsrec_t *r);

/** A key agreement with an ephemeral key of @p kind and @p bits. Only inside a handshake; the
 *  last one wins (a HelloRetryRequest). */
void gw_tlsrec_kx(gw_tlsrec_t *r, gw_tlskey_kind_t kind, unsigned bits);

/** The end of a call that gw_tlsrec_enter() accepted, with its @p result and, for
 *  GW_TLSREC_OK, the TLS @p version. */
void gw_tlsrec_leave(gw_tlsrec_t *r, gw_tlsrec_result_t result, uint16_t version);

/** The group of the handshake @p h into @p out ("P-384"); false when it is not known (no
 *  handshake, no key agreement, a key of no TLS group). @p is_256: the mark "256-bit curve". */
bool gw_tlsinfo_hs_group(const gw_tlshs_t *h, char *out, size_t cap, bool *is_256);

/** One HTTPS session of the web server (#445): its socket and the values of its handshake. A
 *  table of them gives the row "Web UI" of the card for the session of a request. */
typedef struct {
    int fd;              /* the socket + 1; 0: a free entry */
    gw_tlshs_t hs;
} gw_tlssess_t;

/** The session of the socket @p fd closed: its entry in the table @p t of @p n is free. */
void gw_tlssess_close(gw_tlssess_t *t, size_t n, int fd);

/** A new session of the socket @p fd with the handshake @p hs: an earlier entry of @p fd is
 *  replaced, else the first free entry. When no entry is free (a close that the server did not
 *  report), the entry @p *next (mod @p n) is replaced and @p *next increments. */
void gw_tlssess_open(gw_tlssess_t *t, size_t n, unsigned *next, int fd, const gw_tlshs_t *hs);

/** The handshake of the session of the socket @p fd, NULL when the table has none. */
const gw_tlshs_t *gw_tlssess_find(const gw_tlssess_t *t, size_t n, int fd);

/** The name of the signature algorithm of a certificate from the content of its DER OID @p oid
 *  (@p len bytes, without the tag and the length) into @p out: "ECDSA with SHA-384",
 *  "RSA with SHA-256", "RSASSA-PSS", "Ed25519", "ML-DSA-65". An OID without a name gives
 *  "OID <dotted form>"; an OID that does not decode gives "unknown". Data from the network: the
 *  function reads only @p len bytes, and @p out always ends with a NUL (cap > 0). */
void gw_tlsinfo_sig(const uint8_t *oid, size_t len, char *out, size_t cap);

#ifdef __cplusplus
}
#endif
