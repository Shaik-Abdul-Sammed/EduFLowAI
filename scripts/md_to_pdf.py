#!/usr/bin/env python3
"""
md_to_pdf.py — Convert Markdown files to styled PDFs for EduFlow AI-OS documentation.
Uses reportlab for PDF generation with proper heading styles, tables, and page numbers.
"""

import os
import re
import sys
from datetime import datetime

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_LEFT, TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import cm, mm
from reportlab.platypus import (
    HRFlowable,
    PageBreak,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)
from reportlab.platypus.flowables import Flowable

# ── Colour palette ─────────────────────────────────────────────────────────────
PRIMARY   = colors.HexColor("#1a237e")   # deep indigo
SECONDARY = colors.HexColor("#283593")
ACCENT    = colors.HexColor("#3949ab")
LIGHT_BG  = colors.HexColor("#e8eaf6")
TABLE_HDR = colors.HexColor("#3f51b5")
TABLE_ALT = colors.HexColor("#f3f4fd")
RULE_CLR  = colors.HexColor("#9fa8da")
TEXT      = colors.HexColor("#1a1a2e")
MUTED     = colors.HexColor("#546e7a")
CODE_BG   = colors.HexColor("#f5f5f5")

PAGE_W, PAGE_H = A4
MARGIN = 2 * cm


# ── Page template with header / footer ─────────────────────────────────────────
class DocCanvas:
    """Mixin: draws header band and footer on every page."""

    def __init__(self, title, subtitle="EduFlow AI-OS Documentation"):
        self.doc_title   = title
        self.doc_subtitle = subtitle

    def on_page(self, canvas, doc):
        canvas.saveState()
        # Header bar
        canvas.setFillColor(PRIMARY)
        canvas.rect(MARGIN, PAGE_H - MARGIN - 1.1*cm,
                    PAGE_W - 2*MARGIN, 1.1*cm, fill=1, stroke=0)
        canvas.setFillColor(colors.white)
        canvas.setFont("Helvetica-Bold", 10)
        canvas.drawString(MARGIN + 4*mm, PAGE_H - MARGIN - 7*mm, self.doc_title)
        canvas.setFont("Helvetica", 8)
        canvas.drawRightString(PAGE_W - MARGIN - 4*mm,
                               PAGE_H - MARGIN - 7*mm, self.doc_subtitle)
        # Footer
        canvas.setFillColor(MUTED)
        canvas.setFont("Helvetica", 8)
        footer_y = MARGIN - 8*mm
        canvas.drawString(MARGIN, footer_y,
                          f"Generated {datetime.now().strftime('%d %b %Y')} | EduFlow AI-OS")
        canvas.drawRightString(PAGE_W - MARGIN, footer_y,
                               f"Page {doc.page}")
        canvas.setStrokeColor(RULE_CLR)
        canvas.setLineWidth(0.5)
        canvas.line(MARGIN, footer_y + 3*mm, PAGE_W - MARGIN, footer_y + 3*mm)
        canvas.restoreState()


