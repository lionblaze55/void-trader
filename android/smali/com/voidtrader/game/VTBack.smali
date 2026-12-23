.class public Lcom/voidtrader/game/VTBack;
.super Ljava/lang/Object;
.implements Landroid/webkit/ValueCallback;
.source "VTBack.java"

# Receives __vtBack()'s answer: "1" means a dialog was closed; anything else sends the app to the background.

.field private act:Landroid/app/Activity;

.method public constructor <init>(Landroid/app/Activity;)V
    .locals 0
    invoke-direct {p0}, Ljava/lang/Object;-><init>()V
    iput-object p1, p0, Lcom/voidtrader/game/VTBack;->act:Landroid/app/Activity;
    return-void
.end method

.method public onReceiveValue(Ljava/lang/Object;)V
    .locals 2
    if-eqz p1, :leave
    invoke-virtual {p1}, Ljava/lang/Object;->toString()Ljava/lang/String;
    move-result-object v0
    const-string v1, "1"
    invoke-virtual {v0, v1}, Ljava/lang/String;->equals(Ljava/lang/Object;)Z
    move-result v0
    if-nez v0, :done
    :leave
    iget-object v0, p0, Lcom/voidtrader/game/VTBack;->act:Landroid/app/Activity;
    const/4 v1, 0x1
    invoke-virtual {v0, v1}, Landroid/app/Activity;->moveTaskToBack(Z)Z
    :done
    return-void
.end method
