import { ExamInputField, ExamReportMode, FieldType } from '../../domain/entities';
import { CatalogExam2026Item } from './catalog2026';

export interface FieldBlueprint {
  field_name: string;
  field_label: string;
  field_type: FieldType;
  unit?: string;
  options?: string[];
  is_required?: boolean;
}

export interface ExamTemplateConfig {
  report_mode: ExamReportMode;
  default_report_html: string | null;
  input_fields: FieldBlueprint[];
}

const PCR_OPTIONS = ['Não Detectado', 'Detectado', 'Indeterminado'];
const RAPID_TEST_OPTIONS = ['Não Reagente (Negativo)', 'Reagente (Positivo)', 'Inconclusivo'];
const SORO_OPTIONS = ['Não Reagente', 'Reagente', 'Indeterminado'];
const ASPECTO_SORO_OPTIONS = [
  'Límpido Normal',
  'Discretamente Lipêmico',
  'Lipêmico',
  'Hemolisado',
  'Ictérico',
];

function fNum(
  field_name: string,
  field_label: string,
  unit = '',
  is_required = true
): FieldBlueprint {
  return { field_name, field_label, field_type: 'number', unit, options: [], is_required };
}

function fText(
  field_name: string,
  field_label: string,
  unit = '',
  is_required = false
): FieldBlueprint {
  return { field_name, field_label, field_type: 'text', unit, options: [], is_required };
}

function fArea(
  field_name: string,
  field_label: string,
  is_required = false
): FieldBlueprint {
  return { field_name, field_label, field_type: 'textarea', unit: '', options: [], is_required };
}

function fSelect(
  field_name: string,
  field_label: string,
  options: string[],
  is_required = true
): FieldBlueprint {
  return { field_name, field_label, field_type: 'select', unit: '', options, is_required };
}

// =============================================================================
// REUSABLE FIELD GROUPS
// =============================================================================

const HEMOGRAMA_FIELDS: FieldBlueprint[] = [
  fNum('eritrocitos', 'Hemácias', '/mm³', true),
  fNum('hemoglobina', 'Hemoglobina', 'g/dL', true),
  fNum('hematocrito', 'Hematócrito', '%', true),
  fNum('vcm', 'V.C.M.', 'fL', false),
  fNum('hcm', 'H.C.M', 'Pg', false),
  fNum('chcm', 'C.H.C.M.', '%', false),
  fArea('observacao_eritrograma', 'Observação Eritrograma', false),
  fNum('plaquetas', 'Plaquetas', '/mm³', true),
  fArea('observacao_plaquetas', 'Observação Plaquetas', false),
  fNum('leucocitos_totais', 'Leucócitos Totais', '/mm³', true),
  fNum('bastonetes_rel', 'Bastonetes (%)', '%', false),
  fNum('bastonetes_abs', 'Bastonetes (/mm³)', '/mm³', false),
  fNum('segmentados_rel', 'Segmentados (%)', '%', false),
  fNum('segmentados_abs', 'Segmentados (/mm³)', '/mm³', false),
  fNum('linfocitos_rel', 'Linfócitos (%)', '%', false),
  fNum('linfocitos_abs', 'Linfócitos (/mm³)', '/mm³', false),
  fNum('monocitos_rel', 'Monócitos (%)', '%', false),
  fNum('monocitos_abs', 'Monócitos (/mm³)', '/mm³', false),
  fNum('eosinofilos_rel', 'Eosinófilos (%)', '%', false),
  fNum('eosinofilos_abs', 'Eosinófilos (/mm³)', '/mm³', false),
  fNum('basofilos_rel', 'Basófilos (%)', '%', false),
  fNum('basofilos_abs', 'Basófilos (/mm³)', '/mm³', false),
  fArea('observacao_leucograma', 'Observação Leucograma', false),
  fNum('proteinas_plasmaticas', 'Proteínas Plasmáticas', 'g/dL', false),
  fText('material', 'Material', '', false),
  fText('metodo', 'Método', '', false),
];

const HEMOGRAMA_RESUMIDO_FIELDS: FieldBlueprint[] = [
  fNum('eritrocitos', 'Hemácias', '/mm³', true),
  fNum('hemoglobina', 'Hemoglobina', 'g/dL', true),
  fNum('hematocrito', 'Hematócrito', '%', true),
  fNum('vcm', 'V.C.M.', 'fL', false),
  fNum('chcm', 'C.H.C.M.', '%', false),
  fArea('observacao_eritrograma', 'Observação Eritrograma', false),
  fNum('plaquetas', 'Plaquetas', '/mm³', true),
  fArea('observacao_plaquetas', 'Observação Plaquetas', false),
  fNum('leucocitos_totais', 'Leucócitos Totais', '/mm³', true),
  fArea('observacao_leucograma', 'Observação Leucograma', false),
  fNum('proteinas_plasmaticas', 'Proteínas Plasmáticas', 'g/dL', false),
];

const URINA_ROTINA_FIELDS: FieldBlueprint[] = [
  fSelect('cor', 'Cor', ['Amarelo claro', 'Amarelo citrino', 'Amarelo ouro', 'Âmbar', 'Avermelhada', 'Acastanhada'], true),
  fSelect('aspecto', 'Aspecto', ['Límpido', 'Ligeiramente turvo', 'Turvo'], true),
  fNum('densidade', 'Densidade', '', true),
  fNum('ph', 'pH', '', true),
  fSelect('proteinas', 'Proteínas', ['Negativo', 'Traços', '+', '++', '+++'], true),
  fSelect('glicose', 'Glicose', ['Negativo', '+', '++', '+++'], true),
  fSelect('corpos_cetonicos', 'Corpos Cetônicos', ['Negativo', 'Traços', '+', '++', '+++'], false),
  fSelect('bilirrubina', 'Bilirrubina', ['Negativo', '+', '++', '+++'], false),
  fSelect('sangue_oculto', 'Sangue Oculto / Hemoglobina', ['Negativo', 'Traços', '+', '++', '+++'], false),
  fText('hemacias_sedimento', 'Hemácias (Sedimento)', '/campo', false),
  fText('leucocitos_sedimento', 'Leucócitos (Sedimento)', '/campo', false),
  fText('celulas_epiteliais', 'Células Epiteliais', '', false),
  fText('cristais', 'Cristais', '', false),
  fText('cilindros', 'Cilindros', '', false),
  fText('bacterias', 'Bactérias', '', false),
  fArea('observacoes_urinalise', 'Observações / Conclusão', false),
];

const CULTURA_ANTIBIOGRAMA_FIELDS: FieldBlueprint[] = [
  fSelect('crescimento_bacteriano', 'Crescimento Bacteriano', [
    'Positivo (> 100.000 UFC/mL)',
    'Crescimento moderado (10.000 a 100.000 UFC/mL)',
    'Positivo (Crescimento em meio de cultivo)',
    'Ausência de crescimento bacteriano em 48h',
  ], true),
  fText('agente_isolado', 'Microrganismo Isolado', '', true),
  fNum('contagem_colonia_ufc', 'Contagem de Colônias', 'UFC/mL', false),
  fText('antibiograma_sensivel', 'Antimicrobianos Sensíveis (S)', '', false),
  fText('antibiograma_intermediario', 'Antimicrobianos Intermediários (I)', '', false),
  fText('antibiograma_resistente', 'Antimicrobianos Resistentes (R)', '', false),
  fArea('nota_tecnica', 'Nota Técnica / Observações', false),
];

const CULTURA_AEROBIOS_ANAEROBIOS_FIELDS: FieldBlueprint[] = [
  fSelect('aerobios_crescimento', 'Aeróbios - Crescimento Bacteriano', [
    'Positivo (> 100.000 UFC/mL)',
    'Crescimento moderado (10.000 a 100.000 UFC/mL)',
    'Positivo (Crescimento em meio de cultivo)',
    'Ausência de crescimento bacteriano em 48h',
  ], false),
  fText('aerobios_agente_isolado', 'Aeróbios - Microrganismo Isolado', '', false),
  fNum('aerobios_contagem_colonia', 'Aeróbios - Contagem de Colônias', 'UFC/mL', false),
  fText('aerobios_antibiograma_sensivel', 'Aeróbios - Antimicrobianos Sensíveis (S)', '', false),
  fText('aerobios_antibiograma_intermediario', 'Aeróbios - Antimicrobianos Intermediários (I)', '', false),
  fText('aerobios_antibiograma_resistente', 'Aeróbios - Antimicrobianos Resistentes (R)', '', false),
  fSelect('anaerobios_crescimento', 'Anaeróbios - Crescimento Bacteriano', [
    'Positivo (> 100.000 UFC/mL)',
    'Crescimento moderado (10.000 a 100.000 UFC/mL)',
    'Positivo (Crescimento em meio de cultivo)',
    'Ausência de crescimento bacteriano em 72h',
  ], false),
  fText('anaerobios_agente_isolado', 'Anaeróbios - Microrganismo Isolado', '', false),
  fNum('anaerobios_contagem_colonia', 'Anaeróbios - Contagem de Colônias', 'UFC/mL', false),
  fText('anaerobios_antibiograma_sensivel', 'Anaeróbios - Antimicrobianos Sensíveis (S)', '', false),
  fText('anaerobios_antibiograma_intermediario', 'Anaeróbios - Antimicrobianos Intermediários (I)', '', false),
  fText('anaerobios_antibiograma_resistente', 'Anaeróbios - Antimicrobianos Resistentes (R)', '', false),
  fArea('nota_tecnica', 'Nota Técnica / Observações', false),
];

// =============================================================================
// PRE-FILLED RICH TEXT TEMPLATES (ONLY FOR EXAMS THAT BENEFIT FROM THEM)
// =============================================================================

