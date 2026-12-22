"""Roda o agente jev-ultrafast na aba JA ABERTA do Chrome (a logada), sem abrir nem fechar aba.

Uso: python rodar-na-aba.py <prefixo-da-url-da-aba> --goal "<meta>" [--goal ...]
Sem --goal, so lista as abas. Nao navega: a aba continua onde o dono deixou.
"""

import sys
import time

from browser_harness.admin import ensure_daemon
from browser_harness.helpers import cdp
from jev_ultrafast import Agent
from jev_ultrafast.browser import Browser

from escolher_aba import escolher


def abas():
    ensure_daemon()
    return [t for t in cdp("Target.getTargets")["targetInfos"] if t["type"] == "page"]


def anexar(self, url):
    ensure_daemon()
    self.target = escolher(abas(), url)
    self.session = cdp("Target.attachToTarget", targetId=self.target, flatten=True)["sessionId"]
    self.after_input = None
    self.call("Emulation.setFocusEmulationEnabled", enabled=True)


def soltar(self):
    # Nao fecha a aba do dono.
    self.target = None


if __name__ == "__main__":
    args = sys.argv[1:]
    if not args or args[0].startswith("--"):
        raise SystemExit("Uso: python rodar-na-aba.py <prefixo-url> --goal <meta>")
    prefixo = args[0]
    metas = [args[i + 1] for i, a in enumerate(args) if a == "--goal"]
    if not metas:
        for t in abas():
            print(t["url"])
        raise SystemExit(0)
    Browser.__init__ = anexar
    Browser.close = soltar
    with Agent(prefixo, metas) as agent:
        for state in agent.run():
            print(f"{state['elapsed_ms']:>5} ms  {len(state['history'])} actions  {state['status']}")
        print(state["page"]["url"])
