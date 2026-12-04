#!/usr/bin/env python3
"""Copy one plugin's packages into the DSH source checkout and register them there.

Usage: dshw-sync.py --dsh DSH --group G --src plugins/<name>/packages [--plugin <name>]

The plugin's sources live in plugins/<name>/packages/<dir>/ (DSH repository conventions:
@deepseek-ai/dsh-<dir>, workspace: dependencies). ./DSH is a downloaded DSH release and is not our
code; this script is the only thing that writes into it:

  1. rsync each package to DSH/packages/<group>/<dir>/ (node_modules, lib, *.tsbuildinfo excluded)
  2. tsconfig.base.json      "paths": "@deepseek-ai/dsh-<dir>": ["./packages/<group>/<dir>/src"]
  3. tsconfig.host.json      references: Host packages (no `dsh.client` in package.json)
     tsconfig.client.json    references: Client packages (`dsh.client`)
  4. scripts/experimental-package-policy.ts  EXPERIMENTAL_PACKAGE_NAME_EXCEPTIONS (group experimental)

Every step is idempotent. Packages synced earlier for this plugin but since deleted from its
packages/ directory are removed from DSH together with their registrations
(state: DSH/.dshw-sync.json, which `git clean` in DSH also removes).
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys

EXCLUDES = ['--exclude', 'node_modules', '--exclude', 'lib', '--exclude', '*.tsbuildinfo', '--exclude', '.DS_Store']


def read(path):
    with open(path, encoding='utf-8') as fh:
        return fh.read()


def write(path, text):
    with open(path, 'w', encoding='utf-8') as fh:
        fh.write(text)


def insert_after(path, anchor, line, present):
    """Insert `line` after the first line matching `anchor` unless `present` already occurs."""
    text = read(path)
    if present in text:
        return False
    match = re.search(anchor, text, re.M)
    if match is None:
        sys.exit(f'dshw sync: anchor {anchor!r} not found in {path}; this DSH version lays the file out differently')
    end = text.index('\n', match.end()) + 1
    write(path, text[:end] + line + '\n' + text[end:])
    return True


def insert_before(path, anchor, line, present):
    text = read(path)
    if present in text:
        return False
    match = re.search(anchor, text, re.M)
    if match is None:
        sys.exit(f'dshw sync: anchor {anchor!r} not found in {path}; this DSH version lays the file out differently')
    write(path, text[:match.start()] + line + '\n' + text[match.start():])
    return True


def drop_lines(path, needle):
    text = read(path)
    kept = [l for l in text.split('\n') if needle not in l]
    if len(kept) != text.count('\n') + 1:
        write(path, '\n'.join(kept))


def register(dsh, group, d, name, client):
    rel = f'./packages/{group}/{d}'
    insert_after(os.path.join(dsh, 'tsconfig.base.json'), r'^\s*"paths": \{', f'      "{name}": ["{rel}/src"],', f'"{name}":')
    face = 'tsconfig.client.json' if client else 'tsconfig.host.json'
    insert_after(os.path.join(dsh, face), r'^\s*"references": \[', f'    {{ "path": "{rel}" }},', f'"path": "{rel}"')
    if group == 'experimental':
        insert_before(os.path.join(dsh, 'scripts/experimental-package-policy.ts'), r'^\} satisfies Record<`packages/experimental/',
                      f"  'packages/experimental/{d}': '{name}',", f"'packages/experimental/{d}':")


def unregister(dsh, group, d, name):
    rel = f'./packages/{group}/{d}'
    drop_lines(os.path.join(dsh, 'tsconfig.base.json'), f'"{name}": ["{rel}/src"]')
    for face in ('tsconfig.host.json', 'tsconfig.client.json'):
        drop_lines(os.path.join(dsh, face), f'"path": "{rel}"')
    drop_lines(os.path.join(dsh, 'scripts/experimental-package-policy.ts'), f"'packages/experimental/{d}': '{name}'")
    shutil.rmtree(os.path.join(dsh, 'packages', group, d), ignore_errors=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dsh', required=True)
    ap.add_argument('--group', required=True)
    ap.add_argument('--src', required=True)
    ap.add_argument('--plugin', required=True)
    a = ap.parse_args()
    dsh = os.path.abspath(a.dsh)
    state_path = os.path.join(dsh, '.dshw-sync.json')
    state = json.loads(read(state_path)) if os.path.exists(state_path) else {}

    current = {}
    for d in sorted(os.listdir(a.src)):
        manifest_path = os.path.join(a.src, d, 'package.json')
        if not os.path.isfile(manifest_path):
            continue
        manifest = json.loads(read(manifest_path))
        name = manifest['name']
        if name != f'@deepseek-ai/dsh-{d}':
            sys.exit(f'dshw sync: {manifest_path} is named {name}; DSH requires @deepseek-ai/dsh-{d} for packages/{a.group}/{d}')
        client = isinstance(manifest.get('dsh'), dict) and 'client' in manifest['dsh']
        dst = os.path.join(dsh, 'packages', a.group, d)
        os.makedirs(dst, exist_ok=True)
        subprocess.run(['rsync', '-a', '--delete', *EXCLUDES, os.path.join(a.src, d) + '/', dst + '/'], check=True)
        register(dsh, a.group, d, name, client)
        current[d] = {'name': name, 'group': a.group}
        print(f'sync {d} → packages/{a.group}/{d}' + (' (client)' if client else ''))

    for d, info in state.get(a.plugin, {}).items():
        if d not in current:
            unregister(dsh, info['group'], d, info['name'])
            print(f'removed {d} (no longer in {a.src})')

    state[a.plugin] = current
    write(state_path, json.dumps(state, indent=2) + '\n')


if __name__ == '__main__':
    main()
