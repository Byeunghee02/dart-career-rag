"""DART 공시 원문(XML) → 섹션·표 단위 chunk 분할.

기획서 ① 문서 수집·전처리:
- 섹션(SECTION-n / TITLE) 경로를 유지한다.
- 본문은 문단 경계에서 약 500 token 단위로 나눈다. 형태소 분석기 없이 글자 수로 근사한다
  (한국어 공시 문장은 대략 1.4자 ≈ 1 token 으로 보고 TEXT_CHUNK_CHARS = 700).
- 표는 별도 chunk 로 분리하고, TABLE_MAX_ROWS(20)행이 넘으면 행 묶음으로 나누되 묶음마다 머리행을 반복한다.
  행이 아주 긴 표는 TABLE_MAX_CHARS 를 넘지 않도록 20행보다 일찍 나눈다.
- 모든 chunk 맨 위에 "[기업명 보고서명] 섹션 경로" 한 줄과 표 제목(직전의 짧은 문단)을 붙인다.

DART XML 은 종종 엄격한 XML 이 아니므로(이스케이프되지 않은 & 등) 표준 라이브러리의
관대한 html.parser 로 읽는다. 외부 패키지가 없어 Lambda 에 그대로 올라간다.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from html.parser import HTMLParser

TEXT_CHUNK_CHARS = 700
TABLE_MAX_ROWS = 20
TABLE_MAX_CHARS = 2000
MAX_CELL_CHARS = 200

_SECTION_RE = re.compile(r"^section-(\d+)$")
# 재무제표 주석(회계 주석)은 분량이 본문 전체의 3~4배이고 취업 준비생 질문과 거리가 멀어 수집하지 않는다.
# 요약재무정보·재무제표 본표는 그대로 둔다. (docs/plan-alignment.md 2026-12-02)
_NOTES_RE = re.compile(r"재무제표\s*주석")
_CELL_TAGS = {"td", "th", "te", "tu"}
# LIBRARY 는 건너뛰지 않는다: DART 는 「II. 사업의 내용」·연결재무제표 등을 <LIBRARY> 로 감싸 넣는다.
_SKIP_TAGS = {"colgroup", "col", "image", "img", "pgbrk"}
_WS_RE = re.compile(r"\s+")


def clean(text: str) -> str:
    return _WS_RE.sub(" ", text.replace(" ", " ")).strip()


@dataclass
class Block:
    kind: str  # "text" | "table"
    path: tuple[str, ...]
    text: str = ""
    header: list[list[str]] = field(default_factory=list)
    rows: list[list[str]] = field(default_factory=list)


class _DartHTMLParser(HTMLParser):
    """DART XML 을 Block 목록으로 바꾼다. 태그 이름은 html.parser 가 소문자로 바꿔 준다."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.blocks: list[Block] = []
        self.sections: list[tuple[int, str]] = []  # (level, title)
        self._in_title = False
        self._title_buf: list[str] = []
        self._text_buf: list[str] = []
        self._skip_depth = 0
        self._notes_level: int | None = None  # 재무제표 주석 섹션 안이면 그 섹션 level
        # 표 상태 (중첩 표는 바깥 표의 셀 텍스트로 흡수)
        self._table_depth = 0
        self._in_thead = False
        self._row: list[str] | None = None
        self._row_is_header = True
        self._cell: list[str] | None = None
        self._header: list[list[str]] = []
        self._rows: list[list[str]] = []

    # ---- 경로 ----
    def path(self) -> tuple[str, ...]:
        return tuple(t for _, t in self.sections if t)

    def _pop_sections(self, level: int):
        while self.sections and self.sections[-1][0] >= level:
            popped, _ = self.sections.pop()
            if self._notes_level is not None and popped <= self._notes_level:
                self._notes_level = None

    # ---- 본문 문단 ----
    def _flush_text(self):
        text = clean("".join(self._text_buf))
        self._text_buf = []
        if text and self.sections and self._notes_level is None:
            self.blocks.append(Block("text", self.path(), text=text))

    def handle_starttag(self, tag, attrs):
        if tag in _SKIP_TAGS:
            if tag == "colgroup":
                self._skip_depth += 1
            return
        m = _SECTION_RE.match(tag)
        if m:
            self._flush_text()
            level = int(m.group(1))
            self._pop_sections(level)
            self.sections.append((level, ""))
            return
        if tag == "title" and self.sections and self._table_depth == 0:
            self._flush_text()
            self._in_title = True
            self._title_buf = []
            return
        if tag == "table":
            if self._table_depth == 0:
                self._flush_text()
                self._header, self._rows = [], []
            self._table_depth += 1
            return
        if tag in {"p", "br"} and self._table_depth and self._cell is not None:
            self._cell.append(" ")
            return
        if self._table_depth == 1:
            if tag == "thead":
                self._in_thead = True
            elif tag == "tr":
                self._row, self._row_is_header = [], True
            elif tag in _CELL_TAGS and self._row is not None:
                self._cell = []
                if tag != "th":
                    self._row_is_header = False
            return
        if tag in {"p", "br"} and self._table_depth == 0:
            self._text_buf.append("\n")

    def handle_endtag(self, tag):
        if tag == "colgroup":
            self._skip_depth = max(0, self._skip_depth - 1)
            return
        m = _SECTION_RE.match(tag)
        if m:
            self._flush_text()
            self._pop_sections(int(m.group(1)))
            return
        if tag == "title" and self._in_title:
            self._in_title = False
            title = clean("".join(self._title_buf))
            if self.sections:
                level, old = self.sections[-1]
                if not old and _NOTES_RE.search(title) and self._notes_level is None:
                    self._notes_level = level
                self.sections[-1] = (level, title)
            return
        if tag == "table" and self._table_depth:
            self._table_depth -= 1
            if self._table_depth == 0:
                self._close_table()
            return
        if self._table_depth == 1:
            if tag == "thead":
                self._in_thead = False
            elif tag in _CELL_TAGS and self._cell is not None and self._row is not None:
                self._row.append(clean("".join(self._cell))[:MAX_CELL_CHARS])
                self._cell = None
            elif tag == "tr" and self._row is not None:
                if any(self._row):
                    is_header = self._in_thead or (self._row_is_header and not self._rows)
                    (self._header if is_header else self._rows).append(self._row)
                self._row = None
            return
        if tag == "p" and self._table_depth == 0:
            self._flush_text()

    def handle_data(self, data):
        if self._skip_depth:
            return
        if self._in_title:
            self._title_buf.append(data)
        elif self._table_depth:
            if self._cell is not None:
                self._cell.append(data)
        elif self.sections:
            self._text_buf.append(data)

    def _close_table(self):
        header, rows = self._header, self._rows
        if not header and len(rows) > 2:
            header, rows = rows[:1], rows[1:]
        if (header or rows) and self._notes_level is None:
            self.blocks.append(Block("table", self.path(), header=header, rows=rows))

    def close(self):
        super().close()
        self._flush_text()


