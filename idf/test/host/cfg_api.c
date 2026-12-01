/*
 * Issue #310: the configuration side of the REST API for the browser tests of the web UI
 * (idf/test/web/mock_api.mjs). The mock server runs this program for each PUT /api/config and
 * GET /api/config, so the validation, the JSON paths and the messages of the errors and the
 * warnings, the split of the secrets and the export with masked secrets are the ones of gw_core,
 * not a copy in JavaScript. The probe makes sure that the full configuration of the tests
 * (idf/test/web/fixtures/config-full.json) has each key that the parser accepts (#221).
 *
 *   cfg_api validate <file> [<secrets>]  {"ok":false,"error","path","line","column"} or
 *                                        {"ok":true,"warnings":[...],"warning_count",
 *                                         "doc":<document without secrets>,"secrets":{...}}
 *   cfg_api export <file> [<secrets>]    the document of GET /api/config (secrets masked)
 *   cfg_api probe <file> <gw_config.c>   {"missing":[...],"maps":[...],"objects","candidates"};
 *                                        exit status 1 when "missing" is not empty
 *
 * <secrets>: the stored secrets that are set, a list of mqtt, wifi and web with commas ("-" =
 * none). Only the presence of a secret changes the answers. The paths of the probe have "[]"
 * for an array index, as gw_cfgschema.h.
 */
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "cJSON.h"
#include "gw_cfgdoc.h"
#include "gw_config.h"

static gw_config_t s_cfg;

static char *read_all(const char *path, size_t *len)
{
    FILE *f = fopen(path, "rb");
    if (f == NULL) {
        perror(path);
        exit(2);
    }
    size_t cap = 4096, n = 0;
    char *buf = malloc(cap);
    size_t got;
    while (buf != NULL && (got = fread(buf + n, 1, cap - n - 1, f)) > 0) {
        n += got;
        if (cap - n < 2) {
            cap *= 2;
            char *b = realloc(buf, cap);
            if (b == NULL) {
                free(buf);
                buf = NULL;
            } else {
                buf = b;
            }
        }
    }
    fclose(f);
    if (buf == NULL) {
        fprintf(stderr, "%s: no memory\n", path);
        exit(2);
    }
    buf[n] = '\0';
    *len = n;
    return buf;
}

static void secrets_of(const char *list, gw_secrets_t *s)
{
    memset(s, 0, sizeof(*s));
    if (list == NULL) {
        return;
    }
    if (strstr(list, "mqtt") != NULL) {
        snprintf(s->mqtt_password, sizeof(s->mqtt_password), "stored-mqtt");
    }
    if (strstr(list, "wifi") != NULL) {
        snprintf(s->wifi_password, sizeof(s->wifi_password), "stored-wifi");
    }
    if (strstr(list, "web") != NULL) {
        /* only its presence counts: the export masks it, an update keeps it */
        snprintf(s->web_password_hash, sizeof(s->web_password_hash), "stored-hash");
    }
}

static void print_json(cJSON *o)
{
    char *t = cJSON_PrintUnformatted(o);
    if (t == NULL) {
        fprintf(stderr, "no memory\n");
        exit(2);
    }
    puts(t);
    cJSON_free(t);
    cJSON_Delete(o);
}

typedef struct {
    cJSON *list;
    size_t sent;
} lint_ctx_t;

static bool lint_cb(void *ctx, gw_lint_level_t level, const char *path, const char *msg)
{
    lint_ctx_t *l = ctx;
    (void)level;
    cJSON *w = cJSON_CreateObject();
    cJSON_AddStringToObject(w, "path", path);
    cJSON_AddStringToObject(w, "message", msg);
    cJSON_AddItemToArray(l->list, w);
    return ++l->sent < GW_CONFIG_LINT_MAX;
}

static int cmd_validate(const char *file, const char *secrets)
{
    size_t len;
    char *json = read_all(file, &len);
    gw_secrets_t stored;
    secrets_of(secrets, &stored);
    gw_cfgdoc_t doc;
    gw_cfg_err_t err;
    memset(&err, 0, sizeof(err));
    cJSON *out = cJSON_CreateObject();
    if (!gw_cfgdoc_apply(json, len, GW_CFGDOC_UPDATE, &stored, &s_cfg, &doc, &err)) {
        cJSON_AddFalseToObject(out, "ok");
        cJSON_AddStringToObject(out, "error", err.msg);
        cJSON_AddStringToObject(out, "path", err.path);
        cJSON_AddNumberToObject(out, "line", err.line);
        cJSON_AddNumberToObject(out, "column", err.column);
    } else {
        cJSON_AddTrueToObject(out, "ok");
        lint_ctx_t l = {.list = cJSON_AddArrayToObject(out, "warnings")};
        size_t n = gw_config_lint(&s_cfg, lint_cb, &l);
        cJSON_AddNumberToObject(out, "warning_count", (double)n);
        cJSON_AddStringToObject(out, "doc", doc.doc);
        cJSON *s = cJSON_AddObjectToObject(out, "secrets");
        cJSON_AddBoolToObject(s, "mqtt", doc.secrets.mqtt_password[0] != '\0');
        cJSON_AddBoolToObject(s, "wifi", doc.secrets.wifi_password[0] != '\0');
        cJSON_AddBoolToObject(s, "web", doc.new_web_password ||
                                            doc.secrets.web_password_hash[0] != '\0');
        gw_cfgdoc_free(&doc);
    }
    free(json);
    print_json(out);
    return 0;
}

