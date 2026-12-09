#include "support.h"

#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "gw_port.h"
#include "gw_tagdb.h"
#include "mb_rtu.h"
#include "spb.h"

/* ---------- files ---------- */

const char *support_read_file(const char *path, size_t *len)
{
    static char buf[64 * 1024];
    FILE *f = fopen(path, "rb");
    if (f == NULL) {
        fprintf(stderr, "cannot open %s\n", path);
        abort();
    }
    size_t n = fread(buf, 1, sizeof(buf) - 1, f);
    fclose(f);
    buf[n] = '\0';
    *len = n;
    return buf;
}

void support_appendf(char *buf, size_t cap, size_t *len, const char *fmt, ...)
{
    if (*len >= cap) {
        fprintf(stderr, "support_appendf: the buffer of %zu bytes is full\n", cap);
        abort();
    }
    va_list ap;
    va_start(ap, fmt);
    int r = vsnprintf(buf + *len, cap - *len, fmt, ap);
    va_end(ap);
    if (r < 0 || (size_t)r >= cap - *len) {
        fprintf(stderr, "support_appendf: the buffer of %zu bytes is too small\n", cap);
        abort();
    }
    *len += (size_t)r;
}

const gw_config_t *support_spec_config(void)
{
    static gw_config_t cfg;
    size_t len;
    const char *json = support_read_file(GW_SPEC_EXAMPLE, &len);
    gw_cfg_err_t err;
    if (!gw_config_parse(json, len, &cfg, &err)) {
        fprintf(stderr, "spec example rejected: %s\n", err.msg);
        abort();
    }
    return &cfg;
}

/* ---------- simulated slave ---------- */

static uint8_t s_resp[MB_ADU_MAX];
static size_t s_resp_len;
static size_t s_resp_pos;

void sim_reset(sim_slave_t *s, uint8_t unit)
{
    memset(s, 0, sizeof(*s));
    s->unit = unit;
    s_resp_len = s_resp_pos = 0;
}

static uint16_t rd16(const uint8_t *p)
{
    return (uint16_t)((p[0] << 8) | p[1]);
}

static void respond(size_t len)
{
    uint16_t crc = mb_crc16(s_resp, len);
    s_resp[len] = (uint8_t)crc;
    s_resp[len + 1] = (uint8_t)(crc >> 8);
    s_resp_len = len + 2;
    s_resp_pos = 0;
}

static void respond_exception(uint8_t fc, uint8_t code)
{
    s_resp[1] = fc | 0x80u;
    s_resp[2] = code;
    respond(3);
}

