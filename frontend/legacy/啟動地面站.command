#!/bin/zsh
set -eu
cd "${0:A:h}"
python="$HOME/.satellight-venv/bin/python"
if [[ ! -x "$python" ]]; then
  python3 -m venv "$HOME/.satellight-venv"
  "$python" -m pip install -r requirements.txt
fi
if curl --silent --fail http://127.0.0.1:8765/info | grep -q '"sessions"'; then
  open http://127.0.0.1:8765
else
  (sleep 1; open http://127.0.0.1:8765) &
  exec "$python" -B server.py
fi
