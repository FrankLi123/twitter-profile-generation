# 技术实现方案（详细版，分步迭代｜无代码）

## 0. 目标与原则

- **目标**：2 周交付 V0（MVP），“一键生成 Twitter 形象包”。P90 ≤ 12s、失败率 < 5%、Free→Paid 5–8%。
- **增量法**：从极小可控的 Pre-MVP 开始，逐步叠代到 MVP。每步仅引入一类新复杂度。
- **可回退**：所有功能配 Feature Flags，出问题可一键降级/回退。
- **一致性**：头像与横幅同主题/同配色，优先保障“成套一致性”。

## 1. 技术选型与约束（已定）

- **生成**：Fal.ai（先用任意可用模型跑通，后续切 FLUX/SDXL/SD3 档位）。
- **运行**：阶段 A 使用 Next.js 全栈（前端 + API Routes）以提速；阶段 B 起进行前后端分离：Web（Next.js）独立，API 服务独立（Railway/Fly），Worker 独立（Fly/Railway）。
- **存储**：Cloudflare R2（预签名 URL，TTL 24–48h）。
- **队列**：Upstash QStash（投递、重试、Webhook）。
- **支付**：Paddle（Starter + Top-up + ThemePack）。
- **认证**：Supabase Auth + Google 登录（首版）。
- **数据库**：Supabase Postgres；ORM 选 Prisma（实现阶段使用）。
- **埋点/风控**：PostHog（最小可用）+ Turnstile/简易速率限制。

## 2. 体系结构（文字流）

阶段 A（提速期，S0–S5）：
1) Web（Next.js）调用同仓 API Routes 的 `POST /api/generate` 创建 job → 返回 `job_id`。
2) API 将任务投递到 QStash → Worker（Fly/Railway）消费 → 调用 Fal.ai 推理。
3) Worker 将结果写入 R2，生成预签名 URL；回写 `Job` 与 `Asset`。
4) Web 端轮询 `GET /api/jobs/:id` → 显示预览（头像圆形遮罩 + 横幅安全区）。
5) 付费用户默认生成 3 变体（仅计 1 套）；导出分文件（首版）。
6) Paddle Webhook 入账 → 更新 `Order`、`User.tier` 与 `hd_credits`。

阶段 B（前后端分离后，S5.5+）：
1) Web（Next.js）通过独立 API 服务的 REST 端点调用；
2) API 服务持有数据库与外部 Provider 密钥；
3) Worker 独立无状态，通过队列/回调与 API 服务交互；
4) Web 不再直接访问数据库，仅依赖 API 契约。

备注：Web/API/Worker 共享一套 DTO/契约（shared 包），保证类型与协议一致。

## 3. 领域与数据模型（MVP）

- **User**：id、email、provider（google）、tier（free/starter）、hd_credits、daily_count、created_at。
  - 约束：`daily_count ≤ 20`/日；游客合并策略：同邮箱合并。
- **Order**：id、user_id、type（starter/topup/theme_pack）、amount_usd、status、paddle_event_id、created_at。
  - 幂等：`UNIQUE(paddle_event_id)`。
- **Job**：id、user_id、style、with_photo、palette、variants（默认 3）、cost_band（free/paid）、status、error_code、created_at、finished_at。
  - 状态：CREATED → QUEUED → RUNNING → SUCCEEDED | FAILED（失败自动重试 1 次）。
- **Asset**：id、job_id、type（avatar/header/name/bio）、url、expires_at、deleted_at。
- **ThemePack**（可后上）：id、slug、title、prompts_meta、price、is_active。

索引建议：`Job(user_id, created_at)`、`Asset(job_id)`、`Order(user_id, created_at)`、`User(email)`。

## 4. 接口契约（无代码）

