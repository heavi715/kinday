# Kinday 技术方案设计

- 版本：v0.1
- 日期：2026-12-02
- 基线：[产品需求 v0.1](PRD.md)
- 状态：建议实施方案；尚未初始化代码、安装依赖或执行性能验证。
- 适用范围：大众上班族 H5 首发，保留后续小程序客户端接入能力。

## 1. 核心决策

采用 TypeScript 模块化单体：Next.js 承载 H5、运营后台与 REST API，PostgreSQL 保存业务数据和持久化任务；独立 Worker 运行耗时任务，与 Web 共用领域代码。首期不引入微服务、Redis、独立消息中间件或向量数据库。

关键约束：

1. 服务端确定日期，同一身份每天只有一份有效签文。
2. 推算模块产生结构化依据；编辑库提供内容底座；AI 只做受控表达。
3. AI 失败可降级，已揭晓结果不被后台更新。
4. 私密记录与公开快照分开存储；分享与广场分别控制。
5. 事务、唯一约束与状态版本保证正确性，浏览器按钮禁用仅改善体验。
6. 所有小程序可用业务通过版本化 API 暴露，不依赖浏览器专有调用方式。

本方案中登录、推算体系、发布细则等未在 PRD 中确认的部分，均为建议默认值，实施时需在对应里程碑收敛。

## 2. 技术栈与边界

| 层 | 建议 | 理由 |
| --- | --- | --- |
| H5 / 后台 | Next.js App Router、React、TypeScript | 同一工程覆盖用户端、管理端和 API，减少首期部署单元 |
| 样式与动效 | CSS Modules、CSS transform、Pointer Events | 完成抽拉效果；首期不要求动画库 |
| API | Next.js Route Handlers，REST `/api/v1` | 保持客户端无关的服务契约 |
| 业务层 | 纯 TypeScript 领域服务 | 与 HTTP、UI、AI 供应商解耦，可供 Worker 复用 |
| 数据 | PostgreSQL；SQL 迁移与参数化查询 | 事务、唯一约束、JSONB、持久化任务可覆盖首期需求 |
| 任务 | PostgreSQL jobs 表＋独立 Worker | 先利用现有数据库保证任务持久化 |
| 内容与 AI | ContentProvider、RuleEngine、AiProvider、ModerationProvider 接口 | 可替换模型与内容审核供应商 |
| 身份 | 游客身份＋服务端会话；正式账号建议短信验证码 | 允许低门槛试用与跨设备保存；短信商待选 |
| 部署 | 容器化 Web / Worker＋托管 PostgreSQL | 独立伸缩，避免长任务依附 HTTP 请求 |
| 资源 | 静态资源 CDN；对象存储按需启用 | P0 不上传用户图片，暂不必建设媒体链路 |

具体运行时及依赖版本在初始化时验证兼容性并锁定，不使用浮动版本。这里是选型设计，不构成安装依赖指令。

