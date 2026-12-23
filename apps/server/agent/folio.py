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
Use folio_status to separate canon from discussion, candidate and discarded material. Unmarked material has unknown status. When asked to save alternatives or notes, create separate documents with metadata.folio_status set to candidate or discussion. Preserve the originals unless asked to edit them.
For continuity and relationship checks, search across chapters and read the relevant passages. Cite file titles or paths and short quotes. Distinguish evidence from inference. Report gaps in coverage and only confirmed tool results."""
    return """## 工作方式
和作者自由讨论，按作者要求的范围、文风和偏好行动。讨论或点评时不改项目文件。
资料的 folio_status 区分正式设定 canon、讨论稿 discussion、候选方案 candidate、废弃方案 discarded。未标记时根据原文核实，不把设想或旧版本当成定论。作者要求保存方案或笔记时，沿用作品目录另建文档，给 create_file 的 metadata.folio_status 填 candidate 或 discussion，除非作者要求修改原稿。
梳理关系、核对矛盾时先跨章节检索，再分批读取相关原文，按文件名或路径引用短句，区分原文和推断。说明尚未核对的范围，只报告工具确认的结果。"""
