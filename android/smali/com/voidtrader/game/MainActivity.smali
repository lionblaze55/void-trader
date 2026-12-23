.class public Lcom/voidtrader/game/MainActivity;
.super Landroid/app/Activity;
.source "MainActivity.java"

# The only activity: hosts the game in a full-screen WebView that loads assets/index.html.
# Saves live in the WebView's localStorage, which Android keeps across app updates.

.field private web:Landroid/webkit/WebView;
.field private chrome:Lcom/voidtrader/game/VTChrome;

.method public constructor <init>()V
    .locals 0
    invoke-direct {p0}, Landroid/app/Activity;-><init>()V
    return-void
.end method

.method protected onCreate(Landroid/os/Bundle;)V
    .locals 4
    invoke-super {p0, p1}, Landroid/app/Activity;->onCreate(Landroid/os/Bundle;)V

    # keep the screen on while playing (FLAG_KEEP_SCREEN_ON)
    invoke-virtual {p0}, Landroid/app/Activity;->getWindow()Landroid/view/Window;
    move-result-object v0
    const/16 v1, 0x80
    invoke-virtual {v0, v1}, Landroid/view/Window;->addFlags(I)V

    new-instance v0, Landroid/webkit/WebView;
    invoke-direct {v0, p0}, Landroid/webkit/WebView;-><init>(Landroid/content/Context;)V
    iput-object v0, p0, Lcom/voidtrader/game/MainActivity;->web:Landroid/webkit/WebView;

    # settings: JavaScript, localStorage (saves), asset access, sound without a tap, no pinch zoom
    invoke-virtual {v0}, Landroid/webkit/WebView;->getSettings()Landroid/webkit/WebSettings;
    move-result-object v1
    const/4 v2, 0x1
    const/4 v3, 0x0
    invoke-virtual {v1, v2}, Landroid/webkit/WebSettings;->setJavaScriptEnabled(Z)V
    invoke-virtual {v1, v2}, Landroid/webkit/WebSettings;->setDomStorageEnabled(Z)V
    invoke-virtual {v1, v2}, Landroid/webkit/WebSettings;->setDatabaseEnabled(Z)V
    invoke-virtual {v1, v2}, Landroid/webkit/WebSettings;->setAllowFileAccess(Z)V
    invoke-virtual {v1, v2}, Landroid/webkit/WebSettings;->setAllowContentAccess(Z)V
    invoke-virtual {v1, v3}, Landroid/webkit/WebSettings;->setMediaPlaybackRequiresUserGesture(Z)V
    invoke-virtual {v1, v3}, Landroid/webkit/WebSettings;->setSupportZoom(Z)V
    invoke-virtual {v1, v3}, Landroid/webkit/WebSettings;->setBuiltInZoomControls(Z)V

    # page background #05070d, so there is no white flash while the game loads
    const v1, -0xfaf8f3
    invoke-virtual {v0, v1}, Landroid/webkit/WebView;->setBackgroundColor(I)V

    # web links open in the phone's browser instead of replacing the game
    new-instance v1, Lcom/voidtrader/game/VTClient;
    invoke-direct {v1}, Lcom/voidtrader/game/VTClient;-><init>()V
    invoke-virtual {v0, v1}, Landroid/webkit/WebView;->setWebViewClient(Landroid/webkit/WebViewClient;)V

    # chrome client: JS dialogs and the file picker used by "Import save"
    new-instance v1, Lcom/voidtrader/game/VTChrome;
    invoke-direct {v1, p0}, Lcom/voidtrader/game/VTChrome;-><init>(Landroid/app/Activity;)V
    iput-object v1, p0, Lcom/voidtrader/game/MainActivity;->chrome:Lcom/voidtrader/game/VTChrome;
    invoke-virtual {v0, v1}, Landroid/webkit/WebView;->setWebChromeClient(Landroid/webkit/WebChromeClient;)V

    # native bridge, exposed to the page as window.VTAndroid (save export, updater, external links)
    new-instance v1, Lcom/voidtrader/game/VTBridge;
    invoke-direct {v1, p0}, Lcom/voidtrader/game/VTBridge;-><init>(Landroid/app/Activity;)V
    const-string v2, "VTAndroid"
    invoke-virtual {v0, v1, v2}, Landroid/webkit/WebView;->addJavascriptInterface(Ljava/lang/Object;Ljava/lang/String;)V

    invoke-virtual {p0, v0}, Landroid/app/Activity;->setContentView(Landroid/view/View;)V

    const-string v1, "file:///android_asset/index.html"
    invoke-virtual {v0, v1}, Landroid/webkit/WebView;->loadUrl(Ljava/lang/String;)V
    return-void
.end method

# save the game and pause timers and audio when the app goes to the background
.method protected onPause()V
    .locals 3
    iget-object v0, p0, Lcom/voidtrader/game/MainActivity;->web:Landroid/webkit/WebView;
    if-eqz v0, :done
    const-string v1, "window.__vtPause&&__vtPause()"
    const/4 v2, 0x0
    invoke-virtual {v0, v1, v2}, Landroid/webkit/WebView;->evaluateJavascript(Ljava/lang/String;Landroid/webkit/ValueCallback;)V
    invoke-virtual {v0}, Landroid/webkit/WebView;->onPause()V
    :done
    invoke-super {p0}, Landroid/app/Activity;->onPause()V
    return-void
.end method

.method protected onResume()V
    .locals 1
    invoke-super {p0}, Landroid/app/Activity;->onResume()V
    iget-object v0, p0, Lcom/voidtrader/game/MainActivity;->web:Landroid/webkit/WebView;
    if-eqz v0, :done
    invoke-virtual {v0}, Landroid/webkit/WebView;->onResume()V
    :done
    return-void
.end method

# Back closes an open dialog; with none open the app goes to the background (VTBack decides)
.method public onBackPressed()V
    .locals 3
    iget-object v0, p0, Lcom/voidtrader/game/MainActivity;->web:Landroid/webkit/WebView;
    if-nez v0, :have
    invoke-super {p0}, Landroid/app/Activity;->onBackPressed()V
    return-void
    :have
    const-string v1, "(window.__vtBack&&__vtBack())?1:0"
    new-instance v2, Lcom/voidtrader/game/VTBack;
    invoke-direct {v2, p0}, Lcom/voidtrader/game/VTBack;-><init>(Landroid/app/Activity;)V
    invoke-virtual {v0, v1, v2}, Landroid/webkit/WebView;->evaluateJavascript(Ljava/lang/String;Landroid/webkit/ValueCallback;)V
    return-void
.end method

# result of the file picker opened by VTChrome
.method protected onActivityResult(IILandroid/content/Intent;)V
    .locals 1
    invoke-super {p0, p1, p2, p3}, Landroid/app/Activity;->onActivityResult(IILandroid/content/Intent;)V
    iget-object v0, p0, Lcom/voidtrader/game/MainActivity;->chrome:Lcom/voidtrader/game/VTChrome;
    if-eqz v0, :done
    invoke-virtual {v0, p2, p3}, Lcom/voidtrader/game/VTChrome;->onResult(ILandroid/content/Intent;)V
    :done
    return-void
.end method
