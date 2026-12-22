from utils.text_metrics import count_added_words, count_words


def test_count_added_words_uses_editor_word_units_for_cjk_and_latin() -> None:
    assert count_added_words("", "远方邮局") == count_words("远方邮局") == 4
    assert count_added_words("你好 world", "你好新 world") == 1


def test_count_added_words_counts_replacements_and_ignores_deletions() -> None:
    assert count_added_words("one two", "one three") == 1
    assert count_added_words("你好世界", "你好") == 0
    assert count_added_words("unchanged", "unchanged") == 0