static int sim_write(void *ctx, const uint8_t *d, size_t len)
{
    sim_slave_t *s = ctx;
    s->requests++;
    s_resp_len = s_resp_pos = 0;
    s->clock_us += len * 1146u;  /* ~ one 11-bit char at 9600 baud */
    if (len < 4 || mb_crc16(d, len - 2) != (uint16_t)(d[len - 2] | (d[len - 1] << 8))) {
        fprintf(stderr, "sim: master sent a bad CRC\n");
        abort();
    }
    if (s->offline || d[0] != s->unit || (s->mute_fc != 0 && d[1] == s->mute_fc)) {
        return 0;
    }
    uint8_t fc = d[1];
    uint16_t addr = rd16(&d[2]);
    uint16_t qty = rd16(&d[4]);
    s->last_fc = fc;
    if (fc == MB_FC_WRITE_SINGLE_COIL || fc == MB_FC_WRITE_SINGLE_REGISTER ||
        fc == MB_FC_WRITE_MULTIPLE_COILS || fc == MB_FC_WRITE_MULTIPLE_REGISTERS) {
        s->last_write_fc = fc;
    }
    s_resp[0] = s->unit;
    s_resp[1] = fc;
    if (s->exception) {
        respond_exception(fc, s->exception);
    } else if (fc == MB_FC_WRITE_SINGLE_COIL || fc == MB_FC_WRITE_SINGLE_REGISTER) {
        if (addr >= 256) {
            respond_exception(fc, 2);
        } else {
            if (fc == MB_FC_WRITE_SINGLE_COIL) {
                s->coils[addr] = qty == 0xFF00u;
            } else {
                s->holding[addr] = qty;
            }
            memcpy(s_resp, d, 6);
            respond(6);
        }
    } else if (addr + qty > 256) {
        respond_exception(fc, 2);
    } else if (fc == MB_FC_READ_COILS || fc == MB_FC_READ_DISCRETE_INPUTS) {
        const bool *src = fc == MB_FC_READ_COILS ? s->coils : s->discrete;
        uint8_t nb = (uint8_t)((qty + 7) / 8);
        memset(&s_resp[3], 0, nb);
        for (uint16_t i = 0; i < qty; i++) {
            if (src[addr + i]) {
                s_resp[3 + i / 8] |= (uint8_t)(1u << (i % 8));
            }
        }
        s_resp[2] = nb;
        respond(3u + nb);
    } else if (fc == MB_FC_READ_HOLDING_REGISTERS || fc == MB_FC_READ_INPUT_REGISTERS) {
        const uint16_t *src = fc == MB_FC_READ_HOLDING_REGISTERS ? s->holding : s->input;
        s_resp[2] = (uint8_t)(qty * 2);
        for (uint16_t i = 0; i < qty; i++) {
            s_resp[3 + 2 * i] = (uint8_t)(src[addr + i] >> 8);
            s_resp[4 + 2 * i] = (uint8_t)src[addr + i];
        }
        respond(3u + 2u * qty);
    } else if (fc == MB_FC_WRITE_MULTIPLE_COILS) {
        for (uint16_t i = 0; i < qty; i++) {
            s->coils[addr + i] = (d[7 + i / 8] >> (i % 8)) & 1u;
        }
        memcpy(s_resp, d, 6);
        respond(6);
    } else if (fc == MB_FC_WRITE_MULTIPLE_REGISTERS) {
        for (uint16_t i = 0; i < qty; i++) {
            s->holding[addr + i] = rd16(&d[7 + 2 * i]);
        }
        memcpy(s_resp, d, 6);
        respond(6);
    } else {
        respond_exception(fc, 1);
    }
    if (s_resp_len > 0 && s->wrong_unit > 0) {
        s->wrong_unit--;
        s_resp[0] = (uint8_t)(s->unit + 1);
        respond(s_resp_len - 2);
    }
    if (s_resp_len > 0 && s->crc_errors > 0) {
        s->crc_errors--;
        s_resp[s_resp_len - 1] ^= 0x5Au;
    }
    return 0;
}

static int sim_read(void *ctx, uint8_t *d, size_t len, uint32_t timeout_ms)
{
    sim_slave_t *s = ctx;
    size_t avail = s_resp_len - s_resp_pos;
    size_t n = avail < len ? avail : len;
    memcpy(d, &s_resp[s_resp_pos], n);
    s_resp_pos += n;
    s->clock_us += n < len ? (uint64_t)timeout_ms * 1000u : n * 1146u;
    return (int)n;
}

static void sim_flush(void *ctx)
{
    (void)ctx;
    s_resp_pos = s_resp_len;
}

static void sim_delay(void *ctx, uint32_t us)
{
    sim_slave_t *s = ctx;
    s->delay_total_us += us;
    s->clock_us += us;
}

static uint64_t sim_now(void *ctx)
{
    return ((sim_slave_t *)ctx)->clock_us;
}

mb_transport_t sim_transport(sim_slave_t *s)
{
    mb_transport_t t = {
        .write = sim_write,
        .read = sim_read,
        .flush = sim_flush,
        .delay_us = sim_delay,
        .now_us = sim_now,
        .on_attempt = NULL,
        .ctx = s,
    };
    return t;
}

/* ---------- recorder ---------- */

recorder_t g_rec;

