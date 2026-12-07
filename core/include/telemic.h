#ifndef TELEMIC_H
#define TELEMIC_H

#include <stdbool.h>
#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct TelemicReceiver TelemicReceiver;
typedef struct TelemicSender TelemicSender;

typedef void (*TelemicPcmCallback)(const float *samples, size_t count, void *ctx);

void telemic_string_free(char *ptr);

/* Receiver */
TelemicReceiver *telemic_receiver_start(
    const char *config_json,
    bool use_macos_driver,
    TelemicPcmCallback pcm_cb,
    void *ctx
);
char *telemic_receiver_snapshot_json(const TelemicReceiver *r);
void telemic_receiver_decide(const TelemicReceiver *r, const char *peer_id, bool approve);
void telemic_receiver_select(const TelemicReceiver *r, const char *peer_id);
void telemic_receiver_set_muted(const TelemicReceiver *r, const char *peer_id, bool muted);
void telemic_receiver_set_gain(const TelemicReceiver *r, const char *peer_id, float gain);
void telemic_receiver_forget(const TelemicReceiver *r, const char *peer_id);
void telemic_receiver_stop_and_free(TelemicReceiver *r);

/* Sender */
TelemicSender *telemic_sender_connect(const char *config_json);
void telemic_sender_push_pcm(const TelemicSender *s, const float *samples, size_t count);
char *telemic_sender_status_json(const TelemicSender *s);
void telemic_sender_disconnect_and_free(TelemicSender *s);

#ifdef __cplusplus
}
#endif

#endif /* TELEMIC_H */