# ── Style sheet ────────────────────────────────────────────────────────────────
def build_styles():
    base = getSampleStyleSheet()
    styles = {}

    def add(name, **kw):
        styles[name] = ParagraphStyle(name, **kw)

    add("Title",
        fontSize=24, leading=30, textColor=PRIMARY,
        fontName="Helvetica-Bold", spaceAfter=6, alignment=TA_CENTER)
    add("Subtitle",
        fontSize=13, leading=18, textColor=SECONDARY,
        fontName="Helvetica", spaceAfter=4, alignment=TA_CENTER)
    add("Meta",
        fontSize=9, leading=13, textColor=MUTED,
        fontName="Helvetica", spaceAfter=2, alignment=TA_CENTER)
    add("H1",
        fontSize=16, leading=22, textColor=PRIMARY,
        fontName="Helvetica-Bold", spaceBefore=14, spaceAfter=4)
    add("H2",
        fontSize=13, leading=18, textColor=SECONDARY,
        fontName="Helvetica-Bold", spaceBefore=10, spaceAfter=3)
    add("H3",
        fontSize=11, leading=15, textColor=ACCENT,
        fontName="Helvetica-Bold", spaceBefore=8, spaceAfter=2)
    add("H4",
        fontSize=10, leading=14, textColor=ACCENT,
        fontName="Helvetica-Oblique", spaceBefore=6, spaceAfter=2)
    add("Body",
        fontSize=10, leading=15, textColor=TEXT,
        fontName="Helvetica", spaceAfter=4)
    add("Bullet",
        fontSize=10, leading=15, textColor=TEXT,
        fontName="Helvetica", spaceAfter=2,
        leftIndent=16, bulletIndent=4)
    add("Code",
        fontSize=8.5, leading=13, textColor=colors.HexColor("#263238"),
        fontName="Courier", spaceAfter=4,
        leftIndent=12, backColor=CODE_BG, borderPadding=4)
    add("TableCell",
        fontSize=9, leading=13, textColor=TEXT, fontName="Helvetica")
    add("TableHdr",
        fontSize=9, leading=13, textColor=colors.white,
        fontName="Helvetica-Bold")
    add("TocEntry",
        fontSize=10, leading=14, textColor=PRIMARY,
        fontName="Helvetica", spaceAfter=2)
    return styles


STYLES = build_styles()

# ── Markdown → token parser ────────────────────────────────────────────────────
def _escape(text):
    """Escape reportlab XML special chars but keep some tags."""
    text = text.replace("&", "&amp;")
    text = text.replace("<", "&lt;")
    text = text.replace(">", "&gt;")
    return text


def _inline(text):
    """Convert inline markdown (bold, italic, code, links) to reportlab XML.
    Inline-code is processed first so underscores/asterisks inside backticks
    are never treated as italic/bold markers (avoids mismatched XML tags).
    """
    # Step 1: extract inline code spans verbatim, replace with placeholders
    code_spans = {}
    counter = [0]

    def stash_code(m):
        key = f"\x00CODE{counter[0]}\x00"
        counter[0] += 1
        # Escape the inner content for XML, strip inner markup
        inner = _escape(m.group(1))
        code_spans[key] = f'<font name="Courier" color="#c62828">{inner}</font>'
        return key

    text = re.sub(r"`([^`]+?)`", stash_code, text)

    # Step 2: escape the remaining text
    text = _escape(text)

    # Step 3: bold+italic, bold, italic (order matters)
    text = re.sub(r"\*\*\*(.+?)\*\*\*", r"<b><i>\1</i></b>", text)
    text = re.sub(r"\*\*(.+?)\*\*",     r"<b>\1</b>", text)
    text = re.sub(r"__(.+?)__",         r"<b>\1</b>", text)
    text = re.sub(r"\*([^*]+?)\*",      r"<i>\1</i>", text)
    # Only apply underscore-italic when surrounded by word boundaries to avoid
    # false positives in identifiers like password_hash
    text = re.sub(r"(?<!\w)_([^_]+?)_(?!\w)", r"<i>\1</i>", text)

    # Step 4: links
    text = re.sub(r"\[([^\]]+)\]\([^\)]+\)", r'<u>\1</u>', text)

    # Step 5: restore code spans
    for key, val in code_spans.items():
        # key was escaped in step 2 — restore it too
        escaped_key = key.replace("\x00", "\x00")  # no-op; placeholder chars survive _escape
        text = text.replace(key, val)

    return text


