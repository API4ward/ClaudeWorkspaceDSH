#!/usr/bin/env python3
"""Claude Code hooks for the working plugin (wired in .claude/settings.json).

  dshw-hook.py prompt   UserPromptSubmit: tells Claude the working plugin, or that none is set
                        (Claude then reminds the user to /create or /resume), and whether the
                        workspace settings (DSH version, package owner) were confirmed.
  dshw-hook.py edit     PreToolUse on Edit|Write|NotebookEdit: inside this workspace,
                        - ./DSH (downloaded DSH source) is never edited by hand: `dshw sync` writes it;
                        - with a working plugin, only plugins/<working>/ may be edited;
                        - without one, plugin sources (plugins/*) are not edited until /create or /resume.
                        Paths outside the workspace (memory, scratchpad) are not checked.
"""
import json
import os
import re
import sys

WS = os.path.realpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))


def working():
    try:
        with open(os.path.join(WS, '.dshw', 'working')) as fh:
            name = fh.read().strip()
        return name if name and os.path.isfile(os.path.join(WS, 'plugins', name, 'plugin.env')) else None
    except OSError:
        return None


def env_value(key):
    try:
        with open(os.path.join(WS, 'workspace.env')) as fh:
            m = re.search(rf'^{key}="?([^"\n]*)"?', fh.read(), re.M)
        return m.group(1) if m else ''
    except OSError:
        return ''


def within(path, root):
    return path == root or path.startswith(root + os.sep)


def prompt():
    w = working()
    lines = []
    if env_value('CONFIGURED') != 'yes':
        lines.append('[dshw] Workspace settings are not confirmed (workspace.env CONFIGURED != yes). Before creating '
                     'a plugin, ask the user to set the DSH version and package owner (scope, author, repository, '
                     'license), then run `bin/dshw init ...` — see the /create skill.')
    if w:
        lines.append(f'[dshw] Working plugin: {w} (plugins/{w}/), DSH {env_value("DSH_VERSION")}. '
                     f'Edit code only under plugins/{w}/; ./DSH is built by `bin/dshw build`, never edited by hand.')
    else:
        lines.append('[dshw] No working plugin is set. If the user asks for plugin work, remind them to enter '
                     'development mode with /create <plugin> <description> or /resume <plugin> (see /help).')
    print(json.dumps({'hookSpecificOutput': {'hookEventName': 'UserPromptSubmit', 'additionalContext': '\n'.join(lines)}}))


def deny(reason):
    print(json.dumps({'hookSpecificOutput': {'hookEventName': 'PreToolUse', 'permissionDecision': 'deny',
                                             'permissionDecisionReason': reason}}))


def edit():
    data = json.load(sys.stdin)
    tool_input = data.get('tool_input') or {}
    raw = tool_input.get('file_path') or tool_input.get('notebook_path')
    if not raw:
        return
    path = os.path.realpath(os.path.join(data.get('cwd') or WS, raw))
    if not within(path, WS):
        return
    if within(path, os.path.join(WS, 'DSH')):
        deny('./DSH is the downloaded DSH source, not our code. Change the plugin under plugins/<name>/ and run '
             '`bin/dshw build` (it syncs into ./DSH); `bin/dshw dsh reset` restores ./DSH.')
        return
    w = working()
    if w:
        if not within(path, os.path.join(WS, 'plugins', w)):
            deny(f'Development mode: working plugin is {w}; code changes are limited to plugins/{w}/. '
                 f'To change workspace tooling or another plugin, ask the user (they can /resume another plugin, '
                 f'or run `bin/dshw leave` to leave development mode).')
    elif within(path, os.path.join(WS, 'plugins')):
        deny('No working plugin is set. Ask the user to run /create <plugin> <description> or /resume <plugin> first.')


if __name__ == '__main__':
    {'prompt': prompt, 'edit': edit}[sys.argv[1]]()
