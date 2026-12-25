<!-- LOVABLE:BEGIN -->

> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

<!-- LOVABLE:END -->


## BHO1243 — proteção anti-regressão (obrigatória)

1. **Início:** leia o `CURRENT_BASELINE.json` canônico em `apoistecnologia-gif/apois-build-center`, branch ativa registrada no documento mestre (obtenha por acesso autorizado). Compare branch e SHA com `git branch --show-current` e `git rev-parse HEAD`; execute `python3 scripts/anti-regression/guard.py baseline --baseline CURRENT_BASELINE.json --repo <nome-do-repo>`. Se o SHA ou a branch divergirem, pare, reconcilie e avise; nunca use main antiga por conveniência. Uma branch candidata nova só pode partir exatamente do SHA registrado (`--candidate`). Commits de metadados documentados não substituem a versão funcional pinada. Em repositório público, a cópia local é somente um espelho parcial: confirme o canônico antes de trabalho real.
2. **Trabalho:** preservar a composição oficial completa, seus overlays, shell, ícones e login. Os SHAs de fontes originais não representam os APKs finais. Não copiar somente o clone antigo nem inserir marcadores artificiais. Use `guard-diff-scope` e os testes afetados; alterações de mapa/busca não podem tocar financeiro, Entregas, auth ou embalagem sem autorização expressa do proprietário e revisão específica. PE, carros/motos/envios, dinheiro; nenhum APK/AAB, assinatura, versionCode, produção ou custo sem autorização. Não use o domínio Supabase desativado registrado no baseline.
3. **Fim:** depois de QA realmente verde, registrar em commit de metadados separado no canônico o SHA funcional completo, branch, resumo, evidência/URL do teste e ator (codex/claude/humano), atualizando os espelhos autorizados; não promover um resultado reprovado, um teste ausente ou um artefato não inspecionado. Atualizar o documento mestre sem reexecutar homologações não afetadas.

BHO1242 está reprovada no aparelho. HML está bloqueado para emissão até composição oficial, contrato de corrida, jornada de dois papéis e abertura/logo/push físicos comprovados. A existência de um marcador ou de um CI verde isolado não autoriza emissão.