def parse_md(md_text):
    """
    Tokenise a markdown string into a list of (type, payload) tuples:
      heading1..6 | hr | blank | table | code_block | bullet | paragraph
    """
    tokens = []
    lines = md_text.splitlines()
    i = 0
    while i < len(lines):
        line = lines[i]

        # Fenced code block
        if line.strip().startswith("```"):
            block_lines = []
            i += 1
            while i < len(lines) and not lines[i].strip().startswith("```"):
                block_lines.append(lines[i])
                i += 1
            tokens.append(("code_block", "\n".join(block_lines)))
            i += 1
            continue

        # ATX headings
        m = re.match(r"^(#{1,6})\s+(.*)", line)
        if m:
            level = len(m.group(1))
            tokens.append((f"heading{level}", m.group(2).strip()))
            i += 1
            continue

        # Horizontal rule
        if re.match(r"^[-*_]{3,}\s*$", line.strip()):
            tokens.append(("hr", None))
            i += 1
            continue

        # Blank line
        if line.strip() == "":
            tokens.append(("blank", None))
            i += 1
            continue

        # Table (line contains | )
        if "|" in line:
            table_lines = []
            while i < len(lines) and "|" in lines[i]:
                table_lines.append(lines[i])
                i += 1
            tokens.append(("table", table_lines))
            continue

        # Bullet / numbered list
        if re.match(r"^\s*[-*+]\s+", line) or re.match(r"^\s*\d+\.\s+", line):
            items = []
            while i < len(lines) and (
                re.match(r"^\s*[-*+]\s+", lines[i])
                or re.match(r"^\s*\d+\.\s+", lines[i])
            ):
                raw = re.sub(r"^\s*[-*+\d.]+\s+", "", lines[i])
                indent = len(lines[i]) - len(lines[i].lstrip())
                items.append((indent, raw.strip()))
                i += 1
            tokens.append(("bullet", items))
            continue

        # Paragraph — collect consecutive non-special lines
        para_lines = []
        while i < len(lines) and lines[i].strip() != "" \
              and not re.match(r"^#{1,6}\s", lines[i]) \
              and not re.match(r"^[-*_]{3,}\s*$", lines[i].strip()) \
              and "|" not in lines[i] \
              and not re.match(r"^\s*[-*+]\s+", lines[i]) \
              and not re.match(r"^\s*\d+\.\s+", lines[i]) \
              and not lines[i].strip().startswith("```"):
            para_lines.append(lines[i].strip())
            i += 1
        if para_lines:
            tokens.append(("paragraph", " ".join(para_lines)))

    return tokens


