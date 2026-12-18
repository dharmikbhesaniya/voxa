#include <jni.h>
#include "Recognize.hpp"

extern "C" JNIEXPORT void JNICALL
Java_io_voxa_mobile_Whisper_cancel(JNIEnv *, jobject, jlong id) {
    auto prior = voxa::cancelledThrough.load();
    while (prior < id && !voxa::cancelledThrough.compare_exchange_weak(prior, id)) {}
}

extern "C" JNIEXPORT jbyteArray JNICALL
Java_io_voxa_mobile_Whisper_transcribe(JNIEnv *env, jobject, jstring path, jshortArray samples,
                                      jstring language, jlong id) {
    const auto length = env->GetArrayLength(samples);
    if (length < 4000 || length > 16000 * 60) return nullptr;
    try {
        std::vector<jshort> pcm(length);
        env->GetShortArrayRegion(samples, 0, length, pcm.data());
        if (env->ExceptionCheck()) return nullptr;
        const char *model = env->GetStringUTFChars(path, nullptr);
        if (!model) return nullptr;
        const char *lang = env->GetStringUTFChars(language, nullptr);
        std::string text;
        bool ok = false;
        if (lang) {
            try {
                ok = voxa::recognize(model, pcm.data(), length, lang, id, text);
            } catch (...) { ok = false; }
            env->ReleaseStringUTFChars(language, lang);
        }
        env->ReleaseStringUTFChars(path, model);
        std::fill(pcm.begin(), pcm.end(), 0);
        if (!ok || text.size() > 32768) return nullptr;
        // A byte array preserves standard UTF-8, including supplementary characters.
        auto bytes = env->NewByteArray(static_cast<jsize>(text.size()));
        if (bytes) env->SetByteArrayRegion(bytes, 0, static_cast<jsize>(text.size()),
                                         reinterpret_cast<const jbyte *>(text.data()));
        return bytes;
    } catch (...) { return nullptr; }
}