static int cmd_export(const char *file, const char *secrets)
{
    size_t len, out_len;
    char *json = read_all(file, &len);
    gw_secrets_t stored;
    secrets_of(secrets, &stored);
    gw_cfg_err_t err;
    char *text = gw_cfgdoc_export(json, len, &stored, &out_len, &err);
    free(json);
    if (text == NULL) {
        cJSON *o = cJSON_CreateObject();
        cJSON_AddFalseToObject(o, "ok");
        cJSON_AddStringToObject(o, "error", err.msg);
        print_json(o);
        return 1;
    }
    fwrite(text, 1, out_len, stdout);
    gw_cfgdoc_free_text(text);
    return 0;
}

/* ---------- the probe (#221) ---------- */

typedef struct {
    char **names;
    size_t n;
} names_t;

static bool names_has(const names_t *s, const char *x)
{
    for (size_t i = 0; i < s->n; i++) {
        if (strcmp(s->names[i], x) == 0) {
            return true;
        }
    }
    return false;
}

static void names_add(names_t *s, const char *x)
{
    if (names_has(s, x)) {
        return;
    }
    char **a = (char **)realloc((void *)s->names, (s->n + 1) * sizeof(*a));
    char *d = strdup(x);
    if (a == NULL || d == NULL) {
        fprintf(stderr, "no memory\n");
        exit(2);
    }
    s->names = a;
    s->names[s->n++] = d;
}

static void names_free(names_t *s)
{
    for (size_t i = 0; i < s->n; i++) {
        free(s->names[i]);
    }
    free((void *)s->names);
    s->names = NULL;
    s->n = 0;
}

/* The candidates: each string literal of the parser source that can be a key (small letters,
 * digits and "_"). More candidates than keys are no problem: the parser refuses the others. */
