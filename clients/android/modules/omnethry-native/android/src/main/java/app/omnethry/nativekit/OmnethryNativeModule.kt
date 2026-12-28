package app.omnethry.nativekit

import androidx.fragment.app.FragmentActivity
import android.app.Activity
import android.app.AlarmManager
import android.app.NotificationManager
import android.content.ClipData
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.view.WindowManager
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.IOException
import java.security.SecureRandom
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Dispatcher
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response

private const val SCAN_REQUEST = 0x4F4D
private const val PICK_REQUEST = 0x4F4E
private const val CAMERA_REQUEST = 0x4F4F
private const val SAVE_REQUEST = 0x4F50
private const val UPLOAD_EVENT = "onUpload"
private const val STREAM_EVENT = "onStream"
private const val SHARE_EVENT = "onShare"

/** What the app needs from Android and React Native does not give. */
class OmnethryNativeModule : Module() {
  private val streams = ConcurrentHashMap<String, Call>()
  private var scanning: Promise? = null
  private var picking: Promise? = null
  private var photographing: Promise? = null
  private var saving: Pair<String, Promise>? = null
  // Shared while the app was already running, and not yet asked for.
  private var shared: Map<String, Any?>? = null

  private val context get() = requireNotNull(appContext.reactContext).applicationContext

