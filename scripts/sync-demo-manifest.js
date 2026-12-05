#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const repoRoot = path.resolve(__dirname, '..');
const manifestPath = path.join(repoRoot, 'docs', 'demo-manifest.json');
const readinessPath = path.join(repoRoot, 'docs', 'demo-readiness.md');
const trustPath = path.join(repoRoot, 'TRUST.md');

if (!fs.existsSync(manifestPath)) {
  console.error(`Manifest file not found: ${manifestPath}`);
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

let verifiedCount = 0;
let previewCount = 0;
let hiddenCount = 0;
let stubCount = 0;
let blockedCount = 0;
let rendersOnlyCount = 0;

const flowRows = [];
const verifiedFlowNames = [];

for (const [flowName, flowData] of Object.entries(manifest.coreFlows || {})) {
  const status = flowData.status;
  if (status === 'verified-by-test') {
    verifiedCount++;
    verifiedFlowNames.push(flowName);
  } else if (status === 'hidden-from-demo') {
    hiddenCount++;
  } else if (status === 'stub') {
    stubCount++;
  } else if (status === 'blocked') {
    blockedCount++;
  } else if (status === 'renders-only') {
    rendersOnlyCount++;
  }

  flowRows.push(`| \`${flowName}\` | \`${status}\` | ${flowData.evidence || 'N/A'} |`);
}

previewCount = (manifest.previewModules || []).length;
const hiddenRouteCount = Math.max(hiddenCount, (manifest.hiddenPages || []).length);

const markdownContent = `# EduFlow AI OS — Institutional Demo Readiness Audit

> **Single Source of Truth:** Synchronized with \`docs/demo-manifest.json\`.
> To update this document or the Executive Dossier, edit \`docs/demo-manifest.json\` and run \`npm run sync-demo\`.

## 1. Institutional Parameters
- **Target Institution:** ${manifest.institution}
- **Active Student Population:** ${manifest.studentCount}
- **Faculty Strength:** ${manifest.facultyCount}
- **Projected Net Annual Savings:** ${manifest.annualSavingsRange}
- **Pilot Duration:** ${manifest.pilotDurationDays} Days

## 2. Core Operational Flows

| Operational Flow | Status | Verification Evidence / Test Suite |
|---|---|---|
${flowRows.join('\n')}

## 3. Preview & Hidden Modules (\`hidden-from-demo\` when \`VITE_DEMO_MODE=true\`)
The following modules are guarded by \`DEMO_HIDDEN_PAGES\` and redirect to \`/demo-preview\` in demo builds:
${(manifest.previewModules || []).map(m => `- ${m}`).join('\n')}

## 4. Verification Summary
- **Verified by Test:** ${verifiedCount} flows
- **Preview Modules:** ${previewCount} modules
- **Hidden from Demo:** ${hiddenRouteCount} routes (via \`DEMO_HIDDEN_PAGES\`)
`;

fs.writeFileSync(readinessPath, markdownContent, 'utf8');
console.log(`✅ Synchronized ${readinessPath}`);

// Synchronize TRUST.md ## Verified Real
if (fs.existsSync(trustPath)) {
  let trustContent = fs.readFileSync(trustPath, 'utf8');
  const verifiedList = verifiedFlowNames.map(f => `- ${f}`).join('\n');
  if (trustContent.includes('## Verified Real')) {
    trustContent = trustContent.replace(/## Verified Real[\s\S]*$/, '## Verified Real\n' + verifiedList + '\n');
  } else {
    trustContent = trustContent.trim() + '\n\n## Verified Real\n' + verifiedList + '\n';
  }
  fs.writeFileSync(trustPath, trustContent, 'utf8');
  console.log(`✅ Synchronized ${trustPath}`);
}

// Recompile PDF using generate_executive_dossier.py
try {
  const scriptPath = path.join(repoRoot, 'scripts', 'generate_executive_dossier.py');
  execSync(`python3 "${scriptPath}" --manifest "${manifestPath}"`, { stdio: 'inherit', cwd: repoRoot });
} catch (err) {
  console.error('Failed to regenerate executive dossier PDF:', err.message);
  process.exit(1);
}

console.log(`\nDiff summary: ${verifiedCount} flows verified, ${previewCount} preview, ${hiddenCount} hidden`);
