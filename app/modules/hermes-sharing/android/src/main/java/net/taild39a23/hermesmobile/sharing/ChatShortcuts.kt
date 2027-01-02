package net.taild39a23.hermesmobile.sharing

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

private const val PREFIX = "chat:"
private const val MAX_ID = 512
private const val NO_NAME = "Chat"
/** The share target in app/plugins/withMissionControlAndroid.js names the same category. */
internal const val CHAT_CATEGORY = "net.taild39a23.hermesmobile.category.CHAT"

internal class RecentChat : Record {
  @Field val id: String = ""
  @Field val title: String = ""
  /** What the app opens for this chat. */
  @Field val url: String = ""
}

/** The recent chats that Android offers on the app icon, and as targets in its share sheet. */
internal object ChatShortcuts {
  /**
   * Replaces the offered chats. The others are not offered, but one of them can be on the home screen.
   * Returns false when Android refused, which it does to an app that asks too often.
   */
  fun show(context: Context, offered: List<RecentChat>, others: List<RecentChat>): Boolean {
    if (offered.isEmpty()) return clear(context)
    val fixed = ShortcutManagerCompat.getShortcuts(context, ShortcutManagerCompat.FLAG_MATCH_MANIFEST).size
    val room = (ShortcutManagerCompat.getMaxShortcutCountPerActivity(context) - fixed).coerceAtLeast(0)
    val shortcuts = offered.take(room).mapIndexed { rank, chat -> shortcut(context, chat, rank) }
    val pinned = onHomeScreen(context)
    val named = (offered.drop(room) + others).filter { PREFIX + it.id in pinned }.map { shortcut(context, it, 0) }
    // These were turned off, and lost their names, if the chats went away before.
    ShortcutManagerCompat.enableShortcuts(context, shortcuts + named)
    val updated = named.isEmpty() || ShortcutManagerCompat.updateShortcuts(context, named)
    return ShortcutManagerCompat.setDynamicShortcuts(context, shortcuts) && updated
  }

  /** Android keeps what the owner put on the home screen, and shows its name. So that goes, and it is turned off. */
  private fun clear(context: Context): Boolean {
    ShortcutManagerCompat.removeAllDynamicShortcuts(context)
    val pinned = onHomeScreen(context)
    if (pinned.isEmpty()) return true
    val updated = ShortcutManagerCompat.updateShortcuts(context, pinned.map { shortcut(context, it, NO_NAME, null, 0) })
    ShortcutManagerCompat.disableShortcuts(context, pinned, "Hermes Mobile no longer offers this chat here.")
    return updated
  }

  private fun onHomeScreen(context: Context): List<String> =
    ShortcutManagerCompat.getShortcuts(context, ShortcutManagerCompat.FLAG_MATCH_PINNED)
      .map { it.id }.filter { it.startsWith(PREFIX) }

  private fun shortcut(context: Context, chat: RecentChat, rank: Int) =
    shortcut(context, PREFIX + chat.id, chat.title, Uri.parse(chat.url), rank)

  private fun shortcut(context: Context, id: String, name: String, opens: Uri?, rank: Int): ShortcutInfoCompat {
    val screen = requireNotNull(context.packageManager.getLaunchIntentForPackage(context.packageName)?.component)
    return ShortcutInfoCompat.Builder(context, id)
      .setShortLabel(name)
      .setLongLabel(name)
      .setIcon(IconCompat.createWithResource(context, context.applicationInfo.icon))
      .setCategories(setOf(CHAT_CATEGORY))
      .setRank(rank)
      .setIntent(Intent(Intent.ACTION_VIEW, opens).setComponent(screen))
      .build()
  }

  /**
   * The chat that the owner chose in Android's share sheet. Any app can send this, so it only
   * suggests a chat: the owner still confirms it.
   */
  fun chosenChat(share: Intent): String? = share.getStringExtra(Intent.EXTRA_SHORTCUT_ID)
    ?.takeIf { it.startsWith(PREFIX) }?.removePrefix(PREFIX)?.takeIf { it.isNotEmpty() && it.length <= MAX_ID }
}
