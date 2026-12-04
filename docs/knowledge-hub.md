# 统一知识中枢（Knowledge Hub）设计方案

> 目标：把现在分散在 7 个文件里的「知识 / 记忆 / 术语 / 人格 / 风格 / 技能」收成一个可治理的中枢。
> 它不是"更大的知识库"，而是**个性化状态的唯一来源**：谁、在哪个项目、偏好什么、做过什么、以后该怎么做。
>
> 参考实现：`dsh-skill-creator`（988hj7tczd-oss）—— 它的「捕获意图 → 校验 → 打包 → 改进描述 → 挂成运行期技能源」这条链路，正是我们要接进中枢的**技能固化**部分。

---

## 1. 现状：资产散落，彼此不通

| 资产 | 现在存在哪 | 现状问题 |
|---|---|---|
| 会议纪要知识 | `kb-index.json`（935KB / 29 篇） | 只有全文 n-gram 索引，没有条目模型，召回靠关键词 |
| 术语/热词 | `dictionary.json`、`glossary.json` | 与知识库完全两套；跨会连续性靠临时拼块 |
| 记忆 | `memory.json`（520KB）+ `memory-layers` 的 warm/cold/journal | 有半衰期与固化，但**不进检索**，纪要/润色拿不到 |
| 人格 | `PROFILE.json`、`USER-CARD.md`、persona 系列 | 与记忆重叠（都存"用户是谁"），冲突时谁赢没定义 |
| 风格 | `style-packs.js` + 内置包 | 与人格、术语脱节；路由靠 frontApp 猜测 |
| 技能 | 只有 DSH 自带 skills | **自己执行中积累的流程没有沉淀通道** |
| 个性化缓存 | 散落在 config/各模块内存 | 没有统一的 key、TTL、来源与失效规则 |

一句话：**每样都有一点，但没有一个地方能回答"这件事我以前是怎么做的、这个人偏好什么"。**

---

## 2. 设计原则

1. **一个条目模型，多种视图。** 纪要、术语、偏好、技能、人物卡都是 `entry`，差别在 `kind` 与结构化字段。
2. **原始可追、派生可重建。** 事件日志（append-only）是事实层；索引、术语图、技能都是投影，坏了能重建。
3. **写入分级。** 事实（会上说的）可自动写；偏好/技能**必须确认**才能生效；敏感内容默认不落盘。
4. **召回有预算、有来源。** 每次注入都要能回答"这条从哪来、为什么被选中、占了多少字"。
5. **技能是记忆的一种。** 反复成功的过程 → 技能候选 → 校验 → 挂载 → 使用计数 → 改进描述。
6. **不锁死后端。** DSH 知识库（dsh-knowledge）作为可选后端适配器，中枢是 source of truth。

---

## 3. 条目模型（核心）

```jsonc
{
  "id": "ent-<kind>-<hash>",
  "kind": "fact | preference | term | skill | episode | person | artifact",
  "scope": { "user": "liyafeng", "project": "moma-harness", "team": "黄毅团队" },
  "title": "术语：RSI",
  "text": "把个性化能力沉淀为技能，节省时间与 Token",
  "data": { /* kind 专属字段：如 skill 的 workflow/inputs/boundaries */ },
  "source": { "type": "minutes|session|file|ui", "uri": "…/minutes.md#L24", "at": "2026-12-03T08:17:00Z" },
  "evidence": [{ "quote": "…", "speaker": "李旭川", "atSec": 1832 }],
  "confidence": 0.8,
  "salience": 0.6,            // 会随使用/衰减变化
  "sensitivity": "normal|private|secret",
  "status": "candidate|active|superseded|archived",
  "versions": [{ "at": "…", "diff": "…" }],
  "links": [{ "rel": "mentions|ownedBy|contradicts|derivedFrom", "id": "ent-…" }]
}
```

**为什么统一**：术语、偏好、技能、纪要片段在"召回—注入"这一步需要**同一种打分和预算**；分开存就必然出现"纪要里知道 RSI，润色时又不知道"。