const HEMOGRAMA_DEFAULT_HTML = `<h3 style="text-align:center;font-weight:700;margin-bottom:10px;">HEMOGRAMA COMPLETO</h3>
<p><strong>Eritrograma:</strong></p>
<ul>
  <li>Hemácias: <strong>_______</strong> /mm³</li>
  <li>Hemoglobina: <strong>_______</strong> g/dL</li>
  <li>Hematócrito: <strong>_______</strong> %</li>
  <li>V.C.M.: <strong>_______</strong> fL</li>
  <li>H.C.M: <strong>_______</strong> Pg</li>
  <li>C.H.C.M.: <strong>_______</strong> %</li>
</ul>
<p><strong>Normocitose e normocromia.</strong></p>
<p><strong>Plaquetas:</strong> <strong>_______</strong> /mm³</p>
<p><strong>Leucograma:</strong></p>
<ul>
  <li>Leucócitos Totais: <strong>_______</strong> /mm³</li>
  <li>Bastonetes: <strong>___%</strong> | <strong>_______</strong> /mm³</li>
  <li>Segmentados: <strong>___%</strong> | <strong>_______</strong> /mm³</li>
  <li>Linfócitos: <strong>___%</strong> | <strong>_______</strong> /mm³</li>
  <li>Monócitos: <strong>___%</strong> | <strong>_______</strong> /mm³</li>
  <li>Eosinófilos: <strong>___%</strong> | <strong>_______</strong> /mm³</li>
  <li>Basófilos: <strong>___%</strong> | <strong>_______</strong> /mm³</li>
</ul>
<p><strong>Série branca sem alterações morfológicas dignas de nota.</strong></p>
<p><strong>Proteínas Plasmáticas:</strong> <strong>_______</strong> g/dL</p>
<p><em>Material:</em> Sangue Total<br/><em>Método:</em> Analisador hematológico automático e microscopia óptica</p>`;

const HISTOPATOLOGIA_DEFAULT_HTML = `<h3>LAUDO HISTOPATOLÓGICO</h3>
<p><strong>Material Enviado / Local Anatômico:</strong> Fragmento tecidual conservado em formol a 10% (especificar região anatômica).</p>
<p><strong>Exame Macroscópico:</strong> Fragmento medindo ___ x ___ x ___ cm, de coloração ________, consistência ________ e superfície de corte ________.</p>
<p><strong>Exame Microscópico:</strong> Os cortes histológicos corados pela Hematoxilina e Eosina (HE) revelam...</p>
<p><strong>Margens Cirúrgicas:</strong> [ ] Livres de neoplasia &nbsp;&nbsp; [ ] Exíguas (&lt; 2 mm) &nbsp;&nbsp; [ ] Comprometidas &nbsp;&nbsp; [ ] Não aplicável.</p>
<p><strong>Diagnóstico Histopatológico:</strong> <strong>________________________________________</strong></p>
<p><strong>Comentários / Prognóstico:</strong> Recomenda-se correlação clínico-patológica e acompanhamento com médico veterinário responsável.</p>
<p><em>Material:</em> Tecido fixado em formol a 10%<br/><em>Método:</em> Processamento histológico de rotina e coloração Hematoxilina-Eosina (HE)</p>`;

const MARGEM_CIRURGICA_DEFAULT_HTML = `<h3>AVALIAÇÃO DE MARGENS CIRÚRGICAS</h3>
<p><strong>Peça / Local Anatômico:</strong> ________________________________________</p>
<p><strong>Avaliação Macroscópica:</strong> Margens pintadas com tinta nanquim para avaliação tridimensional.</p>
<p><strong>Avaliação Microscópica das Margens:</strong></p>
<ul>
  <li>Margem Lateral Cranial / Dorsal: <strong>Livre</strong></li>
  <li>Margem Lateral Caudal / Ventral: <strong>Livre</strong></li>
  <li>Margem Profunda: <strong>Livre</strong></li>
</ul>
<p><strong>Conclusão:</strong> <strong>Margens cirúrgicas livres de comprometimento neoplásico nas secções avaliadas.</strong></p>
<p><em>Método:</em> Histopatologia convencional com marcação de margens (HE)</p>`;

const IMUNOHISTOQUIMICA_DEFAULT_HTML = `<h3>PAINEL IMUNO-HISTOQUÍMICO PROGNÓSTICO</h3>
<p><strong>Material Recebido:</strong> Bloco de parafina acompanhado do laudo histopatológico prévio.</p>
<p><strong>Diagnóstico Prévio:</strong> ________________________________________</p>
<p><strong>Painel de Marcadores Avaliados:</strong></p>
<ul>
  <li>Ki-67 (Índice de proliferação celular): <strong>___%</strong></li>
  <li>c-KIT (CD117) / Padrão de marcação: <strong>_______</strong></li>
  <li>COX-2 / Receptores Hormonais / Outros marcadores: <strong>_______</strong></li>
</ul>
<p><strong>Conclusão / Interpretação Prognóstica:</strong> <strong>________________________________________</strong></p>
<p><em>Método:</em> Imuno-histoquímica por polímero conjugado com peroxidase e revelação DAB</p>`;

const CITOLOGIA_DEFAULT_HTML = `<h3>LAUDO CITOPATOLÓGICO</h3>
<p><strong>Amostra / Local de Coleta:</strong> ________________________________________</p>
<p><strong>Técnica de Coleta:</strong> [ ] PAAF &nbsp;&nbsp; [ ] Imprint &nbsp;&nbsp; [ ] Swab / Citologia Vaginal &nbsp;&nbsp; [ ] Sedimento de Líquido</p>
<p><strong>Descrição Microscópica:</strong> Amostra de celularidade [baixa / moderada / elevada], em fundo [hemorrágico / proteináceo / limpo], composta predominantemente por...</p>
<p><strong>Pesquisa de Agentes Infecciosos:</strong> Não observados na amostra avaliada.</p>
<p><strong>Conclusão Citopatológica:</strong> <strong>________________________________________</strong></p>
<p><strong>Nota:</strong> A citologia é um exame de triagem; em casos inconclusivos ou suspeita neoplásica, recomenda-se confirmação histopatológica.</p>
<p><em>Método:</em> Coloração Panótico Rápido / Giemsa e microscopia óptica</p>`;

const CITOLOGIA_OUVIDO_PELE_DEFAULT_HTML = `<h3>CITOLOGIA DERMATOLÓGICA / OTOLÓGICA</h3>
<p><strong>Local de Coleta:</strong> [ ] Conduto auditivo esquerdo &nbsp;&nbsp; [ ] Conduto auditivo direito &nbsp;&nbsp; [ ] Pele (especificar)</p>
<p><strong>Pesquisa de Bactérias:</strong></p>
<ul>
  <li>Cocos: <strong>[Ausentes / Raros (+) / Moderados (++) / Abundantes (+++)]</strong></li>
  <li>Bastonetes: <strong>[Ausentes / Raros (+) / Moderados (++) / Abundantes (+++)]</strong></li>
</ul>
<p><strong>Pesquisa de Leveduras (Malassezia spp.):</strong> <strong>[Ausentes / Raras (+) / Moderadas (++) / Abundantes (+++)]</strong></p>
<p><strong>Celularidade / Inflamação:</strong> Células epiteliais queratinizadas anucleadas; neutrófilos [ausentes / íntegros / degenerados].</p>
<p><strong>Conclusão:</strong> <strong>________________________________________</strong></p>
<p><em>Método:</em> Coloração Panótico Rápido e microscopia óptica (objetiva de imersão 1000x)</p>`;

const RASPADO_PELE_DEFAULT_HTML = `<h3>RASPADO DE PELE — PESQUISA DE ECTOPARASITAS E FUNGOS</h3>
<p><strong>Local da Lesão:</strong> ________________________________________</p>
<p><strong>Pesquisa de Ácaros (Sarnas):</strong></p>
<ul>
  <li><em>Demodex</em> spp.: <strong>Negativo</strong></li>
  <li><em>Sarcoptes scabiei</em> / <em>Notoedres cati</em>: <strong>Negativo</strong></li>
  <li><em>Otodectes cynotis</em> / <em>Cheyletiella</em> spp.: <strong>Negativo</strong></li>
</ul>
<p><strong>Pesquisa Direta de Fungos (KOH 10% / Tricograma):</strong> Estruturas fúngicas (artroconídios / hifas) <strong>não observadas</strong> na amostra analisada.</p>
<p><strong>Observações:</strong> Resultado negativo não exclui dermatofitose; em caso de forte suspeita clínica, recomenda-se cultura fúngica.</p>
<p><em>Método:</em> Exame direto em microscopia óptica com clarificação em KOH 10%</p>`;

const MIELOGRAMA_DEFAULT_HTML = `<h3>MIELOGRAMA (AVALIAÇÃO DE MEDULA ÓSSEA)</h3>
<p><strong>Qualidade da Amostra e Celularidade:</strong> Espículas presentes, celularidade global [normocelular / hipocelular / hipercelular].</p>
<p><strong>Relação Mieloide : Eritroide (M:E):</strong> <strong>_______</strong></p>
<p><strong>Série Eritroide:</strong> Maturação ordenada e completa, sem alterações displásicas significativas.</p>
<p><strong>Série Mieloide:</strong> Maturação preservada até segmentados.</p>
<p><strong>Série Megacariocítica:</strong> Megacariócitos presentes em número adequado e morfologia preservada.</p>
<p><strong>Linfócitos, Plasmócitos e Macrófagos:</strong> Dentro dos limites fisiológicos. Pesquisa de hemoparasitas/leishmania: <strong>Negativa</strong>.</p>
<p><strong>Conclusão:</strong> <strong>________________________________________</strong></p>
<p><em>Método:</em> Coloração Romanowsky / Panótico Rápido e microscopia óptica</p>`;

const HEMATOZOARIOS_DEFAULT_HTML = `<h3>PESQUISA DE HEMATOZOÁRIOS EM ESFREGAÇO SANGUÍNEO</h3>
<p><strong>Material:</strong> Esfregaço sanguíneo de sangue periférico (ponta de orelha / cauda).</p>
<p><strong>Resultado:</strong> <strong>Negativo</strong> — Não foram visualizadas estruturas compatíveis com <em>Babesia</em> spp., <em>Ehrlichia</em> spp., <em>Anaplasma</em> spp., <em>Hepatozoon</em> spp., <em>Mycoplasma</em> spp. ou microfilárias na lâmina analisada.</p>
<p><strong>Nota Técnica:</strong> A baixa parasitemia pode gerar resultados falso-negativos na pesquisa direta. Em suspeita clínica persistente, recomenda-se PCR específico.</p>
<p><em>Método:</em> Microscopia óptica em esfregaço sanguíneo corado</p>`;

const GRAM_DEFAULT_HTML = `<h3>COLORAÇÃO DE GRAM (BACTERIOSCOPIA DIRETA)</h3>
<p><strong>Material Analisado:</strong> ________________________________________</p>
<p><strong>Achados Bacterioscópicos:</strong></p>
<ul>
  <li>Cocos Gram-positivos: <strong>[Ausentes / Raros / Moderados / Abundantes]</strong></li>
  <li>Bastonetes Gram-negativos: <strong>[Ausentes / Raros / Moderados / Abundantes]</strong></li>
  <li>Leveduras / Outras estruturas: <strong>Ausentes</strong></li>
</ul>
<p><strong>Celularidade:</strong> Leucócitos [ausentes / raros / moderados / abundantes].</p>
<p><em>Método:</em> Coloração diferencial de Gram e microscopia óptica (1000x)</p>`;

