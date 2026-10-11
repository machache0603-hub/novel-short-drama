# 画布历史产物改名（文件存储）

`rename_generated_assets.py` 为一次性离线维护工具，仅适用于当前文件持久化的 `data/assets`、`data/workflow` 布局，不用于 PostgreSQL。

默认只预览数量：

```bash
python3 backend/scripts/rename_generated_assets.py /path/to/data
```

停止后端、备份完整 data 后，添加 `--apply` 执行；完成后再次预览应为 `renamed: 0`、`updated_documents: 0`，再启动后端。失败时保持停服并从完整备份恢复 data，不能只恢复资产元数据。

- 依据所属用户、生成历史的资产 ID 和任务标题匹配；上传引用块不作为命名来源，无法匹配或多个不同标题共用一份资产时跳过并计数。
- 保留资产 ID、所属用户、标签、文件内容及生成参数。图片版本、附件和示例快照中的名称同步更新；视频结果中的资产路径同步更新，不改提示词或日志。
- 同名加序号，不覆盖已有文件；原子替换 JSON 时保留文件权限和所属用户。执行时校验每个产物的 SHA-256。
- 停服期间使用完整数据备份回滚，禁止同时运行后台或另一个维护程序。

回归测试：

```bash
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s backend/scripts -p 'test_*.py'
```
