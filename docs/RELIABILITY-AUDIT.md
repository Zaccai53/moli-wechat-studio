# 可靠性工程审计

审计日期：2026-09-08\
基线提交：`48f2d75 fix(repost): fall back to public article import`\
范围：当前仓库中的全部跟踪文件，以 Chrome 扩展为主产品，`public/` + `server.js` 为早期独立网页原型。

## 1. 当前行为基线

审计开始时工作树干净，分支为 `main`，与 `origin/main` 的已知基线相同。本次没有使用线上帐号或登录态执行真实保存/发表；这是刻意保留的授权边界。

| 检查 | 基线结果 |
| --- | --- |
| `npm run check` | 通过：5 个 JS 语法检查 + 4 个 Markdown 单测 |
| `node tests/extension-browser-test.cjs` | 裸命令失败：`Cannot find module 'playwright'` |
| `node tests/panel-settings-test.cjs` | 裸命令失败：`Cannot find module 'playwright'` |
| 使用已有工作区 Playwright 运行两个浏览器测试 | 全部通过 |

基线说明：功能 fixture 在已安装 Playwright 的机器上可通过，但仓库自身无法从干净 checkout 重现这两项检查，且 `npm run check` 不会运行它们。

## 2. 模块与边界图

```text
扩展面板 panel.html / panel.js
  │  postMessage（带 requestId，只接受 parent/panel window source）
  ▼
content-script.js
  ├─ Markdown ─► lib/markdown.js ─► paste/input/change ─► 微信 ProseMirror/textarea
  ├─ 原生转载 ─► 微信菜单/弹窗 ─► storage.local 待办 ─► 跳转后 MutationObserver 续接
  ├─ 公开正文备用 ─► runtime message ─► service-worker.js ─► mp.weixin.qq.com
  └─ 保存/发表 ─► 只点击微信页面的原生按钮

早期网页 public/index.html / app.js
  │  same-origin JSON API
  ▼
server.js（默认 127.0.0.1）
  ├─ /api/wechat/import ─► mp.weixin.qq.com
  ├─ /api/wechat/draft ─► api.weixin.qq.com/draft/add
  └─ /api/wechat/publish ─► api.weixin.qq.com/freepublish/submit
```

### 模块职责

| 模块 | 职责 | 关键状态/依赖 |
| --- | --- | --- |
| `extension/panel.js` | 采集排版和转载配置，发送有超时的请求 | `chrome.storage.local`，20 秒面板超时 |
| `extension/content-script.js` | DOM 发现、写入、原生转载编排、公开正文解析 | 微信页面 DOM，粘贴/Input 事件，待办续接记录 |
| `extension/service-worker.js` | 在扩展权限内读取公开文章 | 仅接受 HTTPS `mp.weixin.qq.com` |
| `extension/lib/markdown.js` | 纯函数 Markdown 解析和内联样式 | 不执行原始 HTML；链接限 HTTP(S)/data image |
| `public/app.js` | 早期网页编辑、预览、本地草稿、调用服务端 | `localStorage`，同源 API |
| `server.js` | 静态文件、公开文章导入、微信草稿/发布 API 代理 | `WECHAT_APP_ID/SECRET`，进程内 token 缓存 |

## 3. DOM 依赖

| 用途 | 主选择器/信号 | 失效时影响 |
| --- | --- | --- |
| 标题 | `#js_title_main .title-editor-overlay .ProseMirror`，`.title-editor__input .ProseMirror`，`#title` | 不能写标题 |
| 正文 | `#ueditor_0 .rich_media_content .ProseMirror`，`#ueditor_0 .ProseMirror`，`.editor-v-root .ProseMirror` | 不能排版/增补 |
| 旧版正文 | `#edui1_iframeholder iframe`，`iframe[id^="ueditor_"]` | 旧版编辑器兜底失效 |
| 转载模式 | URL `share=1`，转载弹窗可见，`#js_reprint_source`，`#js_reprint_article_tips` | 误判可编辑性或无法续接 |
| 荐语 | `.js_reprint_recommend_title`，`.js_reprint_recommend_content` | 荐语不能写入 |
| 来源元数据 | `.js_reprint_biz_nickname`，`.js_reprint_author` | 来源署名不完整 |
| 转载入口 | 私有 class/data-action + 可见文案“转载”兜底 | 无法打开原生弹窗 |
| 保存/发表 | `#js_submit button`，`#js_send button` | 不能交给微信原生流程 |

