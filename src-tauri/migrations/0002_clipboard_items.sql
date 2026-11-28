CREATE TABLE IF NOT EXISTS clipboard_items (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    kind         TEXT    NOT NULL CHECK (kind IN ('text', 'html', 'image')),
    content_text TEXT,
    content_html TEXT,
    image_path   TEXT,
    mime         TEXT,
    byte_size    INTEGER NOT NULL DEFAULT 0,
    content_hash TEXT    NOT NULL,
    source_app   TEXT,
    is_pinned    INTEGER NOT NULL DEFAULT 0 CHECK (is_pinned IN (0, 1)),
    captured_at  INTEGER NOT NULL,
    deleted_at   INTEGER
);

CREATE INDEX IF NOT EXISTS idx_clipboard_hash     ON clipboard_items(content_hash, captured_at);
CREATE INDEX IF NOT EXISTS idx_clipboard_pin_time ON clipboard_items(is_pinned, captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_clipboard_deleted  ON clipboard_items(deleted_at);

-- 全文搜索表：先建不启用，MVP 搜索使用 LIKE。
CREATE VIRTUAL TABLE IF NOT EXISTS clipboard_items_fts
USING fts5(content_text, content_html, source_app);

CREATE TRIGGER IF NOT EXISTS clipboard_items_ai AFTER INSERT ON clipboard_items BEGIN
    INSERT INTO clipboard_items_fts(rowid, content_text, content_html, source_app)
    VALUES (new.id, new.content_text, new.content_html, new.source_app);
END;

CREATE TRIGGER IF NOT EXISTS clipboard_items_ad AFTER DELETE ON clipboard_items BEGIN
    INSERT INTO clipboard_items_fts(clipboard_items_fts, rowid, content_text, content_html, source_app)
    VALUES ('delete', old.id, old.content_text, old.content_html, old.source_app);
END;

CREATE TRIGGER IF NOT EXISTS clipboard_items_au AFTER UPDATE ON clipboard_items BEGIN
    INSERT INTO clipboard_items_fts(clipboard_items_fts, rowid, content_text, content_html, source_app)
    VALUES ('delete', old.id, old.content_text, old.content_html, old.source_app);
    INSERT INTO clipboard_items_fts(rowid, content_text, content_html, source_app)
    VALUES (new.id, new.content_text, new.content_html, new.source_app);
END;
