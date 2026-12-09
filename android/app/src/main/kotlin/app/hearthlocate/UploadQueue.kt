package app.hearthlocate

import android.net.ConnectivityManager
import android.net.Network
import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.time.Instant

/**
 * Offline queue. Every fix is written to disk first, then uploaded oldest-first in batches.
 * The server is idempotent per (device, ts), so retrying is always safe.
 */
class UploadQueue(private val core: Core) {
    val size = MutableStateFlow(0)
    val lastUpload = MutableStateFlow<Instant?>(null)
    val lastError = MutableStateFlow<String?>(null)

    private val file = File(core.ctx.filesDir, "position-queue.json")
    private val items = ArrayDeque<Fix>()
    private val mutex = Mutex()
    private var retry: Job? = null
    private var backoffMs = 5_000L

    private companion object { const val BATCH = 200; const val MAX_KEPT = 20_000 }

    init {
        runCatching { JSONArray(file.readText()).map(::parseFix).forEach(items::addLast) }
        size.value = items.size
        val cm = core.ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        cm.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) { flush() }
        })
    }

    fun add(fix: Fix) {
        core.scope.launch {
            mutex.withLock {
                items.addLast(fix)
                while (items.size > MAX_KEPT) items.removeFirst()
                persist()
            }
            flush()
        }
    }

    fun clear() {
        core.scope.launch { mutex.withLock { items.clear(); persist() } }
    }

    fun flush() {
        core.scope.launch { mutex.withLock { flushLocked() } }
    }

    private suspend fun flushLocked() {
        retry?.cancel()
        while (items.isNotEmpty() && core.creds.value != null) {
            val batch = items.take(BATCH)
            val body = JSONObject()
                .put("location_permission", Sys.locationName(core.ctx) ?: "denied")
                .put("positions", JSONArray(batch.map { it.toJson() }))
            try {
                val resp = JSONObject(core.call("POST", "/v1/positions", body))
                repeat(batch.size) { items.removeFirst() }
                persist()
                lastUpload.value = Instant.now(); lastError.value = null; backoffMs = 5_000
                if (resp.optBoolean("paused")) {            // server says we're paused: stop sending
                    items.clear(); persist()
                    core.scope.launch { runCatching { core.store.refreshMembers() } }
                    break
                }
            } catch (e: ApiError) {
                lastError.value = e.message
                if (e.status == 401) break                   // signed out by Core.call
                if (e.status in 400..499 && e.status != 429) {   // the server will never accept this batch
                    core.note("Dropped ${batch.size} fixes the server rejected: ${e.message}")
                    repeat(batch.size) { items.removeFirst() }; persist()
                } else { scheduleRetry(); break }
            } catch (e: IOException) {
                lastError.value = "Offline: ${e.message}"
                scheduleRetry(); break
            }
        }
        size.value = items.size
    }

    private fun scheduleRetry() {
        size.value = items.size
        retry = core.scope.launch { delay(backoffMs); backoffMs = minOf(backoffMs * 2, 300_000); flush() }
    }

    private suspend fun persist() {
        size.value = items.size
        withContext(Dispatchers.IO) { file.writeText(JSONArray(items.map { it.toJson() }).toString()) }
    }
}