const CULTURA_FUNGICA_DEFAULT_HTML = `<h3>CULTURA FÚNGICA (MICOLOGIA)</h3>
<p><strong>Material:</strong> Pelos / escamas / swab dermatológico.</p>
<p><strong>Meios de Cultivo:</strong> Ágar Sabouraud Dextrose e Ágar DTM (Dermatophyte Test Medium) incubados a 25–28 °C por até 20 dias.</p>
<p><strong>Resultado:</strong> <strong>Negativo</strong> — Ausência de crescimento de fungos dermatófitos (<em>Microsporum</em> spp., <em>Trichophyton</em> spp.) ou fungos patogênicos durante o período de incubação.</p>
<p><strong>Observações:</strong> ________________________________________</p>`;

const CALCULO_URINARIO_DEFAULT_HTML = `<h3>ANÁLISE FÍSICO-QUÍMICA DE CÁLCULO URINÁRIO (URÓLITO)</h3>
<p><strong>Características Macroscópicas:</strong> Quantidade: ___ unidade(s); Dimensões: ___ mm; Cor: ________; Superfície: [lisa / rugosa / espiculada]; Consistência: ________.</p>
<p><strong>Análise Química Qualitativa / Composição Predominante:</strong></p>
<ul>
  <li>Estruvita (Fosfato Amoníaco Magnesiano): <strong>[Ausente / Presente]</strong></li>
  <li>Oxalato de Cálcio: <strong>[Ausente / Presente]</strong></li>
  <li>Urato / Ácido Úrico: <strong>[Ausente / Presente]</strong></li>
  <li>Cistina / Fosfato de Cálcio / Carbonato: <strong>[Ausente / Presente]</strong></li>
</ul>
<p><strong>Conclusão:</strong> Urólito composto predominantemente por <strong>________________________________________</strong>.</p>`;

const CALCULO_BILIAR_DEFAULT_HTML = `<h3>ANÁLISE DE CÁLCULO BILIAR (COLELITO)</h3>
<p><strong>Aspecto Macroscópico:</strong> Cor: ________; Dimensões: ___ mm; Consistência: ________.</p>
<p><strong>Composição Química Identificada:</strong></p>
<ul>
  <li>Bilirrubinato de Cálcio: <strong>[Ausente / Presente]</strong></li>
  <li>Colesterol: <strong>[Ausente / Presente]</strong></li>
  <li>Carbonato de Cálcio / Sais Biliares: <strong>[Ausente / Presente]</strong></li>
</ul>
<p><strong>Conclusão:</strong> <strong>________________________________________</strong></p>`;

const ALERGIA_DEFAULT_HTML = `<h3>PAINEL DE SENSIBILIDADE ALÉRGICA (IgE ESPECÍFICA)</h3>
<p><strong>Resumo dos Alérgenos Avaliados:</strong></p>
<ul>
  <li>Ácaros e Poeira Doméstica: <strong>[Negativo / Limítrofe / Positivo]</strong></li>
  <li>Pólens (Gramíneas, Árvores e Ervas): <strong>[Negativo / Limítrofe / Positivo]</strong></li>
  <li>Fungos Ambientais e Epitélios: <strong>[Negativo / Limítrofe / Positivo]</strong></li>
  <li>Alérgenos Alimentares / Saliva de Pulga: <strong>[Negativo / Limítrofe / Positivo]</strong></li>
</ul>
<p><strong>Interpretação Clínica:</strong> Os resultados devem ser correlacionados com a anamnese dermatológica e histórico ambiental/alimentar do paciente para definição de manejo ou imunoterapia alérgeno-específica.</p>`;

const URINA_ROTINA_DEFAULT_HTML = `<h3>URINÁLISE COMPLETA (URINA ROTINA / EAS)</h3>
<p><strong>Exame Físico:</strong> Cor: Amarelo citrino | Aspecto: Límpido | Densidade: <strong>1,030</strong></p>
<p><strong>Exame Químico:</strong> pH: <strong>6,5</strong> | Proteínas: Negativo | Glicose: Negativo | Corpos Cetônicos: Negativo | Bilirrubina: Negativo | Sangue Oculto: Negativo</p>
<p><strong>Sedimentoscopia (400x):</strong></p>
<ul>
  <li>Hemácias: 0–2 /campo | Leucócitos: 0–2 /campo</li>
  <li>Células Epiteliais: Raras de descamação</li>
  <li>Cristais: Ausentes | Cilindros: Ausentes | Bactérias: Ausentes</li>
</ul>
<p><strong>Observações:</strong> Amostra dentro dos padrões de normalidade.</p>
<p><em>Material:</em> Urina | <em>Método:</em> Refratometria, tira reagente química e microscopia de sedimento</p>`;

const LIQUIDOS_CAVITARIOS_DEFAULT_HTML = `<h3>ANÁLISE DE LÍQUIDO CAVITÁRIO / SINOVIAL</h3>
<p><strong>Origem da Amostra:</strong> [ ] Peritoneal &nbsp;&nbsp; [ ] Pleural &nbsp;&nbsp; [ ] Pericárdico &nbsp;&nbsp; [ ] Sinovial</p>
<p><strong>Exame Físico:</strong> Volume: ___ mL | Cor: ________ | Aspecto: ________ | Coágulo: [Ausente / Presente]</p>
<p><strong>Exame Químico:</strong> Proteínas Totais: <strong>___ g/dL</strong> | Densidade: <strong>1,0___</strong> | pH: <strong>___</strong></p>
<p><strong>Citometria e Citologia:</strong> Contagem de Células Nucleadas: <strong>___ /µL</strong> | Hemácias: <strong>___ /µL</strong></p>
<p><strong>Descrição Citológica:</strong> Predomínio de [macrófagos / neutrófilos / linfócitos / células mesoteliais]...</p>
<p><strong>Classificação / Conclusão:</strong> <strong>[Transudato puro / Transudato modificado / Exsudato séptico / Exsudato asséptico / Efusão hemorrágica / Efusão neoplásica]</strong></p>`;

const PARASITOLOGIA_DEFAULT_HTML = `<h3>EXAME PARASITOLÓGICO DE FEZES</h3>
<p><strong>Aspecto Macroscópico:</strong> Consistência: Pastosa firme | Cor: Castanha | Muco/Sangue: Ausentes.</p>
<p><strong>Métodos Empregados:</strong> Flutuação em solução saturada (Willis), Centrífugo-flutuação em sulfato de zinco (Faust) e Sedimentação espontânea (Hoffman).</p>
<p><strong>Resultado:</strong> <strong>Negativo</strong> — Não foram observados ovos de helmintos, larvas ou cistos/oocistos de protozoários na amostra analisada.</p>
<p><strong>Nota:</strong> Devido à eliminação intermitente de cistos de protozoários (como <em>Giardia</em> spp.), recomenda-se coleta seriada de 3 amostras em dias alternados em caso de suspeita clínica.</p>`;

const CULTURA_AEROBIOS_ANAEROBIOS_DEFAULT_HTML = `<h3>CULTURA DE AERÓBIOS</h3>
<p><strong>Resultado da Cultura (Aeróbios):</strong> <strong>________________________________________</strong></p>
<p><strong>Microrganismo Isolado:</strong> <em>________________________________________</em></p>
<p><strong>Antibiograma (Aeróbios):</strong></p>
<ul>
  <li><strong>Sensível (S):</strong> ________________________________________</li>
  <li><strong>Intermediário (I):</strong> ________________________________________</li>
  <li><strong>Resistente (R):</strong> ________________________________________</li>
</ul>
<hr/>
<h3>CULTURA DE ANAERÓBIOS</h3>
<p><strong>Resultado da Cultura (Anaeróbios):</strong> <strong>________________________________________</strong></p>
<p><strong>Microrganismo Isolado:</strong> <em>________________________________________</em></p>
<p><strong>Antibiograma (Anaeróbios):</strong></p>
<ul>
  <li><strong>Sensível (S):</strong> ________________________________________</li>
  <li><strong>Intermediário (I):</strong> ________________________________________</li>
  <li><strong>Resistente (R):</strong> ________________________________________</li>
</ul>`;

const CULTURA_ANTIBIOGRAMA_DEFAULT_HTML = `<h3>CULTURA BACTERIANA E ANTIBIOGRAMA</h3>
<p><strong>Resultado da Cultura:</strong> <strong>________________________________________</strong></p>
<p><strong>Microrganismo Isolado:</strong> <em>________________________________________</em></p>
<p><strong>Perfil de Sensibilidade Antimicrobiana (Antibiograma):</strong></p>
<ul>
  <li><strong>Sensível (S):</strong> ________________________________________</li>
  <li><strong>Intermediário (I):</strong> ________________________________________</li>
  <li><strong>Resistente (R):</strong> ________________________________________</li>
</ul>
<p><strong>Nota Técnica:</strong> Interpretação conforme diretrizes CLSI veterinárias vigentes. A escolha terapêutica deve considerar farmacocinética, espécie e sítio de infecção.</p>`;

// =============================================================================
// EXPLICIT MAP BY EXAM CODE (SPECIALIZED EXAMS & PANELS)
// =============================================================================

