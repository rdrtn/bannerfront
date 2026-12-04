# Framer

> O produto se chama **Framer**; o repositório e os pacotes internos continuam com o nome `bannerfront`.

Sistema web para criar **display ads em HTML5** e **vídeos MP4** (pré-roll), em dois produtos:

- **Mídia de divulgação**: três banners por campanha (Billboard, Retângulo Médio e Mobile) feitos a partir de templates por formato.
- **Mídia avulsa**: qualquer tamanho de display ad criado do zero, e vídeos.

São duas ferramentas de criação: **Modo Básico** (telas/camadas com animações de entrada e saída) e **Modo Avançado** (linha do tempo com keyframes).

> **Estado atual: Fase 1 (Modo Básico + exportação HTML5).** Além da fundação (Docker Compose, login por perfis, formato de projeto em JSON, cadastro de fontes), já existem o editor do Modo Básico e a exportação do banner em ZIP, com texto convertido em SVG e verificação de peso. Os clientes e logotipos já existem; campanhas e templates chegam na Fase 2 (veja o fim deste arquivo).

## Como rodar (Docker)

Pré-requisito: Docker com Docker Compose.

```bash
cp .env.example .env      # edite DB_PASSWORD, ADMIN_EMAIL e ADMIN_PASSWORD
docker compose up -d --build
```

Abra <http://localhost:3000> e entre com o `ADMIN_EMAIL` e a `ADMIN_PASSWORD` do `.env`. O administrador inicial só é criado quando ainda não há nenhum usuário. Depois do primeiro acesso, troque a senha em **Minha conta** e crie os demais usuários em **Usuários**.

- Os dados ficam em dois volumes Docker: `pgdata` (banco) e `appdata` (fontes e arquivos temporários).
- As migrações do banco rodam sozinhas na inicialização.
- Para HTTPS atrás de um proxy reverso, defina `COOKIE_SECURE=true` e `TRUST_PROXY=true`.
- **Backup:** ainda não há política definida. Enquanto isso, guarde cópias de `pg_dump` e do volume `appdata`:

  ```bash
  docker compose exec -T db pg_dump -U bannerfront bannerfront | gzip > backup-$(date +%Y%m%d).sql.gz
  ```

## Perfis e permissões

| Ação | Admin | Designer | Operacional | Atendimento |
|---|:-:|:-:|:-:|:-:|
| Gerenciar usuários, painel do sistema (limpar temporários, registro de atividades) | ✅ | | | |
| Criar e editar projetos nas ferramentas (Básico e Avançado) e templates | ✅ | ✅ | | |
| Cadastrar clientes e logotipos | ✅ | ✅ | | |
| Ver projetos | ✅ | ✅ | ✅ | |
| Criar campanhas (3 banners) a partir de templates e atualizar os campos delas | ✅ | ✅ | ✅ | |
| Excluir projetos e criativos | ✅ | | | |
| Ver campanhas, pré-visualizar e baixar os ZIPs | ✅ | ✅ | ✅ | ✅ |
| Ver fontes e enviar fontes (confirmando a licença) | ✅ | ✅ | ✅ | ✅ |
| Remover fontes | ✅ | | | |

A matriz fica em `shared/src/permissions.ts` e é usada pelo servidor (que é quem decide) e pelo front-end (que só esconde o que não cabe ao perfil).

## Segurança do login

- Senhas com `scrypt` e sal individual; mínimo de 10 caracteres.
- Sessão no servidor (tabela `sessions`, só o hash do token é guardado) com cookie `httpOnly` e `SameSite=Lax`; expira por inatividade (`SESSION_TTL_HOURS`).
- Limite de 10 tentativas de login por minuto por IP; a resposta de erro é a mesma para e-mail inexistente, senha errada e usuário desativado.
- Requisições que alteram dados vindas de outra origem são recusadas.
- Desativar um usuário, mudar o perfil dele ou redefinir a senha encerra as sessões abertas. O último administrador ativo não pode ser desativado nem rebaixado.

## Fontes

Qualquer usuário pode enviar fontes **TTF, OTF ou WOFF** (WOFF2 e coleções `.ttc` não são aceitos), um estilo por arquivo, ou um **ZIP com a família inteira** (até 80 fontes e 40 MB; o resultado de cada arquivo é mostrado e o que já existe é ignorado). No envio é obrigatório marcar a confirmação de que há licença de uso; a confirmação fica registrada junto da fonte e no registro de atividades. O servidor valida o arquivo, lê família, estilo e peso, recusa fontes cuja licença proíbe incorporação (`fsType` restrito) e não aceita o mesmo arquivo duas vezes.

