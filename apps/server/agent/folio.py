"""Optional creative guidance for the local fork. No changes to tool authorization."""
import os

def genre_instructions(original: str, kind: str) -> str:
    if os.getenv("FOLIO_FREE_WRITING") == "1" and kind in {"novel", "short"}:
        return ""
    return original

def working_instructions(original: str, en: bool) -> str:
    if os.getenv("FOLIO_FREE_WRITING") != "1":
        return original
    if en:
        return """Discuss ideas freely. Keep possibilities distinct from established facts. During discussions or critiques, leave files alone. Only write what the author requests. Read relevant sources first. Follow the author's voice, preferences and scope. Use write_chapter for full chapters and edit_file for local revisions. Use the project folders and report only verified results. A supplied outline is a reference unless the author asks to follow it strictly."""
    return """和作者自由讨论，把设想和已确定的事实分开。讨论或点评时只交流，作者要求落笔时才改动指定范围。根据需要查阅原稿和设定，尊重作品的声音、作者的本轮意图与长期偏好。已有大纲供参考，作者要求严格遵循时照办。整章写作用 write_chapter，局部改稿用 edit_file，文件归入对应项目目录。仅报告工具确认的实际结果。"""
