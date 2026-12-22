# SepamLab

Bancada local para ensaios de leitura Modbus TCP, com perfis T40, S40 e T87. Cada dispositivo tem memória, conexões, identificação e histórico próprios. O aplicativo funciona sem supervisório e sem dependências de npm.

![Bancada local com três relés](docs/bancada.png)

## Abrir

No Windows, com Node.js 22 ou superior no PATH ou em `runtime/node.exe`, dê dois cliques em **Abrir SepamLab.cmd**. Em outros sistemas, execute `node server.cjs`. Acesse [o painel local](http://127.0.0.1:18740). Para encerrar, abra a janela do servidor e pressione Ctrl+C. Fechar a aba mantém o servidor em execução.

Na primeira abertura há dois T40 e um T87 em 127.0.5.1, 127.0.5.2 e 127.0.5.3, porta 1502, ID 1. As potências iniciais são 350, 120 e 280 kW. Esses dados são fictícios e independentes. Alterar a corrente não recalcula a potência.

1. Selecione o relé na lateral. Em **Medições**, escreva o valor na unidade indicada e clique em **Aplicar**. Cada aplicação grava uma linha.
2. Em **Digitais**, altere um bit sem apagar os demais. **Registradores** permite editar palavras manuais na base decimal zero, inclusive a identificação do relé. **Zerar valores** restaura a identificação original.
3. Em **Tráfego**, confira os 80 pedidos mais recentes deste relé. O painel exibe função, endereço, quantidade e até 16 bytes de dados da resposta ou o código de exceção.
4. Para ensaiar perda de comunicação, pare apenas um relé e observe seu cliente. A condição “Em escuta” indica porta aberta, sem garantir que um cliente esteja consultando as tags.

## Senoide e rampa

Em **Medições → Simular**, escolha o mínimo, o máximo e o período de 1 a 86400 segundos. A senoide parte do mínimo e volta a ele. A rampa sobe e reinicia ao fim de cada ciclo. Escolha um período maior que várias consultas do cliente para enxergar a evolução. O servidor calcula os valores a cada leitura, inclusive com o navegador fechado. Cada amostra respeita a resolução da medição.

Clique no botão da curva e em **Parar** para restaurar o valor manual. Aplicar outro valor ou editar uma palavra correspondente interrompe a curva. As configurações em `waves` acompanham a exportação e usam o instante `start` em milissegundos Unix como referência. As curvas continuam seguindo o relógio enquanto a comunicação estiver parada.

**Fator de potência** aceita −1 a 1 em passos de 0,01. Para reproduzir o sinal exibido pelo driver EPO testado, T40 e S40 espelham 301 em 336 e controlam automaticamente os bits 13 e 14 da palavra 264. FP negativo ativa TS126 (indutiva). FP positivo ou zero ativa TS127 (capacitiva). Esse tratamento do zero evita leitura indefinida no driver. T87 usa 560–561. A simulação não calcula o quadrante físico a partir de P e Q.

## Testar eventos

1. Em **Digitais**, alterne `Prot5051_1`. Cada transição de um bit cadastrado gera um evento com hora local do computador. Alterar a palavra bruta do bit também gera eventos. Uma curva de corrente por si só não dispara a proteção.
2. Em **Eventos**, acompanhe as últimas 80 ocorrências de cada fila. “Confirmado” indica que o cliente confirmou a leitura do lote pelo protocolo. O reconhecimento pelo operador é separado. Confira os registros no histórico do supervisório.
3. As filas de 64 posições são independentes e ficam em memória. Um cliente que só lê a primeira pode deixar a segunda cheia. A última posição sinaliza perda. Reiniciar o servidor, substituir a bancada ou recriar o relé ao editar sua configuração descarta as filas.

As tabelas começam em 64 e 112 (decimal), com uma palavra de troca e até quatro eventos de oito palavras. O lote permanece estável até a confirmação do número de sequência no byte superior com byte inferior zero. O byte inferior 255 limpa a fila correspondente. Relógio (2–5), tabelas e indicadores de presença são automáticos.

## Salvar e transportar dispositivos

Em **Gerenciar bancada**, exporte todos os dispositivos ou somente o selecionado. O arquivo JSON contém uma lista, mesmo no caso de um único dispositivo. Ao importar, **Adicionar e preservar existentes** ignora combinações de IP e porta já presentes. **Substituir a bancada** encerra os dispositivos anteriores depois da confirmação. Em ambos os casos os importados começam parados. Revise as portas e clique em **Iniciar todos**.

Exemplo importável, com 350 kW e 150 A na fase A, em [examples/t40.json](examples/t40.json). O campo `words` guarda palavras brutas entre 0 e 65535. A configuração atual é salva em `local/devices.json`. Coloque um JSON adicional em `local/bancada.json` para habilitar a opção **Carregar bancada local**. Arquivos privados devem ficar em `local/`, ignorada pelo Git. A memória de tráfego não é exportada.

O servidor limita a bancada a 100 dispositivos. Cada IP deve pertencer a 127.0.0.0/8 e o par IP e porta deve ser exclusivo. ID de 1 a 247. Se outro simulador estiver escutando em qualquer interface na porta 502, desconecte-o antes de iniciar relés nessa porta. O programa não altera a rede nem o projeto do cliente.

## Escopo e limites

- Funções 01 e 02 leem os bits da mesma memória usada por 03 e 04. O endereço do bit é 16 vezes a palavra mais o índice, começando em zero. As únicas escritas Modbus permitidas são FC06 e FC16 de uma palavra nos endereços de troca de eventos. A edição é feita localmente pelo painel.
- Palavras não cadastradas retornam zero. A comunicação bem-sucedida não confirma que determinado ponto existe no equipamento físico. Atuação de proteções, oscilografia, sincronismo externo e comandos de manobra não são emulados.
- O arquivo `profiles.json` define endereço, largura, expoente decimal e índice do bit conforme o caso. Dois registradores usam a palavra alta primeiro. T40 e S40 usam a potência no endereço 296. O T87 usa 554 e 555 em décimos de kW. A identificação T87 é parcial e requer validação com o driver do cliente.
- Os perfis são para teste de integração. A presença de uma grandeza no mapa da família não garante disponibilidade no relé instalado. Compare sinal, escala e recursos com o manual e equipamento real antes do comissionamento.
- Serviço de laboratório com acesso local, sem autenticação. Não exponha as portas por proxy ou encaminhamento.

## Verificar

Execute `node --test test/*.test.cjs` com a porta 18502 disponível nos IPs de teste. Os testes cobrem leituras, exceções, escala, preservação de bits e isolamento simultâneo de 35 relés.

Referências técnicas da Schneider Electric · [Série 40, PCRED301006EN](https://download.se.com/files?p_Doc_Ref=PCRED301006EN&p_enDocType=User+guide#page=162) e [Série 80, SEPED303002EN](https://www.se.com/uk/en/download/document/SEPED303002EN/). Projeto independente.