A cópia local do Google Fonts está prevista (campo `source = 'google'` já existe no banco), mas **ainda não foi importada**.

## Formato do projeto (JSON)

Todo projeto é um documento JSON validado por `zod` em `shared/src/project.ts`, com `schemaVersion` para migrações futuras. O mesmo documento serve ao Modo Básico e ao Modo Avançado (`kind`):

- `canvas`: largura, altura e cor de fundo. Tipo, formato e dimensões não mudam depois de criado.
- `loop`: número de repetições (1 a 99) ou infinito.
- `slides`: telas do Modo Básico (início e duração).
- `layers`: camadas dos tipos imagem, texto, botão e forma vetorial, cada uma com posição, tempo, animação de entrada e saída (preset, duração, atraso, easing) e, no Modo Avançado, keyframes. Camadas podem marcar um `templateSlot` (logo, título, texto do botão, imagem principal) para uso em templates.
- `assets`: imagens usadas (arquivo, tipo, dimensões, peso).

`checkProject` devolve erros (bloqueiam o salvamento) e avisos (por exemplo, animação com mais de 15 s no total, a menos que o loop seja infinito). O salvamento usa controle de versão otimista: se outra pessoa salvou antes, a API responde `409`.

## Editor do Modo Básico (Fase 1)

Em **Projetos**, crie um projeto (mídia avulsa ou de divulgação, cliente obrigatório, assunto só na avulsa) e clique no nome para abrir o editor:

- **Camadas**: chamada (texto principal, marcada como campo `headline` do template), texto, logotipo (escolhido na lista de clientes), imagem (PNG, JPG ou WebP), botão e forma (retângulo ou elipse). Clique duas vezes num texto ou botão para escrever direto na caixa; o texto acompanha ao vivo enquanto você digita ou redimensiona. Arraste no palco para mover, use as alças para redimensionar (Shift nos cantos mantém a proporção), setas do teclado movem 1 px (Shift: 10 px). Ao criar o projeto você vai direto para o editor. A barra de reprodução fica no topo do palco e a barra de telas (+ Tela, nome, duração) fica acima da linha do tempo. A chamada nasce com fonte proporcional à altura do formato (6,4%, mínimo de 10 px: 16 px no Billboard e no Retângulo Médio, 10 px no Mobile). Uma **tela nova herda as camadas da anterior**, já em cena e sem animação de entrada ou saída; para tirar um elemento, apague-o na nova tela. Shift+clique seleciona várias camadas (no palco, na lista ou na linha do tempo) e elas se movem juntas. Botão direito abre o menu (ordem, copiar, colar, duplicar, ocultar, travar, excluir). Arraste as camadas na lista ou na linha do tempo para mudar a ordem. Ctrl+C / Ctrl+V copiam e colam na tela escolhida mantendo o tempo; Ctrl+Shift+V cola a partir do ponto vermelho. Outros atalhos: Ctrl+Z / Ctrl+Y, Ctrl+S, Ctrl+D (duplicar), Ctrl+A, Enter (editar texto), Delete.
- **Telas**: janelas de tempo, **sempre contíguas** (sem buracos): a primeira começa em 0 e cada uma começa onde a anterior termina, por isso não há campo de início. Mudar a duração de uma tela desloca as seguintes (com as camadas delas); ao encurtar, as camadas da própria tela que passariam do novo fim são cortadas nele. Excluir uma tela fecha o espaço dela. Projetos antigos com buracos são ajustados ao abrir.
- **Painéis redimensionáveis**: arraste a borda do painel de camadas, do painel de propriedades, o topo da linha do tempo ou a divisória entre os nomes das camadas e as barras; clique duas vezes na alça para voltar ao padrão. Os tamanhos ficam guardados no navegador.
- **Sair e salvar**: o botão *Voltar à Home* (e qualquer link ou o botão Voltar do navegador) pergunta *Salvar e voltar / Voltar sem salvar / Cancelar* quando há alterações não salvas. O editor também **salva sozinho a cada 1 minuto** por padrão; cada pessoa muda ou desliga isso em *Sistema > Preferências*. Com o salvamento automático ligado, a pergunta só considera o que foi feito depois do último salvamento.
- **Animações**: entrada (fade, deslizar das quatro direções, zoom) e saída, cada uma com duração, atraso e aceleração.
- **Loop**: número de vezes (a última passada termina no quadro final) ou infinito. Aviso se passar de 15 s no total.
- **Prévia**: o palco mostra o mesmo HTML que será exportado; a linha do tempo permite reproduzir e posicionar em qualquer instante.
- **Exportar**: a aba *Exportar* confere peso (somado sem compressão) e avisos e baixa o ZIP `mdivul_...`/`mavul_...` com `index.html` na raiz. Imagens são otimizadas (reduzidas ao tamanho exibido, com qualidade reduzida automaticamente se preciso para caber no limite). Passando do limite, o download exige confirmação.

