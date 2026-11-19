package dev.omni.pilot.api

import okhttp3.Interceptor
import okhttp3.Response

/**
 * Debug-only timing: one line per call, `<METHOD> <path without query> <status> <ms>ms st=<Server-Timing or ->`.
 * Never logs the query string, a header other than the server's own Server-Timing phase list, or a body.
 */
class TimingInterceptor(
    private val nanoTime: () -> Long = System::nanoTime,
    private val log: (String) -> Unit,
) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val req = chain.request()
        val start = nanoTime()
        val res = chain.proceed(req)
        val ms = (nanoTime() - start) / 1_000_000
        log("${req.method} ${req.url.encodedPath} ${res.code} ${ms}ms st=${res.header("Server-Timing") ?: "-"}")
        return res
    }
}
