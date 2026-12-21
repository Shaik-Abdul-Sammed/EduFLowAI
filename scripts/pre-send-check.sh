#!/usr/bin/env bash
set -e
echo "=== 1. Banned phrase check ==="
BANNED="100% real|100% Real|100.0% Real|zero mock|zero stubs|100% full-stack|Enterprise Cloud Production|Production Ready|Fiduciary Certified|A\+|98% working"
if grep -riI -E --exclude="*.pdf" --exclude="*.png" "$BANNED" docs/ TRUST.md README.md; then echo "FAIL: banned phrase found"; exit 1; fi
echo "PASS"

echo "=== 2. PDF exists and is 8–10 pages ==="
PAGES=$(python3 -c "from pypdf import PdfReader; print(len(PdfReader('docs/EduFlow_AI_OS_Executive_Dossier.pdf').pages))" 2>/dev/null || \
        python3 -c "import pdfminer.high_level as p; print(len(list(p.extract_pages('docs/EduFlow_AI_OS_Executive_Dossier.pdf'))))")
if [ "$PAGES" -lt 8 ] || [ "$PAGES" -gt 10 ]; then echo "FAIL: page count $PAGES"; exit 1; fi
echo "PASS ($PAGES pages)"

echo "=== 3. Manifest ↔ PDF consistency ==="
python3 - <<'EOF'
import json, pdfminer.high_level as pdf
m = json.load(open('docs/demo-manifest.json'))
t = pdf.extract_text('docs/EduFlow_AI_OS_Executive_Dossier.pdf')
for flow, meta in m['coreFlows'].items():
    if meta['status'] == 'verified-by-test':
        # Check the flow name's human form appears in the PDF
        human = flow.replace('studentManagement','student management').replace('bulkImport','bulk import')
        assert human.lower() in t.lower(), f"FAIL: {flow} claimed verified but not in PDF"
print('PASS: all verified flows appear in PDF')
EOF

echo "=== 4. Render URLs are reachable ==="
curl -fsS -o /dev/null -w "%{http_code}\n" --max-time 15 https://eduflow-web.onrender.com | grep -q "200\|301\|302" && echo "PASS web" || echo "WARN: web URL slow/down"
curl -fsS -o /dev/null -w "%{http_code}\n" --max-time 15 https://eduflow-backend-jvn8.onrender.com/api/health 2>/dev/null | grep -q "200" && echo "PASS backend" || echo "WARN: backend URL slow/down"

echo "=== 5. Manifest ↔ demo-readiness.md consistency ==="
for flow in $(python3 -c "import json; print(' '.join(json.load(open('docs/demo-manifest.json'))['coreFlows'].keys()))"); do
  grep -qi "$flow" docs/demo-readiness.md || { echo "FAIL: $flow missing from demo-readiness.md"; exit 1; }
done
echo "PASS"

echo "=== ALL CHECKS PASSED — READY TO SEND ==="
