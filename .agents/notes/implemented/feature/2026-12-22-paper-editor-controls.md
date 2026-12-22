## Problem

折页编辑区沿用通用文本编辑界面，缺少可记忆的稿纸排版设置、浮动编辑工具、选区 AI 操作和正文外批注入口。

## Decision

保留 SimpleEditor 的 textarea、保存/版本/冲突状态机和原始 Markdown 正文，在其周围加入主题化稿纸、项目级本地排版设置、编辑器工具栏与选择操作。选区改写/扩写/询问通过 ChatPanel 现有 AgentRequest/SSE 通道处理；批注与高亮以独立、键级的 file metadata 记录，不更改正文版本。提供正文即时事件供同页阅读视图同步。

## Alternatives considered

- 重写为 contenteditable 或引入富文本编辑器，可以实现段落节点级格式，但会替换承担版本冲突、草稿恢复和 AI 流式写入保护的 textarea 状态机，且增加新依赖。
- 把批注序列化进 Markdown 正文，容易随用户编辑错位，也会不必要地增加正文版本。
- 仅用本地模拟 AI 结果可以快速做出选区操作，但不会复用真实 Agent 计费和 SSE。

## Consequences

作者可以自行调整纸张、字体与版心，每本作品分别记住设置。批注和高亮写入文件 metadata，不创建正文历史版本；每条记录独立键存放以减少并发覆盖。Ask/改写/扩写仍会经过真实聊天和模型配额。
