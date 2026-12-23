package com.geunheon.noveltranslator

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.util.Base64
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewClientCompat
import org.json.JSONObject
import org.json.JSONTokener
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

class MainActivity : AppCompatActivity() {

    private lateinit var root: FrameLayout
    private lateinit var uiWebView: WebView
    private lateinit var browserWebView: WebView
    private lateinit var bridge: AndroidBridge

    private val executor = Executors.newFixedThreadPool(4)
    private val mainHandler = Handler(Looper.getMainLooper())
    private val density: Float by lazy { resources.displayMetrics.density }

    private var pendingOpenCallback: String? = null
    private var pendingSaveCallback: String? = null
    private var pendingSaveContent: String = ""
    private var lastPageError: String? = null

    private val assetLoader: WebViewAssetLoader by lazy {
        WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()
    }

    private val openDocLauncher =
        registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
            val cb = pendingOpenCallback
            pendingOpenCallback = null
            if (cb == null) return@registerForActivityResult
            if (uri == null) {
                callUiJs("window.__onFilePicked(${JSONObject.quote(cb)}, null, null)")
                return@registerForActivityResult
            }
            executor.execute {
                try {
                    val bytes = contentResolver.openInputStream(uri)?.use { it.readBytes() }
                    if (bytes == null || bytes.isEmpty()) {
                        callUiJs("window.__onFilePicked(${JSONObject.quote(cb)}, null, ${JSONObject.quote("파일을 읽을 수 없습니다")})")
                    } else if (bytes.size > 5 * 1024 * 1024) {
                        callUiJs("window.__onFilePicked(${JSONObject.quote(cb)}, null, ${JSONObject.quote("파일이 너무 큽니다 (최대 5MB)")})")
                    } else {
                        val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
                        val name = queryDisplayName(uri) ?: "glossary.json"
                        callUiJs("window.__onFilePicked(${JSONObject.quote(cb)}, ${JSONObject.quote(b64)}, ${JSONObject.quote(name)})")
                    }
                } catch (e: Exception) {
                    callUiJs("window.__onFilePicked(${JSONObject.quote(cb)}, null, ${JSONObject.quote(e.message ?: "파일 읽기 오류")})")
                }
            }
        }

    private val saveDocLauncher =
        registerForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
            val cb = pendingSaveCallback
            pendingSaveCallback = null
            val content = pendingSaveContent
            pendingSaveContent = ""
            if (cb == null) return@registerForActivityResult
            if (uri == null) {
                callUiJs("window.__onFileSaved(${JSONObject.quote(cb)}, false, ${JSONObject.quote("취소되었습니다")})")
                return@registerForActivityResult
            }
            executor.execute {
                try {
                    val stream = contentResolver.openOutputStream(uri, "wt")
                        ?: throw IOException("출력 스트림을 열 수 없습니다")
                    stream.use { it.write(content.toByteArray(Charsets.UTF_8)) }
                    callUiJs("window.__onFileSaved(${JSONObject.quote(cb)}, true, ${JSONObject.quote("저장되었습니다")})")
                } catch (e: Exception) {
                    callUiJs("window.__onFileSaved(${JSONObject.quote(cb)}, false, ${JSONObject.quote(e.message ?: "저장 오류")})")
                }
            }
        }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.TRANSPARENT

        root = FrameLayout(this)
        root.setBackgroundColor(Color.parseColor("#F4ECD8"))
        setContentView(
            root,
            ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        )

        // Safe area: status bar, navigation bar, display cutout and IME keyboard.
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(
                bars.left,
                bars.top,
                bars.right,
                maxOf(bars.bottom, ime.bottom)
            )
            insets
        }

        setupUiWebView()
        setupBrowserWebView()

        bridge = AndroidBridge(this)
        uiWebView.addJavascriptInterface(bridge, "AndroidBridge")

        uiWebView.loadUrl("https://appassets.androidplatform.net/assets/index.html")

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                // Close the soft keyboard first if it is open.
                val rootInsets = ViewCompat.getRootWindowInsets(root)
                if (rootInsets != null && rootInsets.isVisible(WindowInsetsCompat.Type.ime())) {
                    WindowCompat.getInsetsController(window, window.decorView)
                        .hide(WindowInsetsCompat.Type.ime())
                    return
                }
                uiWebView.evaluateJavascript(
                    "(function(){ try { return window.__handleAndroidBack ? String(window.__handleAndroidBack()) : 'exit'; } catch(e){ return 'exit'; } })()"
                ) { raw ->
                    val result = try {
                        JSONTokener(raw ?: "exit").nextValue() as? String ?: "exit"
                    } catch (e: Exception) {
                        "exit"
                    }
                    when (result) {
                        "handled" -> {}
                        "browserBack" -> {
                            if (browserWebView.canGoBack()) {
                                browserWebView.goBack()
                            } else {
                                finish()
                            }
                        }
                        else -> finish()
                    }
                }
            }
        })
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupUiWebView() {
        uiWebView = WebView(this)
        uiWebView.setBackgroundColor(Color.parseColor("#F4ECD8"))
        root.addView(
            uiWebView,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        )

        uiWebView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            textZoom = 100
            mediaPlaybackRequiresUserGesture = true
        }
        uiWebView.overScrollMode = WebView.OVER_SCROLL_NEVER
        uiWebView.isVerticalScrollBarEnabled = false

        uiWebView.webChromeClient = WebChromeClient()

        uiWebView.webViewClient = object : WebViewClientCompat() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? = assetLoader.shouldInterceptRequest(request.url)

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val uri = request.url
                if (uri.host == "appassets.androidplatform.net") return false
                return openExternally(uri)
            }

            @Deprecated("Deprecated in Java")
            override fun shouldOverrideUrlLoading(view: WebView, url: String): Boolean {
                val uri = Uri.parse(url)
                if (uri.host == "appassets.androidplatform.net") return false
                return openExternally(uri)
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupBrowserWebView() {
        browserWebView = WebView(this)
        browserWebView.setBackgroundColor(Color.WHITE)
        browserWebView.visibility = View.GONE

        val params = FrameLayout.LayoutParams(0, 0)
        root.addView(browserWebView, params)

        browserWebView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            loadsImagesAutomatically = true
            useWideViewPort = true
            loadWithOverviewMode = true
            builtInZoomControls = true
            displayZoomControls = false
            setSupportZoom(true)
            javaScriptCanOpenWindowsAutomatically = true
            mediaPlaybackRequiresUserGesture = true
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            setGeolocationEnabled(false)
            userAgentString = MOBILE_USER_AGENT
        }

        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(browserWebView, true)
        }

        browserWebView.webChromeClient = WebChromeClient()

        browserWebView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                if (request.url.host == "appassets.androidplatform.net") {
                    return assetLoader.shouldInterceptRequest(request.url)
                }
                return null
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val uri = request.url
                val scheme = uri.scheme?.lowercase()
                if (scheme == "http" || scheme == "https") return false
                if (scheme == "about" || scheme == "data" || scheme == "javascript") return false
                return openExternally(uri)
            }

            @Deprecated("Deprecated in Java")
            override fun shouldOverrideUrlLoading(view: WebView, url: String): Boolean {
                val uri = Uri.parse(url)
                val scheme = uri.scheme?.lowercase()
                if (scheme == "http" || scheme == "https") return false
                if (scheme == "about" || scheme == "data" || scheme == "javascript") return false
                return openExternally(uri)
            }

            override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                lastPageError = null
                notifyBrowserState(url ?: "", view.title ?: "", loading = true, error = null)
            }

            override fun onPageFinished(view: WebView, url: String?) {
                notifyBrowserState(url ?: "", view.title ?: "", loading = false, error = lastPageError)
            }

            override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
                notifyBrowserState(url ?: "", view.title ?: "", loading = false, error = lastPageError)
            }

            override fun onReceivedError(
                view: WebView,
                request: WebResourceRequest,
                error: WebResourceError
            ) {
                if (request.isForMainFrame) {
                    lastPageError = error.description?.toString() ?: "페이지를 불러오지 못했습니다"
                    notifyBrowserState(
                        request.url.toString(),
                        view.title ?: "",
                        loading = false,
                        error = lastPageError
                    )
                }
            }

            override fun onReceivedHttpError(
                view: WebView,
                request: WebResourceRequest,
                errorResponse: WebResourceResponse
            ) {
                if (request.isForMainFrame && errorResponse.statusCode >= 400) {
                    lastPageError = "HTTP ${errorResponse.statusCode} 오류"
                    notifyBrowserState(
                        request.url.toString(),
                        view.title ?: "",
                        loading = false,
                        error = lastPageError
                    )
                }
            }
        }
    }

    private fun notifyBrowserState(url: String, title: String, loading: Boolean, error: String?) {
        try {
            val payload = JSONObject()
                .put("url", url)
                .put("title", title)
                .put("loading", loading)
                .put("canGoBack", browserWebView.canGoBack())
                .put("canGoForward", browserWebView.canGoForward())
                .put("error", error ?: JSONObject.NULL)
                .toString()
            val b64 = Base64.encodeToString(payload.toByteArray(Charsets.UTF_8), Base64.NO_WRAP)
            callUiJs("window.__onBrowserState && window.__onBrowserState(${JSONObject.quote(b64)})")
        } catch (_: Exception) {
        }
    }

    private fun callUiJs(js: String) {
        mainHandler.post {
            if (::uiWebView.isInitialized) uiWebView.evaluateJavascript(js, null)
        }
    }

    private fun postUiJs(js: String) {
        runOnUiThread {
            if (::uiWebView.isInitialized) uiWebView.evaluateJavascript(js, null)
        }
    }

    private fun queryDisplayName(uri: Uri): String? {
        return try {
            contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                ?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
        } catch (_: Exception) {
            null
        }
    }

    private fun openExternally(uri: Uri): Boolean {
        return try {
            val intent = Intent(Intent.ACTION_VIEW, uri).apply {
                addCategory(Intent.CATEGORY_BROWSABLE)
            }
            startActivity(intent)
            true
        } catch (e: Exception) {
            true
        }
    }

    fun applyChromeAppearance(colorHex: String?, dark: Boolean) {
        runOnUiThread {
            val color = try {
                if (colorHex != null) Color.parseColor(colorHex) else Color.parseColor("#F4ECD8")
            } catch (e: Exception) {
                Color.parseColor("#F4ECD8")
            }
            if (::uiWebView.isInitialized) uiWebView.setBackgroundColor(color)
            if (::root.isInitialized) root.setBackgroundColor(color)
            window.decorView.setBackgroundColor(color)
            val controller = WindowInsetsControllerCompat(window, window.decorView)
            controller.isAppearanceLightStatusBars = !dark
            controller.isAppearanceLightNavigationBars = !dark
        }
    }

    fun copyToClipboard(label: String, text: String) {
        runOnUiThread {
            try {
                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                cm.setPrimaryClip(ClipData.newPlainText(label, text))
            } catch (_: Exception) {
            }
        }
    }

    fun setBrowserSlot(left: Int, top: Int, right: Int, bottom: Int) {
        runOnUiThread {
            if (!::browserWebView.isInitialized) return@runOnUiThread
            val w = ((right - left) * density).toInt().coerceAtLeast(1)
            val h = ((bottom - top) * density).toInt().coerceAtLeast(1)
            val lp = browserWebView.layoutParams as? FrameLayout.LayoutParams
                ?: FrameLayout.LayoutParams(w, h)
            lp.width = w
            lp.height = h
            lp.leftMargin = (left * density).toInt()
            lp.topMargin = (top * density).toInt()
            browserWebView.layoutParams = lp
            browserWebView.visibility = View.VISIBLE
            browserWebView.bringToFront()
        }
    }

    fun hideBrowser() {
        runOnUiThread {
            if (::browserWebView.isInitialized) browserWebView.visibility = View.GONE
        }
    }

    fun loadBrowserUrl(raw: String?) {
        val input = raw?.trim() ?: return
        if (input.isEmpty()) return
        val url = when {
            input.startsWith("http://", ignoreCase = true) ||
                input.startsWith("https://", ignoreCase = true) -> input
            input.startsWith("about:") -> input
            else -> "https://" + input
        }
        runOnUiThread {
            if (::browserWebView.isInitialized) browserWebView.loadUrl(url)
        }
    }

    fun browserHome() {
        runOnUiThread {
            if (::browserWebView.isInitialized) {
                browserWebView.loadUrl("https://appassets.androidplatform.net/assets/browser-home.html")
            }
        }
    }

    fun extractCurrentPage(callbackId: String) {
        val extractor = try {
            assets.open("extractor.js").bufferedReader(Charsets.UTF_8).use { it.readText() }
        } catch (e: Exception) {
            postUiJs("window.__onPageExtracted(${JSONObject.quote(callbackId)}, null, ${JSONObject.quote("추출 스크립트를 읽지 못했습니다")})")
            return
        }
        runOnUiThread {
            if (!::browserWebView.isInitialized) return@runOnUiThread
            browserWebView.evaluateJavascript(extractor) { raw ->
                try {
                    if (raw == null || raw == "null") throw IllegalStateException("빈 결과")
                    val unquoted = JSONTokener(raw).nextValue() as? String
                        ?: throw IllegalStateException("결과 형식 오류")
                    val b64 = Base64.encodeToString(unquoted.toByteArray(Charsets.UTF_8), Base64.NO_WRAP)
                    postUiJs("window.__onPageExtracted(${JSONObject.quote(callbackId)}, ${JSONObject.quote(b64)}, null)")
                } catch (e: Exception) {
                    postUiJs("window.__onPageExtracted(${JSONObject.quote(callbackId)}, null, ${JSONObject.quote(e.message ?: "본문 추출 실패")})")
                }
            }
        }
    }

    fun performHttpRequest(reqId: String, url: String, method: String, headersJson: String?, body: String?) {
        executor.execute {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL(url).openConnection() as HttpURLConnection).apply {
                    requestMethod = if (method.isBlank()) "GET" else method.uppercase()
                    connectTimeout = 20000
                    readTimeout = 60000
                    instanceFollowRedirects = true
                    setRequestProperty("Accept", "application/json, text/plain, */*")
                    setRequestProperty("User-Agent", MOBILE_USER_AGENT)
                }
                if (!headersJson.isNullOrBlank()) {
                    val h = JSONObject(headersJson)
                    val keys = h.keys()
                    while (keys.hasNext()) {
                        val key = keys.next()
                        val value = h.optString(key)
                        if (key.isNotBlank()) conn.setRequestProperty(key, value)
                    }
                }
                if (body != null && conn.requestMethod != "GET" && conn.requestMethod != "HEAD") {
                    val bytes = body.toByteArray(Charsets.UTF_8)
                    conn.doOutput = true
                    conn.setFixedLengthStreamingMode(bytes.size)
                    conn.outputStream.use { it.write(bytes) }
                }
                val status = conn.responseCode
                val stream = if (status in 200..299) conn.inputStream else conn.errorStream
                val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
                val payload = JSONObject()
                    .put("status", status)
                    .put("body", text)
                    .put("error", JSONObject.NULL)
                    .toString()
                sendHttpResponse(reqId, payload)
            } catch (e: Exception) {
                val payload = JSONObject()
                    .put("status", 0)
                    .put("body", "")
                    .put("error", e.message ?: e.javaClass.simpleName)
                    .toString()
                sendHttpResponse(reqId, payload)
            } finally {
                conn?.disconnect()
            }
        }
    }

    private fun sendHttpResponse(reqId: String, payload: String) {
        val b64 = Base64.encodeToString(payload.toByteArray(Charsets.UTF_8), Base64.NO_WRAP)
        postUiJs("window.__onHttpResponse && window.__onHttpResponse(${JSONObject.quote(reqId)}, ${JSONObject.quote(b64)})")
    }

    override fun onDestroy() {
        executor.shutdownNow()
        if (::browserWebView.isInitialized) browserWebView.destroy()
        if (::uiWebView.isInitialized) uiWebView.destroy()
        super.onDestroy()
    }

    inner class AndroidBridge(private val activity: MainActivity) {

        @JavascriptInterface
        fun ping(): String = JSONObject().put("ok", true).put("version", "2.0").toString()

        @JavascriptInterface
        fun copyText(text: String) {
            activity.copyToClipboard("범용 웹소설 번역기", text)
        }

        @JavascriptInterface
        fun getClipboardText(): String {
            return try {
                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                val clip = cm.primaryClip
                if (clip != null && clip.itemCount > 0) clip.getItemAt(0).coerceToText(this@MainActivity).toString() else ""
            } catch (e: Exception) {
                ""
            }
        }

        @JavascriptInterface
        fun setChromeColor(colorHex: String?, dark: Boolean) {
            activity.applyChromeAppearance(colorHex, dark)
        }

        @JavascriptInterface
        fun setBrowserSlot(left: Int, top: Int, right: Int, bottom: Int) {
            activity.setBrowserSlot(left, top, right, bottom)
        }

        @JavascriptInterface
        fun hideBrowser() {
            activity.hideBrowser()
        }

        @JavascriptInterface
        fun loadUrl(url: String?) {
            activity.loadBrowserUrl(url)
        }

        @JavascriptInterface
        fun browserBack() {
            runOnUiThread { if (browserWebView.canGoBack()) browserWebView.goBack() }
        }

        @JavascriptInterface
        fun browserForward() {
            runOnUiThread { if (browserWebView.canGoForward()) browserWebView.goForward() }
        }

        @JavascriptInterface
        fun browserReload() {
            runOnUiThread { browserWebView.reload() }
        }

        @JavascriptInterface
        fun browserHome() {
            activity.browserHome()
        }

        @JavascriptInterface
        fun extractPage(callbackId: String) {
            activity.extractCurrentPage(callbackId)
        }

        @JavascriptInterface
        fun httpRequest(reqId: String, url: String, method: String, headersJson: String?, body: String?) {
            activity.performHttpRequest(reqId, url, method, headersJson, body)
        }

        @JavascriptInterface
        fun pickJsonFile(callbackId: String) {
            runOnUiThread {
                pendingOpenCallback = callbackId
                try {
                    openDocLauncher.launch(arrayOf("application/json", "text/plain", "*/*"))
                } catch (e: Exception) {
                    pendingOpenCallback = null
                    callUiJs("window.__onFilePicked(${JSONObject.quote(callbackId)}, null, ${JSONObject.quote(e.message ?: "파일 선택기를 열 수 없습니다")})")
                }
            }
        }

        @JavascriptInterface
        fun saveJsonFile(callbackId: String, filename: String, content: String) {
            runOnUiThread {
                pendingSaveCallback = callbackId
                pendingSaveContent = content
                try {
                    saveDocLauncher.launch(filename.ifBlank { "glossary.json" })
                } catch (e: Exception) {
                    pendingSaveCallback = null
                    pendingSaveContent = ""
                    callUiJs("window.__onFileSaved(${JSONObject.quote(callbackId)}, false, ${JSONObject.quote(e.message ?: "저장 화면을 열 수 없습니다")})")
                }
            }
        }
    }

    companion object {
        private const val MOBILE_USER_AGENT =
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
    }
}
