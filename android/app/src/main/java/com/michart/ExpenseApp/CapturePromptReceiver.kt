package com.michart.ExpenseApp

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/** Aplica Agregar o Rechazar desde la notificación fuera del hilo principal, aunque JS esté en background. */
class CapturePromptReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context?, intent: Intent?) {
    if (context == null || intent == null) return
    val id = intent.getStringExtra(CapturePromptNotifier.EXTRA_ID)?.trim().orEmpty()
    if (id.isEmpty()) return
    val action =
      when (intent.action) {
        CapturePromptNotifier.ACTION_ACCEPT -> "accept"
        CapturePromptNotifier.ACTION_REJECT -> "reject"
        else -> return
      }
    val app = context.applicationContext
    val pendingResult = goAsync()
    receiverScope.launch {
      try {
        CapturePromptNotifier.dismiss(app, listOf(id))
        CapturePromptNotifier.enqueueAction(app, id, action)
        CapturePromptModule.emitAction(id, action)
      } finally {
        pendingResult.finish()
      }
    }
  }

  companion object {
    private val receiverScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  }
}