static int rec_publish(void *ctx, const char *topic, const uint8_t *data, size_t len, int qos,
                       bool retain)
{
    (void)ctx;
    if (g_rec.count >= REC_MAX || g_rec.publish_fails) {
        return -1;
    }
    if (g_rec.too_large_topic != NULL && strstr(topic, g_rec.too_large_topic) != NULL) {
        g_rec.too_large++;
        return GW_NODE_PUBLISH_TOO_LARGE;
    }
    rec_msg_t *m = &g_rec.msgs[g_rec.count++];
    snprintf(m->topic, sizeof(m->topic), "%s", topic);
    memcpy(m->payload, data, len);
    m->len = len;
    m->qos = qos;
    m->retain = retain;
    return 0;
}

static bool rec_set_do(void *ctx, uint8_t index, bool on)
{
    (void)ctx;
    if (on) {
        g_rec.dout |= (uint8_t)(1u << index);
    } else {
        g_rec.dout &= (uint8_t)~(1u << index);
    }
    gw_tagdb_set_do(g_rec.dout, gw_port_time_ms());
    return true;
}

static bool rec_request_write(void *ctx, uint16_t tag, const gw_tag_value_t *value)
{
    (void)ctx;
    if (g_rec.write_queue_full) {
        return false;
    }
    g_rec.writes++;
    if (g_rec.room_limited && g_rec.room > 0) {
        g_rec.room--;
    }
    g_rec.last_write_tag = tag;
    g_rec.last_write_value = value->value;
    g_rec.last_write = *value;
    return true;
}

static void rec_set_scan_rate(void *ctx, uint32_t ms)
{
    (void)ctx;
    g_rec.scan_rate_calls++;
    g_rec.scan_rate = ms;
}

static size_t rec_write_room(void *ctx)
{
    (void)ctx;
    return g_rec.room_limited ? g_rec.room : 64;
}

static void rec_reboot(void *ctx)
{
    (void)ctx;
    g_rec.reboots++;
}

static void rec_firmware_update(void *ctx, const char *url)
{
    (void)ctx;
    g_rec.fw_updates++;
    g_rec.fw_sha_at_update = g_rec.fw_sha_set;
    g_rec.fw_url_arg = url;
    g_rec.fw_at_count = g_rec.count;
    g_rec.fw_at_dout = g_rec.dout;
    snprintf(g_rec.fw_url, sizeof(g_rec.fw_url), "%s", url);
}

static void rec_firmware_sha256(void *ctx, const uint8_t *sha)
{
    (void)ctx;
    g_rec.fw_shas++;
    g_rec.fw_sha_set = sha != NULL;
    if (sha != NULL) {
        memcpy(g_rec.fw_sha, sha, sizeof(g_rec.fw_sha));
    }
}

static void rec_boot_other(void *ctx)
{
    (void)ctx;
    g_rec.boot_others++;
    g_rec.boot_at_count = g_rec.count;
    g_rec.boot_at_dout = g_rec.dout;
    g_rec.boot_at_fw_updates = g_rec.fw_updates;
}

void recorder_default_diag(void)
{
    g_rec.diag = (gw_node_diag_t){.uptime_s = 12, .free_heap = 150000, .min_free_heap = 140000,
                                  .largest_block = 110592, .free_psram = 8290000,
                                  .has_rssi = true, .rssi_valid = false};
}

static void rec_diagnostics(void *ctx, gw_node_diag_t *out)
{
    (void)ctx;
    *out = g_rec.diag;
}

gw_node_ops_t recorder_ops(void)
{
    gw_node_ops_t ops = {
        .publish = rec_publish,
        .set_do = rec_set_do,
        .request_write = rec_request_write,
        .write_room = rec_write_room,
        .set_scan_rate = rec_set_scan_rate,
        .reboot = rec_reboot,
        .firmware_update = rec_firmware_update,
        .firmware_sha256 = rec_firmware_sha256,
        .boot_other = rec_boot_other,
        .diagnostics = rec_diagnostics,
        .ctx = NULL,
    };
    return ops;
}

