/* Persistent storage: the configuration
 * document (CFG-1, CFG-2): /cfg/config.json on the LittleFS "storage"
 * partition. The default embedded in the firmware is used only when that file
 * does not exist; an unmountable partition, an unreadable, empty or oversized
 * file, or an invalid document are errors.
 *
 * The secrets of the document (mqtt.password, network.wifi.password and the hash of
 * web.password) live in NVS, not in the file (gw_cfgdoc.h). New documents (CFG-4, CFG-6)
 * are validated and written atomically (temporary file + rename). */
#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "esp_err.h"
#include "sdkconfig.h"
#include "gw_cfgdoc.h"
#include "gw_certs.h"
#include "gw_cfgprev.h"
#include "gw_config.h"

#ifdef __cplusplus
extern "C" {
#endif

/** Issue #144 item 4: this boot is in safe mode (repeated crashes). Before gw_storage_init():
 *  no NVS migration starts (as for a new image on trial). */
void gw_storage_safe_mode(void);

/** Initialise NVS (erasing it if its layout is from another IDF version). */
esp_err_t gw_storage_init(void);

/**
 * Load and validate the configuration. @p source receives a description of
 * where it came from. Returns false, with the reason in @p err, if the file
 * cannot be used or the document is invalid: the caller must then not start.
 */
bool gw_storage_load_config(gw_config_t *cfg, gw_cfg_err_t *err, const char **source);

/**
 * Validate a new configuration document (gw_cfgdoc update rules for the secrets) and,
 * unless @p dry_run, store it: secrets to NVS, the document without them to
 * /cfg/config.json, atomically. It takes effect at the next restart.
 * Returns ESP_OK; ESP_ERR_INVALID_ARG (invalid document: @p err has the message and the
 * JSON path or line and column), ESP_ERR_INVALID_SIZE (over CONFIG_GW_CONFIG_MAX_BYTES),
 * ESP_ERR_NO_MEM, or another error if storing failed (@p err says what).
 * Safe from any task; one save at a time.
 */
esp_err_t gw_storage_save_config(const char *json, size_t len, bool dry_run, gw_cfg_err_t *err);

/**
 * Issue #109: gw_storage_save_config(), and with @p discard_copy, in the boot without NVS where
 * LittleFS does not mount and may hold the copy of an NVS migration
 * (docs/reference/commissioning-and-secrets.md#the-nvs-migration-in-the-qemu-build), the save is
 * not refused: LittleFS is formatted and the copy is lost (whatever only it had: secrets, the
 * commissioning password). The operator's explicit way out of that state.
 */
esp_err_t gw_storage_save_config_ex(const char *json, size_t len, bool dry_run, bool discard_copy,
                                    gw_cfg_err_t *err);

/**
 * #169: gw_storage_save_config_ex() that also gives the warnings of gw_config_lint() for the
 * accepted configuration (#169, #289): when the result is ESP_OK, it calls gw_config_lint() with @p lint and @p ctx
 * (after the save lock and the document are released, before the configuration is freed) and
 * puts the count in @p count. Without @p lint, nothing more.
 */
esp_err_t gw_storage_save_config_lint(const char *json, size_t len, bool dry_run,
                                      bool discard_copy, gw_cfg_err_t *err, gw_lint_cb_t lint,
                                      void *ctx, size_t *count);

/**
 * Issue #144 item 3: a copy of the "since" schema report of the stored configuration, as the
 * last load or save of this boot accepted it. False when there is none (a configuration that
 * this firmware rejected or did not load: recovery, safe mode, commissioning).
 */
bool gw_storage_config_schema(gw_schema_report_t *out);

/**
 * #141: true after a configuration was saved in this boot (not a dry run). @p hash gets
 * gw_sfspill_cfg_hash() of the configuration saved last. Before the restart that applies it,
 * the gateway compares it with the hash of the running ring: with another hash the next boot
 * starts a new ring, so the RAM ring is not moved to the card. Safe from any task.
 */
bool gw_storage_saved_cfg_hash(uint32_t *hash);

/* ---------- issue #146: the configuration from before an update (gw_cfgprev.h) ----------
 * /cfg/config.prev.json holds the document from before the first change after an update; the
 * NVS record "cfg_prev" holds its version, schema, time and the hash of the document after it.
 * A save captures it when the record is armed (gw_storage_save_config). */

/** The record (false: none). */
bool gw_storage_cfgprev_get(gw_cfgprev_t *out);

/** At the confirmation of an update: arm the record for @p other, the version of the image
 *  that ran before (@p running: the confirmed one). */
void gw_storage_cfgprev_arm(const char *other, const char *running);

/** gw_cfgprev_hash() of /cfg/config.json; false when there is no file. */
bool gw_storage_config_hash(uint32_t *hash);

/** The JSON paths that differ between config.prev.json and config.json (gw_cfgprev_diff()).
 *  (size_t)-1 when a file cannot be read or parsed (@p out says why). */
size_t gw_storage_cfgprev_diff(char *out, size_t cap);

/** Before the restart into an earlier image: config.prev.json becomes config.json when
 *  config.json still has the hash @p hash (else ESP_ERR_INVALID_STATE: it changed during the
 *  update). config.json is kept as config.next.json, for gw_storage_cfgprev_undo(). The record
 *  is disarmed. @p why gives the reason of a failure. */
esp_err_t gw_storage_cfgprev_restore(uint32_t hash, char *why, size_t cap);

/** The earlier image cannot boot after all: config.next.json becomes config.json again. */
esp_err_t gw_storage_cfgprev_undo(void);

/** The restore button of the web UI (recovery mode): config.prev.json is validated as at the
 *  boot (with the stored secrets), then it becomes config.json (config.json is kept as
 *  config.next.json); the caller restarts. ESP_ERR_NOT_FOUND: there is none;
 *  ESP_ERR_INVALID_ARG: this firmware rejects it (@p err); ESP_ERR_INVALID_STATE: refused by
 *  the commit hook (the trial of a new image, @p err). */
esp_err_t gw_storage_cfgprev_restore_checked(gw_cfg_err_t *err);

/**
 * The stored document (or the embedded default if there is no file) for export, with every
 * secret masked. NULL with the reason in @p err. Release with gw_storage_free().
 */
char *gw_storage_export_config(size_t *len, gw_cfg_err_t *err);

#define GW_COMMISSION_PW_LEN 12

/**
 * The device's commissioning password: random, created at the first boot (and after a
 * factory reset), kept in NVS. It opens the web UI for user "admin" while no web password
 * is configured and protects the commissioning access point (NET-5).
 */
void gw_storage_commissioning_password(char out[GW_COMMISSION_PW_LEN + 1]);

/**
 * CFG-3 / NET-5, issue #120: store a new web password set through the claim window: its salted
 * PBKDF2 hash (gw_auth.h, CFG-7) goes to NVS with the other secrets and to @p hash (@p cap
 * bytes, at least GW_PWHASH_SIZE) for the running web server. The configuration document does
 * not change. ESP_ERR_INVALID_STATE after a factory reset; an NVS error otherwise (then @p hash
 * is ""). Safe from any task; it waits for a configuration save to end.
 */
esp_err_t gw_storage_set_web_password(const char *password, char *hash, size_t cap);

/**
 * Issue #280: remove the web password: its hash and the PMK of the access point, in the order of
 * issue #269 (the PMK first). The configuration document and the other secrets do not change.
 * After the next restart, the commissioning password opens the web UI for "admin" again.
 * ESP_ERR_NOT_FOUND when no web password is stored; ESP_ERR_INVALID_STATE after a factory reset;
 * an NVS error otherwise. Safe from any task; it waits for a configuration save to end.
 */
esp_err_t gw_storage_clear_web_password(void);

/** Issue #94: true in an encrypted build whose NVS is not encrypted yet: unencrypted this boot (a
 *  new firmware on trial keeps it as the previous image left it, or there was no place for the
 *  reset-safe copy), or no NVS this boot with a migration copy pending. The next boot of a
 *  confirmed image migrates (gw_fw restarts once after confirming one). */
bool gw_storage_nvs_encryption_pending(void);

/** Issue #104: true when the next boot of a confirmed image will encrypt the NVS: this one stays
 *  unencrypted only because the image is on trial (with LittleFS mounted for the reset-safe copy),
 *  or a migration copy is pending. False when the next boot could not migrate either (no
 *  LittleFS, an unreadable NVS page): a restart for it would be wasted. */
bool gw_storage_nvs_migrates_next_boot(void);

/** Issue #94: why this boot has no NVS at all (a migration copy pending or unreadable, an NVS
 *  page unreadable, ...), NULL when that is not the case. For the shell. */
const char *gw_storage_nvs_unavailable_why(void);

/** Issue #102: the NVS partition holds (or may hold, with a migration pending) encrypted NVS: an
 *  image without NVS encryption would erase it. False in a build without NVS encryption and
 *  while this boot keeps the unencrypted NVS (a new image on trial, no LittleFS). */
bool gw_storage_nvs_encrypted_on_flash(void);

/** CFG-7: true when NVS (and with it the secrets) is encrypted (CONFIG_NVS_ENCRYPTION,
 *  HMAC key in eFuse). Development builds without it keep the secrets in plain NVS. */
bool gw_storage_secrets_encrypted(void);

/** Issue #64: the web server's certificate and private key (PEM), kept with the secrets in
 *  NVS (encrypted only with CONFIG_NVS_ENCRYPTION). False if there is none yet. */
bool gw_storage_get_web_tls(char *cert, size_t cert_cap, char *key, size_t key_cap);

/** #205: gw_storage_get_web_tls() of the certificate in use (@p pending false) or of the
 *  certificate that waits for the restart (@p pending true), with its source in @p src ("" when
 *  none is stored). @p key NULL: the key is not read. */
bool gw_storage_get_web_tls_ex(bool pending, char *cert, size_t cert_cap, char *key,
                               size_t key_cap, char *src, size_t src_cap);

/** Store the certificate in use: its PEM, its key and its source ("first-boot", "new",
 *  "loaded"). */
esp_err_t gw_storage_set_web_tls(const char *cert, const char *key, const char *src);

/** #205: store the certificate that waits for the restart (the next boot uses it).
 *  ESP_ERR_INVALID_SIZE: the NVS has not sufficient free entries (gw_webcert_nvs_need); the
 *  certificate that waits does not change. */
esp_err_t gw_storage_set_web_tls_pending(const char *cert, const char *key, const char *src);

/** #205: discard the certificate that waits for the restart. ESP_ERR_NOT_FOUND: there is none. */
esp_err_t gw_storage_erase_web_tls_pending(void);

/** Secrets currently stored (empty strings when none). */
void gw_storage_get_secrets(gw_secrets_t *out);

void gw_storage_free(void *ptr);

/**
 * CFG-5: format the LittleFS partition and erase NVS (configuration, secrets, the
 * commissioning password), then mark the device for commissioning. The caller restarts.
 * ESP_ERR_INVALID_STATE: refused by the commit hook, nothing erased.
 * Issue #266: the steps and their markers are in gw_freset.h. After a power cut, or with another
 * error (a step failed), the reset stays pending and the next boot goes on with it.
 */
esp_err_t gw_storage_factory_reset(void);

/** Issue #266: a factory reset started and is not complete (a power cut, or a step failed).
 *  While it is true, no configuration is loaded or saved. After gw_storage_init(). */
bool gw_storage_factory_reset_pending(void);

/** Issue #266, at boot, before the mode is selected: does the remaining steps of a pending
 *  factory reset. ESP_OK: complete, the caller restarts (the next boot is commissioning mode).
 *  ESP_ERR_NOT_FOUND: nothing was pending. Another error: a step failed again, the reset stays
 *  pending and gw_storage_load_config() rejects (recovery mode). */
esp_err_t gw_storage_factory_reset_resume(void);

/**
 * True after a factory reset until a configuration is saved (or flashed): the gateway then
 * boots into commissioning mode instead of the embedded example configuration.
 */
bool gw_storage_commissioning_pending(void);

/**
 * Issue #280: a blank LittleFS partition (a new board, or a flash with a full erase and no
 * LittleFS image, as the install tool of #219 does): write the factory marker, then format the
 * partition, so that this boot is commissioning mode and never the example configuration
 * (gw_freset_adopt_blank). Call it one time at the boot, after a pending factory reset was
 * completed and before gw_storage_commissioning_pending(). True when it formatted the partition.
 */
bool gw_storage_adopt_blank(void);

/** Remember the network (and web port) of a configuration that was accepted, for recovery.
 *  Issue #144 item 8: only from a confirmed image in normal mode, as records that an earlier
 *  image reads (gw_lkgnet.h). */
void gw_storage_save_last_good(const gw_config_t *cfg);

/**
 * Configuration to run the network and the web server with when the stored one was
 * rejected or is absent (CFG-3 recovery, CFG-5 commissioning): the network and web port of
 * the last valid configuration, or DHCP on Ethernet and port 80. Nothing else is set.
 */
void gw_storage_recovery_config(gw_config_t *cfg);

/** Largest file next to config.json that gw_storage_read_file() reads: a PEM file (gw_certs.h). */
#define GW_STORAGE_FILE_MAX GW_PEM_FILE_MAX_BYTES

/**
 * Whole file /cfg/<@p name> (a TLS certificate or key, MQTT-4/5), NUL terminated, in PSRAM
 * when present. NULL with the reason (Spanish, with the path) in @p why. Release with
 * gw_storage_free(). The partition must have been mounted by gw_storage_load_config().
 */
char *gw_storage_read_file(const char *name, size_t *len, char *why, size_t why_cap);

/** #221: @p name can name a file that the operator loads next to config.json (a PEM file): the
 *  rules of gw_config_file_name_ok(), not a .json file and not a temporary file. */
bool gw_storage_user_file_name_ok(const char *name);

/** #221: @p cb gets each such file of the LittleFS partition, with its size. Returns the count. */
size_t gw_storage_list_files(void (*cb)(void *ctx, const char *name, size_t size), void *ctx);

/**
 * #221: write the file @p name next to config.json (temporary file and rename: never a mix).
 * Without @p replace, an existing file is not changed (ESP_ERR_INVALID_STATE). The reason of an
 * error is in @p why.
 */
esp_err_t gw_storage_write_file(const char *name, const void *data, size_t len, bool replace,
                                char *why, size_t why_cap);

/** #221: remove the file @p name next to config.json (a PEM file). ESP_ERR_NOT_FOUND when it is
 *  not there. The reason of an error is in @p why. */
esp_err_t gw_storage_delete_file(const char *name, char *why, size_t why_cap);

/** #221: the size of the LittleFS partition and the bytes in use. False if it is not mounted. */
bool gw_storage_fs_info(size_t *total, size_t *used);

/** #221: the PEM files that the saved document names (/cfg/config.json, or the embedded default
 *  when there is no file), also when the firmware rejects it. False when it cannot be read or is
 *  not JSON: then nobody can tell which files it uses. */
bool gw_storage_file_refs(gw_filerefs_t *out);

/**
 * Small state of the local I/O kept in NVS (IO-3 outputs to hold across a restart, IO-4 pulse
 * counters, #217 run hours, ...): blob @p key of @p len bytes, 192 at most. Written only when it
 * changed (flash wear).
 * Refused (ESP_ERR_INVALID_STATE) after gw_storage_factory_reset(), so nothing of the old
 * device survives the reset through a late write (for example at the restart).
 */
esp_err_t gw_storage_set_blob(const char *key, const void *data, size_t len);

/** Read blob @p key of exactly @p len bytes into @p out; false (out untouched) if absent. */
bool gw_storage_get_blob(const char *key, void *out, size_t len);

#define GW_STORAGE_STR_MAX 128   /* gw_storage_set_str(): with the NUL */

/** Issue #144 item 5: NVS string @p key (shorter than GW_STORAGE_STR_MAX), written only when it
 *  changed; refused after gw_storage_factory_reset() like gw_storage_set_blob(). */
esp_err_t gw_storage_set_str(const char *key, const char *value);

/** NVS string @p key into @p out (@p cap bytes with the NUL); false if absent or longer. */
bool gw_storage_get_str(const char *key, char *out, size_t cap);

/**
 * Issue #135: the boot found the PSRAM of the board. The firmware assumes it: without it the
 * board runs only the fault mode (main: network, web server and shell, to report the fault).
 * Only the QEMU build without PSRAM (CONFIG_GW_EMU_NO_PSRAM) runs the gateway without it.
 */
bool gw_storage_psram(void);

/**
 * Issue #135: memory for the gateway's own buffers (configuration, Sparkplug engine, TLS,
 * transfers, shell and web buffers): the PSRAM, and never internal RAM as a fallback when the
 * PSRAM is full. Without PSRAM (the fault mode, the QEMU build without PSRAM): internal RAM.
 * Free with heap_caps_free(). Never in the polling, encoding or publish path (REL-2).
 */
void *gw_storage_malloc(size_t size);
void *gw_storage_calloc(size_t n, size_t size);
void *gw_storage_realloc(void *p, size_t size);

/**
 * Zeroed allocation (gw_storage_calloc) for a large structure that lives for the whole run
 * (configuration, Sparkplug engine). Logs where it landed under @p what. NULL if there is no
 * room. Boot time only (REL-2).
 */
void *gw_storage_big_alloc(size_t size, const char *what);

/** Issue #99: what a commit hook is asked about. */
typedef enum {
    GW_STORAGE_COMMIT_CONFIG = 0,    /* a new configuration is about to be stored (not dry run) */
    GW_STORAGE_COMMIT_FACTORY_RESET, /* a factory reset is about to erase everything */
} gw_storage_commit_t;

/** Called before the change is made, which a restart then puts into effect; non-ESP_OK (with the
 *  reason in English in @p why) refuses a configuration (ESP_ERR_INVALID_STATE: HTTP 409). A
 *  factory reset is refused only on ESP_ERR_INVALID_STATE and goes on otherwise. */
typedef esp_err_t (*gw_storage_commit_hook_t)(gw_storage_commit_t what, char *why, size_t cap);

/** Issue #144 item 1: gw_fw refuses a configuration save during the trial of a new image (the
 *  restart would roll it back); a factory reset stays allowed. One hook. */
void gw_storage_set_commit_hook(gw_storage_commit_hook_t hook);

/** Issue #80: the smallest "largest free internal block" seen at the peak of a configuration
 *  validation (gw_storage_save_config), 0 if none ran yet. */
size_t gw_storage_validation_min_block(void);

#if CONFIG_GW_IO_SIMULATED
/** Emulator only (issue #84): the next configuration validation keeps its buffers for @p ms at
 *  its peak, so the E2E can make a TLS handshake happen during it. */
void gw_storage_sim_hold_validation(uint32_t ms);

/** Emulator only (issue #266): the next factory reset stops after @p step (gw_freset_step_t) and
 *  writes nothing more, as after a power cut; the E2E then ends QEMU. -1: no stop. */
void gw_storage_sim_reset_cut(int step);
#endif

#ifdef __cplusplus
}
#endif