const CODE_TEMPLATES: Record<string, ExamTemplateConfig> = {
  // Painéis & Check-ups (000 - 013)
  '000': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fNum('alt_tgp', 'ALT (TGP - Alanina Aminotransferase)', 'U/L'),
      fNum('fosfatase_alcalina', 'Fosfatase Alcalina (FA)', 'U/L'),
      fNum('ureia', 'Ureia Sérica', 'mg/dL'),
      fNum('creatinina', 'Creatinina Sérica', 'mg/dL'),
      fNum('proteinas_totais', 'Proteínas Totais', 'g/dL'),
      fNum('albumina', 'Albumina', 'g/dL', false),
      fNum('globulina', 'Globulina', 'g/dL', false),
      fSelect('aspecto_soro', 'Aspecto do Soro', ASPECTO_SORO_OPTIONS, false),
    ],
  },
  '001': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      ...HEMOGRAMA_RESUMIDO_FIELDS,
      fNum('alt_tgp', 'ALT (TGP)', 'U/L'),
      fNum('fosfatase_alcalina', 'Fosfatase Alcalina (FA)', 'U/L'),
      fNum('creatinina', 'Creatinina', 'mg/dL'),
      fNum('ureia', 'Ureia', 'mg/dL'),
      fNum('proteinas_totais', 'Proteína Total', 'g/dL'),
      fNum('albumina', 'Albumina', 'g/dL'),
      fNum('globulina', 'Globulina', 'g/dL'),
      fNum('glicose', 'Glicose', 'mg/dL'),
      fArea('urina_rotina_resumo', 'Urina Rotina (EAS)', false),
    ],
  },
  '002': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      ...HEMOGRAMA_RESUMIDO_FIELDS,
      fNum('alt_tgp', 'ALT (TGP)', 'U/L'),
      fNum('ast_tgo', 'AST (TGO)', 'U/L'),
      fNum('ggt', 'GGT', 'U/L'),
      fNum('fosfatase_alcalina', 'Fosfatase Alcalina', 'U/L'),
      fNum('creatinina', 'Creatinina', 'mg/dL'),
      fNum('ureia', 'Ureia', 'mg/dL'),
      fNum('proteinas_totais', 'Proteína Total', 'g/dL'),
      fNum('albumina', 'Albumina', 'g/dL'),
      fNum('amilase', 'Amilase', 'U/L', false),
      fNum('lipase', 'Lipase', 'U/L', false),
      fNum('glicose', 'Glicose', 'mg/dL'),
      fNum('fosforo', 'Fósforo', 'mg/dL', false),
      fNum('calcio_total', 'Cálcio Total', 'mg/dL', false),
      fNum('colesterol', 'Colesterol Total', 'mg/dL', false),
      fNum('triglicerides', 'Triglicérides', 'mg/dL', false),
      fNum('acido_urico', 'Ácido Úrico', 'mg/dL', false),
      fNum('ck', 'CK / CPK', 'U/L', false),
      fNum('bilirrubina_total', 'Bilirrubina Total', 'mg/dL', false),
      fNum('sodio', 'Sódio (Na+)', 'mEq/L', false),
      fNum('potassio', 'Potássio (K+)', 'mEq/L', false),
    ],
  },
  '004': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      ...HEMOGRAMA_RESUMIDO_FIELDS,
      fNum('alt_tgp', 'ALT (TGP)', 'U/L'),
      fNum('ast_tgo', 'AST (TGO)', 'U/L'),
      fNum('fosfatase_alcalina', 'Fosfatase Alcalina', 'U/L'),
      fNum('ggt', 'GGT', 'U/L'),
      fNum('bilirrubina_total', 'Bilirrubina Total', 'mg/dL'),
      fNum('bilirrubina_direta', 'Bilirrubina Direta', 'mg/dL', false),
      fNum('bilirrubina_indireta', 'Bilirrubina Indireta', 'mg/dL', false),
      fNum('proteinas_totais', 'Proteína Total', 'g/dL'),
      fNum('albumina', 'Albumina', 'g/dL'),
      fNum('globulina', 'Globulina', 'g/dL'),
      fNum('colesterol_total', 'Colesterol Total', 'mg/dL'),
    ],
  },
  '005': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      ...HEMOGRAMA_RESUMIDO_FIELDS,
      fNum('creatinina', 'Creatinina', 'mg/dL'),
      fNum('ureia', 'Ureia', 'mg/dL'),
      fNum('fosforo', 'Fósforo', 'mg/dL'),
      fArea('urina_rotina_resumo', 'Urina Rotina (EAS)', false),
    ],
  },
  '006': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      ...HEMOGRAMA_RESUMIDO_FIELDS,
      fNum('creatinina', 'Creatinina', 'mg/dL'),
      fNum('ureia', 'Ureia', 'mg/dL'),
      fNum('fosforo', 'Fósforo', 'mg/dL'),
      fNum('upc', 'Relação UP/C', '', true),
      fNum('sdma', 'SDMA', 'µg/dL', true),
      fArea('urina_rotina_resumo', 'Urina Rotina (EAS)', false),
    ],
  },
  '008': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      ...HEMOGRAMA_RESUMIDO_FIELDS,
      fNum('alt_tgp', 'ALT (TGP)', 'U/L'),
      fNum('fosfatase_alcalina', 'Fosfatase Alcalina', 'U/L'),
      fNum('creatinina', 'Creatinina', 'mg/dL'),
      fNum('ureia', 'Ureia', 'mg/dL'),
      fNum('proteinas_totais', 'Proteína Total', 'g/dL'),
      fNum('albumina', 'Albumina', 'g/dL'),
      fNum('globulina', 'Globulina', 'g/dL'),
      fSelect('ehrlichia_4dx', '4Dx Plus — Ehrlichia spp.', RAPID_TEST_OPTIONS),
      fSelect('anaplasma_4dx', '4Dx Plus — Anaplasma spp.', RAPID_TEST_OPTIONS),
      fSelect('lyme_4dx', '4Dx Plus — Borrelia burgdorferi (Lyme)', RAPID_TEST_OPTIONS),
      fSelect('dirofilariose_4dx', '4Dx Plus — Dirofilaria immitis', RAPID_TEST_OPTIONS),
    ],
  },
  '009': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      ...HEMOGRAMA_RESUMIDO_FIELDS,
      fNum('alt_tgp', 'ALT (TGP)', 'U/L'),
      fNum('fosfatase_alcalina', 'Fosfatase Alcalina', 'U/L'),
      fNum('creatinina', 'Creatinina', 'mg/dL'),
      fNum('ureia', 'Ureia', 'mg/dL'),
      fNum('proteinas_totais', 'Proteína Total', 'g/dL'),
      fNum('albumina', 'Albumina', 'g/dL'),
      fNum('globulina', 'Globulina', 'g/dL'),
      fSelect('ehrlichia_canis_ab', 'Teste Rápido Ehrlichia canis (Anticorpo)', RAPID_TEST_OPTIONS),
    ],
  },
  '010': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      ...HEMOGRAMA_RESUMIDO_FIELDS,
      fNum('alt_tgp', 'ALT (TGP)', 'U/L'),
      fNum('fosfatase_alcalina', 'Fosfatase Alcalina', 'U/L'),
      fNum('creatinina', 'Creatinina', 'mg/dL'),
      fNum('ureia', 'Ureia', 'mg/dL'),
      fNum('proteinas_totais', 'Proteína Total', 'g/dL'),
      fNum('albumina', 'Albumina', 'g/dL'),
      fNum('globulina', 'Globulina', 'g/dL'),
      fSelect('fiv_ab', 'Teste Rápido FIV (Anticorpo)', RAPID_TEST_OPTIONS),
      fSelect('felv_ag', 'Teste Rápido FeLV (Antígeno)', RAPID_TEST_OPTIONS),
    ],
  },
  '011': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      ...HEMOGRAMA_RESUMIDO_FIELDS,
      fSelect('cinomose_tr', 'Teste Rápido Cinomose', RAPID_TEST_OPTIONS),
      fSelect('parvovirus_tr', 'Teste Rápido Parvovírus (Antígeno)', RAPID_TEST_OPTIONS),
      fSelect('giardia_tr', 'Teste Rápido Giardia (Antígeno)', RAPID_TEST_OPTIONS),
    ],
  },
  '012': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      ...HEMOGRAMA_RESUMIDO_FIELDS,
      fSelect('fiv_ab', 'Teste Rápido FIV (Anticorpo)', RAPID_TEST_OPTIONS),
      fSelect('felv_ag', 'Teste Rápido FeLV (Antígeno)', RAPID_TEST_OPTIONS),
      fSelect('giardia_tr', 'Teste Rápido Giardia (Antígeno)', RAPID_TEST_OPTIONS),
    ],
  },
  '013': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      ...HEMOGRAMA_RESUMIDO_FIELDS,
      fNum('creatinina', 'Creatinina', 'mg/dL'),
      fNum('ureia', 'Ureia', 'mg/dL'),
      fNum('alt_tgp', 'ALT (TGP)', 'U/L'),
      fNum('glicose', 'Glicose', 'mg/dL'),
      fNum('t4_livre', 'T4 Livre (Quimioluminescência)', 'ng/dL'),
      fArea('urina_rotina_resumo', 'Urina Rotina (EAS)', false),
    ],
  },
  '014': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fNum('sodio', 'Sódio (Na+)', 'mEq/L'),
      fNum('potassio', 'Potássio (K+)', 'mEq/L'),
      fNum('cloro', 'Cloro (Cl-)', 'mEq/L'),
      fNum('calcio_ionico', 'Cálcio Iônico (Ca++)', 'mmol/L'),
    ],
  },
  '015': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fNum('sodio', 'Sódio (Na+)', 'mEq/L'),
      fNum('potassio', 'Potássio (K+)', 'mEq/L'),
      fNum('cloro', 'Cloro (Cl-)', 'mEq/L'),
      fNum('calcio_ionico', 'Cálcio Iônico (Ca++)', 'mmol/L'),
      fNum('fosforo', 'Fósforo (P)', 'mg/dL'),
      fNum('magnesio', 'Magnésio (Mg)', 'mg/dL'),
    ],
  },
  '016': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fNum('tp', 'Tempo de Protrombina (TP)', 'segundos'),
      fNum('ttpa', 'Tempo de Tromboplastina Parcial Ativada (TTPA)', 'segundos'),
      fNum('fibrinogenio', 'Fibrinogênio', 'mg/dL'),
      fText('observacoes', 'Observações', '', false),
    ],
  },
  '017': {
    report_mode: 'rich_text',
    default_report_html: ALERGIA_DEFAULT_HTML,
    input_fields: [
      fArea('alergenos_positivos', 'Alérgenos Positivos / Reagentes', false),
      fArea('interpretacao', 'Interpretação Clínica', false),
    ],
  },
  '018': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      ...HEMOGRAMA_RESUMIDO_FIELDS,
      fNum('frutosamina', 'Frutosamina', 'µmol/L'),
      fNum('glicose', 'Glicose', 'mg/dL'),
      fNum('glicohemoglobina', 'Glicohemoglobina (HbA1c)', '%'),
      fNum('colesterol', 'Colesterol Total', 'mg/dL'),
      fNum('fosfatase_alcalina', 'Fosfatase Alcalina', 'U/L'),
      fArea('urina_rotina_resumo', 'Urina Rotina (EAS)', false),
    ],
  },
  '019': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fSelect('leishmania_elisa', 'Leishmaniose — ELISA', SORO_OPTIONS),
      fText('elisa_indice', 'Índice / Densidade Óptica (ELISA)', '', false),
      fSelect('leishmania_rifi', 'Leishmaniose — RIFI', SORO_OPTIONS),
      fText('rifi_titulacao', 'Titulação (RIFI Diluição Total)', '', false),
    ],
  },
  '020': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fSelect('cinomose_igg', 'Cinomose IgG', SORO_OPTIONS),
      fText('cinomose_titulo', 'Titulação Cinomose IgG', '', false),
      fSelect('parvovirose_igg', 'Parvovirose IgG', SORO_OPTIONS),
      fText('parvovirose_titulo', 'Titulação Parvovirose IgG', '', false),
      fSelect('hepatite_igg', 'Hepatite Infecciosa Canina IgG', SORO_OPTIONS),
      fText('hepatite_titulo', 'Titulação Hepatite IgG', '', false),
    ],
  },
  '021': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fSelect('ehrlichia_igg', 'Ehrlichia IgG', SORO_OPTIONS),
      fSelect('ehrlichia_igm', 'Ehrlichia IgM', SORO_OPTIONS),
      fSelect('babesia_igg', 'Babesia IgG', SORO_OPTIONS),
      fSelect('babesia_igm', 'Babesia IgM', SORO_OPTIONS),
    ],
  },
  '022': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fNum('cortisol_basal', 'Cortisol Basal', 'µg/dL'),
      fNum('cortisol_pos', 'Cortisol Pós-Dexametasona / ACTH', 'µg/dL'),
      fText('protocolo_teste', 'Protocolo Utilizado', '', false),
    ],
  },
  '023': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fNum('cortisol_basal', 'Cortisol Basal (0h)', 'µg/dL'),
      fNum('cortisol_pos_1', 'Cortisol Pós-Dexametasona / ACTH (4h)', 'µg/dL'),
      fNum('cortisol_pos_2', 'Cortisol Pós-Dexametasona / ACTH (8h)', 'µg/dL'),
      fText('protocolo_teste', 'Protocolo Utilizado', '', false),
    ],
  },
  '024': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      ...HEMOGRAMA_RESUMIDO_FIELDS,
      fNum('cortisol_basal', 'Cortisol Basal', 'µg/dL'),
      fNum('ureia', 'Ureia', 'mg/dL'),
      fNum('creatinina', 'Creatinina', 'mg/dL'),
      fNum('glicose', 'Glicose', 'mg/dL'),
      fNum('proteinas_totais', 'Proteína Total', 'g/dL'),
      fNum('albumina', 'Albumina', 'g/dL'),
      fNum('globulina', 'Globulina', 'g/dL'),
      fNum('sodio', 'Sódio (Na+)', 'mEq/L'),
      fNum('potassio', 'Potássio (K+)', 'mEq/L'),
    ],
  },
  '025': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      ...HEMOGRAMA_RESUMIDO_FIELDS,
      fNum('cortisol_basal', 'Cortisol Basal', 'µg/dL'),
      fNum('ureia', 'Ureia', 'mg/dL'),
      fNum('sodio', 'Sódio (Na+)', 'mEq/L'),
      fNum('potassio', 'Potássio (K+)', 'mEq/L'),
    ],
  },
  '026': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fNum('tsh', 'TSH Canino', 'ng/mL'),
      fNum('t4_total', 'T4 Total (Imunofluorescência)', 'µg/dL'),
    ],
  },
  '027': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fNum('tsh', 'TSH Felino (Quimioluminescência)', 'ng/mL'),
      fNum('t4_total', 'T4 Total (Imunofluorescência)', 'µg/dL'),
    ],
  },
  '028': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fNum('tsh', 'TSH', 'ng/mL'),
      fNum('t4_total', 'T4 Total', 'µg/dL'),
      fNum('t4_livre', 'T4 Livre', 'ng/dL'),
    ],
  },

  // Hematologia (052 - 062)
  '052': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fNum('plaquetas', 'Contagem de Plaquetas', '/mm³'),
      fArea('observacoes', 'Observações Plaquetárias', false),
    ],
  },
  '053': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fNum('reticulocitos_rel', 'Reticulócitos Relativos', '%'),
      fNum('reticulocitos_abs', 'Reticulócitos Absolutos', '/µL', false),
      fText('classificacao', 'Classificação da Anemia', '', false),
    ],
  },
  '054': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fSelect('coombs_direto', 'Teste de Coombs Direto', ['Negativo', 'Positivo (+)', 'Positivo (++)', 'Positivo (+++)', 'Positivo (++++)']),
      fText('titulacao', 'Titulação / Temperatura', '', false),
    ],
  },
  '055': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [fNum('fibrinogenio', 'Fibrinogênio Plasmático', 'mg/dL')],
  },
  '056': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fNum('hematocrito', 'Hematócrito (VG)', '%'),
      fNum('proteinas_plasmaticas', 'Proteínas Plasmáticas', 'g/dL', false),
    ],
  },
  '057': {
    report_mode: 'hybrid',
    default_report_html: HEMOGRAMA_DEFAULT_HTML,
    input_fields: HEMOGRAMA_FIELDS,
  },
  '058': {
    report_mode: 'rich_text',
    default_report_html: MIELOGRAMA_DEFAULT_HTML,
    input_fields: [
      fText('relacao_me', 'Relação Mieloide:Eritroide (M:E)', '', false),
      fArea('conclusao', 'Conclusão do Mielograma', false),
    ],
  },
  '059': {
    report_mode: 'rich_text',
    default_report_html: HEMATOZOARIOS_DEFAULT_HTML,
    input_fields: [
      fSelect('pesquisa_hematozoarios', 'Pesquisa de Hematozoários', [
        'Negativa na amostra analisada',
        'Positiva para Babesia spp.',
        'Positiva para Ehrlichia spp.',
        'Positiva para Anaplasma platys',
        'Positiva para Hepatozoon spp.',
        'Positiva para Mycoplasma spp.',
      ]),
      fArea('observacoes', 'Observações Microscópicas', false),
    ],
  },
  '060': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fSelect('prova_maior', 'Prova Cruzada Maior (Hemácias Doador + Plasma Receptor)', ['Compatível', 'Incompatível']),
      fSelect('prova_menor', 'Prova Cruzada Menor (Hemácias Receptor + Plasma Doador)', ['Compatível', 'Incompatível']),
      fSelect('autocontrole', 'Autocontrole', ['Negativo', 'Positivo'], false),
      fText('conclusao', 'Conclusão de Compatibilidade', '', false),
    ],
  },
  '061': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fSelect('aglutinacao_salina', 'Aglutinação em Solução Salina', ['Negativa (Ausência de autoaglutinação)', 'Positiva (Presença de autoaglutinação)']),
      fText('observacoes', 'Observações', '', false),
    ],
  },
  '062': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fSelect('tipagem_sanguinea', 'Tipo Sanguíneo Identificado', [
        'DEA 1 Positivo (Canino)',
        'DEA 1 Negativo (Canino)',
        'Tipo A (Felino)',
        'Tipo B (Felino)',
        'Tipo AB (Felino)',
      ]),
      fText('observacoes', 'Observações', '', false),
    ],
  },

  // Bioquímica especial / frações / ratios
  '069': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fNum('bilirrubina_total', 'Bilirrubina Total', 'mg/dL'),
      fNum('bilirrubina_direta', 'Bilirrubina Direta', 'mg/dL'),
      fNum('bilirrubina_indireta', 'Bilirrubina Indireta', 'mg/dL'),
    ],
  },
  '076': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fNum('colesterol_total', 'Colesterol Total', 'mg/dL'),
      fNum('hdl', 'Colesterol HDL', 'mg/dL', false),
      fNum('ldl', 'Colesterol LDL', 'mg/dL', false),
      fNum('vldl', 'Colesterol VLDL', 'mg/dL', false),
    ],
  },
  '081': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fNum('fa_total', 'Fosfatase Alcalina Total', 'U/L'),
      fNum('fa_hepatica', 'Fração Hepática (L-ALP)', 'U/L', false),
      fNum('fa_corticoide', 'Fração Induzida por Corticoide (C-ALP)', 'U/L', false),
      fNum('fa_ossea', 'Fração Óssea (B-ALP)', 'U/L', false),
    ],
  },
  '092': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fNum('proteinas_totais', 'Proteína Total', 'g/dL'),
      fNum('albumina', 'Albumina', 'g/dL'),
      fNum('globulina', 'Globulina', 'g/dL'),
      fNum('relacao_ag', 'Relação Albumina/Globulina (A/G)', '', false),
    ],
  },

  // Urinálise & Parasitologia (104 - 110)
  '104': {
    report_mode: 'rich_text',
    default_report_html: CALCULO_URINARIO_DEFAULT_HTML,
    input_fields: [
      fText('composicao_predominante', 'Composição Predominante', '', false),
      fArea('descricao_calculo', 'Aspecto Macroscópico e Análise', false),
    ],
  },
  '105': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fNum('cortisol_urinario', 'Cortisol Urinário', 'µg/dL', false),
      fNum('creatinina_urinaria', 'Creatinina Urinária', 'mg/dL', false),
      fNum('relacao_ucort_c', 'Relação Cortisol:Creatinina Urinária (UCORT/C)', 'x10⁻⁶'),
    ],
  },
  '106': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fNum('proteina_urinaria', 'Proteína Urinária', 'mg/dL', false),
      fNum('creatinina_urinaria', 'Creatinina Urinária', 'mg/dL', false),
      fNum('relacao_upc', 'Relação Proteína:Creatinina Urinária (UP/C)', ''),
    ],
  },
  '107': {
    report_mode: 'hybrid',
    default_report_html: URINA_ROTINA_DEFAULT_HTML,
    input_fields: URINA_ROTINA_FIELDS,
  },
  '108': {
    report_mode: 'hybrid',
    default_report_html: PARASITOLOGIA_DEFAULT_HTML,
    input_fields: [
      fSelect('consistencia_amostra', 'Consistência e Aspecto Macroscópico', [
        'Pastosa firme (Normal)',
        'Pastosa amolecida',
        'Diarreica com muco',
        'Sanguinolenta',
      ]),
      fNum('contagem_ovos_opg', 'Contagem de Ovos por Grama de Fezes (OPG)', 'OPG', false),
      fSelect('protozoarios_giardia', 'Pesquisa de Cistos de Giardia spp. (Método Faust)', [
        'Ausentes na amostra',
        'Raros cistos (+)',
        'Moderados cistos (++)',
        'Abundantes cistos (+++)',
      ]),
      fText('helmintos_identificados', 'Helmintos / Parasitas Identificados', '', true),
    ],
  },
  '109': {
    report_mode: 'hybrid',
    default_report_html: PARASITOLOGIA_DEFAULT_HTML,
    input_fields: [
      fText('cor_consistencia', 'Cor e Consistência', '', true),
      fNum('ph_fecal', 'pH Fecal', '', false),
      fSelect('fibras_musculares', 'Fibras Musculares', ['Ausentes', 'Raras', 'Moderadas', 'Abundantes'], false),
      fSelect('amido', 'Grânulos de Amido', ['Ausentes', 'Raros', 'Moderados', 'Abundantes'], false),
      fSelect('gorduras', 'Gorduras Neutras / Ácidos Graxos', ['Ausentes', 'Raras', 'Moderadas', 'Abundantes'], false),
      fSelect('sangue_oculto', 'Sangue Oculto', ['Negativo', 'Positivo'], false),
      fArea('conclusao_funcional', 'Conclusão Coprológica Funcional', false),
    ],
  },
  '110': {
    report_mode: 'hybrid',
    default_report_html: `<p><strong>Pesquisa de Sangue Oculto nas Fezes:</strong> <strong>Negativo</strong>.</p><p><em>Material:</em> Fezes | <em>Método:</em> Reação colorimétrica / Imunocromatografia</p>`,
    input_fields: [
      fSelect('sangue_oculto', 'Pesquisa de Sangue Oculto nas Fezes', ['Negativo', 'Positivo']),
      fText('observacoes', 'Observações', '', false),
    ],
  },

  // Testes Rápidos compostos
  '114': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fSelect('fiv_ab', 'FIV (Anticorpo)', RAPID_TEST_OPTIONS),
      fSelect('felv_ag', 'FeLV (Antígeno)', RAPID_TEST_OPTIONS),
    ],
  },
  '118': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fSelect('ehrlichia', 'Ehrlichia canis / ewingii', RAPID_TEST_OPTIONS),
      fSelect('anaplasma', 'Anaplasma phagocytophilum / platys', RAPID_TEST_OPTIONS),
      fSelect('lyme', 'Borrelia burgdorferi (Doença de Lyme)', RAPID_TEST_OPTIONS),
      fSelect('dirofilariose', 'Dirofilaria immitis (Antígeno)', RAPID_TEST_OPTIONS),
    ],
  },

  // Alergia (130 - 132)
  '130': {
    report_mode: 'rich_text',
    default_report_html: ALERGIA_DEFAULT_HTML,
    input_fields: [
      fSelect('saliva_pulga', 'Reatividade à Saliva de Pulga (IgE)', ['Negativo', 'Limítrofe', 'Positivo (+)', 'Positivo (++)', 'Positivo (+++)']),
      fArea('interpretacao', 'Interpretação Clínica', false),
    ],
  },
  '131': {
    report_mode: 'rich_text',
    default_report_html: ALERGIA_DEFAULT_HTML,
    input_fields: [
      fArea('alergenos_positivos', 'Alérgenos Ambientais Reagentes', false),
      fArea('interpretacao', 'Interpretação Clínica', false),
    ],
  },
  '132': {
    report_mode: 'rich_text',
    default_report_html: ALERGIA_DEFAULT_HTML,
    input_fields: [
      fArea('alimentos_reagentes', 'Alimentos / Proteínas Reagentes', false),
      fArea('interpretacao', 'Interpretação Clínica', false),
    ],
  },

  // Sorologia Raiva (133 - 135)
  '133': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fNum('titulo_raiva', 'Titulação de Anticorpos Antirrábicos', 'UI/mL'),
      fSelect('status_imune', 'Interpretação Vacinal', ['Satisfatório (>= 0,5 UI/mL)', 'Insatisfatório (< 0,5 UI/mL)']),
    ],
  },
  '134': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fNum('titulo_raiva', 'Titulação de Anticorpos Neutralizantes (FAVN)', 'UI/mL'),
      fSelect('status_imune', 'Conclusão para Viagem Internacional', ['Satisfatório (>= 0,5 UI/mL)', 'Insatisfatório (< 0,5 UI/mL)']),
      fText('microchip', 'Número do Microchip', '', false),
    ],
  },
  '135': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fNum('titulo_raiva', 'Titulação de Anticorpos Neutralizantes (FAVN - Japão)', 'UI/mL'),
      fSelect('status_imune', 'Conclusão para Viagem Internacional', ['Satisfatório (>= 0,5 UI/mL)', 'Insatisfatório (< 0,5 UI/mL)']),
      fText('microchip', 'Número do Microchip', '', false),
    ],
  },

  // Dermatologia, Citologia, Microbiologia (136 - 148)
  '136': {
    report_mode: 'rich_text',
    default_report_html: CITOLOGIA_OUVIDO_PELE_DEFAULT_HTML,
    input_fields: [
      fText('local_coleta', 'Local de Coleta', '', false),
      fText('bacterias', 'Pesquisa de Bactérias', '', false),
      fText('fungos_leveduras', 'Pesquisa de Fungos / Malassezia', '', false),
      fArea('conclusao', 'Conclusão', false),
    ],
  },
  '137': {
    report_mode: 'rich_text',
    default_report_html: RASPADO_PELE_DEFAULT_HTML,
    input_fields: [
      fSelect('pesquisa_sarnas', 'Pesquisa de Ácaros (Sarnas)', ['Negativa', 'Positiva para Demodex spp.', 'Positiva para Sarcoptes scabiei', 'Positiva para Otodectes cynotis', 'Positiva para Notoedres cati']),
      fSelect('pesquisa_fungos', 'Pesquisa Direta de Fungos', ['Negativa', 'Positiva (Artroconídios / Hifas)']),
      fArea('observacoes', 'Observações', false),
    ],
  },
  '138': { report_mode: 'hybrid', default_report_html: CULTURA_ANTIBIOGRAMA_DEFAULT_HTML, input_fields: CULTURA_ANTIBIOGRAMA_FIELDS },
  '139': { report_mode: 'hybrid', default_report_html: CULTURA_ANTIBIOGRAMA_DEFAULT_HTML, input_fields: CULTURA_ANTIBIOGRAMA_FIELDS },
  '140': { report_mode: 'hybrid', default_report_html: CULTURA_AEROBIOS_ANAEROBIOS_DEFAULT_HTML, input_fields: CULTURA_AEROBIOS_ANAEROBIOS_FIELDS },
  '141': { report_mode: 'hybrid', default_report_html: CULTURA_ANTIBIOGRAMA_DEFAULT_HTML, input_fields: CULTURA_ANTIBIOGRAMA_FIELDS },
  '143': { report_mode: 'hybrid', default_report_html: CULTURA_ANTIBIOGRAMA_DEFAULT_HTML, input_fields: CULTURA_ANTIBIOGRAMA_FIELDS },
  '144': { report_mode: 'hybrid', default_report_html: CULTURA_ANTIBIOGRAMA_DEFAULT_HTML, input_fields: CULTURA_ANTIBIOGRAMA_FIELDS },
  '145': { report_mode: 'hybrid', default_report_html: CULTURA_ANTIBIOGRAMA_DEFAULT_HTML, input_fields: CULTURA_ANTIBIOGRAMA_FIELDS },
  '146': {
    report_mode: 'rich_text',
    default_report_html: GRAM_DEFAULT_HTML,
    input_fields: [
      fText('morfologia_gram', 'Morfologia e Coloração de Gram', '', false),
      fArea('observacoes', 'Observações Bacterioscópicas', false),
    ],
  },
  '147': { report_mode: 'hybrid', default_report_html: CULTURA_ANTIBIOGRAMA_DEFAULT_HTML, input_fields: CULTURA_ANTIBIOGRAMA_FIELDS },
  '148': {
    report_mode: 'rich_text',
    default_report_html: CULTURA_FUNGICA_DEFAULT_HTML,
    input_fields: [
      fSelect('crescimento_fungico', 'Crescimento Fúngico', ['Negativo em 20 dias', 'Positivo (Isolamento de dermatófito)', 'Positivo (Fungo filamentoso / Levedura)']),
      fText('agente_fungico', 'Agente Isolado', '', false),
      fArea('observacoes', 'Observações', false),
    ],
  },

  // Anatomia Patológica (191 - 197, 207)
  '191': {
    report_mode: 'rich_text',
    default_report_html: CITOLOGIA_DEFAULT_HTML,
    input_fields: [
      fText('local_amostra', 'Local / Origem da Amostra', '', false),
      fArea('conclusao_citologia', 'Conclusão Citopatológica', false),
    ],
  },
  '192': {
    report_mode: 'rich_text',
    default_report_html: CITOLOGIA_DEFAULT_HTML,
    input_fields: [
      fText('local_amostra', 'Local Adicional da Amostra', '', false),
      fArea('conclusao_citologia', 'Conclusão Citopatológica', false),
    ],
  },
  '193': {
    report_mode: 'rich_text',
    default_report_html: HISTOPATOLOGIA_DEFAULT_HTML,
    input_fields: [
      fText('local_amostra', 'Material / Local Anatômico', '', false),
      fArea('diagnostico', 'Diagnóstico Histopatológico', false),
    ],
  },
  '194': {
    report_mode: 'rich_text',
    default_report_html: HISTOPATOLOGIA_DEFAULT_HTML,
    input_fields: [
      fText('local_amostra', 'Material / Amostra Adicional', '', false),
      fArea('diagnostico', 'Diagnóstico Histopatológico', false),
    ],
  },
  '195': {
    report_mode: 'rich_text',
    default_report_html: MARGEM_CIRURGICA_DEFAULT_HTML,
    input_fields: [
      fSelect('status_margens', 'Avaliação das Margens Cirúrgicas', ['Margens Livres', 'Margens Exíguas', 'Margens Comprometidas']),
      fArea('descricao_margens', 'Descrição das Margens', false),
    ],
  },
  '196': {
    report_mode: 'rich_text',
    default_report_html: HISTOPATOLOGIA_DEFAULT_HTML,
    input_fields: [
      fText('peca_cirurgica', 'Identificação da Peça Cirúrgica', '', false),
      fArea('diagnostico', 'Diagnóstico Histopatológico', false),
    ],
  },
  '197': {
    report_mode: 'rich_text',
    default_report_html: IMUNOHISTOQUIMICA_DEFAULT_HTML,
    input_fields: [
      fText('painel_marcadores', 'Marcadores Avaliados', '', false),
      fArea('conclusao_ihq', 'Conclusão Imuno-histoquímica', false),
    ],
  },

  // Silvestres, Líquidos, Cálculo Biliar, Fenobarbital, Mastectomia (200 - 207)
  '200': {
    report_mode: 'hybrid',
    default_report_html: HEMOGRAMA_DEFAULT_HTML.replace(
      'HEMOGRAMA COMPLETO',
      'HEMOGRAMA COMPLETO — ANIMAIS SILVESTRES'
    ),
    input_fields: HEMOGRAMA_FIELDS,
  },
  '201': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      ...HEMOGRAMA_RESUMIDO_FIELDS,
      fSelect('pesquisa_hematozoarios', 'Pesquisa de Hematozoários / Inclusões', ['Negativa', 'Positiva']),
      fNum('ast_tgo', 'AST (TGO)', 'U/L'),
      fNum('alt_tgp', 'ALT (TGP)', 'U/L'),
      fNum('acido_urico', 'Ácido Úrico', 'mg/dL'),
      fNum('creatinina', 'Creatinina', 'mg/dL'),
      fNum('fosfatase_alcalina', 'Fosfatase Alcalina', 'U/L'),
    ],
  },
  '202': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fSelect('sexo_genetico', 'Sexagem Genética (PCR)', ['Macho (ZZ)', 'Fêmea (ZW)', 'Inconclusivo']),
      fText('anilha', 'Identificação / Anilha', '', false),
    ],
  },
  '203': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fSelect('pbfdv_resultado', 'PBFDV — Real Time PCR', PCR_OPTIONS),
      fText('carga_viral', 'Quantificação / Ct', 'cópias/µL', false),
    ],
  },
  '204': {
    report_mode: 'rich_text',
    default_report_html: CALCULO_BILIAR_DEFAULT_HTML,
    input_fields: [
      fText('composicao_predominante', 'Composição Predominante', '', false),
      fArea('descricao_calculo', 'Aspecto Macroscópico e Análise', false),
    ],
  },
  '205': {
    report_mode: 'hybrid',
    default_report_html: LIQUIDOS_CAVITARIOS_DEFAULT_HTML,
    input_fields: [
      fSelect('tipo_liquido', 'Origem do Líquido', ['Peritoneal', 'Pleural', 'Pericárdico', 'Sinovial']),
      fText('cor_aspecto', 'Cor e Aspecto', '', true),
      fNum('densidade', 'Densidade', '', false),
      fNum('proteina_total', 'Proteína Total', 'g/dL', true),
      fNum('celulas_nucleadas', 'Células Nucleadas', '/µL', true),
      fNum('hemacias', 'Hemácias', '/µL', false),
      fText('classificacao', 'Classificação da Efusão', '', false),
      fArea('descricao_citologica', 'Descrição Citológica / Conclusão', false),
    ],
  },
  '206': {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fNum('fenobarbital', 'Fenobarbital Sérico', 'µg/mL'),
      fText('tempo_pos_dose', 'Tempo Pós-Administração', '', false),
    ],
  },
  '207': {
    report_mode: 'rich_text',
    default_report_html: HISTOPATOLOGIA_DEFAULT_HTML.replace(
      'LAUDO HISTOPATOLÓGICO',
      'LAUDO HISTOPATOLÓGICO — MASTECTOMIA BILATERAL'
    ),
    input_fields: [
      fText('cadeia_esquerda', 'Achados Cadeia Mamária Esquerda', '', false),
      fText('cadeia_direita', 'Achados Cadeia Mamária Direita', '', false),
      fText('linfonodos', 'Avaliação de Linfonodos', '', false),
      fArea('diagnostico', 'Diagnóstico Histopatológico Final', false),
    ],
  },
};

