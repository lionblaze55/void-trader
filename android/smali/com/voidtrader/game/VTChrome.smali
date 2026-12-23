.class public Lcom/voidtrader/game/VTChrome;
.super Landroid/webkit/WebChromeClient;
.source "VTChrome.java"

# WebChromeClient that shows JS dialogs (default behaviour) and opens the system file picker for <input type=file>.

.field private act:Landroid/app/Activity;
.field private cb:Landroid/webkit/ValueCallback;

.method public constructor <init>(Landroid/app/Activity;)V
    .locals 0
    invoke-direct {p0}, Landroid/webkit/WebChromeClient;-><init>()V
    iput-object p1, p0, Lcom/voidtrader/game/VTChrome;->act:Landroid/app/Activity;
    return-void
.end method

.method public onShowFileChooser(Landroid/webkit/WebView;Landroid/webkit/ValueCallback;Landroid/webkit/WebChromeClient$FileChooserParams;)Z
    .locals 3
    # cancel any picker still pending
    iget-object v0, p0, Lcom/voidtrader/game/VTChrome;->cb:Landroid/webkit/ValueCallback;
    if-eqz v0, :fresh
    const/4 v1, 0x0
    invoke-interface {v0, v1}, Landroid/webkit/ValueCallback;->onReceiveValue(Ljava/lang/Object;)V
    :fresh
    iput-object p2, p0, Lcom/voidtrader/game/VTChrome;->cb:Landroid/webkit/ValueCallback;
    :try_start
    # accept any file type: some file managers do not tag .json files as application/json
    new-instance v0, Landroid/content/Intent;
    const-string v1, "android.intent.action.GET_CONTENT"
    invoke-direct {v0, v1}, Landroid/content/Intent;-><init>(Ljava/lang/String;)V
    const-string v1, "android.intent.category.OPENABLE"
    invoke-virtual {v0, v1}, Landroid/content/Intent;->addCategory(Ljava/lang/String;)Landroid/content/Intent;
    const-string v1, "*/*"
    invoke-virtual {v0, v1}, Landroid/content/Intent;->setType(Ljava/lang/String;)Landroid/content/Intent;
    iget-object v1, p0, Lcom/voidtrader/game/VTChrome;->act:Landroid/app/Activity;
    const/16 v2, 0x2a
    invoke-virtual {v1, v0, v2}, Landroid/app/Activity;->startActivityForResult(Landroid/content/Intent;I)V
    :try_end
    .catch Ljava/lang/Exception; {:try_start .. :try_end} :fail
    const/4 v0, 0x1
    return v0
    :fail
    const/4 v0, 0x0
    iput-object v0, p0, Lcom/voidtrader/game/VTChrome;->cb:Landroid/webkit/ValueCallback;
    return v0
.end method

# called by MainActivity.onActivityResult with the picker's result
.method public onResult(ILandroid/content/Intent;)V
    .locals 2
    iget-object v0, p0, Lcom/voidtrader/game/VTChrome;->cb:Landroid/webkit/ValueCallback;
    if-eqz v0, :done
    invoke-static {p1, p2}, Landroid/webkit/WebChromeClient$FileChooserParams;->parseResult(ILandroid/content/Intent;)[Landroid/net/Uri;
    move-result-object v1
    invoke-interface {v0, v1}, Landroid/webkit/ValueCallback;->onReceiveValue(Ljava/lang/Object;)V
    const/4 v0, 0x0
    iput-object v0, p0, Lcom/voidtrader/game/VTChrome;->cb:Landroid/webkit/ValueCallback;
    :done
    return-void
.end method
