#!/usr/bin/env python3
"""Release helpers for a packed plugin: a standalone distribution repository and a dsh-market entry.

  export  Unpack the plugin's tarballs (from `dshw pack`, not --local) into <to>/packages/<dir>/ and
          write a root README, LICENSE and the bundle's screenshots.json. The result is the public
          repository users and the dsh-market registry read: the bundle's package.json declares
          `dsh.bundle`, and the release tarball is attached to a GitHub Release of that repository.
  market  Write the registry entry for github.com/awesome-dsh-plugin/awesome-dsh-plugin
          (data/plugins/<owner>__<repo>--packages-<bundle>.yml), following its contributing.md:
          url, name, category, description.en (one line, ends with a period), optional zh,
          icon (GitHub-hosted raster) and a tag-pinned release tarball.

Nothing here pushes, publishes or opens a pull request; those steps belong to the user.
"""
import argparse
import json
import os
import re
import shutil
import sys
import tarfile

CATEGORIES = {'agi', 'ui', 'usage', 'theme', 'model', 'identity', 'session', 'memory', 'tools', 'wsl',
              'browser', 'vision', 'voice', 'docs', 'skill', 'workflow', 'git', 'notify', 'dev',
              'security', 'remote', 'market', 'fun'}

MIT = """MIT License

Copyright (c) {year} {holder}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
"""


def credit_badge(url: str) -> str:
    return f'[![Made with DSHW](https://img.shields.io/badge/made%20with-DSHW-6f42c1)]({url})'


def github(repo: str) -> tuple[str, str]:
    m = re.fullmatch(r'(?:git\+)?https://github\.com/([\w.-]+)/([\w.-]+?)(?:\.git)?/?', repo or '')
    if not m:
        sys.exit(f'dshw: DIST_REPO "{repo}" is not https://github.com/<owner>/<repo>; set it with dshw set <name> DIST_REPO <url>')
    return m.group(1), m.group(2)


def tgz_name(scope: str, d: str, version: str) -> str:
    return f'{scope[1:]}-dsh-{d}-{version}.tgz'


def export(a) -> int:
    dirs = a.dirs.split()
    packages = os.path.join(a.to, 'packages')
    shutil.rmtree(packages, ignore_errors=True)
    os.makedirs(packages)
    manifests = {}
    for d in dirs:
        tgz = os.path.join(a.dist, tgz_name(a.scope, d, a.version))
        if not os.path.exists(tgz):
            sys.exit(f'dshw export: {tgz} is missing; run dshw pack (without --local) first')
        dst = os.path.join(packages, d)
        with tarfile.open(tgz) as tf:
            for member in tf.getmembers():
                if not member.name.startswith('package/') or '..' in member.name.split('/'):
                    continue
                member.name = member.name[len('package/'):]
                tf.extract(member, dst, filter='data')
        with open(os.path.join(dst, 'package.json'), encoding='utf-8') as fh:
            manifests[d] = json.load(fh)
        if any(str(v).startswith('file:') for v in manifests[d].get('dependencies', {}).values()):
            sys.exit(f'dshw export: {tgz} was packed with --local (file: dependencies); run dshw pack without --local')

    bundle = os.path.join(packages, a.bundle_dir)
    assets = os.path.join(a.plugin_dir, 'assets')
    shots = sorted(f for f in os.listdir(os.path.join(assets, 'screenshots'))
                   if f.lower().endswith(('.png', '.jpg', '.jpeg', '.webp'))) if os.path.isdir(os.path.join(assets, 'screenshots')) else []
    if shots:
        os.makedirs(os.path.join(bundle, 'assets', 'screenshots'), exist_ok=True)
        for f in shots[:8]:
            shutil.copy2(os.path.join(assets, 'screenshots', f), os.path.join(bundle, 'assets', 'screenshots', f))
        with open(os.path.join(bundle, 'screenshots.json'), 'w', encoding='utf-8') as fh:
            json.dump([f'assets/screenshots/{f}' for f in shots[:8]], fh, indent=1)
            fh.write('\n')
    if os.path.exists(os.path.join(assets, 'icon-180.png')):
        os.makedirs(os.path.join(bundle, 'assets'), exist_ok=True)
        shutil.copy2(os.path.join(assets, 'icon-180.png'), os.path.join(bundle, 'assets', 'icon-180.png'))

    owner, repo = github(a.dist_repo)
    bundle_pkg = manifests[a.bundle_dir]['name']
    release = f'https://github.com/{owner}/{repo}/releases/download/v{a.version}/{tgz_name(a.scope, a.bundle_dir, a.version)}'
    credit = f'{credit_badge(a.credit_url)}\n\n' if a.credit_url else ''
    title = a.title_en + (f'（{a.title_zh}）' if a.title_zh else '')
    lines = [f'# {title}', '', credit + a.desc_en]
    if a.desc_zh:
        lines += ['', a.desc_zh]
    if shots:
        lines += ['', f'![{a.title_en}](packages/{a.bundle_dir}/assets/screenshots/{shots[0]})']
    lines += ['', '## Install / 安装', '',
              f'Requires DeepSeek Harness `{a.dsh_range}`. / 需要 DeepSeek Harness `{a.dsh_range}`。', '',
              '```sh', f'dsh plugin --profile web add {bundle_pkg}', '```', '',
              f'Or download the bundle tarball from the [v{a.version} release]({release}) and run '
              f'`dsh plugin --profile web add ./{tgz_name(a.scope, a.bundle_dir, a.version)}`. Then switch on '
              f'**{a.title_en}** in **Plugins**. / 或从 Release 下载 tarball 后用 `dsh plugin add` 安装，再在「插件」页打开 **{a.title_en}**。',
              '', '## Packages / 包', '', '| Package | Description |', '|:--|:--|']
    for d in dirs:
        m = manifests[d]
        lines.append(f'| [`{m["name"]}`](packages/{d}) | {m.get("description", "")} |')
    lines += ['', 'Each package has its own README in `packages/<dir>/`. / 各包说明见 `packages/<dir>/README.md`。']
    if a.credit_url:
        lines += ['', '## Made with DSHW', '',
                  f'Built in [DSHW]({a.credit_url}), a Claude Code workspace for DeepSeek Harness plugins: it builds the '
                  f'plugin inside the DSH source at a pinned version and packs it for release. / 用 [DSHW]({a.credit_url}) '
                  '开发：在指定版本的 DSH 源码里构建插件并打包发布的 Claude Code 工作间。']
    lines += ['', '## License', '', f'{a.license}' + (' — see [LICENSE](LICENSE).' if a.license else '')]
    with open(os.path.join(a.to, 'README.md'), 'w', encoding='utf-8') as fh:
        fh.write('\n'.join(lines) + '\n')
    if a.license == 'MIT' and not os.path.exists(os.path.join(a.to, 'LICENSE')):
        with open(os.path.join(a.to, 'LICENSE'), 'w', encoding='utf-8') as fh:
            fh.write(MIT.format(year=a.year, holder=a.author or owner))
    print(f'exported {len(dirs)} packages to {a.to}')
    print(f'  release asset: {os.path.join(a.dist, tgz_name(a.scope, a.bundle_dir, a.version))}  →  tag v{a.version}')
    print(f'  screenshots: {len(shots[:8])}' + ('' if shots else f' (add PNGs to {assets}/screenshots/ for the storefront)'))
    return 0