- `POST /api/generate`：入参 {style, with_photo, palette?, want_variants?}；出参 {job_id}。
- `GET /api/jobs/:id`：出参 {status, assets[], error?}。
- `POST /api/export/:job_id`：分文件导出（首版）。
- `POST /api/naming`：入参 {style, palette, locale, count=3} → 出参 {names[], bios[], provider='llm'}。
- `POST /api/purchase/checkout`：入参 {item_type} → 出参 {paddle_checkout_url}。
- `POST /webhooks/paddle`：入账/幂等；更新 tier 与 credits。
- `POST /api/delete/:job_id`：软删与 R2 清理。

错误语义：`INSUFFICIENT_CREDITS`、`DAILY_LIMIT_REACHED`、`QUEUE_BUSY`、`GENERATION_FAILED`、`CONTENT_BLOCKED`。

## 5. Feature Flags（示例）

`FF_FAL_DIRECT`、`FF_JOBS`、`FF_ASSET_STORE=R2`、`FF_PREVIEW`、`FF_IMAGE_PROMPT_MODE=strict|creative`、`FF_ASYNC`、`FF_AUTH_GOOGLE`、`FF_FREE_ANON`、`FF_PAYWALL`、`FF_VARIANTS`。

### 5.1 提示词与命名（Prompt Orchestrator）

- **目标**：统一管理“图像提示词模板（Fal.ai）”与“名字/Bio 生成提供者”，在保证 10 秒闭环的前提下可切换、可降级。

- **图像提示词模板**
  - AvatarPromptTemplate：占位符 `{style_slug}`、`{palette}`、`{with_photo}`、`{seed}`；区分 `strict`（更一致）与 `creative`（更发散）两种模式（由 `FF_IMAGE_PROMPT_MODE` 控制）。
  - HeaderPromptTemplate：与头像共用 palette/纹理语义，降低细节、增加留白；输出比例固定 3:1。
  - Negative Prompt：去除水印、logo、文字、畸变、病态皮肤等；统一安全词表。
  - 参数化：seed、guidance/strength、scheduler 等（按 Fal.ai 模型可用参数映射）。
  - 变体策略：同 seed 产 3 变体（付费），或在小范围扰动 seed；确保同主题一致性。

- **命名/Bio Provider（默认且仅使用 LLM）**
  - 接口：`generateCandidates(style, palette, locale='en', count=3)` → `{names[], bios[], provider='llm'}`。
  - Provider：LLMProvider（GPT-4o-mini 为首选）。设置超时（建议 1.2s）与每日预算护栏；若超时/失败/超支，则向用户返回错误并提示重试（不再回退本地）。
  - 缓存：按 `{style,palette,locale}` + 模板版本号缓存 15 分钟，命中直接返回。
  - 约束：名字 ≤ 20 字符、Bio ≤ 70 字符；脏词/商标/NSFW/政治极端过滤；会话内与短期跨会话去重。
  - 观测：tokens/成本、超时率、错误率；对转化的影响。
  - 安全：避免包含 PII；日志脱敏；仅服务端持有 LLM 密钥；预算熔断。

## 6. 分步路线（S0 → S8）

每步模版：范围｜数据｜API｜安全｜观测｜开关｜验收｜回退｜风险。

### S0 基础壳（半天）
- 范围：初始化应用、环境变量模板、路由占位、健康检查。
- 数据：无。
- API：无。
- 安全：密钥管理方案与不可提交清单。
- 观测：基础日志。
- 开关：`FF_FAKE_PROVIDER=true`（占位）。
- 验收：本地/预发可启动；敏感变量不泄露。
- 回退：无状态，直接回滚。
- 风险：环境变量遗漏。

### S1 单图直连 Fal（0.5–1 天）
- 范围：调用 Fal→拿到一张图→前端展示；仅 1 风格、无登录/存储/队列。
- 数据：无。
- API：`POST /api/generate`（直连 Fal）。
- 安全：Fal 密钥只在服务端使用。
- 观测：调用耗时、错误码。
- 开关：`FF_FAL_DIRECT=true`。
- 验收：P90 ≤ 10s；失败率 < 10%。
- 回退：S0。
- 风险：供应商延迟波动。

