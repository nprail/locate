package app.hearthlocate

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch

@Composable
fun ActivityScreen(modifier: Modifier = Modifier) {
    val events by core.store.events.collectAsStateWithLifecycle()
    val members by core.store.members.collectAsStateWithLifecycle()
    var exhausted by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    LazyColumn(modifier.statusBarsPadding(), contentPadding = androidx.compose.foundation.layout.PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        item { Text("Activity", fontSize = 32.sp, fontWeight = FontWeight.Bold, modifier = Modifier.padding(bottom = 8.dp)) }
        if (events.isEmpty()) item { Text("Nothing yet. Arrivals, departures and sharing changes show up here.", color = MaterialTheme.colorScheme.onSurfaceVariant) }
        items(events, key = { it.id }) { e ->
            val who = members.firstOrNull { it.id == e.userId }
            Card {
                Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Avatar(who?.name ?: "?", e.userId, null, 40.dp, who?.avatarAt)
                    Column(Modifier.weight(1f).padding(start = 12.dp)) {
                        Text(describe(e, who?.name ?: "Someone"))
                        Text(ago(e.ts), fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
        if (events.size >= 50 && !exhausted) item {
            TextButton({ scope.launch { runCatching { exhausted = !core.store.loadMoreEvents() } } }, Modifier.fillMaxWidth()) { Text("Load more") }
        }
    }
}
