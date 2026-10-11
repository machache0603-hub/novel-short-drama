#!/usr/bin/env python3
"""One-off offline filesystem migration. Dry-run by default; stop the backend and
back up data before --apply. Asset IDs, bytes, owners and generation snapshots stay
unchanged. Run once after deploying task-title generation naming.
"""
import argparse
from collections import defaultdict
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile
import unicodedata

MEDIA_EXTS = set('.png .jpg .jpeg .webp .gif .avif .svg .bmp .mp4 .webm .mov .mkv .avi .m4v .mp3 .wav .ogg .m4a .flac .aac'.split())


def filename(title, ext):
    name = title.strip()
    suffix = Path(name).suffix
    if suffix.lower() in MEDIA_EXTS:
        name = name[:-len(suffix)]
    name = ''.join('_' if unicodedata.category(c) == 'Cc' or c in '/\\:*?"<>|' else c for c in name).strip('. ')
    while len(name.encode()) > 200:
        name = name[:-1]
    return (name.strip() or '未命名产物') + ext


def atomic_json(path, value):
    original = path.stat()
    mode = original.st_mode & 0o777
    fd, temp = tempfile.mkstemp(prefix='.rename-', dir=path.parent)
    try:
        with os.fdopen(fd, 'w') as f:
            json.dump(value, f, ensure_ascii=False, separators=(',', ':'))
            f.flush()
            os.fsync(f.fileno())
        os.chown(temp, original.st_uid, original.st_gid)
        os.chmod(temp, mode)
        os.replace(temp, path)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)


def walk(value):
    if isinstance(value, dict):
        yield value
        for item in value.values():
            yield from walk(item)
    elif isinstance(value, list):
        for item in value:
            yield from walk(item)


def plan(root):
    assets, workflows = root / 'assets', root / 'workflow'
    meta_path = assets / '.assets-meta.json'
    meta = json.loads(meta_path.read_text())
    records = {}
    for key, entry in meta.items():
        owner = entry.get('ownerId', 1)
        prefix = f'{owner}|'
        nested = key.startswith(prefix)
        rel = key[len(prefix):] if nested else key
        base = assets / '.users' / str(owner) if nested else assets
        path = base / rel
        if not path.resolve().is_relative_to(base.resolve()) or path.is_symlink():
            raise ValueError('unsafe asset path')
        ident = (owner, entry['id'])
        if ident in records:
            raise ValueError('duplicate asset id')
        records[ident] = dict(key=key, rel=rel, base=base, path=path, prefix=prefix if nested else '')

    docs = {p: json.loads(p.read_text()) for p in workflows.rglob('*.json')
            if p.name.startswith(('wf_', 'rn_')) or p.name == 'example-canvas.json'}
    claims = defaultdict(set)
    for p, doc in docs.items():
        if not p.name.startswith('wf_') or 'workflow' not in doc:
            continue
        owner = doc.get('ownerId', 1)
        nodes = doc['workflow'].get('nodes') or []
        by_id = {n['id']: n for n in nodes}
        def claim(node, asset_id):
            if not asset_id or not node or node.get('autoOutputFor') or node.get('imageDisplayOnly') or node.get('mediaDisplayOnly'):
                return
            claims[(owner, asset_id)].add(node.get('title') or '')
        for node in nodes:
            for version in node.get('imageHistory') or []:
                if version.get('source') == 'generated':
                    claim(node, (version.get('attachment') or {}).get('assetId'))
            if node.get('role') in ('video', 'audio'):
                for result in node.get('resultHistory') or []:
                    claim(node, (result.get('state') or {}).get('outputAssetId'))
        runs = list(doc.get('runs') or []) + [doc.get('lastRun') or {}]
        run_dir = p.parent / '.runs' / doc['workflow']['id']
        runs += [value for file, value in docs.items() if file.parent == run_dir]
        for run in runs:
            for node_id, state in (run.get('states') or {}).items():
                node = by_id.get(node_id)
                if node and node.get('role') in ('video', 'audio'):
                    claim(node, state.get('outputAssetId'))

    used = {record['path'] for record in records.values()}
    changes, skipped = [], defaultdict(int)
    for ident, titles in sorted(claims.items()):
        if len(titles) != 1:
            skipped['ambiguous_titles'] += 1
            continue
        record = records.get(ident)
        if not record or not record['path'].is_file():
            skipped['missing_assets'] += 1
            continue
        old = record['path']
        if old.suffix.lower() not in MEDIA_EXTS:
            skipped['non_media'] += 1
            continue
        name = filename(next(iter(titles)), old.suffix.lower())
        # Already aligned (including a collision number): repeated runs are safe.
        stem, ext = os.path.splitext(name)
        if old.name == name or re.fullmatch(re.escape(stem) + r' \([1-9][0-9]*\)' + re.escape(ext), old.name):
            target = old
        else:
            target = old.with_name(name)
            num = 2
            while target in used or target.exists():
                target = old.with_name(f'{stem} ({num}){ext}')
                num += 1
        used.add(target)
        changes.append(dict(record, owner=ident[0], id=ident[1], target=target,
                            new_key=record['prefix'] + target.relative_to(record['base']).as_posix()))

    names = {(c['owner'], c['id']): c['target'].name for c in changes}
    changed_docs = {}
    for path, doc in docs.items():
        parts = path.relative_to(workflows).parts
        owner = int(parts[1]) if parts[0] == '.users' else doc.get('ownerId', 1)
        if path.name == 'example-canvas.json':
            owner = doc.get('sourceUserId', owner)
        changed = False
        for obj in walk(doc):
            name = names.get((owner, obj.get('assetId')))
            if name and 'name' in obj and obj['name'] != name:
                obj['name'] = name
                changed = True
            # Only rewrite the generated video result's display path, not prompts/logs.
            name = names.get((owner, obj.get('outputAssetId')))
            output = obj.get('output', '')
            if name and isinstance(output, str) and output.startswith('【视频产物】'):
                updated = re.sub(r'「工作流产物/[^」]*」', lambda _: f'「工作流产物/{name}」', output, count=1)
                if updated != output:
                    obj['output'] = updated
                    changed = True
        if changed:
            changed_docs[path] = doc
    return meta_path, meta, changes, changed_docs, dict(skipped)


def migrate(root, apply=False):
    meta_path, meta, changes, docs, skipped = plan(root)
    moves = [c for c in changes if c['path'] != c['target']]
    report = dict(matched=len(changes), renamed=len(moves), updated_documents=len(docs), skipped=skipped)
    if not apply:
        return report
    # Caller must keep the backend stopped. Preserve bytes and verify every move.
    hashes = {(c['owner'], c['id']): hashlib.sha256(c['path'].read_bytes()).digest() for c in changes}
    for c in moves:
        os.link(c['path'], c['target'])  # fails rather than overwrites any existing file
        c['path'].unlink()
        meta[c['new_key']] = meta.pop(c['key'])
    atomic_json(meta_path, meta)
    for path, doc in docs.items():
        atomic_json(path, doc)
    for c in changes:
        if hashlib.sha256(c['target'].read_bytes()).digest() != hashes[(c['owner'], c['id'])]:
            raise RuntimeError('asset bytes changed')
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('data_root', type=Path)
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    print(json.dumps(migrate(args.data_root, args.apply), ensure_ascii=False))
