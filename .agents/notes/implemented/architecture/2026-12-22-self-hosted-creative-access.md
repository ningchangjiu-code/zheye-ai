# Self-hosted creative access without product quotas

## Problem

The inherited subscription system can block self-hosted authors from creating projects, sending AI requests, keeping file history, and using material tools. A per-day internal model-cost budget can also stop ordinary self-hosted model calls even when the upstream service accepts them. Account-owned model connections are encrypted and used as defaults, but authors cannot discover endpoint models or select a different model for one chat turn.

## Decision

Self-hosted operation treats creative capabilities as unlimited unless `CREATIVE_MODE_UNLIMITED=false` is explicitly set for a legacy deployment. Unlimited accounts do not claim the shared free-account AI network allowance. The internal model-cost budget does not block ordinary creative calls in this mode, while actual provider errors and limits, request size and concurrency controls, authentication, version concurrency, and material processing safety bounds remain active. Existing quota, subscription, usage, and billing rows are retained for compatibility and reporting.

An authenticated user can query the model IDs available at an OpenAI-compatible endpoint without storing a newly supplied key. The endpoint uses the supplied key or the user's existing encrypted key. Chat may select a model ID for one request while using the saved account endpoint and credential. The saved model remains the default. Credential validation and network errors return sanitized messages.

模型设置中的服务商名称可选，留空时前端提交接口主机名，超过字段长度时使用 `openai-compatible`。获取列表后展示可切换手动输入的下拉框，保留原有模型 ID 并提示未列出的值。修改地址或密钥会清除旧列表。获取列表和保存连接均不代表已完成推理。

模型草稿只保存在当前面板内存。关闭设置或切换标签时确认是否丢弃未保存的更改，刷新时使用浏览器的离开提醒。保存失败保留输入，保存成功后清空密钥输入框。

## Alternatives considered

- Keep the existing quotas and mark every account as paid. This preserves the existing entitlement tree, but continues to represent private creative use as a paid plan and leaves plan records in the control path.
- Delete subscription and usage schema. This would remove historical billing concepts, but could destroy existing account history and migration compatibility. Keep the data and remove its ability to block self-hosted creative work.
- Run a generated chat completion as the connection test. This verifies inference, but spends provider tokens for every check. Use the authenticated models endpoint and retain manual model-ID entry for providers that do not implement model listing.

## Consequences

Self-hosted installations are usable without configuring a plan or free-tier switch. Deployments can explicitly restore the old plan enforcement during transition. Users can select listed or manually entered model IDs. Providers may reject model-list requests despite supporting inference, in which case the model can still be entered manually and the next real chat remains the definitive inference check.
