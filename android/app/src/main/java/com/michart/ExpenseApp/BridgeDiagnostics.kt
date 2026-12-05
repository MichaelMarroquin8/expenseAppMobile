package com.michart.ExpenseApp

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * Preferencias compartidas de diagnóstico del bridge (debug, rechazos, última captura).
 */
object BridgeDiagnostics {
  private const val PREFS = "expenseapp_bridge_diagnostics"
  private const val KEY_DEBUG = "debug_enabled"
  private const val KEY_BG_SYNC = "background_sync_enabled"
  private const val KEY_LAST_NOTIF_AT = "last_notif_captured_at"
  private const val KEY_LAST_SMS_AT = "last_sms_captured_at"
  private const val KEY_LAST_BG_AT = "last_background_sync_at"
  private const val KEY_REJECTIONS = "payment_rejections"
  private const val MAX_REJECTIONS = 30
  const val MIN_PAYMENT_SCORE = 2

  private val rejectionsLock = Any()

  private val REGEX_CURRENCY = Regex("""[\$€£]|COP|USD|MXN""", RegexOption.IGNORE_CASE)
  private val REGEX_AMOUNT_THOUSANDS = Regex("""\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?""")
  private val REGEX_AMOUNT_DECIMAL = Regex("""\d+[.,]\d{2}\b""")
  private val REGEX_CARD_BRAND =
    Regex(
      """(?:with|con)\s+(?:visa|mastercard|amex|débito|debito|crédito|credito|debit)""",
      RegexOption.IGNORE_CASE,
    )
  private val REGEX_LAST4 =
    Regex("""[•*·xX]{2,}\s*\d{4}|terminaci[oó]n\s*\d{4}|\*{2,}\d{4}""", RegexOption.IGNORE_CASE)
  private val REGEX_PAYMENT_VERB =
    Regex(
      """compra|pagaste|pago|retiro|transfer|enviaste|env[ií]o|recibiste|plata|charged|purchase""",
      RegexOption.IGNORE_CASE,
    )
  private val REGEX_ANY_DIGIT = Regex("""\d""")

  data class PaymentScore(val score: Int, val reasons: List<String>) {
    val passes: Boolean
      get() = score >= MIN_PAYMENT_SCORE
  }

  private fun prefs(context: Context) =
    context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  fun isDebugEnabled(context: Context): Boolean = prefs(context).getBoolean(KEY_DEBUG, false)

  fun setDebugEnabled(context: Context, enabled: Boolean) {
    prefs(context).edit().putBoolean(KEY_DEBUG, enabled).apply()
  }

  fun isBackgroundSyncEnabled(context: Context): Boolean =
    prefs(context).getBoolean(KEY_BG_SYNC, false)

  fun setBackgroundSyncEnabled(context: Context, enabled: Boolean) {
    prefs(context).edit().putBoolean(KEY_BG_SYNC, enabled).apply()
  }

  fun markNotificationCaptured(context: Context, atMs: Long = System.currentTimeMillis()) {
    prefs(context).edit().putLong(KEY_LAST_NOTIF_AT, atMs).apply()
  }

  fun markSmsCaptured(context: Context, atMs: Long = System.currentTimeMillis()) {
    prefs(context).edit().putLong(KEY_LAST_SMS_AT, atMs).apply()
  }

  fun markBackgroundSync(context: Context, atMs: Long = System.currentTimeMillis()) {
    prefs(context).edit().putLong(KEY_LAST_BG_AT, atMs).apply()
  }

  fun lastNotificationCapturedAt(context: Context): Long =
    prefs(context).getLong(KEY_LAST_NOTIF_AT, 0L)

  fun lastSmsCapturedAt(context: Context): Long =
    prefs(context).getLong(KEY_LAST_SMS_AT, 0L)

  fun lastBackgroundSyncAt(context: Context): Long =
    prefs(context).getLong(KEY_LAST_BG_AT, 0L)

  fun getRejections(context: Context): JSONArray =
    synchronized(rejectionsLock) { readRejectionsUnlocked(context) }

  fun clearRejections(context: Context) {
    synchronized(rejectionsLock) {
      prefs(context).edit().putString(KEY_REJECTIONS, "[]").apply()
    }
  }

  fun logRejection(
    context: Context,
    packageName: String,
    title: String,
    body: String,
    score: PaymentScore,
  ) {
    if (!isDebugEnabled(context)) return
    val entry =
      JSONObject()
        .put("at", System.currentTimeMillis())
        .put("packageName", packageName)
        .put("title", title.take(80))
        .put("text", body.take(120))
        .put("score", score.score)
        .put("reasons", JSONArray(score.reasons))

    synchronized(rejectionsLock) {
      val current = readRejectionsUnlocked(context)
      val next = JSONArray()
      next.put(entry)
      val keep = (MAX_REJECTIONS - 1).coerceAtLeast(0).coerceAtMost(current.length())
      for (i in 0 until keep) {
        next.put(current.get(i))
      }
      prefs(context).edit().putString(KEY_REJECTIONS, next.toString()).apply()
    }
  }

  private fun readRejectionsUnlocked(context: Context): JSONArray {
    val raw = prefs(context).getString(KEY_REJECTIONS, "[]") ?: "[]"
    return try {
      JSONArray(raw)
    } catch (_: Exception) {
      JSONArray()
    }
  }

  /**
   * Scoring estricto: exige al menos [MIN_PAYMENT_SCORE] señales fuertes.
   */
  fun scorePayment(title: String, body: String): PaymentScore {
    val haystack = "$title $body"
    var score = 0
    val reasons = ArrayList<String>(6)

    if (REGEX_CURRENCY.containsMatchIn(haystack)) {
      score += 2
      reasons.add("currency")
    }
    if (REGEX_AMOUNT_THOUSANDS.containsMatchIn(haystack)) {
      score += 2
      reasons.add("amount_thousands")
    } else if (REGEX_AMOUNT_DECIMAL.containsMatchIn(haystack)) {
      score += 2
      reasons.add("amount_decimal")
    }
    if (REGEX_CARD_BRAND.containsMatchIn(haystack)) {
      score += 2
      reasons.add("card_brand")
    }
    if (REGEX_LAST4.containsMatchIn(haystack)) {
      score += 2
      reasons.add("last4")
    }
    if (REGEX_PAYMENT_VERB.containsMatchIn(haystack)) {
      score += 1
      reasons.add("payment_verb")
    }
    if (title.isNotBlank() && REGEX_ANY_DIGIT.containsMatchIn(body)) {
      score += 1
      reasons.add("title_plus_digit")
    }

    return PaymentScore(score, reasons)
  }
}