Como o texto vira contorno SVG (sem fonte embutida), o texto não tem **ligaduras** (fi, fl…) e o kerning usa só a tabela da fonte. Imagens SVG e GIF ainda não são aceitas.

## Clientes e logotipos

O menu **Clientes** cadastra cada cliente e seus logotipos (PNG com fundo transparente é o ideal; SVG ainda não). O botão **+ Logotipo** do editor lista os clientes, pré-seleciona o do projeto e insere o logotipo escolhido como camada (marcada como campo `logo` do template). O arquivo é **copiado para o projeto**, então apagar ou trocar o logotipo do cliente depois não altera banners já feitos. Designer e Admin cadastram; Operacional só usa; só o Admin exclui cliente.

## Templates e campanhas (Fase 2)

**Fluxo:** o Designer monta um template por formato; Operacional ou Designer cria a campanha preenchendo só os campos; os três banners saem prontos para baixar.

1. **Templates** (menu Templates, Designer e Admin): crie um template de **Billboard**, **Retângulo Médio** e **Mobile** para o cliente, ou "Genérico" para valer para qualquer cliente. Ele abre no editor normal. Na aba **Camada**, em *Campo da campanha*, marque o que a campanha preenche: **Logotipo**, **Chamada**, **Texto do botão (CTA)** e **Imagem principal**. Tudo o que não for marcado (fundo, animações, telas) vira o padrão. Um campo pode aparecer em várias telas (o Mobile da ACSO usa o logotipo na tela 1, a chamada na 2 e só o botão na 3) e um template pode não usar algum campo.
2. **Campanha** (menu Criativos > Nova campanha, Designer, Operacional e Admin): escolha o cliente, o logotipo (da lista de logotipos do cliente), a chamada, o texto do botão e a imagem principal. O sistema escolhe o template mais recente do cliente em cada formato (ou o genérico) e cria os três banners. Se faltar template de algum formato, ele avisa e cria os demais.
3. **Chamada que não cabe:** a fonte da chamada diminui sozinha (até 60% do tamanho do template) para o texto caber na caixa; se ainda assim não couber, aparece um aviso para encurtar o texto.
4. **Página da campanha** (Criativos > campanha): vê o banner animado de cada formato, o peso contra o limite, os avisos e baixa cada ZIP (`mdivul_<formato>_<cliente>_<ddmmaa>`) ou os três juntos ("Baixar os 3 ZIPs": um ZIP com os ZIPs de cada formato). O formulário **Campos da campanha** troca textos, logotipo ou imagem e reaplica nos três banners; ajustes de posição e animação feitos no editor continuam.
5. **Ajustes finos:** o Designer abre qualquer banner da campanha no editor (botão *Editar no editor*) e altera o que quiser. O Operacional só vê. O Atendimento só consulta e baixa os ZIPs.

Os banners da campanha são **cópias independentes**: editar ou apagar o template depois não muda campanhas já criadas. Projetos soltos (mídia avulsa ou divulgação) continuam em **Projetos**, que agora escolhe o cliente na lista de Clientes.

### Template de exemplo da ACSO

O script `server/scripts/seed-acso.mjs` cria o cliente ACSO, o logotipo e os três templates a partir dos arquivos de design (`bill_*`, `rmd_*` e `mobile_*`). Os arquivos da ACSO **não ficam no repositório**: aponte a pasta onde você os guardou. Precisa de ao menos uma fonte cadastrada (usa a Poppins Bold se existir). Com o Framer rodando na porta 9001:

```bash
docker run --rm --network host -v "$PWD:/w:ro" -v "/caminho/da/pasta-acso:/acso:ro" node:22-slim \
  node /w/server/scripts/seed-acso.mjs http://localhost:9001 SEU_EMAIL SUA_SENHA /acso
```

Rode de novo com `--refazer` no fim para recriar os templates (ele mantém os que já existem).

## Sistema

O menu **Sistema** tem abas por perfil: *Fontes* e *Preferências* para todos; *Usuários* e *Geral* (contagens, limpeza de temporários e registro de atividades) só para o Admin. Em *Preferências* cada pessoa escolhe o intervalo do salvamento automático do editor (ou desliga). O endereço antigo `/fontes` redireciona para `/sistema/fontes`.