static void candidates(const char *src, names_t *out)
{
    for (const char *p = strchr(src, '"'); p != NULL; p = strchr(p, '"')) {
        const char *e = strchr(p + 1, '"');
        if (e == NULL) {
            break;
        }
        size_t n = (size_t)(e - p - 1);
        bool ok = n > 0 && n < 64 && p[1] >= 'a' && p[1] <= 'z';
        for (size_t i = 1; ok && i <= n; i++) {
            char c = p[i];
            ok = (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_';
        }
        if (ok) {
            char k[64];
            memcpy(k, p + 1, n);
            k[n] = '\0';
            names_add(out, k);
        }
        p = e + 1;
    }
}

typedef struct {
    cJSON *root;
    const names_t *cand;
    names_t seen;      /* "<pattern>|<key>": a key that the document has */
    names_t allowed;   /* "<pattern>|<key>": a key that the parser accepts */
    names_t tried;     /* "<pattern>|<key>": a probe that ran (an object of the same pattern
                        * gives the same answer) */
    names_t maps;      /* the patterns of the objects that accept any key */
    unsigned objects;
} probe_t;

/* True when the parser refuses the document with the added key @p key at @p path. */
static bool refused_as_unknown(probe_t *pr, cJSON *obj, const char *path, const char *key)
{
    cJSON_AddItemToObject(obj, key, cJSON_CreateNull());
    char *text = cJSON_PrintUnformatted(pr->root);
    cJSON_DeleteItemFromObjectCaseSensitive(obj, key);
    if (text == NULL) {
        fprintf(stderr, "no memory\n");
        exit(2);
    }
    gw_cfg_err_t err;
    memset(&err, 0, sizeof(err));
    bool ok = gw_config_parse(text, strlen(text), &s_cfg, &err);
    cJSON_free(text);
    char want[GW_CFG_PATH_SIZE + 64];
    snprintf(want, sizeof(want), "%s%s%s", path, path[0] != '\0' ? "." : "", key);
    return !ok && strstr(err.msg, "unknown key") != NULL && strcmp(err.path, want) == 0;
}

static void probe_object(probe_t *pr, cJSON *obj, const char *path, const char *pattern)
{
    pr->objects++;
    char pk[256];
    for (const cJSON *it = obj->child; it != NULL; it = it->next) {
        snprintf(pk, sizeof(pk), "%s|%s", pattern, it->string);
        names_add(&pr->seen, pk);
    }
    if (!refused_as_unknown(pr, obj, path, "zz_not_a_key")) {
        names_add(&pr->maps, pattern[0] != '\0' ? pattern : "$");
    } else {
        for (size_t i = 0; i < pr->cand->n; i++) {
            const char *k = pr->cand->names[i];
            snprintf(pk, sizeof(pk), "%s|%s", pattern, k);
            if (names_has(&pr->tried, pk) || cJSON_GetObjectItemCaseSensitive(obj, k) != NULL) {
                continue;
            }
            names_add(&pr->tried, pk);
            if (!refused_as_unknown(pr, obj, path, k)) {
                names_add(&pr->allowed, pk);
            }
        }
    }
    for (cJSON *it = obj->child; it != NULL; it = it->next) {
        char p[256], pat[256];
        snprintf(p, sizeof(p), "%s%s%s", path, path[0] != '\0' ? "." : "", it->string);
        snprintf(pat, sizeof(pat), "%s%s%s", pattern, pattern[0] != '\0' ? "." : "", it->string);
        if (cJSON_IsObject(it)) {
            probe_object(pr, it, p, pat);
        } else if (cJSON_IsArray(it)) {
            int i = 0;
            for (cJSON *el = it->child; el != NULL; el = el->next, i++) {
                if (cJSON_IsObject(el)) {
                    char pe[280], pate[280];
                    snprintf(pe, sizeof(pe), "%s[%d]", p, i);
                    snprintf(pate, sizeof(pate), "%s[]", pat);
                    probe_object(pr, el, pe, pate);
                }
            }
        }
    }
}

static int cmd_probe(const char *file, const char *source)
{
    size_t len, slen;
    char *json = read_all(file, &len);
    char *src = read_all(source, &slen);
    gw_cfg_err_t err;
    if (!gw_config_parse(json, len, &s_cfg, &err)) {
        fprintf(stderr, "%s: the parser refuses it: %s\n", file, err.msg);
        free(json);
        free(src);
        return 1;
    }
    names_t cand = {0};
    candidates(src, &cand);
    probe_t pr = {.root = cJSON_Parse(json), .cand = &cand};
    probe_object(&pr, pr.root, "", "");
    cJSON *out = cJSON_CreateObject();
    cJSON *miss = cJSON_AddArrayToObject(out, "missing");
    for (size_t i = 0; i < pr.allowed.n; i++) {
        if (!names_has(&pr.seen, pr.allowed.names[i])) {
            char k[256];
            snprintf(k, sizeof(k), "%s", pr.allowed.names[i]);
            char *bar = strchr(k, '|');
            *bar = '\0';
            char full[300];
            snprintf(full, sizeof(full), "%s%s%s", k, k[0] != '\0' ? "." : "", bar + 1);
            cJSON_AddItemToArray(miss, cJSON_CreateString(full));
        }
    }
    int status = cJSON_GetArraySize(miss) > 0 ? 1 : 0;
    cJSON *maps = cJSON_AddArrayToObject(out, "maps");
    for (size_t i = 0; i < pr.maps.n; i++) {
        cJSON_AddItemToArray(maps, cJSON_CreateString(pr.maps.names[i]));
    }
    cJSON_AddNumberToObject(out, "objects", pr.objects);
    cJSON_AddNumberToObject(out, "candidates", (double)cand.n);
    cJSON_Delete(pr.root);
    names_free(&pr.seen);
    names_free(&pr.allowed);
    names_free(&pr.tried);
    names_free(&pr.maps);
    names_free(&cand);
    free(json);
    free(src);
    print_json(out);
    return status;
}

int main(int argc, char **argv)
{
    if (argc >= 3 && strcmp(argv[1], "validate") == 0) {
        return cmd_validate(argv[2], argc > 3 ? argv[3] : NULL);
    }
    if (argc >= 3 && strcmp(argv[1], "export") == 0) {
        return cmd_export(argv[2], argc > 3 ? argv[3] : NULL);
    }
    if (argc == 4 && strcmp(argv[1], "probe") == 0) {
        return cmd_probe(argv[2], argv[3]);
    }
    fprintf(stderr, "usage: %s validate|export <file> [mqtt,wifi,web] | probe <file> <gw_config.c>\n",
            argv[0]);
    return 2;
}