def quote(text: str) -> str:
    return "'" + text.replace("'", "''") + "'"


def market(a) -> int:
    owner, repo = github(a.dist_repo)
    if a.category not in CATEGORIES:
        sys.exit(f'dshw market: category "{a.category}" is not one of {" ".join(sorted(CATEGORIES))}')
    desc = a.desc_en.strip()
    if '\n' in desc or not desc.endswith('.'):
        sys.exit('dshw market: DESC_EN must be one line ending with a period')
    sub = f'packages/{a.bundle_dir}'
    url = f'https://github.com/{owner}/{repo}/tree/main/{sub}'
    slug = f'{owner}__{repo}--{sub.replace("/", "-")}'
    lines = [f'url: {url}', f'name: {owner}/{repo}#{a.bundle_dir}', f'category: {a.category}', 'description:',
             f'  en: {quote(desc)}']
    if a.desc_zh:
        lines.append(f'  zh: {quote(a.desc_zh.strip())}')
    if os.path.exists(os.path.join(a.plugin_dir, 'assets', 'icon-180.png')):
        lines.append(f'icon: https://raw.githubusercontent.com/{owner}/{repo}/main/{sub}/assets/icon-180.png')
    lines.append(f'tarball: https://github.com/{owner}/{repo}/releases/download/v{a.version}/{tgz_name(a.scope, a.bundle_dir, a.version)}')
    os.makedirs(a.out, exist_ok=True)
    path = os.path.join(a.out, f'{slug}.yml')
    with open(path, 'w', encoding='utf-8') as fh:
        fh.write('\n'.join(lines) + '\n')
    print(path)
    return 0


def main() -> int:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest='cmd', required=True)
    for name in ('export', 'market'):
        p = sub.add_parser(name)
        for opt in ('plugin-dir', 'dirs', 'bundle-dir', 'scope', 'version', 'dist-repo', 'desc-en'):
            p.add_argument(f'--{opt}', required=True)
        p.add_argument('--desc-zh', default='')
        if name == 'export':
            for opt in ('dist', 'to', 'title-en', 'dsh-range'):
                p.add_argument(f'--{opt}', required=True)
            for opt in ('title-zh', 'license', 'author', 'credit-url', 'year'):
                p.add_argument(f'--{opt}', default='')
        else:
            p.add_argument('--category', required=True)
            p.add_argument('--out', required=True)
    a = ap.parse_args()
    return export(a) if a.cmd == 'export' else market(a)


if __name__ == '__main__':
    sys.exit(main())
