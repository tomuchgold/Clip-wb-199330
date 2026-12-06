-- 修复：FTS5 的 'delete' 命令要求逐列内容与插入时完全一致，
-- 而 clipboard_items 的 content_html / source_app 常为 NULL，
-- 导致任何 UPDATE（置顶 is_pinned、软删除 deleted_at）都抛 "SQL logic error"。
-- 表现就是：原料选中后删不掉、点收藏没反应——命令其实失败了，前端又静默吞掉。
-- 搜索 MVP 本来就走 LIKE（FTS5 表只建不启用），所以直接撤掉同步触发器。
DROP TRIGGER IF EXISTS clipboard_items_ai;
DROP TRIGGER IF EXISTS clipboard_items_au;
DROP TRIGGER IF EXISTS clipboard_items_ad;