---

## 4. 分层架构

```
L0 事件层（append-only，不可改）
   会议事件 / 会话轨迹 / 文件导入 / UI 操作    → journal.jsonl, events.jsonl, events.log
        │
        ▼  抽取器（确定性优先，模型兜底）
L1 条目层（entries + FTS5 + 版本 + 审计）
   fact · preference · term · skill · episode · person · artifact
        │                │                 │
        │                │                 └─→ 技能注册表（SKILL.md 目录 + 校验状态）
        │                └─→ 术语图（同义词/上下位/项目归属）
        └─→ 个性化缓存（style/voice/hotwords/UI，带 TTL 与来源）
        │
        ▼  召回（混合检索 + 图扩展 + 打分）
L2 召回层：候选集 + 来源 + 预算（static 2400 / dynamic 1600 / transcript 2000）
        │
        ▼  注入包装配
L3 注入层：纪要写作包 / 润色包 / 工作台卡片包 / 技能提示包
        │
        ▼
    消费方：会议纪要、实时润色与词典、办公工作台、DSH 知识库适配器、技能运行期 provider
```

**治理横切（所有层共享）**：权限与作用域、敏感度与脱敏、衰减与固化、冲突解决（最新+证据更强者胜，记 diff）、审计与导出。

---

## 5. 召回与注入

| 环节 | 规则 |
|---|---|
| 检索 | FTS5/BM25 关键词 + 术语图扩展（同义词、项目别名）+ 最近使用加权 |
| 打分 | `score = 0.5*相关度 + 0.2*置信度 + 0.2*时效 + 0.1*同项目` |
| 去重 | 同 `kind+title` 取最新 active；被 superseded 的不注入 |
| 预算 | 静态层（人格/偏好）≤2400 字、动态层（术语/项目事实）≤1600、转写层 ≤2000；超预算按 score 截断并记账 |
| 可解释 | 每次注入产出 `trace`：命中的条目 id、来源、字数；`/status` 可查最近一次注入包 |

---

## 6. 个性化缓存统一托管

现在散在 config 与内存里的东西，全部登记为 `kind=preference` 的条目，按 `(user, project, app)` 三元组键：

- 风格包选择（frontApp → stylePackId）与路由结果
- 语音润色偏好（热词权重、润色档位、partial 开关）
- TTS 音色、发言是否自动开麦
- 工作台卡片偏好、常用过滤器
- 会议软件的入会经验（哪个按钮、什么标定）

规则：**TTL + 来源 + 失效条件**（app 版本变化、距上次确认超过 N 天则降权为 candidate，下次使用时要求确认）。

---

## 7. 技能固化（吸收 dsh-skill-creator 的做法）

```
会话轨迹（工具调用序列）
   → 重复检测：同目标/同步骤 ≥3 次且成功
   → 技能候选（intent：goal / steps / tools / inputs / outputs / boundaries）
   → 生成 SKILL.md 草稿（Workflow / Inputs-outputs / Boundaries / Example）
   → skill_validate 校验（frontmatter、kebab-case、正文非空）
   → 用户确认 → 写入 skill 目录 → 注册为运行期 provider（rank 300）
   → 使用计数 + 失败样本 → skill_improve_description 迭代触发描述
```

关键取舍：
- **不自动发布**：候选到 active 必须有人确认（避免把偶然操作固化成规范）。
- **技能带来源**：每条技能记 `evidence`（哪几次会话、哪个项目），过期可回收。
- **与记忆共用索引**：技能也参与召回（"我以前怎么处理这类 PPT 报错"）。

---

## 8. 迁移与实施阶段

