package com.wkisai.parole

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.OpenableColumns
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.Charset
import java.nio.charset.CodingErrorAction

/**
 * Guscio dell'app Parole: mostra parole/web (incluso nell'APK). L'analisi di Airbnb arriva dai file pubblicati
 * da bbb su GitHub; i CSV di Booking si scelgono dall'app o le si condividono da un'altra app.
 */
class MainActivity : Activity() {

    private lateinit var web: WebView
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var pageReady = false
    private var pendingImport: Pair<String, String>? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val loader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()
        web = WebView(this)
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.settings.allowFileAccess = false
        web.settings.allowContentAccess = false
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                loader.shouldInterceptRequest(request.url)

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (request.url.host == APP_HOST) return false
                open(request.url.toString())          // tutto il resto si apre nel browser, non dentro l'app
                return true
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams
            ): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = callback
                return try {
                    startActivityForResult(params.createIntent(), REQ_FILE)
                    true
                } catch (e: Exception) {
                    fileCallback = null
                    false
                }
            }
        }
        web.addJavascriptInterface(Bridge(), "Android")
        setContentView(web)
        receive(intent)
        web.loadUrl("https://$APP_HOST/assets/index.html")
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        receive(intent)
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQ_FILE) {
            fileCallback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data))
            fileCallback = null
        }
    }

    /** Un file (o un testo) condiviso con Parole o aperto con Parole: lo legge e lo passa alla pagina. */
    private fun receive(i: Intent?) {
        if (i == null) return
        val uri: Uri? = when (i.action) {
            Intent.ACTION_SEND -> if (Build.VERSION.SDK_INT >= 33) i.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
                                  else @Suppress("DEPRECATION") i.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)
            Intent.ACTION_VIEW -> i.data
            else -> null
        }
        val text = if (i.action == Intent.ACTION_SEND) i.getStringExtra(Intent.EXTRA_TEXT) else null
        if (uri == null && text.isNullOrBlank()) return
        Thread {
            val got = try {
                if (uri != null) readUri(uri) else Pair("testo condiviso", text!!)
            } catch (e: Exception) {
                null
            }
            runOnUiThread {
                if (got == null) return@runOnUiThread
                if (pageReady) deliver(got) else pendingImport = got
            }
        }.start()
    }

    private fun readUri(uri: Uri): Pair<String, String> {
        var name = "file condiviso"
        try {
            contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst() && !c.isNull(0)) name = c.getString(0)
            }
        } catch (e: Exception) {
            // nome non disponibile: va bene quello generico
        }
        val bytes = contentResolver.openInputStream(uri)?.use { input ->
            val out = java.io.ByteArrayOutputStream()
            val buf = ByteArray(64 * 1024)
            while (true) {
                val n = input.read(buf)
                if (n < 0) break
                out.write(buf, 0, n)
                if (out.size() > MAX_BYTES) throw IllegalStateException("file troppo grande")
            }
            out.toByteArray()
        } ?: throw IllegalStateException("file non leggibile")
        return Pair(name, decode(bytes))
    }

    /** UTF-8 se il file lo è davvero, altrimenti Windows-1252 (i CSV salvati da Excel). */
    private fun decode(bytes: ByteArray): String = try {
        Charsets.UTF_8.newDecoder()
            .onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT)
            .decode(ByteBuffer.wrap(bytes)).toString()
    } catch (e: CharacterCodingException) {
        String(bytes, Charset.forName("windows-1252"))
    }

    private fun deliver(p: Pair<String, String>) {
        web.evaluateJavascript("window.paroleImport && window.paroleImport(${JSONObject.quote(p.first)}, ${JSONObject.quote(p.second)})", null)
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        // prima chiude l'importazione o la parola aperta; solo dopo esce dall'app
        web.evaluateJavascript("window.paroleBack ? window.paroleBack() : false") { handled ->
            if (handled != "true") finish()
        }
    }

    override fun onPause() { web.onPause(); super.onPause() }
    override fun onResume() { super.onResume(); web.onResume() }
    override fun onDestroy() { web.destroy(); super.onDestroy() }

    private fun open(url: String) {
        if (!url.startsWith("https://")) return
        runOnUiThread {
            try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } catch (e: Exception) { }
        }
    }

    inner class Bridge {
        /** La pagina è pronta: le consegno il file condiviso, se c'è. */
        @JavascriptInterface
        fun ready() = runOnUiThread {
            pageReady = true
            pendingImport?.let { deliver(it) }
            pendingImport = null
        }

        @JavascriptInterface
        fun openExternal(url: String) = open(url)

        @JavascriptInterface
        fun version(): String = try { packageManager.getPackageInfo(packageName, 0).versionName ?: "?" } catch (e: Exception) { "?" }

        /** Condivisione di Android (WhatsApp, email…) con l'elenco delle parole. */
        @JavascriptInterface
        fun shareText(text: String) = runOnUiThread {
            try {
                val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
                startActivity(Intent.createChooser(send, null))
            } catch (e: Exception) {
                // nessuna app per condividere
            }
        }
    }

    companion object {
        private const val APP_HOST = "appassets.androidplatform.net"
        private const val REQ_FILE = 42
        private const val MAX_BYTES = 20 * 1024 * 1024
    }
}
