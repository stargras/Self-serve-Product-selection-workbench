#!/usr/bin/env python3
"""Scan staged/tracked Git blobs, nested ZIPs and embedded ZIP base64. No values printed."""
import base64
import io
import json
import re
import subprocess
import sys
import zipfile
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[1]
MAX_BYTES = 64 * 1024 * 1024
rules = {
    'private-key': re.compile(r'-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----'),
    'github-token': re.compile(r'\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{50,})\b'),
    'cloud-access-key': re.compile(r'\b(?:AKIA|ASIA)[A-Z0-9]{16}\b'),
    'jwt': re.compile(r'\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b'),
    'credential-url': re.compile(r'https?://[^\s/<>:@]+:[^\s/<>@]+@'),
    'api-key': re.compile(r'\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}\b'),
}
literal = re.compile(
    r'''["']?(?:cookie|msToken|verifyFp|_lid|accessToken|apiKey|api_key|password|secret|client_secret)["']?\s*[:=]\s*(["'])([^\r\n]*?)\1''',
    re.I,
)
# Exact existing fictitious fixtures; do not exempt entire test directories.
synthetic = {'test-cookie=synthetic', 'synthetic-ms', 'synthetic-fp', 'synthetic-lid'}
findings, fixture_matches = [], []
objects = 0
byte_count = 0
seen_archives = set()

def add(label, rule, line=None):
    findings.append({'path': label, 'rule': rule, **({'line': line} if line else {})})

def scan(label, data, depth=0):
    global objects, byte_count
    objects += 1
    byte_count += len(data)
    if byte_count > MAX_BYTES or depth > 5:
        raise ValueError('Scan size/depth limit reached; review before increasing limit')
    if data.startswith(b'PK\x03\x04'):
        import hashlib
        digest = hashlib.sha256(data).hexdigest()
        if digest in seen_archives:
            return
        seen_archives.add(digest)
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            for info in archive.infolist():
                if info.is_dir():
                    continue
                if info.file_size + byte_count > MAX_BYTES:
                    raise ValueError('Archive exceeds scan limit')
                scan(f'{label}!{info.filename}', archive.read(info), depth + 1)
        return
    text = data.decode('utf-8', errors='replace')
    parts = PurePosixPath(label.replace('!', '/')).parts
    name = parts[-1]
    if ('.local' in parts or name in {'.env', 'config.local.json'} or
            (name.startswith('.env.') and not (name.endswith('.example') or name == '.env.example'))):
        add(label, 'private-runtime-file')
    for rule, pattern in rules.items():
        for match in pattern.finditer(text):
            add(label, rule, text.count('\n', 0, match.start()) + 1)
    for match in literal.finditer(text):
        value = match.group(2)
        if not value:
            continue
        # The npm package named "cookie" is not an authentication cookie.
        if name == 'package-lock.json' and re.match(r'"cookie"\s*:', match.group()) and re.fullmatch(r'[~^]?\d+\.\d+\.\d+', value):
            continue
        line = text.count('\n', 0, match.start()) + 1
        if value in synthetic and ('test/' in label or 'tests/' in label or label.endswith('/check-secrets.py')):
            fixture_matches.append({'path': label, 'line': line})
        else:
            add(label, 'nonempty-credential-literal', line)
    for match in re.finditer(r'UEsDB[A-Za-z0-9+/=\r\n]{60,}', text):
        decoded = base64.b64decode(re.sub(r'\s', '', match.group()), validate=True)
        scan(f'{label}!embedded-zip', decoded, depth + 1)

try:
    files = subprocess.check_output(['git', 'ls-files', '-z'], cwd=ROOT).decode().split('\0')
    files = [f for f in files if f]
    if not files:
        raise ValueError('No tracked/staged files: stage intended files with git add first')
    for file in files:
        data = subprocess.check_output(['git', 'show', f':{file}'], cwd=ROOT)
        scan(file, data)
    report = {
        'status': 'review-required' if findings else 'no-matches',
        'scope': 'Git index blobs, nested ZIPs, embedded ZIPs; not full Git history',
        'trackedFiles': len(files), 'scannedObjects': objects,
        'uniqueArchives': len(seen_archives), 'findings': findings,
        'knownSyntheticFixtures': fixture_matches,
        'limitations': 'Finite patterns only; not proof that no sensitive information exists.',
    }
    print(json.dumps(report, ensure_ascii=False, indent=2))
    sys.exit(1 if findings else 0)
except Exception as error:
    print(json.dumps({'status': 'scan-failed', 'errorType': type(error).__name__}))
    sys.exit(2)
