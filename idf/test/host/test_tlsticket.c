/* Issue #448: the key rotation of the TLS session tickets (gw_tlsticket.c). */
#include "gw_tlsticket.h"
#include "unity.h"

void setUp(void) {}
void tearDown(void) {}

static void test_kept_inside_the_lifetime(void)
{
    TEST_ASSERT_TRUE(gw_tlsticket_key_kept(1000, 1000, 3600));
    TEST_ASSERT_TRUE(gw_tlsticket_key_kept(4599, 1000, 3600));
}

static void test_rotated_at_the_end_of_the_lifetime(void)
{
    TEST_ASSERT_FALSE(gw_tlsticket_key_kept(4600, 1000, 3600));
    TEST_ASSERT_FALSE(gw_tlsticket_key_kept(100000, 1000, 3600));   /* a step forward */
}

static void test_rotated_after_a_step_back_of_the_clock(void)
{
    /* the clock before the time of the key: ssl_ticket.c makes a new key at once */
    TEST_ASSERT_FALSE(gw_tlsticket_key_kept(999, 1000, 3600));
    TEST_ASSERT_FALSE(gw_tlsticket_key_kept(-5, 1000, 3600));
}

static void test_no_rotation_without_a_lifetime(void)
{
    TEST_ASSERT_FALSE(gw_tlsticket_key_kept(1000, 1000, 0));
}

static void test_large_values(void)
{
    /* a key of 1970 (before SNTP) and a time of 2026: rotated */
    TEST_ASSERT_FALSE(gw_tlsticket_key_kept(1796642879, 10, 86400));
    TEST_ASSERT_TRUE(gw_tlsticket_key_kept(1796642879, 1796642879 - 86399, 86400));
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_kept_inside_the_lifetime);
    RUN_TEST(test_rotated_at_the_end_of_the_lifetime);
    RUN_TEST(test_rotated_after_a_step_back_of_the_clock);
    RUN_TEST(test_no_rotation_without_a_lifetime);
    RUN_TEST(test_large_values);
    return UNITY_END();
}