## Navegação (Fase 3, etapa 2)

- **Barra de caminho** no topo de todas as telas (inclusive acima do cabeçalho do editor), montada pelo tipo de página e não pelo histórico: `Home › Projetos › Nome`, `Home › Sistema › Fontes`, `Home › Templates › Nome`, `Home › Criativos › Campanha › Billboard`. Cada passo é clicável, e o botão **Voltar à Home** fica à esquerda dela em todas as telas, menos na própria Home. No editor, sair com alterações não salvas pergunta o que fazer, seja pelo caminho, pelo botão ou pelo Voltar do navegador.
- **Home** (`/`): cards agrupados em *Mídia de divulgação*, *Mídia avulsa*, *Correção de material*, *Criação de vídeos* e *Gerenciador de conteúdo*, mais a faixa *Continuar de onde parou* com os últimos projetos. Cada perfil só vê os cards que pode usar; funções que ainda não existem aparecem apagadas, com a marca *Em breve*.

## Formatos, pesos e nomes de ZIP

Os limites valem para o conteúdo do ZIP **sem compressão** (1 KB = 1000 bytes; se o ad server contar de outro jeito, ajustar em `shared/src/formats.ts`).

| Formato | Abreviação | Dimensões | Peso máximo |
|---|---|---|---|
| Billboard | `bill` | 970x250 | 250 KB |
| Retângulo Médio | `rmd` | 300x250 | 150 KB |
| Maxiboard | `maxi` | 970x150 | 200 KB |
| Banner Meia Página | `bmp` | 300x600 | 250 KB |
| Super Leaderboard | `slb` | 970x90 | 350 KB |
| Mobile | `mobile` | 320x100 | 100 KB |
| Dimensões livres | `970x250` etc. | 16 a 4096 px | 10 MB |

- Mídia de divulgação: `mdivul_<formato>_<cliente>_<diamesano>`, por exemplo `mdivul_bill_acso_091126`.
- Mídia avulsa: `mavul_<formato>_<cliente>_<assunto>_<diamesano>`, por exemplo `mavul_bill_acso_premio-melhores-do-ano_091126`.
- A data é a de criação, no fuso de São Paulo. Acentos são removidos, espaços viram hífen e tudo fica em minúsculas.
- Vídeo: só em 1280x720 ou 1920x1080, 29,97 fps (30000/1001). Os tipos de vídeo e a nomenclatura de vídeo em `shared/src/formats.ts` são **provisórios**.

## Desenvolvimento

Requer Node 22+ e um PostgreSQL 16.

```bash
npm install
export DATABASE_URL=postgres://usuario:senha@localhost:5432/bannerfront
export ADMIN_EMAIL=admin@local.dev ADMIN_PASSWORD=uma-senha-longa-123
npm run dev:server      # API em http://localhost:3000 (migrações automáticas)
npm run dev:web         # interface em http://localhost:5173 (proxy para a API)
```

Testes e verificações:

```bash
npm run typecheck
npm test                                  # testes do pacote compartilhado + testes de API pulados sem banco
TEST_DATABASE_URL=postgres://usuario:senha@localhost:5432/bannerfront_test npm test
```

> Atenção: os testes de API **apagam e recriam o schema `public`** do banco informado em `TEST_DATABASE_URL`. Use um banco só para testes.

Estrutura:

```
shared/   regras compartilhadas: formatos, nomes de ZIP, permissões, JSON do projeto (zod)
server/   API Fastify + PostgreSQL (migrações em server/migrations)
web/      interface React + Vite (pt-BR)
```

## Próximas fases

| Fase | Entrega |
|---|---|
| 1 | **Entregue e validado no Ad Manager:** Modo Básico (editor por telas/camadas) e exportação HTML5 em ZIP, com texto convertido em SVG e verificação de peso. |
| 2 | **Entregue (em teste):** clientes ligados aos projetos, templates por formato, campanhas com os 3 banners, ZIPs e lista de criativos. |
| 3 (ajustes) | **Em andamento:** etapa 1 (editor: painéis redimensionáveis, telas contíguas, fonte proporcional, Voltar à Home, salvamento automático) e etapa 2 (navegação: caminho clicável, Home de cards, Fontes dentro de Sistema). Próxima: templates de pacote/avulso com Criativos Rápidos. |
| 3 | Modo Avançado (linha do tempo e keyframes, animação de texto por letra/linha). |
| 4 | Conversão para vídeo MP4 (Chromium + FFmpeg, 29,97 fps, uma faixa de áudio por projeto). |
