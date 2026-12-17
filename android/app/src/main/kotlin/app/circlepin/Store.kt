package app.circlepin

import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject

/** Household state (members, places, timeline, settings), kept fresh over the `/v1/live` WebSocket. */
class Store(private val core: Core) {
    val members = MutableStateFlow<List<Member>>(emptyList())
    val places = MutableStateFlow<List<Place>>(emptyList())
    val events = MutableStateFlow<List<EventItem>>(emptyList())
    val settings = MutableStateFlow<Settings?>(null)
    /** MapLibre style URL; the server decides (MAP_STYLE_URL), this is its default. */
    val mapStyleUrl = MutableStateFlow("https://tiles.openfreemap.org/styles/positron")
    val connected = MutableStateFlow(false)

    private var job: Job? = null

    fun start() {
        if (job?.isActive == true) return
        // A socket held open all day keeps the radio awake (the server pings every 30 s), which is the biggest
        // background battery cost. With push set up, FCM wakes the app for alerts, so only connect while it is on
        // screen. Without push the socket is the only alert path, so it stays up.
        job = core.scope.launch {
            core.visibleFlow.map { it || !Push.enabled }.distinctUntilChanged().collectLatest { wanted ->
                if (!wanted) return@collectLatest
                var wait = 3_000L
                while (isActive) {
                    val gotReady = runCatching { session() }.getOrDefault(false)
                    connected.value = false
                    delay(wait)
                    wait = if (gotReady) 3_000 else minOf(wait * 2, 300_000)
                }
            }
            connected.value = false
        }
    }

    fun stop() {
        job?.cancel()
        job = null
        connected.value = false
        members.value = emptyList(); places.value = emptyList(); events.value = emptyList(); settings.value = null
    }

    fun replace(m: Member) = members.update { list -> if (list.any { it.id == m.id }) list.map { if (it.id == m.id) m else it } else list + m }

    /** One WebSocket connection. Returns true if it got as far as `ready`. */
    private suspend fun session(): Boolean {
        val c = core.creds.value ?: return false
        val incoming = Channel<JSONObject>(Channel.UNLIMITED)
        val socket: WebSocket = Api.ws.newWebSocket(
            Request.Builder().url(Api.liveUrl(c.server)).build(),
            object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) {
                    webSocket.send(JSONObject().put("type", "auth").put("token", c.token).toString())
                }
                override fun onMessage(webSocket: WebSocket, text: String) {
                    runCatching { incoming.trySend(JSONObject(text)) }
                }
                override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { incoming.close() }
                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { incoming.close() }
            },
        )
        var ready = false
        try {
            for (msg in incoming) {
                when (msg.getString("type")) {
                    "ready" -> {
                        ready = true; connected.value = true
                        core.scope.launch { runCatching { refreshAll() } }
                    }
                    "member.updated" -> replace(parseMember(msg.getJSONObject("member")))
                    "members.changed" -> core.scope.launch { runCatching { refreshMembers() } }
                    "places.changed" -> core.scope.launch { runCatching { refreshPlaces() } }
                    "settings.changed" -> core.scope.launch { runCatching { refreshSettings() } }
                    "event.created" -> {
                        val e = parseEvent(msg.getJSONObject("event"))
                        events.update { listOf(e) + it.filterNot { x -> x.id == e.id } }
                        Notifier.maybeNotify(core, e)
                    }
                }
            }
        } finally {
            socket.cancel()
        }
        return ready
    }

    suspend fun refreshAll() {
        refreshMembers(); refreshPlaces(); refreshEvents(); refreshSettings(); refreshConfig()
    }

    suspend fun refreshMembers() { members.value = JSONArray(core.call("GET", "/v1/members")).map(::parseMember) }
    suspend fun refreshPlaces() { places.value = JSONArray(core.call("GET", "/v1/places")).map(::parsePlace) }
    suspend fun refreshEvents() { events.value = JSONArray(core.call("GET", "/v1/events?limit=50")).map(::parseEvent) }
    suspend fun refreshSettings() { settings.value = parseSettings(JSONObject(core.call("GET", "/v1/settings"))) }

    /** Older timeline entries (the API pages with `before=<ts>`). Returns false when there are no more. */
    suspend fun loadMoreEvents(): Boolean {
        val last = events.value.lastOrNull() ?: return false
        val more = JSONArray(core.call("GET", "/v1/events?limit=50&before=${last.ts}")).map(::parseEvent)
        events.update { it + more }
        return more.isNotEmpty()
    }

    private suspend fun refreshConfig() {
        val c = core.checkServer(core.creds.value?.server ?: return)
        c.optString("map_style_url").takeIf { it.isNotEmpty() }?.let { mapStyleUrl.value = it }
    }
}
