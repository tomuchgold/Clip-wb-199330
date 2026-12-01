-- 图片自由排版层：脱离流式序列，按绝对坐标摆放并带 z 层级。
-- 默认值 0 表示原有流式块，老数据完全兼容。
ALTER TABLE blocks ADD COLUMN free_layer INTEGER NOT NULL DEFAULT 0;
ALTER TABLE blocks ADD COLUMN pos_x REAL NOT NULL DEFAULT 0;
ALTER TABLE blocks ADD COLUMN pos_y REAL NOT NULL DEFAULT 0;
ALTER TABLE blocks ADD COLUMN pos_w REAL NOT NULL DEFAULT 0;
ALTER TABLE blocks ADD COLUMN pos_z INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_blocks_free ON blocks(page_id, free_layer, pos_z);
