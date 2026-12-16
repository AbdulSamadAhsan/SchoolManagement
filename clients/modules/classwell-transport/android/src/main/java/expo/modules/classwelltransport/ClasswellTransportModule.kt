package expo.modules.classwelltransport

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.TimeUnit
import okhttp3.CookieJar
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

class ClasswellTransportModule : Module() {
  // Separate from WebView and React Native's shared cookie store. A redirect
  // must never forward login data or a trip cookie to a different destination.
  private val client = OkHttpClient.Builder()
    .cookieJar(CookieJar.NO_COOKIES)
    .followRedirects(false)
    .followSslRedirects(false)
    .retryOnConnectionFailure(false)
    .callTimeout(15, TimeUnit.SECONDS)
    .build()

  override fun definition() = ModuleDefinition {
    Name("ClasswellTransport")
    AsyncFunction("send") { path: String, school: String, cookie: String, body: String ->
      require(path.matches(Regex("login|logout|tracking/RTE-[0-9]+")))
      val request = Request.Builder()
        .url("https://classwell-school-manager.vercel.app/api/" + path)
        .method(if (path.startsWith("tracking/")) "PATCH" else "POST",
          body.toRequestBody("application/json".toMediaType()))
      if (school.isNotEmpty()) request.header("X-Classwell-School", school)
      if (cookie.isNotEmpty()) request.header("Cookie", cookie)
      client.newCall(request.build()).execute().use { response ->
        val name = "classwell_auth" + (if (school.isEmpty()) "" else "_" + school) + "="
        mapOf(
          "status" to response.code,
          "date" to (response.header("Date") ?: ""),
          "cookie" to (response.headers("Set-Cookie").firstOrNull { it.startsWith(name) } ?: ""),
          "text" to (response.body?.string() ?: "")
        )
      }
    }
  }
}
