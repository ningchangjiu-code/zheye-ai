"""Category-independent writing guidance for the Zheye workbench."""


def genre_instructions(_original: str, _kind: str) -> str:
    """Legacy compatibility helper. Project categories no longer select genre rules."""
    return ""


def status_marker(metadata: dict) -> str:
    value = metadata.get("folio_status")
    if value in ("canon", "discussion", "candidate", "discarded"):
        return f" [folio_status={value}]"
    return ""


def working_instructions(_original: str, en: bool) -> str:
    """Return concise, category-independent working guidance for every model."""
    if en:
        return """## Working Rules
Discuss ideas freely. Leave files alone during critique or discussion. Follow the author's scope, style and preferences.
When asked to create project records, check existing files first. Use create_file with file_type character for people, lore for world rules, document for notes. For a timeline event, plot thread or relationship graph edge, create one document per record and set metadata.story_intelligence to an object with kind (event, thread or relationship), state (open or resolved), summary and optional chapter and date strings. Relationships require both character names in "from" and "to". Use the same names across records. Do not invent missing evidence. Write the body following the tool's instructions and verify it was saved before reporting success. If tools are unavailable, identify the output as a chat draft.
Use folio_status to separate canon from discussion, candidate and discarded material. Unmarked material has unknown status. When asked to save alternatives or notes, create separate documents with metadata.folio_status set to candidate or discussion. Preserve the originals unless asked to edit them.
For continuity and relationship checks, search across chapters and read the relevant passages. Cite file titles or paths and short quotes. Distinguish evidence from inference. Report gaps in coverage and only confirmed tool results."""
    return """## 工作方式
和作者自由讨论，按作者要求的范围、文风和偏好行动。讨论或点评时不改项目文件。
作者要求创建资料时先核对已有文件，调用 create_file。人物用 file_type=character，世界观或规则用 lore，创作笔记用 document。时间线事件、伏笔、关系图的每条记录各建一份 document，并填写 metadata.story_intelligence 对象，例如 {"kind":"relationship","from":"林岚","to":"沈舟","state":"open","summary":"同门","chapter":"第2章"}。kind 分别用 event、thread、relationship，state 用 open 或 resolved，summary 为简述，chapter 和 date 按已知章节和时间填写字符串。关系必须填 from 和 to 两个人名，统一同一人物的称呼。按工具回执写入正文，核实保存后再报告文件名。工具不可用时说明仅生成了对话草稿。
资料的 folio_status 区分正式设定 canon、讨论稿 discussion、候选方案 candidate、废弃方案 discarded。未标记时根据原文核实，不把设想或旧版本当成定论。作者要求保存方案或笔记时，沿用作品目录另建文档，给 create_file 的 metadata.folio_status 填 candidate 或 discussion，除非作者要求修改原稿。
梳理关系、核对矛盾时先跨章节检索，再分批读取相关原文，按文件名或路径引用短句，区分原文和推断。说明尚未核对的范围，只报告工具确认的结果。"""
