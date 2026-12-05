package com.michart.ExpenseApp

import android.Manifest
import android.content.pm.PackageManager
import android.database.Cursor
import android.net.Uri
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.ReadableType
import com.facebook.react.bridge.WritableNativeArray
import com.facebook.react.bridge.WritableNativeMap
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.lang.ref.WeakReference
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.json.JSONObject

@ReactModule(name = "BancolombiaSmsBridge")
class BancolombiaSmsBridgeModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

  override fun getName(): String = "BancolombiaSmsBridge"

  override fun initialize() {
    super.initialize()
    companionContext = WeakReference(reactContext)
  }

  override fun invalidate() {
    scope.cancel()
    if (companionContext?.get() === reactContext) {
      companionContext = null
    }
    super.invalidate()
  }

  @ReactMethod
  fun listRecentBySenders(params: ReadableMap?, promise: Promise) {
    scope.launch {
      try {
        val app = reactContext.applicationContext
        val hasRead =
          ContextCompat.checkSelfPermission(app, Manifest.permission.READ_SMS) ==
            PackageManager.PERMISSION_GRANTED
        if (!hasRead) {
          promise.reject("SMS_PERMISSION_DENIED", "Permiso READ_SMS no concedido")
          return@launch
        }

        val requestedSenders = readableArrayToStrings(params?.getArraySafe("senders"))
        val senders =
          if (requestedSenders.isNotEmpty()) requestedSenders
          else BankSmsReceiver.getWatchedShortCodes(app)
        if (senders.isEmpty()) {
          promise.resolve(WritableNativeArray())
          return@launch
        }

        val sinceMs: Long? = params?.numberOrNull("sinceTimestamp")?.toLong()
        val limit = (params?.numberOrNull("limit")?.toInt() ?: 50).coerceIn(1, 500)

        val rows = ArrayList<SmsRow>(limit)
        val seenKeys = HashSet<String>()

        // 1. Drenar primero el buffer atómico (capturado en tiempo real o por BridgeSyncWorker).
        val buffered = BankSmsReceiver.getBuffered(app)
        for (i in 0 until buffered.length()) {
          val item = buffered.optJSONObject(i) ?: continue
          val address = item.optString("address").trim()
          val body = item.optString("body").trim()
          val date = item.optLong("date", 0L)
          if (body.isEmpty() || !BankSmsReceiver.matchesAnySender(address, senders)) continue
          if (sinceMs != null && date < sinceMs) continue
          val dedupKey = "${date / 1000}:${body.hashCode()}"
          if (!seenKeys.add(dedupKey)) continue
          rows.add(SmsRow(item.optString("id").ifBlank { null }, address, body, date))
        }

        // 2. Complementar con content://sms/inbox usando LIKE + validación estricta por remitente.
        val selectionArgs = ArrayList<String>()
        val parts = ArrayList<String>()
        for (sender in senders) {
          val digits = sender.filter { it.isDigit() }
          val alpha = sender.replace(NON_ALNUM_REGEX, "")
          if (digits.isNotEmpty()) {
            parts.add("address LIKE ?")
            selectionArgs.add("%$digits")
          } else if (alpha.isNotEmpty()) {
            parts.add("address LIKE ?")
            selectionArgs.add("%$alpha%")
          }
        }

        if (parts.isNotEmpty()) {
          var selection = parts.joinToString(" OR ")
          if (sinceMs != null) {
            selection = "($selection) AND date >= ?"
            selectionArgs.add(sinceMs.toString())
          }

          val cursor: Cursor? =
            app.contentResolver.query(
              Uri.parse("content://sms/inbox"),
              arrayOf("_id", "address", "body", "date"),
              selection,
              selectionArgs.toTypedArray(),
              "date DESC",
            )

          cursor?.use { c ->
            var scanned = 0
            while (c.moveToNext() && scanned < limit * 2) {
              scanned++
              val smsId = c.getLong(0)
              val address = c.getString(1)?.trim().orEmpty()
              val body = c.getString(2)?.trim().orEmpty()
              val date = c.getLong(3)
              if (body.isEmpty() || !BankSmsReceiver.matchesAnySender(address, senders)) continue
              val dedupKey = "${date / 1000}:${body.hashCode()}"
              if (!seenKeys.add(dedupKey)) continue
              rows.add(SmsRow("sms_inbox:$smsId", address, body, date))
            }
          }
        }

        rows.sortByDescending { it.date }
        val out = WritableNativeArray()
        for (row in rows.take(limit)) {
          val map = WritableNativeMap()
          if (row.id != null) map.putString("id", row.id)
          map.putString("address", row.address)
          map.putString("body", row.body)
          map.putDouble("date", row.date.toDouble())
          out.pushMap(map)
        }
        promise.resolve(out)
      } catch (e: Exception) {
        promise.reject("SMS_READ_ERROR", e.message, e)
      }
    }
  }

  @ReactMethod
  fun clearBuffer(promise: Promise) {
    scope.launch {
      try {
        BankSmsReceiver.clearBuffer(reactContext.applicationContext)
        promise.resolve(true)
      } catch (e: Exception) {
        promise.reject("SMS_CLEAR_ERROR", e.message, e)
      }
    }
  }

  @ReactMethod
  fun markConsumed(params: ReadableMap?, promise: Promise) {
    scope.launch {
      try {
        val ids = readableArrayToStrings(params?.getArraySafe("ids"))
        BankSmsReceiver.markConsumed(reactContext.applicationContext, ids)
        promise.resolve(true)
      } catch (e: Exception) {
        promise.reject("SMS_MARK_ERROR", e.message, e)
      }
    }
  }

  @ReactMethod
  fun setWatchedShortCodes(params: ReadableMap?, promise: Promise) {
    scope.launch {
      try {
        val codes = readableArrayToStrings(params?.getArraySafe("shortCodes"))
        BankSmsReceiver.setWatchedShortCodes(reactContext.applicationContext, codes)
        promise.resolve(true)
      } catch (e: Exception) {
        promise.reject("SMS_CODES_ERROR", e.message, e)
      }
    }
  }

  @ReactMethod
  fun getWatchedShortCodes(promise: Promise) {
    scope.launch {
      try {
        val codes = BankSmsReceiver.getWatchedShortCodes(reactContext.applicationContext)
        val out = WritableNativeArray()
        for (code in codes) out.pushString(code)
        promise.resolve(out)
      } catch (e: Exception) {
        promise.reject("SMS_CODES_READ_ERROR", e.message, e)
      }
    }
  }

  @ReactMethod
  fun getBridgeStatus(promise: Promise) {
    scope.launch {
      try {
        val app = reactContext.applicationContext
        val readPerm =
          ContextCompat.checkSelfPermission(app, Manifest.permission.READ_SMS) ==
            PackageManager.PERMISSION_GRANTED
        val receivePerm =
          ContextCompat.checkSelfPermission(app, Manifest.permission.RECEIVE_SMS) ==
            PackageManager.PERMISSION_GRANTED
        val lastAt = BridgeDiagnostics.lastSmsCapturedAt(app)
        val lastBg = BridgeDiagnostics.lastBackgroundSyncAt(app)

        val map = Arguments.createMap()
        map.putBoolean("readPermission", readPerm)
        map.putBoolean("receivePermission", receivePerm)
        map.putInt("bufferSize", BankSmsReceiver.getBuffered(app).length())
        map.putInt("watchedShortCodesCount", BankSmsReceiver.getWatchedShortCodes(app).size)
        map.putBoolean("debugEnabled", BridgeDiagnostics.isDebugEnabled(app))
        map.putBoolean("backgroundSyncEnabled", BridgeSyncWorker.isScheduled(app))
        if (lastAt > 0L) map.putDouble("lastCapturedAt", lastAt.toDouble()) else map.putNull("lastCapturedAt")
        if (lastBg > 0L) map.putDouble("lastBackgroundSyncAt", lastBg.toDouble()) else map.putNull("lastBackgroundSyncAt")
        promise.resolve(map)
      } catch (e: Exception) {
        promise.reject("SMS_STATUS_ERROR", e.message, e)
      }
    }
  }

  @ReactMethod
  fun addListener(eventName: String?) {
    // Requerido por NativeEventEmitter en React Native.
  }

  @ReactMethod
  fun removeListeners(count: Int) {
    // Requerido por NativeEventEmitter en React Native.
  }

  private data class SmsRow(
    val id: String?,
    val address: String,
    val body: String,
    val date: Long,
  )

  private fun ReadableMap.getArraySafe(key: String): ReadableArray? {
    if (!hasKey(key) || getType(key) != ReadableType.Array) return null
    return getArray(key)
  }

  private fun ReadableMap.numberOrNull(key: String): Double? {
    if (!hasKey(key) || getType(key) != ReadableType.Number) return null
    val value = getDouble(key)
    return if (value.isFinite()) value else null
  }

  private fun readableArrayToStrings(array: ReadableArray?): List<String> {
    if (array == null) return emptyList()
    val out = ArrayList<String>(array.size())
    for (i in 0 until array.size()) {
      if (array.getType(i) == ReadableType.String) {
        val s = array.getString(i)?.trim().orEmpty()
        if (s.isNotEmpty()) out.add(s)
      }
    }
    return out
  }

  companion object {
    private val NON_ALNUM_REGEX = Regex("[^A-Za-z0-9]")

    @Volatile
    private var companionContext: WeakReference<ReactApplicationContext>? = null

    fun emitSmsCaptured(entry: JSONObject) {
      val ctx = companionContext?.get() ?: return
      if (!ctx.hasActiveReactInstance()) return
      try {
        val map = Arguments.createMap()
        map.putString("id", entry.optString("id"))
        map.putString("address", entry.optString("address"))
        map.putString("body", entry.optString("body"))
        map.putDouble("date", entry.optLong("date", 0L).toDouble())
        ctx
          .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
          .emit("BankSmsCaptured", map)
      } catch (_: Exception) {
        // El SMS permanece persistido en AtomicJsonQueue.
      }
    }
  }
}
