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

- 图文件：[`knowledge-hub.svg`](./knowledge-hub.svg)（可直接打开/嵌文档）
- Mermaid 版（便于在支持 Mermaid 的界面渲染）：

```mermaid
flowchart TB
  subgraph SRC[输入源]
    M[会议音频/转写]:::s
    C[DSH 会话轨迹]:::s
    F[文件导入]:::s
    U[UI 操作/偏好]:::s
  end

  subgraph L0[L0 事件层 · append-only]
    J[journal / events.jsonl]:::l0
  end

  subgraph L1[L1 条目层 · 唯一来源]
    E[(entries + FTS5 + 版本 + 审计)]:::l1
    G[[术语图]]:::l1
    K[[技能注册表 SKILL.md]]:::l1
    P[[个性化缓存 (user,project,app)]]:::l1
  end

  subgraph L2[L2 召回层 · 打分与预算]
    R[混合检索 + 图扩展 + 预算截断]:::l2
  end

  subgraph L3[L3 注入层]
    B1[纪要写作包]:::l3
    B2[润色/术语包]:::l3
    B3[工作台卡片包]:::l3
    B4[技能提示包]:::l3
  end

  subgraph GOV[治理横切]
    A[权限/作用域]:::g
    B[敏感度/脱敏]:::g
    C2[衰减/固化]:::g
    D[冲突/审计/导出]:::g
  end

  M --> J
  C --> J
  F --> J
  U --> P
  J --> E
  E --> G
  E --> K
  E --> P
  E --> R
  G --> R
  K --> R
  P --> R
  R --> B1 & B2 & B3 & B4
  B1 --> OUT1[会议纪要 / minutes.csv]:::o
  B2 --> OUT2[语音输入润色 / 热词]:::o
  B3 --> OUT3[办公工作台]:::o
  B4 --> OUT4[skill 运行时]:::o
  GOV -.-> L1
  GOV -.-> L2
  classDef s fill:#eef4ff,stroke:#4b7bec,color:#123
  classDef l0 fill:#f6f7fb,stroke:#8a94a6,color:#111
  classDef l1 fill:#eafaf1,stroke:#27ae60,color:#0b3
  classDef l2 fill:#fff7e6,stroke:#f39c12,color:#7a4b00
  classDef l3 fill:#f3e8ff,stroke:#8e44ad,color:#3b0a5c
  classDef g fill:#fdecea,stroke:#c0392b,color:#5a1410
  classDef o fill:#e8f6f3,stroke:#16a085,color:#053
```
