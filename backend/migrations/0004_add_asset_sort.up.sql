-- 资产手动排序权重:0 表示未排序(按更新时间倒序排在最前),拖拽排序后写入 1..N
ALTER TABLE assets ADD COLUMN sort_order DOUBLE PRECISION NOT NULL DEFAULT 0;
