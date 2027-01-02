package net.taild39a23.hermesmobile.sharing

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ShortcutManager
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.shadows.ShadowShortcutManager
import org.robolectric.util.ReflectionHelpers
import org.robolectric.util.ReflectionHelpers.ClassParameter

/** As in `ShortcutInfo`, where it is hidden. */
private const val FLAG_PINNED = 2

@RunWith(RobolectricTestRunner::class)
class ChatShortcutsTest {
  private val context: Context = RuntimeEnvironment.getApplication()
  private val manager = context.getSystemService(ShortcutManager::class.java)
  private val screen = ComponentName(context.packageName, "Main")

  @Before fun installApp() {
    shadowOf(context.packageManager).apply {
      addActivityIfNotPresent(screen)
      addIntentFilterForActivity(screen, IntentFilter(Intent.ACTION_MAIN).apply { addCategory(Intent.CATEGORY_LAUNCHER) })
    }
    context.applicationInfo.icon = android.R.drawable.ic_menu_send
  }

  /** As the module gets it from the app: a record that Expo fills. */
  private fun chat(id: String, name: String = "Chat $id") = RecentChat().also { record ->
    mapOf("id" to id, "title" to name, "url" to "hermesmobile://session/$id").forEach { (field, value) ->
      RecentChat::class.java.getDeclaredField(field).apply { isAccessible = true }.set(record, value)
    }
  }

  private fun show(offered: List<RecentChat>, others: List<RecentChat> = emptyList()) =
    ChatShortcuts.show(context, offered, others)
  private fun homeScreenNames() = manager.pinnedShortcuts.associate { it.id to it.shortLabel }

  /** Robolectric knows these, but it does not mark them for `isEnabled`. */
  private fun turnedOff(): Set<String> = ReflectionHelpers
    .getStaticField<Map<String, *>>(ShadowShortcutManager::class.java, "disabledPinnedShortcuts").keys.toSet()

  @Test fun offersTheChatsInTheirOrderAndReplacesThem() {
    assertTrue(show(listOf(chat("b"), chat("a"))))
    val offered = manager.dynamicShortcuts.sortedBy { it.rank }
    assertEquals(listOf("chat:b" to "Chat b", "chat:a" to "Chat a"), offered.map { it.id to it.shortLabel })
    assertEquals(setOf(CHAT_CATEGORY), offered[0].categories)
    val opens = offered[0].intent!!
    assertEquals(Intent.ACTION_VIEW, opens.action)
    assertEquals("hermesmobile://session/b", opens.dataString)
    assertEquals(screen, opens.component)

    assertTrue(show(listOf(chat("a", "New name"))))
    assertEquals(listOf("New name"), manager.dynamicShortcuts.map { it.shortLabel })
  }

  @Test fun staysWithinWhatAndroidAllows() {
    shadowOf(manager).setMaxShortcutCountPerActivity(3)
    assertTrue(show((1..5).map { chat("$it") }))
    assertEquals(setOf("chat:1", "chat:2", "chat:3"), manager.dynamicShortcuts.map { it.id }.toSet())
  }

  @Test fun takesAllChatsBackAndTurnsOffThoseOnTheHomeScreen() {
    show(listOf(chat("a"), chat("b")))
    manager.requestPinShortcut(manager.dynamicShortcuts.first { it.id == "chat:a" }, null)
    assertTrue(show(emptyList()))
    assertEquals(emptyList<String>(), manager.dynamicShortcuts.map { it.id })
    assertEquals(setOf("chat:a"), turnedOff())
    assertEquals(mapOf("chat:a" to "Chat"), homeScreenNames())

    show(listOf(chat("a", "Trip")))
    assertEquals(emptySet<String>(), turnedOff())
    assertEquals(mapOf("chat:a" to "Trip"), homeScreenNames())
  }

  @Test fun namesAChatOnTheHomeScreenAgainThatIsNoLongerOffered() {
    show(listOf(chat("a")))
    manager.requestPinShortcut(manager.dynamicShortcuts.single(), null)
    show(emptyList())
    // Robolectric forgets that a changed shortcut is on the home screen; Android does not.
    manager.pinnedShortcuts.forEach {
      ReflectionHelpers.callInstanceMethod<Unit>(it, "addFlags", ClassParameter.from(Int::class.java, FLAG_PINNED))
    }
    assertTrue(show(listOf(chat("b")), listOf(chat("a", "Trip"), chat("c"))))
    assertEquals(emptySet<String>(), turnedOff())
    assertEquals(mapOf("chat:a" to "Trip"), homeScreenNames())
    assertEquals("hermesmobile://session/a", manager.pinnedShortcuts.single().intent!!.dataString)
    assertEquals(listOf("chat:b"), manager.dynamicShortcuts.map { it.id })
  }

  @Test fun readsTheChosenChatOfAShare() {
    fun chosen(id: String?) = ChatShortcuts.chosenChat(Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_SHORTCUT_ID, id))
    assertEquals("a:1", chosen("chat:a:1"))
    for (other in listOf(null, "", "hermes_inbox", "chat:", "chat:" + "x".repeat(513))) assertNull(chosen(other))
    assertNull(ChatShortcuts.chosenChat(Intent(Intent.ACTION_SEND)))
  }
}
