package com.michart.ExpenseApp

import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.ReadableType
import com.facebook.react.module.annotations.ReactModule
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

@ReactModule(name = "WidgetBridge")
class WidgetBridgeModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

  override fun getName(): String = "WidgetBridge"

  override fun invalidate() {
    scope.cancel()
    super.invalidate()
  }

  @ReactMethod
  fun updateSummary(params: ReadableMap?, promise: Promise) {
    if (params == null) {
      promise.resolve(false)
      return
    }
    scope.launch {
      try {
        val monthLabel = params.stringOrNull("monthLabel") ?: "Este mes"
        val monthExpense = params.stringOrNull("monthExpense") ?: "$0"
        val todayExpense = params.stringOrNull("todayExpense") ?: "$0"
        val monthIncome = params.stringOrNull("monthIncome") ?: "$0"
        val monthNet = params.stringOrNull("monthNet") ?: "$0"
        val netPositive = params.boolOrNull("netPositive") ?: true
        val pendingCount = params.numberOrNull("pendingCount")?.toInt() ?: 0
        val hidden = params.boolOrNull("hidden")

        ExpenseWidgetProvider.saveSummary(
          context = reactContext.applicationContext,
          monthLabel = monthLabel,
          monthExpense = monthExpense,
          todayExpense = todayExpense,
          monthIncome = monthIncome,
          monthNet = monthNet,
          netPositive = netPositive,
          pendingCount = pendingCount,
          hidden = hidden,
        )
        promise.resolve(true)
      } catch (e: Exception) {
        promise.reject("WIDGET_UPDATE_ERROR", e.message, e)
      }
    }
  }

  private fun ReadableMap.stringOrNull(key: String): String? {
    if (!hasKey(key) || getType(key) != ReadableType.String) return null
    return getString(key)?.trim()
  }

  private fun ReadableMap.boolOrNull(key: String): Boolean? {
    if (!hasKey(key) || getType(key) != ReadableType.Boolean) return null
    return getBoolean(key)
  }

  private fun ReadableMap.numberOrNull(key: String): Double? {
    if (!hasKey(key) || getType(key) != ReadableType.Number) return null
    val value = getDouble(key)
    return if (value.isFinite()) value else null
  }
}
