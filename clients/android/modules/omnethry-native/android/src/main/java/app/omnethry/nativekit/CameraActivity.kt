package app.omnethry.nativekit

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.view.ViewGroup
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.FileProvider
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Takes one photo, with this app's own camera or the phone's, into the app's cache. The photo never
 * reaches the phone's gallery.
 */
class CameraActivity : ComponentActivity() {
  private lateinit var photo: File
  private var launched = false

  private val permission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
    if (granted) {
      open()
    } else {
      setResult(Activity.RESULT_FIRST_USER)
      finish()
    }
  }

  private val system = registerForActivityResult(ActivityResultContracts.TakePicture()) { taken -> done(taken) }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val kept = savedInstanceState?.getString(PHOTO)
    // Named for when it was taken, which is what the owner will know it by.
    val name = "photo-${SimpleDateFormat("yyyyMMdd-HHmmss", Locale.ROOT).format(Date())}.jpg"
    photo = if (kept != null) File(kept) else File(File(cacheDir, "camera"), name)
    photo.parentFile!!.mkdirs()
    launched = savedInstanceState?.getBoolean(LAUNCHED) == true
    if (launched) return

    if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) open()
    else permission.launch(Manifest.permission.CAMERA)
  }

  override fun onSaveInstanceState(outState: Bundle) {
    super.onSaveInstanceState(outState)
    outState.putString(PHOTO, photo.path)
    outState.putBoolean(LAUNCHED, launched)
  }

  private fun open() {
    if (intent.getBooleanExtra(SYSTEM, false)) {
      launched = true
      try {
        system.launch(FileProvider.getUriForFile(this, "$packageName.files", photo))
      } catch (_: android.content.ActivityNotFoundException) {
        show()
      }
    } else {
      show()
    }
  }

  private fun done(taken: Boolean) {
    if (taken && photo.length() > 0) {
      setResult(Activity.RESULT_OK, Intent().setData(Uri.fromFile(photo)))
    } else {
      photo.delete()
    }
    finish()
  }

  private fun show() {
    val preview = PreviewView(this)
    val density = resources.displayMetrics.density
    val margin = (24 * density).toInt()
    val capture = ImageCapture.Builder().setCaptureMode(ImageCapture.CAPTURE_MODE_MINIMIZE_LATENCY).build()
    val shutter = Button(this).apply {
      text = intent.getStringExtra(SHUTTER)
      minHeight = (56 * density).toInt()
      setOnClickListener {
        isEnabled = false
        capture.takePicture(
          ImageCapture.OutputFileOptions.Builder(photo).build(),
          mainExecutor,
          object : ImageCapture.OnImageSavedCallback {
            override fun onImageSaved(results: ImageCapture.OutputFileResults) = done(true)

            override fun onError(exception: ImageCaptureException) = done(false)
          },
        )
      }
    }
    val cancel = Button(this).apply {
      text = intent.getStringExtra(CANCEL)
      minHeight = (48 * density).toInt()
      setOnClickListener { done(false) }
    }
    val wrap = ViewGroup.LayoutParams.WRAP_CONTENT
    val match = ViewGroup.LayoutParams.MATCH_PARENT
    val buttons = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER
      addView(cancel)
      addView(shutter, LinearLayout.LayoutParams(wrap, wrap).apply { marginStart = margin })
    }
    setContentView(FrameLayout(this).apply {
      fitsSystemWindows = true
      addView(preview, FrameLayout.LayoutParams(match, match))
      addView(buttons, FrameLayout.LayoutParams(match, wrap, Gravity.BOTTOM).apply { bottomMargin = margin * 2 })
    })

    val pending = ProcessCameraProvider.getInstance(this)
    pending.addListener({
      val provider = pending.get()
      val view = Preview.Builder().build().also { it.surfaceProvider = preview.surfaceProvider }
      val camera =
        if (provider.hasCamera(CameraSelector.DEFAULT_BACK_CAMERA)) CameraSelector.DEFAULT_BACK_CAMERA
        else CameraSelector.DEFAULT_FRONT_CAMERA
      provider.unbindAll()
      provider.bindToLifecycle(this, camera, view, capture)
    }, mainExecutor)
  }

  companion object {
    const val SYSTEM = "system"
    const val SHUTTER = "shutter"
    const val CANCEL = "cancel"
    private const val PHOTO = "photo"
    private const val LAUNCHED = "launched"
  }
}
