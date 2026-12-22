---
name: svn
description: Trabalhar em cópia de trabalho SVN como o dono, respeitando os locks da equipe (svn:needs-lock) — conferir quem trava um arquivo, travar antes de editar, sincronizar (update), entregar (commit, que solta os locks) e soltar locks esquecidos. Use sempre que for editar, travar, destravar, sincronizar ou commitar arquivo num projeto SVN (pasta com .svn, svn://, TortoiseSVN), ao preparar task de edição para worker num projeto SVN, ou quando o usuário perguntar por locks.
---

# SVN com locks

Você usa o SVN **como o dono**: credencial já salva (não passe `--username`/`--password`), e os locks da
equipe valem para você como para ele. Arquivo com `svn:needs-lock` fica somente-leitura até alguém travá-lo.

Tudo passa pelo script (sempre `--non-interactive`, nunca `--force`):

```
# svnps = powershell -NoProfile -ExecutionPolicy Bypass -File '{{SKILLS_DIR}}\svn\svn.ps1'   (digite o prefixo inteiro, com as aspas simples; vale na ferramenta Bash e na PowerShell. NAO use `& $svn`: quebra no Bash. `svnps` e so o apelido deste texto: nao e o svn.exe)
svnps checar <arquivos...>                 # local (modified...), needs-lock e dono do lock no servidor
svnps meus [pastas...]                     # meus locks (desta cópia e de outras); padrão: pasta atual
svnps travar <arquivos...> -Mensagem "..." # update + confere dono + lock. Tudo ou nada: se 1 é de outra pessoa, não trava nenhum
svnps soltar <arquivos...>                 # unlock só de lock meu e de arquivo sem alteração
svnps sincronizar [caminhos...]            # update; se der conflito, para e mostra
svnps entregar <arquivos...> -Mensagem "..."             # prévia: status, diff --summarize, checagens
svnps entregar <arquivos...> -Mensagem "..." -Confirmar  # commit desses caminhos (solta os locks deles)
```

Rode na cópia de trabalho (ou passe caminhos dela). Leitura direta também vale: `svn status`, `svn diff`, `svn log`, `svn info`, `svn cat`, `svn blame`.

## Fluxo

1. **Antes de editar:** `checar`. `TRAVADO por <outra pessoa>` → não edite; diga ao dono quem tem o lock e desde quando.
2. **Travar:** `travar` os arquivos que vai mudar (só eles), com mensagem curta do motivo.
3. **Editar** os arquivos travados.
4. **Entregar só quando o dono pedir:** `entregar` sem `-Confirmar`, mostre a prévia, e com o ok dele rode com `-Confirmar`.
5. **Desistiu:** `svn revert <arquivo>` e depois `soltar`. Não deixe lock seu esquecido; confira com `meus` ao fim do trabalho.

## Proibido

- Roubar ou quebrar lock (`svn lock --force`, `svn unlock --force`, "Steal lock"/"Break lock" do Tortoise).
- Tirar o somente-leitura na mão (`attrib -r`, propriedades do arquivo) para editar sem lock.
- Commitar pasta inteira às cegas, ou gerados/dependências (`node_modules`, `vendor`, `cache`, `tmp`, `log`, `dist`, `graft/`, `.angular`, `.compasso`).
- Resolver conflito escolhendo `theirs-full`/`mine-full` sem perguntar.
- `--no-unlock` / `--keep-locks` no commit sem pedido.

## Com o harness compasso (orquestrador/workers)

- **Antes de despachar** task de edição: `travar` os arquivos de "Arquivos liberados". Se algum estiver com outra
  pessoa, não despache: diga ao dono quem tem o lock.
- Escreva no `task.md` que os arquivos já estão travados.
- O worker só lê SVN: o `worker-guard` bloqueia commit, lock, unlock, revert, update e `--force`, e também
  `svn.ps1 travar|soltar|sincronizar|entregar` (o próprio `svn.ps1` recusa esses subcomandos quando roda com
  `COMPASSO_DISPATCH`, a variável do worker). `checar` e `meus` continuam livres.
- **Worker terminou:** confira o diff. Com pedido do dono: `entregar ... -Confirmar`. Task abandonada:
  `svn revert` + `soltar`. No fim da rodada, `meus` para não sobrar lock.
