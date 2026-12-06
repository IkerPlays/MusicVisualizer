// Añade al proyecto Android generado un plugin propio que guarda en carpetas públicas (Películas, Música, Descargas)
// usando MediaStore, y registra ese plugin en MainActivity.
const fs = require("fs");
const path = require("path");
const dir = path.join(__dirname, "..", "android", "app", "src", "main", "java", "com", "ikerplays", "musicvisualizer");
fs.mkdirSync(dir, { recursive: true });

fs.writeFileSync(path.join(dir, "MainActivity.java"), `package com.ikerplays.musicvisualizer;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(MediaSaverPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
`);

fs.writeFileSync(path.join(dir, "MediaSaverPlugin.java"), `package com.ikerplays.musicvisualizer;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.OutputStream;
import java.util.HashMap;
import java.util.Map;

@CapacitorPlugin(name = "MediaSaver")
public class MediaSaverPlugin extends Plugin {
    private final Map<String, OutputStream> streams = new HashMap<>();
    private final Map<String, Uri> uris = new HashMap<>();
    private int counter = 0;

    @PluginMethod
    public void begin(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT < 29) { call.reject("legacy"); return; }
            String name = call.getString("name", "archivo");
            String mime = call.getString("mime", "application/octet-stream");
            boolean video = mime.startsWith("video/");
            boolean audio = mime.startsWith("audio/");
            boolean image = mime.startsWith("image/");
            String base = video ? Environment.DIRECTORY_MOVIES : audio ? Environment.DIRECTORY_MUSIC
                    : image ? Environment.DIRECTORY_PICTURES : Environment.DIRECTORY_DOWNLOADS;
            String rel = base + "/MusicVisualizer";
            ContentValues v = new ContentValues();
            v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
            v.put(MediaStore.MediaColumns.RELATIVE_PATH, rel);
            v.put(MediaStore.MediaColumns.IS_PENDING, 1);
            Uri coll = video ? MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                    : audio ? MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                    : image ? MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                    : MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
            ContentResolver r = getContext().getContentResolver();
            Uri uri = r.insert(coll, v);
            if (uri == null) { call.reject("no se pudo crear el archivo"); return; }
            OutputStream os = r.openOutputStream(uri);
            String id = "f" + (++counter);
            streams.put(id, os);
            uris.put(id, uri);
            JSObject ret = new JSObject();
            ret.put("id", id);
            ret.put("where", rel + "/" + name);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
        }
    }

    @PluginMethod
    public void append(PluginCall call) {
        try {
            OutputStream os = streams.get(call.getString("id"));
            if (os == null) { call.reject("id desconocido"); return; }
            os.write(Base64.decode(call.getString("data", ""), Base64.DEFAULT));
            call.resolve();
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
        }
    }

    @PluginMethod
    public void finish(PluginCall call) {
        try {
            String id = call.getString("id");
            OutputStream os = streams.remove(id);
            Uri uri = uris.remove(id);
            if (os != null) os.close();
            if (uri != null && Build.VERSION.SDK_INT >= 29) {
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.IS_PENDING, 0);
                getContext().getContentResolver().update(uri, v, null, null);
            }
            JSObject ret = new JSObject();
            ret.put("uri", uri == null ? "" : uri.toString());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
        }
    }
}
`);
console.log("Plugin MediaSaver añadido");