### S2 引入 Job（内存→DB）（0.5–1 天）
- 范围：`job_id` 与状态机；前端轮询。
- 数据：`Job`（CREATED/RUNNING/SUCCEEDED/FAILED）。
- API：`POST /api/generate`（返回 job_id）、`GET /api/jobs/:id`。
- 安全：无新增。
- 观测：各状态耗时与失败率。
- 开关：`FF_JOBS=true`。
- 验收：状态转换正确；重试按钮可见（尚不生效）。
- 回退：切回 S1 直返结果。
- 风险：状态与前端轮询不同步。

### S3 R2 临时存储 + 预签名（0.5–1 天）
- 范围：结果落 R2，返回预签名 URL（TTL 24–48h）。
- 数据：`Asset(url, expires_at)`；`deleted_at` 软删。
- API：`GET /api/jobs/:id` 返回可下载 URL。
- 安全：R2 权限最小化；签名时间/时区校验。
- 观测：签名失败率；URL 过期率。
- 开关：`FF_ASSET_STORE=R2`。
- 验收：到期失效；一键删除有效。
- 回退：临时内存 URL（预发）。
- 风险：签名/ACL 配置错误。

### S4 预览与导出（0.5–1 天）
- 范围：头像圆形遮罩、横幅 3:1 安全区；名字/Bio（默认使用 LLM，失败/超时/预算命中则提示重试）；分文件导出。
- 数据：`Asset` 增加 name/bio（文本）类型。
- API：`POST /api/export/:job_id`（分文件链接）。
- 安全：无新增。
- 观测：导出点击率、失败率。
- 开关：`FF_PREVIEW`（命名固定使用 LLM，不提供本地兜底开关）。
- 验收：多屏预览正确；文件命名规范。
- 回退：仅展示图片 URL。
- 风险：移动端适配与裁切边界。

### （取消）S9 可选 LLM 步骤
LLM Provider 已成为默认能力，不再单列 S9；仍保留开关与预算护栏以便快速降级。

### S5 QStash 异步化 + Worker（1 天）
- 范围：队列化；Worker（Fly/Railway）消费并回写。
- 数据：`Job.status` 增 `QUEUED`；`retry_count`。
- API：`/api/generate`→QStash 投递；`/webhooks/qstash` 幂等回写。
- 安全：QStash 签名校验；幂等键。
- 观测：队列延迟、重试命中率、供应商耗时。
- 开关：`FF_ASYNC=true`。
- 验收：用户并发=1 生效；失败自动重试 1 次。
- 回退：关闭异步，回 S2 直连。
- 风险：时序一致性与重复回调。

### S5.5 API 服务拆分（前后端分离第一步，0.5–1 天）
- 范围：抽取独立 API 服务（保持与现有 API Routes 相同的 REST 契约）；Web 切换到独立 API 基地址；API 与 Worker 共用数据库与配置。
- 数据：无结构变化；迁移 Ownership（迁移脚本/Prisma 由 API 服务统一持有）。
- API：契约不变；增加健康检查与版本号端点；开启 CORS（仅允许 Web 域名）。
- 安全：服务间密钥/网络策略；速率限制（每 IP/用户）；禁止 Web 直连 Worker。
- 观测：Web→API 成功率/延迟；API→Worker 调用成功率/延迟；错误分层归因。
- 开关：`FF_EXTERNAL_API=true`（灰度：百分比/国别/语言）。
- 验收：
  - 全量切到外部 API 后，E2E 路径成功率不低于切换前；
  - 失败可即时回切 `FF_EXTERNAL_API=false`；
  - 监控面板可区分 Web/API/Worker 指标。
- 回退：将 Web 指向旧的 API Routes；保留新 API 的只读演练。
- 风险：跨域/CORS、鉴权头透传、环境变量不一致。

