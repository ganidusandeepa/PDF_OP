package com.pdfstudio.app;

import org.json.JSONException;
import org.json.JSONObject;

public class Document {
    public String id;
    public String title;
    public String fileName;
    public String kind;
    public boolean favorite;
    public long createdAt;
    public long modifiedAt;
    public long size;
    public int pageCount;

    public Document() {
    }

    public JSONObject toJson() throws JSONException {
        JSONObject o = new JSONObject();
        o.put("id", id);
        o.put("title", title);
        o.put("fileName", fileName);
        o.put("kind", kind == null ? "pdf" : kind);
        o.put("favorite", favorite);
        o.put("createdAt", createdAt);
        o.put("modifiedAt", modifiedAt);
        o.put("size", size);
        o.put("pageCount", pageCount);
        return o;
    }

    public static Document fromJson(JSONObject o) {
        Document d = new Document();
        d.id = o.optString("id", "");
        d.title = o.optString("title", "Document");
        d.fileName = o.optString("fileName", "");
        d.kind = o.optString("kind", "pdf");
        d.favorite = o.optBoolean("favorite", false);
        d.createdAt = o.optLong("createdAt", 0);
        d.modifiedAt = o.optLong("modifiedAt", 0);
        d.size = o.optLong("size", 0);
        d.pageCount = o.optInt("pageCount", 0);
        return d;
    }
}
