## Problem

聊天中的明确资料引用只能附加单个文件，无法把一个自定义目录作为上下文范围。作者也无法从已读资料列表直接回到作品原文。

## Decision

在消息输入框中通过 `@` 搜索作品树中的文件和目录，并复用现有 `attached_file_ids` 请求字段。服务端校验所选条目属于当前作品且仍有效；当选中目录时，只读取其当前有效子孙文件，目录本身不伪装成作品内容。目录内容仍进入现有 token 预算。每轮返回的上下文引用行允许作者打开对应原文件。

## Alternatives considered

- Attach only the directory record. It requires no server behavior change, but the folder has no story text and would not give the model the requested contents.
- Expand every descendant to real file context. It uses existing file authorization and context budget, and keeps the selected scope meaningful. Large directories may consume more of the context budget, so the existing budget selection remains responsible for deciding which content fits.

## Consequences

Existing callers that attach individual files keep the same behavior. A folder mention may include fewer descendants in the final prompt when the project context budget is exceeded; only file items actually selected by the assembler appear in the read-context list. Each listed file can be opened in the workspace.