扩展对内容可编辑节点使用粘贴事件，用 `input` + `change` 通知微信状态层。本次修复后，替换式写入会再比对实际 DOM，而不把 `preventDefault()` 当作成功证据。

## 4. 权限和信任边界

- Manifest 只声明 `storage`；主机权限是 `mp.weixin.qq.com` 和微信图片域 `mmbiz.qpic.cn`。
- 扩展不读取或保存公众号 token。标题、正文、荐语的写入仅发生在当前微信编辑页。
- 原生转载优先使用微信已给出的版权状态；只读提示可见时不修改标题和正文。
- 公开正文直导需要用户显式勾选“已获得作者单独授权”；这是业务授权确认，不是对原文授权的技术验证。
- 扩展和本地服务的公开原文请求都限制为 HTTPS `mp.weixin.qq.com`；重定向逐次校验，最多 5 次，整次上游读取 15 秒超时。
- 早期本地服务的草稿/发布端点会使用环境变量中的微信密钥。现在默认只监听 `127.0.0.1`；显式设置 `HOST` 会由操作者扩大网络边界。
- “保存为草稿”与“进入发表确认”仍只调用微信自身按钮；扩展没有绕过微信的确认和帐号权限。

## 5. 风险排名与处置

严重度定义：P0 可能造成未授权发布/跨边界访问；P1 可以让主流程失败、丢内容或误判授权；P2 是可恢复但显著影响可用性/可维护性的问题。

| 排名 | 严重度 | 问题 | 证据/失败模式 | 状态 |
| --- | --- | --- | --- | --- |
| 1 | P0 | 网络信任边界过宽 | 服务默认监听 `::`，局域网可触及携带微信密钥能力的草稿/发布端点；原文抓取自动跟随跳转，且没有超时 | **已修复**：回环监听、逐次同域跳转校验、5 次上限、15 秒超时 |
| 2 | P1 | 转载权限判断依赖固定文案 | `#js_reprint_article_tips` 可见但文案不含“不支持修改”时，旧逻辑仍将正文标记为可修改 | **已修复**：以只读提示节点的可见性作为 fail-closed 信号 |
| 3 | P1 | 编辑器取消粘贴也会误报成功 | 微信监听器调用 `preventDefault()` 但未接收内容时，旧逻辑不再检查 DOM | **已修复**：Markdown 正文、标题、荐语标题/正文写入后校验，必要时兜底再写入 |
| 4 | P1 | 公开文章 HTML 清洗不足且两套实现不一致 | 扩展保留任意 `style`，服务端用正则截取嵌套 `<div>`；特殊标签/CSS/嵌套结构可导致不可预期网络请求或正文截断 | **已修复（2026-12-10）**：结构化正文解析、共享标签/属性/CSS 清洗规则；补充验证见第 8 节 |
| 5 | P1 | 保存/发表只验证“已触发 click” | `clickNative` 不要求按钮可见/启用，也不确认微信是否打开目标流程，却返回成功文案 | **已修复（2026-12-10）**：可见/可用检查、新增原生反馈确认、无反馈明确未确认；见第 9 节 |
| 新增 | P1 | 网页发布窗口关闭误提交 | “×”默认为 submit；填好封面并勾选立即发布后点击关闭，会调用草稿和发布；等待草稿时取消也会继续发布 | **已修复（2026-12-10）**：明确关闭按钮、确认来源与并发保护、取消后阻止后续请求；见第 13 节 |
| 6 | P1 | 自动续接遇到短暂 DOM 缺失会丢待办 | `maybeApplyPendingNativeRepost` 对任何异常都立即清除 storage 记录，页面尚未完全挂载时无法再试 | **已修复（2026-12-10）**：写入前验证控件就绪，保留原有 15 分钟截止时间，区分等待、取消与中断；见第 10 节 |
| 7 | P2 | 服务端请求体限额并未停止读取 | 超过 10 MB 时 Promise 被 reject，但 socket 和 `data` 监听仍继续接收；也未预检 `Content-Length` | **已修复（2026-12-10）**：字节限额、长度预检、停止收集并关闭超限连接，15 秒接收截止时间；见第 11 节 |
| 8 | P2 | 本地存储损坏或配额耗尽可使早期网页中断 | `JSON.parse(localStorage...)` 与 `localStorage.setItem` 多处无保护，单个坏值会阻断草稿列表/启动 | **已修复（2026-12-10）**：受控读取、完整文章快照、保存失败保留输入、异常原数据备份及导出；见第 12 节 |
| 9 | P2 | DOM 选择器漂移的诊断力不足 | 部分状态只看节点存在，保存/发表也可选中隐藏的旧节点；用户只看到统一的“未找到” | **部分改善**：保存/发表现区分缺失、不可见和不可用，并跳过隐藏旧控件；其他选择器诊断仍待完善 |
| 10 | P2 | 端到端测试仍绑定 macOS Chrome 绝对路径 | 两个浏览器测试硬编码 `/Applications/Google Chrome.app/...`，Linux/CI 无法直接执行；且 fixture 不等于真实登录后 DOM | **部分改善**：已锁定 Node 18 兼容的 Playwright 1.57.0 并增加 `npm run test:e2e`；仍需可配置浏览器和脱敏真实 fixture |

