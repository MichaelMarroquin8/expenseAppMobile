package com.michart.ExpenseApp

import android.content.ComponentName
import android.content.Context
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.text.TextUtils
import java.lang.ref.WeakReference
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

/**
 * Captura notificaciones de pago (Wallet, Nu, Nequi y bancos activos) fuera del hilo principal
 * y las persiste en AtomicJsonQueue para aprobación en JS.
 */
class WalletNotificationListenerService : NotificationListenerService() {

  private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

  override fun onListenerConnected() {
    super.onListenerConnected()
    connectedService = WeakReference(this)
    ingestActiveNotifications()
  }

  override fun onListenerDisconnected() {
    if (connectedService?.get() === this) connectedService = null
    super.onListenerDisconnected()
  }

  override fun onDestroy() {
    if (connectedService?.get() === this) connectedService = null
    serviceScope.cancel()
    super.onDestroy()
  }

  override fun onNotificationPosted(sbn: StatusBarNotification?) {
    if (sbn == null) return
    val extracted = extractNotification(sbn) ?: return
    serviceScope.launch {
      processExtracted(applicationContext, extracted)
    }
  }

  private data class ExtractedNotification(
    val id: String,
    val key: String,
    val packageName: String,
    val title: String,
    val body: String,
    val postedAt: Long,
  )

  private fun extractNotification(sbn: StatusBarNotification): ExtractedNotification? {
    val packageName = sbn.packageName ?: return null
    val extras = sbn.notification?.extras ?: return null
    val title = extras.getCharSequence("android.title")?.toString()?.trim().orEmpty()
    val text = extras.getCharSequence("android.text")?.toString()?.trim().orEmpty()
    val bigText = extras.getCharSequence("android.bigText")?.toString()?.trim().orEmpty()
    val lines = extras.getCharSequenceArray("android.textLines")
    val linesText = lines?.joinToString("\n") { it?.toString()?.trim().orEmpty() }?.trim().orEmpty()
    val body =
      when {
        bigText.isNotEmpty() -> bigText
        text.isNotEmpty() -> text
        linesText.isNotEmpty() -> linesText
        else -> ""
      }
    if (title.isEmpty() && body.isEmpty()) return null
    return ExtractedNotification(
      id = "$packageName:${sbn.key}:${sbn.postTime}",
      key = sbn.key,
      packageName = packageName,
      title = title,
      body = body,
      postedAt = sbn.postTime,
    )
  }

  private fun processExtracted(appContext: Context, item: ExtractedNotification) {
    if (!getWatchedPackages(appContext).contains(item.packageName)) return

    val score = BridgeDiagnostics.scorePayment(item.title, item.body)
    if (!score.passes) {
      BridgeDiagnostics.logRejection(appContext, item.packageName, item.title, item.body, score)
      return
    }

    val entry =
      JSONObject()
        .put("id", item.id)
        .put("key", item.key)
        .put("packageName", item.packageName)
        .put("title", item.title)
        .put("text", item.body)
        .put("postedAt", item.postedAt)

    val added = AtomicJsonQueue.notifications(appContext).append(entry)
    if (added) {
      BridgeDiagnostics.markNotificationCaptured(appContext, item.postedAt)
      NotificationBridgeModule.emitNotificationCaptured(entry)
    }
  }

  companion object {
    private const val PREFS = "expenseapp_wallet_notifications"
    private const val KEY_PACKAGES = "watched_packages"

    @Volatile
    private var connectedService: WeakReference<WalletNotificationListenerService>? = null

    val WATCHED_PACKAGES =
      setOf(
        "com.google.android.apps.walletnfcrel",
        "com.google.android.gms",
        "com.google.android.apps.nbu.paisa.user",
        "com.bancolombia.bancolombia",
        "com.nu.production",
        "com.nequi.MobileApp",
        "com.bbva.bbvacontigo",
        "com.davivienda.daviplata",
      )

    fun ingestActiveNotifications() {
      val service = connectedService?.get() ?: return
      val active =
        try {
          service.activeNotifications
        } catch (_: Exception) {
          null
        } ?: return

      val extracted = active.mapNotNull { service.extractNotification(it) }
      if (extracted.isEmpty()) return
      val app = service.applicationContext
      service.serviceScope.launch {
        for (item in extracted) {
          service.processExtracted(app, item)
        }
      }
    }

    fun requestIngest(context: Context) {
      try {
        if (connectedService?.get() != null) {
          ingestActiveNotifications()
          return
        }
        val component =
          ComponentName(context.applicationContext, WalletNotificationListenerService::class.java)
        requestRebind(component)
      } catch (_: Exception) {
        // El sistema reconectará el listener cuando el usuario otorgue permiso.
      }
    }

    fun isAccessEnabled(context: Context): Boolean {
      val flat =
        Settings.Secure.getString(
          context.applicationContext.contentResolver,
          "enabled_notification_listeners",
        ) ?: return false
      if (TextUtils.isEmpty(flat)) return false
      val myPackage = context.packageName
      for (name in flat.split(':')) {
        val component = ComponentName.unflattenFromString(name) ?: continue
        if (component.packageName == myPackage) return true
      }
      return false
    }

    fun getBuffered(context: Context): JSONArray = AtomicJsonQueue.notifications(context).read()

    fun clearBuffer(context: Context) {
      AtomicJsonQueue.notifications(context).clear()
    }

    fun getWatchedPackages(context: Context): List<String> {
      val raw =
        context.applicationContext
          .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
          .getString(KEY_PACKAGES, null)
      if (raw.isNullOrBlank()) return WATCHED_PACKAGES.toList()
      return try {
        val array = JSONArray(raw)
        val out = ArrayList<String>(array.length())
        for (i in 0 until array.length()) {
          val pkg = array.optString(i).trim()
          if (pkg.isNotEmpty()) out.add(pkg)
        }
        if (out.isEmpty()) WATCHED_PACKAGES.toList() else out
      } catch (_: Exception) {
        WATCHED_PACKAGES.toList()
      }
    }

    fun setWatchedPackages(context: Context, packages: List<String>) {
      val array = JSONArray()
      val seen = HashSet<String>()
      for (pkg in packages) {
        val trimmed = pkg.trim()
        if (trimmed.isNotEmpty() && seen.add(trimmed)) array.put(trimmed)
      }
      context.applicationContext
        .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        .edit()
        .putString(KEY_PACKAGES, array.toString())
        .apply()
      requestIngest(context)
    }

    fun markConsumed(context: Context, ids: List<String>) {
      AtomicJsonQueue.notifications(context).markConsumed(ids)
    }
  }
}
