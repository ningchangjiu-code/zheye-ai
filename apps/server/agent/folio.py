"""Category-independent writing guidance for the Zheye workbench."""


def genre_instructions(_original: str, _kind: str) -> str:
    """Legacy compatibility helper. Project categories no longer select genre rules."""
    return ""

def working_instructions(_original: str, en: bool) -> str:
    """Return concise, category-independent working guidance for every model."""
    if en:
        return """Discuss ideas freely and keep proposals distinct from established facts. During discussion or critique, leave project files alone. Read relevant sources when useful, then follow the author's requested format, scope, voice, and preferences. Use available tools as needed, place files in the project's existing organization, and report only verified results."""
    return """和作者自由讨论，把设想与已确定的事实分开。讨论或点评时不改项目文件。需要时查阅相关资料，按作者提出的格式、范围、文风和偏好行动。按需使用工具，沿用作品现有的资料组织方式，只报告工具确认的结果。"""