## 6. 阶段执行与修复证据

| 阶段 | 主要命令/动作 | 结果证据 |
| --- | --- | --- |
| A. 建立基线 | `git status --short`<br>`git branch --show-current`<br>`git log -5 --oneline`<br>`npm run check`<br>两个 `node tests/*-test.cjs` | 工作树干净，`main` @ `48f2d75`；4 个单测通过；两个浏览器测试因仓库缺 Playwright 失败 |
| B. 全库阅读与流程建模 | `git ls-files \| sort`<br>对 JS/HTML/CSS/Markdown/manifest/fixture 执行 `nl -ba`/`sed -n`<br>`rg -n "catch|setTimeout|MutationObserver|postMessage|innerHTML|fetch|storage|permission|execCommand" ...`<br>`git log -S'can_use_copyright' ...` | 确认扩展与早期网页两条路径，形成第 2–4 节的模块、数据流、DOM 和权限边界 |
| C. 风险排名与红灯 | 增加浏览器粘贴拦截、只读文案变化、service worker 跨域/超时、server 回环监听测试；分别执行 `npm run check`、`npm run test:e2e`、`node --test tests/server.test.js` | 稳定复现 2 个单测失败、2 个浏览器断言失败和默认监听 `::` |
| D. 前三项修复 | 修改 `content-script.js`、`service-worker.js`、`server.js`；新增两个单测文件；用 `npm install --save-dev --save-exact playwright@1.57.0` 建立可重现 E2E 依赖 | 回环监听、同域逐跳校验/超时、权限 fail-closed、DOM 写入后验证均有自动化覆盖 |
| E. 最终验收 | `npm run check && npm run test:e2e && npm audit --audit-level=high && git diff --check`<br>`git rev-parse HEAD` / `git rev-parse origin/main` | 10/10 单测通过；2/2 浏览器套件通过；0 个已知依赖漏洞；无 whitespace 错误；HEAD 与 `origin/main` 仍均为 `48f2d75` |

### 先红后绿的失败证据

