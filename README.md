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
- `layers`: camadas dos tipos imagem, texto, botão e forma vetorial, cada uma com posição, tempo, animação de entrada e saída (preset, duração, atraso, easing) e, no Modo Avançado, keyframes. Camadas podem marcar um `templateSlot` (logo, título, texto do botão, imagem de chamada) para uso em templates.
- `assets`: imagens usadas (arquivo, tipo, dimensões, peso).

`checkProject` devolve erros (bloqueiam o salvamento) e avisos (por exemplo, animação com mais de 15 s no total, a menos que o loop seja infinito). O salvamento usa controle de versão otimista: se outra pessoa salvou antes, a API responde `409`.

## Editor do Modo Básico (Fase 1)

Em **Animações** (antes chamado *Projetos*; o endereço antigo `/projetos` redireciona para `/animacoes`), crie uma animação (mídia avulsa ou de divulgação, **cliente opcional** porque pode haver banner sem logotipo de cliente, assunto só na avulsa) e clique no nome para abrir o editor. Sem cliente, o trecho do cliente simplesmente some do nome do ZIP (`mdivul_bill_091126`, `mavul_bill_<assunto>_091126`):

- **Camadas**: texto de chamada (texto principal, marcada como campo `headline` do template), texto, logotipo (escolhido na lista de clientes), imagem (PNG, JPG ou WebP), botão e vetor (retângulo ou elipse). Clique duas vezes num texto ou botão para escrever direto na caixa; o texto acompanha ao vivo enquanto você digita ou redimensiona. Arraste no palco para mover, use as alças para redimensionar (Shift nos cantos mantém a proporção), setas do teclado movem 1 px (Shift: 10 px). Ao criar o projeto você vai direto para o editor. A barra de reprodução fica no topo do palco e a barra de telas (+ Tela, nome, duração) fica acima da linha do tempo. A chamada nasce com fonte proporcional à altura do formato (6,4%, mínimo de 10 px: 16 px no Billboard e no Retângulo Médio, 10 px no Mobile). Uma **tela nova herda as camadas da anterior**, já em cena e sem animação de entrada ou saída; para tirar um elemento, apague-o na nova tela. Shift+clique seleciona várias camadas (no palco, na lista ou na linha do tempo) e elas se movem juntas. Botão direito abre o menu (ordem, copiar, colar, duplicar, renomear, copiar e colar estilo, ocultar, travar, excluir). Arraste as camadas na lista ou na linha do tempo para mudar a ordem. Ctrl+C / Ctrl+V copiam e colam na tela escolhida mantendo o tempo; Ctrl+Shift+V cola a partir do ponto vermelho. **Barra de espaço reproduz e pausa a animação** (não atrapalha quando você está digitando num campo ou editando um texto). Outros atalhos: Ctrl+Z / Ctrl+Y, Ctrl+S, Ctrl+D (duplicar), Ctrl+A, Enter (editar texto), Delete.
- **Guias de centro**: ao mover (ou ao arrastar uma borda), a camada encaixa no centro vertical e horizontal do canvas e aparecem linhas guia rosa. Vale para o grupo inteiro numa seleção múltipla. Segure **Alt** para mover sem encaixar.
- **Animações de entrada e saída**: além das básicas (fade, deslizar, zoom), há ~50 presets recriados a partir do catálogo do [Animate.css](https://animate.style) (MIT): fade direcional, *back*, quicar (*bounce*), virar (*flip*), velocidade da luz, girar, rolar, caixa de surpresa e zoom direcional. Não usamos o CSS do Animate.css em si (o banner exportado continua autossuficiente e sem CDN): as animações foram portadas para a linha do tempo do editor e valem no preview e no ZIP.
- **Posição e tamanho iniciais**: na seção *Entrada* da camada, marque *Começar em outra posição e tamanho* e informe X, Y, largura e altura de partida (um contorno tracejado rosa mostra o início no palco). A camada anima dali até onde ela está no canvas, junto com a animação escolhida (ou sozinha, com *Só posição/tamanho*). O tamanho é aplicado como escala, então textos e botões esticam junto.
- **Vetores**: o tipo da forma agora tem *Retângulo*, *Elipse* e *Triângulo*. **Editar nós** (botão em Vetor, duplo clique na forma ou botão direito) transforma a forma em vetor livre e mostra os vértices (quadrados) e, no meio de cada segmento, um círculo: arraste o vértice para movê-lo, arraste o círculo para entortar a linha (duplo clique nele cria um vértice novo), escolha um vértice para ver e mexer nas alças de curva, **Arredondar** o canto com um raio em px (só onde os dois lados são retos), **Canto vivo** para tirar as curvas e **Remover nó** (ou Delete). Vértices, alças de curva e o círculo do meio de cada segmento também fazem **snap ao centro vertical e horizontal do canvas** (com linhas-guia; segure Alt para desligar), inclusive em formas rotacionadas. Esc ou *Concluir* sai e ajusta a caixa ao desenho. **Unir formas** (seleção de 2 ou mais formas, painel ou botão direito) junta tudo num contorno só, com os pontos simplificados (união feita com o paper.js, MIT, carregado só quando usado). **Subtrair** (também no painel e no botão direito, com 2 ou mais formas selecionadas): a forma que está mais acima corta as de baixo — ela some e deixa o recorte (furo ou entalhe) numa camada nova chamada *Recorte*, com o estilo da forma de baixo. Para escolher quem corta, ajuste a ordem das camadas (a de cima é a que corta). Se a forma de cima cobrir tudo, a ferramenta avisa que não sobrou nada. **Intersecção** (mesmo lugar): fica só a parte em que todas as formas selecionadas se sobrepõem, numa camada nova chamada *Interseção*; se não houver sobreposição, a ferramenta avisa.
- **Aparência das colunas do editor**: cada seção das abas Projeto, Camada e Exportar (e a lista de camadas) é um card separado, com espaço entre eles. Na aba Projeto a ordem é Projeto (com a cor de fundo), Repetição, Avisos e, por último, o Histórico. Todos os botões mudam de cor suavemente ao passar o mouse, num tom azul-acinzentado (o roxo fica só para os botões principais); o tema escuro tem as próprias cores (`--hover` e `--hover-line` em `styles.css`).
- **Lista de camadas (coluna da esquerda)**: as camadas aparecem **agrupadas por tela**, cada tela num card (a tela atual fica destacada; clique no cabeçalho para recolher/expandir; tela sem camadas mostra *Sem camadas nesta tela*; camadas sem tela vão para *Sem tela*). A lista tem **rolagem interna** e uma **alça de altura** logo abaixo dela (arraste; clique duas vezes para voltar ao padrão; o tamanho fica guardado no navegador), então os botões de baixo nunca ficam cobertos quando há muitas camadas.
- **Renomear na linha do tempo**: clique duas vezes no nome da camada (ou na barra dela) na linha do tempo, ou use *Renomear* no botão direito. Enter ou sair do campo salva; Esc cancela; nome vazio é ignorado. Vale só para a camada escolhida (as cópias em outras telas mantêm o nome).
- **Copiar estilo / Copiar estilo e animação** (botão direito na camada; atalhos **Ctrl+Alt+C** e **Ctrl+Alt+V**): copia a aparência de **uma** camada e cola em uma ou mais camadas selecionadas (camadas travadas são puladas). O estilo inclui opacidade e, conforme o tipo: **forma** (cor, borda, espessura, raio, degradê, pattern de ícones), **texto** (fonte, tamanho, peso, cor, altura da linha, espaçamento, alinhamento), **botão** (fonte, tamanho, peso, cor do texto, cor de fundo, raio, margem interna) e **imagem** (ajuste e zoom). Entre tipos diferentes, vale o que for comum (por exemplo, a cor de uma forma vira a cor de fundo de um botão). *Copiar estilo e animação* leva junto as animações de **entrada e saída**. Nunca são copiados posição, tamanho, tempo (início/fim), texto, arquivo da imagem nem o campo do template. Colar estilo (ou estilo e animação) é um único passo no Ctrl+Z.
- **Seletor de cor com HEX e RGB**: o quadradinho de cor abre um seletor próprio (área de saturação/brilho e barra de matiz). **Dentro dele** ficam os códigos **HEX** (`#ff8800`) e **RGB** (`rgb(255, 136, 0)`) em caixas de texto selecionáveis (clicar já seleciona tudo), cada uma com o botão **Copiar** (aparece um aviso). Também dá para **digitar ou colar** um HEX (`#f80`, `ff8800`) ou RGB (`255, 136, 0`) e apertar Enter para trocar a cor. Esc ou clique fora fecha.
- **Card Elementos (coluna da esquerda)**: os botões de criar camadas ficam num card com o título *Elementos*, separados por funcionalidade e com ícone: **Imagens** (Logotipo, Chamada — só nos templates —, Imagem), **Texto** (Chamada, Botão CTA — nas animações o botão se chama só *Botão* —, Texto) e **Vetor** (Shape, Ícone). Os nomes das camadas criadas não mudam.
- **Dropdowns**: na coluna da direita todo dropdown ocupa a largura inteira do card quando está sozinho na linha; só divide a linha quando tem um par (por exemplo, Fonte ao lado de Tamanho).
- **Ícone (camada)**: o botão **Ícone** (grupo *Vetor* do card *Elementos*) abre a janela de busca (Lucide e Font Awesome Free, em inglês) e coloca o ícone escolhido no canvas como uma camada própria. Diferente do pattern, ele fica em **qualquer lugar do canvas**, tem **posição, tamanho, rotação, opacidade, cor e animação** livres, como qualquer outra camada. O ícone se ajusta à caixa **sem deformar** (centralizado), então dá para redimensionar no palco ou em Largura/Altura; ícones de linha (Lucide) também têm **Espessura do traço**. *Trocar ícone* mantém posição, cor e animação. Copiar estilo leva cor, traço e opacidade (e a cor de uma forma vira a cor do ícone). O ícone é gravado dentro do documento (sem CDN) e o HTML exportado leva o comentário de atribuição da biblioteca.
- **Modelos de forma (card Vetor)**: depois de desenhar uma forma (retângulo, elipse, triângulo ou vetor livre), digite um nome e clique em **Salvar como modelo**. O modelo guarda só o **desenho** (nós, curvas e proporção): cor, contorno, degradê, pattern e animação não entram. Os modelos ficam numa **sanfona** (*Modelos salvos*, fechada por padrão): clique no título para abrir a lista com miniaturas no card *Vetor* de qualquer projeto; **Aplicar** troca o desenho da forma selecionada pelo modelo, mantendo as cores e a animação dela (o desenho cabe na caixa atual sem deformar e fica centralizado). Os modelos são **compartilhados pela equipe** (Admin e Designer salvam; o nome é único, sem diferenciar maiúsculas); cada pessoa exclui os próprios e o Admin exclui qualquer um. Formas antigas sem nós (path legado) não viram modelo: abra *Editar nós* antes. Tabela `shape_models` (migração `008`, aplicada sozinha ao subir).
- **Histórico (aba Projeto)**: mostra quando o projeto/template foi criado e por quem (autor), e a última modificação (data, hora e quem salvou). A última modificação se atualiza a cada salvamento.
- **Excluir camada**: se a camada tem cópias em outras telas (mesmo tipo, mesmo nome e mesmo campo do template, como as que a tela nova herda), o editor pergunta se exclui **só esta camada** ou **em todas as telas** (com os nomes das telas). Com várias camadas selecionadas vale para o conjunto. Sem cópias, exclui direto (Ctrl+Z desfaz).
- **Tipo de Mídia (aba Projeto)**: dropdown com *Mídia de Divulgação*, *Mídia de Apoio* e *Mídia Avulsa*. É um rótulo informativo guardado no documento do projeto (`mediaType`): não muda o nome do ZIP, as listas nem as regras (que continuam seguindo o tipo com que o projeto foi criado: divulgação/avulsa). Enquanto ninguém escolher, mostra o tipo de criação.
- **Borda interna (aba Projeto)**: *Borda interna no banner* desenha uma borda inset acima de toda a animação (e sem interceptar o clique), para delimitar visualmente o espaço do banner. *Borda padrão*: 1px sólida #8c8c8c. *Borda personalizada*: largura (1 a 50 px) e cor à escolha. Vai no HTML exportado como um `<div class="bd">` por último dentro do banner. Projetos antigos (sem borda) continuam válidos.
- **Degradê e pattern de ícones (formas)**: em *Preenchimento*, escolha *Cor sólida*, *Degradê linear* ou *Degradê radial*. O editor de degradê tem uma barra com as paradas (arraste para mover, clique na barra para criar, até 8), cor e opacidade de cada parada, posição, ângulo (linear) e *Inverter*. O card **Preenchimento de Forma** (antes *Pattern de ícones*) reúne duas opções que podem ser usadas juntas. Em *Pattern de ícones*, marque a caixa e escolha um ícone na janela de busca (Lucide e Font Awesome Free, busca pelo nome ou palavra-chave em inglês, com filtro por biblioteca). O ícone se repete na horizontal e na vertical dentro da forma, com **Cor**, **Zoom** (maior = ícones maiores, portanto menos ícones), **Espaçamento**, **Ângulo** e **Opacidade** do pattern. O ícone escolhido é gravado dentro do próprio documento (o HTML exportado continua autossuficiente, sem CDN). Com **Inserir imagem dentro da forma** marcada, o editor abre a escolha de arquivo (PNG, JPG ou WebP) e a imagem passa a aparecer só dentro do desenho da forma (retângulo, elipse, triângulo ou vetor livre), por cima da cor/degradê e por baixo do pattern. Ajuste: **Preencher** (cobre a forma mantendo a proporção, centralizada), **Cortar** (igual, com sliders de **Zoom** de 1× a 5× e **Posição horizontal/vertical**) e **Expandir** (estica a imagem para ocupar a forma inteira, sem manter a proporção). O slider **Opacidade** deixa a imagem translúcida. No ZIP, a imagem entra reduzida ao tamanho em que aparece (sem recorte no arquivo; o enquadramento vale no HTML) e conta no peso do pacote como as demais.
  - **Ícones e licenças**: o catálogo é gerado no build (`web/scripts/build-icons.mjs`, roda sozinho em `prebuild`/`predev`) a partir dos pacotes `lucide-static` (licença ISC) e `@fortawesome/fontawesome-free` (ícones sob CC BY 4.0, https://fontawesome.com/license/free), e vai para `web/public/icons/` (não versionado). Por isso, depois de um `git pull`, é preciso rebuildar (`docker compose up -d --build`). O HTML exportado de uma forma com pattern leva um comentário de atribuição ao Lucide/Font Awesome.
- **ZIP sem arquivos repetidos**: a mesma imagem enviada mais de uma vez (ou trocada em cada tela) entra no pacote uma vez só; o HTML aponta todas as camadas para o mesmo arquivo.
- **Botão direito numa camada**: além de ordem, copiar/colar, duplicar, ocultar e travar, há **Duplicar para a próxima tela** (copia cada camada selecionada para a tela seguinte à dela, no mesmo lugar e com o mesmo tempo relativo; desligado na última tela) e, nas camadas de imagem, **Trocar imagem…** (envia outro arquivo; se a mesma imagem ou o mesmo campo do template aparece em outras telas, pergunta se a troca vale para todas as telas).
- **Telas**: janelas de tempo, **sempre contíguas** (sem buracos): a primeira começa em 0 e cada uma começa onde a anterior termina, por isso não há campo de início. Mudar a duração de uma tela desloca as seguintes (com as camadas delas); ao encurtar, as camadas da própria tela que passariam do novo fim são cortadas nele. Excluir uma tela fecha o espaço dela. Projetos antigos com buracos são ajustados ao abrir.
- **Painéis redimensionáveis**: arraste a borda do painel de camadas, do painel de propriedades, o topo da linha do tempo ou a divisória entre os nomes das camadas e as barras; clique duas vezes na alça para voltar ao padrão. Os tamanhos ficam guardados no navegador.
- **Sair e salvar**: o botão *Voltar à Home* (e qualquer link ou o botão Voltar do navegador) pergunta *Salvar e voltar / Voltar sem salvar / Cancelar* quando há alterações não salvas. O editor também **salva sozinho a cada 1 minuto** por padrão; cada pessoa muda ou desliga isso em *Sistema > Preferências*. Com o salvamento automático ligado, a pergunta só considera o que foi feito depois do último salvamento.
- **Animações**: entrada (fade, deslizar das quatro direções, zoom) e saída, cada uma com duração, atraso e aceleração.
- **Loop**: número de vezes (a última passada termina no quadro final) ou infinito. Aviso se passar de 15 s no total.
- **Prévia**: o palco mostra o mesmo HTML que será exportado; a linha do tempo permite reproduzir e posicionar em qualquer instante.
- **Exportar**: a aba *Exportar* confere peso (somado sem compressão) e avisos e baixa o ZIP `mdivul_...`/`mavul_...` com `index.html` na raiz. Imagens são otimizadas (reduzidas ao tamanho exibido, com qualidade reduzida automaticamente se preciso para caber no limite). Passando do limite, o download exige confirmação.

Como o texto vira contorno SVG (sem fonte embutida), o texto não tem **ligaduras** (fi, fl…) e o kerning usa só a tabela da fonte. Imagens SVG e GIF ainda não são aceitas.

## Clientes e logotipos

O menu **Clientes** tem busca pelo nome, ordenação pelo nome (**A → Z** ou **Z → A**, vale também para Programas), lista enxuta (uma linha por cliente, com os logotipos abrindo sob demanda) e paginação de 20 em 20, pensada para 100+ clientes. Cada cliente cadastra seus logotipos coloridos (PNG com fundo transparente é o ideal; SVG ainda não).

**Versões preta e branca:** cada logotipo colorido tem mais dois campos, *Preto* e *Branco*. Ao enviar um PNG/WebP **com fundo transparente**, o sistema gera as duas sozinho, pintando toda a silhueta (o canal de transparência) de preto e de branco, com a mesma dimensão. Se a imagem não tem fundo transparente (JPG ou PNG opaco) a geração automática não acontece, porque o resultado seria um retângulo chapado: nesse caso envie a versão pronta com *Enviar* em cada campo. Cada versão ainda pode ser regerada (*Regerar*), trocada por upload (*Enviar*) ou removida; a lista mostra se ela é *automática* ou *enviada*. Quem escolhe a versão é o Criativos Rápidos (e o botão *+ Logotipo* do editor, que mostra as três opções). Migração `007`. O botão **+ Logotipo** do editor lista os clientes, pré-seleciona o do projeto e insere o logotipo escolhido como camada (marcada como campo `logo` do template). O arquivo é **copiado para o projeto**, então apagar ou trocar o logotipo do cliente depois não altera banners já feitos. Designer e Admin cadastram; Operacional só usa; só o Admin exclui cliente.

## Templates e Criativos Rápidos (Fase 3, etapa 3)

**Fluxo:** o Designer monta o template uma vez; Operacional ou Designer escolhe o template em **Criativos Rápidos**, preenche só os campos e baixa os banners.

### Templates (menu Templates, Designer e Admin)

- **Duplicar template:** cada pacote e cada avulso tem o botão *Duplicar template*, que pergunta o nome da cópia (sugere “<nome> (cópia)”) e cria um template novo e independente, com documento e imagens copiados. Apagar ou editar um deles não afeta o outro.

- **Template de divulgação** = pacote de 3 formatos (Billboard, Retângulo Médio e Mobile). Em *Novo template de divulgação* o editor abre com uma aba por formato; a lista mostra **Completo** ou, por exemplo, **Falta Mobile**.
- **Template avulso** = um banner de qualquer tamanho (*Novo template avulso*).
- Templates são **genéricos** (sem cliente): o cliente e o logotipo entram na hora de criar o criativo.
- Pacote ou avulso incompleto fica na lista como rascunho e **não aparece** no seletor de Criativos Rápidos. Um template está completo quando tem chamada, botão e logotipo (e a imagem de chamada no avulso), a chamada de exemplo (80 caracteres) cabe na caixa e o botão com 20 caracteres cabe no banner.
- **Botões do editor** (já marcam a camada como campo do template): *Chamada* (grupo *Texto*; texto de exemplo de 80 caracteres), *Botão CTA* (exemplo de 20 caracteres; a largura acompanha o texto; o botão novo já nasce no mesmo X da chamada do formato e preso à borda esquerda dela; em *Fixar pela* dá para trocar por centro ou direita. Sem escolha, o botão alinhado à chamada pela esquerda ou direita acompanha essa borda e os demais ficam pelo centro), *Logotipo* e *Chamada* (grupo *Imagens*; ambos com imagem de exemplo). Os exemplos são embutidos no sistema (`web/public/placeholders`) e **nunca vão para o ZIP**. A imagem de exemplo do logotipo é o arquivo como foi fornecido (mostra "DO / PO"); troque o arquivo para mudar.
- Na aba **Camada**, em *Campo da campanha*, ainda dá para marcar manualmente qualquer camada.
- Tudo o que não é campo (fundo, animações, telas) vira o padrão do template, e o Designer define o **enquadramento padrão** da imagem de chamada em cada formato.

### Criativos Rápidos (menu Criativos Rápidos; antigo "Criativos")

1. Escolha *Mídia de divulgação* ou *Mídia avulsa* e o template cadastrado. O formulário mostra **só os campos que o template usa**.
2. Obrigatórios: nome da campanha, cliente, chamada (até 80), texto do botão (até 20), logotipo do cliente e imagem de chamada. Ao lado do logotipo há o seletor **Versão do logotipo** (colorido, preto ou branco; só ficam disponíveis as versões que o logotipo tem — veja *Clientes e logotipos*). A mídia avulsa pede também o **assunto**; o ZIP sai como `mavul_<formato>_<cliente>_<assunto>_<ddmmaa>`.
3. A **pré-visualização** atualiza enquanto você digita: imagem da última tela, com **Ver animação** para rodar; nos pacotes há uma aba por formato.
4. **Imagem de Chamada:** mínimo 424x237, qualquer proporção. É escalada proporcionalmente para cobrir o espaço do banner. Em cada formato dá para **arrastar** para reposicionar, usar a **aproximação** e **Centralizar**; aparece um aviso quando a ampliação passa do ponto em que perde qualidade. O enquadramento volta ao padrão do template quando a imagem é trocada. Na exportação o sistema **recorta a imagem na posição do banner** e reduz fotos muito grandes, para o ZIP não carregar pixels invisíveis. O logotipo do cliente entra inteiro, sem corte.
5. **Posição do botão:** para acertar o botão neste criativo quando o texto o tira do lugar, **arraste o botão no banner do preview** (as setas do teclado movem 1 px, com Shift 10 px) ou use os dois ajustes de *Posição do botão* (horizontal e vertical, em pixels); *Voltar à posição do template* zera. O botão nunca sai do banner por causa do ajuste, e ele vale também ao editar o criativo depois.
6. **Chamada que não cabe:** a fonte diminui sozinha (até 60% do tamanho do template); se ainda assim não couber, aparece um aviso para encurtar.
7. **Página do criativo:** banner animado de cada formato, peso contra o limite, avisos e download de cada ZIP ou de todos ("Baixar os 3 ZIPs"). A tela não tem mais formulário de edição: para mudar algo, use o botão **Editar banner** (abre o banner no editor). O Designer abre qualquer banner no editor; o Operacional só vê; o Atendimento só consulta e baixa.

Os criativos são **cópias independentes**: editar ou apagar o template depois não muda criativos já criados. Animações soltas continuam em **Animações**. Os endereços antigos `/criativos` redirecionam para `/criativos-rapidos`.

> **Atualização da Fase 2:** a migração `006` apaga os dados de teste da ACSO criados na Fase 2 (templates, campanhas, criativos e as imagens deles). O script `seed-acso.mjs` foi removido; crie os templates novos pelo editor.
- **Nome longo de pacote** na listagem de Templates: passando de ~35 caracteres o nome quebra em mais linhas e os botões ficam na coluna.
- **Pré-visualização fixa:** na tela de Criativos Rápidos o banner (com as abas de formato e o botão *Ver animação*) fica **flutuando no topo da coluna** enquanto os ajustes rolam por baixo dele, para o banner continuar visível com o scroll lá embaixo.
- **Logotipo, imagem de chamada e borda por formato (Criativos Rápidos)**: na aba de cada formato da pré-visualização há três opções que valem só para aquele formato; os demais continuam com os da campanha. **Usar outro logotipo só neste formato** (seção *Logotipo*) escolhe um dos logotipos do cliente e a versão **colorido, preto ou branco**, as mesmas do cadastro em Clientes. **Usar outra imagem neste formato** (seção *Imagem de chamada*) envia uma foto só para ele (mesmo mínimo, redução automática e enquadramento por formato); *Voltar à imagem da campanha* desfaz. **Borda interna** escolhe *Igual ao template* (padrão), *Sem borda* (tira a do template), *Padrão* (1px #8c8c8c) ou *Personalizada* (largura de 1 a 50 px e cor); é a mesma borda do editor, e vai no HTML do ZIP. As abas dos formatos com alguma escolha própria ganham um ponto (•). Na API, `formatLogo` (`{ formato: { logoId, variant } }`), arquivos `hero:<formato>` e `border` valem na criação (`POST /api/campaigns`); na edição (`PUT`) `formatLogo`/`border` aceitam `null` para voltar ao da campanha e `formatHeroReset` lista os formatos que voltam à imagem da campanha. Uma troca geral de logotipo ou de foto da campanha não mexe nos formatos que têm a sua.
- **Refinamento (Criativos Rápidos › pré-visualização)**: abaixo do banner, os ajustes de cada formato ficam numa área chamada *Refinamento*, em cards. **Básico** (sempre abertos, nesta ordem): Borda interna, Logotipo, Enquadramento da imagem de chamada, Posição do texto de chamada e Posição do botão CTA. **Avançado** (card em sanfona, recolhido até o clique; um ponto laranja no título avisa que há ajuste naquele formato): Imagem de chamada customizada.
- **Enquadramento em px (Criativos Rápidos)**: em *Preencher*, Horizontal e Vertical agora são em **pixels a partir do centro** (controle deslizante + campo numérico; positivo = foto para a direita/para baixo; eixo sem sobra fica desabilitado). Internamente o foco continua em % (0 a 1), então os enquadramentos dos templates e dos criativos já criados seguem valendo e se adaptam a qualquer foto; a conversão usa o quanto a foto passa da área (`heroOverflow`, `focusToShift`, `shiftToFocus`). Em *Caber inteira* há deslocamento livre em px a partir do centro (`dx`/`dy` no enquadramento, `shift` na camada de imagem, até ±5000 px): o que passa da área é cortado, dá para arrastar a imagem no banner e o Editor tem os campos *Deslocamento horizontal/vertical* na camada.
- **Ajustes por formato na pré-visualização do Criativos Rápidos** (cada formato tem o seu, valem na criação e na edição da campanha): *Logotipo* (tamanho de 20% a 300%, em relação ao do template, e posição horizontal/vertical), *Posição do texto de chamada* (horizontal/vertical) e *Enquadramento da imagem de chamada* com **Ajuste** (Preencher recorta / Caber inteira / Esticar, como no editor), aproximação e sliders de foco horizontal/vertical (além de arrastar). Campos da campanha: `logoAdjust`, `headlineMove` e `framing[formato].fit`.

## Linha do tempo, cores por tela e aba HTML (Fase 3, etapa 4)

- **Redimensionar na linha do tempo:** cada barra de camada tem uma alça em cada ponta. Arraste a alça esquerda (início) ou a direita (fim) para ajustar o tempo; os valores aparecem numa dica enquanto arrasta, andam de 0,1 em 0,1 s e **grudam** nas bordas das telas, no 0 e no fim da animação (segure **Alt** para desligar o encaixe). Cada arrasto vale **um único** Ctrl+Z. Camadas travadas ou no modo só leitura não têm alças.
- **Cor por tela:** as linhas de camada da linha do tempo alternam duas cores (cor sim, cor não) conforme a tela da camada, para ver rápido a qual tela cada elemento pertence.
- **Botão "Voltar à Home"** da barra do topo fica com o texto branco ao passar o mouse, nos temas claro e escuro.
- **Aba HTML (coluna direita, só em banners, não em templates):**
  - *HTML da peça:* editor de texto com o `index.html` que vai no ZIP. É **editável e vale na exportação**: se você alterar o texto, a sua versão substitui o HTML gerado no ZIP (limite de 600 KB). O estado aparece como *Gerado automaticamente* ou *Editado à mão*. Se o desenho mudar depois da edição, o sistema avisa que o ZIP está levando um HTML desatualizado e oferece **Regerar a partir do desenho** (descarta a edição) ou **Manter o editado**. **Voltar ao HTML gerado** descarta a edição (Ctrl+Z desfaz). **Copiar HTML** copia o texto.
  - *Peso e recursos:* peso total contra o limite do formato e a lista de arquivos do pacote (o `index.html` e cada imagem, com o peso e **em quais camadas** ela é usada). O cálculo usa o rascunho do editor, sem precisar salvar. Os avisos da exportação aparecem aqui também, inclusive os do HTML editado à mão: referência a arquivo que não existe no pacote e recurso externo (`http(s)`).
  - A edição fica no projeto (`htmlOverride`), vai junto no Salvar e é aplicada no download do ZIP e no relatório de exportação. Rota de conferência sem salvar: `POST /api/projects/:id/export/preview`.
- **Copiar entre formatos:** a cópia (Ctrl+C) agora fica numa área de transferência **compartilhada**, então dá para copiar camadas no Billboard, trocar de formato na aba do pacote e colar (Ctrl+V) no Retângulo Médio ou no Mobile, até em outra aba do navegador. Ao colar em outro formato o sistema leva as **imagens** junto (copia os arquivos para o projeto de destino) e **adapta ao tamanho do banner**: posição e caixa de formas e imagens acompanham cada eixo; texto, botão e ícone escalam pelo menor fator, para não deformar; fontes, bordas, padding e a posição inicial das animações também acompanham. No menu de contexto, *Colar mantendo o tamanho em pixels* cola sem escalar (só encaixa dentro do banner). Se o destino já tem o campo do template (chamada, botão, logotipo…), a cópia entra como camada comum. **Copiar estilo / Copiar estilo e animação** e **Colar estilo** também valem entre formatos (o estilo copia a fonte, o tamanho e as cores exatos). Rota: `POST /api/projects/:id/assets/import`.

- **Ícone de play** no botão *Reproduzir* (vira pausa enquanto toca).
- **Aviso de chamada que não cabe** (aba *Projeto* do template): além de dizer que o texto de exemplo de 80 caracteres não cabe na caixa, o aviso lista os caminhos para resolver **com os números calculados para aquela caixa** — altura mínima da caixa (a chamada curta não muda de lugar, o texto fica no topo), largura mínima (só se ainda couber dentro do banner) e a maior fonte que cabe —, cada um numa linha (`headlineFitIssue` em `shared/src/templates.ts`; o teste confere que seguir cada sugestão resolve).
- **Template sem imagem de chamada**: na aba *Projeto* do editor de template há a opção **“Este pacote/template não usa imagem de chamada”** (migração `011_no_hero.sql`: `template_packs.no_hero` para pacotes de divulgação, `projects.no_hero` para template avulso; `PUT /api/template-packs/:id/options` e `PUT /api/templates/:id/options`, `{ noHero }`, só quem edita templates). Marcada, a imagem principal **deixa de ser exigida** (`packStatus`/`avulsoStatus` aceitam `{ noHero }`): o pacote fica “Completo” sem o campo, o Criativos Rápidos não pede a foto (o servidor não exige nem guarda a imagem, e o formulário não a pede) e logotipo, texto de chamada e texto do botão continuam obrigatórios. É uma declaração explícita para que esquecer o campo continue sendo avisado: se a opção está marcada **e** algum formato tem o campo *Imagem de Chamada*, o template fica incompleto (conflito, `heroConflict`) e o botão *Chamada* do editor pergunta se quer desmarcar a opção antes de inserir. A opção é salva na hora (fora do desfazer do editor) e acompanha a duplicação de pacotes e de templates avulsos. Imagens comuns do template (arte fixa) seguem como sempre.
- **Debug e logs** (Sistema › **Debug**, só o administrador): um interruptor liga e desliga o registro (`app_settings.debug_enabled`, migração `010_debug_logs.sql`; começa **desligado**). Ligado, o servidor grava em `debug_logs` as respostas **4xx** (o 401 de rotina do `/api/auth/me` fica de fora), os **5xx** com a pilha do erro e as requisições **lentas** (≥ 2 s, o que inclui exportações demoradas), cada uma com rota, pessoa e tempo; e o navegador de qualquer pessoa reporta **erros não tratados, promessas rejeitadas e `console.error`** (`web/src/debug.ts`, `POST /api/debug/client`) com o contexto da tela: rota, build, tema, tamanho da janela e, no editor, o **projeto, a tela e o JSON da camada selecionada** — pensado para reproduzir bugs como os de camada. Senhas, tokens, cookies e afins são removidos (`sanitizeDetails` em `server/src/debug.ts`) e textos/objetos grandes são cortados. O registro guarda **7 dias ou 5000 linhas** (o que estourar primeiro; a limpeza roda sozinha a cada 50 gravações). A página lista com filtro por nível/origem e busca, mostra os detalhes ao clicar na linha, **baixa tudo em JSON** e **limpa**. Com o debug ligado o selo de build do canto da tela ganha a flag laranja **Debug** (o status é público em `GET /api/debug/status`, então vale até na tela de login; as telas abertas se atualizam em até 1 minuto ou ao voltar o foco). Rotas (admin): `PUT /api/debug/status`, `GET /api/debug/logs`, `GET /api/debug/logs/download`, `DELETE /api/debug/logs`. Ainda **não** registra ações de usuário (auditoria de quem editou o quê) — isso fica para depois. **Requisições lentas** (2 s ou mais) agora trazem nos detalhes o que explica a demora: quantas requisições estavam em andamento ao iniciar e ao terminar, a carga do servidor (`loadavg`) e o número de núcleos, a memória usada e as **etapas internas** medidas (por exemplo, `buildExport`: tamanho das imagens, ms para preparar e para comprimir, tentativas de peso (`tentativasDePeso`) e se veio do cache). O navegador também registra respostas que demoram 8 s ou mais e requisições que ficam sem resposta.
- **Tela de login**: fundo **igual ao da splash** (manchas roxa, laranja, verde e rosa desfocadas que trocam de lugar sem parar; `.splash-bg` em `styles.css`, espelhando `public/splash/index.html`), e o box de login em **vidro/acrílico** com o logotipo centralizado — cantos arredondados, tint `#14161c` translúcido, desfoque do fundo (`backdrop-filter`), borda e brilho finos; logotipo sempre na versão clara. A entrada do box é coordenada com a splash: enquanto ela cobre a tela, `<html>` recebe `data-splash="show"` (`web/src/Splash.tsx`) e o box fica invisível; quando a splash começa a se dissolver o box sobe com fade/desfoque e os itens entram em cascata. Sem splash (movimento reduzido) o box anima na hora; com `prefers-reduced-motion` não há animação.
- **Botão direito em área vazia** (tela sem camadas no painel *Camadas*, espaço vazio da linha do tempo ou barra de uma tela): abre o menu de **Colar** (Ctrl+V, *Colar no ponto vermelho*, *Colar mantendo o tamanho em pixels*) já na tela clicada. Arrastar uma forma, texto ou botão **não** abre mais a edição de nós/texto: o duplo clique só vale quando o segundo clique termina sem mover o mouse. O preview do editor ganhou uma rede de segurança (recarrega o iframe de trás se o carregamento não concluir em 4 s e força o recarregamento quando o HTML coincide com o do outro iframe), para que uma troca de cor/degradê nunca fique sem aparecer.
- **Duplicar para a próxima tela / todas as telas** (menu de contexto da camada, só aparece "todas" com mais de uma tela): a cópia **vai sem animações** (entrada, saída e keyframes zerados; texto volta para "sem animação por…"). Em "todas as telas" a cópia **mantém a posição, a ordem e a linha** do original: se na tela de destino já há elemento naquela posição de empilhamento, ele (e os seguintes) é empurrado para cima; se a tela tem menos elementos, a cópia vai para o topo. **Limpar animações** (menu de contexto e botão na aba *Camada*) tira todas as animações do elemento.
- **Programa (Elementos › Imagens › Programa):** lista os programas cadastrados em *Sistema › Programas* e insere o logotipo como camada de imagem. No seletor dá para escolher uma **forma atrás do logotipo** (quadrado, retângulo, elipse, círculo) e a cor. A forma faz parte **da mesma camada** (campo `backdrop` da camada de imagem: `shape`, `color`, `padding`), então não cria outro elemento na linha do tempo: a caixa da camada é a forma e o logotipo fica dentro, com uma *margem*. Na aba *Camada*, a seção **Fundo do logotipo** troca a forma, a cor e a margem; o tamanho da forma é o da própria caixa (largura/altura, ou as alças). Quadrado e círculo usam o menor lado, centralizado. Com fundo o logotipo sempre cabe inteiro dentro da forma. A forma sai no HTML/ZIP como SVG atrás da imagem.

- **Copiar/colar posição, tamanho e rotação:** no menu do botão direito, *Copiar posição, tamanho e rotação* (de uma camada) e quatro colagens: *tudo*, *só a posição*, *só o tamanho* ou *só a rotação*, nas camadas selecionadas (as travadas ficam como estão; botão com largura automática mantém a largura). Vale entre formatos do pacote e abas do navegador, em pixels.
- **Menu do botão direito em blocos**, cada um com um título simples e separado por uma linha: *Camada* (ordem, renomear, editar nós, unir formas, trocar imagem, ocultar, travar), *Copiar* (copiar, duplicar, duplicar para as telas, copiar estilo e posição/tamanho/rotação), *Colar* (colar, colar estilo, colar posição/tamanho/rotação) e *Excluir* (limpar animações, excluir). Em janela baixa o menu rola.
- **Cadeado de proporção** (corrente, como no Photoshop) entre *Largura* e *Altura* na aba *Camada*: travado, mudar uma medida muda a outra mantendo a proporção que a camada tem na hora. Fica lembrado no navegador.

## Sistema

O menu **Sistema** tem abas por perfil: *Fontes* e *Preferências* para todos; *Usuários*, *Banners* e *Geral* (contagens, limpeza de temporários e registro de atividades) só para o Admin. Em *Preferências* cada pessoa escolhe o **tema** da ferramenta (Automático, que segue o sistema operacional, Claro ou Escuro; o botão ☾/☀ no topo troca rápido, e a escolha fica salva no navegador) e o intervalo do salvamento automático do editor (ou desliga). Os banners e as pré-visualizações mantêm as cores reais da arte nos dois temas.

**Programas:** mesma tela dos Clientes (busca, lista enxuta, logotipos colorido/preto/branco), para os logotipos dos **programas exibidos na TV**. Fica em *Sistema › Programas* (`/sistema/programas`). Usa a mesma tabela de clientes com a coluna `kind` (`client`|`program`, migração `009`; o nome é único dentro de cada tipo), rotas `/api/programs` e permissões `programs:read` (Admin, Designer, Operacional), `programs:write` (Admin, Designer) e `programs:delete` (Admin). Programa nunca aparece como cliente de projeto ou campanha.

**Banners em lote (só Admin):** a listagem tem seletor *Por página* (25, 50 ou 100), **Excluir** em cada linha e uma caixa de seleção por linha (e no cabeçalho). *Selecionar todos* é um botão liga/desliga que vale para a página mostrada (a seleção de outras páginas é mantida; o contador mostra o total). *Baixar todos os selecionados* gera um ZIP único com o ZIP final de cada banner (`POST /api/system/banners/download`, até 100 por vez; banner que não exporta, como uma animação sem camadas, fica de fora e o sistema avisa quantos). *Excluir todos os selecionados* pede confirmação (`POST /api/system/banners/delete`); se uma campanha ficar sem nenhum banner, ela também é removida. Templates nunca entram.

**Banners (só Admin):** listagem corrida de todos os banners do sistema, do mais recente para o mais antigo (criativos do Criativos Rápidos e animações; templates não entram), com origem, cliente, mídia, formato, quem criou, busca, filtro por origem, paginação e download do ZIP de cada um. O endereço antigo `/fontes` redireciona para `/sistema/fontes`.

## Navegação (Fase 3, etapa 2)

- **Barra de caminho** no topo de todas as telas (inclusive acima do cabeçalho do editor), montada pelo tipo de página e não pelo histórico: `Home › Animações › Nome`, `Home › Sistema › Fontes`, `Home › Templates › Nome`, `Home › Criativos Rápidos › Campanha › Billboard`. Cada passo é clicável, e o botão **Voltar à Home** fica à esquerda dela em todas as telas, menos na própria Home. No editor, sair com alterações não salvas pergunta o que fazer, seja pelo caminho, pelo botão ou pelo Voltar do navegador.
- **Fade entre telas:** toda tela aberta (e o editor) entra com um fade de 0,3 s; o cabeçalho e a barra de caminho ficam parados. Sem animação para quem pede movimento reduzido.
- **Splash de abertura:** ao carregar a URL aparece o logotipo animado sobre o degradê da marca em movimento (cerca de 3,5 s; clique ou Esc pula; some sozinha para quem pede movimento reduzido no sistema). Os arquivos ficam em `web/public/splash` (`logo.js` exportado do Animate, CreateJS embutido para funcionar sem internet e `index.html` com o fundo animado). Para trocar a animação, substitua `logo.js` por uma nova exportação do Animate com o mesmo nome de composição, ou ajuste o `index.html`.
- **Degradê em movimento:** ao passar o mouse num card da Home ou na barra de caminho (a de endereço, acima do menu), aparece o **mesmo degradê da splash e da tela de login**: quatro manchas de cor (roxo, laranja, verde e rosa) sobre laranja que andam e voltam, cada uma no seu ritmo (7, 8, 6,5 e 9 s, as mesmas trajetórias da splash, em % do elemento). É uma camada de `radial-gradient` com os centros em propriedades `@property` animadas (`--m1x`…`--m4y`, `mesh-1..4` em `styles.css`). A barra de caminho fica parada num quadro do degradê e só anima com o mouse em cima; com movimento reduzido nada anima.
- **Home** (`/`): título maior (sem a frase de boas-vindas); a grade tem **3 colunas** (3 cards normais ou 1 grande + 1 normal por linha; em tela estreita 2 e depois 1 coluna) e há mais espaço entre o menu e os cards; os cards *Criar banner usando template* e *Criar Animação* têm o **dobro da largura** (valem por dois); cards agrupados em *Mídia de divulgação*, *Mídia avulsa*, *Correção de material*, *Criação de vídeos* e *Gerenciador de conteúdo*, com o degradê da marca ao passar o mouse, e a barra lateral *Continuar de onde parou* com os últimos projetos (no celular ou janela estreita ela vai para o topo). Cada perfil só vê os cards que pode usar; funções que ainda não existem aparecem apagadas, com a marca *Em breve*.

> **Desempenho do pacote (ZIP):** gerar o pacote decodifica e reduz as imagens uma vez só e, se passar do peso máximo, procura a maior qualidade que cabe testando a melhor e a pior primeiro e dividindo ao meio (3 a 4 tentativas, antes eram até 7), recomprimindo apenas o resultado (antes cada tentativa refazia tudo). Os pacotes dos criativos de uma campanha são montados até 3 ao mesmo tempo ao abri-la. O PNG paletizado usa esforço 5 (o 10 levava segundos por foto sem ganho de peso). O pacote pronto fica em memória por 10 minutos (até 80 pacotes), com chave calculada dos dados do banner e dos arquivos de imagem, então abrir um pacote de Criativos Rápidos (relatório + cada arquivo da pré-visualização) não refaz o trabalho, e pedidos iguais simultâneos dividem a mesma geração.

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
| 3 (ajustes) | **Entregue (em teste):** etapa 1 (editor: painéis redimensionáveis, telas contíguas, fonte proporcional, Voltar à Home, salvamento automático) e etapa 2 (navegação: caminho clicável, Home de cards, Fontes dentro de Sistema). etapa 3 (templates de divulgação e avulsos, Criativos Rápidos com pré-visualização e enquadramento da imagem). |
| 3 (melhorias) | **Entregue (em teste):** Projetos virou Animações (cliente opcional), Clientes com busca, paginação e logotipos preto/branco, versão do logotipo nos Criativos Rápidos, Duplicar template, tema claro/escuro e lista de banners do Admin. |
| 3 | Modo Avançado (linha do tempo e keyframes, animação de texto por letra/linha). |
| 4 | Conversão para vídeo MP4 (Chromium + FFmpeg, 29,97 fps, uma faixa de áudio por projeto). |

## Avisos e confirmações

As confirmações (excluir cliente, logotipo, fonte, animação, template, pacote, campanha, tela e camada, trocar imagem em várias telas) aparecem num **modal no meio da tela** (`web/src/Feedback.tsx`), no lugar do `confirm()` do navegador: seguem o tema, têm foco no botão seguro (Cancelar nas ações de excluir), fecham com Esc ou clique fora e permitem mais de duas opções. Os avisos de sucesso (por exemplo "Projeto salvo.") aparecem como **toasts no canto inferior direito**, que somem sozinhos; erros continuam em destaque na página. Sem biblioteca extra: o código é nosso e só existe no DOM enquanto o aviso está aberto.

Pedidos de texto (renomear cliente, programa ou pacote de templates; nova senha de usuário) também usam um modal (`dialog.prompt`, no mesmo `Feedback.tsx`) no lugar do `prompt()` do navegador: o campo já vem preenchido e selecionado, Enter confirma, Esc cancela, campo vazio não salva e a senha fica escondida (mínimo de 10 caracteres).

## Ordenação das listas

Toda tabela com cabeçalho tem **ordenação por coluna** (`web/src/sort.tsx`; regras em `shared/src/sort.ts`): o clique ordena do menor para o maior, o segundo clique inverte e o terceiro volta à ordem original; a seta no título mostra o sentido (▲ crescente, ▼ decrescente, ↕ ordenável). Datas e pesos começam do mais novo/maior. Texto não diferencia maiúsculas nem acentos, números dentro do texto seguem a ordem natural (“beta 2” antes de “beta 10”) e valores vazios ficam sempre no fim. Vale em: Criativos Rápidos, Animações, Templates (pacotes e avulsos), Fontes, Usuários, Registro de atividades (Sistema › Geral) e a tabela de peso da aba HTML do editor (o `index.html` fica fixo no topo). **Banners** (Sistema › Banners) e **Debug** ordenam no servidor (`sort` e `dir` na consulta, só colunas de uma lista fechada), então a ordem vale para todas as páginas e não só para a que está na tela; no Debug o nível ordena por gravidade (erro, aviso, informação). Clientes e Programas seguem com o seletor “Ordenar pelo nome”.

## Editor: encaixe do palco

Em **Ajustar** o palco já cabe na área, então essa área não tem barras de rolagem (só aparecem com zoom manual). Antes, qualquer sobra de poucos pixels fazia a barra aparecer e sumir, o que mudava o tamanho da área e o zoom de encaixe sem parar, e o canvas “tremia” (por exemplo, alternando 115% e 117%) em certas larguras do painel direito. O zoom de encaixe também é arredondado para baixo, e se o encaixe voltar a oscilar o Debug registra um aviso “Palco do editor oscilando” com as medidas da tela.
