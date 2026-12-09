/* Issue #445 (refs #413): the names of the card "Security of the connections" (gw_tlsinfo). */
#include <string.h>

#include "gw_tlsinfo.h"
#include "unity.h"

void setUp(void) {}
void tearDown(void) {}

static void test_version(void)
{
    TEST_ASSERT_EQUAL_STRING("TLS 1.2", gw_tlsinfo_version(0x0303));
    TEST_ASSERT_EQUAL_STRING("TLS 1.3", gw_tlsinfo_version(0x0304));
    TEST_ASSERT_NULL(gw_tlsinfo_version(0x0302));   /* TLS 1.1: not in the build */
    TEST_ASSERT_NULL(gw_tlsinfo_version(0));
}

static void test_key(void)
{
    char k[GW_TLSINFO_KEY_MAX];
    gw_tlsinfo_key(GW_TLSKEY_EC_SECP_R1, 384, k, sizeof(k));
    TEST_ASSERT_EQUAL_STRING("EC P-384", k);
    gw_tlsinfo_key(GW_TLSKEY_EC_SECP_R1, 521, k, sizeof(k));
    TEST_ASSERT_EQUAL_STRING("EC P-521", k);
    gw_tlsinfo_key(GW_TLSKEY_EC_BRAINPOOL, 512, k, sizeof(k));
    TEST_ASSERT_EQUAL_STRING("EC brainpoolP512r1", k);
    gw_tlsinfo_key(GW_TLSKEY_EC_EDWARDS, 255, k, sizeof(k));
    TEST_ASSERT_EQUAL_STRING("Ed25519", k);
    gw_tlsinfo_key(GW_TLSKEY_EC_EDWARDS, 448, k, sizeof(k));
    TEST_ASSERT_EQUAL_STRING("Ed448", k);
    gw_tlsinfo_key(GW_TLSKEY_RSA, 2048, k, sizeof(k));
    TEST_ASSERT_EQUAL_STRING("RSA 2048", k);
    gw_tlsinfo_key(GW_TLSKEY_OTHER, 1312, k, sizeof(k));
    TEST_ASSERT_EQUAL_STRING("1312 bits", k);
    char s[4];
    gw_tlsinfo_key(GW_TLSKEY_EC_SECP_R1, 384, s, sizeof(s));
    TEST_ASSERT_EQUAL_STRING("EC ", s);   /* truncated, with its NUL */
}

/* The mark "256-bit curve": each elliptic curve of 256 bits, and nothing else. */
static void test_key_256(void)
{
    TEST_ASSERT_TRUE(gw_tlsinfo_key_256(GW_TLSKEY_EC_SECP_R1, 256));
    TEST_ASSERT_TRUE(gw_tlsinfo_key_256(GW_TLSKEY_EC_BRAINPOOL, 256));
    TEST_ASSERT_TRUE(gw_tlsinfo_key_256(GW_TLSKEY_EC_EDWARDS, 255));
    TEST_ASSERT_FALSE(gw_tlsinfo_key_256(GW_TLSKEY_EC_SECP_R1, 384));
    TEST_ASSERT_FALSE(gw_tlsinfo_key_256(GW_TLSKEY_EC_SECP_R1, 521));
    TEST_ASSERT_FALSE(gw_tlsinfo_key_256(GW_TLSKEY_EC_EDWARDS, 448));
    TEST_ASSERT_FALSE(gw_tlsinfo_key_256(GW_TLSKEY_RSA, 256));
    TEST_ASSERT_FALSE(gw_tlsinfo_key_256(GW_TLSKEY_OTHER, 256));
}

static void sig_is(const char *want, const uint8_t *oid, size_t len)
{
    char s[GW_TLSINFO_SIG_MAX];
    gw_tlsinfo_sig(oid, len, s, sizeof(s));
    TEST_ASSERT_EQUAL_STRING(want, s);
}

static void test_sig_names(void)
{
    static const uint8_t e384[] = {0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x04, 0x03, 0x03};
    static const uint8_t e256[] = {0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x04, 0x03, 0x02};
    static const uint8_t r256[] = {0x2A, 0x86, 0x48, 0x86, 0xF7, 0x0D, 0x01, 0x01, 0x0B};
    static const uint8_t pss[] = {0x2A, 0x86, 0x48, 0x86, 0xF7, 0x0D, 0x01, 0x01, 0x0A};
    static const uint8_t ed[] = {0x2B, 0x65, 0x70};
    static const uint8_t mldsa[] = {0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x03, 0x12};
    sig_is("ECDSA with SHA-384", e384, sizeof(e384));
    sig_is("ECDSA with SHA-256", e256, sizeof(e256));
    sig_is("RSA with SHA-256", r256, sizeof(r256));
    sig_is("RSASSA-PSS", pss, sizeof(pss));
    sig_is("Ed25519", ed, sizeof(ed));
    sig_is("ML-DSA-65", mldsa, sizeof(mldsa));
    /* a prefix of a known OID is not that OID */
    sig_is("OID 1.2.840.10045.4.3", e384, sizeof(e384) - 1);
}

static void test_sig_dotted(void)
{
    static const uint8_t sm2[] = {0x2A, 0x81, 0x1C, 0xCF, 0x55, 0x01, 0x83, 0x75};
    sig_is("OID 1.2.156.10197.1.501", sm2, sizeof(sm2));   /* SM2 with SM3: no name */
    static const uint8_t joint[] = {0x88, 0x37, 0x03};
    sig_is("OID 2.999.3", joint, sizeof(joint));   /* the first subidentifier above 80 */
    static const uint8_t open_end[] = {0x2A, 0x86};
    sig_is("unknown", open_end, sizeof(open_end));
    static const uint8_t lead80[] = {0x2A, 0x80, 0x01};
    sig_is("unknown", lead80, sizeof(lead80));
    static const uint8_t big[] = {0x2A, 0x90, 0x80, 0x80, 0x80, 0x00};   /* 2^32 */
    sig_is("unknown", big, sizeof(big));
    sig_is("unknown", NULL, 0);
    /* a small buffer: truncated, with its NUL */
    char s[8];
    gw_tlsinfo_sig(sm2, sizeof(sm2), s, sizeof(s));
    TEST_ASSERT_EQUAL_STRING("OID 1.2", s);
    gw_tlsinfo_sig(sm2, sizeof(sm2), s, 1);
    TEST_ASSERT_EQUAL_STRING("", s);
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_version);
    RUN_TEST(test_key);
    RUN_TEST(test_key_256);
    RUN_TEST(test_sig_names);
    RUN_TEST(test_sig_dotted);
    return UNITY_END();
}
