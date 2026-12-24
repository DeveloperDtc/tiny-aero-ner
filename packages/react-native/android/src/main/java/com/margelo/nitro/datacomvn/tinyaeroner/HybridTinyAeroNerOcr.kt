package com.margelo.nitro.datacomvn.tinyaeroner

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import android.os.SystemClock
import androidx.annotation.Keep
import androidx.exifinterface.media.ExifInterface
import com.facebook.proguard.annotations.DoNotStrip
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.common.moduleinstall.ModuleInstall
import com.google.android.gms.common.moduleinstall.ModuleInstallRequest
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.barcode.BarcodeScanner
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.TextRecognizer
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import com.margelo.nitro.NitroModules
import com.margelo.nitro.core.Promise
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.InputStream
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Android ML Kit implementation of `TinyAeroNerOcr`.
 *
 * Responsibilities (intentionally minimal):
 * - Memory-safe gallery image decode (`content://` and `file://`) with `inSampleSize`
 *   and single-matrix `ExifInterface` rotation + scale (avoids 48 MP triple-bitmap OOM).
 * - Lazy singleton QR `BarcodeScanner` + `TextRecognizer` clients (closed on dispose).
 * - Unbundled Play Services readiness check via `GoogleApiAvailability` + `ModuleInstallClient`
 *   returning `PLAY_SERVICES_UNAVAILABLE` or `MODEL_NOT_READY` explicitly.
 * - Top-to-bottom sorted text lines and bounded `Tasks.await` timeouts.
 *
 * Zero QR/MRZ parsing in Kotlin; zero PII logging.
 */
@DoNotStrip
@Keep
class HybridTinyAeroNerOcr : HybridTinyAeroNerOcrSpec() {
  private val textRecognizer: TextRecognizer by lazy {
    TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
  }

  private val barcodeScanner: BarcodeScanner by lazy {
    val options = BarcodeScannerOptions.Builder()
      .setBarcodeFormats(Barcode.FORMAT_QR_CODE)
      .build()
    BarcodeScanning.getClient(options)
  }

  private data class PositionedLine(val top: Int, val left: Int, val text: String)