def parse_blocks(xml_text: str) -> list[Block]:
    parser = _DartHTMLParser()
    parser.feed(xml_text)
    parser.close()
    return parser.blocks


def _row_text(row: list[str]) -> str:
    return " | ".join(c for c in row)


def _split_long(text: str, limit: int) -> list[str]:
    if len(text) <= limit:
        return [text]
    parts, buf = [], ""
    for sent in re.split(r"(?<=[.다요])\s+", text):
        if buf and len(buf) + len(sent) + 1 > limit:
            parts.append(buf)
            buf = ""
        while len(sent) > limit:  # 문장 하나가 너무 길면 강제로 자른다
            parts.append(sent[:limit])
            sent = sent[limit:]
        buf = f"{buf} {sent}".strip()
    if buf:
        parts.append(buf)
    return parts


def build_chunks(blocks: list[Block], doc_label: str) -> list[dict]:
    """Block 목록을 검색용 chunk 로 묶는다. doc_label 예: '삼성전자 사업보고서 (2025.12)'."""
    chunks: list[dict] = []

    def emit(kind: str, path: tuple[str, ...], body: str):
        section = " > ".join(path)
        chunks.append({"type": kind, "section": section, "text": f"[{doc_label}] {section}\n{body}"})

    # 본문: 같은 섹션의 연속 문단을 TEXT_CHUNK_CHARS 까지 이어 붙인다.
    buf: list[str] = []
    buf_path: tuple[str, ...] | None = None

    def flush():
        nonlocal buf, buf_path
        if buf and buf_path is not None:
            for part in _split_long(" ".join(buf), TEXT_CHUNK_CHARS):
                emit("text", buf_path, part)
        buf, buf_path = [], None

    last_short_text = ""
    for block in blocks:
        if block.kind == "text":
            if buf_path != block.path or sum(len(b) for b in buf) + len(block.text) > TEXT_CHUNK_CHARS:
                flush()
                buf_path = block.path
            buf.append(block.text)
            last_short_text = block.text if len(block.text) <= 80 else ""
            continue

        flush()
        # 표: 바로 앞의 짧은 문단(예: "(단위 : 백만원)")을 캡션으로 함께 붙인다.
        caption = last_short_text
        last_short_text = ""
        head = "\n".join(_row_text(r) for r in block.header)
        prefix = "\n".join(x for x in (caption, head) if x)
        group: list[str] = []
        size = len(prefix)
        for row in block.rows:
            line = _row_text(row)
            if group and (len(group) >= TABLE_MAX_ROWS or size + len(line) + 1 > TABLE_MAX_CHARS):
                emit("table", block.path, "\n".join(x for x in (prefix, *group) if x))
                group, size = [], len(prefix)
            group.append(line)
            size += len(line) + 1
        if group or prefix:
            emit("table", block.path, "\n".join(x for x in (prefix, *group) if x))
    flush()
    return chunks


def decode_xml(raw: bytes) -> str:
    head = raw[:200].lower()
    if b"euc-kr" in head or b"ks_c_5601" in head:
        return raw.decode("cp949", errors="replace")
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        return raw.decode("cp949", errors="replace")
