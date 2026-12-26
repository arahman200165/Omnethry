package app.omnethry.nativekit

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Bundle
import android.util.Size
import android.view.Gravity
import android.view.ViewGroup
import android.widget.Button
import android.widget.FrameLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.ReaderException
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import java.util.concurrent.Executors

/** Shows the camera until it reads a QR code. ZXing, so that nothing closed source is needed. */
class ScannerActivity : ComponentActivity() {
  private val analysis = Executors.newSingleThreadExecutor()
  private lateinit var preview: PreviewView

  private val permission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
    if (granted) {
      start()
    } else {
      setResult(Activity.RESULT_FIRST_USER)
      finish()
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    preview = PreviewView(this)
    val margin = (24 * resources.displayMetrics.density).toInt()
    val title = TextView(this).apply {
      text = intent.getStringExtra(TITLE)
      textSize = 18f
      setTextColor(Color.WHITE)
      setShadowLayer(6f, 0f, 0f, Color.BLACK)
      gravity = Gravity.CENTER
    }
    val cancel = Button(this).apply {
      text = intent.getStringExtra(CANCEL)
      minHeight = (48 * resources.displayMetrics.density).toInt()
      setOnClickListener { finish() }
    }
    val wrap = ViewGroup.LayoutParams.WRAP_CONTENT
    val match = ViewGroup.LayoutParams.MATCH_PARENT
    setContentView(FrameLayout(this).apply {
      fitsSystemWindows = true
      addView(preview, FrameLayout.LayoutParams(match, match))
      addView(title, FrameLayout.LayoutParams(match, wrap, Gravity.TOP).apply { setMargins(margin, margin * 2, margin, 0) })
      addView(cancel, FrameLayout.LayoutParams(wrap, wrap, Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL).apply {
        bottomMargin = margin * 2
      })
    })

    if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) start()
    else permission.launch(Manifest.permission.CAMERA)
  }

  private fun start() {
    val pending = ProcessCameraProvider.getInstance(this)
    pending.addListener({
      val provider = pending.get()
      val view = Preview.Builder().build().also { it.surfaceProvider = preview.surfaceProvider }
      // The default of 640 by 480 is too coarse for a code as dense as a pairing code.
      val detail = ResolutionSelector.Builder()
        .setResolutionStrategy(
          ResolutionStrategy(Size(1280, 960), ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER)
        )
        .build()
      val reader = ImageAnalysis.Builder()
        .setResolutionSelector(detail)
        .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
        .build()
      reader.setAnalyzer(analysis) { image -> read(image) }
      val camera =
        if (provider.hasCamera(CameraSelector.DEFAULT_BACK_CAMERA)) CameraSelector.DEFAULT_BACK_CAMERA
        else CameraSelector.DEFAULT_FRONT_CAMERA
      provider.unbindAll()
      provider.bindToLifecycle(this, camera, view, reader)
    }, mainExecutor)
  }

  private fun read(image: ImageProxy) {
    image.use {
      val plane = it.planes[0]
      val data = ByteArray(plane.buffer.remaining())
      plane.buffer.get(data)
      val source = PlanarYUVLuminanceSource(
        data, plane.rowStride, it.height, 0, 0, it.width, it.height, false
      )
      val text = try {
        QRCodeReader().decode(BinaryBitmap(HybridBinarizer(source)), mapOf(DecodeHintType.TRY_HARDER to true)).text
      } catch (_: ReaderException) {
        return
      }
      runOnUiThread {
        if (!isFinishing) {
          setResult(Activity.RESULT_OK, Intent().putExtra(TEXT, text))
          finish()
        }
      }
    }
  }

  override fun onDestroy() {
    super.onDestroy()
    analysis.shutdown()
  }

  companion object {
    const val TITLE = "title"
    const val CANCEL = "cancel"
    const val TEXT = "text"
  }
}
