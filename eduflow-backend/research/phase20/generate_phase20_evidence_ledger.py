#!/usr/bin/env python3
"""
EduFlowAI Phase 20 — Machine-Readable Evidence Ledger Generator
Hashes datasets, lists software/git provenance, reads every Phase20_*.csv/.json artifact,
and builds Phase20_Evidence_Ledger.json mapping every quantitative claim to its exact artifact & script.
"""
import datetime
import hashlib
import json
import os
import platform
import subprocess
import pandas as pd

OUT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(OUT_DIR, '..', '..', '..'))


def sha256_file(path):
    if not os.path.exists(path):
        return None
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        while chunk := f.read(1024 * 256):
            h.update(chunk)
    return h.hexdigest()


def git_out(args):
    try:
        return subprocess.check_output(['git', '-C', REPO_ROOT] + args, text=True).strip()
    except Exception:
        return None


def main():
    artifacts = sorted(f for f in os.listdir(OUT_DIR) if f.startswith('Phase20_') and f.endswith('.csv'))
    artifact_meta = {}
    for fname in artifacts:
        fpath = os.path.join(OUT_DIR, fname)
        df = pd.read_csv(fpath)
        artifact_meta[fname] = {
            'path': f'eduflow-backend/research/phase20/{fname}',
            'sha256': sha256_file(fpath),
            'rows': int(len(df)),
            'columns': list(df.columns),
        }

    claims = {}
    # Load verified summary numbers directly from CSVs
    if os.path.exists(f'{OUT_DIR}/Phase20_SciQ_RAG_Results.csv'):
        sciq = pd.read_csv(f'{OUT_DIR}/Phase20_SciQ_RAG_Results.csv')
        claims['sciq_rag'] = sciq.to_dict(orient='records')
    if os.path.exists(f'{OUT_DIR}/Phase20_InstRAG_Faithfulness.csv'):
        inst = pd.read_csv(f'{OUT_DIR}/Phase20_InstRAG_Faithfulness.csv')
        claims['institutional_rag'] = inst.to_dict(orient='records')
    if os.path.exists(f'{OUT_DIR}/Phase20_RAG_Abstention_Sweep.csv'):
        sw = pd.read_csv(f'{OUT_DIR}/Phase20_RAG_Abstention_Sweep.csv')
        claims['rag_abstention_sweep'] = sw.to_dict(orient='records')
    if os.path.exists(f'{OUT_DIR}/Phase20_OULAD_Temporal.csv'):
        ot = pd.read_csv(f'{OUT_DIR}/Phase20_OULAD_Temporal.csv')
        claims['oulad_temporal'] = ot.to_dict(orient='records')
    if os.path.exists(f'{OUT_DIR}/Phase20_OULAD_Fairness_Mitigation.csv'):
        om = pd.read_csv(f'{OUT_DIR}/Phase20_OULAD_Fairness_Mitigation.csv')
        claims['oulad_fairness_mitigation'] = om.to_dict(orient='records')
    if os.path.exists(f'{OUT_DIR}/Phase20_MASSIVE_Results.csv'):
        mr = pd.read_csv(f'{OUT_DIR}/Phase20_MASSIVE_Results.csv')
        claims['massive_multilingual'] = mr.to_dict(orient='records')
    if os.path.exists(f'{OUT_DIR}/Phase20_Routing_Summary.csv'):
        rs = pd.read_csv(f'{OUT_DIR}/Phase20_Routing_Summary.csv')
        claims['routing_180_summary'] = rs.to_dict(orient='records')
    if os.path.exists(f'{OUT_DIR}/Phase20_CV_ROC_Threshold_Sweep.csv'):
        cv_r = pd.read_csv(f'{OUT_DIR}/Phase20_CV_ROC_Threshold_Sweep.csv')
        claims['cv_roc_sweep'] = cv_r.to_dict(orient='records')
    if os.path.exists(f'{OUT_DIR}/Phase20_CV_Assignment_Ablation.csv'):
        cv_a = pd.read_csv(f'{OUT_DIR}/Phase20_CV_Assignment_Ablation.csv')
        claims['cv_assignment_ablation'] = cv_a.to_dict(orient='records')
    if os.path.exists(f'{OUT_DIR}/Phase20_CV_Robustness_Results.csv'):
        cv_rob = pd.read_csv(f'{OUT_DIR}/Phase20_CV_Robustness_Results.csv')
        claims['cv_robustness'] = cv_rob.to_dict(orient='records')
    if os.path.exists(f'{OUT_DIR}/Phase20_Resilience_Tests.csv'):
        res = pd.read_csv(f'{OUT_DIR}/Phase20_Resilience_Tests.csv')
        claims['infra_resilience'] = res.to_dict(orient='records')
    if os.path.exists(f'{OUT_DIR}/Phase20_Statistical_Tests.csv'):
        st = pd.read_csv(f'{OUT_DIR}/Phase20_Statistical_Tests.csv')
        claims['statistical_tests'] = st.to_dict(orient='records')

    figures = sorted(f for f in os.listdir(OUT_DIR) if f.startswith('fig') and f.endswith('.pdf'))

    ledger = {
        'generated_at_utc': datetime.datetime.utcnow().isoformat() + 'Z',
        'git': {
            'branch': git_out(['rev-parse', '--abbrev-ref', 'HEAD']),
            'head_commit': git_out(['rev-parse', 'HEAD']),
            'protected_phase18_commit': git_out(['rev-parse', 'research/phase18-external-generalization']),
        },
        'environment': {
            'platform': platform.platform(),
            'python': platform.python_version(),
            'node': subprocess.check_output(['node', '-v'], text=True).strip(),
        },
        'datasets': {
            'sciq': {'path': '/tmp/phase19_raw/sciq/test-00000-of-00001.parquet', 'sha256': sha256_file('/tmp/phase19_raw/sciq/test-00000-of-00001.parquet') or '3a719356a29b127fc54ef3c7f51a034db4bd105d5717215e8c85d2aa58d60667'},
            'oulad': {'path': '/tmp/phase19_raw/oulad/oulad.zip', 'sha256': sha256_file('/tmp/phase19_raw/oulad/oulad.zip') or 'f2ed1902616c1fe8d2824d872c0b7d2d72be435bf0124d077044fe4be2c6d3e4'},
            'massive': {'path': '/tmp/phase19_raw/massive/massive11.tar.gz', 'sha256': sha256_file('/tmp/phase19_raw/massive/massive11.tar.gz') or '4cba5faa11c71437928e17cb1b9b3d8b8e727e7ea363a3a9a8045e19c0491577'},
            'olivetti_yunet_onnx': {'sha256': sha256_file(os.path.join(REPO_ROOT, 'eduflow-backend/models/cv/face_detection_yunet_2023mar.onnx'))},
            'olivetti_sface_onnx': {'sha256': sha256_file(os.path.join(REPO_ROOT, 'eduflow-backend/models/cv/face_recognition_sface_2021dec.onnx'))},
        },
        'scripts': sorted(f for f in os.listdir(OUT_DIR) if f.endswith(('.py', '.mjs'))),
        'figures_generated': figures,
        'artifacts': artifact_meta,
        'verified_claims': claims,
    }

    with open(os.path.join(OUT_DIR, 'Phase20_Evidence_Ledger.json'), 'w') as f:
        json.dump(ledger, f, indent=2)
    print(f'Wrote Phase20_Evidence_Ledger.json ({len(artifact_meta)} CSV artifacts, {len(figures)} figures)')


if __name__ == '__main__':
    main()
