package io.voxa.mobile

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

internal object Whisper {
    init { System.loadLibrary("voxa") }
    external fun transcribe(model: String, pcm: ShortArray, language: String, id: Long): ByteArray?
    external fun cancel(id: Long)
}

/** All model IO and inference run on the same serial worker. No audio files. */
private object Model {
    const val NAME = "ggml-base-q5_1.bin"
    const val DIGEST = "422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898"
    private const val SIZE = 59707625L
    private var verified: File? = null
    private fun verifiedSize(file: File) = file.isFile && file.length() == SIZE
    private fun valid(file: File): Boolean {
        if (!verifiedSize(file)) return false
        val sha = MessageDigest.getInstance("SHA-256")
        file.inputStream().buffered().use { input ->
            val bytes = ByteArray(64 * 1024)
            while (true) {
                val n = input.read(bytes)
                if (n < 0) break
                sha.update(bytes, 0, n)
            }
        }
        return sha.digest().joinToString("") { "%02x".format(it) } == DIGEST
    }
    fun path(context: Context): String {
        verified?.let { if (verifiedSize(it)) return it.absolutePath }
        val file = File(context.noBackupFilesDir, NAME)
        if (!valid(file)) {
            val part = File(context.noBackupFilesDir, "$NAME.part")
            try {
                context.assets.open(NAME).use { source ->
                    part.outputStream().use { source.copyTo(it, 64 * 1024) }
                }
                if (!valid(part) || !part.renameTo(file)) throw IOException("Model check failed")
            } finally { part.delete() }
        }
        verified = file
        return file.absolutePath
    }
}

/** One recorder shared by the dashboard, keyboard and explicit volume-button holds. */
class Dictation(
    context: Context,
    private val onStatus: (String) -> Unit,
    private val onResult: (String) -> Unit
) {
    private class Request(val id: Long, val language: String) {
        @Volatile var stopping = false
        @Volatile var cancelled = false
        @Volatile var decoding = false
    }
    companion object {
        private const val RATE = 16000
        private const val MAX = RATE * 60
        private val ids = AtomicLong()
        private val owner = AtomicReference<Request?>()
        private val worker = Executors.newSingleThreadExecutor()
    }
    private val app = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private var job: Request? = null
    private var closed = false
    val busy: Boolean get() = job != null
    val listening: Boolean get() = job?.stopping == false

    fun start() {
        if (closed || busy) return
        if (app.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            onStatus("Allow microphone access in Voxa")
            return
        }
        val request = Request(ids.incrementAndGet(), Prefs.code(app))
        if (!owner.compareAndSet(null, request)) {
            onStatus("Microphone busy. Try again in a moment.")
            return
        }
        job = request
        onStatus("Starting microphone…")
        worker.execute { run(request) }
    }

    fun stop() {
        val current = job ?: return
        if (current.stopping) return
        current.stopping = true
        onStatus("Transcribing…")
    }

    fun cancel() {
        val current = job ?: return
        job = null
        current.cancelled = true
        current.stopping = true
        if (current.decoding) Whisper.cancel(current.id)
        if (!closed) onStatus("Cancelled")
    }

    fun close() {
        closed = true
        cancel()
    }

    private fun status(request: Request, message: String) = main.post {
        if (job === request && !request.cancelled && (!request.stopping || message != "Listening…"))
            onStatus(message)
    }

    private fun run(request: Request) {
        var result = ""
        var error = "No speech detected. Try again."
        var samples: ShortArray? = null
        try {
            if (request.cancelled) return
            val data = capture(request)
            samples = data
            if (request.cancelled) return
            if (data.size < RATE / 3) {
                error = "Recording too short. Speak a little longer."
                return
            }
            if (!hasSignal(data)) return
            request.stopping = true
            status(request, "Transcribing…")
            val model = Model.path(app)
            if (request.cancelled) return
            // Resolve the library on this worker before enabling native cancellation.
            val engine = Whisper
            request.decoding = true
            if (request.cancelled) return
            val bytes = engine.transcribe(model, data, request.language, request.id)
            if (request.cancelled) return
            if (bytes == null) {
                error = "Transcription failed. Try a shorter recording."
                return
            }
            val raw = bytes.toString(Charsets.UTF_8)
            bytes.fill(0)
            if ('\uFFFD' in raw || raw.isBlank()) return
            val prefs = Prefs.preferences(app)
            val formatted = Formatter.apply(raw, request.language, prefs.getBoolean("format", true),
                prefs.getString("dictionary", "").orEmpty(), prefs.getString("snippets", "").orEmpty())
            if (formatted.length > 16000) error = "Text too long. Use a shorter snippet."
            else result = formatted
        } catch (e: IOException) {
            error = "Cannot load Whisper. Check free space or reinstall."
        } catch (e: SecurityException) {
            error = "Allow microphone access in Voxa"
        } catch (e: LinkageError) {
            error = "Speech engine unavailable on this phone"
        } catch (e: Exception) {
            error = "Recording interrupted. Try again."
        } finally {
            samples?.fill(0)
            owner.compareAndSet(request, null)
            main.post {
                if (job === request && !request.cancelled && !closed) {
                    job = null
                    if (result.isBlank()) onStatus(error) else {
                        onResult(result)
                        if (!closed && job == null) onStatus("Ready")
                    }
                }
            }
        }
    }

    @Suppress("MissingPermission")
    private fun capture(request: Request): ShortArray {
        val size = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT)
        check(size > 0)
        val pcm = ShortArray(MAX)
        val screen = app.getSystemService(PowerManager::class.java)!!
        val audio = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE,
            AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(size, 8192))
        try {
            check(audio.state == AudioRecord.STATE_INITIALIZED)
            if (request.stopping || !screen.isInteractive) return ShortArray(0)
            audio.startRecording()
            check(audio.recordingState == AudioRecord.RECORDSTATE_RECORDING)
            status(request, "Listening…")
            val until = SystemClock.elapsedRealtime() + 60000L
            var count = 0
            while (!request.stopping && count < MAX && SystemClock.elapsedRealtime() < until) {
                check(screen.isInteractive)
                val read = audio.read(pcm, count, minOf(MAX - count, 640), AudioRecord.READ_NON_BLOCKING)
                if (read < 0) throw IllegalStateException()
                if (read == 0) Thread.sleep(10) else count += read
            }
            return if (request.cancelled) ShortArray(0) else pcm.copyOf(count)
        } finally {
            pcm.fill(0)
            try { if (audio.recordingState == AudioRecord.RECORDSTATE_RECORDING) audio.stop() }
            finally { audio.release() }
        }
    }

    // Suppress silence and isolated taps before invoking the decoder.
    private fun hasSignal(samples: ShortArray): Boolean {
        var loud = 0
        for (offset in samples.indices step 320) {
            var energy = 0L
            for (i in offset until minOf(offset + 320, samples.size)) {
                val v = samples[i].toLong()
                energy += v * v
            }
            if (energy > 320L * 95 * 95 && ++loud >= 5) return true
        }
        return false
    }
}
