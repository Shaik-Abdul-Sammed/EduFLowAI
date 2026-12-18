import os
import shutil
import fitz
from PIL import Image as PILImage
from reportlab.lib.pagesizes import A4
from reportlab.lib import colors
from reportlab.lib.units import mm
from reportlab.platypus import (
    SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, Image, PageBreak
)
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.enums import TA_LEFT, TA_CENTER

REPO_ROOT = '/home/rgukt/Github/EduFLowAI'
SHOT_DIR = '/tmp/eduflow_shots'
OUT_PDF = os.path.join(REPO_ROOT, 'docs', 'EduFlowAI_Project_Brief_Founder.pdf')
DOWNLOADS_PDF = '/home/rgukt/Downloads/EduFlowAI_Project_Brief_Founder.pdf'
RENDER_DIR = '/tmp/eduflow_brief_pages'

os.makedirs(os.path.dirname(OUT_PDF), exist_ok=True)
os.makedirs(os.path.dirname(DOWNLOADS_PDF), exist_ok=True)
os.makedirs(RENDER_DIR, exist_ok=True)

NAVY = colors.HexColor('#0A2540')
BLUE = colors.HexColor('#2563EB')
PURPLE = colors.HexColor('#6D28D9')
GREEN = colors.HexColor('#059669')
SLATE = colors.HexColor('#475569')
DARK_TEXT = colors.HexColor('#0F172A')
LIGHT_BG = colors.HexColor('#F8FAFC')
BLUE_TINT = colors.HexColor('#EFF6FF')
BORDER = colors.HexColor('#CBD5E1')

W, H = A4
CONTENT_W = W - 30 * mm

styles = getSampleStyleSheet()
S_TAG = ParagraphStyle('Tag', fontName='Helvetica-Bold', fontSize=8, textColor=BLUE, spaceAfter=3)
S_H1 = ParagraphStyle('H1', fontName='Helvetica-Bold', fontSize=20, leading=24, textColor=colors.white, spaceAfter=4)
S_SUB = ParagraphStyle('Sub', fontName='Helvetica', fontSize=10, leading=14, textColor=colors.HexColor('#CBD5E1'))
S_H2 = ParagraphStyle('H2', fontName='Helvetica-Bold', fontSize=13, leading=16, textColor=NAVY, spaceBefore=8, spaceAfter=4)
S_BODY = ParagraphStyle('Body', fontName='Helvetica', fontSize=9.2, leading=13, textColor=DARK_TEXT, spaceAfter=5)
S_BULLET = ParagraphStyle('Bullet', fontName='Helvetica', fontSize=8.8, leading=12.5, textColor=DARK_TEXT, leftIndent=10, spaceAfter=3)
S_CAPTION = ParagraphStyle('Caption', fontName='Helvetica-Oblique', fontSize=8, leading=10.5, textColor=SLATE, alignment=TA_CENTER, spaceBefore=3, spaceAfter=6)
S_KPI_NUM = ParagraphStyle('KpiNum', fontName='Helvetica-Bold', fontSize=15, leading=18, textColor=BLUE, alignment=TA_CENTER)
S_KPI_LBL = ParagraphStyle('KpiLbl', fontName='Helvetica-Bold', fontSize=7.8, leading=10, textColor=SLATE, alignment=TA_CENTER)
S_TH = ParagraphStyle('TH', fontName='Helvetica-Bold', fontSize=8.5, leading=11, textColor=colors.white)
S_TD = ParagraphStyle('TD', fontName='Helvetica', fontSize=8.4, leading=11, textColor=DARK_TEXT)
S_TDB = ParagraphStyle('TDB', fontName='Helvetica-Bold', fontSize=8.4, leading=11, textColor=NAVY)


def fit_image(path, max_w, max_h):
    with PILImage.open(path) as im:
        iw, ih = im.size
    ratio = min(max_w / iw, max_h / ih)
    return Image(path, width=iw * ratio, height=ih * ratio)


def framed_shot(path, caption_text, max_w=CONTENT_W, max_h=88 * mm):
    img = fit_image(path, max_w - 4 * mm, max_h - 4 * mm)
    tbl = Table([[img]], colWidths=[max_w])
    tbl.setStyle(TableStyle([
        ('BOX', (0, 0), (-1, -1), 0.75, BORDER),
        ('BACKGROUND', (0, 0), (-1, -1), colors.white),
        ('TOPPADDING', (0, 0), (-1, -1), 3),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 3),
        ('LEFTPADDING', (0, 0), (-1, -1), 3),
        ('RIGHTPADDING', (0, 0), (-1, -1), 3),
        ('ALIGN', (0, 0), (-1, -1), 'CENTER'),
    ]))
    return [tbl, Paragraph(caption_text, S_CAPTION)]