1. 在 `tests/service-worker.test.js` 增加跨域最终响应与 AbortSignal 断言；旧实现结果为 2 个失败。
2. 在 `tests/extension-browser-test.cjs` 中让正文编辑器取消 paste 且不写入；旧实现在断言“粘贴后正文存在”时失败（`0 !== 1`）。
3. 同一浏览器测试让原生荐语编辑器取消 paste；旧实现返回成功但荐语仍为空（`'' !== '值得一读'`）。
4. 在 `tests/server.test.js` 中启动默认服务；旧实现监听 `::`，期望回环地址的断言失败（`'::' !== '127.0.0.1'`）。
5. 只读转载 fixture 的提示文案改为“当前转载文章正文只读”，以验证权限判断不再依赖某一句文案。

### 最终通过命令

```bash
npm run check
# 10 tests, 10 pass, 0 fail

npm run test:e2e
# extension browser integration: passed
# panel settings integration: passed
```

额外执行记录：

```bash
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm install --save-dev --save-exact playwright@1.57.0
# 3 packages audited, 0 vulnerabilities

npm view playwright@1.55.0 engines --json
npm view playwright@1.56.1 engines --json
npm view playwright@1.57.0 engines --json
# 三个版本均声明 Node >=18；最终锁定 1.57.0
```

## 7. 验收结论

- 全部跟踪文件已逐一检视，主模块、数据流、DOM 依赖和权限边界如上。
- 最高风险的网络边界、转载权限 fail-open 和 DOM 误报成功已有回归测试并修复。
- 既有 Markdown、扩展 fixture、面板设置与新增网络/服务端测试均通过。
- 本次未使用真实微信账号保存或发布，未发布、未部署、未推送。真实编辑器的线上回归需要由用户在自己的登录会话中执行，不应由自动化绕过。

## 8. 2026-12-10 正文导入补充修复

在后续独立分支中复现：`#js_content` 内有嵌套 `<div>` 且结束标签后不紧跟 `<script>` 时，原服务端提取会在第一个内层 `</div>` 停止，丢掉后续段落。

- 服务端锁定 `parse5@7.3.0`，按 HTML 树找到正文和元数据；浏览器在惰性 template 内容中解析原文。扩展、服务端及网页预览共用 `extension/lib/article-html.js` 的序列化清洗规则。
- 保留常见段落、列表、表格、图片、HTTP(S) 链接及基本文字/间距样式；删除活动与外来命名空间组件、事件属性、页面 ID、覆盖定位和可请求资源的 CSS。复杂组件和装饰可能简化，不承诺逐像素复现。
- 增加 21 项检查，`npm run check` 共 31 项通过，Node 18.20.8 下也全部通过。涵盖嵌套正文、元数据实体、图片和表格、危险协议/事件/组件、属性转义、重复清洗稳定性、过深结构和本地 HTTP 导入。
- Ego Lite 合成编辑器验证公开直导和重复导入；独立网页验证真实 API 返回到预览的完整路径。两个解析器对同一合成文章的清洗结果完全相同；第二段、表格和正常图片保留，没有执行文章脚本，也没有请求夹带的跟踪样式和 iframe。未点击保存或发表。
- 仅含被移除组件或空白的文章会在修改编辑器前拒绝；已验证标题和正文保持不变，只有图片的文章仍可导入。另用 12 组畸形/特殊 HTML 比较浏览器与服务端清洗结果，结果一致。

本节验证使用本地 fixture 和合成文章，没有读取真实微信登录态或替代线上编辑器的完整验收。第 6–7 节仍保留 9 月原审计的执行记录；本次新增工作不改变其历史结论。

## 9. 2026-12-10 原生动作补充修复

在合成编辑器中复现：禁用的保存按钮没有执行点击，仍返回“已交给公众号处理”；隐藏的发表按钮则会被脚本实际点击。

