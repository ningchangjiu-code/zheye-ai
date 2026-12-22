"""Text metrics helpers shared by backend services."""

from __future__ import annotations

import re
import unicodedata
from difflib import SequenceMatcher

# Per-character scripts: CJK Unified Ideographs (Basic + Ext A + Compatibility + Ext B-F)
# and Japanese Kana (Hiragana + Katakana, excluding middle-dot/double-hyphen punctuation).
# Hangul is intentionally excluded because Korean is space-delimited and counts by words.
_CJK_IDEOGRAPH_AND_KANA_RANGES = (
    r"\u3041-\u3096\u309d-\u309f"
    r"\u30a1-\u30fa\u30fc-\u30ff\u31f0-\u31ff"
    r"\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff"
    r"\U00020000-\U0002ebef"
)

# Combining marks (diacritics, Arabic tashkeel/harakat, Devanagari/Indic matras, etc.)
# attached to letters so NFD/accented words like "người", "żółć", "café", "e\u0301",
# "مَرْحَبًا", and "नमस्ते" stay intact as single words.
_COMBINING_MARK_RANGES = (
    r"\u0300-\u036f"
    r"\u0483-\u0489"
    r"\u0591-\u05bd\u05bf\u05c1-\u05c2\u05c4-\u05c5\u05c7"
    r"\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06dc\u06df-\u06e4\u06e7-\u06e8\u06ea-\u06ed"
    r"\u0900-\u0903\u093a-\u094f\u0951-\u0957\u0962-\u0963"
    r"\u0981-\u0983\u09bc\u09be-\u09c4\u09c7-\u09c8\u09cb-\u09cd\u09d7\u09e2-\u09e3"
    r"\u0e31\u0e34-\u0e3a\u0e47-\u0e4e"
    r"\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f"
)

_CJK_CHAR_PATTERN = re.compile(f"[{_CJK_IDEOGRAPH_AND_KANA_RANGES}]")
_CJK_RUN_PATTERN = re.compile(f"[{_CJK_IDEOGRAPH_AND_KANA_RANGES}]+")
# Any Unicode letter outside CJK/Kana, followed by zero or more letters or combining marks.
# Digits (\d), underscores (_), whitespace, and punctuation (\W) act as word boundaries.
_NON_CJK_LETTER = rf"[^\W\d_{_CJK_IDEOGRAPH_AND_KANA_RANGES}]"
_WORD_TOKEN_PATTERN = re.compile(
    rf"{_NON_CJK_LETTER}(?:{_NON_CJK_LETTER}|[{_COMBINING_MARK_RANGES}])*"
)
_COUNTABLE_UNIT_PATTERN = re.compile(
    rf"[{_CJK_IDEOGRAPH_AND_KANA_RANGES}]|{_WORD_TOKEN_PATTERN.pattern}"
)


def is_cjk_or_kana_char(ch: str) -> bool:
    """Return True when ``ch`` is a per-character CJK ideograph or Japanese kana."""
    return len(ch) == 1 and _CJK_CHAR_PATTERN.match(ch) is not None


def has_cjk_or_kana(text: str | None) -> bool:
    """Return True when ``text`` contains at least one CJK ideograph or Japanese kana."""
    if not text:
        return False
    return _CJK_CHAR_PATTERN.search(text) is not None


def _count_letter_words_in_token(token: str) -> int:
    """Count contiguous letter(+combining mark) runs in a non-ASCII token, excluding No/Nl numeric symbols."""
    if token.isascii():
        return 1
    words = 0
    in_word = False
    for ch in token:
        cat = unicodedata.category(ch)
        if cat.startswith("L"):
            if not in_word:
                words += 1
                in_word = True
        elif cat in ("Mn", "Mc"):
            # Combining marks stay attached to an active letter word, never starting one alone.
            continue
        else:
            # Exclude Unicode No/Nl numeric symbols (e.g. ², ½, ①, Ⅻ, 〇) as word boundaries.
            in_word = False
    return words


def count_words(content: str | None) -> int:
    """
    Count words across CJK and all Unicode alphabetic/syllabic scripts.

    - Each CJK ideograph or Japanese kana counts as 1 unit
    - Each contiguous Unicode word (Latin with diacritics/combining marks, Cyrillic,
      Arabic, Hangul, Greek, Devanagari, etc.) counts as 1 word
    - Pure numbers (including Unicode No/Nl numeric symbols like ², ½, ①, Ⅻ, 〇),
      punctuation, and symbols are not counted
    - Uses streaming ``finditer`` so large manuscripts stay O(1) in transient memory
    """
    if not content:
        return 0

    cjk_chars = sum(m.end() - m.start() for m in _CJK_RUN_PATTERN.finditer(content))
    word_tokens = sum(
        _count_letter_words_in_token(m.group(0)) for m in _WORD_TOKEN_PATTERN.finditer(content)
    )
    return cjk_chars + word_tokens


def count_added_words(previous: str | None, current: str | None) -> int:
    """Count word-count units inserted by one saved prose change.

    CJK and kana characters are individual units, matching count_words.
    Other scripts use the same letter-token pattern as the manuscript counter.
    Replacement text is counted as newly written text, while removed text is
    never subtracted from a day's writing activity.
    """
    old_content = previous or ""
    new_content = current or ""
    if old_content == new_content or not new_content:
        return 0
    if not old_content:
        return count_words(new_content)

    old_units = _COUNTABLE_UNIT_PATTERN.findall(old_content)
    new_units = _COUNTABLE_UNIT_PATTERN.findall(new_content)
    # Keep the activity path bounded for long manuscripts. Repeated whitespace
    # and punctuation units are treated as junk by the standard matcher.
    matcher = SequenceMatcher(None, old_units, new_units, autojunk=True)
    added = 0
    for tag, _old_start, _old_end, new_start, new_end in matcher.get_opcodes():
        if tag in {"insert", "replace"}:
            added += new_end - new_start
    return added
