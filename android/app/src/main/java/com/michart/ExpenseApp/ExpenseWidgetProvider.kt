package com.michart.ExpenseApp

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.view.View
import android.widget.RemoteViews
import androidx.core.content.ContextCompat

/**
 * Widget "Pulso del mes" para pantalla de inicio Android.
 * Muestra gastos del mes, gasto de hoy, ingresos, balance, badge de Inbox
 * y accesos directos (+ movimiento, ojo de privacidad e Inbox).
 */
class ExpenseWidgetProvider : AppWidgetProvider() {

  override fun onUpdate(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetIds: IntArray,
  ) {
    val views = buildViews(context)
    for (widgetId in appWidgetIds) {
      appWidgetManager.updateAppWidget(widgetId, views)
    }
  }

  override fun onReceive(context: Context, intent: Intent) {
    super.onReceive(context, intent)
    if (intent.action == ACTION_TOGGLE_PRIVACY) {
      val prefs = prefs(context)
      val nextHidden = !prefs.getBoolean(KEY_HIDDEN, false)
      prefs.edit().putBoolean(KEY_HIDDEN, nextHidden).apply()
      updateAll(context)
    }
  }

  companion object {
    const val ACTION_TOGGLE_PRIVACY = "com.michart.ExpenseApp.WIDGET_TOGGLE_PRIVACY"

    private const val PREFS = "expenseapp_widget_summary"
    private const val KEY_MONTH_LABEL = "month_label"
    private const val KEY_MONTH_EXPENSE = "month_expense"
    private const val KEY_TODAY_EXPENSE = "today_expense"
    private const val KEY_MONTH_INCOME = "month_income"
    private const val KEY_MONTH_NET = "month_net"
    private const val KEY_NET_POSITIVE = "net_positive"
    private const val KEY_PENDING_COUNT = "pending_count"
    private const val KEY_HIDDEN = "hidden"
    private const val MASK = "••••••"

    private fun prefs(context: Context) =
      context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun saveSummary(
      context: Context,
      monthLabel: String,
      monthExpense: String,
      todayExpense: String,
      monthIncome: String,
      monthNet: String,
      netPositive: Boolean,
      pendingCount: Int,
      hidden: Boolean?,
    ) {
      val editor =
        prefs(context)
          .edit()
          .putString(KEY_MONTH_LABEL, monthLabel)
          .putString(KEY_MONTH_EXPENSE, monthExpense)
          .putString(KEY_TODAY_EXPENSE, todayExpense)
          .putString(KEY_MONTH_INCOME, monthIncome)
          .putString(KEY_MONTH_NET, monthNet)
          .putBoolean(KEY_NET_POSITIVE, netPositive)
          .putInt(KEY_PENDING_COUNT, pendingCount.coerceAtLeast(0))
      if (hidden != null) {
        editor.putBoolean(KEY_HIDDEN, hidden)
      }
      editor.apply()
      updateAll(context)
    }

    fun updateAll(context: Context) {
      val app = context.applicationContext
      val manager = AppWidgetManager.getInstance(app) ?: return
      val component = ComponentName(app, ExpenseWidgetProvider::class.java)
      val ids = manager.getAppWidgetIds(component)
      if (ids.isEmpty()) return
      val views = buildViews(app)
      for (id in ids) {
        manager.updateAppWidget(id, views)
      }
    }

    private fun buildViews(context: Context): RemoteViews {
      val p = prefs(context)
      val monthLabel = p.getString(KEY_MONTH_LABEL, "Este mes")?.ifBlank { "Este mes" } ?: "Este mes"
      val monthExpense = p.getString(KEY_MONTH_EXPENSE, "$0") ?: "$0"
      val todayExpense = p.getString(KEY_TODAY_EXPENSE, "$0") ?: "$0"
      val monthIncome = p.getString(KEY_MONTH_INCOME, "$0") ?: "$0"
      val monthNet = p.getString(KEY_MONTH_NET, "$0") ?: "$0"
      val netPositive = p.getBoolean(KEY_NET_POSITIVE, true)
      val pendingCount = p.getInt(KEY_PENDING_COUNT, 0)
      val hidden = p.getBoolean(KEY_HIDDEN, false)

      val views = RemoteViews(context.packageName, R.layout.widget_expense_pulse)
      views.setTextViewText(R.id.widget_month_label, "$monthLabel · Gastos")
      views.setTextViewText(R.id.widget_month_expense, if (hidden) MASK else monthExpense)
      views.setTextViewText(
        R.id.widget_today_expense,
        if (hidden) "Hoy: $MASK" else "Hoy: $todayExpense",
      )
      views.setTextViewText(R.id.widget_month_income, if (hidden) MASK else monthIncome)
      views.setTextViewText(R.id.widget_month_net, if (hidden) MASK else monthNet)

      val expenseColorRes = if (hidden) R.color.widget_text_muted else R.color.widget_danger
      val incomeColorRes = if (hidden) R.color.widget_text_muted else R.color.widget_success
      val netColorRes =
        when {
          hidden -> R.color.widget_text_muted
          netPositive -> R.color.widget_text
          else -> R.color.widget_danger
        }
      views.setTextColor(R.id.widget_month_expense, ContextCompat.getColor(context, expenseColorRes))
      views.setTextColor(R.id.widget_month_income, ContextCompat.getColor(context, incomeColorRes))
      views.setTextColor(R.id.widget_month_net, ContextCompat.getColor(context, netColorRes))

      views.setImageViewResource(
        R.id.widget_btn_privacy,
        if (hidden) R.drawable.ic_widget_eye_off else R.drawable.ic_widget_eye,
      )

      if (pendingCount > 0) {
        val label =
          if (pendingCount == 1) "1 pendiente en Inbox →"
          else "$pendingCount pendientes en Inbox →"
        views.setTextViewText(R.id.widget_inbox_pill, label)
        views.setViewVisibility(R.id.widget_inbox_pill, View.VISIBLE)
      } else {
        views.setViewVisibility(R.id.widget_inbox_pill, View.GONE)
      }

      views.setOnClickPendingIntent(
        R.id.widget_root,
        deepLinkIntent(context, "exp+expenseapp://dashboard", 401),
      )
      views.setOnClickPendingIntent(
        R.id.widget_btn_add,
        deepLinkIntent(context, "exp+expenseapp://quick-add", 402),
      )
      views.setOnClickPendingIntent(
        R.id.widget_inbox_pill,
        deepLinkIntent(context, "exp+expenseapp://inbox", 403),
      )
      views.setOnClickPendingIntent(
        R.id.widget_btn_privacy,
        togglePrivacyIntent(context),
      )

      return views
    }

    private fun deepLinkIntent(context: Context, uri: String, requestCode: Int): PendingIntent {
      val intent =
        Intent(Intent.ACTION_VIEW, Uri.parse(uri), context.applicationContext, MainActivity::class.java).apply {
          flags =
            Intent.FLAG_ACTIVITY_NEW_TASK or
              Intent.FLAG_ACTIVITY_CLEAR_TOP or
              Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
      return PendingIntent.getActivity(
        context.applicationContext,
        requestCode,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
    }

    private fun togglePrivacyIntent(context: Context): PendingIntent {
      val intent =
        Intent(context.applicationContext, ExpenseWidgetProvider::class.java).apply {
          action = ACTION_TOGGLE_PRIVACY
        }
      return PendingIntent.getBroadcast(
        context.applicationContext,
        404,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
    }
  }
}
