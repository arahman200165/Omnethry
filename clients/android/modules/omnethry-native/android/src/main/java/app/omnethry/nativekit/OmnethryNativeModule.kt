package app.omnethry.nativekit

import android.app.Activity
import android.content.Intent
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
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response

private const val SCAN_REQUEST = 0x4F4D
private const val STREAM_EVENT = "onStream"

/** What the app needs from Android and React Native does not give. */
class OmnethryNativeModule : Module() {
  private val streams = ConcurrentHashMap<String, Call>()
  private var scanning: Promise? = null

  override fun definition() = ModuleDefinition {
    Name("OmnethryNative")
    Events(STREAM_EVENT)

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
      // The host sends something every 20 seconds, so a minute of silence means it has gone.
      val client = PinnedHttps.client(pin).newBuilder().readTimeout(60, TimeUnit.SECONDS).build()
      val call = client.newCall(build(url, "GET", headers, null))
      streams.put(id, call)?.cancel()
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

    OnDestroy {
      streams.values.forEach { it.cancel() }
      streams.clear()
    }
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
