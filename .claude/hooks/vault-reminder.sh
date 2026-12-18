#!/bin/bash
# UserPromptSubmit hook: reminds Claude to sync the Obsidian vault (recon/) when a message
# mentions a file or a decision, or when the vault inbox has files waiting.
input=$(cat)
dir="${CLAUDE_PROJECT_DIR:-$(pwd)}"
prompt=$(printf '%s' "$input" | /usr/bin/python3 -c 'import sys,json
try: print(json.load(sys.stdin).get("prompt",""))
except Exception: print("")' 2>/dev/null)
inbox=$(find "$dir/recon/00 Inbox" -type f ! -name 'README.md' ! -name '.*' 2>/dev/null | wc -l | tr -d ' ')
hit=0
if printf '%s' "$prompt" | grep -Eiq '(@[~/.A-Za-z]|\.(docx?|pdf|xlsx?|csv|pptx?|drawio|md|txt|png|jpe?g)\b|\b(decided|decision|minutes|MoM|we agreed|new rule|sync the vault|vault)\b)'; then hit=1; fi
if [ "$hit" = 1 ] || [ "${inbox:-0}" -gt 0 ]; then
  echo "Vault sync: if this message brings new CAMS Recon information (a shared file, a decision, a changed rule), update the Obsidian vault in recon/ this turn using .claude/skills/vault-sync/SKILL.md. Files waiting in recon/00 Inbox: ${inbox:-0}."
fi
exit 0