// =============================================================================
// PCR PANELS (029 - 050) — EXPLICIT PATHOGEN FIELDS
// =============================================================================

const PCR_PANEL_PATHOGENS: Record<string, Array<[string, string]>> = {
  '029': [
    ['anaplasma_spp', 'Anaplasma spp. (PCR)'],
    ['babesia_spp', 'Babesia spp. (PCR)'],
    ['ehrlichia_spp', 'Ehrlichia spp. (PCR)'],
  ],
  '030': [
    ['anaplasma_spp', 'Anaplasma spp. (PCR)'],
    ['babesia_spp', 'Babesia spp. (PCR)'],
    ['ehrlichia_spp', 'Ehrlichia spp. (PCR)'],
    ['ehrlichia_canis', 'Ehrlichia canis (PCR)'],
    ['hepatozoon_spp', 'Hepatozoon spp. (PCR)'],
    ['leishmania_spp', 'Leishmania spp. (PCR)'],
    ['mycoplasma_haemocanis', 'Mycoplasma haemocanis (PCR)'],
  ],
  '031': [
    ['anaplasma_spp', 'Anaplasma spp. (PCR)'],
    ['babesia_spp', 'Babesia spp. (PCR)'],
    ['ehrlichia_spp', 'Ehrlichia spp. (PCR)'],
    ['ehrlichia_canis', 'Ehrlichia canis (PCR)'],
    ['leishmania_spp', 'Leishmania spp. (PCR)'],
  ],
  '032': [
    ['babesia_spp', 'Babesia spp. (PCR)'],
    ['ehrlichia_canis', 'Ehrlichia canis (PCR)'],
    ['cryptococcus_spp', 'Cryptococcus spp. (PCR)'],
    ['neospora_caninum', 'Neospora caninum (PCR)'],
    ['toxoplasma_gondii', 'Toxoplasma gondii (PCR)'],
    ['virus_cinomose', 'Vírus da Cinomose (PCR)'],
  ],
  '033': [
    ['cryptococcus_spp', 'Cryptococcus spp. (PCR)'],
    ['neospora_caninum', 'Neospora caninum (PCR)'],
    ['toxoplasma_gondii', 'Toxoplasma gondii (PCR)'],
    ['virus_cinomose', 'Vírus da Cinomose (PCR)'],
  ],
  '034': [
    ['circovirus_canino', 'Circovírus Canino (PCR)'],
    ['cryptosporidium_spp', 'Cryptosporidium spp. (PCR)'],
    ['giardia_spp', 'Giardia spp. (PCR)'],
    ['parvovirus_canino', 'Parvovírus Canino (PCR)'],
  ],
  '035': [
    ['coronavirus_enterico_canino', 'Coronavírus Entérico Canino (PCR)'],
    ['giardia_spp', 'Giardia spp. (PCR)'],
    ['parvovirus_canino', 'Parvovírus Canino (PCR)'],
    ['virus_cinomose', 'Vírus da Cinomose (PCR)'],
  ],
  '036': [
    ['virus_cinomose', 'Vírus da Cinomose (PCR)'],
    ['parvovirus_canino', 'Parvovírus Canino (PCR)'],
    ['adenovirus_canino_1', 'Adenovírus Canino 1 (PCR)'],
  ],
  '037': [
    ['adenovirus_canino_2', 'Adenovírus Canino 2 (PCR)'],
    ['bordetella_bronchiseptica', 'Bordetella bronchiseptica (PCR)'],
    ['coronavirus_respiratorio', 'Coronavírus Respiratório Canino (PCR)'],
    ['herpesvirus_canino_1', 'Herpesvírus Canino 1 (PCR)'],
    ['mycoplasma_spp', 'Mycoplasma spp. (PCR)'],
    ['streptococcus_equi', 'Streptococcus spp. (PCR)'],
    ['virus_cinomose', 'Vírus da Cinomose (PCR)'],
    ['influenza_canina', 'Vírus da Influenza Canina (PCR)'],
    ['parainfluenza_canina', 'Vírus da Parainfluenza Canina (PCR)'],
  ],
  '038': [
    ['virus_cinomose', 'Vírus da Cinomose (PCR)'],
    ['adenovirus_canino_2', 'Adenovírus Canino 2 (PCR)'],
    ['bordetella_bronchiseptica', 'Bordetella bronchiseptica (PCR)'],
  ],
  '041': [
    ['fiv_pcr', 'FIV — DNA Proviral (PCR)'],
    ['felv_pcr', 'FeLV — DNA Proviral (PCR)'],
  ],
  '042': [
    ['fiv_pcr', 'FIV — DNA Proviral (PCR)'],
    ['felv_pcr', 'FeLV — DNA Proviral (PCR)'],
    ['mycoplasma_felino', 'Mycoplasma spp. Hemotrópico Felino (PCR)'],
  ],
  '043': [
    ['fiv_pcr', 'FIV — DNA Proviral (PCR)'],
    ['felv_pcr', 'FeLV — DNA Proviral (PCR)'],
    ['mycoplasma_felino', 'Mycoplasma spp. Hemotrópico Felino (PCR)'],
    ['bartonella_spp', 'Bartonella spp. (PCR)'],
    ['coronavirus_felino', 'Coronavírus Felino (PCR)'],
  ],
  '044': [
    ['bordetella_bronchiseptica', 'Bordetella bronchiseptica (PCR)'],
    ['calicivirus_felino', 'Calicivírus Felino (PCR)'],
    ['herpesvirus_felino_1', 'Herpesvírus Felino 1 (PCR)'],
  ],
  '045': [
    ['bordetella_bronchiseptica', 'Bordetella bronchiseptica (PCR)'],
    ['calicivirus_felino', 'Calicivírus Felino (PCR)'],
    ['chlamydophila_felis', 'Chlamydophila felis (PCR)'],
    ['herpesvirus_felino_1', 'Herpesvírus Felino 1 (PCR)'],
    ['mycoplasma_spp', 'Mycoplasma spp. (PCR)'],
  ],
  '046': [
    ['coronavirus_felino', 'Coronavírus Felino (PCR)'],
    ['cryptosporidium_spp', 'Cryptosporidium spp. (PCR)'],
    ['giardia_spp', 'Giardia spp. (PCR)'],
    ['panleucopenia_felina', 'Panleucopenia Felina (PCR)'],
    ['toxoplasma_gondii', 'Toxoplasma gondii (PCR)'],
    ['trichomonas_spp', 'Trichomonas spp. (PCR)'],
  ],
  '047': [
    ['cryptosporidium_spp', 'Cryptosporidium spp. (PCR)'],
    ['giardia_spp', 'Giardia spp. (PCR)'],
    ['trichomonas_spp', 'Trichomonas spp. (PCR)'],
  ],
  '049': [
    ['coronavirus_felino', 'Coronavírus Felino (PCR)'],
    ['cryptococcus_spp', 'Cryptococcus spp. (PCR)'],
    ['panleucopenia_felina', 'Panleucopenia Felina (PCR)'],
    ['toxoplasma_gondii', 'Toxoplasma gondii (PCR)'],
    ['fiv_pcr', 'FIV — DNA Proviral (PCR)'],
    ['felv_pcr', 'FeLV — DNA Proviral (PCR)'],
  ],
  '050': [
    ['coronavirus_felino', 'Coronavírus Felino (PCR)'],
    ['cryptococcus_spp', 'Cryptococcus spp. (PCR)'],
    ['toxoplasma_gondii', 'Toxoplasma gondii (PCR)'],
  ],
};