| 阶段 | 内容 | 验收 |
|---|---|---|
| P0（1 周） | 条目模型 + 导入器：把 `kb-index`/`dictionary`/`glossary`/`memory.json`/persona 全量导入，**双写**（旧格式继续可读） | 导入条数对账一致；纪要召回结果与旧实现差异 <10%；旧文件仍可回滚 |
| P1（1–2 周） | 统一召回替换纪要/润色里的三处拼块（knowledgeBlock / dictionaryBlock / glossaryBlock） | 同一场会，注入包 trace 可查；纪要术语错漏率下降；p95 注入耗时 <150ms |
| P2（2–3 周） | 技能固化链路（候选→校验→挂载）+ 个性化缓存托管 | 至少产出 2 个真实技能并在后续会话被 `skill` 列出；风格/音色偏好重启后仍生效 |
| P3 | 治理面板（审计、冲突、导出）与 DSH 知识库后端适配 | 能回答"这条偏好从哪来、何时改过、谁改的" |

---

## 9. 风险与不做的事

- **不做**全自动"学习用户一切"：偏好必须确认，技能必须审核；否则错误会长期污染。
- **不做**跨用户共享的默认缓存：个性化按 `user` 隔离，团队共享只走显式标注的条目。
- **不把**原始音频/转写长期塞进索引：只存引用与摘要，原件留在会议目录。
- 已知风险：SQLite/FTS5 在 Windows 下的可用性需探测（不可用时回退 JSON + 内存倒排，性能降级但功能不变）。

---

## 10. 与现有模块的映射

| 现有模块 | 去向 |
|---|---|
| `kb-index.js` / `kb-store.js` | 变成 L2 的一个检索实现（`hybrid` 后端之一）；`buildKnowledgeBlock` 保留签名 |
| `dictionary.js` | `kind=term` 的热词子集（预算与手动词条保留） |
| `minutes-glossary.js` | `kind=term` 的口径子集；`buildGlossaryBlock` 改读中枢 |
| `memory-layers.js` / `memory.js` | L1 的 `episode` + `preference` 投影；warm/cold 退化为 `salience` 衰减参数 |
| `persona*.js` / `soul-card.js` | `kind=preference`(稳定特质) + 注入包静态层 |
| `style-packs.js` | 个性化缓存 + 注入包动态层 |
| （新增）`knowledge-hub.js` | 条目存取、召回、注入包装配、技能注册表 |

---

## 11. 架构图

- **当前版本（v2，含解析/蒸馏与三个闭环）**：[`knowledge-hub-v2.svg`](./knowledge-hub-v2.svg) · [`knowledge-hub-v2.png`](./knowledge-hub-v2.png)
- 简版（v1，只有主链）：[`knowledge-hub.svg`](./knowledge-hub.svg)
- Mermaid 版见本节末尾。

### 11.1 从"用户上传的 PPT"到"他喜欢的风格与技能"

这是 v2 新增的主线，走四步（对应图中 ②③ 与右侧闭环 C）：

| 步骤 | 做什么 | 落成什么条目 |
|---|---|---|
| ① 解析 | 母版/占位符、字体字号、配色主题、版式栅格、图片比例、动画转场；文本/表格/图表 OCR | `artifact`（原件 + 结构树 + 页级截图） |
| ② 风格指纹 | 从 `artifact` 抽配色（主/辅/强调）、字体族与字号阶梯、留白、版式偏好、图文比例 | `preference`（`kind=style-fingerprint`） |
| ③ 聚类成风格包 | 同一项目/团队的多份指纹聚类，冲突项按"使用频率 + 最近确认"取 | `preference`（`kind=style-pack`，版本化） |
| ④ 生成时注入 | 先取风格包，再取同类历史页做 few-shot；用户手改的 diff 回灌指纹 | 更新 ②③ 的条目 |

**判据（避免瞎猜）**：单份 PPT 只产生候选指纹；同一特征在 ≥2 份稿子里重复出现才升为 active 风格包；用户手改（diff）权重最高。

### 11.2 技能自主创建与自主进化