void support_node_buffer(gw_node_t *n)
{
    /* a few nodes may live at once (spb_dump): one buffer each, from a small pool */
    static uint8_t pool[4][GW_SPB_PAYLOAD_MAX];
    static size_t next;
    gw_node_set_buffer(n, pool[next++ % 4], GW_SPB_PAYLOAD_MAX);
}

void recorder_clear(void)
{
    gw_node_diag_t diag = g_rec.diag;
    memset(&g_rec, 0, sizeof(g_rec));
    g_rec.diag = diag;   /* the node's conditions stay as the test set them */
}

/* ---------- decoding ---------- */

static void fill_dec(dec_metric_t *o, const spb_rx_metric_t *m)
{
    memset(o, 0, sizeof(*o));
    o->has_alias = m->has_alias;
    o->has_ref = m->tmpl.has_ref;
    memcpy(o->ref, m->tmpl.ref, sizeof(o->ref));
    o->is_definition = m->tmpl.is_definition;
    o->members = m->tmpl.members;
    o->params = m->tmpl.params;
    if (m->name) {
        o->has_name = true;
        snprintf(o->name, sizeof(o->name), "%s", m->name);
    }
    o->alias = m->alias;
    o->has_datatype = m->has_datatype;
    o->datatype = m->datatype;   /* 0 when absent (DATA, #159) */
    o->is_null = m->is_null;
    o->is_historical = m->is_historical;
    o->kind = m->kind;
    o->timestamp = m->timestamp;
    if (m->kind == SPB_VAL_LONG) {
        o->u64 = m->v.l;
    }
    if (m->kind == SPB_VAL_BYTES) {
        o->bytes_len = m->v.bytes.len;
        memcpy(o->bytes, m->v.bytes.data, m->v.bytes.len);
    } else if (m->kind == SPB_VAL_STRING) {
        snprintf(o->str, sizeof(o->str), "%s", m->v.s);
    } else {
        spb_rx_number(m, m->datatype, &o->num);
    }
    o->prop_count = m->prop_count;
    const spb_rx_prop_t *p = spb_rx_prop(m, "Quality");
    if (p != NULL && p->kind == SPB_VAL_INT) {
        o->has_quality = true;
        o->quality = (int32_t)p->v.i;
    }
    if ((p = spb_rx_prop(m, "engUnit")) != NULL && p->kind == SPB_VAL_STRING) {
        snprintf(o->eng_unit, sizeof(o->eng_unit), "%s", p->s);
    }
    if ((p = spb_rx_prop(m, "engLow")) != NULL && p->kind == SPB_VAL_FLOAT) {
        o->has_eng_low = true;
        o->eng_low = p->v.f;
    }
    if ((p = spb_rx_prop(m, "engHigh")) != NULL && p->kind == SPB_VAL_FLOAT) {
        o->has_eng_high = true;
        o->eng_high = p->v.f;
    }
}

static bool dec_cb(void *ctx, const spb_rx_metric_t *m)
{
    decoded_t *d = ctx;
    if (d->count >= DEC_MAX) {
        return false;
    }
    fill_dec(&d->m[d->count++], m);
    return true;
}

static bool dec_member_cb(void *ctx, const spb_rx_metric_t *m)
{
    decoded_t *d = ctx;
    if (d->mem_count >= DEC_MAX) {
        return false;
    }
    fill_dec(&d->mem[d->mem_count++], m);
    return true;
}

/* #251: a Template parameter */
static bool dec_param_cb(void *ctx, const spb_rx_param_t *p)
{
    decoded_t *d = ctx;
    if (d->param_count >= DEC_PARAMS) {
        return false;
    }
    dec_param_t *o = &d->par[d->param_count++];
    memset(o, 0, sizeof(*o));
    if (p->name != NULL) {
        o->has_name = true;
        snprintf(o->name, sizeof(o->name), "%s", p->name);
    }
    o->has_type = p->has_type;
    o->type = p->type;
    o->kind = p->value.kind;
    switch (p->value.kind) {
    case SPB_VAL_INT:
        o->i = p->value.v.i;
        break;
    case SPB_VAL_LONG:
        o->l = p->value.v.l;
        break;
    case SPB_VAL_FLOAT:
        o->num = p->value.v.f;
        break;
    case SPB_VAL_DOUBLE:
        o->num = p->value.v.d;
        break;
    case SPB_VAL_BOOL:
        o->num = p->value.v.b ? 1.0 : 0.0;
        break;
    case SPB_VAL_STRING:
        snprintf(o->str, sizeof(o->str), "%s", p->value.v.s);
        break;
    default:
        break;
    }
    return true;
}

