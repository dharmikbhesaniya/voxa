package io.voxa.mobile

/** Service and dashboard callbacks run on the main thread in the same process. */
internal object ShortcutState {
    private val listeners = mutableSetOf<() -> Unit>()

    fun add(listener: () -> Unit) { listeners.add(listener) }
    fun remove(listener: () -> Unit) { listeners.remove(listener) }
    fun changed() = listeners.toList().forEach { it() }
}