- 保存/发表选择可见且启用的控件；原生 disabled、禁用 fieldset、aria-disabled、inert、透明与 pointer-events 状态均参与检查。父包装节点不会绕过被禁用的子按钮；原生弹层遮挡也会阻止点击，扩展自身的配置抽屉不影响已授权指令。
- 保存仅依据新出现或变化的明确保存提示确认；旧提示和文章正文不作为证据。发表只使用已适配的“发表/发布”入口，确认按钮和未知文案会被拒绝；原生 dialog、aria-modal 与已知窗口会直接复用，不点击最终确认。
- 明确的原生失败提示会反馈错误；等待 3.5 秒仍无证据时仅返回未确认。原生动作互斥处理，不自动重试。
- 26 组浏览器场景已经 Ego Lite 实际执行并通过，覆盖隐藏/禁用控件、遮挡、旧反馈、正文假反馈、确认/失败/未确认、既有窗口、最终确认保护、并发及缺失控件。相同场景脚本接入仓库浏览器测试，使用合成编辑器，不操作真实账号或发表确认。

这些观察证明 fixture 中的控件选择与反馈处理行为；真实微信界面的提示结构仍可能变化，未知结构会保留未确认状态。

## 10. 2026-12-10 自动续接补充修复

在 0.4.6 合成编辑器复现两种失败：荐语标题控件短暂缺失会删除待办；正文尚未挂载时会只填荐语、清除待办，并误报原文未授予修改权限。

- 将“原文已选中”“编辑控件就绪”和“微信明确只读”分别判断。控件缺失、禁用或正在重新挂载时，保留待办并等待；所有必要控件就绪后才开始写入。等待使用页面变化信号和每秒一次的就绪检查，涵盖父页面观察不到的旧版 iframe 内容变化。
- 截止时间固定为发起后 15 分钟；重新检查不会延长它，过期或未来时间戳记录不会执行。明确只读的文章仍只填写荐语。
- 新增补请求、Markdown 写入、公开正文直导和重新搜索原文会取消旧待办。请求代次及串行存储写入防止较晚返回的旧读取、清理操作恢复或删除新请求。
- 推荐字段重新挂载可在正文写入前等待重试；正文写入已经开始后，编辑器发生变化或写入验证失败会终止并提示人工核对，避免自动重放不确定的正文修改。
- Ego Lite 已实际执行 19 组独立浏览器场景：延迟挂载、禁用/只读字段、明确只读文章、手动等待、过期/未来记录、等待中到期、新设置替代、异步旧读取取消、荐语/正文重新挂载、自定义标题校验、图片存储降级、跳转丢图提醒和 iframe 延迟就绪。仅使用合成内容；没有保存或发表。
- 共享场景位于 `tests/pending-repost-fixture.js`；独立控制器运行器已接入 `npm run test:e2e`。运行器可通过 `MOLI_CHROME_PATH` 指定 Chrome，否则使用 Playwright 管理的 Chromium。本次通过 Ego 执行共享场景，没有启动 Playwright 运行完整浏览器套件。

本次仍不替代真实微信登录界面的验收；持续更改的原生选择器可能使待办到期，届时会提示重新应用。

## 11. 2026-12-10 请求体接收补充修复

旧实现没有对 `Content-Length` 提前拒绝，且字符串长度不是 UTF-8 字节数：10,500,057 字节的合成中文 JSON 仍返回 200 并调用了合成上游。声明超限但不发送正文时，短观察窗口内没有任何响应。

- 请求体以原始字节累计，10 MiB 整可以接收，多一个字节则停止收集并返回 413。声明超限在接收正文前拒绝；分块上传也按实际字节限制。响应发送后关闭连接，不继续保存超大正文。
- 正文接收有独立 15 秒截止时间，返回 408 并关闭连接。真实回环 HTTP 的未完成上传在约 15,009 毫秒收到 408；中断与流错误会释放缓冲并清理接收监听。
- 拼接字节后再严格解码 UTF-8，避免跨块汉字或表情被替换；无效编码、JSON 语法或非对象顶层返回 400，不调用上游。
- 增加 9 项回归，累计 40 项 Node/HTTP 检查在 Node 26.10.0 和 Node 18.20.8 下通过。检查包含长度预检、未结束分块上传、中文实际字节、精确上限、坏 JSON、逐字节 UTF-8、超时及中断。仅使用本地合成请求和伪上游，没有调用微信草稿或发布接口。

