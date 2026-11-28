CREATE TABLE IF NOT EXISTS block_sources (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    block_id           INTEGER NOT NULL REFERENCES blocks(id) ON DELETE CASCADE,
    clipboard_item_id  INTEGER REFERENCES clipboard_items(id) ON DELETE SET NULL,
    source_kind        TEXT    NOT NULL,
    source_hash        TEXT    NOT NULL,
    source_captured_at INTEGER NOT NULL,
    created_at         INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_block_sources_block ON block_sources(block_id);
CREATE INDEX IF NOT EXISTS idx_block_sources_item  ON block_sources(clipboard_item_id);