### S6 Supabase Google 登录 + 限额（1 天）
- 范围：Google 登录；`job.user_id` 绑定；日上限 20。
- 数据：`User(tier, hd_credits, daily_count)`；`daily_count` 日切重置。
- API：所有生成前校验并发=1 与日上限。
- 安全：会话校验；最小权限范围。
- 观测：登录成功率、日上限触发率。
- 开关：`FF_AUTH_GOOGLE`、`FF_FREE_ANON`。
- 验收：登录后跨设备共享历史；日上限生效。
- 回退：匿名模式（S5）。
- 风险：第三方登录地区性波动。

### S7 Paddle + 额度（1–1.5 天）
- 范围：Starter/Top-up；付费默认 3 变体（计 1 套）；失败重算不二次扣费。
- 数据：`Order(status, paddle_event_id)`；`User.hd_credits` 变更日志（可选）。
- API：`/api/purchase/checkout`、`/webhooks/paddle`（幂等）。
- 安全：Webhook 签名校验；事件去重。
- 观测：付款成功率、幂等命中率、额度回滚率。
- 开关：`FF_PAYWALL`、`FF_VARIANTS`。
- 验收：支付成功自动入账；额度扣减/回滚一致。
- 回退：关闭付费入口，保免费流程。
- 风险：Paddle 审核/地域限制。

### S8 打磨与上线（0.5–1 天）
- 范围：错误兜底、删除数据、隐私/条款、基础埋点。
- 数据：审计日志（可选）。
- API：`/api/delete/:job_id`。
- 安全：数据删除落地；最小化权限检查。
- 观测：P50/P90、失败率、重算率、转化率。
- 开关：按需细化。
- 验收：P90 ≤ 12s；失败率 < 5%；核心路径无阻塞。
- 回退：关闭付费，仅保免费低清。
- 风险：边缘网络差异引发的体验波动。

## 7. 额度与支付状态机

- Starter：设置 `tier=starter` 且 `hd_credits += 40`。
- Top-up：`hd_credits += (50|20)`；不改变 tier。
- 扣费规则：头像+横幅=1 套；付费默认产 3 变体仅计 1 套；同一 job 一次免费重算。
- 幂等：以 `paddle_event_id` 去重；额度变更需可回滚。

## 8. 任务与重试策略

- 自动重试：指数退避，最多 1 次；仍失败显示“重算”。
- 用户并发：同一用户同一时间仅 1 个活跃任务。
- 降级：Fal 异常时切低配；必要时返回占位图与“稍后再试”。

## 9. 安全与合规

- 密钥：Fal/QStash/R2/Paddle/Supabase 分环境管理；最小权限。
- Webhook：签名校验、幂等处理、可重放测试。
- 隐私：一键删除（DB + R2）；TTL 清理作业；日志脱敏。
- 内容：禁止商标/影视角色/NSFW；必要时接内容过滤。

## 10. 监控与演练

- 指标：生成耗时（P50/P90）、失败率、重试率、队列延迟、支付转化、退款率。
- 日志：Job 生命周期、错误码、供应商延迟、Webhook 入账。
- 演练：故障注入（Fal 慢/失败、Webhook 重放、R2 403）与回退演练。

## 11. 上线清单（Go-Live）

- 环境变量：Fal、R2、QStash、Paddle、Supabase 密钥；Webhook 签名。
- 备份：Postgres 自动备份与恢复演练。
- 法务：隐私政策、条款、退款/删除说明；GDPR/CCPA 基础对齐。
- 预案：供应商切换与降级；状态页与用户告知。

## 12. V0.1（第 3–4 周）

- 颜色自适配（头像取主色 → 横幅/名字点缀）。
- 轻微调控（强度/色相/颗粒）与多端裁切模拟。
- 首批主题包（≥5）与示例库（≥12 组）。
>