bool decode_payload(const uint8_t *buf, size_t len, decoded_t *out)
{
    memset(out, 0, sizeof(*out));
    spb_rx_header_t hdr;
    const spb_decoder_t d = {.metric = dec_cb, .member = dec_member_cb, .param = dec_param_cb,
                             .ctx = out};
    if (!spb_decode_with(buf, len, &hdr, &d)) {
        return false;
    }
    out->has_seq = hdr.has_seq;
    out->seq = hdr.seq;
    out->timestamp = hdr.timestamp;
    return true;
}

int decoded_find_alias(const decoded_t *d, uint64_t alias)
{
    for (size_t i = 0; i < d->count; i++) {
        if (d->m[i].alias == alias) {
            return (int)i;
        }
    }
    return -1;
}

int decoded_find_name(const decoded_t *d, const char *name)
{
    for (size_t i = 0; i < d->count; i++) {
        if (d->m[i].has_name && strcmp(d->m[i].name, name) == 0) {
            return (int)i;
        }
    }
    return -1;
}

/* ---------- hand-encoded payloads ---------- */

static size_t put_varint(uint8_t *out, uint64_t v)
{
    size_t n = 0;
    do {
        out[n] = (uint8_t)(v & 0x7Fu);
        v >>= 7;
        if (v != 0) {
            out[n] |= 0x80u;
        }
        n++;
    } while (v != 0);
    return n;
}

static size_t put_bytes(uint8_t *out, uint8_t key, const void *data, size_t len)
{
    size_t n = 0;
    out[n++] = key;
    n += put_varint(&out[n], len);
    memcpy(&out[n], data, len);
    return n + len;
}

size_t raw_payload(uint8_t *out, size_t cap, const raw_metric_t *m, size_t count)
{
    static uint8_t metric[1024];
    size_t n = 0;
    out[n++] = 0x08;   /* timestamp = 1 */
    out[n++] = 0x01;
    for (size_t i = 0; i < count; i++) {
        size_t k = 0;
        if (m[i].name != NULL) {
            k += put_bytes(&metric[k], 0x0A, m[i].name, strlen(m[i].name));   /* 1: name */
        }
        if (m[i].has_alias) {
            metric[k++] = 0x10;                                               /* 2: alias */
            k += put_varint(&metric[k], m[i].alias);
        }
        if (!m[i].no_datatype) {
            metric[k++] = 0x20;                                               /* 4: datatype */
            k += put_varint(&metric[k], m[i].datatype);
        }
        if (m[i].kind == RAW_DOUBLE) {
            metric[k++] = 0x69;                                               /* 13: double */
            memcpy(&metric[k], &m[i].num, 8);
            k += 8;
        } else if (m[i].kind == RAW_BOOL) {
            metric[k++] = 0x70;                                               /* 14: boolean */
            metric[k++] = m[i].num != 0.0 ? 1u : 0u;
        } else if (m[i].kind == RAW_FLOAT) {
            float f = (float)m[i].num;
            metric[k++] = 0x65;                                               /* 12: float */
            memcpy(&metric[k], &f, 4);
            k += 4;
        } else {
            k += put_bytes(&metric[k], 0x7A, m[i].str, strlen(m[i].str));    /* 15: string */
        }
        if (n + k + 8 > cap) {
            fprintf(stderr, "raw_payload: buffer too small\n");
            abort();
        }
        n += put_bytes(&out[n], 0x12, metric, k);                             /* 2: metrics */
    }
    return n;
}