// =============================================================================
// BIOCHEMISTRY & HORMONE UNITS BY EXAM CODE
// =============================================================================

const NUMERIC_EXAM_UNIT: Record<string, { field: string; label: string; unit: string }> = {
  '063': { field: 'acido_urico', label: 'Ácido Úrico', unit: 'mg/dL' },
  '064': { field: 'albumina', label: 'Albumina', unit: 'g/dL' },
  '065': { field: 'alt_tgp', label: 'ALT / TGP', unit: 'U/L' },
  '066': { field: 'amilase', label: 'Amilase', unit: 'U/L' },
  '067': { field: 'ast_tgo', label: 'AST / TGO', unit: 'U/L' },
  '068': { field: 'bilirrubina_total', label: 'Bilirrubina Total', unit: 'mg/dL' },
  '070': { field: 'calcio_total', label: 'Cálcio Total', unit: 'mg/dL' },
  '071': { field: 'calcio_ionico', label: 'Cálcio Iônico', unit: 'mmol/L' },
  '072': { field: 'ck_cpk', label: 'CK / CPK', unit: 'U/L' },
  '074': { field: 'cloro', label: 'Cloro / Cloreto', unit: 'mEq/L' },
  '075': { field: 'colesterol_total', label: 'Colesterol Total', unit: 'mg/dL' },
  '077': { field: 'colinesterase', label: 'Colinesterase', unit: 'U/L' },
  '078': { field: 'creatinina', label: 'Creatinina', unit: 'mg/dL' },
  '079': { field: 'ferro_serico', label: 'Ferro Sérico', unit: 'µg/dL' },
  '080': { field: 'fosfatase_alcalina', label: 'Fosfatase Alcalina (FA)', unit: 'U/L' },
  '082': { field: 'fosforo', label: 'Fósforo', unit: 'mg/dL' },
  '083': { field: 'frutosamina', label: 'Frutosamina', unit: 'µmol/L' },
  '084': { field: 'ggt', label: 'GGT (Gama GT)', unit: 'U/L' },
  '085': { field: 'glicose', label: 'Glicose / Glicemia', unit: 'mg/dL' },
  '086': { field: 'glicohemoglobina', label: 'Glicohemoglobina (HbA1c)', unit: '%' },
  '088': { field: 'lipase', label: 'Lipase', unit: 'U/L' },
  '089': { field: 'magnesio', label: 'Magnésio', unit: 'mg/dL' },
  '090': { field: 'potassio', label: 'Potássio (K+)', unit: 'mEq/L' },
  '091': { field: 'proteina_total', label: 'Proteína Total', unit: 'g/dL' },
  '093': { field: 'sodio', label: 'Sódio (Na+)', unit: 'mEq/L' },
  '094': { field: 'triglicerides', label: 'Triglicérides', unit: 'mg/dL' },
  '095': { field: 'tli_canino', label: 'TLI Canino', unit: 'µg/L' },
  '096': { field: 'ftli_felino', label: 'fTLI Felino', unit: 'µg/L' },
  '097': { field: 'ureia', label: 'Ureia', unit: 'mg/dL' },
  '098': { field: 'vitamina_a', label: 'Vitamina A (Retinol)', unit: 'µg/dL' },
  '099': { field: 'vitamina_b12', label: 'Vitamina B12 (Cianocobalamina)', unit: 'pg/mL' },
  '101': { field: 'cpl_canina', label: 'Lipase Imunorreativa Canina (cPL)', unit: 'µg/L' },
  '102': { field: 'fpl_felina', label: 'Lipase Imunorreativa Felina (fPL)', unit: 'µg/L' },
  '103': { field: 'sdma', label: 'SDMA', unit: 'µg/dL' },
  '182': { field: 'cortisol', label: 'Cortisol (Imunofluorescência)', unit: 'µg/dL' },
  '183': { field: 't4_total', label: 'T4 Total (Imunofluorescência)', unit: 'µg/dL' },
  '184': { field: 'tsh', label: 'TSH (Imunofluorescência)', unit: 'ng/mL' },
  '185': { field: 'insulina_endogena', label: 'Insulina Endógena (ELISA)', unit: 'µUI/mL' },
  '186': { field: 'progesterona', label: 'Progesterona (Quimioluminescência)', unit: 'ng/mL' },
  '187': { field: 'testosterona', label: 'Testosterona (Quimioluminescência)', unit: 'ng/dL' },
  '188': { field: 't3_total', label: 'T3 Total (Quimioluminescência)', unit: 'ng/dL' },
  '189': { field: 't4_livre', label: 'T4 Livre (Quimioluminescência)', unit: 'ng/dL' },
  '190': { field: 't4_livre_dialise', label: 'T4 Livre Pós-Diálise (RIE)', unit: 'ng/dL' },
};