| 环节 | 触发 / 规则 |
|---|---|
| 创建触发 | 同一目标流程成功 ≥3 次；或用户反复手改同一类产出；或显式"把这件事做成技能" |
| 候选内容 | goal、步骤序列、用到的工具、输入输出格式、边界与失败处理 |
| 校验 | frontmatter、kebab-case、正文非空（对齐 `dsh-skill-creator` 的 `skill_validate`） |
| 发布 | **必须人工确认**；挂载为运行期 provider（rank 300），立即可被 `skill` 列出 |
| 进化触发 | 使用遥测：失败率上升、用户手改比例上升、耗时异常；或新场景触发描述不匹配 |
| 改进提案 | 改步骤 / 补边界 / 改 description 提高触发率；同类改动合并成一次提案 |
| 灰度与回滚 | 新旧版本同一任务对照；不达标回滚；版本差异与原因写审计 |

**关键取舍**：风格与技能都能"自己长"，但**发布权在人**。理由：一次错误固化成"规范"的代价，远高于多问一句。

### 11.3 Mermaid（v2 精简版）

```mermaid
flowchart LR
  subgraph IN[输入]
    A1[会议音频/转写]:::i
    A2[会话轨迹]:::i
    A3[上传 PPT/PDF/DOCX]:::i
  end

  subgraph P0[解析与蒸馏]
    P1[格式识别·版面/母版解析·OCR]:::p
    P2[风格指纹: 配色/字体/版式]:::p
    P3[技能候选: 重复流程/手改 diff]:::p
    P4[术语抽取]:::p
  end

  subgraph HUB[L1 条目层]
    H1[(entries + FTS5)]:::h
    H2[[术语图 + 实体卡]]:::h
    H3[[风格库 style-pack]]:::h
    H4[[技能注册表]]:::h
  end

  subgraph REC[召回]
    R1[文本/结构/风格多路 + 融合打分 + 预算]:::r
  end

  subgraph USE[注入与产出]
    U1[纪要包]:::u
    U2[PPT 生成包]:::u
    U3[润色/工作台]:::u
  end

  subgraph LOOP[闭环]
    L1[技能创建: 候选→校验→确认→挂载]:::l
    L2[技能进化: 遥测→归因→提案→灰度→回滚]:::l
    L3[风格蒸馏: 指纹→聚类→注入→diff 回灌]:::l
  end

  A1 --> P1
  A2 --> P3
  A3 --> P1
  P1 --> P2 & P3 & P4
  P2 --> H3
  P3 --> H4
  P4 --> H2
  P1 --> H1
  H1 --> R1
  H2 --> R1
  H3 --> R1
  H4 --> R1
  R1 --> U1 & U2 & U3
  U2 -.手改 diff.-> L3
  U1 & U2 -.遥测.-> L2
  L2 -.提案.-> H4
  L3 -.新指纹.-> H3
  L1 -.候选.-> H4
  classDef i fill:#eef4ff,stroke:#4b7bec
  classDef p fill:#ecfdf5,stroke:#0f766e
  classDef h fill:#eafaf1,stroke:#27ae60
  classDef r fill:#fff7e6,stroke:#f39c12
  classDef u fill:#f3e8ff,stroke:#8e44ad
  classDef l fill:#fff7ed,stroke:#c2410c
```

---

## 12. 能力盘点：已实现 / 部分 / 未实现

配图：[knowledge-hub-v3-status.svg](./knowledge-hub-v3-status.svg) · [knowledge-hub-v3-status.png](./knowledge-hub-v3-status.png)

