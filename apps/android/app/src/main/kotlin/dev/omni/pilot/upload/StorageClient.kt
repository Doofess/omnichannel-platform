package dev.omni.pilot.upload

import java.util.concurrent.TimeUnit
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient

private const val UPLOAD_PATH = "/storage/v1/object/upload/sign/"
private val LOCAL_HOSTS = setOf("127.0.0.1", "localhost", "10.0.2.2")

/**
 * The client for the Storage PUT (plan 37b ruling 7). It is built from nothing so that none of the API client's
 * settings can reach Storage: no interceptors (the API bearer is added by one), no cookie jar, no redirects (a signed
 * link answering 3xx is a failure, never followed to another host) and a 60 s cap on the whole call.
 */
fun storageClient(): OkHttpClient = OkHttpClient.Builder()
    .followRedirects(false)
    .followSslRedirects(false)
    .callTimeout(60, TimeUnit.SECONDS)
    .build()

/**
 * True for a signed Storage upload link: `https`, or `http` to this machine's own hosts (the local stack the emulator
 * reaches), with the signed-upload path and no credentials in the address. Anything else is never contacted.
 */
internal fun isUploadUrl(url: String): Boolean {
    val parsed = url.toHttpUrlOrNull() ?: return false
    if (parsed.username.isNotEmpty() || parsed.password.isNotEmpty()) return false
    if (!parsed.encodedPath.contains(UPLOAD_PATH)) return false
    return parsed.isHttps || parsed.host in LOCAL_HOSTS
}
