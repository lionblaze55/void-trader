.class public Lcom/voidtrader/game/VTFiles;
.super Landroid/content/ContentProvider;
.source "VTFiles.java"

# Read-only content provider (authority com.voidtrader.game.files) that serves files from the app's
# external Download folder, so the package installer can read an update downloaded by VTBridge.download.
# Not exported: other apps can only open a URI this app granted them (FLAG_GRANT_READ_URI_PERMISSION).

.method public constructor <init>()V
    .locals 0
    invoke-direct {p0}, Landroid/content/ContentProvider;-><init>()V
    return-void
.end method

.method public onCreate()Z
    .locals 1
    const/4 v0, 0x1
    return v0
.end method

# Map content://com.voidtrader.game.files/<name> to the file; rejects names containing a path separator or "..".
.method private file(Landroid/net/Uri;)Ljava/io/File;
    .locals 3
    invoke-virtual {p1}, Landroid/net/Uri;->getLastPathSegment()Ljava/lang/String;
    move-result-object v1
    if-eqz v1, :bad
    const-string v2, ".."
    invoke-virtual {v1, v2}, Ljava/lang/String;->contains(Ljava/lang/CharSequence;)Z
    move-result v2
    if-nez v2, :bad
    const-string v2, "/"
    invoke-virtual {v1, v2}, Ljava/lang/String;->contains(Ljava/lang/CharSequence;)Z
    move-result v2
    if-nez v2, :bad
    invoke-virtual {p0}, Landroid/content/ContentProvider;->getContext()Landroid/content/Context;
    move-result-object v0
    sget-object v2, Landroid/os/Environment;->DIRECTORY_DOWNLOADS:Ljava/lang/String;
    invoke-virtual {v0, v2}, Landroid/content/Context;->getExternalFilesDir(Ljava/lang/String;)Ljava/io/File;
    move-result-object v0
    new-instance v2, Ljava/io/File;
    invoke-direct {v2, v0, v1}, Ljava/io/File;-><init>(Ljava/io/File;Ljava/lang/String;)V
    return-object v2
    :bad
    new-instance v0, Ljava/io/FileNotFoundException;
    invoke-direct {v0}, Ljava/io/FileNotFoundException;-><init>()V
    throw v0
.end method

.method public openFile(Landroid/net/Uri;Ljava/lang/String;)Landroid/os/ParcelFileDescriptor;
    .locals 2
    invoke-direct {p0, p1}, Lcom/voidtrader/game/VTFiles;->file(Landroid/net/Uri;)Ljava/io/File;
    move-result-object v0
    # ParcelFileDescriptor.MODE_READ_ONLY
    const/high16 v1, 0x10000000
    invoke-static {v0, v1}, Landroid/os/ParcelFileDescriptor;->open(Ljava/io/File;I)Landroid/os/ParcelFileDescriptor;
    move-result-object v0
    return-object v0
.end method

# Answers OpenableColumns (_display_name, _size) for installers that ask before reading.
.method public query(Landroid/net/Uri;[Ljava/lang/String;Ljava/lang/String;[Ljava/lang/String;Ljava/lang/String;)Landroid/database/Cursor;
    .locals 7
    :try_start
    invoke-direct {p0, p1}, Lcom/voidtrader/game/VTFiles;->file(Landroid/net/Uri;)Ljava/io/File;
    move-result-object v0
    const/4 v1, 0x2
    new-array v1, v1, [Ljava/lang/String;
    const/4 v2, 0x0
    const-string v3, "_display_name"
    aput-object v3, v1, v2
    const/4 v2, 0x1
    const-string v3, "_size"
    aput-object v3, v1, v2
    new-instance v2, Landroid/database/MatrixCursor;
    invoke-direct {v2, v1}, Landroid/database/MatrixCursor;-><init>([Ljava/lang/String;)V
    const/4 v1, 0x2
    new-array v1, v1, [Ljava/lang/Object;
    invoke-virtual {v0}, Ljava/io/File;->getName()Ljava/lang/String;
    move-result-object v3
    const/4 v4, 0x0
    aput-object v3, v1, v4
    invoke-virtual {v0}, Ljava/io/File;->length()J
    move-result-wide v4
    invoke-static {v4, v5}, Ljava/lang/Long;->valueOf(J)Ljava/lang/Long;
    move-result-object v3
    const/4 v4, 0x1
    aput-object v3, v1, v4
    invoke-virtual {v2, v1}, Landroid/database/MatrixCursor;->addRow([Ljava/lang/Object;)V
    :try_end
    .catch Ljava/lang/Exception; {:try_start .. :try_end} :fail
    return-object v2
    :fail
    const/4 v0, 0x0
    return-object v0
.end method

.method public getType(Landroid/net/Uri;)Ljava/lang/String;
    .locals 1
    const-string v0, "application/vnd.android.package-archive"
    return-object v0
.end method

.method public insert(Landroid/net/Uri;Landroid/content/ContentValues;)Landroid/net/Uri;
    .locals 1
    const/4 v0, 0x0
    return-object v0
.end method

.method public delete(Landroid/net/Uri;Ljava/lang/String;[Ljava/lang/String;)I
    .locals 1
    const/4 v0, 0x0
    return v0
.end method

.method public update(Landroid/net/Uri;Landroid/content/ContentValues;Ljava/lang/String;[Ljava/lang/String;)I
    .locals 1
    const/4 v0, 0x0
    return v0
.end method
