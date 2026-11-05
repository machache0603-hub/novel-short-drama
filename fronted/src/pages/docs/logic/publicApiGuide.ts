import type { DocTopic } from './types'

export const PUBLIC_API_GUIDE: DocTopic = {
  id: 'public-api',
  title: 'Seedance 开放 API',
  summary: '用稳定模型 ID 和统一素材字段接入视频生成',
  description: '外部程序通过本站 API Key 调用已发布的 Seedance 模型。服务商切换由本站映射处理，调用方继续使用相同的公开模型 ID、请求格式和任务查询路径。',
  route: 'api-access',
  keywords: ['API', 'Seedance', '接口', '密钥', '开发者', '幂等', '参考视频', '参考音频'],
  sections: [
    {
      id: 'access',
      title: '创建自己的 API 密钥',
      intro: '登录后从左侧“开放 API”进入，创建绑定自己账号的 Key。API 调用使用你的余额和素材权限，完整 Key 只在创建时显示一次。',
      steps: [
        '在“我的 API 密钥”填写便于识别的名称，例如“剪辑工具”，点击创建并复制完整密钥。',
        '安全保存密钥；关闭后只能看到前缀。每个账号最多保留 20 个有效 Key，可分别用于不同应用。',
        '在同页查看已发布模型、接入步骤与调用示例。模型为空时联系管理员发布可用的 Seedance 模型。',
        '不再使用或怀疑泄漏时，在列表中撤销对应密钥，再创建新的密钥替换到应用中。',
      ],
      tips: ['Key 只放在调用方服务器，不写进网页或公开仓库；遗失后撤销重建。', '停用用户后 Key 不可继续使用。撤销 Key 不取消已经受理的任务，可用同账号的其他有效 Key 查询和下载。', '管理员维护公开模型 ID 与上游路由映射；更换兼容上游时，调用方式不变。统一格式不代表每个模型都支持全部媒体类型。'],
    },
    {
      id: 'requests',
      title: '提交、查询与下载',
      intro: '以本站域名为根地址，所有接口携带 Authorization: Bearer <本站 Key>。GET /v1/openapi.json 可下载无需登录的 OpenAPI 规范。',
      steps: [
        'GET /v1/models 查看公开模型 ID 和 capabilities 参数能力。',
        'POST /v1/videos 提交 JSON，同时发送唯一 Idempotency-Key，取得本站任务 id。',
        '每 5 秒 GET /v1/videos/{id} 查询一次；queued 和 in_progress 时继续等待。',
        'completed 后 GET /v1/videos/{id}/content 下载，继续携带 Key，支持 Range。',
      ],
      example: {
        label: '统一 JSON 请求（model 替换为模型列表中的公开 ID）',
        code: '{\n  "model": "seedance-fast",\n  "prompt": "一只橘猫在窗台伸懒腰，镜头缓慢推近",\n  "duration": 5,\n  "resolution": "720p",\n  "aspect_ratio": "16:9"\n}',
      },
      note: '超时重试提交必须复用原幂等键和原请求；换键会创建新任务。同键修改请求返回 409。不要因为等待较久而重复提交。',
    },
    {
      id: 'media',
      title: '参考图、视频、音频与首尾帧',
      intro: '所有服务商统一用 media 数组。每项填写 type，以及 url 或 file_id 中的一个。本站负责转成上游实际字段。',
      tips: [
        'type 支持 reference_image、reference_video、reference_audio、first_frame、last_frame；是否可用及数量以所选模型 capabilities 为准。',
        '本地文件用 POST /v1/uploads，以 multipart 的 file 字段上传；返回的 id 填到 media[].file_id。文件只能由所属账号使用。',
        'url 必须是无需登录的公网 HTTPS 文件直链，不能用分享网页或私网地址。',
        '首尾帧不能和 reference_* 混用，尾帧须配首帧；不支持的素材或参数会报错。',
        '图片支持 PNG/JPEG/WebP 且最多 5 MiB，音频 MP3/WAV 最多 15 MiB，视频 MP4/MOV 最多 100 MiB；一次素材总计最多 250 MiB，还需符合模型的像素和时长限制。',
      ],
      example: {
        label: '参考素材（须选择同时支持这些类型的模型）',
        code: '"media": [\n  {"type": "reference_image", "file_id": "as_图片ID"},\n  {"type": "reference_video", "file_id": "as_视频ID"},\n  {"type": "reference_audio", "url": "https://your-files.example/ref.mp3"}\n]',
      },
    },
    {
      id: 'billing',
      title: '排队、费用与失败排查',
      intro: '沿用网站的动态并发、本站售价、余额和使用记录。成片保存到该账号的“工作流产物”，不会生成额外画布任务块。',
      tips: [
        '已知的按次/按秒费用在付费提交前预留，余额不足不会提交上游；按 Token 依真实用量结算，不编造用量。',
        'failed 时查看 error 信息，管理员可用本站任务 ID 在“使用记录”查找详细原因；本站生成失败沿用自动退款或释放占用。',
        'interrupted 表示本站等待中断或上游结果待核对，上游可能已经扣费或完成；保留原 ID 联系管理员，不要自动重新生成。',
        '服务重启不会重发已受理的上游请求。每账号最多 64 个未完成 API 任务，全站最多 512 个；429 时等待原任务完成。',
        '完成后使用本站 /content 下载，Key 必须有效且属于同一用户；删除本站资产后文件不可下载。',
      ],
    },
  ],
}
