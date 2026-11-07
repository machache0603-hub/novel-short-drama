# 阿里云 OSS 内网资产存储

网站先鉴权，再由后端通过同地域 OSS 内网端点读取、上传原始资产。浏览器继续访问原来的 `/api/assets/{id}/raw` 和预览接口，不收到 AccessKey、OSS 地址或签名 URL。视频 Range 请求按段读取；HEAD、无效 Range 和已保存的 SHA256 身份查询不读取 OSS 正文。

## 根目录配置

只编辑仓库根目录 `.env`，不要在 `backend/`、`fronted/` 或 `admin/` 中另建文件。下面是杭州示例，Bucket 和地域必须换成实际值：

```dotenv
ASSET_STORAGE=oss
OSS_BUCKET=你的bucket名称
OSS_REGION=cn-hangzhou
OSS_ENDPOINT=https://oss-cn-hangzhou-internal.aliyuncs.com
OSS_PREFIX=aivideo
OSS_ACCESS_KEY_ID=填写RAM用户AccessKeyId
OSS_ACCESS_KEY_SECRET=填写对应AccessKeySecret
OSS_SESSION_TOKEN=
```

- `OSS_BUCKET` 是存储桶名称，不是地址。`OSS_REGION` 是地域 ID，不包含 `oss-`、`-internal` 或域名。
- `OSS_ENDPOINT` 是同地域的 HTTPS 内网地址。不带 Bucket、端口、路径或查询参数；省略协议时补上 HTTPS。公网、跨地域或自定义域名会被拒绝。
- 默认 `ASSET_STORAGE=local` 保留原存储。单独填写密钥不会开启迁移。
- 普通 RAM AccessKey 不填 `OSS_SESSION_TOKEN`。使用临时 STS 凭证时三项一起配置；本实现不会自动续签临时凭证。
- 配置由 `internal/config` 统一读取，系统环境变量优先于文件。密钥不得使用 `VITE_` 前缀、写入日志或提交 Git。
- 同地域内网连接须在对应 ECS/阿里云网络中验证，本地 Windows 电脑通常不能直连内网 Endpoint。不会因内网连接失败回退公网或代理。

建议专用的私有、标准存储 Bucket。RAM 限定到 `acs:oss:*:*:你的bucket名称/aivideo/*`，需要 `oss:GetObject`、`oss:PutObject`、`oss:DeleteObject`。当前单文件上限仍为 200MiB，使用带 Content-MD5 和 CRC64 校验的普通上传，不使用分片；先前授予的 `oss:ListParts`、`oss:AbortMultipartUpload` 可以保留，但本实现不需要列出 Bucket 或对象的权限。对象写入明确设置为 private。不要对运行目录设置自动过期删除规则。

内网免收的是 OSS 公网下行流量费；存储、请求、特殊存储类型的取回费用，以及网站服务器对用户的公网流量仍按各自产品计费。Bucket 若启用了版本控制，删除对象可能产生删除标记，历史版本的生命周期由 Bucket 配置决定。

## 元数据、迁移与恢复

- 正文上传到 `aivideo/<用户ID>/<资产ID>/<随机版本>`，每次更新使用新对象。用户文件名只在网站元数据中保存；改名、移动、排序不复制 OSS 正文。
- OSS 元数据索引是权威来源：PostgreSQL 使用迁移 `0040_asset_object_catalogs`；无数据库时使用 `ASSET_DATA/.oss-assets-v1/<用户ID>.json`。索引保存逻辑目录、资产版本、SHA256、下载状态和待清理对象，不保存密钥。它必须随数据库/数据目录一起备份。
- 首次读取或后台迁移时，从原仓库导入该用户的元数据。旧正文未迁移时继续读取原仓库；迁移串行上传并回读核验 SHA256，成功后原子切换指向 OSS。资产 ID、内容版本、创建时间、标签、排序、已下载标记和画布引用保持不变。每五分钟续查遗漏项，重启不重传已完成项。
- 原本地文件或数据库 BYTEA 暂时保留，不随迁移删除。OSS 模式中的元数据、更新和删除不再写回旧仓库；旧文件只是迁移前的备份，不是实时副本。不要手工修改旧资源目录，或用旧服务程序并行写入。
- 新上传先持久化对象意图，再上传并提交索引。失败或中断不会覆盖旧对象；待清理对象在至少 24 小时后删除，给在途读取留出时间，清理失败会重试。逻辑删除立即从授权清单中移除，不等待物理清理。旧本地备份不被自动删除。
- 索引损坏、Bucket/Region/Prefix 改变或 OSS 读取失败会明确失败，不用旧本地内容掩盖错误。有 OSS 索引时拒绝切回 local，避免新资产消失、已删除资产复活。回滚必须先完整导出当前 OSS 索引和正文；不能直接换回旧二进制或清空索引。
- 当前沿用单应用实例，索引保存使用版本比较；OSS 网络操作不占用元数据锁或数据库事务。多实例写入及自动续签 RAM Role 不在本期范围。

图片缩略图、视频封面和时长仍由现有低并发派生服务生成，保存在 `ASSET_DATA/.media-previews-v1` 的有界可重建缓存中；浏览器 IndexedDB 与本地文件关联继续按用户、资产 ID 和内容版本复用。OSS 存储不会改变模型参考素材的原始字节。

## 上线核验

在同地域服务器上，从 `backend/` 执行：

```bash
go run ./cmd/oss-check
```

该检查只上传随机的小型探针，验证完整读取、Range 和删除，并清理探针，不读取用户文件、不生成图片或视频。成功输出固定 JSON，不打印凭证。

通过后，备份当前数据目录/数据库与生产配置，合并上述 OSS 配置，启用 `ASSET_STORAGE=oss`，发布新后端。不要把本地模板 `.env` 整份覆盖生产环境。确认没有无法恢复的在途生成后重启服务；观察 `OSS asset migration progress/pass` 日志及索引中未迁移项。迁移失败保留旧正文读取和下轮重试。

测试覆盖：私有签名上传、内网地址限制、错误脱敏、Root `.env` 与系统变量优先级、迁移校验/中断、索引失败保留旧版本、跨用户访问、并发删除、缓存身份、重命名、下载状态、视频 Range/HEAD、清理以及配置回退保护。生产启用前仍需真实 ECS→OSS 探针验证。

参考：[OSS 流量费用](https://help.aliyun.com/zh/oss/traffic-fees)、[PutObject](https://help.aliyun.com/zh/oss/developer-reference/putobject)、[官方 Go SDK V2](https://github.com/aliyun/alibabacloud-oss-go-sdk-v2)。