  override fun getOcrStatus(): Promise<String> {
    return Promise.parallel {
      val mode = "mlkit-unbundled"

      val context = NitroModules.applicationContext
        ?: return@parallel JSONObject()
          .put("platform", "android")
          .put("engine", mode)
          .put("ready", false)
          .put("reason", "OCR_READ_FAILED")
          .toString()

      val gmsStatus = try {
        GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context)
      } catch (_: Exception) {
        ConnectionResult.SERVICE_MISSING
      }
      if (gmsStatus != ConnectionResult.SUCCESS) {
        return@parallel JSONObject()
          .put("platform", "android")
          .put("engine", mode)
          .put("ready", false)
          .put("reason", "PLAY_SERVICES_UNAVAILABLE")
          .toString()
      }

      try {
        val client = ModuleInstall.getClient(context)
        val availability = Tasks.await(
          client.areModulesAvailable(textRecognizer, barcodeScanner),
          5L,
          TimeUnit.SECONDS
        )
        if (availability.areModulesAvailable()) {
          JSONObject()
            .put("platform", "android")
            .put("engine", mode)
            .put("ready", true)
            .toString()
        } else {
          val installRequest = ModuleInstallRequest.newBuilder()
            .addApi(textRecognizer)
            .addApi(barcodeScanner)
            .build()
          try {
            client.installModules(installRequest)
          } catch (_: Exception) {
            // Best-effort prefetch; caller surfaces MODEL_NOT_READY.
          }
          JSONObject()
            .put("platform", "android")
            .put("engine", mode)
            .put("ready", false)
            .put("reason", "MODEL_NOT_READY")
            .toString()
        }
      } catch (_: Exception) {
        JSONObject()
          .put("platform", "android")
          .put("engine", mode)
          .put("ready", false)
          .put("reason", "MODEL_NOT_READY")
          .toString()
      }
    }
  }

  override fun scanImageRaw(uri: String, maxDimension: Double): Promise<String> {
    val safeMax = if (maxDimension.isFinite()) maxDimension else 2048.0
    val clampedMax = max(512, min(4096, safeMax.roundToInt()))

    return Promise.parallel {
      val startMs = SystemClock.elapsedRealtime()
      val context = NitroModules.applicationContext
        ?: return@parallel errorJson("Android ReactApplicationContext is unavailable.")

      val bitmap = try {
        decodeScaledOrientedBitmap(context, uri, clampedMax)
      } catch (_: OutOfMemoryError) {
        return@parallel errorJson("Out of memory while decoding image.")
      } catch (_: Exception) {
        return@parallel errorJson("Failed to decode image from URI.")
      } ?: return@parallel errorJson("Failed to decode image from URI.")

      // Track how many owners still reference `bitmap` (barcodeTask + textTask + outer scope)
      // so neither a timeout nor the upscale retry can race with `bitmap.recycle()`.
      val primaryRefs = AtomicInteger(3)
      val releasePrimary = {
        if (primaryRefs.decrementAndGet() == 0) {
          try {
            bitmap.recycle()
          } catch (_: Exception) {
          }
        }
      }

      try {
        val width = bitmap.width
        val height = bitmap.height
        val image = InputImage.fromBitmap(bitmap, 0)

        // Launch both ML Kit tasks concurrently and attach safe completion recyclers.
        val barcodeTask = barcodeScanner.process(image).addOnCompleteListener {
          releasePrimary()
        }
        val textTask = textRecognizer.process(image).addOnCompleteListener {
          releasePrimary()
        }
        val barcodes = Tasks.await(barcodeTask, 15L, TimeUnit.SECONDS)
        val textResult = Tasks.await(textTask, 15L, TimeUnit.SECONDS)

        val qrArray = JSONArray()
        for (barcode in barcodes) {
          val value = barcode.rawValue
          if (!value.isNullOrEmpty()) {
            qrArray.put(value)
          }
        }

        // Mirror iOS small-image QR fallback: retry QR-only on an upscaled bitmap
        // (max 3x, capped at 3072 px) when a 320-1799 px photo yields no QR.
        val longEdge = max(width, height)
        if (qrArray.length() == 0 && longEdge in 320..1799) {
          val targetMax = min(3072, longEdge * 3)
          val scale = targetMax.toFloat() / longEdge.toFloat()
          val newW = max(1, (width * scale).roundToInt())
          val newH = max(1, (height * scale).roundToInt())
          try {
            val retryBitmap = Bitmap.createScaledBitmap(bitmap, newW, newH, true)
            val retryImage = InputImage.fromBitmap(retryBitmap, 0)
            val retryTask = barcodeScanner.process(retryImage).addOnCompleteListener {
              if (retryBitmap !== bitmap) {
                try {
                  retryBitmap.recycle()
                } catch (_: Exception) {
                }
              }
            }
            val retryBarcodes = Tasks.await(retryTask, 10L, TimeUnit.SECONDS)
            for (barcode in retryBarcodes) {
              val value = barcode.rawValue
              if (!value.isNullOrEmpty()) {
                qrArray.put(value)
              }
            }
          } catch (_: OutOfMemoryError) {
            // Best-effort fallback; keep primary text OCR output intact.
          } catch (_: Exception) {
            // Best-effort fallback; keep primary text OCR output intact.
          }
        }

        val lines = mutableListOf<PositionedLine>()
        for (block in textResult.textBlocks) {
          for (line in block.lines) {
            val trimmed = line.text.trim()
            if (trimmed.isNotEmpty()) {
              val box = line.boundingBox
              lines.add(PositionedLine(box?.top ?: 0, box?.left ?: 0, trimmed))
            }
          }
        }
        // Group into horizontal rows before sorting left-to-right (strictly transitive,
        // preventing TimSort IllegalArgumentException on dense/skewed layouts).
        val byTop = lines.sortedBy { it.top }
        val rows = mutableListOf<MutableList<PositionedLine>>()
        for (entry in byTop) {
          val lastRow = rows.lastOrNull()
          if (lastRow != null && kotlin.math.abs(entry.top - lastRow.first().top) <= 12) {
            lastRow.add(entry)
          } else {
            rows.add(mutableListOf(entry))
          }
        }
        val linesArray = JSONArray()
        for (row in rows) {
          row.sortBy { it.left }
          for (entry in row) {
            linesArray.put(entry.text)
          }
        }

        val elapsed = SystemClock.elapsedRealtime() - startMs
        JSONObject()
          .put("qrPayloads", qrArray)
          .put("textLines", linesArray)
          .put("width", width)
          .put("height", height)
          .put("nativeMs", elapsed)
          .toString()
      } catch (_: Exception) {
        errorJson("ML Kit OCR request failed.")
      } finally {
        releasePrimary()
      }
    }
  }

  private fun openInputStream(context: Context, rawUri: String): InputStream? {
    val trimmed = rawUri.trim()
    if (trimmed.isEmpty()) return null
    if (trimmed.startsWith("content://")) {
      return context.contentResolver.openInputStream(Uri.parse(trimmed))
    }
    if (trimmed.startsWith("file://")) {
      val parsedPath = Uri.parse(trimmed).path
      if (!parsedPath.isNullOrEmpty()) {
        val parsedFile = File(parsedPath)
        if (parsedFile.exists()) return parsedFile.inputStream()
      }
      // Fallback for unencoded `#` or `?` in local file paths.
      val rawFile = File(trimmed.removePrefix("file://"))
      if (rawFile.exists()) return rawFile.inputStream()
      return context.contentResolver.openInputStream(Uri.parse(trimmed))
    }
    val file = File(trimmed)
    return if (file.exists()) file.inputStream() else null
  }

  private fun decodeScaledOrientedBitmap(
    context: Context,
    rawUri: String,
    maxDimension: Int
  ): Bitmap? {
    val orientation = try {
      openInputStream(context, rawUri)?.use { stream ->
        ExifInterface(stream).getAttributeInt(
          ExifInterface.TAG_ORIENTATION,
          ExifInterface.ORIENTATION_NORMAL
        )
      } ?: ExifInterface.ORIENTATION_NORMAL
    } catch (_: Exception) {
      ExifInterface.ORIENTATION_NORMAL
    }

    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    openInputStream(context, rawUri)?.use { stream ->
      BitmapFactory.decodeStream(stream, null, bounds)
    }
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
      return null
    }

    var sampleSize = 1
    val longEdge = max(bounds.outWidth, bounds.outHeight)
    while (longEdge / (sampleSize * 2) >= maxDimension) {
      sampleSize *= 2
    }

    val decodeOpts = BitmapFactory.Options().apply {
      inSampleSize = sampleSize
      inPreferredConfig = Bitmap.Config.ARGB_8888
    }
    val decoded = openInputStream(context, rawUri)?.use { stream ->
      BitmapFactory.decodeStream(stream, null, decodeOpts)
    } ?: return null

    // Combine EXIF rotation/flip + downscale into ONE matrix so at most one
    // output bitmap is allocated (avoids double/triple peak heap on 48 MP photos).
    val matrix = Matrix()
    when (orientation) {
      ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
      ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
      ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
      ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.postScale(-1f, 1f)
      ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.postScale(1f, -1f)
      // EXIF 5 (TRANSPOSE): swap X/Y -> rotate 90° then flip horizontally around Y axis in post space.
      ExifInterface.ORIENTATION_TRANSPOSE -> {
        matrix.postRotate(90f)
        matrix.postScale(-1f, 1f)
      }
      // EXIF 7 (TRANSVERSE): rotate 270° then flip horizontally in post space.
      ExifInterface.ORIENTATION_TRANSVERSE -> {
        matrix.postRotate(270f)
        matrix.postScale(-1f, 1f)
      }
    }

    val curLong = max(decoded.width, decoded.height)
    if (curLong > maxDimension) {
      val scale = maxDimension.toFloat() / curLong.toFloat()
      matrix.postScale(scale, scale)
    }

    if (matrix.isIdentity) {
      return decoded
    }

    return try {
      val transformed = Bitmap.createBitmap(
        decoded,
        0,
        0,
        decoded.width,
        decoded.height,
        matrix,
        true
      )
      if (transformed !== decoded) {
        decoded.recycle()
      }
      transformed
    } catch (t: Throwable) {
      decoded.recycle()
      throw t
    }
  }

  private fun errorJson(message: String): String {
    return JSONObject().put("error", message).toString()
  }
}