| 能力 | 状态 | 证据 / 缺口 |
|---|---|---|
| 会议采集 + 双路混音 + 实时转写 | ✔ 已实现 | `session.js` / `audio-mix.js`；线上每天都在用 |
| 四项纪要（人话感、表格规范化、CSV） | ✔ 已实现 | v1.5.26–v1.5.31；真实 49 分钟会议跑通（人话感 100） |
| 纪要全文召回（历史纪要进写作） | ✔ 已实现 | `kb-index.js`，`kb-index.json` 935KB / 29 篇 |
| 热词（纠错 / 润色） | ✔ 已实现 | `dictionary.js` + 热词预算 |
| 名词口径注入 | ◐ 部分 | `minutes-glossary.js` 有抽取/合并/召回；库还很小 |
| 风格包 | ◐ 部分 | `style-packs.js` 内置 12 包 + frontApp 路由；**不能从文档学** |
| 记忆 | ◐ 部分 | `memory.json` 520KB + warm/cold 衰减；**只存不检索** |
| 事件日志 / 纪要历史回滚 | ✔ 已实现 | `journal.js`；`minutes-history-*` |
| 知识库写入 dsh-knowledge | ✔ 已实现 | `knowledge.js` via Host API（单向） |
| 注入预算分层 | ◐ 部分 | `pipeline-layers.js` 有 2400/1600/2000 预算；未统一打分 |
| 文档解析（PPT / PDF / DOCX） | ✘ 未实现 | 仓库内 0 行相关代码（ASR 只处理音频） |
| 风格指纹 / 从 PPT 学风格 | ✘ 未实现 | 无指纹抽取、无聚类 |
| entries 统一条目 + FTS5 + 版本/审计 | ✘ 未实现 | 现在是 n-gram 索引，无条目模型 |
| 多路融合召回（结构 / 向量 / 风格） | ✘ 未实现 | 只有文本一路 |
| 技能自建（SKILL.md / 校验 / 挂载） | ✘ 未实现 | 无 `skill_new` / `skill_validate`；只用 DSH 自带 skills |
| 技能自主进化（遥测 / 灰度 / 回滚） | ✘ 未实现 | 手改 diff 只在文本级自进化模块里做过 |
| 敏感度/脱敏、审计、条目导出 | ✘ 未实现 | 无 |
| 个性化缓存统一托管 | ✘ 未实现 | 散在 config 与各模块内存 |

**实施顺序（按“能立刻验证”排）**

1. 文档解析（PPT/PDF/DOCX）——其他一切的前置
2. 风格指纹与风格包——拿 2–3 份真实 PPT 就能验证
3. entries 统一条目与多路召回
4. 技能自建（候选 → 校验 → 确认 → 挂载）
5. 技能进化（遥测 → 提案 → 灰度 → 回滚）
6. 治理补齐（敏感度、审计、导出）

---

---

## 13. IMA 视角：一个知识底层，三种用法

配图：[ima-architecture.svg](./ima-architecture.svg) · [ima-architecture.png](./ima-architecture.png)

### 13.1 参考实现读到了什么

WeKnora（腾讯开源，v0.9.x）的核心主张是一句话：**"查询资料用 RAG，处理多步任务用 Agent，整理知识用 Wiki，三种能力共享同一知识库。"** 对我们有价值的具体点：

| 能力 | WeKnora 的做法 | 对我们的意义 |
|---|---|---|
| 混合检索 | 向量 + 关键词 + rerank，答案带原文引用与页码 | 我们只有关键词一路，引用无法点回原页 |
| 文档解析 | Office 在 Go 进程内解析（anydoc），覆盖 PDF/Word/图片/Excel/XMind | 我们文档解析是 0 行代码 |
| 分块治理 | 父子分块；分块可编辑、可比对、**可回滚** | 我们无分块概念，改不了、回不去 |
| Wiki | Agent 从原文自治生成互链页面 + 可视化知识图谱 + 版本历史 | 我们无 Wiki、无图谱 |
| Agent | 技能从 ClawHub/SkillHub/Git/ZIP 安装，会话级沙箱（Docker/E2B/Cube），MCP、本机浏览器 | 我们无技能安装、无沙箱 |
| 记忆 | 跨会话长期记忆，**只存用户确认过的**信息/偏好/事实 | 我们存了但不检索，也没有确认流程 |
| 权限 | 多空间 RBAC 四级角色 + 资源归属 + 空间审计日志 | 我们只有单机 config |
| 可观测 | Langfuse 追踪 Agent 步骤、Token、任务流水线；解析有 Span 树 | 我们只有 p50/p95 延迟 |