Node 18 的首次并行测试遇到测试运行器的反序列化错误，单文件检查通过；在测试 fixture 中静默无关启动日志后，全量 40 项通过。没有改动用户的 Node 安装或全局配置。

## 12. 2026-12-10 网页草稿补充修复

在合成存储中复现四种失败：损坏的草稿 JSON 阻止打开列表；存储读取被禁用时应用无法启动；配额错误让状态永久停在“正在保存”；转载模式保存/恢复的却是隐藏的旧 Markdown，丢失当前转载正文。

- `public/local-store.js` 统一保护读写与结构校验。当前文章用一个带版本的记录保存，避免多个字段分开写入造成部分成功；旧 Markdown、作者、主题和旧草稿格式继续可读，空字符串会保留。
- 当前记录和草稿快照均保留模式、Markdown、转载正文/标题/出处、编者按及位置、摘要、作者、主题、字号、宽度和阅读节奏。导入正文和排版参数变化均触发自动保存；恢复的 HTML 仍经过文章清洗规则。
- 读取异常不会改写原始记录。再次保存前，损坏的原始字节必须先写入恢复副本；已有不同副本或备份失败会阻止覆盖。部分有效的旧草稿仍可恢复。草稿箱提供原始数据导出，导出包含恢复副本，不包含其他应用的存储项；当前不提供备份文件一键导入。
- 保存成功后才显示已保存，失败保留输入和既有存储。自动保存与草稿快照分别报告结果；一次成功不会掩盖另一次失败。窄屏有独立的持久错误提示，不遮住顶部操作。
- 新增 16 项存储检查，累计 56 项 Node/HTTP 检查在 Node 18.20.8 和 26.10.0 下通过。12 组共享浏览器场景经 Ego Lite 实际执行，其中 8 组重新载入后逐项核对内容和样式。另从实际 HTTP 页面完成一次原生 localStorage 保存/刷新往返，并检查 390px 窄屏错误提示。

测试只使用回环测试服务、合成文章和隔离/替代存储，没有读取真实项目草稿或操作微信账号。浏览器共享场景已接入 `npm run test:e2e`，本次没有启动 Playwright 驱动的完整套件。独立网页版本为 0.4.8，Chrome 扩展仍为 0.4.7。

## 13. 2026-12-10 网页发布取消补充修复

在伪接口中复现：封面字段有效且勾选“立即发布”时，点击发布窗口的“×”依次调用了草稿和发布接口；正常确认后，在等待草稿响应期间点击“取消”，响应返回后也会继续调用发布。两种复现均未连接微信真实接口。

- 关闭按钮明确为 `type="button"`；表单只接受明确确认按钮发起的提交。并发提交会被拒绝，Enter 仍能通过默认确认按钮创建草稿，Escape 与关闭/取消只关闭窗口。
- 取消会标记当前操作并中止客户端请求。每次异步响应后重新检查取消状态，即使上游忽略中止、稍后返回，也不会继续下一步或提示成功。已经发出的草稿/发布请求可能已生效，提示到公众号核对，不能承诺撤回。
- 文章内容与发布选择以确认瞬间为准；等待期间新勾选“立即发布”不会新增发布步骤，取消勾选则停止后续发布。新创作模式不会携带上一次转载的出处链接。缺少草稿标识或接口返回错误时保留窗口并显示错误，不调用发布。
- 16 组共享浏览器场景与真实键盘 Escape/Enter 的 3 项检查已在 Ego Lite 通过；覆盖有效/无效表单关闭、并发、取消等待、迟到响应、选择变更、错误/不完整响应和模式切换。原有 56 项 Node/HTTP 检查通过。浏览器运行器统一为 `tests/public-browser-test.cjs`，本次未启动 Playwright 完整套件。

本项独立网页版本为 0.4.9，Chrome 扩展保持 0.4.7；不涉及真实账号保存或发布。