def page_chrome(canvas, doc):
    canvas.saveState()
    canvas.setStrokeColor(BORDER)
    canvas.setLineWidth(0.6)
    canvas.line(15 * mm, 12 * mm, W - 15 * mm, 12 * mm)
    canvas.setFont('Helvetica-Bold', 7.5)
    canvas.setFillColor(NAVY)
    canvas.drawString(15 * mm, 8 * mm, 'EduFlowAI — Autonomous Institution OS | Executive Project Brief')
    canvas.setFont('Helvetica', 7.5)
    canvas.setFillColor(SLATE)
    canvas.drawRightString(W - 15 * mm, 8 * mm, f'Page {doc.page} of 4')
    canvas.restoreState()


def build():
    doc = SimpleDocTemplate(
        OUT_PDF,
        pagesize=A4,
        leftMargin=15 * mm,
        rightMargin=15 * mm,
        topMargin=12 * mm,
        bottomMargin=16 * mm,
        title='EduFlowAI — Entrepreneur Project Brief',
        author='EduFlow Technologies',
    )
    story = []

    # ── PAGE 1: EXECUTIVE OVERVIEW + ADMIN PORTAL ──
    hero = Table([[
        [
            Paragraph('FOUNDER & CAMPUS PILOT BRIEF • 2026–27', ParagraphStyle('HT', fontName='Helvetica-Bold', fontSize=8, textColor=colors.HexColor('#93C5FD'), spaceAfter=3)),
            Paragraph('EduFlowAI: Autonomous Institution Operating System', S_H1),
            Paragraph('AI Academic Administration, Whole-Class Photo Attendance & Statutory Accreditation (NAAC / NIRF / UGC) in one unified platform.', S_SUB),
        ]
    ]], colWidths=[CONTENT_W])
    hero.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, -1), NAVY),
        ('TOPPADDING', (0, 0), (-1, -1), 13),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 13),
        ('LEFTPADDING', (0, 0), (-1, -1), 14),
        ('RIGHTPADDING', (0, 0), (-1, -1), 14),
    ]))
    story.append(hero)
    story.append(Spacer(1, 5 * mm))

    kpis = [
        ('56', 'Integrated Portal Modules'),
        ('5 Officers', 'AI Accreditation & Analytics'),
        ('~15 sec', 'Whole-Class Photo Attendance'),
        ('DPDP 2023', 'Consent & 90-Day Auto-Erase'),
    ]
    kpi_cells = [[
        [Paragraph(num, S_KPI_NUM), Paragraph(lbl, S_KPI_LBL)] for num, lbl in kpis
    ]]
    kpi_tbl = Table(kpi_cells, colWidths=[CONTENT_W / 4.0] * 4)
    kpi_tbl.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, -1), LIGHT_BG),
        ('BOX', (0, 0), (-1, -1), 0.75, BORDER),
        ('INNERGRID', (0, 0), (-1, -1), 0.5, BORDER),
        ('TOPPADDING', (0, 0), (-1, -1), 7),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 7),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
    ]))
    story.append(kpi_tbl)
    story.append(Spacer(1, 4 * mm))

    story.append(Paragraph('The Campus Problem & Our Solution', S_H2))
    story.append(Paragraph(
        'Indian Engineering & Degree colleges run attendance, timetables, NAAC/NIRF accreditation dossiers, and student portals on disconnected spreadsheets. '
        '<b>EduFlowAI</b> consolidates daily operations and regulatory compliance into one multi-tenant workspace:', S_BODY
    ))
    for b in [
        '• <b>10× Faster Accreditation & Statutory Ops:</b> AI Officers draft NAAC SSR responses, NIRF rankings, and conflict-free timetables grounded in institutional documents.',
        '• <b>Zero-Hardware Classroom Attendance:</b> Faculty capture one whole-class photo or webcam frame; OpenCV YuNet + SFace marks consented students and alerts unknown visitors.',
        '• <b>Instant Transparency for Students & Deans:</b> Attendance syncs immediately to Student & Parent portals while early-warning analytics flag at-risk learners early.',
    ]:
        story.append(Paragraph(b, S_BULLET))

    story.append(Spacer(1, 3 * mm))
    story.extend(framed_shot(
        os.path.join(SHOT_DIR, '02_admin_dashboard_light.png'),
        'Fig. 1 — Live Admin Executive Portal: KPI telemetry, NAAC/NIRF readiness cards, and Dean Financial Sanctions Desk.',
        max_h=96 * mm,
    ))
    story.append(PageBreak())

    # ── PAGE 2: WHOLE-CLASS PHOTO ATTENDANCE + STUDENT SYNC ──
    story.append(Paragraph('CORE DIFFERENTIATOR • COMPUTER VISION + PORTAL SYNC', S_TAG))
    story.append(Paragraph('Whole-Class Camera Attendance & Instant Student Portal Sync', S_H2))
    story.append(Paragraph(
        'Students save their ID portrait once from Profile/Digital ID or Faculty Student Management. '
        'During class, Faculty clicks <b>Capture &amp; Match</b> — EduFlowAI detects every face, runs 1-to-1 Hungarian cosine assignment, records period attendance, and updates the Student Portal in real time.',
        S_BODY
    ))
    story.extend(framed_shot(
        os.path.join(SHOT_DIR, '05_faculty_photo_attendance.png'),
        'Fig. 2 — Faculty Portal: Classroom & Laboratory Attendance Gateway with Whole-Class Camera Capture and DPDP 90-day erasure.',
        max_h=88 * mm,
    ))
    story.append(Spacer(1, 2 * mm))
    story.extend(framed_shot(
        os.path.join(SHOT_DIR, '06_student_attendance_portal.png'),
        'Fig. 3 — Student Portal: Real-time attendance synchronization immediately after Faculty classroom photo verification.',
        max_h=88 * mm,
    ))
    story.append(Spacer(1, 2 * mm))
    story.append(Paragraph(
        '<b>Built-in Safeguards:</b> Explicit DPDP opt-out handling, normalized sharpness check (eliminates false blurry alerts on closeups), '
        'cross-section warnings, unregistered visitor alerts, and 90-day / semester-end photo purge.',
        S_BODY
    ))
    story.append(PageBreak())

    # ── PAGE 3: AI OFFICERS + ACADEMIC CALENDAR COMPLIANCE ──
    story.append(Paragraph('AUTONOMOUS GOVERNANCE • AI OFFICERS & STATUTORY CALENDARS', S_TAG))
    story.append(Paragraph('Multi-Provider AI Officers & Regulatory Academic Calendar Matrix', S_H2))
    story.append(Paragraph(
        'EduFlowAI orchestrates across Gemini, OpenAI, Claude, and local Ollama models with circuit-breaker failover, grounded citations, and English/Hindi/Telugu intent routing.',
        S_BODY
    ))
    story.extend(framed_shot(
        os.path.join(SHOT_DIR, '04b_officers_light.png'),
        'Fig. 4 — AI Officers Hub: Domain inference network covering NAAC RAF, UGC, AICTE, Finance, Timetables & Student Risk.',
        max_h=86 * mm,
    ))
    story.append(Spacer(1, 2 * mm))
    story.extend(framed_shot(
        os.path.join(SHOT_DIR, '03b_calendar_odd_dark.png'),
        'Fig. 5 — Dynamic Academic Calendar Matrix: Auto-computed weekly teaching slots, 2nd Saturdays, MID-I/II/III, and EST exam windows.',
        max_h=86 * mm,
    ))
    story.append(Spacer(1, 2 * mm))
    story.append(Paragraph(
        '<b>Theme Parity Verified:</b> Responsive single-line navigation across Desktop (1280px+) and Mobile (375px) with full Light &amp; Dark mode readability.',
        S_BODY
    ))
    story.append(PageBreak())

    # ── PAGE 4: SANDBOX CREDENTIALS + ARCHITECTURE + 14-DAY PILOT OFFER ──
    story.append(Paragraph('EVALUATION & CAMPUS DEPLOYMENT PLAN', S_TAG))
    story.append(Paragraph('Live Sandbox Access Credentials & Campus Security Posture', S_H2))

    cred_rows = [
        [Paragraph('Role / Portal', S_TH), Paragraph('Login Identifier', S_TH), Paragraph('Password / Key', S_TH), Paragraph('Primary Workflow', S_TH)],
        [Paragraph('Administrator', S_TDB), Paragraph('admin@demo.edu', S_TD), Paragraph('Demo@2026', S_TD), Paragraph('NAAC, NIRF, Calendar, Leads, Analytics', S_TD)],
        [Paragraph('College Dean', S_TDB), Paragraph('s9010150809@gmail.com', S_TD), Paragraph('Demo@2026', S_TD), Paragraph('Executive ROI, Fee Sanctions, Audits', S_TD)],
        [Paragraph('Faculty', S_TDB), Paragraph('faculty@eduflow.edu', S_TD), Paragraph('Demo@2026', S_TD), Paragraph('Camera Photo Attendance, SpeedGrader', S_TD)],
        [Paragraph('Student (Email)', S_TDB), Paragraph('student@eduflow.edu', S_TD), Paragraph('Demo@2026', S_TD), Paragraph('Portrait Upload, Live Attendance, ID Card', S_TD)],
        [Paragraph('Student (Roll+DOB)', S_TDB), Paragraph('SS26  or  2024-CSE-042', S_TD), Paragraph('15082004 (DOB)', S_TD), Paragraph('Frictionless 1-Tap Roll + DOB Student Login', S_TD)],
    ]
    cred_tbl = Table(cred_rows, colWidths=[30*mm, 46*mm, 34*mm, CONTENT_W - 110*mm])
    cred_tbl.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, 0), NAVY),
        ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, LIGHT_BG]),
        ('BOX', (0, 0), (-1, -1), 0.75, BORDER),
        ('INNERGRID', (0, 0), (-1, -1), 0.4, BORDER),
        ('TOPPADDING', (0, 0), (-1, -1), 5),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
        ('LEFTPADDING', (0, 0), (-1, -1), 6),
        ('RIGHTPADDING', (0, 0), (-1, -1), 6),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
    ]))
    story.append(cred_tbl)
    story.append(Spacer(1, 5 * mm))

    story.append(Paragraph('Production Engineering & Compliance Readiness', S_H2))
    for b in [
        '• <b>Strict Tenant Isolation:</b> PostgreSQL Row-Level Security (RLS) isolates each institution workspace cleanly.',
        '• <b>Enterprise Auth & Privacy:</b> JWT + SAML 2.0 / OIDC / LDAP SSO support, PII redaction, and explicit DPDP consent toggles.',
        '• <b>Automated Verification:</b> Verified end-to-end across targeted backend API/CV test suites (29/29 passing), frontend UI suites (78/78 passing), and Chromium responsive audits.',
    ]:
        story.append(Paragraph(b, S_BULLET))

    story.append(Spacer(1, 5 * mm))
    story.append(Paragraph('14-Day Zero-Cost Campus Pilot Proposal', S_H2))
    pilot_rows = [
        [Paragraph('Phase', S_TH), Paragraph('Timeline', S_TH), Paragraph('Deliverable for Management & Principal Review', S_TH)],
        [Paragraph('1. Setup', S_TDB), Paragraph('Days 1–3', S_TD), Paragraph('Import 1 department roster, academic calendar, and faculty logins.', S_TD)],
        [Paragraph('2. Live Run', S_TDB), Paragraph('Days 4–10', S_TD), Paragraph('Faculty run live classroom photo attendance; generate sample NAAC Criterion draft.', S_TD)],
        [Paragraph('3. Review', S_TDB), Paragraph('Days 11–14', S_TD), Paragraph('Present time-saved metrics, attendance accuracy audit, and rollout quote to Principal.', S_TD)],
    ]
    pilot_tbl = Table(pilot_rows, colWidths=[26*mm, 26*mm, CONTENT_W - 52*mm])
    pilot_tbl.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, 0), BLUE),
        ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, BLUE_TINT]),
        ('BOX', (0, 0), (-1, -1), 0.75, BORDER),
        ('INNERGRID', (0, 0), (-1, -1), 0.4, BORDER),
        ('TOPPADDING', (0, 0), (-1, -1), 5),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
        ('LEFTPADDING', (0, 0), (-1, -1), 6),
        ('RIGHTPADDING', (0, 0), (-1, -1), 6),
    ]))
    story.append(pilot_tbl)
    story.append(Spacer(1, 6 * mm))

    cta = Table([[
        Paragraph(
            '<b>Schedule an On-Campus Live Demo:</b> We bring pre-configured sandbox tablets and walk Faculty &amp; Deans through Photo Attendance, Calendar Compliance, and AI Officers in 20 minutes.',
            ParagraphStyle('CTA', fontName='Helvetica', fontSize=9.2, leading=13, textColor=NAVY)
        )
    ]], colWidths=[CONTENT_W])
    cta.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, -1), BLUE_TINT),
        ('BOX', (0, 0), (-1, -1), 1.0, BLUE),
        ('TOPPADDING', (0, 0), (-1, -1), 8),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 8),
        ('LEFTPADDING', (0, 0), (-1, -1), 10),
        ('RIGHTPADDING', (0, 0), (-1, -1), 10),
    ]))
    story.append(cta)

    doc.build(story, onFirstPage=page_chrome, onLaterPages=page_chrome)
    shutil.copy2(OUT_PDF, DOWNLOADS_PDF)

    # Render pages to PNG for visual inspection
    pdf = fitz.open(OUT_PDF)
    print(f'PDF generated: {OUT_PDF} ({len(pdf)} pages, {os.path.getsize(OUT_PDF)} bytes)')
    print(f'Copied to Downloads: {DOWNLOADS_PDF} ({os.path.getsize(DOWNLOADS_PDF)} bytes)')
    for i, page in enumerate(pdf):
        pix = page.get_pixmap(dpi=150)
        out_png = os.path.join(RENDER_DIR, f'page_{i + 1}.png')
        pix.save(out_png)
        print(f'Rendered {out_png}')


if __name__ == '__main__':
    build()