function slugifyFieldName(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60) || 'resultado';
}

/**
 * Normalizes catalog exam codes and extracts base numeric code for variant suffixes
 * (e.g. "000VP" -> "000", "057VP" -> "057", "001VP" -> "001") so partner/price-variant
 * exams inherit the exact same structured fields and report template as the base exam.
 */
export function extractBaseCatalogCode(rawCode: string): string {
  const trimmed = String(rawCode || '').trim().toUpperCase();
  if (!trimmed) return '';
  if (/^\d{1,3}$/.test(trimmed)) {
    return trimmed.padStart(3, '0');
  }
  const variantMatch = trimmed.match(/^(\d{1,3})[A-Z]{1,6}$/);
  if (variantMatch) {
    return variantMatch[1].padStart(3, '0');
  }
  return trimmed;
}

/**
 * Resolves the exact dynamic input fields, report_mode, and optional default_report_html
 * for ANY exam in the 2026 VetLife catalog (195 exams) and variant codes (e.g. 000VP).
 */
export function resolveExamTemplateConfig(item: CatalogExam2026Item): ExamTemplateConfig {
  const rawUpper = String(item.code || '').trim().toUpperCase();
  const exactCode = /^\d{1,3}$/.test(rawUpper) ? rawUpper.padStart(3, '0') : rawUpper;
  const baseCode = extractBaseCatalogCode(rawUpper);

  // 1. Explicit code mapping (exact code first, then base catalog code for variants like 000VP)
  if (CODE_TEMPLATES[exactCode]) {
    return CODE_TEMPLATES[exactCode];
  }
  if (baseCode && CODE_TEMPLATES[baseCode]) {
    return CODE_TEMPLATES[baseCode];
  }

  // 2. PCR panels (029 - 050)
  const pcrCode = PCR_PANEL_PATHOGENS[exactCode]
    ? exactCode
    : baseCode && PCR_PANEL_PATHOGENS[baseCode]
      ? baseCode
      : '';
  if (pcrCode) {
    const pathogenFields = PCR_PANEL_PATHOGENS[pcrCode].map(([key, label]) =>
      fSelect(key, label, PCR_OPTIONS, true)
    );
    return {
      report_mode: 'structured',
      default_report_html: null,
      input_fields: [
        ...pathogenFields,
        fText('metodo', 'Método', '', false),
        fText('observacoes', 'Observações Técnicas', '', false),
      ],
    };
  }

  // 3. Individual numeric Biochemistry & Endocrinology exams
  const numSpec = NUMERIC_EXAM_UNIT[exactCode] || (baseCode ? NUMERIC_EXAM_UNIT[baseCode] : undefined);
  if (numSpec) {
    return {
      report_mode: 'structured',
      default_report_html: null,
      input_fields: [
        fNum(numSpec.field, numSpec.label, numSpec.unit, true),
        fSelect('aspecto_soro', 'Aspecto da Amostra', ASPECTO_SORO_OPTIONS, false),
        fText('observacoes', 'Observações', '', false),
      ],
    };
  }

  const upperName = item.name.toUpperCase();
  const upperSection = item.section.toUpperCase();

  // 4. Individual PCR exams (149 - 181 or any PCR)
  if (upperSection.includes('PCR') || upperName.includes('(PCR)')) {
    const cleanTitle = item.name.replace(/\s*\(PCR\)\s*/i, '').trim();
    return {
      report_mode: 'structured',
      default_report_html: null,
      input_fields: [
        fSelect('resultado_pcr', `${cleanTitle} (PCR)`, PCR_OPTIONS, true),
        fText('material_analisado', 'Material Analisado', '', false),
        fText('metodo', 'Método', '', false),
        fText('observacoes', 'Observações', '', false),
      ],
    };
  }

  // 5. Immunochromatography / Rapid Tests (111 - 117)
  if (upperName.includes('IMUNOCROMATOGRAFIA') || upperName.includes('SNAP')) {
    return {
      report_mode: 'structured',
      default_report_html: null,
      input_fields: [
        fSelect('resultado_teste', item.name, RAPID_TEST_OPTIONS, true),
        fText('metodo', 'Método', '', false),
        fText('observacoes', 'Observações', '', false),
      ],
    };
  }

  // 6. Serology (ELISA / RIFI / MAT / ANA-FAN) (119 - 129)
  if (
    upperSection.includes('SOROLOGIA') ||
    upperName.includes('ELISA') ||
    upperName.includes('RIFI') ||
    upperName.includes('MICROAGLUTINAÇÃO') ||
    upperName.includes('FATOR ANTINUCLEAR')
  ) {
    return {
      report_mode: 'structured',
      default_report_html: null,
      input_fields: [
        fSelect('resultado_sorologia', item.name, SORO_OPTIONS, true),
        fText('titulacao_indice', 'Titulação / Índice / Sorovares', '', false),
        fText('observacoes', 'Observações', '', false),
      ],
    };
  }

  // 7. Generic structured fallback for any custom/new exam
  const baseKey = slugifyFieldName(item.name);
  return {
    report_mode: 'structured',
    default_report_html: null,
    input_fields: [
      fText(baseKey, item.name, '', true),
      fText('observacoes', 'Observações', '', false),
    ],
  };
}

/**
 * Generates concrete ExamInputField records for a given exam ID & catalog item.
 */
export function buildExamInputFieldsForCatalogItem(
  examId: string,
  item: CatalogExam2026Item
): ExamInputField[] {
  const cfg = resolveExamTemplateConfig(item);
  const code = String(item.code || '').trim().padStart(3, '0');
  return cfg.input_fields.map((bp, index) => ({
    id: `fld-${code}-${index + 1}`,
    exam_id: examId,
    field_name: bp.field_name,
    field_label: bp.field_label,
    field_type: bp.field_type,
    unit: bp.unit || '',
    options: bp.options || [],
    is_required: bp.is_required ?? true,
    display_order: index + 1,
  }));
}
