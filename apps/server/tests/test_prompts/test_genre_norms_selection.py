"""题材规范按项目类型选择，接在 DB 配置之后；不比对规范全文。"""

import pytest

from agent import prompts
from core.error_handler import APIException

FOLDER_IDS = {
    "lore": "lore-id",
    "character": "character-id",
    "outline": "outline-id",
    "draft": "draft-id",
    "script": "script-id",
    "material": "material-id",
}


def _config(role: str) -> dict:
    return {
        "role_definition": role,
        "capabilities": "",
        "directory_structure": "",
        "content_structure": "",
        "file_types": "",
        "writing_guidelines": f"{role} guidelines",
        "include_dialogue_guidelines": False,
    }


@pytest.fixture
def db_configs(monkeypatch):
    configs = {t: _config(f"DB {t}") for t in ("novel", "short", "screenplay")}
    monkeypatch.setattr(prompts, "_load_db_configs", lambda: configs)
    return configs


@pytest.mark.parametrize("project_type", ["novel", "short", "screenplay"])
def test_project_category_does_not_select_category_specific_instructions(db_configs, project_type):
    rendered = prompts.get_prompt_for_project_type(project_type, "project-1", FOLDER_IDS)

    assert "作者的 AI 创作伙伴" in rendered
    assert "作品类型与文件夹名称只是组织资料的信息" in rendered
    assert not any(norms in rendered for norms in prompts.GENRE_NORMS.values())
    assert not any(config["role_definition"] in rendered for config in db_configs.values())
    assert "## 当前项目 ID: project-1" in rendered


def test_unlisted_type_uses_the_same_category_independent_prompt(db_configs):
    db_configs["custom"] = _config("DB custom")
    rendered = prompts.get_prompt_for_project_type("custom", "project-1", FOLDER_IDS)

    assert "作者的 AI 创作伙伴" in rendered
    assert prompts.get_genre_norms("custom") == ""
    assert not any(norms in rendered for norms in prompts.GENRE_NORMS.values())


@pytest.mark.parametrize("project_type", ["novel", "short", "screenplay"])
def test_missing_db_config_still_raises_503_before_norms(monkeypatch, project_type):
    monkeypatch.setattr(prompts, "_load_db_configs", lambda: {})

    with pytest.raises(APIException) as excinfo:
        prompts.get_prompt_for_project_type(project_type, "project-1", FOLDER_IDS)

    assert excinfo.value.status_code == 503
