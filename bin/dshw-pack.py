#!/usr/bin/env python3
"""Pack a plugin's packages, built inside ./DSH, as standalone installable tarballs.

In the DSH source checkout the packages are named @deepseek-ai/dsh-<dir> and depend on each other with
`workspace:` ranges, as the repository's tooling requires. This copies each built package out of
./DSH, renames every package of the plugin to <scope>/dsh-<dir> consistently (package.json,
bundle patch, built JS including typert type symbols, type declarations), replaces `workspace:`
ranges with npm versions, and runs `npm pack`.

Usage: dshw-pack.py --tree DSH --group G --dirs "a b" --scope @x --version V --dsh-version DV
                    --dsh-range R --cordis R --schemastery R --out DIR
                    [--repo URL] [--author A] [--license L] [--plugin-dir plugins/<name>/packages] [--local]
`--local` points the plugin's own dependencies at the sibling tarballs (file:) so the bundle
tarball installs without a registry; without it they are exact versions for an npm publish.
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys

TEXT = ('.js', '.mjs', '.cjs', '.ts', '.tsx', '.json', '.yml', '.yaml', '.md')
SKIP_DIRS = {'node_modules', 'tests'}


def credit(pkg_dir: str, url: str) -> None:
    """Put a "Made with DSHW" badge under the first H1 of the package READMEs (the shipped copies only:
    the sources in ./DSH keep the layout DSH's README gates check)."""
    badge = f'[![Made with DSHW](https://img.shields.io/badge/made%20with-DSHW-6f42c1)]({url})'
    for name in ('README.md', 'README.zh.md'):
        path = os.path.join(pkg_dir, name)
        if not os.path.exists(path):
            continue
        with open(path, encoding='utf-8') as fh:
            lines = fh.read().split('\n')
        if any('made%20with-DSHW' in line for line in lines):
            continue
        at = next((i for i, line in enumerate(lines) if line.startswith('# ')), None)
        if at is None:
            lines[0:0] = [badge, '']
        else:
            lines[at + 1:at + 1] = ['', badge]
        with open(path, 'w', encoding='utf-8') as fh:
            fh.write('\n'.join(lines))


def main() -> int:
    ap = argparse.ArgumentParser()
    for name in ('tree', 'group', 'dirs', 'scope', 'version', 'dsh-version', 'dsh-range', 'cordis',
                 'schemastery', 'out'):
        ap.add_argument(f'--{name}', required=True)
    for name in ('repo', 'author', 'license', 'plugin-dir', 'credit-url'):
        ap.add_argument(f'--{name}', default='')
    ap.add_argument('--local', action='store_true')
    a = ap.parse_args()
    if not re.fullmatch(r'@[a-z0-9][a-z0-9._-]*', a.scope):
        sys.exit(f'dshw pack: PKG_SCOPE "{a.scope}" is not an npm scope such as @api4ward')

    dirs = a.dirs.split()
    old = {d: f'@deepseek-ai/dsh-{d}' for d in dirs}
    new = {d: f'{a.scope}/dsh-{d}' for d in dirs}
    # One pattern for all names; the lookahead keeps @deepseek-ai/dsh-calc from matching inside dsh-calc-bundle.
    pattern = re.compile('(' + '|'.join(re.escape(n) for n in sorted(old.values(), key=len, reverse=True)) + r')(?![\w-])')
    rename = {old[d]: new[d] for d in dirs}

    stage = os.path.join(a.out, 'stage')
    shutil.rmtree(stage, ignore_errors=True)
    os.makedirs(stage)
    tarball = {d: os.path.join(a.out, f'{new[d][1:].replace("/", "-")}-{a.version}.tgz') for d in dirs}

    for d in dirs:
        src = os.path.join(a.tree, 'packages', a.group, d)
        if not os.path.isdir(os.path.join(src, 'lib')):
            sys.exit(f'dshw pack: {src}/lib is missing; run dshw build first')
        dst = os.path.join(stage, d)
        shutil.copytree(src, dst, ignore=lambda _dir, names: [n for n in names if n in SKIP_DIRS or n.endswith('.tsbuildinfo')])
        for root, _subdirs, files in os.walk(dst):
            for f in files:
                if not f.endswith(TEXT):
                    continue
                path = os.path.join(root, f)
                with open(path, encoding='utf-8') as fh:
                    text = fh.read()
                renamed = pattern.sub(lambda m: rename[m.group(1)], text)
                if renamed != text:
                    with open(path, 'w', encoding='utf-8') as fh:
                        fh.write(renamed)

        if a.credit_url:
            credit(dst, a.credit_url)

        manifest = os.path.join(dst, 'package.json')
        with open(manifest, encoding='utf-8') as fh:
            pkg = json.load(fh)
        pkg['version'] = a.version
        pkg.pop('scripts', None)
        pkg.pop('devDependencies', None)
        # The DSH repository is not where these packages come from: use the owner's repository, or none.
        pkg.pop('repository', None)
        pkg.pop('homepage', None)
        pkg.pop('bugs', None)
        if a.repo:
            pkg['repository'] = {'type': 'git', 'url': a.repo, **({'directory': f'{a.plugin_dir}/{d}'} if a.plugin_dir else {})}
        if a.author:
            pkg['author'] = a.author
        if a.license:
            pkg['license'] = a.license
        pkg['engines'] = {**pkg.get('engines', {}), 'dsh': a.dsh_range}
        own = {new[x]: x for x in dirs}
        for section in ('dependencies', 'peerDependencies', 'optionalDependencies'):
            deps = pkg.get(section)
            if not deps:
                continue
            for dep, spec in list(deps.items()):
                if dep in own:
                    deps[dep] = f'file:{tarball[own[dep]]}' if a.local and section == 'dependencies' else a.version
                elif not spec.startswith('workspace:'):
                    continue
                elif dep == '@deepseek-ai/cordis':
                    deps[dep] = a.cordis
                elif dep == '@deepseek-ai/schemastery':
                    deps[dep] = a.schemastery
                elif dep.startswith('@deepseek-ai/'):
                    deps[dep] = a.dsh_range if section == 'peerDependencies' else a.dsh_version
                else:
                    sys.exit(f'dshw pack: {pkg["name"]} has workspace dependency {dep} with no npm mapping')
        leftover = [f'{s}:{k}' for s in ('dependencies', 'peerDependencies') for k, v in pkg.get(s, {}).items() if v.startswith('workspace:')]
        if leftover:
            sys.exit(f'dshw pack: unresolved workspace ranges in {pkg["name"]}: {leftover}')
        with open(manifest, 'w', encoding='utf-8') as fh:
            json.dump(pkg, fh, indent=2, ensure_ascii=False)
            fh.write('\n')

    for d in dirs:
        subprocess.run(['npm', 'pack', os.path.join(stage, d), '--pack-destination', a.out, '--silent'],
                       check=True, stdout=subprocess.DEVNULL)
        if not os.path.exists(tarball[d]):
            sys.exit(f'dshw pack: expected {tarball[d]}')
        print(tarball[d])
    return 0


if __name__ == '__main__':
    sys.exit(main())
