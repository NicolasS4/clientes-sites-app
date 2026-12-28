# Clientes Sites POCO (Pacote Publicavel v1.1.0)

Aplicativo PWA offline-first para gerenciamento de prospeccao de sites locais no POCO X5 Pro (Android / HyperOS), com controle de versao integrado, atualizacao segura sem apagar o IndexedDB e separacao total entre codigo publico e dados pessoais.

## O que vai nesta pasta (`publicar-app/`)

- `index.html`, `styles.css`, `manifest.webmanifest`, `icons/`: interface mobile preto puro (`#000000`) com destaque ciano (`#00E5FF`) e card de versao na aba **Ajustes**.
- `version.json`: manifesto remoto usado pelo app para verificar novas versoes sem precisar baixar ZIP manualmente.
- `sw.js`: Service Worker com cache versionado (`clientes-poco-app-v1.1.0`) que atualiza apenas os arquivos estaticos e nunca apaga o `IndexedDB`.
- `js/`: modulos JavaScript (`constants.js`, `db.js`, `importer.js`, `cadence.js`, `templates.js`, `notifications.js`, `app.js`), sem nenhum telefone ou seed embutido.
- `tests/run-tests.mjs`: testes automatizados de sintaxe, coerencia de versao, privacidade e cadencia.
- `android-kotlin/`: estrutura nativa complementar em Kotlin com Room e WorkManager.

## Como publicar de forma versionada (sem baixar ZIP toda hora no POCO)

1. Crie um repositorio no GitHub (ou projeto no Cloudflare Pages / Netlify) e envie **apenas** o conteudo desta pasta `publicar-app/`.
   - **Importante:** nunca envie a pasta `privado-nao-publicar/` nem arquivos `.md`/`.json`/`.csv` com telefones de clientes.
2. Ative a hospedagem estatica (ex.: GitHub Pages apontando para a raiz do repositorio).
3. No POCO X5 Pro, abra a URL publicada no Chrome, toque nos tres pontos e escolha **Instalar aplicativo** ou **Adicionar a tela inicial**.

## Como importar seus clientes localmente no POCO (100% offline)

1. Copie os arquivos da pasta `privado-nao-publicar/` (`clientes-sites-import.json`, `clientes-sites-import.csv` ou `Clientes - Sites.md`) para a memoria interna do POCO.
2. No app instalado, abra **Ajustes -> Banco local, importacao e backup**.
3. Selecione o arquivo privado no aparelho e toque em **Importar substituindo**. Os registros ficam salvos somente no `IndexedDB` local do celular.

## Como lancar uma nova versao no futuro (3 passos)

Sempre que alterar o codigo e quiser atualizar o app no POCO com 1 toque:

1. Atualize `APP_VERSION` e `APP_VERSION_CODE` em `js/constants.js` (exemplo: `"1.2.0"` e `3`).
2. Atualize `"version"`, `"versionCode"` e `"notes"` em `version.json` com os mesmos valores.
3. Atualize `CACHE_NAME` em `sw.js` (exemplo: `"clientes-poco-app-v1.2.0"`) e envie para o repositorio.

No POCO X5 Pro, abra **Ajustes -> Verificar atualizacao** e toque em **Atualizar agora**. O novo Service Worker substitui apenas o cache do app e preserva todos os clientes, historico, fila e configuracoes no `IndexedDB`.