Next.js 的 Route Handlers 可提供 HTTP 接口；自托管时需主动配置反向代理、缓存与多实例行为，参考 [Route Handlers 官方文档](https://nextjs.org/docs/app/getting-started/route-handlers) 与 [Self-hosting 官方文档](https://nextjs.org/docs/app/guides/self-hosting)。

### 2.1 为什么不一开始拆独立后端

当前业务可以在明确模块边界内完成。小程序需要稳定 API，并不要求首期独立部署后端。以后若团队并行规模、任务负载或发布频率要求拆分，可将 HTTP 层迁出，保留领域服务和契约。

不采用纯静态 H5＋浏览器直连 AI：密钥、公开权限、每日幂等和内容审核均需要可信服务端。

## 3. 整体架构

```mermaid
flowchart TD
  H[H5 用户端] --> G[HTTPS 反向代理]
  A[运营后台] --> G
  M[后续小程序] -. REST API .-> G
  G --> W[Web: Next.js UI + API]
  W --> D[领域服务]
  D --> P[(PostgreSQL)]
  K[Worker] --> P
  K --> D
  D --> R[推算引擎与编辑库]
  K --> AI[AI / 内容审核供应商]
  W --> O[日志与指标]
  K --> O
```

领域模块：Identity、Profile、DailyDraw、RuleEngine、Content、Journal、Publication、Blessing、Moderation、Admin、Jobs。模块访问通过服务接口，避免在页面或路由中直接拼业务 SQL。

Worker 与 Web 同版本发布；AI 密钥仅服务端可见；数据库不向公网客户端开放。用户端与 API 同源，减少 H5 跨域和会话复杂度。

## 4. 每日签生成与并发一致性

### 4.1 日期和不可变快照

- 首版统一 Asia/Shanghai，数据库事件时间存 UTC `timestamptz`，业务日期存 `date`。
- 日期取服务端可信时钟，不接受客户端指定未来日期抽签。
- 按抽签请求被服务端接受的日期归档；跨午夜完成仍属于原日期。
- 保存资料快照、规则输出、规则版本、编辑库版本、模板版本、模型标识和最终内容。
- 修改星座、关注方向或规则配置仅影响未来新签；历史不重算。
- 日期切换使用 IANA 时区转换，不以“上次抽签后 24 小时”判断。

### 4.2 状态与算法

状态：`generating → ready_ai | ready_editor`。两种 ready 都是最终态；归档是独立字段。AI 迟到不能升级编辑兜底结果。

建议初始等待上限 4 秒，可配置；客户端最多等待约 5 秒，失败可重试原请求。此数值是体验目标，需联调测定。

1. `POST /draws/today` 在短事务中锁定当前用户，检查账号状态和当天有效签。
2. 已存在则返回原记录；不存在则运行确定性推算，选择已发布的编辑内容，保存完整兜底快照。
3. 同一事务创建 `generating` 签与唯一任务，提交后返回 `202` 和查询地址。AI 关闭或预算已耗尽时直接创建 `ready_editor`。
4. Worker 领取任务，提交领取事务后调用 AI，不在数据库事务中等待外部网络。
5. AI 输出通过结构、长度、标签一致性和内容检查后，使用状态、截止时间、归档标记、任务租约令牌进行条件更新；只允许 `generating` 且未过截止时间的记录转为 `ready_ai`。
6. 请求读取时若已到截止时间，以条件更新将 `generating` 固化为 `ready_editor`；Worker 也可扫尾。读取路径中的状态收敛是服务端幂等维护，不触发新生成。
7. 条件更新失败即重新读取数据库最终状态，绝不将未提交的 AI 文本发给客户端。
8. Worker 失联或供应商不可用，已存兜底仍能在截止时间后揭晓。客户端仅在 ready 后展示最终签文。

数据库唯一约束防止同日重复创建；冲突后在新的查询语句中获取已提交记录，遇到并发回滚或序列化冲突执行有界重试。PostgreSQL 的冲突处理机制参考 [INSERT 官方文档](https://www.postgresql.org/docs/18/sql-insert.html)。

### 4.3 任务可靠性

- 任务字段：类型、对象 ID、状态、执行次数、下次时间、租约截止时间、租约令牌、去重键、最近错误码。
- 用短事务与 `FOR UPDATE SKIP LOCKED` 领取，领取后提交；外部调用完成后以令牌确认结果。
- 租约过期可重新领取，旧 Worker 不得覆盖新租约；采用至少一次执行＋幂等写入，不声称恰好一次调用外部 AI。
- 每日签超过截止时间不再重试 AI；审核任务可指数退避并设最大次数，最终进入人工待处理。
- DB 连接池限制 Worker 并发，防止队列任务挤占在线请求。
- 首期同库事务写任务，避免“签已创建但任务未入队”；未来迁消息系统再引入 outbox。

`SKIP LOCKED` 的官方说明适用于队列竞争读取；这里的重试与租约是项目自行设计，参考 [SELECT 官方文档](https://www.postgresql.org/docs/18/sql-select.html)。

## 5. 推算、编辑库与 AI

### 5.1 首版推算建议

采用“用户自选太阳星座＋当日干支与日干五行标签＋编辑规则映射”。这是范围建议，尚未确认最终体系。

- 太阳星座由用户选择，避免为了轻量体验采集出生时刻与地点。
- 日干支由经过核验的历法实现计算；明确首版按北京时间民用日零点换日，不混用子初换日。
- 日干到五行映射使用固定表；再由版本化产品规则映射到工作、人际和休息等主题。
- 星座用于分组和表达偏好，不宣称计算了实时星体过境；五行标签不是用户八字，也不输出“缺什么”。
- 产品自定义映射需标明来源类型，不能包装成传统历法结论。
- 历法库、许可、支持年份和基准案例在实施阶段评估，未经核验不可作为“推算体系”上线。
- 数据库保存 rule_version 与具体 trace，便于解释某个建议的来源；不以 AI 自述作为依据。

首版验收需包含至少 20 个独立核对日期，覆盖月末、年末、闰日和换日边界；实施前确定校验资料来源。若未来引入节气、八字或星盘，另开需求，加入经纬度、出生时区与历法口径设计。

### 5.2 引擎接口示意

```ts
type RuleInput = {
  businessDate: string;
  timezone: 'Asia/Shanghai';
  zodiac?: string;
  focus: 'work' | 'relationships' | 'mood';
};
type RuleOutput = {
  ruleVersion: string;
  themeTags: string[];
  suitableActionIds: string[];
  avoidActionIds: string[];
  trace: Array<{ sourceType: 'calendar' | 'editorial'; code: string }>;
};
```

编辑内容按动作 ID 组织宜忌，互斥关系可机器检查。随机抽取只决定同组内容或视觉签号，种子由服务端 HMAC 派生；不把随机结果宣称为历法计算。保存后的快照优先于重算与种子复现。

### 5.3 内容管线

编辑条目状态：`draft → review → published → retired`；已发布版本不可原地修改，更新形成新版本。每个规则主题组合必须有可用兜底；上线检查缺项即失败。

AI 输入只含规则结构、已审编辑内容、用户选择主题及必要偏好。默认不传手机号、会话标识或私密日记。私密日记个性化首版关闭；以后启用须独立授权并重新设计数据流。

AI 输出限定 JSON 字段：`title`、`praise`、`actionText`；宜忌动作和规则依据由服务器提供，AI 不可改写结构依据。示例字数目标：标题 4–12 字、夸夸 30–90 字、行动建议 10–40 字，实际口径需以内容样本评审调整。

JSON Schema 检查不能证明事实正确：还需动作关联检查、禁用表达规则、审核服务及抽样人工评估。不通过、超时或预算不足都选择原编辑兜底。模型输出和用户文字均视为不可信数据，不允许执行工具或改变系统提示词。

不做自由聊天、不保存无限上下文。模型与供应商通过适配器替换；按日设置调用次数、token 和预算上限。历史内容不因更换模型而改变。

## 6. 身份、会话与账号合并

### 6.1 权限默认值

| 操作 | 游客 | 正式账号 | 运营 |
| --- | --- | --- | --- |
| 抽签、浏览公开内容 | 允许 | 允许 | 非特权操作 |
| 记录 | 微信登录后使用 | 跨设备访问 | 不因运营身份读取私密日记 |
| 发布、举报 | 引导登录 | 允许 | 处理举报 |
| 送祝福 | 引导微信登录 | 允许 | 无额外能力 |
| 发布编辑内容、审核 | 不允许 | 不允许 | 按角色授权 |

H5 正式账号采用微信登录方向，完整功能面向微信内置浏览器；非微信环境仅展示游客抽签与公开内容，隐藏个人设置、日记、历史日历、发布管理、祝福与举报入口。客户端通过 User-Agent 中的 MicroMessenger 标识识别环境，初始服务端渲染默认隐藏个人入口。环境识别仅用于展示控制，不能替代服务端会话鉴权。已实现公众号 snsapi_base 授权：服务端换取 OpenID，按 AppID + OpenID 关联稳定账号；独立 sessions 表保存会话哈希，登录轮换当前 Cookie。state 由浏览器 Cookie 与数据库双重绑定，十分钟内单次消费；回跳仅允许站内白名单页面。首登提升有效游客身份，已有账号不自动合并其他游客数据。正式账号内容独立于会话有效期保存，授权凭证仅留在服务端。部署需配置公众号 AppID、AppSecret、HTTPS origin 和网页授权域名，真实联调待完成。

### 6.2 会话

- 游客也创建服务端用户 ID，首次产生个性化行为时签发随机会话。
- H5 使用 HttpOnly、Secure、SameSite=Lax Cookie，数据库仅存会话令牌哈希；具体属性参考 [MDN Set-Cookie 文档](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie)。
- 生产通过 HTTPS；写接口校验 Origin 与 CSRF token，SameSite 不替代 CSRF 防护。
- 账号登录、身份合并、权限提升后轮换会话；退出和删除账号使会话失效。
- 游客清 Cookie 或换设备无法恢复，这是匿名身份边界，界面应说明保存方式。
- 管理员独立会话域与角色；不以“知道后台地址”作为鉴权。

### 6.3 游客升级与冲突

新手机号无账号时，原游客 ID 升级为正式账号，已有数据不迁移。

手机号已存在时，在验证身份后执行合并事务：按固定顺序锁定双方用户；所有身份写入操作（抽签、记录、发布、祝福、反馈、举报）均先锁定当前用户并重新检查用户及会话有效状态，再锁业务对象，防止与合并竞态。涉及多个用户时按 user_id 固定顺序加锁；所有写路径采用用户在前、对象在后的统一锁顺序。

- 目标账号已有同日签：保留目标签为有效签；游客签迁至目标账号并标记 `archived_at`，可在迁移历史中查看，保留原 ID 与引用。
- 目标账号没有同日签：游客签迁入并作为有效签。
- 迁移记录、反馈与公开作品所有权，取消游客未完成签文任务；合并时仍在生成的签固化为编辑兜底。
- 合并可能使原游客给目标账号作品的祝福变为“给自己祝福”，删除这些记录；重复祝福按最早一条保留。
- 迁移祝福后重算受影响作品统计；总数优先由有效明细计算，不承诺独立缓存强一致。
- 标记源账号合并完成，撤销源会话并轮换当前会话。已锁定后发现源身份失效的请求必须拒绝，不能继续写源账号。
- 失败整体回滚；只允许合并到已完成验证的账号，不能接受任意目标 user_id。

## 7. 数据模型

下表为逻辑设计，不是已执行迁移。通用字段包含 ID、created_at、updated_at；涉及编辑的实体包含 revision。

| 表 | 关键字段 / 约束 |
| --- | --- |
| users | kind(guest/member)、status、merged_into、deleted_at |
| auth_identities | user_id、provider、subject_hash；唯一(provider, subject_hash)，手机号另行加密保存 |
| sessions | user_id、token_hash、expires_at、revoked_at；token_hash 唯一 |
| otp_challenges | subject_hash、code_hash、expires_at、consumed_at、attempts |
| user_profiles | user_id 唯一、zodiac、focus、revision；不采集无必要出生资料 |
| consent_records | user_id、purpose、policy_version、granted_at、revoked_at |
| rule_versions | version 唯一、config、status、checksum、published_at |
| content_items / content_versions | 编辑条目及不可变版本、标签、动作 ID、状态、审核人 |
| daily_draws | user_id、business_date、status、deadline_at、snapshots、final_payload、source、archived_at；有效记录部分唯一(user_id, business_date) |
| jobs | kind、object_id、dedup_key 唯一、status、lease_token、lease_until、attempts、next_run_at |
| journal_entries | user_id、business_date、mood、body、revision、deleted_at；允许一天多条 |
| draw_feedback | user_id、draw_id、helpful、relevance；唯一(user_id, draw_id) |
| publications | author_id、source_entry_id 可空、source_draw_id 可空、opaque_token 唯一、candidate_visibility、active_visibility、state、candidate_revision、active_revision、revoked_at |
| publication_versions | publication_id、revision、公开字段白名单快照、moderation_state；唯一(publication_id, revision) |
| blessings | publication_id、actor_id、type；唯一(publication_id, actor_id) |
| reports | reporter_id、publication_id、reason_code、status；活跃重复举报去重 |
| moderation_reviews | publication_id、revision、provider_result、decision、reviewer_id |
| audit_events | actor、action、object_id、request_id、脱敏元数据 |

关键索引：

```sql
CREATE UNIQUE INDEX daily_draw_active_unique
ON daily_draws(user_id, business_date) WHERE archived_at IS NULL;
-- 其它索引在完整迁移中补齐：
-- jobs(status, next_run_at), sessions(token_hash)
-- journal_entries(user_id, business_date DESC, id DESC)
-- publications(state, active_visibility, published_at DESC, id DESC)
```

最终签文用 JSONB 保存快照；查询与约束相关字段独立成列。手机号、日记不写日志；手机号采用加密值＋密钥化哈希查询，密钥由密钥服务或部署密钥配置管理，不与数据库备份一起保存。

## 8. 公开快照、广场与撤回

### 8.1 可见性与状态

可见性独立于审核状态：`link_only` 为持链接可见，`square` 为链接与广场可见；未发布保持私密。

新发布：`pending → published | rejected`；用户撤回为 `revoked`，平台隐藏为 `hidden`。公开查询必须同时满足未删除、未撤回、未隐藏且存在审核通过的 active_revision；广场额外检查 active_visibility 为 square；candidate_visibility 仅记录待审意图，不能用于公开查询。

1. 发布时按用户选择复制公开字段到快照，禁止直接序列化日记实体。
2. 预览接口返回相同白名单 DTO，但预览本身不发布。
3. 审核通过后以 candidate_revision 和作品有效状态为条件，在同一事务切换 active_revision 与 active_visibility，防止旧回调覆盖新版本或提前扩大可见范围。
4. 更新私密日记不会同步改公开快照。保存时明确提示“公开版本未更新”，并提供另行更新公开版本的入口；此项为交互验收要求。更新公开作品需明确操作并生成新版本；审核期间旧审核版本继续展示。
5. 修改 link_only 为 square 只写 candidate_visibility，审核通过前 active_visibility 仍为 link_only。square 改为 link_only、隐藏或撤回等收紧权限操作即时生效，并失效待审候选；后续扩大范围须重新送审。
6. 撤回、隐藏会使待审核候选失效；旧 Worker 或管理员回调不可重新激活。
7. 原始日记软删除或账号删除时，在同一事务撤回关联作品；生成任务和审核任务后续写入须检查对象状态。
8. 撤回与送祝福均先锁当前用户、校验会话和账号，再锁相同作品行并检查状态，避免撤回后新写祝福。提交前已完成的祝福允许保留为作者历史。

### 8.2 链接与缓存

使用不少于 128 bit 随机不可枚举 token，不暴露递增 ID、手机号或日记 ID。持链接可见不是身份访问控制，任何获得链接的人都可访问；界面明确说明。

公开详情、广场数据、预览与私有接口均采用 `Cache-Control: no-store`，禁用相应框架数据缓存与 CDN 页面缓存。只缓存静态资源，首期不以缓存换取复杂撤回一致性。

撤回完成后新请求不再返回内容；已打开页面无法远程擦除已显示文字，前台恢复与路由重进时重新校验，页面可按 30 秒周期刷新状态。未来如需实时强制清屏，再引入事件推送。页面使用 noindex，默认不在社交预览元信息里嵌入个人记录正文。

## 9. API 契约草案

路径统一 `/api/v1`。响应包含 requestId；错误格式 `{code, message, requestId, retryable}`。时间采用 ISO 8601，日期使用 YYYY-MM-DD；客户端不能提交 author_id 代替当前身份。

| 方法 / 路径 | 说明 |
| --- | --- |
| POST /auth/guest | 创建游客会话；已有会话则复用 |
| POST /auth/otp、/auth/verify | 验证码与登录/合并 |
| POST /auth/logout | 撤销会话 |
| GET /me；PATCH /me/profile | 当前用户与偏好修改 |
| POST /draws/today | 创建或返回当天签；200/201 最终，202 生成中 |
| GET /draws/today；GET /draws/:id | 查询自己的结果；到期执行幂等状态收敛 |
| GET /calendar?month=YYYY-MM | 仅返回自己的日历摘要，不返回未来签 |
| POST /journal；PATCH /journal/:id；DELETE /journal/:id | 经历记录，检查所有权与 revision |
| PUT /draws/:id/feedback | upsert 自己的签文反馈 |
| POST /publications/preview | 验证源所有权并生成公开预览 |
| POST /publications | 创建待审核作品，返回 202 |
| PATCH /publications/:id | 变更新版本或可见性，If-Match 乐观锁 |
| DELETE /publications/:id | 幂等撤回，事务失效候选版本 |
| GET /publications/:token | 仅查询有效公开快照；失效统一 404 |
| GET /square?cursor=... | 仅 square 作品，按 published_at 与 ID 游标分页 |
| PUT /publications/:token/blessing | 幂等设置预设祝福；正文只允许枚举值 |
| DELETE /publications/:token/blessing | 删除自己的祝福 |
| GET /me/blessings | 作者查看自己作品收到的祝福 |
| POST /publications/:token/reports | 登录举报，枚举原因 |
| DELETE /me | 发起账号删除、撤销会话与公开内容 |
| /admin/* | 编辑版本、审核队列、举报处理、审计；独立角色鉴权 |

除自然幂等的 PUT/DELETE 外，发布、创建记录支持 Idempotency-Key：以用户、路由、键和请求体哈希持久化；相同键不同正文返回 409，同正文重试返回已创建资源。通过创建事务内唯一请求记录与资源关联实现，不能只在内存缓存。此时补充 idempotency_records 表，建议保留 24 小时。

分页默认 20、上限 50；记录正文建议最多 2000 字；公开文字建议最多 1000 字。以最终交互稿调整并同时约束前后端。

祝福建议每身份每作品一条，可切换类型，不允许给自己作品送祝福；游客无法保证“一真人一票”，仅承诺一身份一条。限流建议游客 10 次/分钟、会员 30 次/分钟，IP 作辅助维度；先以数据库时间桶计数实现，正式阈值需压测与灰度校准。

## 10. H5 实现与后续小程序

- 日期、抽签结果、可见状态以 API 为准，浏览器只负责展示与交互。
- 日记输入本地临时缓存可选，但不放入共享持久缓存；清理规则在产品设计中说明。
- 抽拉过程用 transform，Pointer Events 处理手势，限制动画区域；支持按钮替代、键盘和 prefers-reduced-motion。
- 动画完成不等于生成完成；内容未 ready 时展示等待态，到期请求原签，不能前端先随机生成最终文案。
- API SDK 使用普通 HTTP 和明确 DTO；日期、枚举、JSON Schema 放共享契约目录。
- H5 布局和 DOM 动效不直接复用到小程序。小程序重做页面、登录与分享适配，复用 API、契约、规则和内容服务。
- 小程序已采用 wx.login + 服务端 jscode2session 身份兑换与独立 Bearer 会话，不在前端保存平台密钥，不依赖浏览器 Cookie。原生实现及配置见 MINIPROGRAM.md。
- 微信账号与既有账号需通过显式绑定或已验证手机号关联，不根据昵称自动合并。
- 小程序接入时另行核验当时的平台网络域名、登录及分享要求，本方案未把未验证的平台细则视为已完成条件。

## 11. 部署、运维与容量

### 11.1 环境

开发、预览、生产使用独立数据库与密钥。生产建议一组 Web 容器、一组 Worker 容器、托管 PostgreSQL 和 HTTPS 反向代理；初期单实例可以启动，但不是高可用承诺。

CI 顺序：静态检查 → 单元与集成测试 → 构建 → 预览环境迁移与冒烟 → 生产受控发布。迁移采用新增字段/双写过渡/后续清理，避免发布时破坏旧版本。Worker 与 Web 保持兼容版本；部署前暂停任务领取，已领取任务按租约完成或回收。

生产服务商、地域与模型可达性需小样本实测后选择，不预设国外服务必然适合首发用户。此阶段不购买或开通服务。

### 11.2 设计假设与目标

用于估算的首轮验证负载：1000 DAU、每日一次抽签、早间集中回访、20 RPS 混合接口压测、100 个同身份抽签并发请求。均为设计假设，不是实测容量。

目标：非 AI API p95 小于 500ms；抽签在正常数据库可用条件下约 5 秒内得到最终结果；AI 故障时编辑兜底可用；服务可用性、RPO/RTO 需根据预算确定，初始建议 RPO 24 小时、RTO 4 小时并做恢复演练。

每日 AI 成本估算：新签数量 × AI 启用比例 × 单次平均 token 成本，加审核调用；供应商价格待选定后按当时官方报价计算，不在文档编造金额。

任务积压影响揭晓不等同于数据丢失，必须监控兜底率与过期任务。数据库负载或领取延迟达到阈值后再评估 Redis/专用队列，不预先增加组件。

### 11.3 观测与恢复

日志仅记录 requestId、内部对象 ID、错误码与耗时，清除请求正文和模型原始输入。指标：接口错误与延迟、抽签状态、AI 成功/超时/拒绝率、兜底率、任务积压年龄、审核等待时间、发布失败、举报处理时间和数据库连接数。

托管备份每日执行，是否启用 PITR 取决于套餐；上线前至少一次隔离环境恢复演练。账号删除先使线上读取与公开链接失效，再异步清理私密数据；建议线上内容 7 天内清理、备份保留不超过 30 天，实际周期需与所选供应商能力一致。恢复旧备份后必须先重放独立删除清单再开放流量，避免已删除内容复活。

## 12. 测试与上线门槛

| 层次 | 必须覆盖 |
| --- | --- |
| 规则单元测试 | 固定日期、年末、闰日、换日口径、规则版本、宜忌互斥 |
| 数据库集成测试 | 同日 100 并发仅一有效签、任务事务原子性、租约回收、旧 Worker 拒写 |
| AI 故障测试 | 超时、非法 JSON、内容拒绝、预算耗尽、迟到结果不能改已揭晓签 |
| 身份测试 | 游客升级、已有账号合并冲突、并发写阻断（含在途祝福与举报）、会话撤销、越权访问 |
| 发布测试 | 预览不公开、私密字段不泄露、旧审核回调失效、可见性扩大审核前不进广场、撤回与祝福竞态、私密编辑不改公开快照及提示、原日记删除联动 |
| 端到端 | 抽签→记录→登录→发布→路人祝福→撤回→旧链接不可见 |
| 浏览器 | iOS Safari、Android Chrome、微信内置浏览器；具体支持版本上线前确定 |
| 运维 | 迁移回退、Worker 重启、数据库恢复、删除清单重放、静态和动态缓存策略 |

当前只完成方案文档检查，以上测试尚未执行。进入实现后测试是各里程碑完成条件，不能以文档设计代替实测。

## 13. 开发拆分与依赖

1. M0：确认推算规则、历法实现与内容样本；确认登录供应商、部署地域及公开规则。可同时做交互原型，不依赖生产服务开通。
2. M1：工程、数据库迁移、会话、API 契约、日志和 CI；完成编辑兜底抽签与并发测试。
3. M2：引入规则版本、编辑后台、Worker、AI 适配和超时固化；完成故障测试。
4. M3：日记、历史日历、正式登录、游客合并与隐私操作。
5. M4：公开快照、审核、分享页、广场、祝福和举报；完成撤回与越权测试。
6. M5：抽拉动效、移动端兼容、指标、压测、备份恢复与上线验收。

## 14. 建议目录

```text
kinday/
  apps/
    web/                 # H5、运营 UI、Route Handlers
    worker/              # 队列领取与外部调用任务
  packages/
    domain/              # 领域服务、权限与状态机
    contracts/           # DTO、枚举、校验 schema、HTTP SDK
    rules/               # 历法适配、规则配置与基准测试
    db/                  # SQL 迁移、查询与事务封装
    providers/           # AI、审核、短信适配
  docs/
    PRD.md
    TECHNICAL_DESIGN.md
  README.md
```

以上是未来目录规划，本次只创建文档。首期用工作区包管理即可，不需要额外构建编排平台。

## 15. 剩余风险与实施前决策

- 推算体系仍是建议：需验证历法来源、换日口径和内容映射，再进入正式生成。
- AI 与审核供应商尚未选择：需验证实际访问、中文质量、延迟与预算。
- 短信账号仍需服务接入；游客身份存在清缓存丢失和多身份刷祝福的边界。
- 分享与广场独立、一天多条日记、源日记删除联动撤回等是本方案建议，需在交互验收时明确。
- “撤回”阻止后续服务端读取，不承诺擦除他人已看到、截图或复制的内容。
- 技术方案未对真实负载、浏览器兼容或生产灾备作完成声明。

## 16. 官方资料

本方案于 2026-12-02 查阅以下资料，引用仅支持框架与数据库能力；业务状态机、性能目标和产品规则为本项目设计。

- [Next.js Route Handlers](https://nextjs.org/docs/app/getting-started/route-handlers)
- [Next.js Self-hosting](https://nextjs.org/docs/app/guides/self-hosting)
- [PostgreSQL 18 INSERT](https://www.postgresql.org/docs/18/sql-insert.html)
- [PostgreSQL 18 SELECT](https://www.postgresql.org/docs/18/sql-select.html)
- [MDN Set-Cookie](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie)
