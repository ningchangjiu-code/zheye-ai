"""Read bounded local uploads into immutable text documents and image bytes."""

import contextlib
import io
import re
import stat
import subprocess
import zipfile
from dataclasses import dataclass
from pathlib import PurePosixPath
from xml.etree import ElementTree

MAX_UPLOAD_BYTES = 20 * 1024 * 1024
MAX_ARCHIVE_BYTES = 32 * 1024 * 1024
MAX_DOCUMENTS = 150
MAX_TEXT_CHARS = 10_000_000
MAX_IMAGES = 8
MAX_IMAGE_BYTES = 12 * 1024 * 1024
TEXT_TYPES = {".txt", ".md", ".markdown", ".json", ".csv", ".log", ".yaml", ".yml"}
IMAGE_TYPES = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
DOC_TYPES = TEXT_TYPES | IMAGE_TYPES | {".doc", ".docx", ".pdf"}


@dataclass
class Document:
    path: str
    content: str = ""
    image: bytes | None = None
    mime_type: str | None = None


def decode_text(payload: bytes) -> str:
    for codec in ("utf-8-sig", "utf-16", "gb18030"):
        if codec == "utf-16" and not payload.startswith((b"\xff\xfe", b"\xfe\xff")):
            continue
        try:
            return payload.decode(codec)
        except UnicodeDecodeError:
            continue
    raise ValueError("文本编码无法识别，请转换为 UTF-8 后重试。")


def _word(payload: bytes) -> str:
    try:
        with zipfile.ZipFile(io.BytesIO(payload)) as doc:
            if doc.getinfo("word/document.xml").file_size > MAX_ARCHIVE_BYTES:
                raise ValueError("Word 文档正文过大。")
            xml = doc.read("word/document.xml")
        if b"<!DOCTYPE" in xml or b"<!ENTITY" in xml:
            raise ValueError("无法读取带有自定义实体的 Word 文件。")
        root = ElementTree.fromstring(xml)
    except (KeyError, ElementTree.ParseError, zipfile.BadZipFile, RuntimeError, OSError) as exc:
        raise ValueError("Word 文档损坏或已加密。") from exc
    return "\n".join(
        "".join(part.text or "" for part in paragraph.iterfind(".//{*}t"))
        for paragraph in root.findall(".//{*}p")
    )


def _legacy_word(payload: bytes) -> str:
    try:
        result = subprocess.run(
            ["antiword", "-m", "UTF-8.txt", "-"],
            input=payload,
            capture_output=True,
            check=True,
            timeout=15,
        )
    except (OSError, subprocess.SubprocessError) as exc:
        raise ValueError("无法提取旧版 Word 正文，请另存为 .docx 后上传。") from exc
    return result.stdout.decode("utf-8", errors="replace")


def _pdf(payload: bytes) -> str:
    from pypdf import PdfReader

    try:
        reader = PdfReader(io.BytesIO(payload))
        if reader.is_encrypted:
            raise ValueError("请先解除 PDF 密码。")
        if len(reader.pages) > 500:
            raise ValueError("PDF 超过 500 页，请拆分上传。")
        pages = []
        total = 0
        for page in reader.pages:
            text = page.extract_text() or ""
            total += len(text)
            if total > MAX_TEXT_CHARS:
                raise ValueError("PDF 正文超过 1000 万字符。")
            pages.append(text)
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError("PDF 损坏或版式无法解析。") from exc
    if not any(text.strip() for text in pages):
        raise ValueError("PDF 没有可提取的文字。扫描件请转成图片或先进行 OCR。")
    return "\n\n".join(f"[第 {i} 页]\n{text}" for i, text in enumerate(pages, 1))


def _document(path: str, payload: bytes) -> Document:
    suffix = PurePosixPath(path).suffix.lower()
    if suffix in IMAGE_TYPES:
        from PIL import Image

        try:
            with Image.open(io.BytesIO(payload), formats=["JPEG", "PNG", "GIF", "WEBP"]) as image:
                if image.width * image.height > 32_000_000 or getattr(image, "is_animated", False):
                    raise ValueError("请上传 3200 万像素以内的静态图片。")
                mime_type = Image.MIME[image.format]
                image.load()
        except (KeyError, OSError, Image.DecompressionBombError) as exc:
            raise ValueError("图片已损坏或格式无法识别。") from exc
        return Document(path, image=payload, mime_type=mime_type)
    readers = {".pdf": _pdf, ".docx": _word, ".doc": _legacy_word}
    if suffix not in DOC_TYPES:
        raise ValueError("不支持此格式。请上传图片、Word、PDF、文本或 ZIP。")
    content = readers.get(suffix, decode_text)(payload)
    if "\0" in content or not content.strip():
        raise ValueError("文件为空或包含无法识别的二进制数据。")
    return Document(path, content)


def _archive(payload: bytes, skipped: list[str]):
    try:
        with zipfile.ZipFile(io.BytesIO(payload)) as archive:
            entries = archive.infolist()
            if len(entries) > 500 or sum(i.file_size for i in entries) > MAX_ARCHIVE_BYTES:
                raise ValueError("ZIP 超过 500 个条目或解压后超过 32 MB。")
            seen = set()
            for info in entries:
                name = info.filename
                if not info.flag_bits & 0x800 and not name.isascii():
                    with contextlib.suppress(UnicodeError):
                        name = name.encode("cp437").decode("gb18030")
                if info.is_dir():
                    continue
                if (
                    stat.S_ISLNK(info.external_attr >> 16)
                    or re.match(r"^[a-zA-Z]:", name)
                    or any(part in {"", "..", "."} for part in name.split("/"))
                    or "\\" in info.orig_filename or "\0" in info.orig_filename or len(name) > 512
                    or name in seen
                ):
                    raise ValueError("ZIP 包含不安全、重复或过长的文件路径。")
                seen.add(name)
                if name.startswith("__MACOSX/") or PurePosixPath(name).suffix.lower() not in DOC_TYPES:
                    skipped.append(name)
                    continue
                try:
                    yield _document(name, archive.read(info))
                except ValueError as exc:
                    skipped.append(f"{name} · {exc}")
    except (zipfile.BadZipFile, EOFError, OSError, RuntimeError, NotImplementedError) as exc:
        raise ValueError("ZIP 损坏、加密或使用了不支持的压缩方式。") from exc


def parse_upload(filename: str, payload: bytes) -> tuple[list[Document], list[str]]:
    if not payload or len(payload) > MAX_UPLOAD_BYTES:
        raise ValueError("文件为空或超过 20 MB。")
    if not filename or len(filename) > 255 or any(c in filename for c in ("\0", "/", "\\")):
        raise ValueError("文件名无效。")
    skipped: list[str] = []
    items = _archive(payload, skipped) if filename.lower().endswith(".zip") else [_document(filename, payload)]
    documents = []
    chars = image_count = image_bytes = 0
    for item in items:
        documents.append(item)
        chars += len(item.content)
        image_count += int(bool(item.image))
        image_bytes += len(item.image or b"")
        if len(documents) > MAX_DOCUMENTS or chars > MAX_TEXT_CHARS:
            raise ValueError("解压后超过 150 份文件或 1000 万字符，请拆分上传。")
        if image_count > MAX_IMAGES or image_bytes > MAX_IMAGE_BYTES:
            raise ValueError("每次最多上传 8 张静态图片，图片合计不超过 12 MB。")
    if not documents:
        raise ValueError("ZIP 中没有可读取的文件。" + (skipped[0] if skipped else ""))
    return documents, skipped
