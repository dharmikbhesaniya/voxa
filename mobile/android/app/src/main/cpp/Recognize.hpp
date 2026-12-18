#pragma once
#include "whisper.h"
#include <algorithm>
#include <atomic>
#include <cstdint>
#include <memory>
#include <string>
#include <vector>

namespace voxa {
// One worker in the app process. Monotonic ids also catch cancellation
// before the native decoder begins a request.
inline std::atomic<int64_t> cancelledThrough{0};
inline bool aborted(void *id) {
    return cancelledThrough.load() >= *static_cast<int64_t *>(id);
}
inline bool recognize(const char *model, const int16_t *pcm, size_t n,
                      const char *language, int64_t id, std::string &out) {
    if (n < 4000 || n > 16000 * 60 || aborted(&id)) return false;
    auto options = whisper_context_default_params();
    options.use_gpu = false;
    std::unique_ptr<whisper_context, decltype(&whisper_free)> session(
        whisper_init_from_file_with_params(model, options), &whisper_free);
    if (!session || aborted(&id)) return false;

    auto params = whisper_full_default_params(WHISPER_SAMPLING_GREEDY);
    params.n_threads = 4;
    params.language = language;
    params.greedy.best_of = 1;
    params.no_context = true;
    params.translate = false;
    params.print_realtime = params.print_progress = params.print_timestamps = params.print_special = false;
    params.suppress_nst = true;
    params.temperature_inc = 0.f;
    params.abort_callback = aborted;
    params.abort_callback_user_data = &id;
    // Whisper expects mono 16kHz PCM normalized to [-1,1].
    std::vector<float> input(n);
    std::transform(pcm, pcm + n, input.begin(), [](int16_t x){return x / 32768.f;});
    int status = whisper_full(session.get(), params, input.data(), static_cast<int>(n));
    std::fill(input.begin(), input.end(), 0.f);
    if (status != 0 || aborted(&id)) return false;
    for (int i=0; i<whisper_full_n_segments(session.get()); ++i) {
        if (whisper_full_get_segment_no_speech_prob(session.get(), i) < 0.85f)
            out.append(whisper_full_get_segment_text(session.get(), i));
    }
    return true;
}
}  // namespace voxa