# ── Table builder ──────────────────────────────────────────────────────────────
def build_table(raw_lines, styles):
    """Parse pipe-delimited markdown table → ReportLab Table flowable."""
    rows = []
    for line in raw_lines:
        # Skip separator rows like |---|---|
        if re.match(r"^\|?\s*[-:]+\s*(\|\s*[-:]+\s*)*\|?\s*$", line.strip()):
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        rows.append(cells)

    if not rows:
        return None

    max_cols = max(len(r) for r in rows)
    # Normalise column count
    rows = [r + [""] * (max_cols - len(r)) for r in rows]

    # Build Paragraph cells
    tdata = []
    for ri, row in enumerate(rows):
        style = STYLES["TableHdr"] if ri == 0 else STYLES["TableCell"]
        tdata.append([Paragraph(_inline(c), style) for c in row])

    col_w = (PAGE_W - 2 * MARGIN) / max_cols
    col_widths = [col_w] * max_cols

    tbl = Table(tdata, colWidths=col_widths, repeatRows=1)
    tbl.setStyle(TableStyle([
        ("BACKGROUND",   (0, 0), (-1, 0),  TABLE_HDR),
        ("ROWBACKGROUNDS",(0, 1), (-1, -1), [colors.white, TABLE_ALT]),
        ("GRID",         (0, 0), (-1, -1), 0.4, RULE_CLR),
        ("VALIGN",       (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING",   (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING",(0, 0), (-1, -1), 4),
        ("LEFTPADDING",  (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("ROWBACKGROUNDS",(0, 0), (-1, 0), [TABLE_HDR]),
        ("LINEBELOW",    (0, 0), (-1, 0), 1.5, PRIMARY),
    ]))
    return tbl


# ── Cover page ─────────────────────────────────────────────────────────────────
def cover_page(title, subtitle, version="v1.0", date=None):
    """Return flowables for a styled cover page."""
    if date is None:
        date = datetime.now().strftime("%d %B %Y")
    story = [
        Spacer(1, 3*cm),
        Paragraph("EduFlow AI-OS", STYLES["Meta"]),
        Spacer(1, 0.4*cm),
        HRFlowable(width="80%", thickness=2, color=ACCENT, spaceAfter=10),
        Paragraph(title, STYLES["Title"]),
        HRFlowable(width="80%", thickness=1, color=RULE_CLR, spaceBefore=6, spaceAfter=10),
        Spacer(1, 0.3*cm),
        Paragraph(subtitle, STYLES["Subtitle"]),
        Spacer(1, 0.6*cm),
        Paragraph(f"Version {version} &nbsp;|&nbsp; {date}", STYLES["Meta"]),
        Spacer(1, 0.3*cm),
        Paragraph("RGUKT (Rajiv Gandhi University of Knowledge Technologies)", STYLES["Meta"]),
        PageBreak(),
    ]
    return story


# ── Main conversion ────────────────────────────────────────────────────────────
def md_to_pdf(md_path, pdf_path, doc_title=None, subtitle="EduFlow AI-OS Documentation"):
    with open(md_path, encoding="utf-8") as f:
        md_text = f.read()

    # Extract first H1 as doc title if not provided
    if doc_title is None:
        m = re.search(r"^#\s+(.+)$", md_text, re.MULTILINE)
        doc_title = m.group(1).strip() if m else os.path.basename(md_path)

    tokens = parse_md(md_text)

    dc = DocCanvas(doc_title, subtitle)

    doc = SimpleDocTemplate(
        pdf_path,
        pagesize=A4,
        topMargin=MARGIN + 1.3*cm,
        bottomMargin=MARGIN + 0.8*cm,
        leftMargin=MARGIN,
        rightMargin=MARGIN,
        title=doc_title,
        author="EduFlow AI-OS",
    )

    story = cover_page(doc_title, subtitle)

    skip_first_h1 = True   # Already shown in cover

    for tok_type, payload in tokens:
        if tok_type == "blank":
            story.append(Spacer(1, 0.15*cm))

        elif tok_type == "hr":
            story.append(HRFlowable(width="100%", thickness=0.5,
                                    color=RULE_CLR, spaceBefore=4, spaceAfter=4))

        elif tok_type == "heading1":
            if skip_first_h1:
                skip_first_h1 = False
                continue
            story.append(Paragraph(_inline(payload), STYLES["H1"]))
            story.append(HRFlowable(width="100%", thickness=1,
                                    color=LIGHT_BG, spaceAfter=3))

        elif tok_type == "heading2":
            story.append(Paragraph(_inline(payload), STYLES["H2"]))

        elif tok_type == "heading3":
            story.append(Paragraph(_inline(payload), STYLES["H3"]))

        elif tok_type in ("heading4", "heading5", "heading6"):
            story.append(Paragraph(_inline(payload), STYLES["H4"]))

        elif tok_type == "paragraph":
            story.append(Paragraph(_inline(payload), STYLES["Body"]))

        elif tok_type == "bullet":
            for indent, text in payload:
                bullet_char = "•" if indent == 0 else "◦"
                extra_indent = (indent // 2) * 10
                p = ParagraphStyle(
                    "BulletDyn",
                    parent=STYLES["Bullet"],
                    leftIndent=16 + extra_indent,
                )
                story.append(Paragraph(f"{bullet_char}  {_inline(text)}", p))

        elif tok_type == "code_block":
            # Escape XML in code
            code_text = payload.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
            # Split long lines
            for cline in code_text.split("\n"):
                story.append(Paragraph(cline or " ", STYLES["Code"]))

        elif tok_type == "table":
            tbl = build_table(payload, STYLES)
            if tbl:
                story.append(Spacer(1, 0.2*cm))
                story.append(tbl)
                story.append(Spacer(1, 0.3*cm))

    doc.build(story, onFirstPage=dc.on_page, onLaterPages=dc.on_page)
    print(f"  ✓  {os.path.basename(md_path)}  →  {pdf_path}")


# ── Target files ───────────────────────────────────────────────────────────────
BASE = "/home/rgukt/Github/EduFLowAI"

TARGETS = [
    (
        f"{BASE}/docs/PROJECT_REQUIREMENTS_REPORT.md",
        f"{BASE}/docs/PROJECT_REQUIREMENTS_REPORT.pdf",
        "Project Requirements Report",
        "PRR — EduFlow AI-OS | RGUKT",
    ),
    (
        f"{BASE}/docs/PROJECT_REPORT.md",
        f"{BASE}/docs/PROJECT_REPORT.pdf",
        "Project Report",
        "PR — EduFlow AI-OS | RGUKT",
    ),
    (
        f"{BASE}/docs/SOFTWARE_REQUIREMENTS_SPECIFICATION.md",
        f"{BASE}/docs/SOFTWARE_REQUIREMENTS_SPECIFICATION.pdf",
        "Software Requirements Specification",
        "SRS — EduFlow AI-OS | RGUKT",
    ),
    (
        f"{BASE}/eduflow-backend/API_DOCUMENTATION.md",
        f"{BASE}/eduflow-backend/API_DOCUMENTATION.pdf",
        "API Documentation",
        "EduFlow AI-OS Backend API Reference",
    ),
    (
        f"{BASE}/eduflow-backend/docs/PRODUCTION-RUNBOOK.md",
        f"{BASE}/eduflow-backend/docs/PRODUCTION-RUNBOOK.pdf",
        "Production Runbook",
        "EduFlow AI-OS Operations Guide",
    ),
    (
        f"{BASE}/eduflow-backend/docs/DPDP-COMPLIANCE.md",
        f"{BASE}/eduflow-backend/docs/DPDP-COMPLIANCE.pdf",
        "DPDP Act 2023 Compliance",
        "EduFlow AI-OS Data Privacy Compliance",
    ),
    (
        f"{BASE}/docs/blueprints/01-ARCHITECTURE.md",
        f"{BASE}/docs/blueprints/01-ARCHITECTURE.pdf",
        "System Architecture Blueprint",
        "EduFlow AI-OS Architecture Reference",
    ),
    (
        f"{BASE}/eduflow-backend/docs/ON-PREMISE-DEPLOYMENT.md",
        f"{BASE}/eduflow-backend/docs/ON-PREMISE-DEPLOYMENT.pdf",
        "On-Premise Deployment Guide",
        "EduFlow AI-OS Infrastructure",
    ),
    (
        f"{BASE}/eduflow-backend/docs/BACKUP-SETUP.md",
        f"{BASE}/eduflow-backend/docs/BACKUP-SETUP.pdf",
        "Backup & Disaster Recovery Setup",
        "EduFlow AI-OS Data Continuity",
    ),
    (
        f"{BASE}/eduflow-backend/docs/GO-LIVE-CHECKLIST.md",
        f"{BASE}/eduflow-backend/docs/GO-LIVE-CHECKLIST.pdf",
        "Go-Live Verification Checklist",
        "EduFlow AI-OS Production Readiness",
    ),
]


if __name__ == "__main__":
    print("EduFlow AI-OS — Markdown → PDF Converter")
    print("=" * 50)
    errors = []
    for md_path, pdf_path, title, subtitle in TARGETS:
        if not os.path.exists(md_path):
            print(f"  ⚠  SKIP (not found): {md_path}")
            errors.append(md_path)
            continue
        try:
            md_to_pdf(md_path, pdf_path, title, subtitle)
        except Exception as e:
            print(f"  ✗  ERROR {md_path}: {e}")
            errors.append(md_path)

    print("=" * 50)
    ok = len(TARGETS) - len(errors)
    print(f"Done: {ok}/{len(TARGETS)} PDFs generated.")
    if errors:
        print("Failed files:")
        for p in errors:
            print(f"  - {p}")
        sys.exit(1)