  override fun definition() = ModuleDefinition {
    Name("OmnethryNative")
    Events(STREAM_EVENT, SHARE_EVENT, UPLOAD_EVENT)

    // Files the owner picks. Answers their addresses, none if they gave up.
    AsyncFunction("pickFiles") { promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null || picking != null) {
        promise.resolve(emptyList<String>())
      } else {
        picking = promise
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT)
          .addCategory(Intent.CATEGORY_OPENABLE)
          .setType("*/*")
          .putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("image/jpeg", "image/png", "application/pdf"))
          .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        activity.startActivityForResult(intent, PICK_REQUEST)
      }
    }

    AsyncFunction("takePhoto") { system: Boolean, shutter: String, cancel: String, promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null || photographing != null) {
        promise.resolve(null)
      } else {
        photographing = promise
        val intent = Intent(activity, CameraActivity::class.java)
          .putExtra(CameraActivity.SYSTEM, system)
          .putExtra(CameraActivity.SHUTTER, shutter)
          .putExtra(CameraActivity.CANCEL, cancel)
        activity.startActivityForResult(intent, CAMERA_REQUEST)
      }
    }

    AsyncFunction("stageFile") { uri: String, key: String, promise: Promise ->
      thread {
        try {
          promise.resolve(StagedFiles.stage(context, Uri.parse(uri), key))
        } catch (e: StagingRefused) {
          promise.reject(e.code, e.code, null)
        } catch (e: Exception) {
          promise.reject("file.unreadable", "file.unreadable", null)
        }
      }
    }

    AsyncFunction("removeLocation") { id: String, key: String -> StagedFiles.removeLocation(context, id, key) }
    AsyncFunction("removeStaged") { id: String -> StagedFiles.remove(context, id) }
    AsyncFunction("stagedFiles") { -> StagedFiles.list(context) }
    AsyncFunction("clearStaged") { -> StagedFiles.clear(context) }

    // Sends the parts the host lacks, and answers its status for the last one tried.
    AsyncFunction("uploadFile") {
        id: String, key: String, url: String, headers: Map<String, String>, partBytes: Int, have: List<Int>, pin: String,
        promise: Promise ->
      thread {
        val bytes = try {
          StagedFiles.read(context, id, key)
        } catch (e: Exception) {
          promise.reject("file.unreadable", "file.unreadable", null)
          return@thread
        }
        try {
          val reply = Uploads.send(bytes, url, headers, partBytes, have.toSet(), pin) { sent ->
            UploadService.progress(context, sent, bytes.size)
            sendEvent(UPLOAD_EVENT, mapOf("id" to id, "sent" to sent))
          }
          promise.resolve(mapOf("status" to reply.status, "body" to reply.body))
        } catch (e: Exception) {
          fail(promise, e)
        }
      }
    }

    // Alarms for reminders, replacing those set before. Times are in milliseconds.
    Function("setReminders") {
        ids: List<String>, times: List<Double>, due: List<String>, title: String, channel: String ->
      Alarms.set(context, ids.zip(times) { id, at -> Alarm(id, at.toLong()) }, due.toSet(), title, channel)
    }
    Function("clearReminders") { Alarms.clear(context) }

    Function("showNotice") { title: String, channel: String -> Alarms.notice(context, title, channel) }
    Function("clearNotice") { Alarms.withdrawNotice(context) }

    Function("reminderAccess") {
      mapOf(
        "notifications" to context.getSystemService(NotificationManager::class.java).areNotificationsEnabled(),
        "exact" to context.getSystemService(AlarmManager::class.java).canScheduleExactAlarms(),
      )
    }

    // Android grants these only on its own pages.
    Function("openNotificationSettings") {
      openSettings(
        Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName),
      )
    }
    Function("openExactAlarmSettings") {
      openSettings(
        Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.fromParts("package", context.packageName, null)),
      )
    }

    Function("startUploadNotice") { title: String -> UploadService.start(context, title) }
    Function("stopUploadNotice") { UploadService.stop(context) }

    AsyncFunction("download") {
        url: String, headers: Map<String, String>, pin: String, name: String, type: String, promise: Promise ->
      thread {
        try {
          val download = ViewedFiles.download(context, url, headers, pin, name, type)
          promise.resolve(mapOf("status" to download.status, "uri" to download.uri))
        } catch (e: Exception) {
          fail(promise, e)
        }
      }
    }

    AsyncFunction("pdfPageCount") { uri: String -> ViewedFiles.pageCount(context, uri) }
    AsyncFunction("pdfPage") { uri: String, page: Int, width: Int -> ViewedFiles.page(context, uri, page, width) }
    AsyncFunction("clearViewed") { -> ViewedFiles.clear(context) }

    // Lends the copy to whichever app the owner picks.
    AsyncFunction("openWith") { uri: String, type: String ->
      val activity = requireNotNull(appContext.currentActivity)
      val shareable = ViewedFiles.shareable(activity, uri)
      val view = Intent(Intent.ACTION_VIEW)
        .setDataAndType(shareable, type)
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      view.clipData = ClipData.newRawUri(null, shareable)
      activity.startActivity(Intent.createChooser(view, null))
    }

    // A copy where the owner says, outside the app's keeping.
    AsyncFunction("saveCopy") { uri: String, name: String, type: String, promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null || saving != null) {
        promise.resolve(false)
      } else {
        saving = uri to promise
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT)
          .addCategory(Intent.CATEGORY_OPENABLE)
          .setType(type)
          .putExtra(Intent.EXTRA_TITLE, name)
        activity.startActivityForResult(intent, SAVE_REQUEST)
      }
    }

    AsyncFunction("request") {
        url: String, method: String, headers: Map<String, String>, body: String?, pin: String, promise: Promise ->
      PinnedHttps.client(pin).newCall(build(url, method, headers, body)).enqueue(object : Callback {
        override fun onFailure(call: Call, e: IOException) = fail(promise, e)

        override fun onResponse(call: Call, response: Response) {
          try {
            response.use {
              promise.resolve(
                mapOf(
                  "status" to it.code,
                  "headers" to it.headers.names().associateWith { name -> it.header(name) ?: "" },
                  "body" to (it.body?.string() ?: ""),
                )
              )
            }
          } catch (e: IOException) {
            fail(promise, e)
          }
        }
      })
    }

    AsyncFunction("probe") { host: String, port: Int, promise: Promise ->
      thread {
        try {
          promise.resolve(HostProbe.fingerprint(host, port))
        } catch (e: Exception) {
          fail(promise, e)
        }
      }
    }

    // A line of a server-sent stream arrives as an event, until the stream is closed or ends.
    Function("openStream") { id: String, url: String, headers: Map<String, String>, pin: String ->
      // The host sends something every 20 seconds, so a minute of silence means it has gone. A stream
      // stays open for as long as it is followed, so it waits in a queue of its own: in the shared one
      // it would hold back ordinary requests to the same host, which only a few may have at once.
      val client = PinnedHttps.client(pin).newBuilder()
        .readTimeout(60, TimeUnit.SECONDS)
        .dispatcher(Dispatcher())
        .build()
      val call = client.newCall(build(url, "GET", headers, null))
      // Only one is followed at a time. An activity that Android rebuilt can leave its old one open.
      streams.keys.toList().forEach { streams.remove(it)?.cancel() }
      streams[id] = call
      call.enqueue(object : Callback {
        override fun onFailure(call: Call, e: IOException) = closed(id, 0)

        override fun onResponse(call: Call, response: Response) {
          var status = response.code
          try {
            response.use {
              val source = it.body?.source() ?: return@use
              if (!it.isSuccessful) return@use
              sendEvent(STREAM_EVENT, mapOf("id" to id, "open" to true))
              while (!source.exhausted()) {
                val line = source.readUtf8LineStrict()
                if (line.startsWith("data:")) {
                  sendEvent(STREAM_EVENT, mapOf("id" to id, "data" to line.substring(5).trim()))
                }
              }
            }
          } catch (_: IOException) {
            status = 0
          }
          closed(id, status)
        }
      })
    }

    Function("closeStream") { id: String ->
      streams.remove(id)?.cancel()
    }

    AsyncFunction("createDeviceKey") { -> DeviceKey.create() }
    AsyncFunction("sign") { message: String -> DeviceKey.sign(message) }
    AsyncFunction("deleteDeviceKey") { -> DeviceKey.delete() }

    Function("canUseFingerprint") { FingerprintKey.available(context) }
    Function("hasFingerprintKey") { FingerprintKey.exists() }
    AsyncFunction("createFingerprintKey") { -> FingerprintKey.create() }
    AsyncFunction("deleteFingerprintKey") { -> FingerprintKey.delete() }
    AsyncFunction("signWithFingerprint") { message: String, title: String, cancel: String, promise: Promise ->
      val activity = appContext.currentActivity as? FragmentActivity
      if (activity == null) {
        promise.reject("fingerprint.unavailable", "No screen to ask on.", null)
      } else {
        FingerprintKey.sign(activity, message, title, cancel) { signature, failure ->
          if (failure == null) promise.resolve(signature) else promise.reject(failure, "Not signed.", null)
        }
      }
    }

    Function("randomHex") { bytes: Int ->
      val random = ByteArray(bytes).also { SecureRandom().nextBytes(it) }
      random.joinToString("") { "%02x".format(it) }
    }

    Function("randomUuid") { -> UUID.randomUUID().toString() }

    // Keeps screenshots and the app switcher from showing what is on screen.
    Function("setSecureScreen") { secure: Boolean ->
      appContext.currentActivity?.let { activity ->
        activity.runOnUiThread {
          if (secure) activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
          else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
        }
      }
    }

    AsyncFunction("scanQrCode") { title: String, cancel: String, promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null || scanning != null) {
        promise.resolve(null)
      } else {
        scanning = promise
        val intent = Intent(activity, ScannerActivity::class.java)
          .putExtra(ScannerActivity.TITLE, title)
          .putExtra(ScannerActivity.CANCEL, cancel)
        activity.startActivityForResult(intent, SCAN_REQUEST)
      }
    }

    OnActivityResult { _, (requestCode, resultCode, data) ->
      if (requestCode == PICK_REQUEST) {
        val waiting = picking
        picking = null
        val clip = data?.clipData
        val uris = if (resultCode != Activity.RESULT_OK) {
          emptyList()
        } else if (clip != null) {
          (0 until clip.itemCount).map { clip.getItemAt(it).uri.toString() }
        } else {
          listOfNotNull(data?.data?.toString())
        }
        waiting?.resolve(uris)
      }
      if (requestCode == CAMERA_REQUEST) {
        val waiting = photographing
        photographing = null
        if (resultCode == Activity.RESULT_FIRST_USER) {
          waiting?.reject("camera_denied", "The camera was not allowed", null)
        } else {
          waiting?.resolve(data?.data?.toString())
        }
      }
      if (requestCode == SAVE_REQUEST) {
        val (source, waiting) = saving ?: return@OnActivityResult
        saving = null
        val destination = data?.data
        if (resultCode != Activity.RESULT_OK || destination == null) {
          waiting.resolve(false)
        } else {
          thread {
            try {
              ViewedFiles.copyTo(context, source, destination)
              waiting.resolve(true)
            } catch (e: Exception) {
              waiting.reject("file.not_saved", "file.not_saved", null)
            }
          }
        }
      }
      if (requestCode == SCAN_REQUEST) {
        val waiting = scanning
        scanning = null
        if (resultCode == Activity.RESULT_FIRST_USER) {
          waiting?.reject("camera_denied", "The camera was not allowed", null)
        } else {
          waiting?.resolve(data?.getStringExtra(ScannerActivity.TEXT))
        }
      }
    }

    OnNewIntent { intent ->
      SharedText.take(intent, appContext.currentActivity?.referrer?.host)?.let {
        shared = it
        sendEvent(SHARE_EVENT, emptyMap<String, Any?>())
      }
    }

    // What was shared to this app, given once: at its start, or while it was running.
    Function("takeSharedText") {
      val activity = appContext.currentActivity
      val taken = shared ?: SharedText.take(activity?.intent, activity?.referrer?.host)
      shared = null
      taken
    }

    // Back to the app the owner was in.
    Function("leave") {
      appContext.currentActivity?.moveTaskToBack(true)
      Unit
    }

    OnDestroy {
      streams.values.forEach { it.cancel() }
      streams.clear()
    }
  }

  private fun openSettings(intent: Intent) {
    appContext.currentActivity?.startActivity(intent)
  }

  private fun build(url: String, method: String, headers: Map<String, String>, body: String?): Request {
    // Nothing leaves this module in clear text.
    require(url.startsWith("https://"))
    val builder = Request.Builder().url(url)
    headers.forEach { (name, value) -> builder.header(name, value) }
    val type = headers.entries.firstOrNull { it.key.equals("content-type", true) }?.value ?: "application/json"
    val content = body?.toRequestBody(type.toMediaType())
      ?: if (method == "POST" || method == "PUT" || method == "PATCH") "".toRequestBody(null) else null
    return builder.method(method, content).build()
  }

  /** The message names the kind of failure and never the address or content. */
  private fun fail(promise: Promise, error: Throwable) {
    val code = if (PinnedHttps.isMismatch(error)) "certificate_mismatch" else "unreachable"
    promise.reject(code, code, null)
  }

  private fun closed(id: String, status: Int) {
    // A stream that was closed on purpose reports nothing.
    if (streams.remove(id) != null) sendEvent(STREAM_EVENT, mapOf("id" to id, "closed" to status))
  }
}
