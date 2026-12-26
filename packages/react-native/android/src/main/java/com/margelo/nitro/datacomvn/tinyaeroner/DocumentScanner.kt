package com.margelo.nitro.datacomvn.tinyaeroner

import android.app.Activity
import android.content.Intent
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.ReactApplicationContext
import com.google.mlkit.vision.documentscanner.GmsDocumentScannerOptions
import com.google.mlkit.vision.documentscanner.GmsDocumentScanning
import com.google.mlkit.vision.documentscanner.GmsDocumentScanningResult
import org.json.JSONArray
import org.json.JSONObject

/** Google's document scan screen (ML Kit, in Play Services): camera or gallery, crop and perspective correction. */
internal object DocumentScanner {
  private const val REQUEST_CODE = 0x5AE0

  fun unavailable(): String = json("unavailable", emptyList())

  /** `onResult` is called exactly once with the JSON described in `TinyAeroNerOcr.nitro.ts`. */
  fun open(context: ReactApplicationContext, pageLimit: Int, onResult: (String) -> Unit) {
    val activity = context.currentActivity ?: return onResult(unavailable())
    val options = GmsDocumentScannerOptions.Builder()
      // BASE only crops and rotates. The other modes repaint stains and shadows, which can alter characters.
      .setScannerMode(GmsDocumentScannerOptions.SCANNER_MODE_BASE)
      .setResultFormats(GmsDocumentScannerOptions.RESULT_FORMAT_JPEG)
      .setGalleryImportAllowed(true)
      .setPageLimit(pageLimit)
      .build()

    GmsDocumentScanning.getClient(options).getStartScanIntent(activity)
      .addOnFailureListener { onResult(unavailable()) }
      .addOnSuccessListener { sender ->
        val listener = object : BaseActivityEventListener() {
          override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
            if (requestCode != REQUEST_CODE) return
            context.removeActivityEventListener(this)
            val pages = if (resultCode == Activity.RESULT_OK) {
              GmsDocumentScanningResult.fromActivityResultIntent(data)?.pages.orEmpty()
            } else {
              emptyList()
            }
            val uris = pages.map { it.imageUri.toString() }
            onResult(json(if (uris.isEmpty()) "cancelled" else "ok", uris))
          }
        }
        context.addActivityEventListener(listener)
        try {
          activity.startIntentSenderForResult(sender, REQUEST_CODE, null, 0, 0, 0)
        } catch (_: Exception) {
          context.removeActivityEventListener(listener)
          onResult(unavailable())
        }
      }
  }

  private fun json(status: String, uris: List<String>): String =
    JSONObject().put("status", status).put("uris", JSONArray(uris)).toString()
}