### 13.2 腾讯 IMA 的两个接口面（我们可先接这一个）

WeKnora 把 IMA 当**数据源**接进来，实现细节在 `internal/datasource/connector/ima`：

| 项 | 事实 |
|---|---|
| Base URL | `https://ima.qq.com` |
| 知识库接口 | `/openapi/wiki/v1` —— 列可读知识库、拉文档 |
| 笔记接口 | `/openapi/note/v1` —— 笔记正文（wiki 只给 `notebook_id`，正文要单独取） |
| 凭据 | 请求头 `ima-openapi-clientid` + `ima-openapi-apikey`（在 ima.qq.com/agent-interface 获取） |
| 响应信封 | `{ code, msg, data }`（部分文档写作 `retcode/errmsg`）；**code≠0 必须当业务错误报给用户** |
| 分页 | 游标分页，必须有 hop 上限：厂商反复返回同一游标时要报错，而不是无限重试 |

**这意味着**：接 IMA 不需要逆向，只要一个只读连接器（列库 → 拉文档/笔记 → 落成 artifact）就能让"外部知识源"进入我们的解析与召回链路。

### 13.3 IMA 架构（图里的七层）

1. **触点**：IMA 客户端/微信、DSH 会话与工具、IM（企微/飞书/Slack）、网站 Widget/MCP、CLI/桌面端
2. **采集**：IMA 知识库同步（wiki/note）、飞书/语雀/Notion、会议音频与转写、网页剪藏/聊天收藏
3. **解析**：格式解析 → 版面与表格还原 → OCR → 页级截图 → 父子分块（可编辑/版本/回滚）
4. **知识与记忆**：文档库、Wiki+图谱、术语/口径、长期记忆、纪要库、事件日志、图片库、空间/RBAC
5. **三种用法**：RAG（带引用）、Agent（技能+沙箱+MCP）、Wiki（结构化整理）
6. **产出**：纪要/待办/决策、问答/写作/汇报、PPT/图表、技能/自动化任务
7. **治理**：多空间 RBAC、数据源与格式、解析运维、模型目录、可观测、记忆确认、部署方式

### 13.4 我们的落点（图中已用颜色标出）

- ✔ 直接复用：会议采集与转写、纪要生成（四项/人话感/CSV）、纪要库检索、事件日志与历史回滚、本地部署、术语/热词基础
- ◐ 需要改造：记忆（存→检索+确认）、术语（两套并一套）、召回（单路→混合+rerank）、风格包（内置→可学）、可观测（加 trace）
- ✘ 必须新建：文档解析与分块、Wiki 与图谱、空间 RBAC 与审计、技能安装/自建/沙箱、IMA/飞书等连接器、图片库与以图搜图

### 13.5 建议的最小闭环（先做这一条）

```
IMA 只读连接器（wiki/v1 + note/v1）
  → 解析（先支持 PDF/DOCX；PPT 随后）
  → 父子分块 + 原文定位（页码/段落锚点）
  → 混合检索（关键词 + 向量）→ 纪要写作时带引用
  → 纪要里能点回 IMA 原文页
```

选它的理由：**只读、可回滚、不碰权限体系**，但一次就验证了三件最关键的事——解析质量、引用可追溯、外部源能否稳定同步。Wiki、Agent 沙箱、RBAC 都排在它后面。

### 13.6 诚实边界

- 上述 WeKnora 能力来自其 README_CN 与 `internal/datasource/connector/ima` 源码阅读，**未在本机跑起 WeKnora 本体**。
- IMA 连接器未实测（缺 clientid/apikey），字段与信封按源码注释记录；真正接通前需要用真实 token 验证一次 `get_addable_knowledge_base_list`。
- 我们的 IMA 图是**目标形态**，不是现状——现状见第 12 节的能力盘点。
