# Keep the JS bridge callable from the WebView (reflection via @JavascriptInterface).
-keepclassmembers class com.accuratelab.dailyledger.MainActivity$Bridge {
    public *;
}
